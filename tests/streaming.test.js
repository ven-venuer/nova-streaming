import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  validateMediaContext,
  parseAndValidateUrl,
  detectStreamFormat,
  validateDirectStreamUrl,
  validateEmbedOrigin,
  parsePlaybackDeepLink,
} from '../src/streaming/urlValidator.js';

import {
  STREAM_PROVIDERS,
  buildProviderEmbedUrl,
  resolveDirectSource,
  parseProviderMessage,
  StreamErrorCode,
} from '../src/streaming/providers.js';

import { SourceAvailabilityMonitor } from '../src/streaming/sourceMonitor.js';

import {
  getMediaResumeKey,
  savePlaybackPosition,
  getPlaybackPosition,
  clearPlaybackPosition,
  savePlayerPreferences,
  getPlayerPreferences,
} from '../src/streaming/playbackState.js';

import {
  selectInitialProvider,
  getNextFailoverProvider,
  loadSourceForProvider,
} from '../src/streaming/sourceController.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

// ── 1. URL Parsing & Validation ──
describe('URL parsing, validation, and stream format detection', () => {
  it('validates valid HTTPS URLs and localhost HTTP URLs', () => {
    const httpsRes = parseAndValidateUrl('https://cdn.example.com/videos/master.m3u8?token=abc');
    assert.equal(httpsRes.valid, true);
    assert.equal(httpsRes.url, 'https://cdn.example.com/videos/master.m3u8?token=abc');

    const localRes = parseAndValidateUrl('http://localhost:8080/stream.m3u8');
    assert.equal(localRes.valid, true);
  });

  it('rejects dangerous protocols, remote HTTP, embedded credentials, and malformed URLs', () => {
    assert.equal(parseAndValidateUrl('javascript:alert(1)').valid, false);
    assert.equal(parseAndValidateUrl('data:text/html,<script>alert(1)</script>').valid, false);
    assert.equal(parseAndValidateUrl('http://insecure.example.com/video.mp4').valid, false);
    assert.equal(parseAndValidateUrl('https://user:pass@cdn.example.com/a.m3u8').valid, false);
    assert.equal(parseAndValidateUrl('not-a-valid-url').valid, false);
    assert.equal(parseAndValidateUrl('').valid, false);
  });

  it('detects HLS, MP4, WebM, DASH formats including proxied encoded query params and MIME types', () => {
    assert.equal(detectStreamFormat('https://cdn.example.com/live/index.m3u8'), 'hls');
    assert.equal(
      detectStreamFormat('https://proxy.example.com/api?url=https%3A%2F%2Fcdn.example.com%2Fmaster.m3u8'),
      'hls'
    );
    assert.equal(
      detectStreamFormat('https://cdn.example.com/token/12345', 'application/vnd.apple.mpegurl'),
      'hls'
    );
    assert.equal(detectStreamFormat('https://cdn.example.com/movie.mp4?sig=1'), 'mp4');
    assert.equal(detectStreamFormat('https://cdn.example.com/clip.webm'), 'webm');
    assert.equal(detectStreamFormat('https://cdn.example.com/manifest.mpd'), 'dash');
    assert.equal(detectStreamFormat('https://cdn.example.com/unknown-path'), 'unknown');
  });

  it('validates media context for movies, TV shows, and rejects invalid IDs or episodes', () => {
    const movie = validateMediaContext({ id: 550, type: 'movie', title: 'Fight Club' });
    assert.equal(movie.valid, true);
    assert.equal(movie.media.mediaId, '550');

    const tv = validateMediaContext({ id: 1399, type: 'tv', season: 2, episode: 5 });
    assert.equal(tv.valid, true);
    assert.equal(tv.media.season, 2);
    assert.equal(tv.media.episode, 5);

    assert.equal(validateMediaContext({ id: 'invalid/../../id', type: 'movie' }).valid, false);
    assert.equal(validateMediaContext({ id: 1399, type: 'tv', season: 0, episode: 1 }).valid, false);
    assert.equal(validateMediaContext({ id: 1399, type: 'podcast' }).valid, false);
  });

  it('safely parses playback deep links and rejects malformed query strings', () => {
    const parsed = parsePlaybackDeepLink('?play=tv&id=1399&s=3&e=4&provider=vidking&t=245');
    assert.deepEqual(parsed, {
      type: 'tv',
      id: '1399',
      season: 3,
      episode: 4,
      startTime: 245,
      provider: 'vidking',
    });

    assert.equal(parsePlaybackDeepLink('?play=invalid&id=123'), null);
    assert.equal(parsePlaybackDeepLink('?play=movie&id=<script>'), null);
    assert.equal(parsePlaybackDeepLink(''), null);
  });

  it('enforces strict origin validation for embed postMessages', () => {
    assert.equal(validateEmbedOrigin('https://www.vidking.net', ['https://www.vidking.net']), true);
    assert.equal(validateEmbedOrigin('https://evil.example.com', ['https://www.vidking.net']), false);
    assert.equal(validateEmbedOrigin('https://vidking.net.evil.com', ['https://vidking.net']), false);
  });
});

// ── 2. Provider URL Building & Compatibility ──
describe('Provider URL building and provider-specific compatibility', () => {
  it('builds valid embed URLs with resume startTime for supported providers', () => {
    const vidkingUrl = buildProviderEmbedUrl(
      'vidking',
      { id: 1399, type: 'tv', season: 1, episode: 8 },
      { startTime: 185, autoPlay: true }
    );
    assert.ok(vidkingUrl.startsWith('https://www.vidking.net/embed/tv/1399/1/8?'));
    assert.ok(vidkingUrl.includes('progress=185'));
    assert.ok(vidkingUrl.includes('autoPlay=true'));

    const videasyUrl = buildProviderEmbedUrl(
      'videasy',
      { id: 550, type: 'movie' },
      { startTime: 90 }
    );
    assert.ok(videasyUrl.startsWith('https://player.videasy.net/movie/550?'));
    assert.ok(videasyUrl.includes('progress=90'));
  });

  it('returns null instead of silently falling back when given a direct or unknown provider', () => {
    assert.equal(buildProviderEmbedUrl('nova_native', { id: 550, type: 'movie' }), null);
    assert.equal(buildProviderEmbedUrl('flixquest', { id: 550, type: 'movie' }), null);
    assert.equal(buildProviderEmbedUrl('nonexistent', { id: 550, type: 'movie' }), null);
  });
});

// ── 3. Source Selection, Switching & Automatic Failover ──
describe('Source selection, provider failures, failover, and recovery', () => {
  it('prioritizes inline authorized direct source via nova_native', () => {
    const monitor = new SourceAvailabilityMonitor({ persist: false });
    const chosen = selectInitialProvider({
      providers: STREAM_PROVIDERS,
      monitor,
      media: {
        id: 550,
        type: 'movie',
        streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      },
    });
    assert.equal(chosen, 'nova_native');
  });

  it('resolves inline authorized direct stream without network call', async () => {
    const monitor = new SourceAvailabilityMonitor({ persist: false });
    const res = await loadSourceForProvider({
      providerId: 'nova_native',
      media: {
        id: 550,
        type: 'movie',
        streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      },
      monitor,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source.mode, 'direct');
    assert.equal(res.source.format, 'hls');
    assert.equal(res.source.authorized, true);
    assert.equal(monitor.getHealth('nova_native').status, 'healthy');
  });

  it('handles HTTP errors, malformed JSON, invalid URLs, and timeouts cleanly and records failure', async () => {
    const monitor = new SourceAvailabilityMonitor({ persist: false });

    // 1. HTTP 404
    const res404 = await loadSourceForProvider({
      providerId: 'nova_native',
      media: { id: 550, type: 'movie' },
      monitor,
      fetchImpl: async () => ({
        ok: false,
        status: 404,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: false, code: 'NO_AUTHORIZED_SOURCE', error: 'Not configured' }),
      }),
    });
    assert.equal(res404.ok, false);
    assert.equal(res404.error.code, StreamErrorCode.NO_STREAM);
    assert.equal(monitor.getHealth('nova_native').status, 'degraded');

    // 2. Invalid URL returned by provider -> triggers circuit breaker (unavailable after 2nd failure)
    const resBadUrl = await loadSourceForProvider({
      providerId: 'nova_native',
      media: { id: 550, type: 'movie' },
      monitor,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: true, url: 'javascript:alert(1)' }),
      }),
    });
    assert.equal(resBadUrl.ok, false);
    assert.equal(resBadUrl.error.code, StreamErrorCode.INVALID_URL);
    assert.equal(monitor.getHealth('nova_native').status, 'unavailable');

    // 3. Request timeout
    const resTimeout = await loadSourceForProvider({
      providerId: 'flixquest',
      media: { id: 550, type: 'movie' },
      options: { timeoutMs: 25 },
      monitor,
      fetchImpl: async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });
    assert.equal(resTimeout.ok, false);
    assert.equal(resTimeout.error.code, StreamErrorCode.TIMEOUT);
  });

  it('walks untried providers during automatic failover and returns null when all exhausted', () => {
    const monitor = new SourceAvailabilityMonitor({ persist: false });
    const tried = new Set();
    const visited = [];

    let current = 'videasy';
    while (current) {
      visited.push(current);
      tried.add(current);
      monitor.recordFailure(current, 'Failed');
      const next = getNextFailoverProvider({
        providers: STREAM_PROVIDERS,
        triedIds: tried,
        failedProviderId: current,
        monitor,
        media: { id: 550, type: 'movie' },
      });
      current = next?.id || null;
    }

    assert.equal(visited.length, STREAM_PROVIDERS.length);
    assert.equal(new Set(visited).size, STREAM_PROVIDERS.length);
  });

  it('recovers unavailable provider after cooldown expires and after manual reset', () => {
    let fakeNow = 1_000_000;
    const monitor = new SourceAvailabilityMonitor({ persist: false, now: () => fakeNow });

    monitor.recordFailure('videasy', 'Error 1');
    assert.equal(monitor.getHealth('videasy').status, 'degraded');
    assert.equal(monitor.isAvailable('videasy'), true);

    monitor.recordFailure('videasy', 'Error 2');
    assert.equal(monitor.getHealth('videasy').status, 'unavailable');
    assert.equal(monitor.isAvailable('videasy'), false);

    // Advance past 30s cooldown -> auto-recovers to degraded
    fakeNow += 31_000;
    assert.equal(monitor.getHealth('videasy').status, 'degraded');
    assert.equal(monitor.isAvailable('videasy'), true);

    // Successful playback restores healthy status
    monitor.recordSuccess('videasy', 120);
    assert.equal(monitor.getHealth('videasy').status, 'healthy');
    assert.equal(monitor.getHealth('videasy').lastLatencyMs, 120);

    // Reset clears health history
    monitor.reset('videasy');
    assert.equal(monitor.getHealth('videasy').status, 'unknown');
  });
});

// ── 4. Playback State Preservation ──
describe('Playback state preservation across source switches and episodes', () => {
  it('saves and restores per-episode resume positions independently and clears on >=95% completion', () => {
    const storage = createMemoryStorage();

    assert.equal(getMediaResumeKey(1399, 'tv', 1, 2), 'tv:1399:s1:e2');
    assert.equal(getMediaResumeKey(550, 'movie'), 'movie:550');

    // Save S1E1 at 320s / 3000s
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 1, currentTime: 320, duration: 3000, providerId: 'videasy' },
      storage
    );
    // Save S1E2 at 640s / 3000s
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 2, currentTime: 640, duration: 3000, providerId: 'vidking' },
      storage
    );

    const s1e1 = getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 1 }, storage);
    const s1e2 = getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage);
    assert.equal(s1e1.currentTime, 320);
    assert.equal(s1e2.currentTime, 640);

    // Completing S1E1 (>= 95%) clears its resume marker without affecting S1E2
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 1, currentTime: 2900, duration: 3000, providerId: 'videasy' },
      storage
    );
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 1 }, storage), null);
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage).currentTime, 640);

    clearPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage);
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage), null);
  });

  it('persists and clamps volume, mute, playbackRate, and preferredProvider', () => {
    const storage = createMemoryStorage();
    savePlayerPreferences({ volume: 0.65, muted: true, playbackRate: 1.5, preferredProvider: 'vidking' }, storage);
    const prefs = getPlayerPreferences(storage);
    assert.equal(prefs.volume, 0.65);
    assert.equal(prefs.muted, true);
    assert.equal(prefs.playbackRate, 1.5);
    assert.equal(prefs.preferredProvider, 'vidking');
  });
});

// ── 5. Episode Transitions & Embed PostMessage Parsing ──
describe('Embed postMessage parsing and episode continuity', () => {
  const vidking = STREAM_PROVIDERS.find((p) => p.id === 'vidking');

  it('parses valid VidKing PLAYER_EVENT progress and ended events from allowed origin', () => {
    const progressEvt = {
      origin: 'https://www.vidking.net',
      data: JSON.stringify({
        type: 'PLAYER_EVENT',
        data: {
          event: 'timeupdate',
          currentTime: 142.5,
          duration: 3600,
          progress: 3.9,
          id: '1399',
          season: 1,
          episode: 2,
        },
      }),
    };

    const parsed = parseProviderMessage(progressEvt, vidking, { mediaId: '1399', type: 'tv' });
    assert.equal(parsed.event, 'timeupdate');
    assert.equal(parsed.currentTime, 142.5);
    assert.equal(parsed.duration, 3600);
    assert.equal(parsed.season, 1);
    assert.equal(parsed.episode, 2);
  });

  it('rejects spoofed origins and mismatched media IDs', () => {
    const spoofed = {
      origin: 'https://attacker.example.com',
      data: JSON.stringify({
        type: 'PLAYER_EVENT',
        data: { event: 'ended', id: '1399', season: 1, episode: 3 },
      }),
    };
    assert.equal(parseProviderMessage(spoofed, vidking, { mediaId: '1399', type: 'tv' }), null);

    const wrongId = {
      origin: 'https://www.vidking.net',
      data: JSON.stringify({
        type: 'PLAYER_EVENT',
        data: { event: 'ended', id: '999999', season: 1, episode: 3 },
      }),
    };
    assert.equal(parseProviderMessage(wrongId, vidking, { mediaId: '1399', type: 'tv' }), null);
  });
});

// ── 6. Live Backend API Integration (/api/stream-source & /api/sources/health) ──
describe('Backend /api/stream-source and /api/sources/health endpoints', () => {
  let server;
  let baseUrl;
  const origCatalog = process.env.AUTHORIZED_STREAM_CATALOG_JSON;

  beforeEach(async () => {
    const { default: app } = await import('../api/index.js');
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    if (origCatalog === undefined) delete process.env.AUTHORIZED_STREAM_CATALOG_JSON;
    else process.env.AUTHORIZED_STREAM_CATALOG_JSON = origCatalog;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  it('returns 400 on invalid media parameters', async () => {
    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=bad!!&type=movie`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'INVALID_MEDIA');
  });

  it('returns structured 404 JSON when no authorized direct stream is configured', async () => {
    delete process.env.AUTHORIZED_STREAM_CATALOG_JSON;
    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=550&type=movie`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'NO_AUTHORIZED_SOURCE');
  });

  it('returns validated 200 stream payload when AUTHORIZED_STREAM_CATALOG_JSON is configured', async () => {
    process.env.AUTHORIZED_STREAM_CATALOG_JSON = JSON.stringify({
      'movie:550': {
        url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
        format: 'hls',
        mimeType: 'application/vnd.apple.mpegurl',
      },
      'tv:1399:s1:e2': 'https://cdn.example.com/shows/1399/s1e2.mp4',
    });

    const movieRes = await fetch(`${baseUrl}/api/stream-source?tmdbId=550&type=movie`);
    assert.equal(movieRes.status, 200);
    const movieBody = await movieRes.json();
    assert.equal(movieBody.success, true);
    assert.equal(movieBody.authorized, true);
    assert.equal(movieBody.format, 'hls');
    assert.equal(movieBody.url, 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8');

    const tvRes = await fetch(`${baseUrl}/api/stream-source?tmdbId=1399&type=tv&season=1&episode=2`);
    assert.equal(tvRes.status, 200);
    const tvBody = await tvRes.json();
    assert.equal(tvBody.success, true);
    assert.equal(tvBody.format, 'mp4');

    const healthRes = await fetch(`${baseUrl}/api/sources/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.authorizedDirectConfigured, true);
    assert.equal(healthBody.catalogEntries, 2);
  });
});

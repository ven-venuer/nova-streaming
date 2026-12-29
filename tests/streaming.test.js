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
  EMBED_SANDBOX_FLAGS,
  getEmbedSandboxAttr,
  sendProviderCommand,
  buildProviderEmbedUrl,
  checkVidlyAvailability,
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
  getAllWatchedEpisodes,
  markEpisodeWatched,
  clearEpisodeWatched,
  isEpisodeWatched,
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
    const parsed = parsePlaybackDeepLink('?play=tv&id=1399&s=3&e=4&provider=vidnest&t=245');
    assert.deepEqual(parsed, {
      type: 'tv',
      id: '1399',
      season: 3,
      episode: 4,
      startTime: 245,
      provider: 'vidnest',
    });

    assert.equal(parsePlaybackDeepLink('?play=invalid&id=123'), null);
    assert.equal(parsePlaybackDeepLink('?play=movie&id=<script>'), null);
    assert.equal(parsePlaybackDeepLink(''), null);
  });

  it('enforces strict origin validation for embed postMessages', () => {
    assert.equal(validateEmbedOrigin('https://vidnest.fun', ['https://vidnest.fun']), true);
    assert.equal(validateEmbedOrigin('https://evil.example.com', ['https://vidnest.fun']), false);
    assert.equal(validateEmbedOrigin('https://vidnest.fun.evil.com', ['https://vidnest.fun']), false);
  });
});

// ── 2. Provider URL Building & Compatibility ──
describe('Provider URL building and provider-specific compatibility', () => {
  it('preserves exact provider roster order with Cinesrc first', () => {
    const embedIds = STREAM_PROVIDERS.filter((p) => p.mode === 'embed').map((p) => p.id);
    assert.deepEqual(embedIds, ['cinesrc', 'bingeapi', 'vidnest', 'vidlink', 'vidly', 'vidbolt']);
  });

  it('builds Cinesrc movie and TV embed URLs with documented query parameters', () => {
    const movieUrl = buildProviderEmbedUrl(
      'cinesrc',
      { id: 1084242, type: 'movie' },
      { seek: 15, muted: true, color: '#e50914', startTime: 120, continuePrompt: false }
    );
    assert.ok(movieUrl.startsWith('https://cinesrc.st/embed/movie/1084242?'));
    assert.ok(movieUrl.includes('color=%23e50914'));
    assert.ok(movieUrl.includes('seek=15'));
    assert.ok(movieUrl.includes('muted=true'));
    assert.ok(movieUrl.includes('t=120'));
    assert.ok(movieUrl.includes('continueprompt=false'));

    const tvUrl = buildProviderEmbedUrl(
      'cinesrc',
      { id: 1396, type: 'tv', season: 1, episode: 2 },
      { autoPlay: true, autoNext: false, autoSkip: true }
    );
    assert.ok(tvUrl.startsWith('https://cinesrc.st/embed/tv/1396?'));
    assert.ok(tvUrl.includes('s=1'));
    assert.ok(tvUrl.includes('e=2'));
    assert.ok(tvUrl.includes('autoplay=true'));
    assert.ok(tvUrl.includes('autonext=false'));
    assert.ok(tvUrl.includes('autoskip=true'));

    // Rejects IMDb ID and unsupported anime type for Cinesrc
    assert.equal(buildProviderEmbedUrl('cinesrc', { id: 'tt0903747', type: 'tv', season: 1, episode: 1 }), null);
    assert.equal(buildProviderEmbedUrl('cinesrc', { anilistId: 16498, type: 'anime', episode: 1, subOrDub: 'sub' }), null);
  });

  it('builds Vidnest movie, TV, anime, and animepahe embed URLs matching documented format', () => {
    assert.equal(
      buildProviderEmbedUrl('vidnest', { id: 324857, type: 'movie' }),
      'https://vidnest.fun/movie/324857'
    );

    assert.equal(
      buildProviderEmbedUrl('vidnest', { id: 94997, type: 'tv', season: 1, episode: 1 }),
      'https://vidnest.fun/tv/94997/1/1'
    );

    assert.equal(
      buildProviderEmbedUrl('vidnest', { anilistId: 154587, type: 'anime', episode: 1, subOrDub: 'hindi' }),
      'https://vidnest.fun/anime/154587/1/hindi'
    );

    assert.equal(
      buildProviderEmbedUrl('vidnest', { anilistId: 16498, type: 'animepahe', episode: 1, subOrDub: 'sub' }),
      'https://vidnest.fun/animepahe/16498/1/sub'
    );
  });

  it('supports Vidnest documented query params (startAt/progress, server allowlist, hideControls) and rejects invalid values', () => {
    const withServerAndStart = buildProviderEmbedUrl(
      'vidnest',
      { id: 324857, type: 'movie' },
      { server: 'gama', startTime: 100 }
    );
    assert.equal(withServerAndStart, 'https://vidnest.fun/movie/324857?server=gama&startAt=100');

    const withProgress = buildProviderEmbedUrl(
      'vidnest',
      { id: 94997, type: 'tv', season: 1, episode: 1 },
      { startTime: 90, timeParam: 'progress', server: 'alfa' }
    );
    assert.equal(withProgress, 'https://vidnest.fun/tv/94997/1/1?server=alfa&progress=90');

    // Invalid server and undocumented controls are stripped; TV-only controls are ignored on movies
    const movieHidden = buildProviderEmbedUrl(
      'vidnest',
      { id: 324857, type: 'movie' },
      {
        server: 'invalid_server',
        hideControls: ['servericon', 'timeslider', 'prevepisode', 'nextepisode', 'evilparam'],
      }
    );
    assert.equal(movieHidden, 'https://vidnest.fun/movie/324857?servericon=hide&timeslider=hide');

    // TV-only controls allowed on TV shows
    const tvHidden = buildProviderEmbedUrl(
      'vidnest',
      { id: 94997, type: 'tv', season: 1, episode: 1 },
      { hideControls: { prevepisode: 'hide', nextepisode: 'hide', bottomsettings: 'off' } }
    );
    assert.equal(tvHidden, 'https://vidnest.fun/tv/94997/1/1?prevepisode=hide&nextepisode=hide&bottomsettings=hide');

    // Vidnest movie/tv requires numeric TMDB ID, not IMDb ID
    assert.equal(buildProviderEmbedUrl('vidnest', { id: 'tt0137523', type: 'movie' }), null);
  });

  it('builds Vidlink movie, TV, and anime embed URLs with documented query parameters', () => {
    const movieUrl = buildProviderEmbedUrl(
      'vidlink',
      { id: 786892, type: 'movie' },
      { primaryColor: '#B20710', secondaryColor: '170000', iconColor: 'eefdec', icons: 'vid', autoPlay: true, startTime: 60 }
    );
    assert.ok(movieUrl.startsWith('https://vidlink.pro/movie/786892?'));
    assert.ok(movieUrl.includes('primaryColor=B20710'));
    assert.ok(movieUrl.includes('secondaryColor=170000'));
    assert.ok(movieUrl.includes('iconColor=eefdec'));
    assert.ok(movieUrl.includes('icons=vid'));
    assert.ok(movieUrl.includes('autoplay=true'));
    assert.ok(movieUrl.includes('startAt=60'));

    const tvUrl = buildProviderEmbedUrl(
      'vidlink',
      { id: 94997, type: 'tv', season: 1, episode: 1 },
      { autoNext: true, player: 'jw', subFile: 'https://example.com/subtitles.vtt', subLabel: 'English' }
    );
    assert.ok(tvUrl.startsWith('https://vidlink.pro/tv/94997/1/1?'));
    assert.ok(tvUrl.includes('nextbutton=true'));
    assert.ok(tvUrl.includes('player=jw'));
    assert.ok(tvUrl.includes('sub_file=https%3A%2F%2Fexample.com%2Fsubtitles.vtt'));
    assert.ok(tvUrl.includes('sub_label=English'));

    const animeUrl = buildProviderEmbedUrl(
      'vidlink',
      { malId: 5, type: 'anime', episode: 1, subOrDub: 'sub' },
      { fallback: true }
    );
    assert.ok(animeUrl.startsWith('https://vidlink.pro/anime/5/1/sub?'));
    assert.ok(animeUrl.includes('fallback=true'));

    // Rejects IMDb ID for Vidlink movie/tv and strips unsafe sub_file/fallback_url
    assert.equal(buildProviderEmbedUrl('vidlink', { id: 'tt0137523', type: 'movie' }), null);
    const unsafeSub = buildProviderEmbedUrl(
      'vidlink',
      { id: 786892, type: 'movie' },
      { subFile: 'javascript:alert(1)', fallbackUrl: 'http://insecure.example.com/fb' }
    );
    assert.ok(!unsafeSub.includes('sub_file='));
    assert.ok(!unsafeSub.includes('fallback_url='));
  });

  it('builds Vidly movie, TV, and MAL anime embed URLs and handles Vidly Availability API', async () => {
    assert.equal(
      buildProviderEmbedUrl('vidly', { id: 1010581, type: 'movie' }),
      'https://vidly.pro/movie/1010581'
    );
    assert.equal(
      buildProviderEmbedUrl('vidly', { id: 66732, type: 'tv', season: 1, episode: 1 }),
      'https://vidly.pro/tv/66732/1/1'
    );
    assert.equal(
      buildProviderEmbedUrl('vidly', { malId: 52991, type: 'anime', episode: 1, subOrDub: 'sub' }, { exit: true }),
      'https://vidly.pro/anime/mal/52991/1/sub?exit=1'
    );
    assert.equal(buildProviderEmbedUrl('vidly', { id: 'tt0137523', type: 'movie' }), null);

    // Availability API: available = true
    const availOk = await checkVidlyAvailability(
      { id: 550, type: 'movie' },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ available: true, embed: 'https://vidly.pro/movie/550' }),
        }),
      }
    );
    assert.equal(availOk.checked, true);
    assert.equal(availOk.available, true);
    assert.equal(availOk.embed, 'https://vidly.pro/movie/550');

    // Availability API: 503 hiccup is not treated as unavailable
    const avail503 = await checkVidlyAvailability(
      { id: 550, type: 'movie' },
      {
        fetchImpl: async () => ({
          ok: false,
          status: 503,
          headers: { get: () => 'application/json' },
          json: async () => ({ error: 'Service unavailable' }),
        }),
      }
    );
    assert.equal(avail503.checked, false);
    assert.equal(avail503.available, null);
  });

  it('builds Vidbolt movie, TV, AniList anime, and MAL anime embed URLs with documented query params', () => {
    const movieUrl = buildProviderEmbedUrl(
      'vidbolt',
      { id: 1007757, type: 'movie' },
      { theme: 'e50914', autoPlay: true, audio: 'hindi', startTime: 120 }
    );
    assert.ok(movieUrl.startsWith('https://vidbolt.xyz/movie/1007757?'));
    assert.ok(movieUrl.includes('theme=e50914'));
    assert.ok(movieUrl.includes('autoPlay=true'));
    assert.ok(movieUrl.includes('audio=hindi'));
    assert.ok(movieUrl.includes('startAt=120'));

    const tvUrl = buildProviderEmbedUrl(
      'vidbolt',
      { id: 1399, type: 'tv', season: 1, episode: 1 },
      { nextEpisodeButton: false, episodesButton: false }
    );
    assert.ok(tvUrl.startsWith('https://vidbolt.xyz/tv/1399/1/1?'));
    assert.ok(tvUrl.includes('nextEpisodeButton=false'));
    assert.ok(tvUrl.includes('episodesButton=false'));

    const anilistUrl = buildProviderEmbedUrl('vidbolt', { anilistId: 16498, type: 'anime', episode: 1 });
    assert.ok(anilistUrl.startsWith('https://vidbolt.xyz/anime/16498/1?'));

    const malUrl = buildProviderEmbedUrl('vidbolt', { malId: 53149, type: 'anime', episode: 1 });
    assert.ok(malUrl.startsWith('https://vidbolt.xyz/anime/mal/53149/1?'));

    // Rejects IMDb ID on Vidbolt movie/tv
    assert.equal(buildProviderEmbedUrl('vidbolt', { id: 'tt0944947', type: 'tv', season: 1, episode: 1 }), null);
  });

  it('builds BingeAPI movie and TV embed URLs (backup provider)', () => {
    assert.equal(
      buildProviderEmbedUrl('bingeapi', { id: 550, type: 'movie' }),
      'https://bingeapi.st/embed/movie/550'
    );
    assert.equal(
      buildProviderEmbedUrl('bingeapi', { id: 215803, type: 'tv', season: 1, episode: 1 }, { autoPlay: true, color: '#e84335' }),
      'https://bingeapi.st/embed/tv/215803/1/1?color=e84335&autoplay=1'
    );

    // Anime and IMDb IDs unsupported; provider is embed-only backup (no direct mode)
    assert.equal(buildProviderEmbedUrl('bingeapi', { anilistId: 16498, type: 'anime', episode: 1 }), null);
    assert.equal(buildProviderEmbedUrl('bingeapi', { id: 'tt0944947', type: 'tv', season: 1, episode: 1 }), null);
    const bingeapi = STREAM_PROVIDERS.find((p) => p.id === 'bingeapi');
    assert.equal(bingeapi.mode, 'embed');
    assert.equal(bingeapi.priority, 15);
  });

  it('builds sandbox attribute for sandbox-compatible providers (Cinesrc) and avoids breaking sandbox-rejecting providers by default', () => {
    assert.ok(!EMBED_SANDBOX_FLAGS.includes('allow-popups'));
    assert.ok(!EMBED_SANDBOX_FLAGS.includes('allow-top-navigation'));
    assert.ok(EMBED_SANDBOX_FLAGS.includes('allow-scripts'));
    assert.ok(EMBED_SANDBOX_FLAGS.includes('allow-same-origin'));

    // Cinesrc supports sandbox natively -> protected by default
    assert.equal(getEmbedSandboxAttr('cinesrc'), EMBED_SANDBOX_FLAGS);
    assert.equal(getEmbedSandboxAttr('cinesrc', { blockPopups: false }), undefined);
    assert.equal(
      getEmbedSandboxAttr('cinesrc', { blockPopups: true, sandboxDisabledProviders: ['cinesrc'] }),
      undefined
    );

    // Providers that reject sandbox (Vidnest, Vidlink, Vidly, Vidbolt) default to unsandboxed unless explicitly opted in
    assert.equal(getEmbedSandboxAttr('vidnest', { blockPopups: true }), undefined);
    assert.equal(getEmbedSandboxAttr('vidlink', { blockPopups: true }), undefined);
    assert.equal(getEmbedSandboxAttr('vidly', { blockPopups: true }), undefined);
    assert.equal(getEmbedSandboxAttr('vidbolt', { blockPopups: true }), undefined);
    assert.equal(
      getEmbedSandboxAttr('vidlink', { blockPopups: true, sandboxEnabledProviders: ['vidlink'] }),
      EMBED_SANDBOX_FLAGS
    );

    // Direct providers do not use iframe sandbox
    assert.equal(getEmbedSandboxAttr('nova_native'), undefined);
  });

  it('sends origin-targeted postMessage remote commands for Vidbolt and Cinesrc', () => {
    const sent = [];
    const mockIframe = {
      contentWindow: {
        postMessage(msg, origin) {
          sent.push({ msg, origin });
        },
      },
    };
    const vidbolt = STREAM_PROVIDERS.find((p) => p.id === 'vidbolt');
    const cinesrc = STREAM_PROVIDERS.find((p) => p.id === 'cinesrc');
    const vidlink = STREAM_PROVIDERS.find((p) => p.id === 'vidlink');

    assert.equal(sendProviderCommand(mockIframe, vidbolt, 'play'), true);
    assert.equal(sendProviderCommand(mockIframe, vidbolt, 'seek', 120.7), true);
    assert.equal(sendProviderCommand(mockIframe, vidbolt, 'volume', 0.5), true);
    assert.equal(sendProviderCommand(mockIframe, cinesrc, 'pause'), true);
    assert.equal(sendProviderCommand(mockIframe, vidlink, 'play'), false);

    assert.deepEqual(sent, [
      { msg: { type: 'play' }, origin: 'https://vidbolt.xyz' },
      { msg: { type: 'seek', time: 120 }, origin: 'https://vidbolt.xyz' },
      { msg: { type: 'volume', volume: 0.5 }, origin: 'https://vidbolt.xyz' },
      { msg: { type: 'cinesrc:command', command: 'pause', args: [] }, origin: 'https://cinesrc.st' },
    ]);
  });

  it('returns null instead of silently falling back when given a direct or unknown provider', () => {
    assert.equal(buildProviderEmbedUrl('nova_native', { id: 550, type: 'movie' }), null);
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

  it('defaults to nova_native first, then cinesrc when nova_native is unavailable', () => {
    const monitor = new SourceAvailabilityMonitor({ persist: false });
    const media = { id: 550, type: 'movie' };

    // No inline source, no explicit preference: ad-free NOVA Native first
    assert.equal(selectInitialProvider({ providers: STREAM_PROVIDERS, monitor, media }), 'nova_native');

    // Two failures trip the circuit breaker -> default embed (Cinesrc) second
    monitor.recordFailure('nova_native', 'extraction failed');
    monitor.recordFailure('nova_native', 'extraction failed');
    assert.equal(monitor.getHealth('nova_native').status, 'unavailable');
    assert.equal(selectInitialProvider({ providers: STREAM_PROVIDERS, monitor, media }), 'cinesrc');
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
      providerId: 'nova_native',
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

    let current = STREAM_PROVIDERS[0].id;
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

    monitor.recordFailure('vidnest', 'Error 1');
    assert.equal(monitor.getHealth('vidnest').status, 'degraded');
    assert.equal(monitor.isAvailable('vidnest'), true);

    monitor.recordFailure('vidnest', 'Error 2');
    assert.equal(monitor.getHealth('vidnest').status, 'unavailable');
    assert.equal(monitor.isAvailable('vidnest'), false);

    // Advance past 30s cooldown -> auto-recovers to degraded
    fakeNow += 31_000;
    assert.equal(monitor.getHealth('vidnest').status, 'degraded');
    assert.equal(monitor.isAvailable('vidnest'), true);

    // Successful playback restores healthy status
    monitor.recordSuccess('vidnest', 120);
    assert.equal(monitor.getHealth('vidnest').status, 'healthy');
    assert.equal(monitor.getHealth('vidnest').lastLatencyMs, 120);

    // Reset clears health history
    monitor.reset('vidnest');
    assert.equal(monitor.getHealth('vidnest').status, 'unknown');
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
      { mediaId: 1399, type: 'tv', season: 1, episode: 1, currentTime: 320, duration: 3000, providerId: 'vidnest' },
      storage
    );
    // Save S1E2 at 640s / 3000s
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 2, currentTime: 640, duration: 3000, providerId: 'vidnest' },
      storage
    );

    const s1e1 = getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 1 }, storage);
    const s1e2 = getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage);
    assert.equal(s1e1.currentTime, 320);
    assert.equal(s1e2.currentTime, 640);

    // Completing S1E1 (>= 95%) clears its resume marker without affecting S1E2
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 1, currentTime: 2900, duration: 3000, providerId: 'vidnest' },
      storage
    );
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 1 }, storage), null);
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage).currentTime, 640);

    clearPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage);
    assert.equal(getPlaybackPosition({ mediaId: 1399, type: 'tv', season: 1, episode: 2 }, storage), null);
  });

  it('persists and clamps volume, mute, playbackRate, and preferredProvider', () => {
    const storage = createMemoryStorage();
    savePlayerPreferences({ volume: 0.65, muted: true, playbackRate: 1.5, preferredProvider: 'vidnest' }, storage);
    const prefs = getPlayerPreferences(storage);
    assert.equal(prefs.volume, 0.65);
    assert.equal(prefs.muted, true);
    assert.equal(prefs.playbackRate, 1.5);
    assert.equal(prefs.preferredProvider, 'vidnest');
  });

  it('persists valid subtitle size preferences and ignores invalid values', () => {
    const storage = createMemoryStorage();
    assert.equal(getPlayerPreferences(storage).subtitleSize, 'medium');
    savePlayerPreferences({ subtitleSize: 'large' }, storage);
    assert.equal(getPlayerPreferences(storage).subtitleSize, 'large');
    savePlayerPreferences({ subtitleSize: 'huge' }, storage);
    assert.equal(getPlayerPreferences(storage).subtitleSize, 'large');
    savePlayerPreferences({ subtitleSize: 'small' }, storage);
    assert.equal(getPlayerPreferences(storage).subtitleSize, 'small');
  });

  it('marks TV episodes watched on completion and supports manual watched toggles', () => {
    const storage = createMemoryStorage();

    // Completing an episode via >=95% progress marks it watched
    savePlaybackPosition(
      { mediaId: 1399, type: 'tv', season: 1, episode: 1, currentTime: 2950, duration: 3000, providerId: 'nova_native' },
      storage
    );
    assert.equal(isEpisodeWatched({ mediaId: 1399, season: 1, episode: 1 }, storage), true);
    assert.equal(isEpisodeWatched({ mediaId: 1399, season: 1, episode: 2 }, storage), false);
    assert.deepEqual(Object.keys(getAllWatchedEpisodes(storage)), ['tv:1399:s1:e1']);

    // Explicit mark / clear
    assert.equal(markEpisodeWatched({ mediaId: 1399, season: 1, episode: 2 }, storage), 'tv:1399:s1:e2');
    assert.equal(isEpisodeWatched({ mediaId: 1399, season: 1, episode: 2 }, storage), true);
    assert.equal(markEpisodeWatched({ mediaId: 1399, season: null, episode: 2 }, storage), null);
    assert.equal(markEpisodeWatched({ mediaId: 'bad id', season: 1, episode: 2 }, storage), null);

    clearEpisodeWatched({ mediaId: 1399, season: 1, episode: 1 }, storage);
    assert.equal(isEpisodeWatched({ mediaId: 1399, season: 1, episode: 1 }, storage), false);
    assert.equal(isEpisodeWatched({ mediaId: 1399, season: 1, episode: 2 }, storage), true);

    // Movies never enter the watched-episode map
    savePlaybackPosition(
      { mediaId: 550, type: 'movie', currentTime: 5000, duration: 5000, providerId: 'nova_native' },
      storage
    );
    assert.equal(getAllWatchedEpisodes(storage)['movie:550'], undefined);
  });
});

// ── 5. Episode Transitions & Embed PostMessage Parsing ──
describe('Embed postMessage parsing and episode continuity', () => {
  const vidnest = STREAM_PROVIDERS.find((p) => p.id === 'vidnest');

  it('parses Vidnest PLAYER_EVENT messages (play, pause, seeked, timeupdate, ended) from https://vidnest.fun', () => {
    const progressEvt = {
      origin: 'https://vidnest.fun',
      data: {
        type: 'PLAYER_EVENT',
        data: {
          event: 'timeupdate',
          currentTime: 142.5,
          duration: 3600,
        },
      },
    };

    const parsed = parseProviderMessage(progressEvt, vidnest, { mediaId: '76479', type: 'tv', season: 1, episode: 1 });
    assert.equal(parsed.event, 'timeupdate');
    assert.equal(parsed.currentTime, 142.5);
    assert.equal(parsed.duration, 3600);

    const endedEvt = {
      origin: 'https://vidnest.fun',
      data: {
        type: 'PLAYER_EVENT',
        data: { event: 'ended', currentTime: 3600, duration: 3600 },
      },
    };
    const endedParsed = parseProviderMessage(endedEvt, vidnest, { mediaId: '76479', type: 'tv', season: 1, episode: 1 });
    assert.equal(endedParsed.event, 'ended');
  });

  it('parses Vidnest MEDIA_DATA progress payloads including show_progress per episode', () => {
    const mediaDataEvt = {
      origin: 'https://vidnest.fun',
      data: {
        type: 'MEDIA_DATA',
        data: {
          '76479': {
            id: 76479,
            type: 'tv',
            title: 'The Boys',
            progress: { watched: 31.435372, duration: 3609.867 },
            last_season_watched: '1',
            last_episode_watched: '1',
            show_progress: {
              s1e1: {
                season: '1',
                episode: '1',
                progress: { watched: 31.435372, duration: 3609.867 },
              },
              s1e2: {
                season: '1',
                episode: '2',
                progress: { watched: 412.5, duration: 3500 },
              },
            },
          },
        },
      },
    };

    const parsedEp1 = parseProviderMessage(mediaDataEvt, vidnest, {
      mediaId: '76479',
      type: 'tv',
      season: 1,
      episode: 1,
    });
    assert.equal(parsedEp1.event, 'media_data');
    assert.equal(parsedEp1.currentTime, 31.435372);
    assert.equal(parsedEp1.duration, 3609.867);
    assert.equal(parsedEp1.season, 1);
    assert.equal(parsedEp1.episode, 1);
    assert.ok(parsedEp1.rawMediaData['76479']);

    const parsedEp2 = parseProviderMessage(mediaDataEvt, vidnest, {
      mediaId: '76479',
      type: 'tv',
      season: 1,
      episode: 2,
    });
    assert.equal(parsedEp2.currentTime, 412.5);
    assert.equal(parsedEp2.duration, 3500);

    // Mismatched media ID is ignored
    assert.equal(
      parseProviderMessage(mediaDataEvt, vidnest, { mediaId: '99999', type: 'tv', season: 1, episode: 1 }),
      null
    );
  });

  it('parses Vidlink PLAYER_EVENT (with mtmdbId) and MEDIA_DATA from https://vidlink.pro', () => {
    const vidlink = STREAM_PROVIDERS.find((p) => p.id === 'vidlink');
    const evt = {
      origin: 'https://vidlink.pro',
      data: {
        type: 'PLAYER_EVENT',
        data: {
          event: 'seeked',
          currentTime: 210,
          duration: 3600,
          mtmdbId: 94997,
          mediaType: 'tv',
          season: 1,
          episode: 2,
        },
      },
    };
    const parsed = parseProviderMessage(evt, vidlink, { mediaId: '94997', type: 'tv', season: 1, episode: 2 });
    assert.equal(parsed.event, 'seeked');
    assert.equal(parsed.currentTime, 210);
    assert.equal(parsed.season, 1);
    assert.equal(parsed.episode, 2);

    // Mismatched mtmdbId is rejected
    assert.equal(
      parseProviderMessage(evt, vidlink, { mediaId: '11111', type: 'tv', season: 1, episode: 2 }),
      null
    );
  });

  it('parses Cinesrc postMessage events (ready, timeupdate, nextepisode, error) from https://cinesrc.st', () => {
    const cinesrc = STREAM_PROVIDERS.find((p) => p.id === 'cinesrc');

    const timeEvt = {
      origin: 'https://cinesrc.st',
      data: { type: 'cinesrc:timeupdate', currentTime: 95.5, duration: 2400 },
    };
    const parsedTime = parseProviderMessage(timeEvt, cinesrc, { mediaId: '1396', type: 'tv' });
    assert.equal(parsedTime.event, 'timeupdate');
    assert.equal(parsedTime.currentTime, 95.5);
    assert.equal(parsedTime.duration, 2400);

    const nextEvt = {
      origin: 'https://cinesrc.st',
      data: { type: 'cinesrc:nextepisode', season: 1, episode: 3, internalNavigation: true, source: 'auto' },
    };
    const parsedNext = parseProviderMessage(nextEvt, cinesrc, { mediaId: '1396', type: 'tv' });
    assert.equal(parsedNext.event, 'nextepisode');
    assert.equal(parsedNext.season, 1);
    assert.equal(parsedNext.episode, 3);
    assert.equal(parsedNext.internalNavigation, true);

    const errEvt = {
      origin: 'https://cinesrc.st',
      data: { type: 'cinesrc:error', error: 'Stream unavailable' },
    };
    const parsedErr = parseProviderMessage(errEvt, cinesrc, { mediaId: '1396', type: 'tv' });
    assert.equal(parsedErr.event, 'error');
    assert.equal(parsedErr.error, 'Stream unavailable');
  });

  it('parses Vidly postMessage events (SYNC_HISTORY, VIDLY_PLAYER_EVENT, VIDLY_EXIT) from https://vidly.pro', () => {
    const vidly = STREAM_PROVIDERS.find((p) => p.id === 'vidly');

    const syncEvt = {
      origin: 'https://vidly.pro',
      data: {
        type: 'SYNC_HISTORY',
        data: { media_id: '1010581', media_type: 'movie', title: 'Test', duration: 7200, watched: 360 },
      },
    };
    const parsedSync = parseProviderMessage(syncEvt, vidly, { mediaId: '1010581', type: 'movie' });
    assert.equal(parsedSync.event, 'sync_history');
    assert.equal(parsedSync.currentTime, 360);
    assert.equal(parsedSync.duration, 7200);

    // Mismatched media_id is rejected
    assert.equal(parseProviderMessage(syncEvt, vidly, { mediaId: '999999', type: 'movie' }), null);

    const playerEvt = {
      origin: 'https://vidly.pro',
      data: {
        type: 'VIDLY_PLAYER_EVENT',
        data: { event: 'pause', currentTime: 400, duration: 7200 },
      },
    };
    const parsedPlayer = parseProviderMessage(playerEvt, vidly, { mediaId: '1010581', type: 'movie' });
    assert.equal(parsedPlayer.event, 'pause');
    assert.equal(parsedPlayer.currentTime, 400);

    const exitEvt = {
      origin: 'https://vidly.pro',
      data: { type: 'VIDLY_EXIT' },
    };
    assert.equal(parseProviderMessage(exitEvt, vidly, { mediaId: '1010581', type: 'movie' }).event, 'exit');
  });

  it('parses Vidbolt postMessage events (ready, timeupdate, durationchange, ended) from https://vidbolt.xyz', () => {
    const vidbolt = STREAM_PROVIDERS.find((p) => p.id === 'vidbolt');

    const timeEvt = {
      origin: 'https://vidbolt.xyz',
      data: { type: 'timeupdate', time: 245.2 },
    };
    const parsedTime = parseProviderMessage(timeEvt, vidbolt, { mediaId: '1007757', type: 'movie' });
    assert.equal(parsedTime.event, 'timeupdate');
    assert.equal(parsedTime.currentTime, 245.2);

    const durEvt = {
      origin: 'https://vidbolt.xyz',
      data: { type: 'durationchange', duration: 7200 },
    };
    const parsedDur = parseProviderMessage(durEvt, vidbolt, { mediaId: '1007757', type: 'movie' });
    assert.equal(parsedDur.event, 'durationchange');
    assert.equal(parsedDur.duration, 7200);

    const endedEvt = {
      origin: 'https://vidbolt.xyz',
      data: { type: 'ended' },
    };
    assert.equal(parseProviderMessage(endedEvt, vidbolt, { mediaId: '1007757', type: 'movie' }).event, 'ended');
  });

  it('ignores postMessage events for providers that do not declare postMessageEvents support', () => {
    const noEventsProvider = {
      id: 'no_events',
      mode: 'embed',
      origins: ['https://example.com'],
      capabilities: { postMessageEvents: false },
    };
    const evt = {
      origin: 'https://example.com',
      data: JSON.stringify({ event: 'timeupdate', currentTime: 50, id: '94997' }),
    };
    assert.equal(parseProviderMessage(evt, noEventsProvider, { mediaId: '94997', type: 'tv' }), null);
  });

  it('rejects spoofed origins and mismatched media IDs', () => {
    const spoofed = {
      origin: 'https://attacker.example.com',
      data: JSON.stringify({
        type: 'PLAYER_EVENT',
        data: { event: 'ended', id: '76479', season: 1, episode: 3 },
      }),
    };
    assert.equal(parseProviderMessage(spoofed, vidnest, { mediaId: '76479', type: 'tv' }), null);

    const wrongId = {
      origin: 'https://vidnest.fun',
      data: JSON.stringify({
        type: 'PLAYER_EVENT',
        data: { event: 'ended', id: '999999', season: 1, episode: 3 },
      }),
    };
    assert.equal(parseProviderMessage(wrongId, vidnest, { mediaId: '76479', type: 'tv' }), null);
  });
});

// ── 6. Live Backend API Integration (/api/stream-source & /api/sources/health) ──
describe('Backend /api/stream-source and /api/sources/health endpoints', () => {
  let server;
  let baseUrl;
  let resolverServer;
  let subtitleServer;
  let subtitleHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ subtitles: [] }));
  };
  const origCatalog = process.env.AUTHORIZED_STREAM_CATALOG_JSON;
  const origResolver = process.env.NOVA_HLS_RESOLVER_URL;
  const origSubtitlesSearch = process.env.NOVA_SUBTITLES_SEARCH_URL;
  const origIntroDb = process.env.NOVA_INTRODB_URL;

  async function startResolver(handler) {
    resolverServer = http.createServer(handler);
    await new Promise((resolve) => resolverServer.listen(0, '127.0.0.1', resolve));
    const { port } = resolverServer.address();
    process.env.NOVA_HLS_RESOLVER_URL = `http://127.0.0.1:${port}`;
  }

  beforeEach(async () => {
    subtitleHandler = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ subtitles: [] }));
    };
    subtitleServer = http.createServer((req, res) => subtitleHandler(req, res));
    await new Promise((resolve) => subtitleServer.listen(0, '127.0.0.1', resolve));
    process.env.NOVA_SUBTITLES_SEARCH_URL = `http://127.0.0.1:${subtitleServer.address().port}/search`;
    process.env.NOVA_INTRODB_URL = `http://127.0.0.1:${subtitleServer.address().port}/media`;

    const { default: app } = await import('../api/index.js');
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    if (origCatalog === undefined) delete process.env.AUTHORIZED_STREAM_CATALOG_JSON;
    else process.env.AUTHORIZED_STREAM_CATALOG_JSON = origCatalog;
    if (origResolver === undefined) delete process.env.NOVA_HLS_RESOLVER_URL;
    else process.env.NOVA_HLS_RESOLVER_URL = origResolver;
    if (origSubtitlesSearch === undefined) delete process.env.NOVA_SUBTITLES_SEARCH_URL;
    else process.env.NOVA_SUBTITLES_SEARCH_URL = origSubtitlesSearch;
    if (origIntroDb === undefined) delete process.env.NOVA_INTRODB_URL;
    else process.env.NOVA_INTRODB_URL = origIntroDb;
    if (subtitleServer) {
      await new Promise((resolve) => subtitleServer.close(resolve));
      subtitleServer = null;
    }
    if (resolverServer) {
      await new Promise((resolve) => resolverServer.close(resolve));
      resolverServer = null;
    }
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

    // /api/hls-proxy rejects non-HTTPS & private SSRF hosts
    const badProxyRes = await fetch(`${baseUrl}/api/hls-proxy?url=${encodeURIComponent('http://127.0.0.1:3001/api/health')}`);
    assert.equal(badProxyRes.status, 400);
    const badPrivateRes = await fetch(`${baseUrl}/api/hls-proxy?url=${encodeURIComponent('https://169.254.169.254/latest/meta-data')}`);
    assert.equal(badPrivateRes.status, 400);

    // rewriteHlsPlaylist rewrites EXT-X-MEDIA, EXT-X-MAP, EXT-X-KEY, and segment lines
    const { rewriteHlsPlaylist } = await import('../api/index.js');
    const sample = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key/0"',
      '#EXTINF:6.0,',
      'https://cdn.example.com/seg1.png',
    ].join('\n');
    const rewritten = rewriteHlsPlaylist(sample, 'https://cdn.example.com/p/playlist');
    assert.ok(rewritten.includes('URI="/api/hls-proxy?url=https%3A%2F%2Fcdn.example.com%2Fp%2Finit.mp4"'));
    assert.ok(rewritten.includes('URI="/api/hls-proxy?url=https%3A%2F%2Fcdn.example.com%2Fkey%2F0"'));
    assert.ok(rewritten.includes('/api/hls-proxy?url=https%3A%2F%2Fcdn.example.com%2Fseg1.png'));
  });

  it('extracts ad-free HLS via the configured resolver and caches the result', async () => {
    const calls = [];
    await startResolver((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      calls.push(u);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, manifestUrl: 'https://cdn.example.com/hls/extracted-master.m3u8' }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991001&type=movie`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.provider, 'nova_native');
    assert.equal(body.authorized, false);
    assert.equal(body.resolvedBy, 'hls-extraction');
    assert.equal(body.format, 'hls');
    assert.equal(body.mimeType, 'application/vnd.apple.mpegurl');
    assert.equal(
      body.url,
      `/api/hls-proxy?url=${encodeURIComponent('https://cdn.example.com/hls/extracted-master.m3u8')}`
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].pathname, '/api/hls');
    assert.ok(calls[0].searchParams.get('url').includes('cinesrc.st'));
    assert.equal(calls[0].searchParams.get('timeout'), '20000');

    // Cached: second request does not hit the resolver again
    const res2 = await fetch(`${baseUrl}/api/stream-source?tmdbId=991001&type=movie`);
    assert.equal(res2.status, 200);
    assert.equal((await res2.json()).resolvedBy, 'hls-extraction');
    assert.equal(calls.length, 1);

    // TV episodes resolve through the same extractor with their own cache key
    const tvRes = await fetch(`${baseUrl}/api/stream-source?tmdbId=991001&type=tv&season=2&episode=5`);
    assert.equal(tvRes.status, 200);
    const tvBody = await tvRes.json();
    assert.equal(tvBody.provider, 'nova_native');
    assert.equal(tvBody.resolvedBy, 'hls-extraction');
    assert.equal(calls.length, 2);
  });

  it('falls back from Cinesrc through BingeAPI to Vidnest when earlier extractions fail', async () => {
    const calls = [];
    await startResolver((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      calls.push(u);
      const embed = u.searchParams.get('url') || '';
      if (embed.includes('cinesrc.st') || embed.includes('bingeapi.st')) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, manifestUrl: 'https://cdn.example.com/hls/vidnest-master.m3u8' }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991002&type=movie`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.provider, 'nova_native');
    assert.equal(body.resolvedBy, 'hls-extraction');
    assert.equal(
      body.url,
      `/api/hls-proxy?url=${encodeURIComponent('https://cdn.example.com/hls/vidnest-master.m3u8')}`
    );
    assert.equal(calls.length, 3);
    assert.ok(calls[0].searchParams.get('url').includes('cinesrc.st'));
    assert.ok(calls[1].searchParams.get('url').includes('bingeapi.st'));
    assert.ok(calls[2].searchParams.get('url').includes('vidnest.fun'));
  });

  it('returns structured 404 when every extraction candidate fails', async () => {
    const calls = [];
    await startResolver((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      calls.push(u);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991003&type=movie`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'NO_AUTHORIZED_SOURCE');
    assert.equal(calls.length, 3);
    assert.ok(calls[2].searchParams.get('url').includes('vidnest.fun'));
  });

  it('falls back to BingeAPI when Cinesrc extraction fails', async () => {
    const calls = [];
    await startResolver((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      calls.push(u);
      const embed = u.searchParams.get('url') || '';
      if (embed.includes('bingeapi.st')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, manifestUrl: 'https://cdn.example.com/hls/bingeapi-master.m3u8' }));
        return;
      }
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991004&type=movie`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.provider, 'nova_native');
    assert.equal(body.resolvedBy, 'hls-extraction');
    assert.equal(
      body.url,
      `/api/hls-proxy?url=${encodeURIComponent('https://cdn.example.com/hls/bingeapi-master.m3u8')}`
    );
    assert.equal(calls.length, 2);
    assert.ok(calls[1].searchParams.get('url').includes('bingeapi.st'));
  });

  it('includes normalized subtitles (English first) for extracted streams', async () => {
    let searchBody = null;
    subtitleHandler = (req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        searchBody = JSON.parse(raw || '{}');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          subtitles: [
            { language: 'es', display: 'Spanish', url: 'https://subs.example.com/es.srt', format: 'srt', forced: false, matchScore: 80 },
            { language: 'en', display: 'English', url: 'https://subs.example.com/en-forced.srt', format: 'srt', forced: true, matchScore: 95 },
            { language: 'en', display: 'English', url: 'https://subs.example.com/en.srt', format: 'srt', forced: false, matchScore: 90 },
          ],
        }));
      });
    };
    await startResolver((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, manifestUrl: 'https://cdn.example.com/hls/subs-master.m3u8' }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991005&type=movie`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(searchBody.tmdbId, '991005');
    assert.equal(body.subtitles.length, 3);
    assert.equal(body.subtitles[0].label, 'English');
    assert.equal(body.subtitles[0].lang, 'en');
    assert.ok(body.subtitles[0].url.startsWith('/api/subtitle-proxy?url='));
    assert.ok(decodeURIComponent(body.subtitles[0].url).includes('en.srt'));
    assert.equal(body.subtitles[1].label, 'English (Forced)');
    assert.equal(body.subtitles[2].label, 'Spanish');
  });

  it('rejects manifests with missing segments and falls through to the next candidate', async () => {
    const origin = http.createServer((req, res) => {
      const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n1080p/playlist.jpg\n';
      const variant = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10.0,\nplaylist_000.jpg\n';
      if (req.url.startsWith('/broken/master.m3u8')) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); res.end(master); }
      else if (req.url.startsWith('/broken/1080p/playlist.jpg')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(variant); }
      else if (req.url.startsWith('/broken/1080p/init.mp4')) { res.writeHead(404); res.end('nope'); }
      else if (req.url.startsWith('/good/master.m3u8')) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); res.end(master); }
      else if (req.url.startsWith('/good/1080p/playlist.jpg')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(variant); }
      else if (req.url.startsWith('/good/1080p/init.mp4')) { res.writeHead(200, { 'Content-Type': 'video/mp4' }); res.end(Buffer.from([0, 0, 0, 24])); }
      else if (req.url.startsWith('/good/1080p/playlist_000.jpg')) { res.writeHead(200, { 'Content-Type': 'video/MP2T' }); res.end(Buffer.from([0x47, 0x40])); }
      else { res.writeHead(404); res.end(); }
    });
    await new Promise((resolve) => origin.listen(0, '127.0.0.1', resolve));
    try {
      const originBase = `http://127.0.0.1:${origin.address().port}`;
      process.env.NOVA_VERIFY_ALL_MANIFESTS = '1';
      await startResolver((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        const embed = u.searchParams.get('url') || '';
        const flavor = embed.includes('bingeapi.st') ? 'good' : 'broken';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, manifestUrl: `${originBase}/${flavor}/master.m3u8` }));
      });

      const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991009&type=movie`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(
        decodeURIComponent(body.url).includes('/good/master.m3u8'),
        `expected fallback to good manifest, got: ${body.url}`
      );
    } finally {
      delete process.env.NOVA_VERIFY_ALL_MANIFESTS;
      await new Promise((resolve) => origin.close(resolve));
    }
  });

  it('includes normalized skip segments (recap/intro/credits) for extracted streams', async () => {
    subtitleHandler = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url.startsWith('/media')) {
        res.end(JSON.stringify({
          intro: [{ start_ms: 95000, end_ms: 259000 }],
          recap: [{ start_ms: 0, end_ms: 60000 }],
          credits: [{ start_ms: 2786000, end_ms: null }],
        }));
        return;
      }
      res.end(JSON.stringify({ subtitles: [] }));
    };
    await startResolver((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, manifestUrl: 'https://cdn.example.com/hls/skip-master.m3u8' }));
    });

    const res = await fetch(`${baseUrl}/api/stream-source?tmdbId=991011&type=tv&season=1&episode=1`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.skipSegments, [
      { type: 'recap', label: 'Skip Recap', startSec: 0, endSec: 60 },
      { type: 'intro', label: 'Skip Intro', startSec: 95, endSec: 259 },
      { type: 'credits', label: 'Skip Credits', startSec: 2786, endSec: null },
    ]);
  });

  it('serves subtitle tracks from /api/subtitles in the frontend shape', async () => {
    subtitleHandler = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        subtitles: [
          { language: 'en', display: 'English', url: 'https://subs.example.com/en.srt', format: 'srt', forced: false, matchScore: 90 },
        ],
      }));
    };

    const res = await fetch(`${baseUrl}/api/subtitles?id=991010`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data));
    assert.equal(data[0].display, 'English');
    assert.equal(data[0].language, 'en');
    assert.ok(data[0].url.startsWith('/api/subtitle-proxy?url='));
  });

  it('subtitle proxy decodes legacy encodings and blocks private hosts', async () => {
    const origin = http.createServer((req, res) => {
      const srt = '1\r\n00:00:01,000 --> 00:00:02,000\r\nCaf\xe9 ferm\xe9\r\n';
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(Buffer.from(srt, 'latin1'));
    });
    await new Promise((resolve) => origin.listen(0, '127.0.0.1', resolve));
    try {
      const upstream = `http://127.0.0.1:${origin.address().port}/en.srt?encoding=CP1252&format=srt`;
      const res = await fetch(`${baseUrl}/api/subtitle-proxy?url=${encodeURIComponent(upstream)}`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes('Café fermé'), `expected decoded text, got: ${text.slice(0, 120)}`);

      const blocked = await fetch(
        `${baseUrl}/api/subtitle-proxy?url=${encodeURIComponent('https://169.254.169.254/latest/meta-data')}`
      );
      assert.equal(blocked.status, 400);
    } finally {
      await new Promise((resolve) => origin.close(resolve));
    }
  });
});

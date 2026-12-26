/**
 * Streaming Source Provider Registry, URL builders, direct-stream resolvers,
 * and provider-specific postMessage parsers.
 */

import {
  validateMediaContext,
  parseAndValidateUrl,
  validateDirectStreamUrl,
  validateEmbedOrigin,
} from './urlValidator.js';

export const StreamErrorCode = Object.freeze({
  INVALID_MEDIA: 'INVALID_MEDIA',
  INVALID_PROVIDER: 'INVALID_PROVIDER',
  INVALID_URL: 'INVALID_URL',
  TIMEOUT: 'TIMEOUT',
  NETWORK_ERROR: 'NETWORK_ERROR',
  HTTP_ERROR: 'HTTP_ERROR',
  NO_STREAM: 'NO_STREAM',
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  MEDIA_ERROR: 'MEDIA_ERROR',
  EMBED_TIMEOUT: 'EMBED_TIMEOUT',
  ALL_FAILED: 'ALL_FAILED',
  ABORTED: 'ABORTED',
});

export function createStreamError(code, message, details = {}) {
  return {
    code: code || StreamErrorCode.NETWORK_ERROR,
    message: message || 'Streaming source error.',
    ...details,
  };
}

/**
 * Declarative provider registry.
 * - `mode`: 'direct' (resolved to HLS/MP4 for NovaPlayer) or 'embed' (iframe)
 * - `authorized`: true for first-party/authorized direct stream endpoints
 * - `origins`: allowed postMessage origins for embed providers
 */
export const STREAM_PROVIDERS = [
  {
    id: 'videasy',
    name: 'VidEasy (Default)',
    shortName: 'VidEasy',
    base: 'https://player.videasy.net',
    mode: 'embed',
    authorized: false,
    priority: 10,
    timeoutMs: 12000,
    origins: ['https://player.videasy.net'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: false,
      autoNext: true,
      postMessageEvents: true,
    },
  },
  {
    id: 'vidsync',
    name: 'VidSync',
    shortName: 'VidSync',
    base: 'https://vidsync.xyz/embed',
    mode: 'embed',
    authorized: false,
    priority: 20,
    timeoutMs: 12000,
    origins: ['https://vidsync.xyz'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: false,
      subtitles: false,
      autoNext: true,
      postMessageEvents: true,
    },
  },
  {
    id: 'vidsrc',
    name: 'VidSrc',
    shortName: 'VidSrc',
    base: 'https://vidsrc.to/embed',
    mode: 'embed',
    authorized: false,
    priority: 30,
    timeoutMs: 12000,
    origins: ['https://vidsrc.to'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: false,
      subtitles: true,
      autoNext: false,
      postMessageEvents: true,
    },
  },
  {
    id: 'vidking',
    name: 'VidKing',
    shortName: 'VidKing',
    base: 'https://www.vidking.net/embed',
    mode: 'embed',
    authorized: false,
    priority: 40,
    timeoutMs: 12000,
    origins: ['https://www.vidking.net', 'https://vidking.net'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: false,
      autoNext: true,
      postMessageEvents: true,
    },
  },
  {
    id: 'vidphantom',
    name: 'VidPhantom',
    shortName: 'VidPhantom',
    base: 'https://vidphantom.com',
    mode: 'embed',
    authorized: false,
    priority: 50,
    timeoutMs: 12000,
    origins: ['https://vidphantom.com'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: false,
      subtitles: false,
      autoNext: true,
      postMessageEvents: true,
    },
  },
  {
    id: 'nova_native',
    name: 'NOVA Native (HLS)',
    shortName: 'NOVA Native',
    base: 'internal',
    mode: 'direct',
    authorized: true,
    priority: 5,
    timeoutMs: 10000,
    origins: [],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: true,
      autoNext: true,
      postMessageEvents: false,
      hls: true,
      mp4: true,
    },
  },
  {
    id: 'zenith',
    name: 'Zenith',
    shortName: 'Zenith',
    base: 'https://movie-scraper-sooty.vercel.app',
    mode: 'direct',
    authorized: false,
    priority: 60,
    timeoutMs: 10000,
    origins: ['https://movie-scraper-sooty.vercel.app'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: true,
      autoNext: true,
      postMessageEvents: false,
      hls: true,
      mp4: true,
    },
  },
  {
    id: 'flixquest',
    name: 'FlixQuest (vixsrc)',
    shortName: 'FlixQuest',
    base: 'https://flixquest-scraper-five.vercel.app',
    mode: 'direct',
    authorized: false,
    priority: 70,
    timeoutMs: 10000,
    origins: ['https://flixquest-scraper-five.vercel.app'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: true,
      autoNext: true,
      postMessageEvents: false,
      hls: true,
      mp4: true,
    },
  },
];

export const DEFAULT_EMBED_PROVIDER_ID = 'videasy';

export function getProviderById(providerId) {
  return STREAM_PROVIDERS.find((p) => p.id === providerId) || null;
}

export function isDirectProvider(providerId) {
  const provider = getProviderById(providerId);
  return provider?.mode === 'direct';
}

export function isProviderCompatibleWithMedia(provider, media) {
  if (!provider || !media) return false;
  if (media.type === 'tv' && !provider.capabilities?.tv) return false;
  if (media.type === 'movie' && !provider.capabilities?.movies) return false;
  return true;
}

/**
 * Builds and validates a provider-specific embed URL.
 * Returns null if the provider is not an embed provider or media context is invalid.
 */
export function buildProviderEmbedUrl(providerId, mediaInput, options = {}) {
  const provider = getProviderById(providerId);
  if (!provider || provider.mode !== 'embed') return null;

  const { valid, media } = validateMediaContext(mediaInput);
  if (!valid || !media) return null;

  const id = encodeURIComponent(media.mediaId);
  const isTv = media.type === 'tv';
  const season = media.season;
  const episode = media.episode;

  const autoPlay = options.autoPlay !== false;
  const autoNext = options.autoNext !== false;
  const startTime = Number.isFinite(options.startTime) && options.startTime >= 5
    ? Math.floor(options.startTime)
    : 0;
  const color = typeof options.color === 'string' && /^[0-9a-fA-F]{6}$/.test(options.color)
    ? options.color
    : 'e50914';

  let rawUrl = null;

  switch (provider.id) {
    case 'videasy': {
      const params = new URLSearchParams({ color, overlay: 'true' });
      if (isTv) {
        params.set('nextEpisode', 'true');
        params.set('episodeSelector', 'true');
        if (autoNext) params.set('autoplayNextEpisode', 'true');
      }
      if (startTime > 0) params.set('progress', String(startTime));
      const path = isTv ? `/tv/${id}/${season}/${episode}` : `/movie/${id}`;
      rawUrl = `https://player.videasy.net${path}?${params.toString()}`;
      break;
    }

    case 'vidsync': {
      const params = new URLSearchParams({
        autoPlay: String(autoPlay),
        theme: color,
      });
      if (isTv && autoNext) params.set('autoNext', 'true');
      const path = isTv ? `/embed/tv/${id}/${season}/${episode}` : `/embed/movie/${id}`;
      rawUrl = `https://vidsync.xyz${path}?${params.toString()}`;
      break;
    }

    case 'vidsrc': {
      // VidSrc supports TMDB ID or IMDB ID (with tt prefix)
      const vidsrcId = encodeURIComponent(media.tmdbId || media.imdbId || media.mediaId);
      const path = isTv ? `/embed/tv/${vidsrcId}/${season}/${episode}` : `/embed/movie/${vidsrcId}`;
      rawUrl = `https://vidsrc.to${path}`;
      break;
    }

    case 'vidking': {
      const params = new URLSearchParams({
        color,
        autoPlay: String(autoPlay),
      });
      if (isTv) {
        params.set('nextEpisode', 'true');
        params.set('episodeSelector', 'true');
      }
      if (startTime > 0) params.set('progress', String(startTime));
      const path = isTv ? `/embed/tv/${id}/${season}/${episode}` : `/embed/movie/${id}`;
      rawUrl = `https://www.vidking.net${path}?${params.toString()}`;
      break;
    }

    case 'vidphantom': {
      const params = new URLSearchParams({
        primaryColor: color,
        accentColor: color,
        iconColor: 'ffffff',
        backdropColor: '000000',
        autoplay: String(autoPlay),
        nextbutton: String(isTv && autoNext),
        icons: 'rounded',
        poster: 'false',
      });
      const path = isTv ? `/tv/${id}/${season}/${episode}` : `/movie/${id}`;
      rawUrl = `https://vidphantom.com${path}?${params.toString()}`;
      break;
    }

    default:
      return null;
  }

  const check = parseAndValidateUrl(rawUrl);
  return check.valid ? check.url : null;
}

/**
 * Backward-compatible helpers (re-exported by src/tmdb.js).
 */
export function getMovieEmbedUrl(tmdbId, provider = DEFAULT_EMBED_PROVIDER_ID, options = {}) {
  return buildProviderEmbedUrl(provider, { id: tmdbId, type: 'movie' }, options);
}

export function getTVEmbedUrl(tmdbId, season, episode, provider = DEFAULT_EMBED_PROVIDER_ID, options = {}) {
  return buildProviderEmbedUrl(
    provider,
    { id: tmdbId, type: 'tv', season: season || 1, episode: episode || 1 },
    options
  );
}

/**
 * Fetch wrapper with timeout + external AbortSignal support.
 */
async function fetchJsonWithTimeout(url, { signal, timeoutMs = 10000, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      throw createStreamError(StreamErrorCode.ABORTED, 'Request aborted.');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      let errorMsg = `Provider returned HTTP ${response.status}`;
      let errorCode = StreamErrorCode.HTTP_ERROR;
      try {
        const body = await response.json();
        if (body?.error) errorMsg = body.error;
        if (body?.code === 'NO_AUTHORIZED_SOURCE') errorCode = StreamErrorCode.NO_STREAM;
      } catch {
        // Response was not JSON
      }
      throw createStreamError(errorCode, errorMsg, { status: response.status });
    }

    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType && !contentType.includes('json') && !contentType.includes('text/plain')) {
      throw createStreamError(
        StreamErrorCode.NO_STREAM,
        `Unexpected response content-type: ${contentType}`
      );
    }

    try {
      return await response.json();
    } catch {
      throw createStreamError(StreamErrorCode.NO_STREAM, 'Provider returned malformed JSON.');
    }
  } catch (err) {
    if (err && err.code && Object.values(StreamErrorCode).includes(err.code)) {
      throw err;
    }
    if (timedOut) {
      throw createStreamError(StreamErrorCode.TIMEOUT, `Provider timed out after ${timeoutMs}ms.`);
    }
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw createStreamError(StreamErrorCode.ABORTED, 'Request aborted.');
    }
    throw createStreamError(StreamErrorCode.NETWORK_ERROR, err?.message || 'Network connection error.');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Resolves a direct stream URL (HLS/MP4/WebM) for a 'direct' provider.
 * Returns `{ url, format, mimeType, subtitles, providerId, authorized }`.
 */
export async function resolveDirectSource(providerId, mediaInput, options = {}) {
  const provider = getProviderById(providerId);
  if (!provider || provider.mode !== 'direct') {
    throw createStreamError(StreamErrorCode.INVALID_PROVIDER, `Not a direct provider: "${providerId}".`);
  }

  const { valid, media, error } = validateMediaContext(mediaInput);
  if (!valid || !media) {
    throw createStreamError(StreamErrorCode.INVALID_MEDIA, error || 'Invalid media context.');
  }

  const timeoutMs = options.timeoutMs || provider.timeoutMs || 10000;
  const fetchImpl = options.fetchImpl || fetch;
  const signal = options.signal;

  // 1. Authorized first-party provider: check inline item sources first, then /api/stream-source
  if (provider.id === 'nova_native') {
    const inlineCandidates = [];
    if (Array.isArray(media.sources)) {
      for (const s of media.sources) {
        if (s && typeof s.url === 'string') {
          inlineCandidates.push({ url: s.url, mimeType: s.mimeType || s.type || '' });
        }
      }
    }
    if (media.streamUrl) {
      inlineCandidates.push({ url: media.streamUrl, mimeType: '' });
    }

    for (const candidate of inlineCandidates) {
      const checked = validateDirectStreamUrl(candidate.url, {
        mimeType: candidate.mimeType,
        allowRelative: true,
      });
      if (checked.valid) {
        return {
          url: checked.url,
          format: checked.format,
          mimeType: candidate.mimeType || (checked.format === 'hls' ? 'application/vnd.apple.mpegurl' : ''),
          subtitles: [],
          providerId: provider.id,
          authorized: true,
        };
      }
    }

    const params = new URLSearchParams({
      tmdbId: media.mediaId,
      type: media.type,
    });
    if (media.title) params.set('title', media.title);
    if (media.type === 'tv') {
      params.set('season', String(media.season));
      params.set('episode', String(media.episode));
    }

    const data = await fetchJsonWithTimeout(`/api/stream-source?${params.toString()}`, {
      signal,
      timeoutMs,
      fetchImpl,
    });

    if (!data?.success || !data?.url) {
      throw createStreamError(
        StreamErrorCode.NO_STREAM,
        data?.error || 'No authorized direct stream available for this title.'
      );
    }

    const checked = validateDirectStreamUrl(data.url, {
      mimeType: data.mimeType || '',
      allowRelative: true,
    });
    if (!checked.valid) {
      throw createStreamError(StreamErrorCode.INVALID_URL, checked.error || 'Invalid stream URL returned.');
    }

    return {
      url: checked.url,
      format: data.format || checked.format,
      mimeType: data.mimeType || '',
      subtitles: Array.isArray(data.subtitles) ? data.subtitles : [],
      providerId: provider.id,
      authorized: true,
    };
  }

  // 2. Isolated external scraper adapters
  if (provider.id === 'flixquest') {
    const endpoint = media.type === 'tv'
      ? `https://flixquest-scraper-five.vercel.app/vixsrc/stream-tv?tmdbId=${encodeURIComponent(media.mediaId)}&season=${media.season}&episode=${media.episode}`
      : `https://flixquest-scraper-five.vercel.app/vixsrc/stream-movie?tmdbId=${encodeURIComponent(media.mediaId)}`;

    const data = await fetchJsonWithTimeout(endpoint, { signal, timeoutMs, fetchImpl });
    const rawUrl = data?.success && Array.isArray(data?.links) && data.links[0]?.url ? data.links[0].url : null;
    if (!rawUrl) {
      throw createStreamError(StreamErrorCode.NO_STREAM, data?.error || 'No streams found from FlixQuest.');
    }
    const checked = validateDirectStreamUrl(rawUrl, { mimeType: data.links[0]?.type || '' });
    if (!checked.valid) {
      throw createStreamError(StreamErrorCode.INVALID_URL, checked.error || 'Invalid FlixQuest stream URL.');
    }
    return {
      url: checked.url,
      format: checked.format,
      mimeType: data.links[0]?.type || '',
      subtitles: [],
      providerId: provider.id,
      authorized: false,
    };
  }

  if (provider.id === 'zenith') {
    const endpoint = media.type === 'tv'
      ? `https://movie-scraper-sooty.vercel.app/api?id=${encodeURIComponent(media.mediaId)}&s=${media.season}&e=${media.episode}`
      : `https://movie-scraper-sooty.vercel.app/api?id=${encodeURIComponent(media.mediaId)}`;

    const data = await fetchJsonWithTimeout(endpoint, { signal, timeoutMs, fetchImpl });
    if (!data?.url) {
      throw createStreamError(StreamErrorCode.NO_STREAM, data?.error || 'No stream found from Zenith.');
    }
    const innerChecked = validateDirectStreamUrl(data.url);
    if (!innerChecked.valid) {
      throw createStreamError(StreamErrorCode.INVALID_URL, innerChecked.error || 'Invalid Zenith target URL.');
    }
    const proxiedUrl = `https://movie-scraper-sooty.vercel.app/api?url=${encodeURIComponent(innerChecked.url)}`;
    const proxiedChecked = validateDirectStreamUrl(proxiedUrl, {
      mimeType: innerChecked.format === 'hls' ? 'application/vnd.apple.mpegurl' : '',
    });
    if (!proxiedChecked.valid) {
      throw createStreamError(StreamErrorCode.INVALID_URL, proxiedChecked.error || 'Invalid Zenith proxy URL.');
    }
    return {
      url: proxiedChecked.url,
      format: innerChecked.format !== 'unknown' ? innerChecked.format : proxiedChecked.format,
      mimeType: innerChecked.format === 'hls' ? 'application/vnd.apple.mpegurl' : '',
      subtitles: [],
      providerId: provider.id,
      authorized: false,
    };
  }

  throw createStreamError(StreamErrorCode.INVALID_PROVIDER, `Unsupported direct provider: "${providerId}".`);
}

/**
 * Parses and validates postMessage events sent by embed iframe providers.
 * Enforces origin validation against the active provider's registered origins.
 *
 * @param {MessageEvent} event
 * @param {object} activeProvider
 * @param {{ mediaId: string, type: 'movie' | 'tv' }} media
 * @returns {{ event: string | null, currentTime: number | null, duration: number | null, progress: number | null, season: number | null, episode: number | null } | null}
 */
export function parseProviderMessage(event, activeProvider, media) {
  if (!event || !activeProvider || activeProvider.mode !== 'embed') return null;

  // Validate origin strictly against the active provider's allowed origins
  if (!validateEmbedOrigin(event.origin, activeProvider.origins)) {
    return null;
  }

  let data;
  try {
    data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
  } catch {
    return null;
  }

  if (!data || typeof data !== 'object') return null;

  const payload = data.type === 'PLAYER_EVENT' && data.data && typeof data.data === 'object'
    ? data.data
    : (data.data && typeof data.data === 'object' ? data.data : data);

  // If payload includes a media ID, ensure it matches the currently playing title
  const payloadId = payload.id ?? data.id;
  if (payloadId !== undefined && payloadId !== null && media?.mediaId) {
    if (String(payloadId).trim() !== String(media.mediaId).trim()) {
      return null;
    }
  }

  const eventName = typeof payload.event === 'string' ? payload.event.toLowerCase() : null;

  const rawTime = payload.currentTime ?? payload.timestamp;
  const currentTime =
    typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime >= 0 && rawTime < 86400
      ? rawTime
      : null;

  const rawDuration = payload.duration;
  const duration =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
      ? rawDuration
      : null;

  const rawProgress = payload.progress;
  const progress =
    typeof rawProgress === 'number' && Number.isFinite(rawProgress) && rawProgress >= 0 && rawProgress <= 100
      ? rawProgress
      : null;

  const sRaw = Number(
    payload.season ?? data.season ?? data.detail?.season ?? payload.last_season_watched
  );
  const eRaw = Number(
    payload.episode ?? data.episode ?? data.detail?.episode ?? payload.last_episode_watched
  );

  const season = Number.isInteger(sRaw) && sRaw >= 1 && sRaw <= 500 ? sRaw : null;
  const episode = Number.isInteger(eRaw) && eRaw >= 1 && eRaw <= 5000 ? eRaw : null;

  if (!eventName && currentTime === null && season === null && episode === null) {
    return null;
  }

  return {
    event: eventName,
    currentTime,
    duration,
    progress,
    season,
    episode,
  };
}

/**
 * URL parsing, validation, and stream format detection for NOVA Streaming.
 */

const ALLOWED_PROTOCOLS = new Set(['https:', 'http:']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Validates and normalizes a media playback context.
 * @param {object} input
 * @returns {{ valid: boolean, media: object | null, error: string | null }}
 */
export function validateMediaContext(input) {
  if (!input || typeof input !== 'object') {
    return { valid: false, media: null, error: 'Missing media context.' };
  }

  const type =
    input.type === 'tv' || input.type === 'movie' || input.type === 'anime' || input.type === 'animepahe'
      ? input.type
      : null;
  if (!type) {
    return { valid: false, media: null, error: `Unsupported media type: "${input.type}".` };
  }

  const isAnime = type === 'anime' || type === 'animepahe';
  const rawId = isAnime ? (input.anilistId ?? input.malId ?? input.id) : (input.tmdbId ?? input.id);
  const mediaId = rawId !== undefined && rawId !== null ? String(rawId).trim() : '';
  if (isAnime) {
    if (!mediaId || !/^\d{1,12}$/.test(mediaId)) {
      return { valid: false, media: null, error: `Invalid anime ID: "${mediaId}".` };
    }
  } else if (!mediaId || !/^(tt\d{5,12}|\d{1,12})$/.test(mediaId)) {
    return { valid: false, media: null, error: `Invalid media ID: "${mediaId}".` };
  }

  const rawAnilistId = input.anilistId !== undefined && input.anilistId !== null ? String(input.anilistId).trim() : '';
  const rawMalId = input.malId !== undefined && input.malId !== null ? String(input.malId).trim() : '';
  const anilistId = isAnime
    ? (/^\d{1,12}$/.test(rawAnilistId) ? rawAnilistId : (!rawMalId ? mediaId : null))
    : null;
  const malId = isAnime
    ? (/^\d{1,12}$/.test(rawMalId) ? rawMalId : (!rawAnilistId ? mediaId : null))
    : null;

  let season = null;
  let episode = null;
  let subOrDub = null;
  if (type === 'tv') {
    const s = Number(input.season ?? 1);
    const e = Number(input.episode ?? 1);
    if (!Number.isInteger(s) || s < 1 || s > 500) {
      return { valid: false, media: null, error: `Invalid season number: "${input.season}".` };
    }
    if (!Number.isInteger(e) || e < 1 || e > 5000) {
      return { valid: false, media: null, error: `Invalid episode number: "${input.episode}".` };
    }
    season = s;
    episode = e;
  } else if (isAnime) {
    const e = Number(input.episode ?? 1);
    if (!Number.isInteger(e) || e < 1 || e > 5000) {
      return { valid: false, media: null, error: `Invalid episode number: "${input.episode}".` };
    }
    const rawSubOrDub = input.subOrDub ?? input.audio ?? 'sub';
    const normalizedSubOrDub = String(rawSubOrDub).trim().toLowerCase();
    if (!normalizedSubOrDub || !/^[a-z0-9_-]{1,24}$/.test(normalizedSubOrDub)) {
      return { valid: false, media: null, error: `Invalid sub/dub preference: "${rawSubOrDub}".` };
    }
    episode = e;
    subOrDub = normalizedSubOrDub;
  }

  const imdbId =
    typeof input.imdbId === 'string' && /^tt\d{5,12}$/.test(input.imdbId.trim())
      ? input.imdbId.trim()
      : null;

  return {
    valid: true,
    media: {
      mediaId,
      tmdbId: !isAnime && /^\d+$/.test(mediaId) ? mediaId : null,
      anilistId,
      malId,
      imdbId: !isAnime ? (imdbId || (mediaId.startsWith('tt') ? mediaId : null)) : null,
      type,
      season,
      episode,
      subOrDub,
      title: typeof input.title === 'string' ? input.title.trim() : '',
      streamUrl: typeof input.streamUrl === 'string' ? input.streamUrl.trim() : null,
      sources: Array.isArray(input.sources) ? input.sources : null,
    },
    error: null,
  };
}

/**
 * Parses and validates an HTTP(S) URL.
 * Rejects dangerous protocols (javascript:, data:, blob:, file:) and malformed URLs.
 *
 * @param {string} rawUrl
 * @param {{ allowHttp?: boolean, allowRelative?: boolean, baseOrigin?: string }} [options]
 * @returns {{ valid: boolean, url: string | null, parsed: URL | null, error: string | null }}
 */
export function parseAndValidateUrl(rawUrl, options = {}) {
  const {
    allowHttp = false,
    allowRelative = false,
    baseOrigin = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nova.local',
  } = options;

  if (typeof rawUrl !== 'string') {
    return { valid: false, url: null, parsed: null, error: 'URL must be a string.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, url: null, parsed: null, error: 'URL is empty.' };
  }

  // Reject control characters or whitespace inside URL
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { valid: false, url: null, parsed: null, error: 'URL contains control characters.' };
  }

  let parsed;
  try {
    if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      parsed = new URL(trimmed, baseOrigin);
    } else {
      parsed = new URL(trimmed);
    }
  } catch {
    return { valid: false, url: null, parsed: null, error: 'Malformed URL.' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      valid: false,
      url: null,
      parsed: null,
      error: `Disallowed URL protocol: ${parsed.protocol}`,
    };
  }

  if (parsed.protocol === 'http:' && !allowHttp && !LOCAL_HOSTS.has(parsed.hostname)) {
    return {
      valid: false,
      url: null,
      parsed: null,
      error: 'Insecure HTTP URL is not allowed for remote hosts.',
    };
  }

  if (!parsed.hostname) {
    return { valid: false, url: null, parsed: null, error: 'URL is missing a hostname.' };
  }

  // Disallow embedded credentials in stream URLs
  if (parsed.username || parsed.password) {
    return { valid: false, url: null, parsed: null, error: 'URLs with embedded credentials are not allowed.' };
  }

  return {
    valid: true,
    url: allowRelative && trimmed.startsWith('/') ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href,
    parsed,
    error: null,
  };
}

/**
 * Detects stream format from a URL (including decoded query parameters) and optional MIME type.
 * @param {string} rawUrl
 * @param {string} [mimeType]
 * @returns {'hls' | 'dash' | 'mp4' | 'webm' | 'ogg' | 'unknown'}
 */
export function detectStreamFormat(rawUrl, mimeType = '') {
  const mime = String(mimeType || '').toLowerCase().trim();
  if (mime.includes('mpegurl') || mime.includes('x-mpegurl')) return 'hls';
  if (mime.includes('dash+xml')) return 'dash';
  if (mime.includes('video/mp4') || mime.includes('mp4')) return 'mp4';
  if (mime.includes('video/webm') || mime.includes('webm')) return 'webm';
  if (mime.includes('video/ogg')) return 'ogg';

  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return 'unknown';

  const candidates = [rawUrl.toLowerCase()];
  try {
    const parsed = new URL(rawUrl, 'https://nova.local');
    candidates.push(parsed.pathname.toLowerCase());
    for (const [, val] of parsed.searchParams.entries()) {
      if (val) {
        candidates.push(val.toLowerCase());
        try {
          candidates.push(decodeURIComponent(val).toLowerCase());
        } catch {
          // Ignore malformed percent-encoding
        }
      }
    }
  } catch {
    // Fall back to raw string matching
  }

  for (const text of candidates) {
    if (
      /\.m3u8(\?|$|#|&|\/)/.test(text) ||
      text.includes('format=hls') ||
      text.includes('type=hls') ||
      text.includes('/api/hls-proxy')
    ) {
      return 'hls';
    }
    if (/\.mpd(\?|$|#|&|\/)/.test(text) || text.includes('format=dash')) {
      return 'dash';
    }
    if (/\.mp4(\?|$|#|&|\/)/.test(text) || /\.m4v(\?|$|#|&|\/)/.test(text)) {
      return 'mp4';
    }
    if (/\.webm(\?|$|#|&|\/)/.test(text)) {
      return 'webm';
    }
    if (/\.ogv(\?|$|#|&|\/)/.test(text) || /\.ogg(\?|$|#|&|\/)/.test(text)) {
      return 'ogg';
    }
  }

  return 'unknown';
}

/**
 * Validates a direct media stream URL and detects its playback format.
 * @param {string} rawUrl
 * @param {{ mimeType?: string, allowHttp?: boolean, allowRelative?: boolean }} [options]
 */
export function validateDirectStreamUrl(rawUrl, options = {}) {
  const result = parseAndValidateUrl(rawUrl, {
    allowHttp: Boolean(options.allowHttp),
    allowRelative: Boolean(options.allowRelative),
  });
  if (!result.valid) {
    return { valid: false, url: null, format: 'unknown', error: result.error };
  }
  const format = detectStreamFormat(result.url, options.mimeType);
  return {
    valid: true,
    url: result.url,
    format,
    error: null,
  };
}

/**
 * Validates that a postMessage origin matches one of the active provider's allowed origins.
 * @param {string} eventOrigin
 * @param {string[]} allowedOrigins
 * @returns {boolean}
 */
export function validateEmbedOrigin(eventOrigin, allowedOrigins) {
  if (!eventOrigin || typeof eventOrigin !== 'string') return false;
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return false;

  let normalizedOrigin;
  try {
    normalizedOrigin = new URL(eventOrigin).origin;
  } catch {
    return false;
  }

  return allowedOrigins.some((allowed) => {
    try {
      return new URL(allowed).origin === normalizedOrigin;
    } catch {
      return false;
    }
  });
}

/**
 * Safely parses playback deep-link query parameters.
 * Example: ?play=tv&id=1399&s=1&e=2&provider=videasy&t=120
 * @param {string} search
 */
export function parsePlaybackDeepLink(search) {
  const params = new URLSearchParams(search || '');
  const playType = params.get('play');
  const rawId = params.get('id');

  if (!playType || !rawId) return null;
  if (playType !== 'movie' && playType !== 'tv') return null;

  const trimmedId = rawId.trim();
  if (!/^(tt\d{5,12}|\d{1,12})$/.test(trimmedId)) return null;

  const seasonRaw = parseInt(params.get('s') || '1', 10);
  const episodeRaw = parseInt(params.get('e') || '1', 10);
  const timeRaw = parseFloat(params.get('t') || '0');
  const providerRaw = params.get('provider');

  return {
    type: playType,
    id: trimmedId,
    season: Number.isInteger(seasonRaw) && seasonRaw >= 1 && seasonRaw <= 500 ? seasonRaw : 1,
    episode: Number.isInteger(episodeRaw) && episodeRaw >= 1 && episodeRaw <= 5000 ? episodeRaw : 1,
    startTime: Number.isFinite(timeRaw) && timeRaw > 0 ? Math.floor(timeRaw) : 0,
    provider: providerRaw && /^[a-z0-9_-]{1,32}$/i.test(providerRaw) ? providerRaw.toLowerCase() : null,
  };
}

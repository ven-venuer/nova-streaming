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
 * Documented Vidnest initial server allowlist and hideable control keys.
 */
export const VIDNEST_SERVERS = Object.freeze([
  'lamda',
  'primesrc',
  'sigma',
  'alfa',
  'beta',
  'gama',
  'catflix',
  'hexa',
  'delta',
]);

const VIDNEST_SERVER_SET = new Set(VIDNEST_SERVERS);

export const VIDNEST_HIDEABLE_CONTROLS = Object.freeze([
  'servericon',
  'topcaption',
  'topsettings',
  'centerseekbackward',
  'centerplay',
  'centerseekforward',
  'timeslider',
  'mute',
  'volume',
  'timegroup',
  'bottomcaption',
  'bottomsettings',
  'pip',
  'cast',
  'fullscreen',
  'prevepisode',
  'nextepisode',
]);

const VIDNEST_CONTROL_SET = new Set(VIDNEST_HIDEABLE_CONTROLS);
const VIDNEST_TV_ONLY_CONTROLS = new Set(['prevepisode', 'nextepisode']);

/**
 * Declarative provider registry.
 * Overall source order:
 *   1. NOVA Native (direct HLS)
 *   2. Cinesrc / Vidcore (https://cinesrc.st/)
 *   3. BingeAPI (https://bingeapi.st/)
 *   4. Vidnest (https://vidnest.fun/)
 *   5. Vidlink (https://vidlink.pro/)
 *   6. Vidly (https://vidly.pro/)
 *   7. Vidbolt (https://vidbolt.xyz/)
 *
 * - `mode`: 'direct' (resolved to HLS/MP4 for NovaPlayer) or 'embed' (iframe)
 * - `authorized`: true for first-party/authorized direct stream endpoints
 * - `origins`: allowed postMessage origins for embed providers
 */
export const STREAM_PROVIDERS = [
  {
    id: 'nova_native',
    name: 'NOVA Native (HLS)',
    shortName: 'NOVA Native',
    base: 'internal',
    mode: 'direct',
    authorized: true,
    priority: 5,
    timeoutMs: 35000,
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
    id: 'cinesrc',
    name: 'Cinesrc',
    shortName: 'Cinesrc',
    website: 'https://cinesrc.st/',
    base: 'https://cinesrc.st/embed',
    mode: 'embed',
    authorized: false,
    priority: 10,
    timeoutMs: 12000,
    origins: ['https://cinesrc.st'],
    capabilities: {
      movies: true,
      tv: true,
      resumeTime: true,
      subtitles: false,
      autoNext: true,
      postMessageEvents: true,
      errorEvents: true,
      supportsSandbox: true,
      remoteControl: true,
    },
  },
  {
    id: 'bingeapi',
    name: 'BingeAPI',
    shortName: 'BingeAPI',
    website: 'https://bingeapi.st/',
    base: 'https://bingeapi.st',
    mode: 'embed',
    authorized: false,
    priority: 15,
    timeoutMs: 12000,
    origins: ['https://bingeapi.st'],
    capabilities: {
      movies: true,
      tv: true,
      anime: false,
      resumeTime: false,
      subtitles: false,
      autoNext: false,
      postMessageEvents: false,
      supportsSandbox: false,
    },
  },
  {
    id: 'vidnest',
    name: 'Vidnest',
    shortName: 'Vidnest',
    website: 'https://vidnest.fun/',
    base: 'https://vidnest.fun',
    mode: 'embed',
    authorized: false,
    priority: 20,
    timeoutMs: 12000,
    origins: ['https://vidnest.fun'],
    capabilities: {
      movies: true,
      tv: true,
      anime: true,
      animepahe: true,
      resumeTime: true,
      subtitles: false,
      autoNext: false,
      postMessageEvents: true,
      supportsSandbox: false,
      remoteControl: true,
    },
  },
  {
    id: 'vidlink',
    name: 'Vidlink',
    shortName: 'Vidlink',
    website: 'https://vidlink.pro/',
    base: 'https://vidlink.pro',
    mode: 'embed',
    authorized: false,
    priority: 30,
    timeoutMs: 12000,
    origins: ['https://vidlink.pro'],
    capabilities: {
      movies: true,
      tv: true,
      anime: true,
      resumeTime: true,
      subtitles: true,
      autoNext: true,
      postMessageEvents: true,
      supportsSandbox: false,
      remoteControl: true,
    },
  },
  {
    id: 'vidly',
    name: 'Vidly',
    shortName: 'Vidly',
    website: 'https://vidly.pro/',
    base: 'https://vidly.pro',
    mode: 'embed',
    authorized: false,
    priority: 40,
    timeoutMs: 12000,
    origins: ['https://vidly.pro'],
    capabilities: {
      movies: true,
      tv: true,
      anime: true,
      resumeTime: false,
      subtitles: false,
      autoNext: false,
      postMessageEvents: true,
      availabilityApi: true,
      supportsSandbox: false,
    },
  },
  {
    id: 'vidbolt',
    name: 'Vidbolt',
    shortName: 'Vidbolt',
    website: 'https://vidbolt.xyz/',
    base: 'https://vidbolt.xyz',
    mode: 'embed',
    authorized: false,
    priority: 50,
    timeoutMs: 12000,
    origins: ['https://vidbolt.xyz'],
    capabilities: {
      movies: true,
      tv: true,
      anime: true,
      resumeTime: true,
      subtitles: false,
      autoNext: false,
      postMessageEvents: true,
      supportsSandbox: false,
      remoteControl: true,
    },
  },
];

export const DEFAULT_EMBED_PROVIDER_ID = 'cinesrc';

/**
 * Browser-native iframe sandbox policy that blocks ALL popup tabs (window.open,
 * target="_blank") and parent-page redirects (top.location) without requiring
 * browser extensions — works on Smart TVs, mobile, and desktop.
 * Intentionally omits `allow-popups`, `allow-popups-to-escape-sandbox`,
 * `allow-top-navigation`, and `allow-top-navigation-by-user-activation`.
 */
export const EMBED_SANDBOX_FLAGS =
  'allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock';

/**
 * Computes the `sandbox` attribute for an embed provider iframe, honoring each
 * provider's `capabilities.supportsSandbox` compatibility as well as global
 * `blockPopups` and per-provider overrides.
 */
export function getEmbedSandboxAttr(
  providerId,
  { blockPopups = true, sandboxDisabledProviders = [], sandboxEnabledProviders = [] } = {}
) {
  if (!blockPopups) return undefined;
  const provider = getProviderById(providerId);
  if (!provider || provider.mode !== 'embed') return undefined;
  if (Array.isArray(sandboxDisabledProviders) && sandboxDisabledProviders.includes(provider.id)) {
    return undefined;
  }
  if (Array.isArray(sandboxEnabledProviders) && sandboxEnabledProviders.includes(provider.id)) {
    return EMBED_SANDBOX_FLAGS;
  }
  return provider.capabilities?.supportsSandbox ? EMBED_SANDBOX_FLAGS : undefined;
}

/**
 * Sends a documented, origin-targeted postMessage playback command to an embed iframe
 * for providers that expose a remote control API (Vidbolt, Cinesrc).
 * Because postMessage does not transfer transient user activation to the child iframe,
 * controlling playback this way avoids click-triggered popup ads without needing `sandbox`.
 *
 * @param {HTMLIFrameElement | null} iframeEl
 * @param {object | null} provider
 * @param {'play' | 'pause' | 'seek' | 'volume' | 'muted'} command
 * @param {number | boolean} [value]
 * @returns {boolean}
 */
export function sendProviderCommand(iframeEl, provider, command, value) {
  if (!iframeEl?.contentWindow || !provider || provider.mode !== 'embed') return false;
  if (!provider.capabilities?.remoteControl) return false;
  const targetOrigin = Array.isArray(provider.origins) && provider.origins[0] ? provider.origins[0] : null;
  if (!targetOrigin) return false;

  if (provider.id === 'vidbolt') {
    let message = null;
    if (command === 'play') message = { type: 'play' };
    else if (command === 'pause') message = { type: 'pause' };
    else if (command === 'seek' && Number.isFinite(Number(value))) {
      message = { type: 'seek', time: Math.max(0, Math.floor(Number(value))) };
    } else if (command === 'volume' && Number.isFinite(Number(value))) {
      message = { type: 'volume', volume: Math.max(0, Math.min(1, Number(value))) };
    } else if (command === 'muted') {
      message = { type: 'volume', volume: value ? 0 : 1 };
    }
    if (!message) return false;
    try {
      iframeEl.contentWindow.postMessage(message, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  if (provider.id === 'cinesrc') {
    let payload = null;
    if (command === 'play') payload = { type: 'cinesrc:command', command: 'play', args: [] };
    else if (command === 'pause') payload = { type: 'cinesrc:command', command: 'pause', args: [] };
    else if (command === 'seek' && Number.isFinite(Number(value))) {
      payload = { type: 'cinesrc:command', command: 'seek', args: [Math.max(0, Math.floor(Number(value)))] };
    } else if (command === 'volume' && Number.isFinite(Number(value))) {
      payload = { type: 'cinesrc:command', command: 'setVolume', args: [Math.max(0, Math.min(1, Number(value)))] };
    } else if (command === 'muted') {
      payload = { type: 'cinesrc:command', command: 'setMuted', args: [Boolean(value)] };
    }
    if (!payload) return false;
    try {
      iframeEl.contentWindow.postMessage(payload, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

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
  if (media.type === 'anime' && !provider.capabilities?.anime) return false;
  if (media.type === 'animepahe' && !provider.capabilities?.animepahe) return false;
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

  const isTv = media.type === 'tv';
  const season = media.season;
  const episode = media.episode;

  const startTime = Number.isFinite(options.startTime) && options.startTime >= 5
    ? Math.floor(options.startTime)
    : 0;

  let rawUrl = null;

  switch (provider.id) {
    case 'cinesrc': {
      if (!media.tmdbId) return null;
      const params = new URLSearchParams();
      let path = null;

      if (media.type === 'movie') {
        path = `/embed/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!season || !episode) return null;
        path = `/embed/tv/${encodeURIComponent(media.tmdbId)}`;
        params.set('s', String(season));
        params.set('e', String(episode));
      } else {
        return null;
      }

      const rawColor = typeof (options.color ?? options.primaryColor) === 'string'
        ? (options.color ?? options.primaryColor).trim().replace(/^#/, '')
        : '';
      const hexColor = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : 'e50914';
      params.set('color', `#${hexColor}`);

      if (typeof options.autoPlay === 'boolean') {
        params.set('autoplay', String(options.autoPlay));
      }
      if (typeof options.muted === 'boolean') {
        params.set('muted', String(options.muted));
      }
      if (isTv && typeof options.autoNext === 'boolean') {
        params.set('autonext', String(options.autoNext));
      }
      if (typeof options.autoSkip === 'boolean') {
        params.set('autoskip', String(options.autoSkip));
      }
      if (typeof options.controls === 'boolean') {
        params.set('controls', String(options.controls));
      }
      if (Number.isInteger(options.seek) && options.seek >= 1 && options.seek <= 99) {
        params.set('seek', String(options.seek));
      }
      if (startTime > 0) {
        params.set('t', String(startTime));
        if (typeof options.continuePrompt === 'boolean') {
          params.set('continueprompt', String(options.continuePrompt));
        }
      }
      if (typeof options.back === 'string') {
        if (options.back === 'close') {
          params.set('back', 'close');
        } else {
          const backCheck = parseAndValidateUrl(options.back);
          if (backCheck.valid) params.set('back', backCheck.url);
        }
      }
      if (typeof options.prioritize === 'boolean') {
        params.set('prioritize', String(options.prioritize));
      }
      if (typeof options.lastServer === 'string' && /^[a-z0-9_-]{1,40}$/i.test(options.lastServer.trim())) {
        params.set('lastserver', options.lastServer.trim());
      }
      if (typeof options.quality === 'string' && /^[a-z0-9]{2,12}$/i.test(options.quality.trim())) {
        params.set('quality', options.quality.trim());
      }

      const query = params.toString();
      rawUrl = query ? `https://cinesrc.st${path}?${query}` : `https://cinesrc.st${path}`;
      break;
    }

    case 'vidnest': {
      let path = null;
      if (media.type === 'movie') {
        if (!media.tmdbId) return null;
        path = `/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!media.tmdbId || !season || !episode) return null;
        path = `/tv/${encodeURIComponent(media.tmdbId)}/${season}/${episode}`;
      } else if (media.type === 'anime') {
        if (!media.anilistId || !episode || !media.subOrDub) return null;
        path = `/anime/${encodeURIComponent(media.anilistId)}/${episode}/${encodeURIComponent(media.subOrDub)}`;
      } else if (media.type === 'animepahe') {
        if (!media.anilistId || !episode || !media.subOrDub) return null;
        path = `/animepahe/${encodeURIComponent(media.anilistId)}/${episode}/${encodeURIComponent(media.subOrDub)}`;
      } else {
        return null;
      }

      const params = new URLSearchParams();

      if (typeof options.server === 'string') {
        const normalizedServer = options.server.trim().toLowerCase();
        if (VIDNEST_SERVER_SET.has(normalizedServer)) {
          params.set('server', normalizedServer);
        }
      }

      if (startTime > 0) {
        const timeParam = options.timeParam === 'progress' ? 'progress' : 'startAt';
        params.set(timeParam, String(startTime));
      }

      const hideControls = options.hideControls;
      if (Array.isArray(hideControls)) {
        for (const rawCtrl of hideControls) {
          if (typeof rawCtrl !== 'string') continue;
          const ctrl = rawCtrl.trim().toLowerCase();
          if (!VIDNEST_CONTROL_SET.has(ctrl)) continue;
          if (!isTv && VIDNEST_TV_ONLY_CONTROLS.has(ctrl)) continue;
          params.set(ctrl, 'hide');
        }
      } else if (hideControls && typeof hideControls === 'object') {
        for (const [rawCtrl, val] of Object.entries(hideControls)) {
          const ctrl = String(rawCtrl).trim().toLowerCase();
          if (!VIDNEST_CONTROL_SET.has(ctrl)) continue;
          if (!isTv && VIDNEST_TV_ONLY_CONTROLS.has(ctrl)) continue;
          if (val === true || val === 'hide' || val === 'false' || val === false || val === '0' || val === 0 || val === 'off' || val === '') {
            params.set(ctrl, 'hide');
          }
        }
      }

      const query = params.toString();
      rawUrl = query ? `https://vidnest.fun${path}?${query}` : `https://vidnest.fun${path}`;
      break;
    }

    case 'vidlink': {
      let path = null;
      if (media.type === 'movie') {
        if (!media.tmdbId) return null;
        path = `/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!media.tmdbId || !season || !episode) return null;
        path = `/tv/${encodeURIComponent(media.tmdbId)}/${season}/${episode}`;
      } else if (media.type === 'anime') {
        if (!media.malId || !episode || !media.subOrDub) return null;
        path = `/anime/${encodeURIComponent(media.malId)}/${episode}/${encodeURIComponent(media.subOrDub)}`;
      } else {
        return null;
      }

      const params = new URLSearchParams();
      const normalizeHex = (val) => {
        if (typeof val !== 'string') return null;
        const cleaned = val.trim().replace(/^#/, '');
        return /^[0-9a-fA-F]{6}$/.test(cleaned) ? cleaned : null;
      };

      const primaryColor = normalizeHex(options.primaryColor ?? options.color) || 'e50914';
      params.set('primaryColor', primaryColor);

      const secondaryColor = normalizeHex(options.secondaryColor);
      if (secondaryColor) params.set('secondaryColor', secondaryColor);

      const iconColor = normalizeHex(options.iconColor);
      if (iconColor) params.set('iconColor', iconColor);

      if (options.icons === 'vid' || options.icons === 'default') {
        params.set('icons', options.icons);
      }
      if (options.player === 'jw' || options.player === 'default') {
        params.set('player', options.player);
      }
      if (typeof options.title === 'boolean') {
        params.set('title', String(options.title));
      }
      if (typeof options.poster === 'boolean') {
        params.set('poster', String(options.poster));
      }
      if (typeof options.autoPlay === 'boolean') {
        params.set('autoplay', String(options.autoPlay));
      }
      if (isTv && typeof options.autoNext === 'boolean') {
        params.set('nextbutton', String(options.autoNext));
      }
      if (startTime > 0) {
        params.set('startAt', String(startTime));
      }
      if (typeof options.subFile === 'string') {
        const subCheck = parseAndValidateUrl(options.subFile);
        if (subCheck.valid) {
          params.set('sub_file', subCheck.url);
          if (typeof options.subLabel === 'string' && options.subLabel.trim()) {
            params.set('sub_label', options.subLabel.trim().slice(0, 64));
          }
        }
      }
      if (typeof options.fallbackUrl === 'string') {
        const fbCheck = parseAndValidateUrl(options.fallbackUrl);
        if (fbCheck.valid) {
          params.set('fallback_url', fbCheck.url);
        }
      }
      if (media.type === 'anime' && options.fallback === true) {
        params.set('fallback', 'true');
      }

      const query = params.toString();
      rawUrl = query ? `https://vidlink.pro${path}?${query}` : `https://vidlink.pro${path}`;
      break;
    }

    case 'vidly': {
      let path = null;
      if (media.type === 'movie') {
        if (!media.tmdbId) return null;
        path = `/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!media.tmdbId || !season || !episode) return null;
        path = `/tv/${encodeURIComponent(media.tmdbId)}/${season}/${episode}`;
      } else if (media.type === 'anime') {
        if (!media.malId || !episode || !media.subOrDub) return null;
        path = `/anime/mal/${encodeURIComponent(media.malId)}/${episode}/${encodeURIComponent(media.subOrDub)}`;
      } else {
        return null;
      }

      const params = new URLSearchParams();
      if (options.exit === true) {
        params.set('exit', '1');
      }

      const query = params.toString();
      rawUrl = query ? `https://vidly.pro${path}?${query}` : `https://vidly.pro${path}`;
      break;
    }

    case 'vidbolt': {
      let path = null;
      if (media.type === 'movie') {
        if (!media.tmdbId) return null;
        path = `/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!media.tmdbId || !season || !episode) return null;
        path = `/tv/${encodeURIComponent(media.tmdbId)}/${season}/${episode}`;
      } else if (media.type === 'anime') {
        if (!episode) return null;
        const useMal = options.idType === 'mal' || (!media.anilistId && Boolean(media.malId));
        if (useMal) {
          if (!media.malId) return null;
          path = `/anime/mal/${encodeURIComponent(media.malId)}/${episode}`;
        } else {
          if (!media.anilistId) return null;
          path = `/anime/${encodeURIComponent(media.anilistId)}/${episode}`;
        }
      } else {
        return null;
      }

      const params = new URLSearchParams();
      const rawTheme = typeof (options.theme ?? options.color) === 'string'
        ? (options.theme ?? options.color).trim().replace(/^#/, '')
        : '';
      if (/^[0-9a-fA-F]{6}$/.test(rawTheme) || /^[a-zA-Z]{3,20}$/.test(rawTheme)) {
        params.set('theme', rawTheme);
      } else {
        params.set('theme', 'e50914');
      }

      if (startTime > 0) {
        params.set('startAt', String(startTime));
      }
      if (typeof options.autoPlay === 'boolean') {
        params.set('autoPlay', String(options.autoPlay));
      }
      if (typeof options.audio === 'string' && /^[a-z0-9 _-]{1,32}$/i.test(options.audio.trim())) {
        params.set('audio', options.audio.trim());
      }
      if (typeof options.title === 'boolean') {
        params.set('title', String(options.title));
      }
      if (typeof options.poster === 'boolean') {
        params.set('poster', String(options.poster));
      }
      if (typeof options.hideServer === 'boolean') {
        params.set('hideServer', String(options.hideServer));
      }
      if (typeof options.fullscreenButton === 'boolean') {
        params.set('fullscreenButton', String(options.fullscreenButton));
      }
      if (typeof options.landscape === 'boolean') {
        params.set('landscape', String(options.landscape));
      }
      if ((isTv || media.type === 'anime') && typeof options.nextEpisodeButton === 'boolean') {
        params.set('nextEpisodeButton', String(options.nextEpisodeButton));
      }
      if ((isTv || media.type === 'anime') && typeof options.episodesButton === 'boolean') {
        params.set('episodesButton', String(options.episodesButton));
      }

      const query = params.toString();
      rawUrl = query ? `https://vidbolt.xyz${path}?${query}` : `https://vidbolt.xyz${path}`;
      break;
    }

    case 'bingeapi': {
      let path = null;
      if (media.type === 'movie') {
        if (!media.tmdbId) return null;
        path = `/embed/movie/${encodeURIComponent(media.tmdbId)}`;
      } else if (media.type === 'tv') {
        if (!media.tmdbId || !season || !episode) return null;
        path = `/embed/tv/${encodeURIComponent(media.tmdbId)}/${season}/${episode}`;
      } else {
        return null;
      }

      const params = new URLSearchParams();
      const rawColor = typeof (options.color ?? options.primaryColor ?? options.theme) === 'string'
        ? (options.color ?? options.primaryColor ?? options.theme).trim().replace(/^#/, '')
        : '';
      if (/^[0-9a-fA-F]{6}$/.test(rawColor)) {
        params.set('color', rawColor);
      }
      if (typeof options.autoPlay === 'boolean') {
        params.set('autoplay', options.autoPlay ? '1' : '0');
      }
      if (typeof options.title === 'boolean') {
        params.set('title', options.title ? '1' : '0');
      }

      const query = params.toString();
      rawUrl = query ? `https://bingeapi.st${path}?${query}` : `https://bingeapi.st${path}`;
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
 * Queries Vidly's open CORS Availability API (`https://vidly.pro/api/available`).
 * Returns `{ checked: boolean, available: boolean | null, embed: string | null, reason: string | null }`.
 * Note: HTTP 503 / network hiccups return `{ checked: false, available: null }` ("try again, not a no").
 */
export async function checkVidlyAvailability(mediaInput, { signal, timeoutMs = 4000, fetchImpl = fetch } = {}) {
  const { valid, media } = validateMediaContext(mediaInput);
  if (!valid || !media) {
    return { checked: false, available: null, embed: null, reason: 'invalid_media' };
  }

  const params = new URLSearchParams();
  if (media.type === 'movie') {
    if (!media.tmdbId) return { checked: false, available: null, embed: null, reason: 'missing_tmdb' };
    params.set('type', 'movie');
    params.set('tmdb', media.tmdbId);
  } else if (media.type === 'tv') {
    if (!media.tmdbId) return { checked: false, available: null, embed: null, reason: 'missing_tmdb' };
    params.set('type', 'tv');
    params.set('tmdb', media.tmdbId);
    params.set('s', String(media.season));
    params.set('e', String(media.episode));
  } else if (media.type === 'anime') {
    params.set('type', 'anime');
    if (media.anilistId) params.set('anilist', media.anilistId);
    else if (media.malId) params.set('mal', media.malId);
    else return { checked: false, available: null, embed: null, reason: 'missing_anime_id' };
    if (media.episode) params.set('e', String(media.episode));
  } else {
    return { checked: false, available: null, embed: null, reason: 'unsupported_type' };
  }

  try {
    const data = await fetchJsonWithTimeout(`https://vidly.pro/api/available?${params.toString()}`, {
      signal,
      timeoutMs,
      fetchImpl,
    });
    if (typeof data?.available !== 'boolean') {
      return { checked: false, available: null, embed: null, reason: null };
    }
    let validatedEmbed = null;
    if (typeof data.embed === 'string') {
      const check = parseAndValidateUrl(data.embed);
      if (check.valid && validateEmbedOrigin(check.url, ['https://vidly.pro'])) {
        validatedEmbed = check.url;
      }
    }
    return {
      checked: true,
      available: data.available,
      embed: validatedEmbed,
      reason: typeof data.reason === 'string' ? data.reason : null,
    };
  } catch {
    return { checked: false, available: null, embed: null, reason: null };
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
      skipSegments: Array.isArray(data.skipSegments) ? data.skipSegments : [],
      providerId: provider.id,
      authorized: true,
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
  if (!activeProvider.capabilities?.postMessageEvents) return null;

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

  // Handle Cinesrc postMessage events (`cinesrc:*`)
  if (typeof data.type === 'string' && data.type.startsWith('cinesrc:')) {
    const eventName = data.type.slice('cinesrc:'.length).toLowerCase();
    const rawTime = data.currentTime;
    const currentTime =
      typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime >= 0 && rawTime < 86400
        ? rawTime
        : null;
    const rawDuration = data.duration;
    const duration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
        ? rawDuration
        : null;
    const sRaw = Number(data.season);
    const eRaw = Number(data.episode);
    const season = Number.isInteger(sRaw) && sRaw >= 1 && sRaw <= 500 ? sRaw : null;
    const episode = Number.isInteger(eRaw) && eRaw >= 1 && eRaw <= 5000 ? eRaw : null;
    const progress =
      currentTime !== null && duration !== null && duration > 0
        ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
        : null;

    return {
      event: eventName,
      currentTime,
      duration,
      progress,
      season,
      episode,
      internalNavigation: Boolean(data.internalNavigation),
      error: eventName === 'error' && data.error ? String(data.error) : null,
    };
  }

  // Handle Vidly postMessage events (`SYNC_HISTORY`, `VIDLY_PLAYER_EVENT`, `VIDLY_EXIT`)
  if (activeProvider.id === 'vidly' && typeof data.type === 'string') {
    if (data.type === 'VIDLY_EXIT') {
      return {
        event: 'exit',
        currentTime: null,
        duration: null,
        progress: null,
        season: null,
        episode: null,
      };
    }

    if (data.type === 'SYNC_HISTORY' && data.data && typeof data.data === 'object') {
      const payload = data.data;
      if (payload.media_id !== undefined && payload.media_id !== null && media?.mediaId) {
        if (String(payload.media_id).trim() !== String(media.mediaId).trim()) {
          return null;
        }
      }
      const rawWatched = payload.watched;
      const currentTime =
        typeof rawWatched === 'number' && Number.isFinite(rawWatched) && rawWatched >= 0 && rawWatched < 86400
          ? rawWatched
          : null;
      const rawDuration = payload.duration;
      const duration =
        typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
          ? rawDuration
          : null;
      const progress =
        currentTime !== null && duration !== null && duration > 0
          ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
          : null;
      if (currentTime === null && duration === null) return null;
      return {
        event: 'sync_history',
        currentTime,
        duration,
        progress,
        season: null,
        episode: null,
      };
    }

    if (data.type === 'VIDLY_PLAYER_EVENT' && data.data && typeof data.data === 'object') {
      const payload = data.data;
      const eventName = typeof payload.event === 'string' ? payload.event.toLowerCase() : null;
      const rawTime = payload.currentTime;
      const currentTime =
        typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime >= 0 && rawTime < 86400
          ? rawTime
          : null;
      const rawDuration = payload.duration;
      const duration =
        typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
          ? rawDuration
          : null;
      if (!eventName && currentTime === null) return null;
      return {
        event: eventName,
        currentTime,
        duration,
        progress: currentTime !== null && duration !== null && duration > 0
          ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
          : null,
        season: null,
        episode: null,
      };
    }

    return null;
  }

  // Handle Vidbolt postMessage events (`ready`, `play`, `pause`, `timeupdate`, `durationchange`, `ended`)
  if (activeProvider.id === 'vidbolt' && typeof data.type === 'string') {
    const eventName = data.type.toLowerCase();
    const allowedEvents = new Set(['ready', 'play', 'pause', 'timeupdate', 'durationchange', 'ended']);
    if (!allowedEvents.has(eventName)) return null;

    const rawTime = data.time;
    const currentTime =
      typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime >= 0 && rawTime < 86400
        ? rawTime
        : null;
    const rawDuration = data.duration;
    const duration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
        ? rawDuration
        : null;

    return {
      event: eventName,
      currentTime,
      duration,
      progress: null,
      season: null,
      episode: null,
    };
  }

  // Handle MEDIA_DATA payloads (e.g., Vidnest / compatible embeds storing keyed progress maps)
  if (data.type === 'MEDIA_DATA' && data.data && typeof data.data === 'object') {
    const mediaMap = data.data;
    const targetId = media?.mediaId !== undefined && media?.mediaId !== null
      ? String(media.mediaId).trim()
      : null;

    let entry = null;
    if (targetId && mediaMap[targetId] && typeof mediaMap[targetId] === 'object') {
      entry = mediaMap[targetId];
    } else if (
      mediaMap.id !== undefined &&
      mediaMap.id !== null &&
      (!targetId || String(mediaMap.id).trim() === targetId)
    ) {
      entry = mediaMap;
    }

    if (!entry) return null;

    const sRaw = Number(entry.last_season_watched ?? entry.season);
    const eRaw = Number(entry.last_episode_watched ?? entry.episode);
    const season = Number.isInteger(sRaw) && sRaw >= 1 && sRaw <= 500 ? sRaw : null;
    const episode = Number.isInteger(eRaw) && eRaw >= 1 && eRaw <= 5000 ? eRaw : null;

    // Prefer per-episode show_progress for TV when available
    let progressObj = entry.progress && typeof entry.progress === 'object' ? entry.progress : null;
    if (media?.type === 'tv' && entry.show_progress && typeof entry.show_progress === 'object') {
      const lookupSeason = media.season || season;
      const lookupEpisode = media.episode || episode;
      if (lookupSeason && lookupEpisode) {
        const epKey = `s${lookupSeason}e${lookupEpisode}`;
        const epEntry = entry.show_progress[epKey];
        if (epEntry?.progress && typeof epEntry.progress === 'object') {
          progressObj = epEntry.progress;
        }
      }
    }

    const rawWatched = progressObj?.watched;
    const currentTime =
      typeof rawWatched === 'number' && Number.isFinite(rawWatched) && rawWatched >= 0 && rawWatched < 86400
        ? rawWatched
        : null;

    const rawDuration = progressObj?.duration;
    const duration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
        ? rawDuration
        : null;

    const progress =
      currentTime !== null && duration !== null && duration > 0
        ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
        : null;

    if (currentTime === null && season === null && episode === null) {
      return null;
    }

    return {
      event: 'media_data',
      currentTime,
      duration,
      progress,
      season,
      episode,
      rawMediaData: mediaMap,
    };
  }

  const payload = data.type === 'PLAYER_EVENT' && data.data && typeof data.data === 'object'
    ? data.data
    : (data.data && typeof data.data === 'object' ? data.data : data);

  // If payload includes a media ID, ensure it matches the currently playing title
  const payloadId = payload.id ?? payload.mtmdbId ?? data.id;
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

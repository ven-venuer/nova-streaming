/**
 * Playback state preservation (per-title/episode resume position and player preferences).
 */

const POSITIONS_KEY = 'nova-playback-positions-v1';
const PREFS_KEY = 'nova-player-prefs-v1';
const MAX_STORED_POSITIONS = 200;
const MIN_RESUME_SECONDS = 5;
const COMPLETE_THRESHOLD = 0.95;

function getStorage(customStorage) {
  if (customStorage) return customStorage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function readJson(storage, key, fallback) {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(storage, key, value) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Generates a stable storage key for a movie or specific TV episode.
 */
export function getMediaResumeKey(mediaId, type = 'movie', season = null, episode = null) {
  if (!mediaId) return null;
  const id = String(mediaId).trim();
  if (type === 'tv') {
    const s = Math.max(1, Number(season) || 1);
    const e = Math.max(1, Number(episode) || 1);
    return `tv:${id}:s${s}:e${e}`;
  }
  return `movie:${id}`;
}

export function savePlaybackPosition(
  { mediaId, type = 'movie', season = null, episode = null, currentTime, duration = 0, providerId = null },
  storage = null
) {
  const key = getMediaResumeKey(mediaId, type, season, episode);
  if (!key) return null;
  if (!Number.isFinite(currentTime) || currentTime < 0) return null;

  const store = getStorage(storage);
  const positions = readJson(store, POSITIONS_KEY, {});

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? Math.min(1, currentTime / safeDuration) : 0;

  // If practically finished, remove resume marker so replay starts cleanly from 0
  if (safeDuration > 0 && progress >= COMPLETE_THRESHOLD) {
    delete positions[key];
    writeJson(store, POSITIONS_KEY, positions);
    return null;
  }

  // Don't persist trivial <5s positions unless updating an existing entry
  if (currentTime < MIN_RESUME_SECONDS) {
    return null;
  }

  const entry = {
    currentTime: Math.floor(currentTime),
    duration: Math.floor(safeDuration),
    progress: +(progress * 100).toFixed(1),
    providerId: providerId || null,
    updatedAt: Date.now(),
  };

  positions[key] = entry;

  // Evict oldest entries beyond cap
  const keys = Object.keys(positions);
  if (keys.length > MAX_STORED_POSITIONS) {
    keys
      .sort((a, b) => (positions[a]?.updatedAt || 0) - (positions[b]?.updatedAt || 0))
      .slice(0, keys.length - MAX_STORED_POSITIONS)
      .forEach((k) => delete positions[k]);
  }

  writeJson(store, POSITIONS_KEY, positions);
  return entry;
}

export function getPlaybackPosition(
  { mediaId, type = 'movie', season = null, episode = null },
  storage = null
) {
  const key = getMediaResumeKey(mediaId, type, season, episode);
  if (!key) return null;
  const store = getStorage(storage);
  const positions = readJson(store, POSITIONS_KEY, {});
  const entry = positions[key];
  if (!entry || !Number.isFinite(entry.currentTime) || entry.currentTime < MIN_RESUME_SECONDS) {
    return null;
  }
  return entry;
}

export function clearPlaybackPosition(
  { mediaId, type = 'movie', season = null, episode = null },
  storage = null
) {
  const key = getMediaResumeKey(mediaId, type, season, episode);
  if (!key) return;
  const store = getStorage(storage);
  const positions = readJson(store, POSITIONS_KEY, {});
  if (key in positions) {
    delete positions[key];
    writeJson(store, POSITIONS_KEY, positions);
  }
}

const DEFAULT_PREFS = {
  preferredProvider: null,
  volume: 1,
  muted: false,
  playbackRate: 1,
  subtitleEnabled: false,
  subtitleLang: 'en',
};

export function getPlayerPreferences(storage = null) {
  const store = getStorage(storage);
  const saved = readJson(store, PREFS_KEY, {});
  return {
    ...DEFAULT_PREFS,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
}

export function savePlayerPreferences(partial, storage = null) {
  if (!partial || typeof partial !== 'object') return getPlayerPreferences(storage);
  const store = getStorage(storage);
  const current = getPlayerPreferences(store);
  const next = { ...current };

  if ('preferredProvider' in partial) {
    next.preferredProvider = typeof partial.preferredProvider === 'string' ? partial.preferredProvider : null;
  }
  if ('volume' in partial && Number.isFinite(partial.volume)) {
    next.volume = Math.max(0, Math.min(1, Number(partial.volume)));
  }
  if ('muted' in partial) {
    next.muted = Boolean(partial.muted);
  }
  if ('playbackRate' in partial && Number.isFinite(partial.playbackRate)) {
    next.playbackRate = Math.max(0.25, Math.min(4, Number(partial.playbackRate)));
  }
  if ('subtitleEnabled' in partial) {
    next.subtitleEnabled = Boolean(partial.subtitleEnabled);
  }
  if ('subtitleLang' in partial && typeof partial.subtitleLang === 'string') {
    next.subtitleLang = partial.subtitleLang.trim() || 'en';
  }

  writeJson(store, PREFS_KEY, next);
  return next;
}

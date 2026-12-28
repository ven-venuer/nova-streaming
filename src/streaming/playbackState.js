/**
 * Playback state preservation (per-title/episode resume position and player preferences).
 * Supports per-account storage scoping, timestamp-based cross-device merging,
 * and live change subscriptions for cloud sync.
 */

const GUEST_POSITIONS_KEY = 'nova-playback-positions-v1';
const GUEST_WATCHED_KEY = 'nova-watched-episodes-v1';
const GUEST_PREFS_KEY = 'nova-player-prefs-v1';
const MAX_STORED_POSITIONS = 200;
const MAX_STORED_WATCHED = 1000;
const MIN_RESUME_SECONDS = 5;
const COMPLETE_THRESHOLD = 0.95;
const EPISODE_KEY_RE = /^tv:[a-zA-Z0-9_-]{1,32}:s(\d{1,4}):e(\d{1,5})$/;

let activePlaybackOwner = null;
const changeListeners = new Set();

function normalizeOwner(username) {
  if (typeof username !== 'string') return null;
  const trimmed = username.trim();
  return trimmed ? trimmed : null;
}

export function getPlaybackOwner() {
  return activePlaybackOwner;
}

export function setPlaybackOwner(username) {
  activePlaybackOwner = normalizeOwner(username);
  return activePlaybackOwner;
}

function getPositionsKey(owner = activePlaybackOwner) {
  return owner ? `nova-${owner}-playback-positions-v1` : GUEST_POSITIONS_KEY;
}

function getPrefsKey(owner = activePlaybackOwner) {
  return owner ? `nova-${owner}-player-prefs-v1` : GUEST_PREFS_KEY;
}

function getWatchedKey(owner = activePlaybackOwner) {
  return owner ? `nova-${owner}-watched-episodes-v1` : GUEST_WATCHED_KEY;
}

function sanitizeWatchedMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!EPISODE_KEY_RE.test(key)) continue;
    const updatedAt = Number(val && typeof val === 'object' ? val.updatedAt : val);
    out[key] = Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : Date.now();
  }
  return out;
}

function trimWatchedMap(map) {
  const keys = Object.keys(map);
  if (keys.length <= MAX_STORED_WATCHED) return map;
  const sorted = keys.sort((a, b) => (map[a] || 0) - (map[b] || 0));
  const excess = sorted.length - MAX_STORED_WATCHED;
  for (let i = 0; i < excess; i += 1) {
    delete map[sorted[i]];
  }
  return map;
}

function writeWatchedEntry(store, key, watched) {
  if (!store || !EPISODE_KEY_RE.test(key)) return null;
  const watchedKey = getWatchedKey();
  const map = sanitizeWatchedMap(readJson(store, watchedKey, {}));
  if (watched) {
    map[key] = Date.now();
    trimWatchedMap(map);
  } else {
    delete map[key];
  }
  writeJson(store, watchedKey, map);
  return map;
}

export function subscribePlaybackState(listener) {
  if (typeof listener !== 'function') return () => {};
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function emitPlaybackChange(event) {
  for (const listener of changeListeners) {
    try {
      listener(event);
    } catch {
      // Isolate listener errors
    }
  }
}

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

function sanitizePositionEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const currentTime = Number(entry.currentTime);
  if (!Number.isFinite(currentTime) || currentTime < MIN_RESUME_SECONDS || currentTime >= 86400) {
    return null;
  }
  const rawDuration = Number(entry.duration);
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400
    ? Math.floor(rawDuration)
    : 0;
  const rawProgress = Number(entry.progress);
  const computedProgress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const progress = Number.isFinite(rawProgress) && rawProgress >= 0 && rawProgress <= 100
    ? +rawProgress.toFixed(1)
    : +computedProgress.toFixed(1);
  const rawUpdated = Number(entry.updatedAt);
  const updatedAt = Number.isFinite(rawUpdated) && rawUpdated > 0 ? Math.floor(rawUpdated) : Date.now();
  return {
    currentTime: Math.floor(currentTime),
    duration,
    progress,
    providerId: typeof entry.providerId === 'string' && entry.providerId.trim() ? entry.providerId.trim().slice(0, 32) : null,
    updatedAt,
  };
}

function trimPositionsMap(positions) {
  const keys = Object.keys(positions);
  if (keys.length <= MAX_STORED_POSITIONS) return positions;
  const sorted = keys.sort((a, b) => (positions[a]?.updatedAt || 0) - (positions[b]?.updatedAt || 0));
  const excess = sorted.length - MAX_STORED_POSITIONS;
  for (let i = 0; i < excess; i += 1) {
    delete positions[sorted[i]];
  }
  return positions;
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

export function getAllPlaybackPositions(storage = null, owner = activePlaybackOwner) {
  const store = getStorage(storage);
  const raw = readJson(store, getPositionsKey(owner), {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!/^(movie|tv):[a-zA-Z0-9_-]{1,32}(:s\d{1,4}:e\d{1,5})?$/.test(key)) continue;
    const clean = sanitizePositionEntry(val);
    if (clean) out[key] = clean;
  }
  return out;
}

export function mergePlaybackPositions(localMap = {}, remoteMap = {}, clearedKeys = null) {
  const merged = {};
  const clearedSet = clearedKeys instanceof Set
    ? clearedKeys
    : Array.isArray(clearedKeys)
      ? new Set(clearedKeys)
      : null;

  const ingest = (source) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return;
    for (const [key, val] of Object.entries(source)) {
      if (!/^(movie|tv):[a-zA-Z0-9_-]{1,32}(:s\d{1,4}:e\d{1,5})?$/.test(key)) continue;
      if (clearedSet && clearedSet.has(key)) continue;
      const clean = sanitizePositionEntry(val);
      if (!clean) continue;
      const existing = merged[key];
      if (!existing || clean.updatedAt >= existing.updatedAt) {
        merged[key] = clean;
      }
    }
  };

  ingest(remoteMap);
  ingest(localMap);
  return trimPositionsMap(merged);
}

export function replacePlaybackPositions(positions, storage = null, { owner = activePlaybackOwner, silent = false } = {}) {
  const store = getStorage(storage);
  const sanitized = mergePlaybackPositions(positions, {});
  writeJson(store, getPositionsKey(owner), sanitized);
  if (!silent) {
    emitPlaybackChange({ kind: 'positions_replaced', positions: sanitized, owner });
  }
  return sanitized;
}

export function savePlaybackPosition(
  { mediaId, type = 'movie', season = null, episode = null, currentTime, duration = 0, providerId = null },
  storage = null
) {
  const key = getMediaResumeKey(mediaId, type, season, episode);
  if (!key) return null;
  if (!Number.isFinite(currentTime) || currentTime < 0) return null;

  const store = getStorage(storage);
  const posKey = getPositionsKey();
  const positions = readJson(store, posKey, {});

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? Math.min(1, currentTime / safeDuration) : 0;

  // If practically finished, remove resume marker so replay starts cleanly from 0
  if (safeDuration > 0 && progress >= COMPLETE_THRESHOLD) {
    delete positions[key];
    writeJson(store, posKey, positions);
    if (type === 'tv') writeWatchedEntry(store, key, true);
    emitPlaybackChange({ kind: 'position_cleared', key, positions, owner: activePlaybackOwner });
    return null;
  }

  // Don't persist trivial <5s positions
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
  trimPositionsMap(positions);

  writeJson(store, posKey, positions);
  emitPlaybackChange({ kind: 'position_saved', key, entry, positions, owner: activePlaybackOwner });
  return entry;
}

export function getPlaybackPosition(
  { mediaId, type = 'movie', season = null, episode = null },
  storage = null
) {
  const key = getMediaResumeKey(mediaId, type, season, episode);
  if (!key) return null;
  const store = getStorage(storage);
  const positions = readJson(store, getPositionsKey(), {});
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
  const posKey = getPositionsKey();
  const positions = readJson(store, posKey, {});
  if (key in positions) {
    delete positions[key];
    writeJson(store, posKey, positions);
    emitPlaybackChange({ kind: 'position_cleared', key, positions, owner: activePlaybackOwner });
  }
}

// ── Watched episode tracking (per account scoped) ──

function getEpisodeWatchedKey({ mediaId, season, episode }) {
  const s = Number(season);
  const e = Number(episode);
  if (!Number.isInteger(s) || s < 1 || !Number.isInteger(e) || e < 1) return null;
  const key = getMediaResumeKey(mediaId, 'tv', s, e);
  return key && EPISODE_KEY_RE.test(key) ? key : null;
}

export function getAllWatchedEpisodes(storage = null, owner = activePlaybackOwner) {
  const store = getStorage(storage);
  return sanitizeWatchedMap(readJson(store, getWatchedKey(owner), {}));
}

export function markEpisodeWatched(
  { mediaId, season = null, episode = null },
  storage = null
) {
  const key = getEpisodeWatchedKey({ mediaId, season, episode });
  if (!key) return null;
  const store = getStorage(storage);
  if (!store) return key;
  const watched = writeWatchedEntry(store, key, true);
  emitPlaybackChange({ kind: 'episode_watched', key, watched, owner: activePlaybackOwner });
  return key;
}

export function clearEpisodeWatched(
  { mediaId, season = null, episode = null },
  storage = null
) {
  const key = getEpisodeWatchedKey({ mediaId, season, episode });
  if (!key) return null;
  const store = getStorage(storage);
  if (!store) return null;
  const watched = writeWatchedEntry(store, key, false);
  emitPlaybackChange({ kind: 'episode_unwatched', key, watched, owner: activePlaybackOwner });
  return key;
}

export function isEpisodeWatched(
  { mediaId, season = null, episode = null },
  storage = null
) {
  const key = getEpisodeWatchedKey({ mediaId, season, episode });
  if (!key) return false;
  return Boolean(getAllWatchedEpisodes(storage)[key]);
}

const DEFAULT_PREFS = {
  preferredProvider: null,
  volume: 1,
  muted: false,
  playbackRate: 1,
  subtitleEnabled: false,
  subtitleLang: 'en',
  subtitleSize: 'medium',
  blockPopups: true,
  sandboxDisabledProviders: [],
  sandboxEnabledProviders: [],
};

export function getPlayerPreferences(storage = null, owner = activePlaybackOwner) {
  const store = getStorage(storage);
  const saved = readJson(store, getPrefsKey(owner), {});
  return {
    ...DEFAULT_PREFS,
    ...(saved && typeof saved === 'object' ? saved : {}),
    sandboxDisabledProviders: Array.isArray(saved?.sandboxDisabledProviders)
      ? saved.sandboxDisabledProviders.filter((id) => typeof id === 'string' && id.trim())
      : [],
    sandboxEnabledProviders: Array.isArray(saved?.sandboxEnabledProviders)
      ? saved.sandboxEnabledProviders.filter((id) => typeof id === 'string' && id.trim())
      : [],
  };
}

export function savePlayerPreferences(partial, storage = null, { owner = activePlaybackOwner, silent = false } = {}) {
  if (!partial || typeof partial !== 'object') return getPlayerPreferences(storage, owner);
  const store = getStorage(storage);
  const current = getPlayerPreferences(store, owner);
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
  if ('subtitleSize' in partial && ['small', 'medium', 'large'].includes(partial.subtitleSize)) {
    next.subtitleSize = partial.subtitleSize;
  }
  if ('blockPopups' in partial) {
    next.blockPopups = Boolean(partial.blockPopups);
  }
  if ('sandboxDisabledProviders' in partial && Array.isArray(partial.sandboxDisabledProviders)) {
    next.sandboxDisabledProviders = Array.from(
      new Set(
        partial.sandboxDisabledProviders
          .filter((id) => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id.trim()))
          .map((id) => id.trim().toLowerCase())
      )
    ).slice(0, 20);
  }
  if ('sandboxEnabledProviders' in partial && Array.isArray(partial.sandboxEnabledProviders)) {
    next.sandboxEnabledProviders = Array.from(
      new Set(
        partial.sandboxEnabledProviders
          .filter((id) => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id.trim()))
          .map((id) => id.trim().toLowerCase())
      )
    ).slice(0, 20);
  }

  writeJson(store, getPrefsKey(owner), next);
  if (!silent) {
    emitPlaybackChange({ kind: 'prefs_saved', prefs: next, owner });
  }
  return next;
}

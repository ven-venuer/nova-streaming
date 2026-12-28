import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence } from 'framer-motion';
import './styles.css';
import AuthView from './components/AuthView.jsx';
import Navbar, { MobileNav } from './components/Navbar.jsx';
import HomeView from './components/HomeView.jsx';
import BrowseView from './components/BrowseView.jsx';
import MyListView from './components/MyListView.jsx';
import AccountView from './components/AccountView.jsx';
import SettingsView from './components/SettingsView.jsx';
import DetailModal from './components/DetailModal.jsx';
import VideoPlayer from './components/VideoPlayer.jsx';
import SearchOverlay from './components/SearchOverlay.jsx';
import {
  fetchTrending, fetchPopularMovies, fetchTopRatedMovies, fetchUpcomingMovies,
  fetchNowPlayingMovies, fetchPopularTV, fetchTopRatedTV, fetchAiringTodayTV,
  fetchGenreMovies, fetchMovieDetails, fetchTVDetails, fetchFilipinoMedia,
  fetchKDrama, fetchAnime,
} from './tmdb.js';
import { parsePlaybackDeepLink, parseAndValidateUrl } from './streaming/urlValidator.js';
import { DEFAULT_EMBED_PROVIDER_ID } from './streaming/providers.js';
import {
  setPlaybackOwner,
  getAllPlaybackPositions,
  mergePlaybackPositions,
  replacePlaybackPositions,
  getPlayerPreferences,
  savePlayerPreferences,
  subscribePlaybackState,
} from './streaming/playbackState.js';

export const AppContext = React.createContext();

// ── Persistent Auth & Cloud Sync helpers ──
const API_BASE = '/api';
const AUTH_USER_KEY = 'nova-current-user';
const AUTH_TOKEN_KEY = 'nova-auth-token';

function getStoredAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

function saveStoredAuth(account, token = null) {
  if (account) {
    const json = JSON.stringify(account);
    try { localStorage.setItem(AUTH_USER_KEY, json); } catch {}
    try { sessionStorage.setItem(AUTH_USER_KEY, json); } catch {}
  }
  if (token) {
    try { localStorage.setItem(AUTH_TOKEN_KEY, token); } catch {}
    try { sessionStorage.setItem(AUTH_TOKEN_KEY, token); } catch {}
  }
}

function clearStoredAuth() {
  try { localStorage.removeItem(AUTH_USER_KEY); } catch {}
  try { sessionStorage.removeItem(AUTH_USER_KEY); } catch {}
  try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch {}
  try { sessionStorage.removeItem(AUTH_TOKEN_KEY); } catch {}
}

function getAuthHeaders(extra = {}) {
  const token = getStoredAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

let syncTimer = null;

// ── Accent color map ──
const ACCENT_COLORS = {
  red:    { primary: '#e50914', glow: '#ff2d3b', rgb: '229, 9, 20' },
  blue:   { primary: '#4facfe', glow: '#6fc0ff', rgb: '79, 172, 254' },
  purple: { primary: '#8B5CF6', glow: '#a78bfa', rgb: '139, 92, 246' },
  green:  { primary: '#46d369', glow: '#6ee78a', rgb: '70, 211, 105' },
  gold:   { primary: '#f5c518', glow: '#ffd84d', rgb: '245, 197, 24' },
};

function applyAccentColor(colorKey) {
  const c = ACCENT_COLORS[colorKey] || ACCENT_COLORS.red;
  const root = document.documentElement.style;
  root.setProperty('--accent-primary', c.primary);
  root.setProperty('--accent-glow', c.glow);
  root.setProperty('--accent-rgb', c.rgb);
  root.setProperty('--accent-soft', `rgba(${c.rgb}, 0.14)`);
  root.setProperty('--accent-border', `rgba(${c.rgb}, 0.35)`);
  root.setProperty('--accent-shadow', `rgba(${c.rgb}, 0.4)`);
}

// ── Helper to scope localStorage keys per user ──
function userKey(username, key) {
  return `nova-${username || 'guest'}-${key}`;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function extractMinimalMeta(item) {
  if (!item || typeof item !== 'object') return null;
  const id = item.tmdbId || item.id;
  if (!id) return null;
  return {
    id,
    tmdbId: id,
    type: item.type || 'movie',
    title: item.title || 'Untitled',
    poster: item.poster || null,
    backdrop: item.backdrop || null,
    thumbnail: item.thumbnail || null,
    score: item.score || 0,
    matchScore: item.matchScore || 80,
    year: item.year || '',
    rating: item.rating || 'PG-13',
    genre: item.genre || [],
    genreNames: item.genreNames || [],
    description: item.description || '',
  };
}

const VALID_VIEWS = ['home', 'movies', 'shows', 'series', 'filipino', 'kdrama', 'anime', 'mylist', 'account', 'settings', 'login', 'register', 'auth'];

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err) {
    console.error('NOVA render error:', err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh', display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 16,
          background: '#080810', color: '#fff', padding: 24, textAlign: 'center',
        }}>
          <h2 style={{ fontFamily: 'Bebas Neue, sans-serif', fontSize: 32, letterSpacing: 1.5 }}>
            Something went wrong
          </h2>
          <p style={{ color: 'rgba(255,255,255,0.7)', maxWidth: 380, fontSize: 14 }}>
            An unexpected display error occurred. Click below to recover.
          </p>
          <button
            type="button"
            className="btn-play"
            onClick={() => { this.setState({ hasError: false }); window.location.href = '/'; }}
          >
            Reload NOVA
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  // ── Auth state (restored immediately from localStorage, verified & refreshed via HttpOnly cookie + token) ──
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem(AUTH_USER_KEY)
        || sessionStorage.getItem(AUTH_USER_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.username === 'string' && parsed.username.trim()) {
          setPlaybackOwner(parsed.username);
          try { localStorage.setItem(AUTH_USER_KEY, saved); } catch {}
          try { sessionStorage.setItem(AUTH_USER_KEY, saved); } catch {}
          return parsed;
        }
      }
      setPlaybackOwner(null);
      return null;
    } catch {
      setPlaybackOwner(null);
      return null;
    }
  });

  // ── App state ──
  const [currentView, setCurrentView] = useState(() => {
    const path = window.location.pathname.substring(1);
    if (VALID_VIEWS.includes(path)) return path === 'register' || path === 'auth' ? 'login' : path;
    if (path === '') return localStorage.getItem('nova-last-view') || 'home';
    return 'home';
  });

  useEffect(() => {
    try { localStorage.setItem('nova-last-view', currentView); } catch {}
  }, [currentView]);

  const [selectedTitle, setSelectedTitle] = useState(null);
  const [playerTitle, setPlayerTitle] = useState(null);
  const [playerSeason, setPlayerSeason] = useState(1);
  const [playerEpisode, setPlayerEpisode] = useState(1);
  const [searchOpen, setSearchOpen] = useState(false);
  const [myListTab, setMyListTab] = useState('mylist');
  const [catalog, setCatalog] = useState({
    trending: [], popularMovies: [], topRatedMovies: [], upcoming: [], nowPlaying: [],
    popularTV: [], topRatedTV: [], airingToday: [],
    actionMovies: [], comedyMovies: [], horrorMovies: [], sciFiMovies: [], filipinoMedia: [], kdrama: [], anime: [],
  });
  const [loading, setLoading] = useState(true);

  // ── Centralized body scroll lock (DetailModal, VideoPlayer, SearchOverlay) ──
  const isScrollLocked = Boolean(selectedTitle || playerTitle || searchOpen);
  useEffect(() => {
    document.body.style.overflow = isScrollLocked ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isScrollLocked]);

  // ── Global keyboard shortcuts for SearchOverlay (Cmd/Ctrl+K or /) ──
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (playerTitle) return;
      const target = e.target;
      const tag = target?.tagName?.toLowerCase();
      const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (isEditable && !searchOpen) return;
        e.preventDefault();
        setSearchOpen(prev => !prev);
        return;
      }

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [playerTitle, searchOpen]);

  // ── User-scoped data ──
  const dataOwner = currentUser?.username || null;
  const syncReadyRef = useRef(false);
  const dirtySyncRef = useRef(false);
  const clearedPlaybackKeysRef = useRef(new Set());
  const lastRemoteFetchAtRef = useRef(0);
  const [loadedOwner, setLoadedOwner] = useState(dataOwner);
  const [playbackSyncVersion, setPlaybackSyncVersion] = useState(0);

  const [myList, setMyList] = useState(() => readJson(userKey(dataOwner, 'mylist'), []));
  const [myListMeta, setMyListMeta] = useState(() => readJson(userKey(dataOwner, 'mylist-meta'), {}));
  const [watchHistory, setWatchHistory] = useState(() => readJson(userKey(dataOwner, 'history'), []));
  const [userSettings, setUserSettings] = useState(() => readJson(userKey(dataOwner, 'settings'), null));
  const [userProfile, setUserProfile] = useState(() => readJson(userKey(dataOwner, 'profile'), null));
  const [reactions, setReactions] = useState(() => readJson(userKey(dataOwner, 'reactions'), {}));
  const [recentSearches, setRecentSearches] = useState(() => {
    const scoped = readJson(userKey(dataOwner, 'recent-searches'), null);
    if (Array.isArray(scoped)) return scoped;
    const legacy = readJson('nova-recent-searches', []);
    return Array.isArray(legacy) ? legacy.slice(0, 6) : [];
  });

  // Keep latest state in a ref so flushCloudSync can run reliably from visibilitychange/pagehide
  const latestSyncStateRef = useRef({});
  latestSyncStateRef.current = {
    dataOwner,
    myList,
    myListMeta,
    watchHistory,
    userSettings,
    userProfile,
    reactions,
    recentSearches,
  };

  const flushCloudSync = useCallback(({ keepalive = false } = {}) => {
    const s = latestSyncStateRef.current;
    if (!s.dataOwner) return;
    clearTimeout(syncTimer);
    syncTimer = null;

    const playbackPositions = getAllPlaybackPositions(null, s.dataOwner);
    const playerPrefs = getPlayerPreferences(null, s.dataOwner);
    const clearedPlaybackKeys = Array.from(clearedPlaybackKeysRef.current);

    const payload = {
      username: s.dataOwner,
      myList: s.myList,
      myListMeta: s.myListMeta,
      watchHistory: s.watchHistory,
      playbackPositions,
      clearedPlaybackKeys,
      playerPrefs,
      reactions: s.reactions,
      recentSearches: s.recentSearches,
      settings: s.userSettings,
      profile: s.userProfile,
    };

    const body = JSON.stringify(payload);
    dirtySyncRef.current = false;

    fetch(`${API_BASE}/user/sync`, {
      method: 'POST',
      credentials: 'include',
      keepalive,
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body,
    })
      .then((res) => {
        if (res.ok) {
          clearedPlaybackKeysRef.current.clear();
        } else {
          dirtySyncRef.current = true;
        }
      })
      .catch(() => {
        dirtySyncRef.current = true;
      });
  }, []);

  const scheduleCloudSync = useCallback((delayMs = 450) => {
    const s = latestSyncStateRef.current;
    if (!s.dataOwner || !syncReadyRef.current) return;
    dirtySyncRef.current = true;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      flushCloudSync({ keepalive: false });
    }, delayMs);
  }, [flushCloudSync]);

  // Apply authoritative account data from server (merging playback positions by newest updatedAt)
  const hydrateAccountData = useCallback((owner, data) => {
    if (!owner || !data || typeof data !== 'object') return;
    setPlaybackOwner(owner);

    if (Array.isArray(data.myList)) {
      setMyList(data.myList);
      try { localStorage.setItem(userKey(owner, 'mylist'), JSON.stringify(data.myList)); } catch {}
    }
    if (data.myListMeta && typeof data.myListMeta === 'object') {
      setMyListMeta(prev => {
        const merged = { ...prev, ...data.myListMeta };
        try { localStorage.setItem(userKey(owner, 'mylist-meta'), JSON.stringify(merged)); } catch {}
        return merged;
      });
    }
    if (Array.isArray(data.watchHistory)) {
      setWatchHistory(data.watchHistory);
      try { localStorage.setItem(userKey(owner, 'history'), JSON.stringify(data.watchHistory)); } catch {}
    }
    if (data.reactions && typeof data.reactions === 'object') {
      setReactions(data.reactions);
      try { localStorage.setItem(userKey(owner, 'reactions'), JSON.stringify(data.reactions)); } catch {}
    }
    if (Array.isArray(data.recentSearches)) {
      setRecentSearches(data.recentSearches);
      try { localStorage.setItem(userKey(owner, 'recent-searches'), JSON.stringify(data.recentSearches)); } catch {}
    }
    if (data.settings && typeof data.settings === 'object') {
      setUserSettings(data.settings);
      applyAccentColor(data.settings.accentColor || 'red');
      try { localStorage.setItem(userKey(owner, 'settings'), JSON.stringify(data.settings)); } catch {}
    }
    if (data.profile && typeof data.profile === 'object') {
      setUserProfile(data.profile);
      try { localStorage.setItem(userKey(owner, 'profile'), JSON.stringify(data.profile)); } catch {}
    }

    // Timestamp-aware merge for playback progress so newer PC or phone progress is never lost
    const localPositions = getAllPlaybackPositions(null, owner);
    const remotePositions = data.playbackPositions && typeof data.playbackPositions === 'object'
      ? data.playbackPositions
      : {};
    const mergedPositions = mergePlaybackPositions(
      localPositions,
      remotePositions,
      clearedPlaybackKeysRef.current
    );
    replacePlaybackPositions(mergedPositions, null, { owner, silent: true });

    if (data.playerPrefs && typeof data.playerPrefs === 'object') {
      savePlayerPreferences(data.playerPrefs, null, { owner, silent: true });
    }

    setPlaybackSyncVersion(v => v + 1);

    // If local device had newer progress entries than remote, push them back up once sync is enabled
    const hasNewerLocalProgress = Object.entries(localPositions).some(([key, localEntry]) => {
      const remoteEntry = remotePositions[key];
      return !remoteEntry || (localEntry.updatedAt || 0) > (remoteEntry.updatedAt || 0);
    });
    if (hasNewerLocalProgress) {
      dirtySyncRef.current = true;
    }
  }, []);

  // Reload local user data when switching accounts (suppress cloud sync & stale writes during switch)
  const prevOwnerRef = useRef(dataOwner);
  useEffect(() => {
    setPlaybackOwner(dataOwner);
    if (prevOwnerRef.current !== dataOwner) {
      prevOwnerRef.current = dataOwner;
      syncReadyRef.current = false;
      dirtySyncRef.current = false;
      clearedPlaybackKeysRef.current.clear();
      clearTimeout(syncTimer);
      setMyList(readJson(userKey(dataOwner, 'mylist'), []));
      setMyListMeta(readJson(userKey(dataOwner, 'mylist-meta'), {}));
      setWatchHistory(readJson(userKey(dataOwner, 'history'), []));
      setUserSettings(readJson(userKey(dataOwner, 'settings'), null));
      setUserProfile(readJson(userKey(dataOwner, 'profile'), null));
      setReactions(readJson(userKey(dataOwner, 'reactions'), {}));
      const scopedSearches = readJson(userKey(dataOwner, 'recent-searches'), []);
      setRecentSearches(Array.isArray(scopedSearches) ? scopedSearches : []);
      setPlaybackSyncVersion(v => v + 1);
      setLoadedOwner(dataOwner);
      if (!dataOwner) {
        syncReadyRef.current = true;
      }
    }
  }, [dataOwner]);

  // Restore persistent session from HttpOnly cookie / Bearer token on initial mount
  useEffect(() => {
    let cancelled = false;

    fetch(`${API_BASE}/auth/session`, {
      credentials: 'include',
      headers: getAuthHeaders(),
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const payload = await res.json();
          if (cancelled || !payload?.authenticated || !payload?.account?.username) return;
          saveStoredAuth(payload.account, payload.token || null);
          setPlaybackOwner(payload.account.username);
          lastRemoteFetchAtRef.current = Date.now();
          setCurrentUser((prev) => {
            if (prev?.username === payload.account.username && prev?.email === payload.account.email) {
              return prev;
            }
            return payload.account;
          });
          if (payload.data) {
            hydrateAccountData(payload.account.username, payload.data);
          }
          setTimeout(() => {
            if (!cancelled) {
              syncReadyRef.current = true;
              if (dirtySyncRef.current) flushCloudSync({ keepalive: false });
            }
          }, 0);
          return;
        }

        // Only clear local session on explicit revocation/deleted user; never kick out on offline/5xx or legacy local login
        if (res.status === 401) {
          let errBody = null;
          try { errBody = await res.json(); } catch {}
          const hasStoredToken = Boolean(getStoredAuthToken());
          if (hasStoredToken && (errBody?.code === 'USER_NOT_FOUND' || errBody?.code === 'SESSION_REVOKED')) {
            clearStoredAuth();
            setPlaybackOwner(null);
            setCurrentUser(null);
          }
        }
      })
      .catch(() => {
        // Offline / transient network error — keep cached login intact!
      });

    return () => { cancelled = true; };
  }, [hydrateAccountData, flushCloudSync]);

  // Fetch latest data from server when logged-in user changes (cross-device sync + legacy cached login fallback)
  useEffect(() => {
    if (!dataOwner) {
      syncReadyRef.current = true;
      return;
    }

    let cancelled = false;
    syncReadyRef.current = false;

    fetch(`${API_BASE}/user/data?username=${encodeURIComponent(dataOwner)}`, {
      credentials: 'include',
      headers: getAuthHeaders(),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return;
        if (data) {
          lastRemoteFetchAtRef.current = Date.now();
          hydrateAccountData(dataOwner, data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setTimeout(() => {
            if (!cancelled) {
              syncReadyRef.current = true;
              if (dirtySyncRef.current) flushCloudSync({ keepalive: false });
            }
          }, 0);
        }
      });

    return () => { cancelled = true; };
  }, [dataOwner, hydrateAccountData, flushCloudSync]);

  // Subscribe to playback position & player preference saves -> live UI update + cloud sync
  useEffect(() => subscribePlaybackState((evt) => {
    if (evt?.kind === 'position_cleared' && evt.key) {
      clearedPlaybackKeysRef.current.add(evt.key);
    } else if (evt?.kind === 'position_saved' && evt.key) {
      clearedPlaybackKeysRef.current.delete(evt.key);
    }
    setPlaybackSyncVersion(v => v + 1);
    if (latestSyncStateRef.current.dataOwner && syncReadyRef.current) {
      scheduleCloudSync(800);
    }
  }), [scheduleCloudSync]);

  // Flush pending sync on tab hide / page close / reconnect, and refresh cross-device data on tab focus
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (latestSyncStateRef.current.dataOwner && (dirtySyncRef.current || playerTitleRef.current)) {
          flushCloudSync({ keepalive: true });
        }
      } else if (document.visibilityState === 'visible') {
        const owner = latestSyncStateRef.current.dataOwner;
        if (!owner || dirtySyncRef.current || playerTitleRef.current) return;
        if (Date.now() - lastRemoteFetchAtRef.current < 15000) return;
        lastRemoteFetchAtRef.current = Date.now();
        fetch(`${API_BASE}/user/data?username=${encodeURIComponent(owner)}`, {
          credentials: 'include',
          headers: getAuthHeaders(),
        })
          .then(r => (r.ok ? r.json() : null))
          .then(data => {
            if (data && latestSyncStateRef.current.dataOwner === owner && !dirtySyncRef.current) {
              hydrateAccountData(owner, data);
            }
          })
          .catch(() => {});
      }
    };

    const handlePageHide = () => {
      if (latestSyncStateRef.current.dataOwner && (dirtySyncRef.current || playerTitleRef.current)) {
        flushCloudSync({ keepalive: true });
      }
    };

    const handleOnline = () => {
      if (latestSyncStateRef.current.dataOwner && dirtySyncRef.current) {
        flushCloudSync({ keepalive: false });
      }
    };

    const handleStorage = (e) => {
      if (e.key === AUTH_USER_KEY) {
        if (!e.newValue) {
          setPlaybackOwner(null);
          setCurrentUser(null);
        } else {
          try {
            const parsed = JSON.parse(e.newValue);
            if (parsed?.username) {
              setPlaybackOwner(parsed.username);
              setCurrentUser(parsed);
            }
          } catch {}
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
    window.addEventListener('storage', handleStorage);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('storage', handleStorage);
    };
  }, [flushCloudSync, hydrateAccountData]);

  // Apply accent color on mount and when settings change
  useEffect(() => {
    applyAccentColor(userSettings?.accentColor || 'red');
  }, [userSettings]);

  // Persist locally & sync to cloud only after owner switch & hydration settle (no stale overwrites!)
  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'mylist'), JSON.stringify(myList)); } catch {}
    try { localStorage.setItem(userKey(dataOwner, 'history'), JSON.stringify(watchHistory)); } catch {}
    if (userSettings) {
      try { localStorage.setItem(userKey(dataOwner, 'settings'), JSON.stringify(userSettings)); } catch {}
    }
    if (userProfile) {
      try { localStorage.setItem(userKey(dataOwner, 'profile'), JSON.stringify(userProfile)); } catch {}
    }
    if (dataOwner && syncReadyRef.current) {
      scheduleCloudSync(450);
    }
  }, [dataOwner, loadedOwner, myList, watchHistory, userSettings, userProfile, scheduleCloudSync]);

  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'mylist-meta'), JSON.stringify(myListMeta)); } catch {}
    if (dataOwner && syncReadyRef.current) {
      scheduleCloudSync(450);
    }
  }, [dataOwner, loadedOwner, myListMeta, scheduleCloudSync]);

  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'reactions'), JSON.stringify(reactions)); } catch {}
    if (dataOwner && syncReadyRef.current) {
      scheduleCloudSync(450);
    }
  }, [dataOwner, loadedOwner, reactions, scheduleCloudSync]);

  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'recent-searches'), JSON.stringify(recentSearches)); } catch {}
    if (dataOwner && syncReadyRef.current) {
      scheduleCloudSync(600);
    }
  }, [dataOwner, loadedOwner, recentSearches, scheduleCloudSync]);

  // ── Recent search helpers (account-scoped + cloud synced) ──
  const addRecentSearch = useCallback((term) => {
    const clean = typeof term === 'string' ? term.trim() : '';
    if (clean.length < 2) return;
    setRecentSearches(prev => [clean, ...prev.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6));
  }, []);

  const removeRecentSearch = useCallback((term) => {
    setRecentSearches(prev => prev.filter(x => x !== term));
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
  }, []);

  // ── Watch History helpers ──
  const addToHistory = useCallback((item, season, episode, provider) => {
    if (!item) return;
    setWatchHistory(prev => {
      const id = item.tmdbId || item.id;
      const entry = {
        id,
        type: item.type,
        title: item.title,
        poster: item.poster,
        backdrop: item.backdrop,
        season: item.type === 'tv' ? Number(season) || 1 : undefined,
        episode: item.type === 'tv' ? Number(episode) || 1 : undefined,
        provider: provider || DEFAULT_EMBED_PROVIDER_ID,
        watchedAt: Date.now(),
      };
      const filtered = prev.filter(h => !(h.id === entry.id && h.season === entry.season && h.episode === entry.episode));
      return [entry, ...filtered].slice(0, 100);
    });
  }, []);

  const removeFromHistory = useCallback((id, season, episode) => {
    setWatchHistory(prev => prev.filter(h => {
      if (h.id !== id) return true;
      if (season === undefined) return false;
      return !(h.season === season && h.episode === episode);
    }));
  }, []);

  const clearHistory = useCallback(() => setWatchHistory([]), []);

  // ── Reactions (Like / Dislike) ──
  const toggleReaction = useCallback((id, kind) => {
    setReactions(prev => {
      const next = { ...prev };
      if (next[id] === kind) delete next[id];
      else next[id] = kind;
      return next;
    });
  }, []);

  // ── Auth handlers ──
  const handleLogin = useCallback((account, serverData, token = null) => {
    syncReadyRef.current = false;
    dirtySyncRef.current = false;
    clearedPlaybackKeysRef.current.clear();
    clearTimeout(syncTimer);

    saveStoredAuth(account, token);
    setPlaybackOwner(account?.username || null);

    // Pre-write serverData to localStorage so the dataOwner switch reads fresh data immediately
    if (serverData && account?.username) {
      const owner = account.username;
      if (Array.isArray(serverData.myList)) {
        try { localStorage.setItem(userKey(owner, 'mylist'), JSON.stringify(serverData.myList)); } catch {}
      }
      if (serverData.myListMeta && typeof serverData.myListMeta === 'object') {
        try { localStorage.setItem(userKey(owner, 'mylist-meta'), JSON.stringify(serverData.myListMeta)); } catch {}
      }
      if (Array.isArray(serverData.watchHistory)) {
        try { localStorage.setItem(userKey(owner, 'history'), JSON.stringify(serverData.watchHistory)); } catch {}
      }
      if (serverData.reactions && typeof serverData.reactions === 'object') {
        try { localStorage.setItem(userKey(owner, 'reactions'), JSON.stringify(serverData.reactions)); } catch {}
      }
      if (Array.isArray(serverData.recentSearches)) {
        try { localStorage.setItem(userKey(owner, 'recent-searches'), JSON.stringify(serverData.recentSearches)); } catch {}
      }
      if (serverData.playbackPositions && typeof serverData.playbackPositions === 'object') {
        const merged = mergePlaybackPositions(
          getAllPlaybackPositions(null, owner),
          serverData.playbackPositions
        );
        replacePlaybackPositions(merged, null, { owner, silent: true });
      }
      if (serverData.playerPrefs && typeof serverData.playerPrefs === 'object') {
        savePlayerPreferences(serverData.playerPrefs, null, { owner, silent: true });
      }
      if (serverData.settings) {
        applyAccentColor(serverData.settings.accentColor || 'red');
        try { localStorage.setItem(userKey(owner, 'settings'), JSON.stringify(serverData.settings)); } catch {}
      }
      if (serverData.profile) {
        try { localStorage.setItem(userKey(owner, 'profile'), JSON.stringify(serverData.profile)); } catch {}
      }
    }

    setPlaybackSyncVersion(v => v + 1);
    setCurrentUser(account);
    setCurrentView('home');
  }, []);

  const handleSignOut = useCallback(() => {
    clearTimeout(syncTimer);
    dirtySyncRef.current = false;
    clearedPlaybackKeysRef.current.clear();
    fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
    }).catch(() => {});
    clearStoredAuth();
    setPlaybackOwner(null);
    setPlaybackSyncVersion(v => v + 1);
    setCurrentUser(null);
    setPlayerTitle(null);
    setSelectedTitle(null);
    setSearchOpen(false);
    setCurrentView('home');
  }, []);

  // ── Dynamic tab title ──
  useEffect(() => {
    if (playerTitle) {
      const ep = playerTitle.type === 'tv' ? ` — S${playerSeason} E${playerEpisode}` : '';
      document.title = `${playerTitle.title}${ep} — NOVA`;
    } else if (selectedTitle) {
      document.title = `${selectedTitle.title} — NOVA`;
    } else {
      const labels = {
        home: 'Home', movies: 'Movies', shows: 'TV Shows', series: 'Series',
        filipino: 'Filipino', kdrama: 'K-Drama', anime: 'Anime',
        mylist: 'My List', account: 'Account', settings: 'Settings', login: 'Sign In',
      };
      document.title = `NOVA — ${labels[currentView] || 'Stream Movies & TV'}`;
    }
  }, [playerTitle, selectedTitle, currentView, playerSeason, playerEpisode]);

  // ── Fetch catalog ──
  useEffect(() => {
    async function load() {
      try {
        const [
          trending, popularMovies, topRatedMovies, upcoming, nowPlaying,
          popularTV, topRatedTV, airingToday,
          actionMovies, comedyMovies, horrorMovies, sciFiMovies,
          filipinoMedia, kdrama, anime,
        ] = await Promise.all([
          fetchTrending(), fetchPopularMovies(), fetchTopRatedMovies(), fetchUpcomingMovies(),
          fetchNowPlayingMovies(), fetchPopularTV(), fetchTopRatedTV(), fetchAiringTodayTV(),
          fetchGenreMovies(28), fetchGenreMovies(35), fetchGenreMovies(27), fetchGenreMovies(878),
          fetchFilipinoMedia(), fetchKDrama(), fetchAnime(),
        ]);
        trending.slice(0, 5).forEach(t => { t.featured = true; });
        setCatalog({
          trending, popularMovies, topRatedMovies, upcoming, nowPlaying,
          popularTV, topRatedTV, airingToday,
          actionMovies, comedyMovies, horrorMovies, sciFiMovies,
          filipinoMedia, kdrama, anime,
        });
      } catch (err) {
        console.error('Failed to load catalog:', err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // Accepts either an item object (recommended so metadata is cached) or a raw numeric ID
  const toggleMyList = useCallback((itemOrId) => {
    const isObj = itemOrId && typeof itemOrId === 'object';
    const id = isObj ? (itemOrId.tmdbId || itemOrId.id) : itemOrId;
    if (!id) return;

    if (isObj) {
      const meta = extractMinimalMeta(itemOrId);
      if (meta) {
        setMyListMeta(prev => ({ ...prev, [id]: meta }));
      }
    }

    setMyList(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [id, ...prev]));
  }, []);

  const playTitle = useCallback((item, season = 1, episode = 1) => {
    if (!item) return;
    const s = Math.max(1, parseInt(season, 10) || 1);
    const e = Math.max(1, parseInt(episode, 10) || 1);
    setPlayerTitle(item);
    setPlayerSeason(s);
    setPlayerEpisode(e);
    addToHistory(item, s, e);
  }, [addToHistory]);

  // Play any direct HLS/MP4 stream URL in NovaPlayer via the CORS-safe /api/hls-proxy endpoint
  const playDirectStream = useCallback((rawUrl, title = 'Direct Stream') => {
    const check = parseAndValidateUrl(rawUrl);
    if (!check.valid || !check.url) return false;
    const proxiedUrl = `/api/hls-proxy?url=${encodeURIComponent(check.url)}`;
    const directItem = {
      id: 99999901,
      tmdbId: 99999901,
      type: 'movie',
      title: (typeof title === 'string' && title.trim()) ? title.trim() : 'Direct Stream',
      streamUrl: proxiedUrl,
      sources: [{ url: proxiedUrl, mimeType: 'application/vnd.apple.mpegurl' }],
    };
    setSelectedTitle(null);
    setSearchOpen(false);
    setPlayerTitle(directItem);
    setPlayerSeason(1);
    setPlayerEpisode(1);
    return true;
  }, []);

  // Collect all unique catalog titles
  const allTitles = useMemo(() => {
    const map = new Map();
    Object.values(catalog).flat().forEach(t => {
      if (t && !map.has(t.id)) map.set(t.id, t);
    });
    return Array.from(map.values());
  }, [catalog]);

  // Refs for latest state inside popstate listener
  const playerTitleRef = useRef(playerTitle);
  playerTitleRef.current = playerTitle;
  const selectedTitleRef = useRef(selectedTitle);
  selectedTitleRef.current = selectedTitle;
  const allTitlesRef = useRef(allTitles);
  allTitlesRef.current = allTitles;
  const skipNextHistorySyncRef = useRef(false);

  // ── URL Syncing (Player, DetailModal, Views, Episode replaceState) ──
  const isInitialMount = useRef(true);
  const prevHistoryRef = useRef({ playerId: null, selectedId: null, view: currentView });

  useEffect(() => {
    const currentPlayerId = playerTitle ? (playerTitle.tmdbId || playerTitle.id) : null;
    const currentSelectedId = selectedTitle ? (selectedTitle.tmdbId || selectedTitle.id) : null;

    if (isInitialMount.current) {
      isInitialMount.current = false;
      const params = new URLSearchParams(window.location.search);
      if (params.get('play') || params.get('title')) {
        prevHistoryRef.current = { playerId: currentPlayerId, selectedId: currentSelectedId, view: currentView };
        return;
      }
      const initialTarget = currentView === 'home' ? '/' : `/${currentView}`;
      const currentUrl = window.location.pathname + window.location.search;
      if (currentUrl !== initialTarget) {
        window.history.replaceState({ view: currentView }, '', initialTarget);
      }
      prevHistoryRef.current = { playerId: currentPlayerId, selectedId: currentSelectedId, view: currentView };
      return;
    }

    if (skipNextHistorySyncRef.current) {
      skipNextHistorySyncRef.current = false;
      prevHistoryRef.current = { playerId: currentPlayerId, selectedId: currentSelectedId, view: currentView };
      return;
    }

    const targetUrl = playerTitle
      ? `/?play=${playerTitle.type}&id=${currentPlayerId}&s=${playerSeason}&e=${playerEpisode}`
      : selectedTitle
        ? `/?title=${selectedTitle.type}&id=${currentSelectedId}`
        : (currentView === 'home' ? '/' : `/${currentView}`);

    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl !== targetUrl) {
      const isEpisodeSwitch = Boolean(
        playerTitle
        && prevHistoryRef.current.playerId !== null
        && String(prevHistoryRef.current.playerId) === String(currentPlayerId)
      );
      const stateObj = { player: Boolean(playerTitle), title: Boolean(selectedTitle), view: currentView };
      if (isEpisodeSwitch) {
        window.history.replaceState(stateObj, '', targetUrl);
      } else {
        window.history.pushState(stateObj, '', targetUrl);
      }
    }

    prevHistoryRef.current = { playerId: currentPlayerId, selectedId: currentSelectedId, view: currentView };
  }, [playerTitle, playerSeason, playerEpisode, selectedTitle, currentView]);

  useEffect(() => {
    const syncViewFromPath = () => {
      const path = window.location.pathname.substring(1);
      if (VALID_VIEWS.includes(path)) {
        setCurrentView(path === 'register' || path === 'auth' ? 'login' : path);
      } else if (path === '') {
        setCurrentView('home');
      }
    };

    const resolveTitleById = async (type, id) => {
      const numId = Number(id);
      const cached = allTitlesRef.current.find(
        t => (t.tmdbId === numId || t.id === numId) && t.type === type
      );
      if (cached) return cached;
      return type === 'tv' ? fetchTVDetails(id) : fetchMovieDetails(id);
    };

    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const playParam = params.get('play');
      const titleParam = params.get('title');
      const idParam = params.get('id')?.trim();

      if (playerTitleRef.current && !playParam) {
        skipNextHistorySyncRef.current = true;
        setPlayerTitle(null);
        if ((titleParam === 'movie' || titleParam === 'tv') && idParam && /^\d{1,12}$/.test(idParam)) {
          if (!selectedTitleRef.current || String(selectedTitleRef.current.tmdbId || selectedTitleRef.current.id) !== idParam) {
            resolveTitleById(titleParam, idParam)
              .then(details => {
                skipNextHistorySyncRef.current = true;
                setSelectedTitle(details);
              })
              .catch(() => {});
          }
        } else {
          syncViewFromPath();
        }
        return;
      }

      if (playParam) {
        const deepLink = parsePlaybackDeepLink(window.location.search);
        if (deepLink) {
          const curId = playerTitleRef.current ? String(playerTitleRef.current.tmdbId || playerTitleRef.current.id) : null;
          if (curId === String(deepLink.id)) {
            skipNextHistorySyncRef.current = true;
            setPlayerSeason(deepLink.season);
            setPlayerEpisode(deepLink.episode);
          } else {
            resolveTitleById(deepLink.type, deepLink.id)
              .then(details => {
                skipNextHistorySyncRef.current = true;
                setPlayerTitle(details);
                setPlayerSeason(deepLink.season);
                setPlayerEpisode(deepLink.episode);
              })
              .catch(() => {});
          }
        }
        return;
      }

      if (selectedTitleRef.current && !titleParam) {
        skipNextHistorySyncRef.current = true;
        setSelectedTitle(null);
        syncViewFromPath();
        return;
      }

      if ((titleParam === 'movie' || titleParam === 'tv') && idParam && /^\d{1,12}$/.test(idParam)) {
        resolveTitleById(titleParam, idParam)
          .then(details => {
            skipNextHistorySyncRef.current = true;
            setSelectedTitle(details);
          })
          .catch(() => {});
        return;
      }

      skipNextHistorySyncRef.current = true;
      syncViewFromPath();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // ── Deep linking on mount (?stream=..., ?play=..., or ?title=...) ──
  useEffect(() => {
    const initialParams = new URLSearchParams(window.location.search);
    const directStreamParam = initialParams.get('stream');
    if (directStreamParam) {
      const titleParam = initialParams.get('title') || 'Direct Stream';
      playDirectStream(directStreamParam, titleParam);
      return;
    }

    const deepLink = parsePlaybackDeepLink(window.location.search);
    if (deepLink) {
      async function loadDirectPlayLink() {
        try {
          const details = deepLink.type === 'tv'
            ? await fetchTVDetails(deepLink.id)
            : await fetchMovieDetails(deepLink.id);
          setPlayerTitle(details);
          setPlayerSeason(deepLink.season);
          setPlayerEpisode(deepLink.episode);
        } catch (err) {
          console.error('Failed to load direct link', err);
        }
      }
      loadDirectPlayLink();
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const titleType = params.get('title');
    const titleId = params.get('id')?.trim();
    if ((titleType === 'movie' || titleType === 'tv') && titleId && /^\d{1,12}$/.test(titleId)) {
      async function loadDirectTitleLink() {
        try {
          const details = titleType === 'tv'
            ? await fetchTVDetails(titleId)
            : await fetchMovieDetails(titleId);
          setSelectedTitle(details);
        } catch (err) {
          console.error('Failed to load title deep link', err);
        }
      }
      loadDirectTitleLink();
    }
  }, []);

  // Resolve full list items for My List (supports catalog items, search results, browse items, and history entries)
  const myListItems = useMemo(() => {
    const catalogMap = new Map(allTitles.map(t => [t.id, t]));
    const historyMap = new Map();
    for (const h of watchHistory) {
      if (!historyMap.has(h.id)) historyMap.set(h.id, h);
    }

    return myList
      .map(id => {
        if (catalogMap.has(id)) return catalogMap.get(id);
        if (myListMeta[id]) return myListMeta[id];
        if (historyMap.has(id)) {
          const h = historyMap.get(id);
          return {
            id: h.id,
            tmdbId: h.id,
            type: h.type,
            title: h.title,
            poster: h.poster,
            backdrop: h.backdrop,
            score: 0,
            matchScore: 85,
            year: '',
            genre: [],
          };
        }
        return null;
      })
      .filter(Boolean);
  }, [myList, allTitles, myListMeta, watchHistory]);

  // O(1) lookup set for card isInList checks
  const myListSet = useMemo(() => new Set(myList), [myList]);

  const ctx = useMemo(() => ({
    currentView, setCurrentView,
    selectedTitle, setSelectedTitle,
    playerTitle, setPlayerTitle,
    playerSeason, setPlayerSeason,
    playerEpisode, setPlayerEpisode,
    playTitle, playDirectStream,
    searchOpen, setSearchOpen,
    myListTab, setMyListTab,
    myList, myListSet, myListItems, myListMeta, toggleMyList,
    watchHistory, addToHistory, removeFromHistory, clearHistory,
    reactions, toggleReaction,
    recentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches,
    playbackSyncVersion,
    catalog, allTitles, loading,
    currentUser, handleLogin, handleSignOut,
    userSettings, setUserSettings,
    userProfile, setUserProfile,
    accentColors: ACCENT_COLORS,
    applyAccentColor,
  }), [
    currentView, selectedTitle, playerTitle, playerSeason, playerEpisode,
    playTitle, playDirectStream, searchOpen, myListTab, myList, myListSet, myListItems, myListMeta, toggleMyList,
    watchHistory, addToHistory, removeFromHistory, clearHistory,
    reactions, toggleReaction,
    recentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches,
    playbackSyncVersion,
    catalog, allTitles, loading,
    currentUser, handleLogin, handleSignOut, userSettings, userProfile,
  ]);

  const isAuthView = currentView === 'login' || currentView === 'auth';

  const renderView = () => {
    switch (currentView) {
      case 'home': return <HomeView key="home" />;
      case 'movies': return <BrowseView key="movies" type="movies" />;
      case 'shows': return <BrowseView key="shows" type="shows" />;
      case 'series': return <BrowseView key="series" type="series" />;
      case 'filipino': return <BrowseView key="filipino" type="filipino" />;
      case 'kdrama': return <BrowseView key="kdrama" type="kdrama" />;
      case 'anime': return <BrowseView key="anime" type="anime" />;
      case 'mylist': return <MyListView key="mylist" />;
      case 'account': return <AccountView key="account" />;
      case 'settings': return <SettingsView key="settings" />;
      case 'login':
      case 'auth':
        return <AuthView key="login" onLogin={handleLogin} />;
      default: return <HomeView key="home" />;
    }
  };

  return (
    <ErrorBoundary>
      <AppContext.Provider value={ctx}>
        <Navbar />
        {!isAuthView && <MobileNav />}
        <main className="main-content" style={isAuthView ? { paddingBottom: 0 } : undefined}>
          <AnimatePresence mode="wait">
            {renderView()}
          </AnimatePresence>
        </main>
        <SearchOverlay />
        <AnimatePresence mode="wait">
          {selectedTitle && (
            <DetailModal key={`modal-${selectedTitle.tmdbId || selectedTitle.id}`} item={selectedTitle} />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {playerTitle && (
            <VideoPlayer key={playerTitle.tmdbId || playerTitle.id} />
          )}
        </AnimatePresence>
      </AppContext.Provider>
    </ErrorBoundary>
  );
}

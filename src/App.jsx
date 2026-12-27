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
import { parsePlaybackDeepLink } from './streaming/urlValidator.js';
import { DEFAULT_EMBED_PROVIDER_ID } from './streaming/providers.js';

export const AppContext = React.createContext();

// ── Cloud sync helper ──
const API_BASE = '/api';
let syncTimer = null;
function syncToCloud(username, myList, watchHistory, settings, profile) {
  if (!username) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    fetch(`${API_BASE}/user/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, myList, watchHistory, settings, profile }),
    }).catch(() => {});
  }, 500);
}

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
  // ── Auth state ──
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('nova-current-user')
        || sessionStorage.getItem('nova-current-user');
      if (saved) {
        const parsed = JSON.parse(saved);
        try { localStorage.setItem('nova-current-user', saved); } catch {}
        try { sessionStorage.setItem('nova-current-user', saved); } catch {}
        return parsed;
      }
      return null;
    } catch { return null; }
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
  const [loadedOwner, setLoadedOwner] = useState(dataOwner);

  const [myList, setMyList] = useState(() => readJson(userKey(dataOwner, 'mylist'), []));
  const [myListMeta, setMyListMeta] = useState(() => readJson(userKey(dataOwner, 'mylist-meta'), {}));
  const [watchHistory, setWatchHistory] = useState(() => readJson(userKey(dataOwner, 'history'), []));
  const [userSettings, setUserSettings] = useState(() => readJson(userKey(dataOwner, 'settings'), null));
  const [userProfile, setUserProfile] = useState(() => readJson(userKey(dataOwner, 'profile'), null));
  const [reactions, setReactions] = useState(() => readJson(userKey(dataOwner, 'reactions'), {}));

  // Reload local user data when switching accounts (suppress cloud sync & stale writes during switch)
  const prevOwnerRef = useRef(dataOwner);
  useEffect(() => {
    if (prevOwnerRef.current !== dataOwner) {
      prevOwnerRef.current = dataOwner;
      syncReadyRef.current = false;
      clearTimeout(syncTimer);
      setMyList(readJson(userKey(dataOwner, 'mylist'), []));
      setMyListMeta(readJson(userKey(dataOwner, 'mylist-meta'), {}));
      setWatchHistory(readJson(userKey(dataOwner, 'history'), []));
      setUserSettings(readJson(userKey(dataOwner, 'settings'), null));
      setUserProfile(readJson(userKey(dataOwner, 'profile'), null));
      setReactions(readJson(userKey(dataOwner, 'reactions'), {}));
      setLoadedOwner(dataOwner);
      if (!dataOwner) {
        syncReadyRef.current = true;
      }
    }
  }, [dataOwner]);

  // Fetch latest data from server on mount or when logged-in user changes (cross-device sync)
  useEffect(() => {
    if (!dataOwner) {
      syncReadyRef.current = true;
      return;
    }

    let cancelled = false;
    syncReadyRef.current = false;

    fetch(`${API_BASE}/user/data?username=${encodeURIComponent(dataOwner)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return;
        if (data) {
          if (Array.isArray(data.myList)) {
            setMyList(data.myList);
            try { localStorage.setItem(userKey(dataOwner, 'mylist'), JSON.stringify(data.myList)); } catch {}
          }
          if (Array.isArray(data.watchHistory)) {
            setWatchHistory(data.watchHistory);
            try { localStorage.setItem(userKey(dataOwner, 'history'), JSON.stringify(data.watchHistory)); } catch {}
          }
          if (data.settings) {
            setUserSettings(data.settings);
            applyAccentColor(data.settings.accentColor || 'red');
            try { localStorage.setItem(userKey(dataOwner, 'settings'), JSON.stringify(data.settings)); } catch {}
          }
          if (data.profile) {
            setUserProfile(data.profile);
            try { localStorage.setItem(userKey(dataOwner, 'profile'), JSON.stringify(data.profile)); } catch {}
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          // Delay enabling cloud sync until React commits hydrated state
          setTimeout(() => { syncReadyRef.current = true; }, 0);
        }
      });

    return () => { cancelled = true; };
  }, [dataOwner]);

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
      syncToCloud(dataOwner, myList, watchHistory, userSettings, userProfile);
    }
  }, [dataOwner, loadedOwner, myList, watchHistory, userSettings, userProfile]);

  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'mylist-meta'), JSON.stringify(myListMeta)); } catch {}
  }, [dataOwner, loadedOwner, myListMeta]);

  useEffect(() => {
    if (loadedOwner !== dataOwner) return;
    try { localStorage.setItem(userKey(dataOwner, 'reactions'), JSON.stringify(reactions)); } catch {}
  }, [dataOwner, loadedOwner, reactions]);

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
  const handleLogin = useCallback((account, serverData) => {
    syncReadyRef.current = false;
    clearTimeout(syncTimer);
    const json = JSON.stringify(account);
    try { localStorage.setItem('nova-current-user', json); } catch {}
    try { sessionStorage.setItem('nova-current-user', json); } catch {}

    // Pre-write serverData to localStorage so the dataOwner switch reads fresh data
    if (serverData) {
      if (Array.isArray(serverData.myList)) {
        try { localStorage.setItem(userKey(account.username, 'mylist'), JSON.stringify(serverData.myList)); } catch {}
      }
      if (Array.isArray(serverData.watchHistory)) {
        try { localStorage.setItem(userKey(account.username, 'history'), JSON.stringify(serverData.watchHistory)); } catch {}
      }
      if (serverData.settings) {
        applyAccentColor(serverData.settings.accentColor || 'red');
        try { localStorage.setItem(userKey(account.username, 'settings'), JSON.stringify(serverData.settings)); } catch {}
      }
      if (serverData.profile) {
        try { localStorage.setItem(userKey(account.username, 'profile'), JSON.stringify(serverData.profile)); } catch {}
      }
    }

    setCurrentUser(account);
    setCurrentView('home');
  }, []);

  const handleSignOut = useCallback(() => {
    clearTimeout(syncTimer);
    try { localStorage.removeItem('nova-current-user'); } catch {}
    try { sessionStorage.removeItem('nova-current-user'); } catch {}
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

  // ── Deep linking on mount (?play=... or ?title=...) ──
  useEffect(() => {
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
    playTitle,
    searchOpen, setSearchOpen,
    myListTab, setMyListTab,
    myList, myListSet, myListItems, toggleMyList,
    watchHistory, addToHistory, removeFromHistory, clearHistory,
    reactions, toggleReaction,
    catalog, allTitles, loading,
    currentUser, handleLogin, handleSignOut,
    userSettings, setUserSettings,
    userProfile, setUserProfile,
    accentColors: ACCENT_COLORS,
    applyAccentColor,
  }), [
    currentView, selectedTitle, playerTitle, playerSeason, playerEpisode,
    playTitle, searchOpen, myListTab, myList, myListSet, myListItems, toggleMyList,
    watchHistory, addToHistory, removeFromHistory, clearHistory,
    reactions, toggleReaction,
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

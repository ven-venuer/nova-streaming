import React, { useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft, X, ChevronLeft, ChevronRight,
  ListVideo, Server, Check, Play, Pause, Film, RefreshCw, RotateCcw,
  ShieldCheck, ShieldOff, Maximize, Minimize, Volume2, VolumeX,
  RotateCw, Lock, Unlock,
} from 'lucide-react';
import { AppContext } from '../App.jsx';
import {
  fetchTVDetails,
  fetchTVSeasonEpisodes,
} from '../tmdb.js';
import {
  STREAM_PROVIDERS as PROVIDERS,
  getProviderById,
  getEmbedSandboxAttr,
  sendProviderCommand,
  parseProviderMessage,
  StreamErrorCode,
  createStreamError,
} from '../streaming/providers.js';
import { sourceMonitor } from '../streaming/sourceMonitor.js';
import {
  selectInitialProvider,
  getNextFailoverProvider,
  loadSourceForProvider,
} from '../streaming/sourceController.js';
import {
  getPlaybackPosition,
  savePlaybackPosition,
  clearPlaybackPosition,
  getAllPlaybackPositions,
  getAllWatchedEpisodes,
  markEpisodeWatched,
  subscribePlaybackState,
  getPlayerPreferences,
  savePlayerPreferences,
} from '../streaming/playbackState.js';
import { parsePlaybackDeepLink } from '../streaming/urlValidator.js';
import NovaPlayer from './NovaPlayer.jsx';

const THEME = {
  primary: 'var(--accent-primary, #e50914)',
  bg: '#080810',
  surface: '#11111d',
  text: '#ffffff',
  textSec: 'rgba(255,255,255,0.72)',
  textMuted: 'rgba(255,255,255,0.45)',
};

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const PLAYER_STYLES = `
  .nova-native-video::cue {
    color: transparent !important;
    background-color: transparent !important;
    text-shadow: none !important;
  }
  .nova-native-video.nova-cues-native::cue {
    color: #ffffff !important;
    background-color: rgba(8, 8, 16, 0.74) !important;
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95) !important;
    font-family: 'DM Sans', system-ui, sans-serif !important;
    font-weight: 600 !important;
  }
  .nova-native-video:not(.nova-cues-native)::-webkit-media-text-track-container {
    display: none !important;
  }
  @keyframes nova-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.55; transform: scale(0.94); }
  }
  @keyframes nova-shimmer {
    0% { background-position: -220% 0; }
    100% { background-position: 220% 0; }
  }
  .nova-resolver-text {
    background: linear-gradient(90deg, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0.95) 50%, rgba(255,255,255,0.42) 100%);
    background-size: 220% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: nova-shimmer 1.9s linear infinite;
  }
  .nova-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    background: rgba(70,211,105,0.14);
    color: #7cf09a;
    border: 1px solid rgba(70,211,105,0.32);
    flex-shrink: 0;
  }
  .nova-ep-progress-track {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 4px;
    background: rgba(255,255,255,0.16);
  }
  .nova-ep-progress-fill {
    height: 100%;
    background: var(--accent-primary, #e50914);
    border-radius: 0 2px 2px 0;
  }
  .nova-player-btn {
    transition: background-color 0.16s ease, transform 0.14s ease, border-color 0.16s ease, opacity 0.16s ease;
    outline: none;
  }
  .nova-player-btn:hover:not(:disabled) {
    background: rgba(255,255,255,0.16) !important;
  }
  .nova-player-btn:active:not(:disabled) {
    transform: scale(0.94);
  }
  .nova-player-btn:focus-visible,
  .nova-player-focus:focus-visible,
  .nova-player-menu-item:focus-visible,
  .nova-ep-card:focus-visible,
  .nova-season-pill:focus-visible {
    outline: 2.5px solid #ffffff !important;
    outline-offset: 2px;
    box-shadow: 0 0 0 5px var(--accent-primary, #e50914);
  }
  .nova-player-icon-btn {
    background: transparent;
    border: none;
    color: #ffffff;
    width: 38px;
    height: 38px;
    border-radius: 10px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .nova-player-top-btn {
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.1);
    color: #ffffff;
    height: 38px;
    min-width: 38px;
    padding: 0 10px;
    border-radius: 10px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-family: 'DM Sans', system-ui, sans-serif;
    font-size: 13px;
    font-weight: 500;
    flex-shrink: 0;
  }
  .nova-player-top-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .nova-player-menu-item {
    width: 100%;
    background: transparent;
    border: none;
    color: rgba(255,255,255,0.78);
    padding: 9px 10px;
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: 'DM Sans', system-ui, sans-serif;
    font-size: 13px;
    font-weight: 400;
    text-align: left;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .nova-player-menu-item:hover {
    background: rgba(255,255,255,0.08);
    color: #ffffff;
  }
  .nova-player-menu-item[data-active="true"] {
    background: rgba(255,255,255,0.12);
    color: #ffffff;
    font-weight: 600;
  }
  .nova-ep-card {
    width: 100%;
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.06);
    border-radius: 12px;
    padding: 10px;
    display: flex;
    gap: 12px;
    align-items: flex-start;
    text-align: left;
    cursor: pointer;
    color: #ffffff;
    font-family: 'DM Sans', system-ui, sans-serif;
    transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.14s ease;
  }
  .nova-ep-card:hover {
    background: rgba(255,255,255,0.08);
    border-color: rgba(255,255,255,0.14);
  }
  .nova-ep-card[data-active="true"] {
    background: rgba(255,255,255,0.1);
    border-color: var(--accent-primary, #e50914);
  }
  .nova-season-pill {
    background: rgba(255,255,255,0.07);
    border: 1px solid rgba(255,255,255,0.09);
    color: rgba(255,255,255,0.78);
    border-radius: 999px;
    padding: 7px 14px;
    font-family: 'DM Sans', system-ui, sans-serif;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .nova-season-pill:hover {
    background: rgba(255,255,255,0.14);
    color: #ffffff;
  }
  .nova-season-pill[data-active="true"] {
    background: var(--accent-primary, #e50914);
    border-color: var(--accent-primary, #e50914);
    color: #ffffff;
    font-weight: 600;
  }
  .nova-drawer-scroll::-webkit-scrollbar {
    width: 6px;
    height: 6px;
  }
  .nova-drawer-scroll::-webkit-scrollbar-thumb {
    background: rgba(255,255,255,0.16);
    border-radius: 999px;
  }
  @media (max-width: 640px) {
    .nova-hide-xs { display: none !important; }
    .nova-player-icon-btn,
    .nova-player-top-btn {
      min-width: 44px;
      height: 44px;
    }
    .nova-player-menu-item {
      min-height: 44px;
    }
    .nova-season-pill {
      min-height: 40px;
    }
  }
  @media (max-width: 820px) {
    .nova-hide-sm { display: none !important; }
  }
  @media (min-width: 1600px) {
    .nova-player-top-btn {
      height: 46px;
      min-width: 46px;
      font-size: 15px;
      padding: 0 14px;
    }
    .nova-player-icon-btn {
      width: 46px;
      height: 46px;
    }
  }
`;

export default function VideoPlayer() {
  const {
    playerTitle: item,
    setPlayerTitle,
    playerSeason,
    playerEpisode,
    setPlayerSeason,
    setPlayerEpisode,
    addToHistory,
    watchHistory,
    userSettings,
  } = useContext(AppContext);

  const isTv = item?.type === 'tv';
  const mediaId = item?.tmdbId || item?.id;
  const currentSeason = Math.max(1, Number(playerSeason) || 1);
  const currentEpisode = Math.max(1, Number(playerEpisode) || 1);

  const containerRef = useRef(null);
  const iframeRef = useRef(null);
  const shieldBarTimerRef = useRef(null);
  const triedRef = useRef(new Set());
  const loaderTimer = useRef(null);
  const embedTimeoutRef = useRef(null);
  const embedStartTimeRef = useRef(0);
  const topBarTimer = useRef(null);
  const topBarHoverRef = useRef(false);
  const topBarFocusRef = useRef(false);
  const activeEpisodeBtnRef = useRef(null);
  const lastHistoryKeyRef = useRef('');
  const liveTimeRef = useRef({ currentTime: 0, duration: 0 });
  const lastSavedAtRef = useRef(0);
  const mediaIdRef = useRef(mediaId);
  mediaIdRef.current = mediaId;

  const autoPlayEnabled = userSettings?.autoplay !== false;
  const autoNextEnabled = userSettings?.autoNextEpisode !== false;

  // Player preferences (persisted volume, mute, playbackRate, preferredProvider)
  const [playerPrefs, setPlayerPrefs] = useState(() => {
    const prefs = getPlayerPreferences();
    if (typeof userSettings?.volume === 'number' && prefs.volume === 1) {
      return { ...prefs, volume: Math.max(0, Math.min(1, userSettings.volume / 100)) };
    }
    return prefs;
  });

  // Initial provider chosen via sourceController (respects inline authorized source, deep link, user pref, history, health)
  const [provider, setProvider] = useState(() => {
    const deepLink = typeof window !== 'undefined' ? parsePlaybackDeepLink(window.location.search) : null;
    const historyEntry = Array.isArray(watchHistory)
      ? watchHistory.find((h) => String(h.id) === String(mediaId))
      : null;
    return selectInitialProvider({
      providers: PROVIDERS,
      deepLinkProviderId: deepLink?.provider || null,
      preferredProviderId: getPlayerPreferences().preferredProvider,
      historyProviderId: historyEntry?.provider || null,
      monitor: sourceMonitor,
      media: item,
    });
  });

  // Resolved source state (eliminates direct-to-embed flash bug)
  const [resolvedSource, setResolvedSource] = useState(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState(null);
  const [allFailed, setAllFailed] = useState(false);
  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [embedStalled, setEmbedStalled] = useState(false);
  const [showLoader, setShowLoader] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [subtitles, setSubtitles] = useState([]);
  const [clientSkipSegments, setClientSkipSegments] = useState([]);
  const [healthMap, setHealthMap] = useState(() => sourceMonitor.getAllHealth());

  // Resume position for current media/episode (also carried across source switches)
  const [resumeTime, setResumeTime] = useState(() => {
    const deepLink = typeof window !== 'undefined' ? parsePlaybackDeepLink(window.location.search) : null;
    if (deepLink?.startTime && String(deepLink.id) === String(mediaId)) {
      return deepLink.startTime;
    }
    const saved = getPlaybackPosition({
      mediaId,
      type: isTv ? 'tv' : 'movie',
      season: isTv ? currentSeason : null,
      episode: isTv ? currentEpisode : null,
    });
    return saved?.currentTime || 0;
  });

  // TV metadata & per-season episodes
  const [tvDetails, setTvDetails] = useState(null);
  const [seasonEpisodesMap, setSeasonEpisodesMap] = useState({});
  const [loadingSeasonNum, setLoadingSeasonNum] = useState(null);

  // Saved progress snapshot for episode cards & series progress indicators
  const [progressSnapshot, setProgressSnapshot] = useState(() => ({
    positions: getAllPlaybackPositions(),
    watched: getAllWatchedEpisodes(),
  }));
  const showEpisodesRef = useRef(false);

  // Overlay & drawer UI state
  const [showTopBar, setShowTopBar] = useState(true);
  const [novaControlsVisible, setNovaControlsVisible] = useState(true);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [drawerSeason, setDrawerSeason] = useState(1);
  const [showSources, setShowSources] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  showEpisodesRef.current = showEpisodes;

  const refreshProgressSnapshot = useCallback(() => {
    setProgressSnapshot({
      positions: getAllPlaybackPositions(),
      watched: getAllWatchedEpisodes(),
    });
  }, []);

  // Keep episode progress indicators fresh (live while drawer is open)
  useEffect(() => {
    const unsubscribe = subscribePlaybackState((event) => {
      if (!event || event.kind === 'prefs_saved') return;
      if (event.kind === 'position_saved' && !showEpisodesRef.current) return;
      refreshProgressSnapshot();
    });
    return unsubscribe;
  }, [refreshProgressSnapshot]);

  useEffect(() => {
    refreshProgressSnapshot();
  }, [mediaId, currentSeason, currentEpisode, showEpisodes, drawerSeason, refreshProgressSnapshot]);

  // Embed Click Shield & Remote Control state (blocks click-activated popup ads without `sandbox`)
  const [clickShieldActive, setClickShieldActive] = useState(false);
  const [showShieldControls, setShowShieldControls] = useState(true);
  const [embedPlaying, setEmbedPlaying] = useState(false);
  const [embedTime, setEmbedTime] = useState(0);
  const [embedDuration, setEmbedDuration] = useState(0);
  const [embedMuted, setEmbedMuted] = useState(false);
  const [embedVolume, setEmbedVolume] = useState(1);

  const currentProvider = useMemo(() => getProviderById(provider), [provider]);
  const isDirectStream = currentProvider?.mode === 'direct';
  const supportsRemoteControl = Boolean(currentProvider?.capabilities?.remoteControl);
  const blockPopupsGlobal = playerPrefs.blockPopups !== false && userSettings?.blockPopups !== false;
  const embedSandboxAttr = useMemo(
    () => getEmbedSandboxAttr(provider, {
      blockPopups: blockPopupsGlobal,
      sandboxDisabledProviders: playerPrefs.sandboxDisabledProviders || [],
      sandboxEnabledProviders: playerPrefs.sandboxEnabledProviders || [],
    }),
    [provider, blockPopupsGlobal, playerPrefs.sandboxDisabledProviders, playerPrefs.sandboxEnabledProviders]
  );
  const isPopupBlockerActive = Boolean(embedSandboxAttr);
  const isShieldProtecting = Boolean(!isDirectStream && (isPopupBlockerActive || clickShieldActive));

  // Auto-enable Click Shield on remote-controllable unsandboxed providers (e.g. Vidbolt) when Popup Blocker is ON
  useEffect(() => {
    setEmbedPlaying(false);
    setEmbedTime(0);
    setEmbedDuration(0);
    if (!currentProvider || currentProvider.mode !== 'embed') {
      setClickShieldActive(false);
      return;
    }
    const autoShield = Boolean(
      blockPopupsGlobal &&
      currentProvider.capabilities?.remoteControl &&
      !currentProvider.capabilities?.supportsSandbox
    );
    setClickShieldActive(autoShield);
    setShowShieldControls(true);
  }, [provider, currentProvider, blockPopupsGlobal, mediaId, currentSeason, currentEpisode]);

  // Track container fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const toggleContainerFullscreen = useCallback(() => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      try {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch {}
    } else if (containerRef.current) {
      try {
        if (containerRef.current.requestFullscreen) containerRef.current.requestFullscreen().catch(() => {});
        else if (containerRef.current.webkitRequestFullscreen) containerRef.current.webkitRequestFullscreen();
      } catch {}
    }
  }, []);

  const revealShieldControls = useCallback(() => {
    setShowShieldControls(true);
    clearTimeout(shieldBarTimerRef.current);
    shieldBarTimerRef.current = setTimeout(() => {
      setShowShieldControls(false);
    }, 3200);
  }, []);

  useEffect(() => () => clearTimeout(shieldBarTimerRef.current), []);
  const useNovaPlayer = Boolean(
    resolvedSource && resolvedSource.mode === 'direct' && resolvedSource.providerId === provider && !loadingSource
  );
  const embedUrl = resolvedSource && resolvedSource.mode === 'embed' && resolvedSource.providerId === provider
    ? resolvedSource.url
    : null;

  // Subscribe to live provider health updates
  useEffect(() => sourceMonitor.subscribe(setHealthMap), []);

  // Close source dropdown when focus enters cross-origin iframe
  useEffect(() => {
    if (!showSources) return;
    const handleWindowBlur = () => setShowSources(false);
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [showSources]);

  const handleClosePlayer = useCallback(() => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      try {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
      } catch {
        // Ignore fullscreen exit errors
      }
    }
    setPlayerTitle(null);
  }, [setPlayerTitle]);

  // Helper to persist live playback position immediately
  const persistCurrentPosition = useCallback((overrideTime = null, overrideDuration = null) => {
    if (!mediaId) return;
    const t = overrideTime !== null ? overrideTime : liveTimeRef.current.currentTime;
    const d = overrideDuration !== null ? overrideDuration : liveTimeRef.current.duration;
    if (!Number.isFinite(t) || t < 5) return;
    savePlaybackPosition({
      mediaId,
      type: isTv ? 'tv' : 'movie',
      season: isTv ? currentSeason : null,
      episode: isTv ? currentEpisode : null,
      currentTime: t,
      duration: d,
      providerId: provider,
    });
  }, [mediaId, isTv, currentSeason, currentEpisode, provider]);

  // Save position on unmount, tab hide, or page close so mid-playback progress is never lost
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistCurrentPosition();
      }
    };
    const handlePageHide = () => {
      persistCurrentPosition();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      persistCurrentPosition();
    };
  }, [persistCurrentPosition]);

  // Reset per-episode playback position when title or episode changes
  const prevMediaKeyRef = useRef(`${mediaId}-${isTv ? `${currentSeason}-${currentEpisode}` : 'movie'}`);
  useEffect(() => {
    const nextKey = `${mediaId}-${isTv ? `${currentSeason}-${currentEpisode}` : 'movie'}`;
    if (prevMediaKeyRef.current !== nextKey) {
      prevMediaKeyRef.current = nextKey;
      liveTimeRef.current = { currentTime: 0, duration: 0 };
      const saved = getPlaybackPosition({
        mediaId,
        type: isTv ? 'tv' : 'movie',
        season: isTv ? currentSeason : null,
        episode: isTv ? currentEpisode : null,
      });
      setResumeTime(saved?.currentTime || 0);
    }
  }, [mediaId, isTv, currentSeason, currentEpisode]);

  // ── Fetch authoritative TV details (real seasons & episode counts) ──
  useEffect(() => {
    if (!isTv || !mediaId) {
      setTvDetails(null);
      setSeasonEpisodesMap({});
      return;
    }

    let cancelled = false;
    setSeasonEpisodesMap({});
    setTvDetails(null);

    fetchTVDetails(mediaId)
      .then((details) => {
        if (!cancelled) setTvDetails(details);
      })
      .catch(() => {
        // Keep graceful fallback from item metadata
      });

    return () => {
      cancelled = true;
    };
  }, [isTv, mediaId]);

  // Real seasons list (only season_number > 0 with episode_count > 0)
  const seasonsList = useMemo(() => {
    if (!isTv) return [];
    const fromDetails = tvDetails?.seasonsData;
    if (Array.isArray(fromDetails) && fromDetails.length > 0) {
      return fromDetails;
    }
    const fromItem = Array.isArray(item?.seasonsData)
      ? item.seasonsData.filter(s => s.season_number > 0 && (s.episode_count || 0) > 0)
      : [];
    if (fromItem.length > 0) return fromItem;

    const count = Math.max(1, Number(item?.seasons) || currentSeason);
    return Array.from({ length: count }, (_, i) => ({
      season_number: i + 1,
      name: `Season ${i + 1}`,
      episode_count: 0,
    }));
  }, [isTv, tvDetails, item, currentSeason]);

  // Helper to fetch & cache a season's aired episodes
  const loadSeasonEpisodes = useCallback(async (seasonNum) => {
    if (!isTv || !mediaId || !seasonNum) return [];
    const targetMediaId = mediaId;
    setLoadingSeasonNum(seasonNum);
    try {
      const eps = await fetchTVSeasonEpisodes(targetMediaId, seasonNum, { onlyAired: true });
      if (mediaIdRef.current !== targetMediaId) return [];
      setSeasonEpisodesMap(prev => ({ ...prev, [seasonNum]: eps }));
      return eps;
    } catch {
      return [];
    } finally {
      setLoadingSeasonNum(prev => (prev === seasonNum ? null : prev));
    }
  }, [isTv, mediaId]);

  // Fetch active playing season's episodes
  useEffect(() => {
    if (!isTv || !mediaId) return;
    if (seasonEpisodesMap[currentSeason]) return;
    let cancelled = false;
    fetchTVSeasonEpisodes(mediaId, currentSeason, { onlyAired: true })
      .then((eps) => {
        if (!cancelled) {
          setSeasonEpisodesMap(prev => ({ ...prev, [currentSeason]: eps }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isTv, mediaId, currentSeason, seasonEpisodesMap]);

  // Sync drawer season when opening episode drawer or switching active season
  useEffect(() => {
    setDrawerSeason(currentSeason);
  }, [currentSeason, showEpisodes]);

  // Fetch drawer season episodes when user switches season tab inside drawer
  useEffect(() => {
    if (!isTv || !mediaId || !showEpisodes) return;
    if (seasonEpisodesMap[drawerSeason]) return;
    loadSeasonEpisodes(drawerSeason);
  }, [isTv, mediaId, showEpisodes, drawerSeason, seasonEpisodesMap, loadSeasonEpisodes]);

  // Auto-scroll active episode into view when drawer opens
  useEffect(() => {
    if (showEpisodes && drawerSeason === currentSeason) {
      const t = setTimeout(() => {
        activeEpisodeBtnRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 120);
      return () => clearTimeout(t);
    }
  }, [showEpisodes, drawerSeason, currentSeason, seasonEpisodesMap]);

  // Build episode list for any season (preferring fetched aired episodes, falling back to real season episode_count)
  const getEpisodesForSeason = useCallback((seasonNum) => {
    const cached = seasonEpisodesMap[seasonNum];
    if (Array.isArray(cached) && cached.length > 0) return cached;
    const meta = seasonsList.find(s => s.season_number === seasonNum);
    const count = meta?.episode_count || 0;
    if (count > 0) {
      return Array.from({ length: count }, (_, i) => ({
        num: i + 1,
        seasonNumber: seasonNum,
        title: `Episode ${i + 1}`,
        dur: '—',
        desc: '',
        thumb: null,
      }));
    }
    return [{
      num: seasonNum === currentSeason ? currentEpisode : 1,
      seasonNumber: seasonNum,
      title: `Episode ${seasonNum === currentSeason ? currentEpisode : 1}`,
      dur: '—',
      desc: '',
      thumb: null,
    }];
  }, [seasonEpisodesMap, seasonsList, currentSeason, currentEpisode]);

  const activeEpisodes = useMemo(
    () => (isTv ? getEpisodesForSeason(currentSeason) : []),
    [isTv, getEpisodesForSeason, currentSeason]
  );

  const drawerEpisodes = useMemo(
    () => (isTv ? getEpisodesForSeason(drawerSeason) : []),
    [isTv, getEpisodesForSeason, drawerSeason]
  );

  // Clamp out-of-range episode once real episodes for currentSeason are known
  useEffect(() => {
    if (!isTv) return;
    const loaded = seasonEpisodesMap[currentSeason];
    if (!Array.isArray(loaded) || loaded.length === 0) return;
    const exists = loaded.some(ep => ep.num === currentEpisode);
    if (!exists) {
      const lastEp = loaded[loaded.length - 1];
      const clamped = currentEpisode > lastEp.num ? lastEp.num : loaded[0].num;
      setPlayerEpisode(clamped);
    }
  }, [isTv, seasonEpisodesMap, currentSeason, currentEpisode, setPlayerEpisode]);

  const currentSeasonIdx = useMemo(
    () => seasonsList.findIndex(s => s.season_number === currentSeason),
    [seasonsList, currentSeason]
  );

  const currentEpisodeMeta = useMemo(
    () => activeEpisodes.find(ep => ep.num === currentEpisode) || null,
    [activeEpisodes, currentEpisode]
  );

  const nextEpisodeTarget = useMemo(() => {
    if (!isTv) return null;
    const nextInSeason = activeEpisodes.find(ep => ep.num > currentEpisode);
    if (nextInSeason) {
      return { season: currentSeason, episode: nextInSeason.num };
    }
    if (currentSeasonIdx >= 0 && currentSeasonIdx < seasonsList.length - 1) {
      const nextSeasonNum = seasonsList[currentSeasonIdx + 1].season_number;
      const nextSeasonEps = seasonEpisodesMap[nextSeasonNum];
      const firstEp = nextSeasonEps && nextSeasonEps.length > 0 ? nextSeasonEps[0].num : 1;
      return { season: nextSeasonNum, episode: firstEp };
    }
    return null;
  }, [isTv, activeEpisodes, currentEpisode, currentSeason, currentSeasonIdx, seasonsList, seasonEpisodesMap]);

  const hasPrevEpisode = useMemo(() => {
    if (!isTv) return false;
    if (activeEpisodes.some(ep => ep.num < currentEpisode)) return true;
    return currentSeasonIdx > 0;
  }, [isTv, activeEpisodes, currentEpisode, currentSeasonIdx]);

  // Per-episode and whole-series progress (positions + completed episode markers)
  const seriesProgress = useMemo(() => {
    const empty = { perEpisode: {}, watchedCount: 0, totalCount: 0, percent: 0 };
    if (!isTv || !mediaId) return empty;
    const prefix = `tv:${mediaId}:`;
    const perEpisode = {};
    for (const [key, entry] of Object.entries(progressSnapshot.positions)) {
      if (!key.startsWith(prefix)) continue;
      const parsed = /^tv:[^:]+:s(\d+):e(\d+)$/.exec(key);
      if (!parsed) continue;
      perEpisode[`${Number(parsed[1])}:${Number(parsed[2])}`] = {
        progress: Number(entry.progress) || 0,
        currentTime: Number(entry.currentTime) || 0,
        duration: Number(entry.duration) || 0,
        watched: false,
      };
    }
    let watchedCount = 0;
    for (const key of Object.keys(progressSnapshot.watched)) {
      if (!key.startsWith(prefix)) continue;
      const parsed = /^tv:[^:]+:s(\d+):e(\d+)$/.exec(key);
      if (!parsed) continue;
      const id = `${Number(parsed[1])}:${Number(parsed[2])}`;
      perEpisode[id] = { ...(perEpisode[id] || {}), watched: true };
      watchedCount += 1;
    }
    const totalCount = seasonsList.reduce((sum, s) => sum + Math.max(0, Number(s.episode_count) || 0), 0);
    let weighted = watchedCount;
    for (const item of Object.values(perEpisode)) {
      if (!item.watched && item.progress > 0 && item.progress < 95) {
        weighted += item.progress / 100;
      }
    }
    const percent = totalCount > 0 ? Math.max(0, Math.min(100, Math.round((weighted / totalCount) * 100))) : 0;
    return { perEpisode, watchedCount, totalCount, percent };
  }, [isTv, mediaId, progressSnapshot, seasonsList]);

  const goToEpisode = useCallback((season, episode) => {
    if (!isTv) return;
    const sNum = Number(season);
    const eNum = Number(episode);
    if (!Number.isFinite(sNum) || sNum < 1 || !Number.isFinite(eNum) || eNum < 1) return;
    persistCurrentPosition();
    setPlayerSeason(sNum);
    setPlayerEpisode(eNum);
    setShowEpisodes(false);
  }, [isTv, persistCurrentPosition, setPlayerSeason, setPlayerEpisode]);

  const goNext = useCallback(() => {
    if (!nextEpisodeTarget) return;
    goToEpisode(nextEpisodeTarget.season, nextEpisodeTarget.episode);
  }, [nextEpisodeTarget, goToEpisode]);

  const goPrev = useCallback(async () => {
    if (!isTv) return;
    const prevInSeason = [...activeEpisodes].reverse().find(ep => ep.num < currentEpisode);
    if (prevInSeason) {
      goToEpisode(currentSeason, prevInSeason.num);
      return;
    }
    if (currentSeasonIdx > 0) {
      const targetMediaId = mediaId;
      const prevSeason = seasonsList[currentSeasonIdx - 1];
      const prevSeasonNum = prevSeason.season_number;
      const cached = seasonEpisodesMap[prevSeasonNum];
      if (Array.isArray(cached) && cached.length > 0) {
        goToEpisode(prevSeasonNum, cached[cached.length - 1].num);
      } else {
        const fetched = await loadSeasonEpisodes(prevSeasonNum);
        if (mediaIdRef.current !== targetMediaId) return;
        const lastNum = fetched.length > 0
          ? fetched[fetched.length - 1].num
          : Math.max(1, prevSeason.episode_count || 1);
        goToEpisode(prevSeasonNum, lastNum);
      }
    }
  }, [isTv, mediaId, activeEpisodes, currentEpisode, currentSeason, currentSeasonIdx, seasonsList, seasonEpisodesMap, goToEpisode, loadSeasonEpisodes]);

  // ── Record Watch History on episode/provider changes ──
  useEffect(() => {
    if (!item || !mediaId || !addToHistory) return;
    const key = `${mediaId}-${isTv ? `${currentSeason}-${currentEpisode}` : 'movie'}-${provider}`;
    if (lastHistoryKeyRef.current === key) return;
    lastHistoryKeyRef.current = key;
    addToHistory(item, isTv ? currentSeason : undefined, isTv ? currentEpisode : undefined, provider);
  }, [item, mediaId, isTv, currentSeason, currentEpisode, provider, addToHistory]);

  // ── Auto-hide top bar logic ──
  const topBarPinned = showEpisodes || showSources || allFailed || embedStalled || (loadingSource && isDirectStream);

  const scheduleTopBarHide = useCallback(() => {
    clearTimeout(topBarTimer.current);
    if (topBarPinned || topBarHoverRef.current || topBarFocusRef.current || useNovaPlayer) return;
    topBarTimer.current = setTimeout(() => {
      if (!topBarHoverRef.current && !topBarFocusRef.current) {
        setShowTopBar(false);
      }
    }, 3200);
  }, [topBarPinned, useNovaPlayer]);

  const revealTopBar = useCallback(() => {
    setShowTopBar(true);
    scheduleTopBarHide();
  }, [scheduleTopBarHide]);

  useEffect(() => {
    if (topBarPinned) {
      clearTimeout(topBarTimer.current);
      setShowTopBar(true);
    } else if (!useNovaPlayer) {
      scheduleTopBarHide();
    }
    return () => clearTimeout(topBarTimer.current);
  }, [topBarPinned, useNovaPlayer, scheduleTopBarHide]);

  // Reveal top bar briefly when switching episode or provider
  useEffect(() => {
    revealTopBar();
  }, [currentSeason, currentEpisode, provider, revealTopBar]);

  const isTopBarVisible = useNovaPlayer
    ? (novaControlsVisible || topBarPinned || topBarHoverRef.current || topBarFocusRef.current)
    : (showTopBar || topBarPinned);

  const [switchNotice, setSwitchNotice] = useState(null);
  const noticeTimerRef = useRef(null);

  const showSwitchNotice = useCallback((msg) => {
    setSwitchNotice(msg);
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setSwitchNotice(null), 3200);
  }, []);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  // Preserve current playback time when switching sources on the same title/episode
  const snapshotTimeForSourceSwitch = useCallback(() => {
    const live = liveTimeRef.current.currentTime;
    if (Number.isFinite(live) && live >= 5) {
      setResumeTime(Math.floor(live));
      persistCurrentPosition(live, liveTimeRef.current.duration);
    }
  }, [persistCurrentPosition]);

  const fallbackToNext = useCallback((failedProviderId, errorObj = null) => {
    snapshotTimeForSourceSwitch();
    if (errorObj) {
      sourceMonitor.recordFailure(failedProviderId, errorObj);
    }
    triedRef.current = new Set([...triedRef.current, failedProviderId]);

    const nextProvider = getNextFailoverProvider({
      providers: PROVIDERS,
      triedIds: triedRef.current,
      failedProviderId,
      monitor: sourceMonitor,
      media: item,
    });

    if (nextProvider) {
      setProvider(nextProvider.id);
      const failedName = getProviderById(failedProviderId)?.shortName || failedProviderId;
      showSwitchNotice(`${failedName} failed — switched to ${nextProvider.shortName}`);
    } else {
      setSourceError(
        errorObj || createStreamError(StreamErrorCode.ALL_FAILED, 'All streaming sources are unavailable.')
      );
      setAllFailed(true);
    }
  }, [item, snapshotTimeForSourceSwitch, showSwitchNotice]);

  const cycleToNextSource = useCallback(() => {
    snapshotTimeForSourceSwitch();
    const idx = PROVIDERS.findIndex(p => p.id === provider);
    const nextProvider = PROVIDERS[(idx + 1) % PROVIDERS.length];
    if (!nextProvider) return;
    triedRef.current = new Set();
    setAllFailed(false);
    setSourceError(null);
    setEmbedStalled(false);
    setProvider(nextProvider.id);
    savePlayerPreferences({ preferredProvider: nextProvider.id });
    setShowSources(false);
    showSwitchNotice(`Switched to ${nextProvider.shortName}`);
  }, [provider, snapshotTimeForSourceSwitch, showSwitchNotice]);

  const handleManualProviderChange = useCallback((nextProviderId) => {
    snapshotTimeForSourceSwitch();
    triedRef.current = new Set();
    setAllFailed(false);
    setSourceError(null);
    setEmbedStalled(false);
    savePlayerPreferences({ preferredProvider: nextProviderId });
    if (nextProviderId === provider) {
      setRetryNonce(n => n + 1);
    } else {
      setProvider(nextProviderId);
    }
    setShowSources(false);
  }, [provider, snapshotTimeForSourceSwitch]);

  const handleRetryAllSources = useCallback(() => {
    sourceMonitor.reset();
    triedRef.current = new Set();
    setAllFailed(false);
    setSourceError(null);
    setEmbedStalled(false);
    const initial = selectInitialProvider({
      providers: PROVIDERS,
      preferredProviderId: getPlayerPreferences().preferredProvider,
      monitor: sourceMonitor,
      media: item,
    });
    if (initial === provider) {
      setRetryNonce(n => n + 1);
    } else {
      setProvider(initial);
    }
  }, [item, provider]);

  // Reset tried providers when media/episode changes
  useEffect(() => {
    triedRef.current = new Set();
    setAllFailed(false);
    setSourceError(null);
    setEmbedStalled(false);
  }, [mediaId, currentSeason, currentEpisode]);

  // ── Unified Source Loader (Direct & Embed via sourceController) ──
  useEffect(() => {
    if (!item || !mediaId || allFailed) return;

    const controller = new AbortController();
    let cancelled = false;

    clearTimeout(loaderTimer.current);
    clearTimeout(embedTimeoutRef.current);

    setResolvedSource(null);
    setSourceError(null);
    setEmbedLoaded(false);
    setEmbedStalled(false);
    setLoadingSource(true);
    setShowLoader(true);

    const mediaPayload = {
      id: mediaId,
      tmdbId: item.tmdbId || item.id,
      imdbId: item.imdbId || null,
      type: isTv ? 'tv' : 'movie',
      season: isTv ? currentSeason : undefined,
      episode: isTv ? currentEpisode : undefined,
      title: item.title || '',
      streamUrl: item.streamUrl || null,
      sources: item.sources || null,
    };

    const run = async () => {
      const result = await loadSourceForProvider({
        providerId: provider,
        media: mediaPayload,
        options: {
          autoPlay: autoPlayEnabled,
          autoNext: autoNextEnabled,
          startTime: resumeTime,
        },
        monitor: sourceMonitor,
        signal: controller.signal,
      });

      if (cancelled) return;

      if (result.ok && result.source) {
        setResolvedSource(result.source);
        setLoadingSource(false);

        if (result.source.mode === 'embed') {
          embedStartTimeRef.current = Date.now();
          const timeoutMs = result.source.provider?.timeoutMs || 12000;
          embedTimeoutRef.current = setTimeout(() => {
            if (!cancelled) {
              setEmbedStalled(true);
              setShowLoader(false);
              sourceMonitor.recordFailure(
                provider,
                createStreamError(StreamErrorCode.EMBED_TIMEOUT, 'Embed took too long to respond.')
              );
            }
          }, timeoutMs);
        } else {
          setShowLoader(false);
        }
      } else if (result.error?.code !== StreamErrorCode.ABORTED) {
        setLoadingSource(false);
        setShowLoader(false);
        setSourceError(result.error);
        fallbackToNext(provider, result.error);
      }
    };

    run();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(loaderTimer.current);
      clearTimeout(embedTimeoutRef.current);
    };
  }, [
    provider,
    mediaId,
    item,
    isTv,
    currentSeason,
    currentEpisode,
    autoPlayEnabled,
    autoNextEnabled,
    retryNonce,
    allFailed,
    fallbackToNext,
  ]);

  // ── External Subtitles (with AbortController) ──
  useEffect(() => {
    if (!mediaId) return;
    const controller = new AbortController();
    let cancelled = false;

    const fetchSubtitles = async () => {
      try {
        const params = new URLSearchParams({ id: String(mediaId) });
        if (isTv) {
          params.set('season', String(currentSeason));
          params.set('episode', String(currentEpisode));
        }
        const response = await fetch(`/api/subtitles?${params}`, { signal: controller.signal });
        if (!response.ok) {
          if (!cancelled) setSubtitles([]);
          return;
        }
        const data = await response.json();
        if (cancelled) return;

        if (Array.isArray(data)) {
          setSubtitles(data.map(s => ({
            label: s.display,
            lang: s.language || '',
            url: s.url,
          })));
        } else {
          setSubtitles([]);
        }
      } catch {
        if (!cancelled) setSubtitles([]);
      }
    };

    fetchSubtitles();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mediaId, isTv, currentSeason, currentEpisode]);

  // ── Skip segments fallback: TheIntroDB blocks datacenter IPs, so when the
  // server returned none, fetch directly from the browser (same API Cinesrc uses) ──
  useEffect(() => {
    if (!mediaId || !resolvedSource?.url || resolvedSource.skipSegments?.length) {
      setClientSkipSegments([]);
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    const params = new URLSearchParams({ tmdb_id: String(mediaId) });
    if (isTv) {
      params.set('season', String(currentSeason));
      params.set('episode', String(currentEpisode));
    }
    fetch(`https://api.theintrodb.org/v4/media?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const labels = { recap: 'Skip Recap', intro: 'Skip Intro', credits: 'Skip Credits' };
        const segments = [];
        for (const type of ['recap', 'intro', 'credits']) {
          for (const entry of Array.isArray(data[type]) ? data[type] : []) {
            const startSec = entry?.start_ms == null ? 0 : Number(entry.start_ms) / 1000;
            const endSec = entry?.end_ms == null ? null : Number(entry.end_ms) / 1000;
            if (!Number.isFinite(startSec) || startSec < 0) continue;
            if (endSec != null && (!Number.isFinite(endSec) || endSec <= startSec)) continue;
            segments.push({ type, label: labels[type], startSec, endSec });
          }
        }
        if (!cancelled) setClientSkipSegments(segments.sort((a, b) => a.startSec - b.startSec));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mediaId, isTv, currentSeason, currentEpisode, resolvedSource?.url, resolvedSource?.skipSegments]);

  // ── Keyboard & TV Remote shortcuts ──
  useEffect(() => {
    const handleKey = (e) => {
      revealTopBar();
      const tag = e.target?.tagName;
      const inField = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';

      if (e.key === 'Escape') {
        if (showSources) {
          e.preventDefault();
          setShowSources(false);
          return;
        }
        if (showEpisodes) {
          e.preventDefault();
          setShowEpisodes(false);
          return;
        }
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          e.preventDefault();
          setPlayerTitle(null);
        }
        return;
      }

      if (inField || e.metaKey || e.ctrlKey || e.altKey) return;

      if (isTv && e.code === 'KeyE') {
        e.preventDefault();
        setShowSources(false);
        setShowEpisodes(s => !s);
      } else if (isTv && e.code === 'KeyN' && nextEpisodeTarget) {
        e.preventDefault();
        goNext();
      } else if (isTv && e.code === 'KeyP' && hasPrevEpisode) {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [setPlayerTitle, showEpisodes, showSources, isTv, nextEpisodeTarget, hasPrevEpisode, goNext, goPrev, revealTopBar]);

  // ── Handle playback progress updates & episode completion (both NovaPlayer & Embed postMessages) ──
  const handleTimeUpdate = useCallback((time, dur) => {
    liveTimeRef.current = { currentTime: time, duration: dur || 0 };
    const now = Date.now();
    if (now - lastSavedAtRef.current >= 5000) {
      lastSavedAtRef.current = now;
      persistCurrentPosition(time, dur || 0);
    }
  }, [persistCurrentPosition]);

  const handlePlaybackEnded = useCallback(() => {
    if (mediaId) {
      clearPlaybackPosition({
        mediaId,
        type: isTv ? 'tv' : 'movie',
        season: isTv ? currentSeason : null,
        episode: isTv ? currentEpisode : null,
      });
      if (isTv) {
        markEpisodeWatched({ mediaId, season: currentSeason, episode: currentEpisode });
      }
    }
    liveTimeRef.current = { currentTime: 0, duration: 0 };
    refreshProgressSnapshot();
    if (isTv && autoNextEnabled && nextEpisodeTarget) {
      showSwitchNotice(`Playing next: S${nextEpisodeTarget.season} – E${nextEpisodeTarget.episode}`);
      goNext();
    }
  }, [mediaId, isTv, currentSeason, currentEpisode, autoNextEnabled, nextEpisodeTarget, goNext, showSwitchNotice, refreshProgressSnapshot]);

  const handlePlaybackStateChange = useCallback((partial) => {
    const next = savePlayerPreferences(partial);
    setPlayerPrefs(next);
  }, []);

  const togglePopupBlockerForCurrentSource = useCallback(() => {
    if (!currentProvider || currentProvider.mode !== 'embed') return;
    const disabledList = Array.isArray(playerPrefs.sandboxDisabledProviders)
      ? playerPrefs.sandboxDisabledProviders
      : [];
    const enabledList = Array.isArray(playerPrefs.sandboxEnabledProviders)
      ? playerPrefs.sandboxEnabledProviders
      : [];

    if (isPopupBlockerActive) {
      const nextDisabled = currentProvider.capabilities?.supportsSandbox
        ? Array.from(new Set([...disabledList, currentProvider.id]))
        : disabledList;
      const nextEnabled = enabledList.filter((id) => id !== currentProvider.id);
      const next = savePlayerPreferences({
        sandboxDisabledProviders: nextDisabled,
        sandboxEnabledProviders: nextEnabled,
      });
      setPlayerPrefs(next);
      setEmbedLoaded(false);
      setEmbedStalled(false);
      setRetryNonce(n => n + 1);
      showSwitchNotice(`Popup Blocker OFF for ${currentProvider.shortName}`);
    } else {
      const nextDisabled = disabledList.filter((id) => id !== currentProvider.id);
      const nextEnabled = currentProvider.capabilities?.supportsSandbox
        ? enabledList
        : Array.from(new Set([...enabledList, currentProvider.id]));
      const next = savePlayerPreferences({
        blockPopups: true,
        sandboxDisabledProviders: nextDisabled,
        sandboxEnabledProviders: nextEnabled,
      });
      setPlayerPrefs(next);
      setEmbedLoaded(false);
      setEmbedStalled(false);
      setRetryNonce(n => n + 1);
      showSwitchNotice(
        currentProvider.capabilities?.supportsSandbox
          ? 'Popup Blocker ON — new-tab ads blocked'
          : `Popup Blocker forced ON for ${currentProvider.shortName} (provider may reject sandbox)`
      );
    }
  }, [
    currentProvider,
    isPopupBlockerActive,
    playerPrefs.sandboxDisabledProviders,
    playerPrefs.sandboxEnabledProviders,
    showSwitchNotice,
  ]);

  // ── Sync progress, ended, and season/episode from embed iframe postMessages (origin-validated) ──
  useEffect(() => {
    if (!currentProvider || currentProvider.mode !== 'embed') return;

    const handleMessage = (event) => {
      const parsed = parseProviderMessage(event, currentProvider, {
        mediaId,
        type: isTv ? 'tv' : 'movie',
        season: isTv ? currentSeason : null,
        episode: isTv ? currentEpisode : null,
      });
      if (!parsed) return;

      if (parsed.event === 'media_data' && parsed.rawMediaData) {
        const storageKey =
          currentProvider.id === 'vidnest' ? 'vidNestProgress'
          : currentProvider.id === 'vidlink' ? 'vidLinkProgress'
          : null;
        if (storageKey) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(parsed.rawMediaData));
          } catch {
            // Ignore storage quota errors
          }
        }
      }

      if (parsed.currentTime !== null) {
        setEmbedTime(parsed.currentTime);
        const effDur = parsed.duration || liveTimeRef.current.duration || 0;
        if (parsed.duration) setEmbedDuration(parsed.duration);
        if (parsed.event === 'pause' || parsed.event === 'seeked') {
          liveTimeRef.current = { currentTime: parsed.currentTime, duration: effDur };
          lastSavedAtRef.current = Date.now();
          persistCurrentPosition(parsed.currentTime, effDur);
        } else {
          handleTimeUpdate(parsed.currentTime, effDur);
        }
      } else if (parsed.duration !== null) {
        setEmbedDuration(parsed.duration);
        liveTimeRef.current = { ...liveTimeRef.current, duration: parsed.duration };
      }

      if (parsed.event === 'play') {
        setEmbedPlaying(true);
      } else if (parsed.event === 'pause') {
        setEmbedPlaying(false);
      }

      if (parsed.event === 'ready') {
        clearTimeout(embedTimeoutRef.current);
        setEmbedLoaded(true);
        setEmbedStalled(false);
        setShowLoader(false);
        const latencyMs = embedStartTimeRef.current ? Date.now() - embedStartTimeRef.current : null;
        sourceMonitor.recordSuccess(currentProvider.id, latencyMs);
        if (currentProvider.capabilities?.remoteControl) {
          if (resumeTime >= 5) {
            sendProviderCommand(iframeRef.current, currentProvider, 'seek', resumeTime);
          }
          if (autoPlayEnabled) {
            sendProviderCommand(iframeRef.current, currentProvider, 'play');
          }
        }
        return;
      }

      if (parsed.event === 'error' && currentProvider.capabilities?.errorEvents) {
        if (!triedRef.current.has(currentProvider.id)) {
          fallbackToNext(
            currentProvider.id,
            createStreamError(StreamErrorCode.MEDIA_ERROR, parsed.error || `${currentProvider.shortName} reported a playback error.`)
          );
        }
        return;
      }

      if (parsed.event === 'exit' || parsed.event === 'close') {
        setPlayerTitle(null);
        return;
      }

      if (parsed.event === 'ended') {
        setEmbedPlaying(false);
        handlePlaybackEnded();
        return;
      }

      // Cinesrc docs: do not replace the iframe when internalNavigation is true
      if (parsed.internalNavigation) {
        return;
      }

      if (isTv && parsed.season !== null && parsed.episode !== null) {
        const s = parsed.season;
        const e = parsed.episode;
        if (s === currentSeason && e === currentEpisode) return;

        if (seasonsList.length > 0 && tvDetails) {
          const matchedSeason = seasonsList.find(sec => sec.season_number === s);
          if (!matchedSeason) return;
          if (matchedSeason.episode_count > 0 && e > matchedSeason.episode_count) return;
        }
        const cachedEps = seasonEpisodesMap[s];
        if (Array.isArray(cachedEps) && cachedEps.length > 0 && !cachedEps.some(ep => ep.num === e)) {
          return;
        }

        setPlayerSeason(s);
        setPlayerEpisode(e);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    currentProvider,
    mediaId,
    isTv,
    currentSeason,
    currentEpisode,
    seasonsList,
    tvDetails,
    seasonEpisodesMap,
    setPlayerSeason,
    setPlayerEpisode,
    setPlayerTitle,
    handleTimeUpdate,
    persistCurrentPosition,
    handlePlaybackEnded,
    fallbackToNext,
    autoPlayEnabled,
    resumeTime,
  ]);

  // Remote-control actions when Click Shield is active (zero clicks enter iframe -> zero popup activation)
  const handleShieldPlayPause = useCallback(() => {
    if (!supportsRemoteControl) {
      revealShieldControls();
      return;
    }
    const nextPlay = !embedPlaying;
    sendProviderCommand(iframeRef.current, currentProvider, nextPlay ? 'play' : 'pause');
    setEmbedPlaying(nextPlay);
    revealShieldControls();
  }, [supportsRemoteControl, embedPlaying, currentProvider, revealShieldControls]);

  const handleShieldSeek = useCallback((targetSec) => {
    if (!supportsRemoteControl) return;
    const clamped = Math.max(0, embedDuration > 0 ? Math.min(embedDuration, targetSec) : targetSec);
    sendProviderCommand(iframeRef.current, currentProvider, 'seek', clamped);
    setEmbedTime(clamped);
    revealShieldControls();
  }, [supportsRemoteControl, embedDuration, currentProvider, revealShieldControls]);

  const handleShieldMuteToggle = useCallback(() => {
    if (!supportsRemoteControl) return;
    const nextMuted = !embedMuted;
    setEmbedMuted(nextMuted);
    sendProviderCommand(iframeRef.current, currentProvider, 'volume', nextMuted ? 0 : (embedVolume || 1));
    revealShieldControls();
  }, [supportsRemoteControl, embedMuted, embedVolume, currentProvider, revealShieldControls]);

  // Keyboard & TV remote shortcuts while Click Shield is active
  useEffect(() => {
    if (useNovaPlayer || !clickShieldActive || showEpisodes || showSources) return;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'KeyF') {
        e.preventDefault();
        toggleContainerFullscreen();
      } else if (supportsRemoteControl && (e.code === 'Space' || e.code === 'KeyK')) {
        e.preventDefault();
        handleShieldPlayPause();
      } else if (supportsRemoteControl && e.code === 'ArrowLeft') {
        e.preventDefault();
        handleShieldSeek(embedTime - 10);
      } else if (supportsRemoteControl && e.code === 'ArrowRight') {
        e.preventDefault();
        handleShieldSeek(embedTime + 10);
      } else if (supportsRemoteControl && e.code === 'KeyM') {
        e.preventDefault();
        handleShieldMuteToggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    useNovaPlayer,
    clickShieldActive,
    showEpisodes,
    showSources,
    supportsRemoteControl,
    embedTime,
    toggleContainerFullscreen,
    handleShieldPlayPause,
    handleShieldSeek,
    handleShieldMuteToggle,
  ]);

  const handleNovaError = useCallback((err) => {
    const errorObj = typeof err === 'string'
      ? createStreamError(StreamErrorCode.MEDIA_ERROR, err)
      : (err || createStreamError(StreamErrorCode.MEDIA_ERROR, 'Playback stream failed.'));
    if (isDirectStream) {
      fallbackToNext(provider, errorObj);
    }
  }, [isDirectStream, fallbackToNext, provider]);

  const handleNovaReady = useCallback(() => {
    sourceMonitor.recordSuccess(provider);
  }, [provider]);

  const handleEmbedLoad = useCallback(() => {
    clearTimeout(embedTimeoutRef.current);
    setEmbedLoaded(true);
    setEmbedStalled(false);
    setShowLoader(false);
    const latencyMs = embedStartTimeRef.current > 0 ? Date.now() - embedStartTimeRef.current : null;
    sourceMonitor.recordSuccess(provider, latencyMs);
  }, [provider]);

  const mergedSubtitles = useMemo(() => {
    const providerSubs = Array.isArray(resolvedSource?.subtitles) ? resolvedSource.subtitles : [];
    const seen = new Set();
    return [...providerSubs, ...subtitles].filter((sub) => {
      const key = `${String(sub.lang || '').toLowerCase()}|${String(sub.label || '').toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [resolvedSource, subtitles]);

  const subtitleLine = useMemo(() => {
    if (!isTv) return item?.year || '';
    const epTitle = currentEpisodeMeta?.title && currentEpisodeMeta.title !== `Episode ${currentEpisode}`
      ? ` — ${currentEpisodeMeta.title}`
      : '';
    const seriesPct = seriesProgress.totalCount > 0 ? ` · ${seriesProgress.percent}% watched` : '';
    return `S${currentSeason} · E${currentEpisode}${epTitle}${seriesPct}`;
  }, [isTv, item?.year, currentSeason, currentEpisode, currentEpisodeMeta, seriesProgress.totalCount, seriesProgress.percent]);

  const shortProviderName = currentProvider?.shortName || (currentProvider?.name || provider).replace(/\s*\(.*?\)\s*/g, '').trim();

  const renderTopBar = () => (
    <>
      {/* Subtle top hover/tap reveal zone when bar is auto-hidden */}
      {!isTopBarVisible && (
        <div
          aria-hidden="true"
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') revealTopBar();
          }}
          onTouchStart={revealTopBar}
          onClick={revealTopBar}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 'calc(env(safe-area-inset-top, 0px) + 36px)',
            zIndex: 14,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: 'max(6px, env(safe-area-inset-top))',
            cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: 38,
              height: 3.5,
              borderRadius: 999,
              background: 'rgba(255,255,255,0.28)',
              boxShadow: '0 1px 6px rgba(0,0,0,0.6)',
            }}
          />
        </div>
      )}

      <motion.header
        initial={false}
        animate={{
          opacity: isTopBarVisible ? 1 : 0,
          y: isTopBarVisible ? 0 : -18,
        }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse') return;
          topBarHoverRef.current = true;
          clearTimeout(topBarTimer.current);
          setShowTopBar(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse') return;
          topBarHoverRef.current = false;
          scheduleTopBarHide();
        }}
        onFocusCapture={() => {
          topBarFocusRef.current = true;
          clearTimeout(topBarTimer.current);
          setShowTopBar(true);
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            topBarFocusRef.current = false;
            scheduleTopBarHide();
          }
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          paddingTop: 'max(12px, env(safe-area-inset-top))',
          paddingLeft: 'max(14px, env(safe-area-inset-left))',
          paddingRight: 'max(14px, env(safe-area-inset-right))',
          paddingBottom: 22,
          background: 'linear-gradient(180deg, rgba(8,8,16,0.88) 0%, rgba(8,8,16,0.45) 65%, transparent 100%)',
          pointerEvents: isTopBarVisible ? 'auto' : 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Back button */}
          <button
            type="button"
            aria-label="Back to browse"
            className="nova-player-btn nova-player-top-btn"
            onClick={handleClosePlayer}
            style={{ padding: 0, width: 38 }}
          >
            <ArrowLeft size={20} />
          </button>

          {/* Title & Episode */}
          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  color: '#ffffff',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.25,
                  textShadow: '0 1px 4px rgba(0,0,0,0.6)',
                }}
              >
                {item.title}
              </div>
              {isDirectStream && (
                <span className="nova-badge nova-hide-xs" title="NOVA Native — ad-free direct stream">
                  Ad-Free
                </span>
              )}
            </div>
            {subtitleLine && (
              <div
                style={{
                  fontSize: 12,
                  color: THEME.textSec,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  marginTop: 1,
                }}
              >
                {subtitleLine}
              </div>
            )}
          </div>

          {/* TV Episode Controls */}
          {isTv && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                aria-label="Previous episode"
                title="Previous episode (P)"
                className="nova-player-btn nova-player-top-btn"
                onClick={goPrev}
                disabled={!hasPrevEpisode}
                style={{ padding: 0, width: 38 }}
              >
                <ChevronLeft size={18} />
              </button>

              <button
                type="button"
                aria-label="Open episodes list"
                aria-expanded={showEpisodes}
                title="Episodes (E)"
                className="nova-player-btn nova-player-top-btn"
                onClick={() => {
                  setShowSources(false);
                  setShowEpisodes(s => !s);
                }}
                style={{
                  background: showEpisodes ? THEME.primary : 'rgba(255,255,255,0.1)',
                  borderColor: showEpisodes ? THEME.primary : 'rgba(255,255,255,0.12)',
                }}
              >
                <ListVideo size={17} />
                <span className="nova-hide-xs">Episodes</span>
              </button>

              <button
                type="button"
                aria-label="Next episode"
                title="Next episode (N)"
                className="nova-player-btn nova-player-top-btn"
                onClick={goNext}
                disabled={!nextEpisodeTarget}
                style={{
                  padding: 0,
                  width: 38,
                  background: nextEpisodeTarget ? THEME.primary : 'rgba(255,255,255,0.08)',
                  borderColor: nextEpisodeTarget ? THEME.primary : 'rgba(255,255,255,0.1)',
                }}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          )}

          {/* Source selector + Popup Protection + NOVA Fullscreen + Next Source */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }} onClick={(e) => e.stopPropagation()}>
            {!isDirectStream && (
              <button
                type="button"
                aria-label={
                  currentProvider?.capabilities?.supportsSandbox
                    ? (isPopupBlockerActive ? 'Sandbox popup blocker ON — click to disable' : 'Sandbox popup blocker OFF — click to enable')
                    : (clickShieldActive ? 'Click Shield ON (popups blocked) — click to unlock embed menu' : 'Click Shield OFF — click to lock screen against popups')
                }
                aria-pressed={isShieldProtecting}
                title={
                  currentProvider?.capabilities?.supportsSandbox
                    ? (isPopupBlockerActive ? 'Popup Blocker ON (native sandbox blocks new-tab ads)' : 'Popup Blocker OFF')
                    : (clickShieldActive ? 'Click Shield ON — blocks new-tab popups without sandbox. Click to unlock embed menu.' : 'Lock Click Shield over player to block accidental new-tab popups')
                }
                className="nova-player-btn nova-player-top-btn"
                onClick={() => {
                  if (currentProvider?.capabilities?.supportsSandbox) {
                    togglePopupBlockerForCurrentSource();
                  } else {
                    setClickShieldActive((prev) => {
                      const next = !prev;
                      setShowShieldControls(true);
                      showSwitchNotice(
                        next
                          ? (supportsRemoteControl ? 'Click Shield ON — popups blocked via NOVA remote' : 'Click Shield LOCKED — taps blocked')
                          : 'Embed unlocked — tap Shield to re-lock after play'
                      );
                      return next;
                    });
                  }
                }}
                style={{
                  background: isShieldProtecting ? 'rgba(70,211,105,0.16)' : 'rgba(255,255,255,0.08)',
                  borderColor: isShieldProtecting ? 'rgba(70,211,105,0.42)' : 'rgba(255,255,255,0.1)',
                  color: isShieldProtecting ? '#7cf09a' : 'rgba(255,255,255,0.72)',
                }}
              >
                {isShieldProtecting ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
                <span className="nova-hide-sm">
                  {currentProvider?.capabilities?.supportsSandbox
                    ? (isPopupBlockerActive ? 'No Popups' : 'Popups')
                    : (clickShieldActive ? 'Shield ON' : 'Shield')}
                </span>
              </button>
            )}

            {!isDirectStream && (
              <button
                type="button"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen (NOVA)'}
                title={isFullscreen ? 'Exit fullscreen (F)' : 'NOVA Fullscreen — avoids iframe fullscreen ad traps'}
                className="nova-player-btn nova-player-top-btn"
                onClick={toggleContainerFullscreen}
                style={{ padding: 0, width: 38 }}
              >
                {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
              </button>
            )}

            <button
              type="button"
              aria-label="Try next source"
              title="Not working? Switch to next source"
              className="nova-player-btn nova-player-top-btn"
              onClick={cycleToNextSource}
              style={{ padding: 0, width: 38 }}
            >
              <RefreshCw size={15} />
            </button>

            <button
              type="button"
              aria-label="Switch video source"
              aria-expanded={showSources}
              className="nova-player-btn nova-player-top-btn"
              onClick={() => {
                setShowEpisodes(false);
                setShowSources(s => !s);
              }}
            >
              <Server size={15} />
              <span className="nova-hide-sm">{shortProviderName}</span>
            </button>

            <AnimatePresence>
              {showSources && (
                <motion.div
                  role="menu"
                  aria-label="Video sources"
                  initial={{ opacity: 0, y: -8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  transition={{ duration: 0.14 }}
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    right: 0,
                    minWidth: 210,
                    background: 'rgba(14,14,24,0.96)',
                    backdropFilter: 'blur(18px)',
                    WebkitBackdropFilter: 'blur(18px)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: 12,
                    padding: 6,
                    boxShadow: '0 18px 48px rgba(0,0,0,0.7)',
                    zIndex: 35,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px 4px',
                      fontSize: 11,
                      color: THEME.textMuted,
                      fontWeight: 600,
                      textTransform: 'uppercase',
                      letterSpacing: 1,
                    }}
                  >
                    <span>Source</span>
                    {Object.values(healthMap).some(h => h?.status === 'unavailable' || h?.status === 'degraded') && (
                      <button
                        type="button"
                        onClick={() => sourceMonitor.reset()}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: THEME.textSec,
                          fontSize: 10,
                          cursor: 'pointer',
                          padding: 0,
                          textTransform: 'none',
                          letterSpacing: 0,
                        }}
                      >
                        Reset status
                      </button>
                    )}
                  </div>
                  {PROVIDERS.map(p => {
                    const health = healthMap[p.id] || sourceMonitor.getHealth(p.id);
                    const dotColor =
                      health.status === 'healthy' ? '#46d369'
                      : health.status === 'degraded' ? '#f5c518'
                      : health.status === 'unavailable' ? '#e50914'
                      : 'rgba(255,255,255,0.28)';
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={provider === p.id}
                        title={health.lastError ? `${p.name} — ${health.lastError}` : p.name}
                        className="nova-player-menu-item"
                        data-active={provider === p.id}
                        onClick={() => handleManualProviderChange(p.id)}
                      >
                        <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center', color: THEME.primary }}>
                          {provider === p.id && <Check size={14} />}
                        </span>
                        <span
                          aria-label={`Status: ${health.status}`}
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: dotColor,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {p.name}
                        </span>
                        {(p.capabilities?.supportsSandbox || p.capabilities?.remoteControl) && (
                          <span
                            title={
                              p.capabilities?.supportsSandbox
                                ? 'Blocks new-tab popups natively via sandbox'
                                : 'Blocks click popups via NOVA Click Shield remote'
                            }
                            style={{
                              fontSize: 9.5,
                              fontWeight: 700,
                              color: '#46d369',
                              background: 'rgba(70,211,105,0.14)',
                              padding: '2px 5px',
                              borderRadius: 4,
                              flexShrink: 0,
                            }}
                          >
                            {p.capabilities?.supportsSandbox ? 'No Popups' : 'Shield'}
                          </span>
                        )}
                        <span style={{ fontSize: 10, color: THEME.textMuted, flexShrink: 0 }}>
                          {p.mode === 'direct' ? 'HLS' : 'Embed'}
                        </span>
                      </button>
                    );
                  })}
                  {!isDirectStream && (
                    <div
                      style={{
                        marginTop: 6,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={isPopupBlockerActive}
                        className="nova-player-menu-item"
                        onClick={togglePopupBlockerForCurrentSource}
                      >
                        <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center', color: isPopupBlockerActive ? '#46d369' : THEME.textMuted }}>
                          {isPopupBlockerActive ? <ShieldCheck size={14} /> : <ShieldOff size={14} />}
                        </span>
                        <span style={{ flex: 1 }}>Block New-Tab Ads</span>
                        <span style={{ fontSize: 10, fontWeight: 600, color: isPopupBlockerActive ? '#46d369' : THEME.textMuted }}>
                          {isPopupBlockerActive ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.header>
    </>
  );

  const renderEpisodeDrawer = () => (
    <AnimatePresence>
      {isTv && showEpisodes && (
        <>
          {/* Backdrop */}
          <motion.div
            key="ep-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setShowEpisodes(false)}
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 30,
              background: 'rgba(0,0,0,0.58)',
              backdropFilter: 'blur(4px)',
            }}
          />

          {/* Slide-over drawer */}
          <motion.aside
            key="ep-drawer"
            role="dialog"
            aria-label="Episodes"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 320 }}
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              width: 'min(420px, 100vw)',
              zIndex: 35,
              background: 'rgba(13,13,22,0.97)',
              backdropFilter: 'blur(22px)',
              WebkitBackdropFilter: 'blur(22px)',
              borderLeft: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'env(safe-area-inset-bottom)',
              paddingRight: 'env(safe-area-inset-right)',
              boxShadow: '-16px 0 48px rgba(0,0,0,0.65)',
            }}
          >
            {/* Drawer Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '16px 18px 12px',
                borderBottom: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Episodes</div>
                <div
                  style={{
                    fontSize: 12,
                    color: THEME.textSec,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    marginTop: 2,
                  }}
                >
                  {item.title}
                </div>
                {seriesProgress.totalCount > 0 && (
                  <div style={{ marginTop: 9 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: 11.5,
                        color: THEME.textSec,
                        marginBottom: 5,
                      }}
                    >
                      <span>
                        {seriesProgress.watchedCount} of {seriesProgress.totalCount} episodes watched
                      </span>
                      <span style={{ fontWeight: 700, color: '#fff', fontVariantNumeric: 'tabular-nums' }}>
                        {seriesProgress.percent}%
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Series progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={seriesProgress.percent}
                      style={{
                        height: 4,
                        borderRadius: 999,
                        background: 'rgba(255,255,255,0.12)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${seriesProgress.percent}%`,
                          height: '100%',
                          borderRadius: 999,
                          background: THEME.primary,
                          transition: 'width 0.3s ease',
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label="Close episodes"
                className="nova-player-btn nova-player-icon-btn"
                onClick={() => setShowEpisodes(false)}
                style={{ background: 'rgba(255,255,255,0.07)' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Season pills */}
            <div
              className="nova-drawer-scroll"
              style={{
                display: 'flex',
                gap: 8,
                padding: '12px 18px',
                overflowX: 'auto',
                borderBottom: '1px solid rgba(255,255,255,0.06)',
                flexShrink: 0,
              }}
            >
              {seasonsList.map((s) => {
                const isSelected = s.season_number === drawerSeason;
                const cachedCount = seasonEpisodesMap[s.season_number]?.length;
                const epCount = cachedCount || s.episode_count;
                return (
                  <button
                    key={s.season_number}
                    type="button"
                    className="nova-season-pill"
                    data-active={isSelected}
                    onClick={() => setDrawerSeason(s.season_number)}
                  >
                    S{s.season_number}
                    {epCount > 0 && (
                      <span style={{ opacity: 0.72, marginLeft: 5, fontSize: 11.5 }}>
                        ({epCount})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Episode list */}
            <div
              className="nova-drawer-scroll"
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '12px 14px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {loadingSeasonNum === drawerSeason && !seasonEpisodesMap[drawerSeason] ? (
                Array.from({ length: 6 }, (_, idx) => (
                  <div
                    key={idx}
                    style={{
                      height: 76,
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.05)',
                    }}
                  />
                ))
              ) : (
                drawerEpisodes.map((ep) => {
                  const isCurrent = drawerSeason === currentSeason && ep.num === currentEpisode;
                  const epState = seriesProgress.perEpisode[`${drawerSeason}:${ep.num}`];
                  const partial = epState && epState.progress > 0 && epState.progress < 95 ? epState : null;
                  const isWatched = Boolean(epState?.watched) && !partial;
                  const partialPct = partial ? Math.max(0, Math.min(100, partial.progress)) : 0;
                  return (
                    <button
                      key={`${drawerSeason}-${ep.num}`}
                      ref={isCurrent ? activeEpisodeBtnRef : null}
                      type="button"
                      className="nova-ep-card"
                      data-active={isCurrent}
                      onClick={() => goToEpisode(drawerSeason, ep.num)}
                    >
                      {/* Thumbnail */}
                      <div
                        style={{
                          position: 'relative',
                          width: 112,
                          height: 64,
                          borderRadius: 8,
                          overflow: 'hidden',
                          background: 'rgba(255,255,255,0.06)',
                          flexShrink: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {ep.thumb ? (
                          <img
                            src={ep.thumb}
                            alt={ep.title}
                            loading="lazy"
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: isWatched ? 0.55 : 1 }}
                          />
                        ) : (
                          <Film size={20} color="rgba(255,255,255,0.28)" />
                        )}
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            background: isCurrent ? 'rgba(0,0,0,0.45)' : 'linear-gradient(180deg, transparent 40%, rgba(0,0,0,0.55) 100%)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {isCurrent && (
                            <div
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: '50%',
                                background: THEME.primary,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Play size={13} fill="#fff" color="#fff" style={{ marginLeft: 1 }} />
                            </div>
                          )}
                          {!isCurrent && isWatched && (
                            <div
                              aria-label="Watched"
                              style={{
                                width: 24,
                                height: 24,
                                borderRadius: '50%',
                                background: 'rgba(70,211,105,0.92)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
                              }}
                            >
                              <Check size={13} color="#fff" strokeWidth={3} />
                            </div>
                          )}
                        </div>
                        <span
                          style={{
                            position: 'absolute',
                            bottom: partial ? 7 : 4,
                            left: 5,
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: '#fff',
                            background: 'rgba(8,8,16,0.78)',
                            padding: '1px 5px',
                            borderRadius: 4,
                          }}
                        >
                          E{ep.num}
                        </span>
                        {partial && (
                          <div className="nova-ep-progress-track" aria-hidden="true">
                            <div className="nova-ep-progress-fill" style={{ width: `${partialPct}%` }} />
                          </div>
                        )}
                      </div>

                      {/* Episode Info */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: isCurrent ? 700 : 600,
                              color: isCurrent ? '#fff' : 'rgba(255,255,255,0.92)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {ep.title}
                          </div>
                          {partial ? (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: '#fff',
                                background: 'rgba(229,9,20,0.22)',
                                border: '1px solid rgba(229,9,20,0.45)',
                                padding: '1px 6px',
                                borderRadius: 999,
                                flexShrink: 0,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {Math.round(partialPct)}%
                            </span>
                          ) : isWatched ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: 10.5,
                                fontWeight: 700,
                                color: '#7cf09a',
                                background: 'rgba(70,211,105,0.14)',
                                border: '1px solid rgba(70,211,105,0.3)',
                                padding: '1px 6px',
                                borderRadius: 999,
                                flexShrink: 0,
                              }}
                            >
                              Watched
                            </span>
                          ) : ep.dur && ep.dur !== '—' ? (
                            <span style={{ fontSize: 11.5, color: THEME.textMuted, flexShrink: 0 }}>
                              {ep.dur}
                            </span>
                          ) : null}
                        </div>

                        {partial && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
                            <span style={{ fontSize: 11.5, color: THEME.textSec, fontWeight: 600 }}>
                              Resume from {formatClock(partial.currentTime)}
                            </span>
                            {ep.dur && ep.dur !== '—' && (
                              <span style={{ fontSize: 11, color: THEME.textMuted }}>
                                · {ep.dur}
                              </span>
                            )}
                          </div>
                        )}

                        {ep.desc && (
                          <div
                            style={{
                              fontSize: 12,
                              color: THEME.textSec,
                              marginTop: partial ? 3 : 4,
                              lineHeight: 1.38,
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                          >
                            {ep.desc}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );

  const renderContent = () => {
    if (allFailed) {
      return (
        <motion.div
          key="all-failed"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.3 }}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: 14,
            padding: 24,
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'rgba(229,9,20,0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={28} color={THEME.primary} />
          </div>
          <div style={{ color: '#fff', fontSize: 17, fontWeight: 600 }}>All sources unavailable</div>
          <div style={{ color: THEME.textSec, fontSize: 13.5, textAlign: 'center', maxWidth: 360, lineHeight: 1.45 }}>
            {sourceError?.message || 'No provider could play this title right now. Try retrying or selecting another source.'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="nova-player-btn nova-player-top-btn"
              onClick={(e) => { e.stopPropagation(); handleRetryAllSources(); }}
              style={{ background: THEME.primary, borderColor: THEME.primary }}
            >
              <RotateCcw size={15} />
              Retry All Sources
            </button>
            <button
              type="button"
              className="nova-player-btn nova-player-top-btn"
              onClick={(e) => { e.stopPropagation(); setShowSources(true); }}
            >
              <Server size={15} />
              Choose Source
            </button>
          </div>
        </motion.div>
      );
    }

    if (loadingSource || (isDirectStream && !useNovaPlayer)) {
      return (
        <motion.div
          key="stream-loading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: isDirectStream ? 12 : 14,
            padding: 24,
          }}
        >
          {isDirectStream && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 14px',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: 1.4,
                textTransform: 'uppercase',
                color: THEME.textSec,
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: THEME.primary,
                  boxShadow: `0 0 10px ${THEME.primary}`,
                  animation: 'nova-pulse 1.4s ease-in-out infinite',
                }}
              />
              NOVA Native
            </div>
          )}
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
            style={{
              width: 42,
              height: 42,
              border: '3px solid rgba(255,255,255,0.08)',
              borderTopColor: THEME.primary,
              borderRadius: '50%',
            }}
          />
          {isDirectStream ? (
            <>
              <div className="nova-resolver-text" style={{ fontSize: 14, fontWeight: 600 }}>
                Resolving clean stream
              </div>
              <div style={{ color: THEME.textMuted, fontSize: 12, textAlign: 'center', maxWidth: 320, lineHeight: 1.45 }}>
                {item?.title}
                {isTv ? ` · S${currentSeason} E${currentEpisode}` : ''} — extracting the ad-free source, this can take a few seconds.
              </div>
            </>
          ) : (
            <div style={{ color: THEME.textSec, fontSize: 13 }}>
              Connecting to {shortProviderName}...
            </div>
          )}
        </motion.div>
      );
    }

    if (useNovaPlayer && resolvedSource?.url) {
      return (
        <motion.div
          key={`nova-player-${resolvedSource.providerId}-${resolvedSource.url}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={{ flex: 1, width: '100%', height: '100%' }}
        >
          <NovaPlayer
            src={resolvedSource.url}
            mimeType={resolvedSource.mimeType || ''}
            format={resolvedSource.format || ''}
            autoPlay={autoPlayEnabled}
            title={item?.title || ''}
            subtitle={subtitleLine}
            initialTime={resumeTime}
            initialVolume={playerPrefs.volume}
            initialMuted={playerPrefs.muted}
            initialPlaybackRate={playerPrefs.playbackRate}
            initialSubtitleSize={playerPrefs.subtitleSize || 'medium'}
            initialSubtitlesEnabled={Boolean(playerPrefs.subtitleEnabled) || resolvedSource.providerId === 'nova_native'}
            preferredSubtitleLang={playerPrefs.subtitleLang || 'en'}
            isTv={isTv}
            subtitles={mergedSubtitles}
            skipSegments={resolvedSource.skipSegments?.length ? resolvedSource.skipSegments : clientSkipSegments}
            hasNextEpisode={Boolean(nextEpisodeTarget)}
            onNextEpisode={goNext}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handlePlaybackEnded}
            onReady={handleNovaReady}
            onPlaybackStateChange={handlePlaybackStateChange}
            onError={handleNovaError}
            onControlsVisibilityChange={setNovaControlsVisible}
          />
        </motion.div>
      );
    }

    if (!embedUrl) {
      return null;
    }

    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={`${embedUrl}-${embedSandboxAttr ? 'sb1' : 'sb0'}-${retryNonce}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: 'easeInOut' }}
          style={{ flex: 1, width: '100%', height: '100%', position: 'relative' }}
        >
          {showLoader && !embedLoaded && (
            <motion.div
              key="loader"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: THEME.bg,
                pointerEvents: 'none',
              }}
            >
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }}
                style={{
                  width: 36,
                  height: 36,
                  border: '2.5px solid rgba(255,255,255,0.08)',
                  borderTopColor: THEME.primary,
                  borderRadius: '50%',
                }}
              />
            </motion.div>
          )}
          {embedStalled && !embedLoaded && (
            <div
              role="status"
              style={{
                position: 'absolute',
                top: 'max(72px, calc(env(safe-area-inset-top) + 64px))',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexWrap: 'wrap',
                gap: 10,
                background: 'rgba(14,14,24,0.94)',
                border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: 12,
                padding: '10px 14px',
                boxShadow: '0 12px 36px rgba(0,0,0,0.6)',
                maxWidth: 'calc(100vw - 32px)',
              }}
            >
              <span style={{ fontSize: 13, color: THEME.textSec }}>
                {shortProviderName} is taking longer than usual.
              </span>
              <button
                type="button"
                className="nova-player-btn nova-player-top-btn"
                onClick={() => fallbackToNext(provider, createStreamError(StreamErrorCode.EMBED_TIMEOUT, 'Embed stalled.'))}
                style={{ height: 32, padding: '0 10px', fontSize: 12, background: THEME.primary, borderColor: THEME.primary }}
              >
                Switch Source
              </button>
              <button
                type="button"
                className="nova-player-btn nova-player-top-btn"
                onClick={() => handleManualProviderChange(provider)}
                style={{ height: 32, padding: '0 10px', fontSize: 12 }}
              >
                Retry
              </button>
              {isPopupBlockerActive && (
                <button
                  type="button"
                  className="nova-player-btn nova-player-top-btn"
                  onClick={togglePopupBlockerForCurrentSource}
                  style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                >
                  Allow Popups (This Source)
                </button>
              )}
            </div>
          )}
          <iframe
            ref={iframeRef}
            src={embedUrl}
            sandbox={embedSandboxAttr}
            style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            allow="autoplay; fullscreen *; encrypted-media; picture-in-picture"
            allowFullScreen
            webkitallowfullscreen="true"
            mozallowfullscreen="true"
            frameBorder="0"
            scrolling="no"
            title={item.title}
            onLoad={handleEmbedLoad}
            onError={() => {
              if (!triedRef.current.has(provider)) {
                fallbackToNext(provider, createStreamError(StreamErrorCode.NETWORK_ERROR, 'Embed failed to load.'));
              }
            }}
          />
          {clickShieldActive && !isDirectStream && (
            <div
              onPointerMove={revealShieldControls}
              onClick={() => {
                if (supportsRemoteControl) {
                  handleShieldPlayPause();
                } else {
                  revealShieldControls();
                }
                revealTopBar();
              }}
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 12,
                cursor: showShieldControls ? 'pointer' : 'none',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                background: 'transparent',
              }}
            >
              <motion.div
                initial={false}
                animate={{ opacity: showShieldControls ? 1 : 0, y: showShieldControls ? 0 : 14 }}
                transition={{ duration: 0.18 }}
                onClick={(e) => e.stopPropagation()}
                style={{
                  pointerEvents: showShieldControls ? 'auto' : 'none',
                  padding: '28px max(16px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left))',
                  background: 'linear-gradient(0deg, rgba(8,8,16,0.92) 0%, rgba(8,8,16,0.55) 65%, transparent 100%)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                {supportsRemoteControl && embedDuration > 0 && (
                  <div
                    role="slider"
                    aria-label="Seek timeline"
                    aria-valuemin={0}
                    aria-valuemax={Math.floor(embedDuration)}
                    aria-valuenow={Math.floor(embedTime)}
                    tabIndex={0}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                      handleShieldSeek(ratio * embedDuration);
                    }}
                    style={{
                      width: '100%',
                      height: 14,
                      display: 'flex',
                      alignItems: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ width: '100%', height: 5, borderRadius: 999, background: 'rgba(255,255,255,0.22)', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${Math.min(100, Math.max(0, (embedTime / embedDuration) * 100))}%`,
                          height: '100%',
                          background: THEME.primary,
                          borderRadius: 999,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {supportsRemoteControl && (
                    <>
                      <button
                        type="button"
                        aria-label={embedPlaying ? 'Pause' : 'Play'}
                        className="nova-player-btn nova-player-top-btn"
                        onClick={handleShieldPlayPause}
                        style={{ background: THEME.primary, borderColor: THEME.primary, padding: '0 14px' }}
                      >
                        {embedPlaying ? <Pause size={16} fill="#fff" /> : <Play size={16} fill="#fff" />}
                        <span>{embedPlaying ? 'Pause' : 'Play'}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Rewind 10 seconds"
                        className="nova-player-btn nova-player-top-btn"
                        onClick={() => handleShieldSeek(embedTime - 10)}
                        style={{ padding: '0 10px' }}
                      >
                        <RotateCcw size={15} />
                        <span className="nova-hide-xs">10s</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Forward 10 seconds"
                        className="nova-player-btn nova-player-top-btn"
                        onClick={() => handleShieldSeek(embedTime + 10)}
                        style={{ padding: '0 10px' }}
                      >
                        <RotateCw size={15} />
                        <span className="nova-hide-xs">10s</span>
                      </button>
                      <button
                        type="button"
                        aria-label={embedMuted ? 'Unmute' : 'Mute'}
                        className="nova-player-btn nova-player-top-btn"
                        onClick={handleShieldMuteToggle}
                        style={{ padding: 0, width: 38 }}
                      >
                        {embedMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                      </button>
                      {embedDuration > 0 && (
                        <span style={{ fontSize: 12.5, color: THEME.textSec, fontFamily: 'DM Mono, monospace', marginLeft: 4 }}>
                          {Math.floor(embedTime / 60)}:{String(Math.floor(embedTime % 60)).padStart(2, '0')} / {Math.floor(embedDuration / 60)}:{String(Math.floor(embedDuration % 60)).padStart(2, '0')}
                        </span>
                      )}
                    </>
                  )}

                  {!supportsRemoteControl && (
                    <span style={{ fontSize: 12.5, color: '#7cf09a', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Lock size={14} /> Click Shield Locked — taps cannot open ad tabs
                    </span>
                  )}

                  <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="nova-player-btn nova-player-top-btn"
                      onClick={() => {
                        setClickShieldActive(false);
                        showSwitchNotice('Embed controls unlocked — tap Shield in top bar to re-lock');
                      }}
                    >
                      <Unlock size={14} />
                      <span>Unlock Embed</span>
                    </button>
                    <button
                      type="button"
                      aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      className="nova-player-btn nova-player-top-btn"
                      onClick={toggleContainerFullscreen}
                      style={{ padding: 0, width: 38 }}
                    >
                      {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    );
  };

  if (!item) return null;

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'touch' && !useNovaPlayer && e.clientY <= 96) {
          revealTopBar();
        }
      }}
      onClick={() => {
        if (showSources) setShowSources(false);
      }}
      style={{
        position: 'fixed',
        inset: 0,
        height: '100dvh',
        zIndex: 3000,
        background: THEME.bg,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'DM Sans, system-ui, sans-serif',
      }}
    >
      <style>{PLAYER_STYLES}</style>
      {renderTopBar()}
      {renderContent()}
      {renderEpisodeDrawer()}
      <AnimatePresence>
        {switchNotice && (
          <motion.div
            key="switch-notice"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18 }}
            style={{
              position: 'absolute',
              bottom: 'max(24px, env(safe-area-inset-bottom))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 40,
              background: 'rgba(14,14,24,0.92)',
              backdropFilter: 'blur(14px)',
              WebkitBackdropFilter: 'blur(14px)',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 999,
              padding: '8px 16px',
              fontSize: 13,
              fontWeight: 500,
              color: '#ffffff',
              boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {switchNotice}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

import React, { useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft, X, ChevronLeft, ChevronRight,
  ListVideo, Server, Check, Play, Film, RefreshCw,
} from 'lucide-react';
import { AppContext } from '../App.jsx';
import {
  getMovieEmbedUrl,
  getTVEmbedUrl,
  PROVIDERS,
  fetchTVDetails,
  fetchTVSeasonEpisodes,
} from '../tmdb.js';
import NovaPlayer from './NovaPlayer.jsx';

const THEME = {
  primary: 'var(--accent-primary, #e50914)',
  bg: '#080810',
  surface: '#11111d',
  text: '#ffffff',
  textSec: 'rgba(255,255,255,0.72)',
  textMuted: 'rgba(255,255,255,0.45)',
};

const PLAYER_STYLES = `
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
  } = useContext(AppContext);

  const containerRef = useRef(null);
  const triedRef = useRef(new Set());
  const loaderTimer = useRef(null);
  const topBarTimer = useRef(null);
  const topBarHoverRef = useRef(false);
  const topBarFocusRef = useRef(false);
  const activeEpisodeBtnRef = useRef(null);
  const lastHistoryKeyRef = useRef('');

  const [provider, setProvider] = useState('videasy');
  const [streamUrl, setStreamUrl] = useState(null);
  const [useNovaPlayer, setUseNovaPlayer] = useState(false);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState(null);
  const [allFailed, setAllFailed] = useState(false);
  const [showLoader, setShowLoader] = useState(false);
  const [subtitles, setSubtitles] = useState([]);

  // TV metadata & per-season episodes
  const [tvDetails, setTvDetails] = useState(null);
  const [seasonEpisodesMap, setSeasonEpisodesMap] = useState({});
  const [loadingSeasonNum, setLoadingSeasonNum] = useState(null);

  // Overlay & drawer UI state
  const [showTopBar, setShowTopBar] = useState(true);
  const [novaControlsVisible, setNovaControlsVisible] = useState(true);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [drawerSeason, setDrawerSeason] = useState(1);
  const [showSources, setShowSources] = useState(false);

  const isTv = item?.type === 'tv';
  const mediaId = item?.tmdbId || item?.id;
  const currentSeason = Math.max(1, Number(playerSeason) || 1);
  const currentEpisode = Math.max(1, Number(playerEpisode) || 1);

  // Lock page scroll while player is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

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
    setLoadingSeasonNum(seasonNum);
    try {
      const eps = await fetchTVSeasonEpisodes(mediaId, seasonNum, { onlyAired: true });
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

  const goToEpisode = useCallback((season, episode) => {
    if (!isTv) return;
    const sNum = Number(season);
    const eNum = Number(episode);
    if (!Number.isFinite(sNum) || sNum < 1 || !Number.isFinite(eNum) || eNum < 1) return;
    setPlayerSeason(sNum);
    setPlayerEpisode(eNum);
    setShowEpisodes(false);
  }, [isTv, setPlayerSeason, setPlayerEpisode]);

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
      const prevSeason = seasonsList[currentSeasonIdx - 1];
      const prevSeasonNum = prevSeason.season_number;
      const cached = seasonEpisodesMap[prevSeasonNum];
      if (Array.isArray(cached) && cached.length > 0) {
        goToEpisode(prevSeasonNum, cached[cached.length - 1].num);
      } else {
        const fetched = await loadSeasonEpisodes(prevSeasonNum);
        const lastNum = fetched.length > 0
          ? fetched[fetched.length - 1].num
          : Math.max(1, prevSeason.episode_count || 1);
        goToEpisode(prevSeasonNum, lastNum);
      }
    }
  }, [isTv, activeEpisodes, currentEpisode, currentSeason, currentSeasonIdx, seasonsList, seasonEpisodesMap, goToEpisode, loadSeasonEpisodes]);

  // ── Record Watch History on episode/provider changes ──
  useEffect(() => {
    if (!item || !mediaId || !addToHistory) return;
    const key = `${mediaId}-${isTv ? `${currentSeason}-${currentEpisode}` : 'movie'}-${provider}`;
    if (lastHistoryKeyRef.current === key) return;
    lastHistoryKeyRef.current = key;
    addToHistory(item, isTv ? currentSeason : undefined, isTv ? currentEpisode : undefined, provider);
  }, [item, mediaId, isTv, currentSeason, currentEpisode, provider, addToHistory]);

  // ── Provider & Embed URL ──
  const embedUrl = isTv
    ? getTVEmbedUrl(mediaId, currentSeason, currentEpisode, provider)
    : getMovieEmbedUrl(mediaId, provider);

  const currentProvider = PROVIDERS.find(p => p.id === provider);
  const isDirectStream = provider === 'nova_native' || provider === 'flixquest' || provider === 'zenith';

  // ── Auto-hide top bar logic ──
  const topBarPinned = showEpisodes || showSources || allFailed || (loadingStream && isDirectStream);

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
    noticeTimerRef.current = setTimeout(() => setSwitchNotice(null), 2800);
  }, []);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  const fallbackToNext = useCallback((failedProviderId) => {
    triedRef.current = new Set([...triedRef.current, failedProviderId]);
    const nextProvider = PROVIDERS.find(p => !triedRef.current.has(p.id));
    if (nextProvider) {
      setProvider(nextProvider.id);
      showSwitchNotice(`Switched to ${nextProvider.name.replace(/\s*\(.*?\)\s*/g, '').trim()}`);
    } else {
      setAllFailed(true);
    }
  }, [showSwitchNotice]);

  const cycleToNextSource = useCallback(() => {
    const idx = PROVIDERS.findIndex(p => p.id === provider);
    const nextProvider = PROVIDERS[(idx + 1) % PROVIDERS.length];
    if (!nextProvider) return;
    triedRef.current = new Set();
    setAllFailed(false);
    setProvider(nextProvider.id);
    setShowSources(false);
    showSwitchNotice(`Switched to ${nextProvider.name.replace(/\s*\(.*?\)\s*/g, '').trim()}`);
  }, [provider, showSwitchNotice]);

  const handleManualProviderChange = useCallback((nextProviderId) => {
    triedRef.current = new Set();
    setAllFailed(false);
    setProvider(nextProviderId);
    setShowSources(false);
  }, []);

  useEffect(() => {
    setStreamUrl(null);
    setUseNovaPlayer(false);
    setLoadingStream(false);
    setStreamError(null);
    setAllFailed(false);
    setShowLoader(true);
    clearTimeout(loaderTimer.current);
    loaderTimer.current = setTimeout(() => setShowLoader(false), 650);
    return () => clearTimeout(loaderTimer.current);
  }, [provider, currentSeason, currentEpisode]);

  useEffect(() => {
    triedRef.current = new Set();
    setAllFailed(false);
  }, [mediaId, currentSeason, currentEpisode]);

  // ── Direct stream extraction (for NovaPlayer providers, with AbortController) ──
  useEffect(() => {
    if (!mediaId || !isDirectStream) return;

    const controller = new AbortController();
    let cancelled = false;

    const fetchStream = async () => {
      setLoadingStream(true);
      setStreamError(null);
      let data;

      try {
        if (provider === 'nova_native') {
          const response = await fetch(
            `/api/stream-source?tmdbId=${mediaId}&type=${item.type}&title=${encodeURIComponent(item.title)}`,
            { signal: controller.signal }
          );
          data = await response.json();
          if (cancelled) return;
          if (data.success && data.url) {
            setStreamUrl(data.url);
            setUseNovaPlayer(true);
          } else {
            setStreamError(data.error || 'Failed to get stream');
          }
        } else if (provider === 'flixquest') {
          const url = isTv
            ? `https://flixquest-scraper-five.vercel.app/vixsrc/stream-tv?tmdbId=${mediaId}&season=${currentSeason}&episode=${currentEpisode}`
            : `https://flixquest-scraper-five.vercel.app/vixsrc/stream-movie?tmdbId=${mediaId}`;

          const response = await fetch(url, { signal: controller.signal });
          data = await response.json();
          if (cancelled) return;

          if (data.success && data.links && data.links.length > 0) {
            setStreamUrl(data.links[0].url);
            setUseNovaPlayer(true);
          } else {
            setStreamError(data.error || 'No streams found for this media');
          }
        } else if (provider === 'zenith') {
          const apiUrl = isTv
            ? `https://movie-scraper-sooty.vercel.app/api?id=${mediaId}&s=${currentSeason}&e=${currentEpisode}`
            : `https://movie-scraper-sooty.vercel.app/api?id=${mediaId}`;

          const response = await fetch(apiUrl, { signal: controller.signal });
          data = await response.json();
          if (cancelled) return;

          if (data.url) {
            setStreamUrl(`https://movie-scraper-sooty.vercel.app/api?url=${encodeURIComponent(data.url)}`);
            setUseNovaPlayer(true);
          } else {
            setStreamError(data.error || 'No stream found');
          }
        }
      } catch (err) {
        if (!cancelled && err.name !== 'AbortError') {
          setStreamError('Connection error');
        }
      } finally {
        if (!cancelled) setLoadingStream(false);
      }
    };

    fetchStream();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [provider, mediaId, item?.type, item?.title, currentSeason, currentEpisode, isTv, isDirectStream]);

  useEffect(() => {
    if (streamError && isDirectStream && !loadingStream) {
      fallbackToNext(provider);
    }
  }, [streamError, loadingStream, provider, fallbackToNext, isDirectStream]);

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

  // ── Sync season/episode from embed iframe postMessages (validated) ──
  useEffect(() => {
    if (!isTv) return;
    const handleMessage = (event) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        const s = Number(data?.season || data?.data?.season || data?.detail?.season || data?.data?.last_season_watched);
        const e = Number(data?.episode || data?.data?.episode || data?.detail?.episode || data?.data?.last_episode_watched);

        if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < 1) return;
        if (s === currentSeason && e === currentEpisode) return;

        // Validate against known real seasons/episodes if loaded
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
      } catch {
        // Ignore unrelated postMessage payloads
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isTv, currentSeason, currentEpisode, seasonsList, tvDetails, seasonEpisodesMap, setPlayerSeason, setPlayerEpisode]);

  const handleNovaError = useCallback(() => {
    if (isDirectStream) fallbackToNext(provider);
  }, [isDirectStream, fallbackToNext, provider]);

  const subtitleLine = useMemo(() => {
    if (!isTv) return item?.year || '';
    const epTitle = currentEpisodeMeta?.title && currentEpisodeMeta.title !== `Episode ${currentEpisode}`
      ? ` — ${currentEpisodeMeta.title}`
      : '';
    return `S${currentSeason} · E${currentEpisode}${epTitle}`;
  }, [isTv, item?.year, currentSeason, currentEpisode, currentEpisodeMeta]);

  const shortProviderName = (currentProvider?.name || provider).replace(/\s*\(.*?\)\s*/g, '').trim();

  const renderTopBar = () => (
    <>
      {/* Subtle top hover/tap reveal zone when bar is auto-hidden */}
      {!isTopBarVisible && (
        <div
          aria-hidden="true"
          onMouseEnter={revealTopBar}
          onTouchStart={revealTopBar}
          onClick={revealTopBar}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 'max(28px, env(safe-area-inset-top))',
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
        onMouseEnter={() => {
          topBarHoverRef.current = true;
          clearTimeout(topBarTimer.current);
          setShowTopBar(true);
        }}
        onMouseLeave={() => {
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
            onClick={() => setPlayerTitle(null)}
            style={{ padding: 0, width: 38 }}
          >
            <ArrowLeft size={20} />
          </button>

          {/* Title & Episode */}
          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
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

          {/* Source selector + quick Next Source switch */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }} onClick={(e) => e.stopPropagation()}>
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
                      padding: '6px 10px 4px',
                      fontSize: 11,
                      color: THEME.textMuted,
                      fontWeight: 600,
                      textTransform: 'uppercase',
                      letterSpacing: 1,
                    }}
                  >
                    Source
                  </div>
                  {PROVIDERS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={provider === p.id}
                      className="nova-player-menu-item"
                      data-active={provider === p.id}
                      onClick={() => handleManualProviderChange(p.id)}
                    >
                      <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center', color: THEME.primary }}>
                        {provider === p.id && <Check size={14} />}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.name}
                      </span>
                    </button>
                  ))}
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
              <div style={{ minWidth: 0 }}>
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
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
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
                        </div>
                        <span
                          style={{
                            position: 'absolute',
                            bottom: 4,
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
                          {ep.dur && ep.dur !== '—' && (
                            <span style={{ fontSize: 11.5, color: THEME.textMuted, flexShrink: 0 }}>
                              {ep.dur}
                            </span>
                          )}
                        </div>

                        {ep.desc && (
                          <div
                            style={{
                              fontSize: 12,
                              color: THEME.textSec,
                              marginTop: 4,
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
          <div style={{ color: THEME.textSec, fontSize: 13.5, textAlign: 'center', maxWidth: 340, lineHeight: 1.45 }}>
            No provider could play this title right now. Try selecting another source from the top-right menu.
          </div>
          <button
            type="button"
            className="nova-player-btn nova-player-top-btn"
            onClick={(e) => { e.stopPropagation(); setShowSources(true); }}
            style={{ marginTop: 4, background: THEME.primary, borderColor: THEME.primary }}
          >
            <Server size={15} />
            Choose Source
          </button>
        </motion.div>
      );
    }

    if (loadingStream && isDirectStream) {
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
            gap: 14,
          }}
        >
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
          <div style={{ color: THEME.textSec, fontSize: 13 }}>Loading stream...</div>
        </motion.div>
      );
    }

    if (useNovaPlayer && streamUrl && !loadingStream) {
      return (
        <motion.div
          key="nova-player"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={{ flex: 1, width: '100%', height: '100%' }}
        >
          <NovaPlayer
            src={streamUrl}
            isTv={isTv}
            subtitles={subtitles}
            hasNextEpisode={Boolean(nextEpisodeTarget)}
            onNextEpisode={goNext}
            onError={handleNovaError}
            onControlsVisibilityChange={setNovaControlsVisible}
          />
        </motion.div>
      );
    }

    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={embedUrl}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: 'easeInOut' }}
          style={{ flex: 1, width: '100%', height: '100%', position: 'relative' }}
        >
          {showLoader && (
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
          <iframe
            src={embedUrl}
            style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            allow="autoplay; fullscreen *; encrypted-media; picture-in-picture"
            allowFullScreen
            webkitallowfullscreen="true"
            mozallowfullscreen="true"
            frameBorder="0"
            title={item.title}
            onError={() => {
              if (!triedRef.current.has(provider)) fallbackToNext(provider);
            }}
          />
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

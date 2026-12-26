import React, { useEffect, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, Pause, Volume2, Volume1, VolumeX,
  Maximize, Minimize, Subtitles, Settings,
  RotateCcw, RotateCw, SkipForward, Check,
} from 'lucide-react';
import Hls from 'hls.js';

const THEME = {
  primary: 'var(--accent-primary, #e50914)',
  bg: '#080810',
  text: '#ffffff',
  textSec: 'rgba(255,255,255,0.75)',
  textMuted: 'rgba(255,255,255,0.45)',
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function formatTime(seconds) {
  if (!seconds || !isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function NovaPlayer({
  src,
  poster: posterProp,
  autoPlay = true,
  onTimeUpdate,
  onEnded,
  onError,
  onNextEpisode,
  hasNextEpisode = false,
  isTv = false,
  subtitles: externalSubtitles = [],
  onControlsVisibilityChange,
}) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const progressRef = useRef(null);
  const hideTimer = useRef(null);
  const seekFeedbackTimer = useRef(null);
  const hlsRef = useRef(null);
  const subBlobRef = useRef(null);
  const subAbortRef = useRef(null);
  const isScrubbingRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(false);
  const [hoverTime, setHoverTime] = useState(null);
  const [hoverPos, setHoverPos] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [loading, setLoading] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [subtitleTrack, setSubtitleTrack] = useState(-1);
  const [seekBadge, setSeekBadge] = useState(null);

  const allSubs = [
    ...subtitleTracks.map((t, i) => ({ id: i, name: t.name, lang: t.lang, source: 'hls' })),
    ...externalSubtitles.map((s, i) => ({
      id: subtitleTracks.length + i,
      name: s.label,
      lang: s.lang || '',
      source: 'external',
      url: s.url,
    })),
  ];
  const hasSubtitles = allSubs.length > 0;
  const isHls = Boolean(src && src.includes('.m3u8'));

  // Notify parent (VideoPlayer) so top overlay bar stays in sync
  useEffect(() => {
    onControlsVisibilityChange?.(showControls || !playing || ended || loading);
  }, [showControls, playing, ended, loading, onControlsVisibilityChange]);

  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimer.current);
    if (playing && !showSettings && !showSubtitles && !isScrubbingRef.current) {
      hideTimer.current = setTimeout(() => {
        setShowControls(false);
        setShowVolume(false);
      }, 3200);
    }
  }, [playing, showSettings, showSubtitles]);

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    if (playing && ready && !showSettings && !showSubtitles) {
      scheduleHide();
    } else {
      clearTimeout(hideTimer.current);
      setShowControls(true);
    }
    return () => clearTimeout(hideTimer.current);
  }, [playing, ready, showSettings, showSubtitles, scheduleHide]);

  const flashSeekBadge = useCallback((label) => {
    setSeekBadge(label);
    clearTimeout(seekFeedbackTimer.current);
    seekFeedbackTimer.current = setTimeout(() => setSeekBadge(null), 650);
  }, []);

  useEffect(() => () => clearTimeout(seekFeedbackTimer.current), []);

  const onPlay = useCallback(() => {
    setPlaying(true);
    setEnded(false);
  }, []);

  const onPause = useCallback(() => {
    setPlaying(false);
  }, []);

  const onEndedHandler = useCallback(() => {
    setPlaying(false);
    setEnded(true);
    setShowControls(true);
    onEnded?.();
  }, [onEnded]);

  const onTimeUpdateHandler = useCallback(() => {
    const v = videoRef.current;
    if (!v || isScrubbingRef.current) return;
    setCurrentTime(v.currentTime);
    if (v.duration && isFinite(v.duration)) {
      setDuration(v.duration);
    }
    onTimeUpdate?.(v.currentTime, v.duration);
  }, [onTimeUpdate]);

  const onProgress = useCallback(() => {
    const v = videoRef.current;
    if (v && v.buffered.length > 0) {
      setBuffered(v.buffered.end(v.buffered.length - 1));
    }
  }, []);

  const onLoaded = useCallback(() => {
    const v = videoRef.current;
    setReady(true);
    setLoading(false);
    if (v && v.duration && isFinite(v.duration)) {
      setDuration(v.duration);
    }
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (ended) {
      v.currentTime = 0;
      setEnded(false);
    }
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    resetHideTimer();
  }, [ended, resetHideTimer]);

  const seekBy = useCallback((delta) => {
    const v = videoRef.current;
    if (!v) return;
    const target = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + delta));
    v.currentTime = target;
    setCurrentTime(target);
    flashSeekBadge(delta > 0 ? `+${delta}s` : `${delta}s`);
    resetHideTimer();
  }, [flashSeekBadge, resetHideTimer]);

  const computeSeekPos = useCallback((clientX) => {
    const r = progressRef.current;
    if (!r || !duration) return null;
    const rect = r.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, [duration]);

  const handleProgressPointerDown = useCallback((e) => {
    const pos = computeSeekPos(e.clientX);
    if (pos === null || !videoRef.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    isScrubbingRef.current = true;
    clearTimeout(hideTimer.current);
    const nextTime = pos * duration;
    videoRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
    setHoverPos(pos * 100);
    setHoverTime(nextTime);
  }, [computeSeekPos, duration]);

  const handleProgressPointerMove = useCallback((e) => {
    const pos = computeSeekPos(e.clientX);
    if (pos === null) return;
    const nextTime = pos * duration;
    setHoverPos(pos * 100);
    setHoverTime(nextTime);
    if (isScrubbingRef.current && videoRef.current) {
      videoRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  }, [computeSeekPos, duration]);

  const handleProgressPointerUp = useCallback((e) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setHoverTime(null);
    scheduleHide();
  }, [scheduleHide]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    resetHideTimer();
  }, [resetHideTimer]);

  const handleVolumeChange = useCallback((e) => {
    const v = videoRef.current;
    const val = parseFloat(e.target.value);
    if (!v || Number.isNaN(val)) return;
    v.volume = val;
    v.muted = val === 0;
    setVolume(val);
    setMuted(val === 0);
    resetHideTimer();
  }, [resetHideTimer]);

  const adjustVolume = useCallback((delta) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Math.max(0, Math.min(1, +(v.volume + delta).toFixed(2)));
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setMuted(next === 0);
    flashSeekBadge(`${Math.round(next * 100)}%`);
    resetHideTimer();
  }, [flashSeekBadge, resetHideTimer]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    const v = videoRef.current;
    if (!el) return;
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      } else if (v && typeof v.webkitEnterFullscreen === 'function') {
        // iOS Safari fallback
        v.webkitEnterFullscreen();
      }
    } catch {
      // Ignore fullscreen permission errors
    }
    resetHideTimer();
  }, [resetHideTimer]);

  useEffect(() => {
    const v = videoRef.current;
    const syncFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    const onWebkitBegin = () => setIsFullscreen(true);
    const onWebkitEnd = () => setIsFullscreen(false);

    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    v?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    v?.addEventListener('webkitendfullscreen', onWebkitEnd);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      v?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      v?.removeEventListener('webkitendfullscreen', onWebkitEnd);
    };
  }, []);

  const changeSpeed = useCallback((s) => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = s;
    setSpeed(s);
    setShowSettings(false);
    resetHideTimer();
  }, [resetHideTimer]);

  const changeSubtitle = useCallback((index) => {
    setSubtitleTrack(index);
    setShowSubtitles(false);
    resetHideTimer();
  }, [resetHideTimer]);

  // ── Apply subtitle selection (HLS tracks + external SRT→VTT via blob URL) ──
  useEffect(() => {
    const video = videoRef.current;
    const hls = hlsRef.current;
    if (!video) return;

    let cancelled = false;
    subAbortRef.current?.abort();

    if (subBlobRef.current) {
      URL.revokeObjectURL(subBlobRef.current);
      subBlobRef.current = null;
    }
    video.querySelectorAll('track[data-external]').forEach(t => t.remove());

    if (hls && hls.subtitleTracks) hls.subtitleTrack = -1;

    if (subtitleTrack < 0) return;

    const hlsTrackCount = subtitleTracks.length;
    const extIdx = subtitleTrack - hlsTrackCount;

    if (extIdx < 0) {
      if (hls && hls.subtitleTracks && subtitleTrack < hls.subtitleTracks.length) {
        hls.subtitleTrack = subtitleTrack;
      }
    } else if (externalSubtitles[extIdx]) {
      const sub = externalSubtitles[extIdx];
      const controller = new AbortController();
      subAbortRef.current = controller;

      fetch(sub.url, { signal: controller.signal })
        .then(r => r.text())
        .then(text => {
          if (cancelled || !videoRef.current) return;
          const vtt = text.trimStart().startsWith('WEBVTT')
            ? text
            : 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
          const blob = new Blob([vtt], { type: 'text/vtt' });
          const url = URL.createObjectURL(blob);
          subBlobRef.current = url;
          const track = document.createElement('track');
          track.src = url;
          track.label = sub.label;
          track.srclang = sub.lang || 'en';
          track.kind = 'subtitles';
          track.dataset.external = 'true';
          track.default = true;
          videoRef.current.appendChild(track);
          // Explicitly activate the newly added TextTrack
          if (track.track) {
            track.track.mode = 'showing';
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      subAbortRef.current?.abort();
      if (subBlobRef.current) {
        URL.revokeObjectURL(subBlobRef.current);
        subBlobRef.current = null;
      }
      video.querySelectorAll('track[data-external]').forEach(t => t.remove());
    };
  }, [subtitleTrack, subtitleTracks, externalSubtitles]);

  // ── Keyboard shortcuts ──
  useEffect(() => {
    const handleKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.code) {
        case 'Space':
        case 'KeyK':
          e.preventDefault();
          togglePlay();
          break;
        case 'KeyF':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'ArrowLeft':
        case 'KeyJ':
          e.preventDefault();
          seekBy(-10);
          break;
        case 'ArrowRight':
        case 'KeyL':
          e.preventDefault();
          seekBy(10);
          break;
        case 'ArrowUp':
          if (!showSettings && !showSubtitles) {
            e.preventDefault();
            adjustVolume(0.1);
          }
          break;
        case 'ArrowDown':
          if (!showSettings && !showSubtitles) {
            e.preventDefault();
            adjustVolume(-0.1);
          }
          break;
        case 'KeyM':
          e.preventDefault();
          toggleMute();
          break;
        case 'KeyC':
          e.preventDefault();
          setShowSubtitles(s => !s);
          setShowSettings(false);
          resetHideTimer();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePlay, toggleFullscreen, toggleMute, seekBy, adjustVolume, showSettings, showSubtitles, resetHideTimer]);

  // ── HLS.js / Media initialization ──
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    let hls = null;
    let disposed = false;
    let networkRetries = 0;
    let mediaRetries = 0;

    setLoading(true);
    setReady(false);
    setEnded(false);
    setCurrentTime(0);
    setDuration(0);
    setBuffered(0);
    setSubtitleTracks([]);
    setSubtitleTrack(-1);

    const handleNativeLoaded = () => {
      if (disposed) return;
      setLoading(false);
      setReady(true);
      if (autoPlay) video.play().catch(() => {});
    };

    const handleSubtitleTracks = () => {
      if (disposed || !hls) return;
      if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
        setSubtitleTracks(
          hls.subtitleTracks.map((t, i) => ({
            index: i,
            name: t.name || `Track ${i + 1}`,
            lang: t.lang || '',
          }))
        );
      }
    };

    if (isHls) {
      if (Hls.isSupported()) {
        hls = new Hls({ maxLoadingDelay: 4, minAutoBitrate: 0 });
        hlsRef.current = hls;
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (disposed) return;
          setLoading(false);
          setReady(true);
          if (autoPlay) video.play().catch(() => {});
        });
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, handleSubtitleTracks);
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (disposed || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
            networkRetries += 1;
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
            mediaRetries += 1;
            hls.recoverMediaError();
          } else {
            hls.destroy();
            hlsRef.current = null;
            onError?.('Playback stream failed');
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
        video.addEventListener('loadedmetadata', handleNativeLoaded);
      }
    } else {
      video.src = src;
      video.addEventListener('loadedmetadata', handleNativeLoaded);
    }

    return () => {
      disposed = true;
      video.removeEventListener('loadedmetadata', handleNativeLoaded);
      if (hls) {
        hls.destroy();
        hlsRef.current = null;
      }
    };
  }, [src, autoPlay, isHls, onError]);

  const handleVideoPointerUp = useCallback((e) => {
    if (showSettings || showSubtitles) {
      setShowSettings(false);
      setShowSubtitles(false);
      resetHideTimer();
      return;
    }
    if (e.pointerType === 'touch') {
      if (!showControls) {
        resetHideTimer();
      } else {
        setShowControls(false);
      }
    } else {
      togglePlay();
    }
  }, [showSettings, showSubtitles, showControls, resetHideTimer, togglePlay]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      onPointerMove={(e) => {
        if (e.pointerType !== 'touch') resetHideTimer();
      }}
      onMouseLeave={() => {
        if (playing && !showSettings && !showSubtitles) {
          setShowControls(false);
        }
        setShowVolume(false);
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: THEME.bg,
        overflow: 'hidden',
        cursor: showControls ? 'default' : 'none',
        fontFamily: 'DM Sans, system-ui, sans-serif',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      {/* Video element */}
      <video
        ref={videoRef}
        poster={posterProp}
        autoPlay={autoPlay}
        playsInline
        onPointerUp={handleVideoPointerUp}
        onPlay={onPlay}
        onPause={onPause}
        onEnded={onEndedHandler}
        onTimeUpdate={onTimeUpdateHandler}
        onProgress={onProgress}
        onLoadedData={onLoaded}
        onLoadedMetadata={onLoaded}
        onWaiting={() => setLoading(true)}
        onCanPlay={() => setLoading(false)}
        onError={() => {
          if (!isHls) onError?.('Video playback error');
        }}
        preload="auto"
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
      />

      {/* Loading spinner */}
      <AnimatePresence>
        {loading && (
          <motion.div
            key="spinner"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 20,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: ready ? 'rgba(8,8,16,0.35)' : THEME.bg,
              pointerEvents: 'none',
            }}
          >
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }}
              style={{
                width: 42,
                height: 42,
                border: '3px solid rgba(255,255,255,0.1)',
                borderTopColor: THEME.primary,
                borderRadius: '50%',
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Seek / Volume feedback pill */}
      <AnimatePresence>
        {seekBadge && (
          <motion.div
            key="seek-badge"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              zIndex: 24,
              padding: '10px 18px',
              borderRadius: 999,
              background: 'rgba(10, 10, 18, 0.82)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#fff',
              fontSize: 15,
              fontWeight: 600,
              pointerEvents: 'none',
            }}
          >
            {seekBadge}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Center play button when paused */}
      <AnimatePresence>
        {!playing && !loading && ready && !ended && (
          <motion.div
            key="center-play"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 15,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <button
              type="button"
              aria-label="Play video"
              className="nova-player-btn"
              onClick={togglePlay}
              style={{
                pointerEvents: 'auto',
                width: 72,
                height: 72,
                borderRadius: '50%',
                border: '1px solid rgba(255,255,255,0.2)',
                background: THEME.primary,
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 10px 36px rgba(0,0,0,0.55)',
                cursor: 'pointer',
              }}
            >
              <Play size={28} fill="white" style={{ marginLeft: 3 }} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* End overlay (Replay + optional Next Episode) */}
      <AnimatePresence>
        {ended && (
          <motion.div
            key="replay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 18,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              background: 'rgba(8,8,16,0.62)',
              backdropFilter: 'blur(6px)',
            }}
          >
            <button
              type="button"
              className="nova-player-btn"
              onClick={togglePlay}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '12px 22px',
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.18)',
                background: 'rgba(255,255,255,0.1)',
                color: '#fff',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                minHeight: 44,
              }}
            >
              <RotateCcw size={18} />
              Replay
            </button>
            {isTv && hasNextEpisode && onNextEpisode && (
              <button
                type="button"
                className="nova-player-btn"
                onClick={onNextEpisode}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '12px 22px',
                  borderRadius: 10,
                  border: 'none',
                  background: THEME.primary,
                  color: '#fff',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                  minHeight: 44,
                }}
              >
                <SkipForward size={18} />
                Next Episode
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom controls */}
      <AnimatePresence>
        {showControls && ready && (
          <motion.div
            key="controls"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 25,
              background: 'linear-gradient(0deg, rgba(8,8,16,0.92) 0%, rgba(8,8,16,0.55) 62%, transparent 100%)',
              paddingTop: 36,
              paddingLeft: 'max(16px, env(safe-area-inset-left))',
              paddingRight: 'max(16px, env(safe-area-inset-right))',
              paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
            }}
          >
            {/* Progress / scrub bar */}
            <div
              ref={progressRef}
              role="slider"
              aria-label="Seek video"
              aria-valuemin={0}
              aria-valuemax={Math.floor(duration || 0)}
              aria-valuenow={Math.floor(currentTime || 0)}
              tabIndex={0}
              className="nova-player-focus"
              onPointerDown={handleProgressPointerDown}
              onPointerMove={handleProgressPointerMove}
              onPointerUp={handleProgressPointerUp}
              onPointerLeave={() => {
                if (!isScrubbingRef.current) setHoverTime(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-10); }
                if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(10); }
              }}
              style={{
                height: 28,
                cursor: 'pointer',
                position: 'relative',
                marginBottom: 4,
                display: 'flex',
                alignItems: 'center',
                touchAction: 'none',
                borderRadius: 6,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  height: hoverTime !== null ? 6 : 4,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.18)',
                  overflow: 'hidden',
                  transition: 'height 0.15s ease',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: '100%',
                    width: `${bufferedPct}%`,
                    background: 'rgba(255,255,255,0.28)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: '100%',
                    width: `${progressPct}%`,
                    background: THEME.primary,
                  }}
                />
              </div>
              <div
                style={{
                  position: 'absolute',
                  left: `${progressPct}%`,
                  width: hoverTime !== null ? 16 : 12,
                  height: hoverTime !== null ? 16 : 12,
                  borderRadius: '50%',
                  background: '#fff',
                  border: `2px solid ${THEME.primary}`,
                  transform: 'translateX(-50%)',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
                  transition: 'width 0.15s ease, height 0.15s ease',
                  pointerEvents: 'none',
                }}
              />
              {hoverTime !== null && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 30,
                    left: `${Math.max(6, Math.min(94, hoverPos))}%`,
                    transform: 'translateX(-50%)',
                    background: 'rgba(12,12,20,0.92)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    color: '#fff',
                    padding: '4px 8px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatTime(hoverTime)}
                </div>
              )}
            </div>

            {/* Controls row */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {/* Play/Pause */}
              <button
                type="button"
                aria-label={playing ? 'Pause' : 'Play'}
                className="nova-player-btn nova-player-icon-btn"
                onClick={togglePlay}
              >
                {playing ? <Pause size={20} fill="white" /> : <Play size={20} fill="white" />}
              </button>

              {/* Rewind / Forward 10s */}
              <button
                type="button"
                aria-label="Rewind 10 seconds"
                className="nova-player-btn nova-player-icon-btn nova-hide-xs"
                onClick={() => seekBy(-10)}
              >
                <RotateCcw size={18} />
              </button>
              <button
                type="button"
                aria-label="Forward 10 seconds"
                className="nova-player-btn nova-player-icon-btn nova-hide-xs"
                onClick={() => seekBy(10)}
              >
                <RotateCw size={18} />
              </button>

              {/* Volume */}
              <div
                onMouseEnter={() => setShowVolume(true)}
                onMouseLeave={() => setShowVolume(false)}
                style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
              >
                <button
                  type="button"
                  aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                  className="nova-player-btn nova-player-icon-btn"
                  onClick={toggleMute}
                >
                  {muted || volume === 0 ? (
                    <VolumeX size={19} />
                  ) : volume < 0.5 ? (
                    <Volume1 size={19} />
                  ) : (
                    <Volume2 size={19} />
                  )}
                </button>
                <AnimatePresence>
                  {showVolume && (
                    <motion.div
                      initial={{ opacity: 0, width: 0 }}
                      animate={{ opacity: 1, width: 76 }}
                      exit={{ opacity: 0, width: 0 }}
                      transition={{ duration: 0.15 }}
                      className="nova-hide-xs"
                      style={{ overflow: 'hidden', display: 'flex', alignItems: 'center', paddingRight: 6 }}
                    >
                      <input
                        type="range"
                        aria-label="Volume"
                        min="0"
                        max="1"
                        step="0.02"
                        value={muted ? 0 : volume}
                        onChange={handleVolumeChange}
                        style={{
                          width: 68,
                          height: 4,
                          accentColor: 'var(--accent-primary, #e50914)',
                          cursor: 'pointer',
                        }}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Time */}
              <div
                style={{
                  color: THEME.textSec,
                  fontSize: 12.5,
                  fontWeight: 500,
                  whiteSpace: 'nowrap',
                  fontVariantNumeric: 'tabular-nums',
                  marginLeft: 4,
                }}
              >
                {formatTime(currentTime)} <span style={{ color: THEME.textMuted }}>/</span> {formatTime(duration)}
              </div>

              <div style={{ flex: 1 }} />

              {/* Subtitles */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  aria-label="Subtitles"
                  aria-expanded={showSubtitles}
                  className="nova-player-btn nova-player-icon-btn"
                  onClick={() => {
                    setShowSubtitles(s => !s);
                    setShowSettings(false);
                    resetHideTimer();
                  }}
                  style={{
                    color: subtitleTrack >= 0 ? THEME.primary : '#fff',
                    opacity: hasSubtitles ? 1 : 0.5,
                  }}
                >
                  <Subtitles size={19} />
                </button>
                <AnimatePresence>
                  {showSubtitles && (
                    <motion.div
                      role="menu"
                      aria-label="Subtitle tracks"
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.96 }}
                      transition={{ duration: 0.14 }}
                      style={{
                        position: 'absolute',
                        bottom: 'calc(100% + 10px)',
                        right: 0,
                        background: 'rgba(16,16,26,0.96)',
                        backdropFilter: 'blur(16px)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: 12,
                        padding: 6,
                        minWidth: 200,
                        maxHeight: 260,
                        overflowY: 'auto',
                        boxShadow: '0 16px 40px rgba(0,0,0,0.65)',
                      }}
                    >
                      <div style={{ padding: '6px 10px 4px', fontSize: 11, color: THEME.textMuted, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
                        Subtitles
                      </div>
                      {allSubs.length > 0 ? (
                        <>
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={subtitleTrack === -1}
                            className="nova-player-menu-item"
                            data-active={subtitleTrack === -1}
                            onClick={() => changeSubtitle(-1)}
                          >
                            <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                              {subtitleTrack === -1 && <Check size={14} />}
                            </span>
                            <span>Off</span>
                          </button>
                          {allSubs.map(t => (
                            <button
                              key={t.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={subtitleTrack === t.id}
                              className="nova-player-menu-item"
                              data-active={subtitleTrack === t.id}
                              onClick={() => changeSubtitle(t.id)}
                            >
                              <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                                {subtitleTrack === t.id && <Check size={14} />}
                              </span>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {t.name}{t.lang ? ` (${t.lang})` : ''}
                              </span>
                            </button>
                          ))}
                        </>
                      ) : (
                        <div style={{ padding: '10px 12px', fontSize: 12, color: THEME.textMuted, textAlign: 'center' }}>
                          No subtitles available
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Playback Speed */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  aria-label="Playback speed"
                  aria-expanded={showSettings}
                  className="nova-player-btn nova-player-icon-btn"
                  onClick={() => {
                    setShowSettings(s => !s);
                    setShowSubtitles(false);
                    resetHideTimer();
                  }}
                >
                  <Settings size={18} />
                </button>
                <AnimatePresence>
                  {showSettings && (
                    <motion.div
                      role="menu"
                      aria-label="Playback speed"
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.96 }}
                      transition={{ duration: 0.14 }}
                      style={{
                        position: 'absolute',
                        bottom: 'calc(100% + 10px)',
                        right: 0,
                        background: 'rgba(16,16,26,0.96)',
                        backdropFilter: 'blur(16px)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: 12,
                        padding: 6,
                        minWidth: 150,
                        boxShadow: '0 16px 40px rgba(0,0,0,0.65)',
                      }}
                    >
                      <div style={{ padding: '6px 10px 4px', fontSize: 11, color: THEME.textMuted, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
                        Speed
                      </div>
                      {SPEEDS.map(s => (
                        <button
                          key={s}
                          type="button"
                          role="menuitemradio"
                          aria-checked={speed === s}
                          className="nova-player-menu-item"
                          data-active={speed === s}
                          onClick={() => changeSpeed(s)}
                        >
                          <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                            {speed === s && <Check size={14} />}
                          </span>
                          <span>{s === 1 ? 'Normal (1x)' : `${s}x`}</span>
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Fullscreen */}
              <button
                type="button"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="nova-player-btn nova-player-icon-btn"
                onClick={toggleFullscreen}
              >
                {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

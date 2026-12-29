import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, Pause, Volume2, Volume1, VolumeX,
  Maximize, Minimize, Subtitles, Settings,
  RotateCcw, RotateCw, SkipForward, Check,
} from 'lucide-react';
import Hls from 'hls.js';
import {
  detectStreamFormat,
  parseAndValidateUrl,
  validateDirectStreamUrl,
} from '../streaming/urlValidator.js';
import { StreamErrorCode, createStreamError } from '../streaming/providers.js';

const THEME = {
  primary: 'var(--accent-primary, #e50914)',
  bg: '#080810',
  text: '#ffffff',
  textSec: 'rgba(255,255,255,0.75)',
  textMuted: 'rgba(255,255,255,0.45)',
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const LOAD_TIMEOUT_MS = 15000;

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

function extractCueLines(cue) {
  const raw = typeof cue?.text === 'string' ? cue.text : '';
  if (!raw) return [];
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const SUBTITLE_SIZE_OPTIONS = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' },
];

function subtitleFontSize(size) {
  if (size === 'small') return 'clamp(15px, 2vw, 24px)';
  if (size === 'large') return 'clamp(22px, 3.4vw, 42px)';
  return 'clamp(18px, 2.6vw, 32px)';
}

function describeMediaError(mediaError) {
  if (!mediaError) {
    return createStreamError(StreamErrorCode.MEDIA_ERROR, 'Video playback error.');
  }
  switch (mediaError.code) {
    case 1:
      return createStreamError(StreamErrorCode.ABORTED, 'Playback was aborted.');
    case 2:
      return createStreamError(StreamErrorCode.NETWORK_ERROR, 'Network error while fetching video.');
    case 3:
      return createStreamError(StreamErrorCode.MEDIA_ERROR, 'Video decoding failed.');
    case 4:
      return createStreamError(StreamErrorCode.UNSUPPORTED_FORMAT, 'Stream format or source is not supported.');
    default:
      return createStreamError(StreamErrorCode.MEDIA_ERROR, 'Video playback error.');
  }
}

export default function NovaPlayer({
  src,
  mimeType = '',
  format: formatProp = '',
  poster: posterProp,
  autoPlay = true,
  title = '',
  subtitle = '',
  initialTime = 0,
  initialVolume = 1,
  initialMuted = false,
  initialPlaybackRate = 1,
  initialSubtitleSize = 'medium',
  initialSubtitlesEnabled = false,
  preferredSubtitleLang = 'en',
  onTimeUpdate,
  onEnded,
  onError,
  onReady,
  onPlaybackStateChange,
  onNextEpisode,
  hasNextEpisode = false,
  isTv = false,
  subtitles: externalSubtitles = [],
  skipSegments = [],
  onControlsVisibilityChange,
}) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const progressRef = useRef(null);
  const hideTimer = useRef(null);
  const seekFeedbackTimer = useRef(null);
  const resumeNoticeTimer = useRef(null);
  const hlsRef = useRef(null);
  const usingHlsJsRef = useRef(false);
  const subBlobRef = useRef(null);
  const subAbortRef = useRef(null);
  const isScrubbingRef = useRef(false);
  const initialTimeAppliedRef = useRef(false);
  const subtitleUserSelectedRef = useRef(false);
  const autoSubtitleAppliedRef = useRef(false);

  // Stable callback refs so parent re-renders never tear down active playback
  const onErrorRef = useRef(onError);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEndedRef = useRef(onEnded);
  const onReadyRef = useRef(onReady);
  const onPlaybackStateChangeRef = useRef(onPlaybackStateChange);
  const initialTimeRef = useRef(initialTime);
  onErrorRef.current = onError;
  onTimeUpdateRef.current = onTimeUpdate;
  onEndedRef.current = onEnded;
  onReadyRef.current = onReady;
  onPlaybackStateChangeRef.current = onPlaybackStateChange;
  initialTimeRef.current = initialTime;

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [dismissedSkipKey, setDismissedSkipKey] = useState(null);
  const [volume, setVolume] = useState(() => {
    const parsed = Number(initialVolume);
    return Math.max(0, Math.min(1, Number.isFinite(parsed) ? parsed : 1));
  });
  const [muted, setMuted] = useState(Boolean(initialMuted));
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(false);
  const [hoverTime, setHoverTime] = useState(null);
  const [hoverPos, setHoverPos] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [loading, setLoading] = useState(true);
  const [speed, setSpeed] = useState(() => (SPEEDS.includes(initialPlaybackRate) ? initialPlaybackRate : 1));
  const [qualityLevels, setQualityLevels] = useState([]);
  const [qualityLevel, setQualityLevel] = useState(-1); // -1 = Auto
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [subtitleTrack, setSubtitleTrack] = useState(-1);
  const [subtitleSize, setSubtitleSize] = useState(
    () => (SUBTITLE_SIZE_OPTIONS.some((o) => o.id === initialSubtitleSize) ? initialSubtitleSize : 'medium')
  );
  const [cueLines, setCueLines] = useState([]);
  const [resumeNotice, setResumeNotice] = useState(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [seekBadge, setSeekBadge] = useState(null);

  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const speedRef = useRef(speed);
  volumeRef.current = volume;
  mutedRef.current = muted;
  speedRef.current = speed;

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
  const allSubsSignature = allSubs.map((s) => `${s.id}:${s.lang}:${s.name}`).join('|');
  const hasSubtitles = allSubs.length > 0;

  // Pull active cues from whichever text track is showing (HLS.js or external <track>)
  const syncActiveCues = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) {
      setCueLines((prev) => (prev.length ? [] : prev));
      return;
    }
    const lines = [];
    for (const track of Array.from(video.textTracks)) {
      if (track.mode !== 'showing') continue;
      const cues = track.activeCues;
      if (!cues || !cues.length) continue;
      for (const cue of Array.from(cues)) {
        lines.push(...extractCueLines(cue));
      }
    }
    setCueLines((prev) => (
      prev.length === lines.length && prev.every((line, i) => line === lines[i]) ? prev : lines
    ));
  }, []);
  const detectedFormat = formatProp || detectStreamFormat(src, mimeType);
  const isHls = detectedFormat === 'hls';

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

  useEffect(() => () => {
    clearTimeout(seekFeedbackTimer.current);
    clearTimeout(resumeNoticeTimer.current);
  }, []);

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
    onEndedRef.current?.();
  }, []);

  const onTimeUpdateHandler = useCallback(() => {
    const v = videoRef.current;
    if (!v || isScrubbingRef.current) return;
    setCurrentTime(v.currentTime);
    if (v.duration && isFinite(v.duration)) {
      setDuration(v.duration);
    }
    syncActiveCues();
    onTimeUpdateRef.current?.(v.currentTime, v.duration);
  }, [syncActiveCues]);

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
    if (v && !initialTimeAppliedRef.current) {
      initialTimeAppliedRef.current = true;
      v.volume = volumeRef.current;
      v.muted = mutedRef.current;
      v.playbackRate = speedRef.current;
      const resumeAt = Number(initialTimeRef.current) || 0;
      if (resumeAt >= 5) {
        const maxSeek = v.duration && isFinite(v.duration) ? Math.max(0, v.duration - 3) : resumeAt;
        const clamped = Math.min(resumeAt, maxSeek);
        if (clamped >= 5) {
          try {
            v.currentTime = clamped;
            setCurrentTime(clamped);
            setResumeNotice(`Resumed from ${formatTime(clamped)}`);
            clearTimeout(resumeNoticeTimer.current);
            resumeNoticeTimer.current = setTimeout(() => setResumeNotice(null), 2800);
          } catch {
            // Ignore seek failure before range is seekable
          }
        }
      }
    }
    window.setTimeout(syncActiveCues, 0);
  }, [syncActiveCues]);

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
    window.setTimeout(syncActiveCues, 0);
  }, [scheduleHide, syncActiveCues]);

  const activeSkipSegment = useMemo(() => {
    if (!Array.isArray(skipSegments) || !skipSegments.length) return null;
    return (
      skipSegments.find(
        (segment) =>
          segment &&
          currentTime >= (Number(segment.startSec) || 0) &&
          (segment.endSec == null || currentTime < Number(segment.endSec))
      ) || null
    );
  }, [skipSegments, currentTime]);

  const activeSkipKey = activeSkipSegment
    ? `${src}|${activeSkipSegment.type}:${activeSkipSegment.startSec}`
    : null;

  const skipToSegmentEnd = useCallback(() => {
    const v = videoRef.current;
    if (!v || !activeSkipSegment) return;
    const target =
      activeSkipSegment.endSec != null
        ? Number(activeSkipSegment.endSec)
        : Math.max(0, (v.duration || 0) - 5);
    v.currentTime = target;
    setCurrentTime(target);
    resetHideTimer();
  }, [activeSkipSegment, resetHideTimer]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    onPlaybackStateChangeRef.current?.({ muted: v.muted });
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
    onPlaybackStateChangeRef.current?.({ volume: val, muted: val === 0 });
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
    onPlaybackStateChangeRef.current?.({ volume: next, muted: next === 0 });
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
    const onWebkitBegin = () => {
      setIsFullscreen(true);
      setIsNativeFullscreen(true);
    };
    const onWebkitEnd = () => {
      setIsFullscreen(false);
      setIsNativeFullscreen(false);
    };
    const onTrackChange = () => {
      window.setTimeout(syncActiveCues, 0);
    };

    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    v?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    v?.addEventListener('webkitendfullscreen', onWebkitEnd);
    if (v?.textTracks) {
      v.textTracks.addEventListener('change', onTrackChange);
      v.textTracks.addEventListener('addtrack', onTrackChange);
      v.textTracks.addEventListener('removetrack', onTrackChange);
    }
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      v?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      v?.removeEventListener('webkitendfullscreen', onWebkitEnd);
      if (v?.textTracks) {
        v.textTracks.removeEventListener('change', onTrackChange);
        v.textTracks.removeEventListener('addtrack', onTrackChange);
        v.textTracks.removeEventListener('removetrack', onTrackChange);
      }
    };
  }, [syncActiveCues]);

  const changeSpeed = useCallback((s) => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = s;
    setSpeed(s);
    onPlaybackStateChangeRef.current?.({ playbackRate: s });
    setShowSettings(false);
    resetHideTimer();
  }, [resetHideTimer]);

  const changeQuality = useCallback((levelIndex) => {
    const hls = hlsRef.current;
    if (hls) {
      hls.currentLevel = levelIndex;
    }
    setQualityLevel(levelIndex);
    setShowSettings(false);
    resetHideTimer();
  }, [resetHideTimer]);

  const changeSubtitle = useCallback((index) => {
    subtitleUserSelectedRef.current = true;
    setSubtitleTrack(index);
    setCueLines([]);
    setShowSubtitles(false);
    if (index >= 0) {
      const target = allSubs.find((s) => s.id === index);
      const pref = { subtitleEnabled: true };
      if (target?.lang) pref.subtitleLang = target.lang;
      onPlaybackStateChangeRef.current?.(pref);
    } else {
      onPlaybackStateChangeRef.current?.({ subtitleEnabled: false });
    }
    resetHideTimer();
  }, [allSubs, resetHideTimer]);

  const changeSubtitleSize = useCallback((size) => {
    if (!SUBTITLE_SIZE_OPTIONS.some((o) => o.id === size)) return;
    setSubtitleSize(size);
    onPlaybackStateChangeRef.current?.({ subtitleSize: size });
  }, []);

  // Auto-select a subtitle track from saved preferences once tracks exist
  useEffect(() => {
    if (!initialSubtitlesEnabled || subtitleUserSelectedRef.current || autoSubtitleAppliedRef.current) return;
    if (!ready || subtitleTrack >= 0 || allSubs.length === 0) return;
    autoSubtitleAppliedRef.current = true;
    const pref = String(preferredSubtitleLang || 'en').toLowerCase();
    const prefShort = pref.slice(0, 2);
    const match = allSubs.find((s) => {
      const lang = String(s.lang || '').toLowerCase();
      return lang && (lang === pref || lang.slice(0, 2) === prefShort || lang.includes(prefShort));
    });
    setSubtitleTrack((match || allSubs[0]).id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSubtitlesEnabled, preferredSubtitleLang, ready, subtitleTrack, allSubsSignature]);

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
    setCueLines([]);

    if (subtitleTrack < 0) return;

    const hlsTrackCount = subtitleTracks.length;
    const extIdx = subtitleTrack - hlsTrackCount;

    if (extIdx < 0) {
      if (hls && hls.subtitleTracks && subtitleTrack < hls.subtitleTracks.length) {
        hls.subtitleTrack = subtitleTrack;
      }
    } else if (externalSubtitles[extIdx]) {
      const sub = externalSubtitles[extIdx];
      const urlCheck = parseAndValidateUrl(sub.url, { allowRelative: true });
      if (!urlCheck.valid) return;

      const controller = new AbortController();
      subAbortRef.current = controller;

      fetch(urlCheck.url, { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw new Error(`Subtitle HTTP ${r.status}`);
          return r.text();
        })
        .then((text) => {
          if (cancelled || !videoRef.current) return;
          const trimmed = text.trimStart();
          if (!trimmed || trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
            return;
          }
          const vtt = trimmed.startsWith('WEBVTT')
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
          if (track.track) {
            track.track.mode = 'showing';
          }
          window.setTimeout(syncActiveCues, 0);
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
  }, [subtitleTrack, subtitleTracks, externalSubtitles, syncActiveCues]);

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
        case 'KeyN':
          if (isTv && hasNextEpisode && onNextEpisode) {
            e.preventDefault();
            onNextEpisode();
            resetHideTimer();
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePlay, toggleFullscreen, toggleMute, seekBy, adjustVolume, showSettings, showSubtitles, resetHideTimer, isTv, hasNextEpisode, onNextEpisode]);

  // ── HLS.js / Media initialization ──
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    const urlCheck = validateDirectStreamUrl(src, { mimeType, allowRelative: true });
    if (!urlCheck.valid) {
      setLoading(false);
      onErrorRef.current?.(createStreamError(StreamErrorCode.INVALID_URL, urlCheck.error || 'Invalid stream URL.'));
      return;
    }

    let hls = null;
    let disposed = false;
    let networkRetries = 0;
    let mediaRetries = 0;
    let settled = false;

    usingHlsJsRef.current = false;
    initialTimeAppliedRef.current = false;
    subtitleUserSelectedRef.current = false;
    autoSubtitleAppliedRef.current = false;

    setLoading(true);
    setReady(false);
    setEnded(false);
    setCurrentTime(0);
    setDuration(0);
    setBuffered(0);
    setQualityLevels([]);
    setQualityLevel(-1);
    setSubtitleTracks([]);
    setSubtitleTrack(-1);
    setCueLines([]);
    setResumeNotice(null);

    const loadTimeout = setTimeout(() => {
      if (disposed || settled) return;
      settled = true;
      if (hls) {
        hls.destroy();
        hls = null;
        hlsRef.current = null;
      }
      setLoading(false);
      onErrorRef.current?.(createStreamError(StreamErrorCode.TIMEOUT, 'Stream initialization timed out.'));
    }, LOAD_TIMEOUT_MS);

    const markReady = () => {
      if (disposed) return;
      settled = true;
      clearTimeout(loadTimeout);
      setLoading(false);
      setReady(true);
      onReadyRef.current?.();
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
        usingHlsJsRef.current = true;
        hls = new Hls({
          maxLoadingDelay: 4,
          minAutoBitrate: 0,
          enableWorker: true,
        });
        hlsRef.current = hls;
        hls.loadSource(urlCheck.url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
          if (disposed) return;
          if (Array.isArray(data?.levels) && data.levels.length > 1) {
            setQualityLevels(
              data.levels.map((lvl, idx) => ({
                index: idx,
                height: lvl.height || 0,
                bitrate: lvl.bitrate || 0,
                label: lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)} kbps`,
              }))
            );
          }
          handleSubtitleTracks();
          markReady();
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
            settled = true;
            clearTimeout(loadTimeout);
            hls.destroy();
            hls = null;
            hlsRef.current = null;
            setLoading(false);
            const code =
              data.type === Hls.ErrorTypes.NETWORK_ERROR
                ? StreamErrorCode.NETWORK_ERROR
                : StreamErrorCode.MEDIA_ERROR;
            onErrorRef.current?.(
              createStreamError(code, `HLS stream failed (${data.details || data.type}).`)
            );
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = urlCheck.url;
        video.addEventListener('loadedmetadata', markReady);
      } else {
        settled = true;
        clearTimeout(loadTimeout);
        setLoading(false);
        onErrorRef.current?.(
          createStreamError(StreamErrorCode.UNSUPPORTED_FORMAT, 'HLS playback is not supported in this browser.')
        );
      }
    } else {
      video.src = urlCheck.url;
      video.addEventListener('loadedmetadata', markReady);
    }

    return () => {
      disposed = true;
      clearTimeout(loadTimeout);
      video.removeEventListener('loadedmetadata', markReady);
      if (hls) {
        hls.destroy();
        hls = null;
        hlsRef.current = null;
      }
      usingHlsJsRef.current = false;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, mimeType, autoPlay, isHls]);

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

  const handleContainerDoubleClick = useCallback((e) => {
    if (e.target?.closest?.('button, input, a, [role="slider"], [role="menu"]')) return;
    e.preventDefault();
    toggleFullscreen();
  }, [toggleFullscreen]);

  return (
    <div
      ref={containerRef}
      onDoubleClick={handleContainerDoubleClick}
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
        className={`nova-native-video${isNativeFullscreen ? ' nova-cues-native' : ''}`}
        poster={posterProp}
        autoPlay={autoPlay}
        playsInline
        onSeeked={() => window.setTimeout(syncActiveCues, 0)}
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
        onError={(e) => {
          // When HLS.js manages MSE, let HLS.js handle recovery/fatal reporting.
          // For native HLS (Safari) and direct MP4/WebM, always report MediaError.
          if (!usingHlsJsRef.current) {
            setLoading(false);
            onErrorRef.current?.(describeMediaError(e.currentTarget?.error));
          }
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
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 16,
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
            {!ready && (title || subtitle) && (
              <div style={{ textAlign: 'center', padding: '0 24px', maxWidth: '86%' }}>
                {title && (
                  <div
                    style={{
                      color: THEME.text,
                      fontSize: 16,
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {title}
                  </div>
                )}
                {subtitle && (
                  <div style={{ color: THEME.textSec, fontSize: 12.5, marginTop: 4 }}>{subtitle}</div>
                )}
                <div style={{ color: THEME.textMuted, fontSize: 11.5, marginTop: 12, letterSpacing: 0.3 }}>
                  Preparing your stream…
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Custom subtitle overlay (native cues hidden via CSS; native fullscreen falls back) */}
      {!isNativeFullscreen && cueLines.length > 0 && (
        <div
          aria-live="off"
          style={{
            position: 'absolute',
            left: '50%',
            bottom: showControls && ready ? 'clamp(104px, 15vh, 140px)' : 'clamp(28px, 6vh, 56px)',
            transform: 'translateX(-50%)',
            zIndex: 16,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
            width: 'max-content',
            maxWidth: '92%',
            pointerEvents: 'none',
            transition: 'bottom 0.2s ease',
            fontFamily: 'DM Sans, system-ui, sans-serif',
            fontSize: subtitleFontSize(subtitleSize),
            lineHeight: 1.3,
            fontWeight: 600,
            textAlign: 'center',
          }}
        >
          {cueLines.map((line, idx) => (
            <span
              key={`${idx}-${line}`}
              style={{
                display: 'inline',
                padding: '0.14em 0.5em',
                borderRadius: 6,
                background: 'rgba(8, 8, 16, 0.78)',
                color: '#ffffff',
                textShadow: '0 2px 6px rgba(0,0,0,0.85)',
                boxDecorationBreak: 'clone',
                WebkitBoxDecorationBreak: 'clone',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
              }}
            >
              {line}
            </span>
          ))}
        </div>
      )}

      {/* Resume toast */}
      <AnimatePresence>
        {resumeNotice && (
          <div
            style={{
              position: 'absolute',
              top: 'max(74px, calc(env(safe-area-inset-top) + 64px))',
              left: 0,
              right: 0,
              zIndex: 24,
              display: 'flex',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <motion.div
              key="resume-notice"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 14px',
                borderRadius: 999,
                background: 'rgba(10, 10, 18, 0.86)',
                border: '1px solid rgba(255,255,255,0.14)',
                backdropFilter: 'blur(12px)',
                color: '#fff',
                fontSize: 12.5,
                fontWeight: 600,
                whiteSpace: 'nowrap',
                boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
              }}
            >
              <RotateCcw size={13} />
              {resumeNotice}
            </motion.div>
          </div>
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

      {/* Skip intro / recap / credits */}
      <AnimatePresence>
        {activeSkipSegment && activeSkipKey !== dismissedSkipKey && ready && !ended && (
          <motion.div
            key={activeSkipKey}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.2 }}
            style={{
              position: 'absolute',
              right: 'max(20px, env(safe-area-inset-right))',
              bottom: 118,
              zIndex: 26,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <button
              type="button"
              className="nova-player-btn"
              onClick={skipToSegmentEnd}
              aria-label={activeSkipSegment.label || 'Skip'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 18px',
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.28)',
                background: 'rgba(8,8,16,0.78)',
                color: '#fff',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                minHeight: 44,
                backdropFilter: 'blur(6px)',
              }}
            >
              <SkipForward size={16} />
              {activeSkipSegment.label || 'Skip'}
            </button>
            <button
              type="button"
              className="nova-player-btn"
              onClick={() => setDismissedSkipKey(activeSkipKey)}
              aria-label="Dismiss skip"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 36,
                height: 36,
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.28)',
                background: 'rgba(8,8,16,0.78)',
                color: '#fff',
                fontSize: 17,
                lineHeight: 1,
                cursor: 'pointer',
              }}
            >
              ×
            </button>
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
              onPointerCancel={handleProgressPointerUp}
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
                title={playing ? 'Pause (Space)' : 'Play (Space)'}
                className="nova-player-btn nova-player-icon-btn"
                onClick={togglePlay}
              >
                {playing ? <Pause size={20} fill="white" /> : <Play size={20} fill="white" />}
              </button>

              {/* Rewind / Forward 10s */}
              <button
                type="button"
                aria-label="Rewind 10 seconds"
                title="Rewind 10s (←)"
                className="nova-player-btn nova-player-icon-btn nova-hide-xs"
                onClick={() => seekBy(-10)}
              >
                <RotateCcw size={18} />
              </button>
              <button
                type="button"
                aria-label="Forward 10 seconds"
                title="Forward 10s (→)"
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
                  title={muted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'}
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

              {/* Next episode */}
              {isTv && hasNextEpisode && onNextEpisode && (
                <button
                  type="button"
                  aria-label="Next episode"
                  title="Next episode (N)"
                  className="nova-player-btn"
                  onClick={() => {
                    onNextEpisode();
                    resetHideTimer();
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '7px 11px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.16)',
                    background: 'rgba(255,255,255,0.08)',
                    color: '#fff',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    minHeight: 38,
                  }}
                >
                  <SkipForward size={16} />
                  <span className="nova-hide-xs">Next</span>
                </button>
              )}

              {/* Subtitles */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  aria-label="Subtitles"
                  title="Subtitles (C)"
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
                    background: subtitleTrack >= 0 ? 'rgba(229,9,20,0.16)' : undefined,
                    position: 'relative',
                  }}
                >
                  {subtitleTrack >= 0 && (
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: 5,
                        right: 5,
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: THEME.primary,
                      }}
                    />
                  )}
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
                  aria-label="Player settings"
                  title="Settings"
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
                      aria-label="Player settings"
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
                        maxHeight: '60vh',
                        overflowY: 'auto',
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
                      {qualityLevels.length > 1 && (
                        <>
                          <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '6px 4px' }} />
                          <div style={{ padding: '4px 10px', fontSize: 11, color: THEME.textMuted, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
                            Quality
                          </div>
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={qualityLevel === -1}
                            className="nova-player-menu-item"
                            data-active={qualityLevel === -1}
                            onClick={() => changeQuality(-1)}
                          >
                            <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                              {qualityLevel === -1 && <Check size={14} />}
                            </span>
                            <span>Auto</span>
                          </button>
                          {[...qualityLevels].sort((a, b) => b.height - a.height).map(lvl => (
                            <button
                              key={lvl.index}
                              type="button"
                              role="menuitemradio"
                              aria-checked={qualityLevel === lvl.index}
                              className="nova-player-menu-item"
                              data-active={qualityLevel === lvl.index}
                              onClick={() => changeQuality(lvl.index)}
                            >
                              <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                                {qualityLevel === lvl.index && <Check size={14} />}
                              </span>
                              <span>{lvl.label}</span>
                            </button>
                          ))}
                        </>
                      )}
                      <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '6px 4px' }} />
                      <div style={{ padding: '4px 10px', fontSize: 11, color: THEME.textMuted, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
                        Subtitle size
                      </div>
                      {SUBTITLE_SIZE_OPTIONS.map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={subtitleSize === opt.id}
                          className="nova-player-menu-item"
                          data-active={subtitleSize === opt.id}
                          onClick={() => changeSubtitleSize(opt.id)}
                        >
                          <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>
                            {subtitleSize === opt.id && <Check size={14} />}
                          </span>
                          <span>{opt.label}</span>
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
                title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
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

import React, { useContext, useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { motion } from 'framer-motion';
import {
  Play, Info, Plus, Check, X, ChevronLeft, ChevronRight,
  TrendingUp, Film, Tv, Star, PlayCircle, Trophy,
  Zap, Rocket, Laugh, Skull, CalendarDays, Radio, Globe, Heart,
} from 'lucide-react';
import { AppContext } from '../App.jsx';
import ContentRow, { SkeletonRow } from './ContentRow.jsx';
import { getPlaybackPosition } from '../streaming/playbackState.js';

const RowIcon = memo(function RowIcon({ Icon, color = 'var(--accent-primary)' }) {
  return (
    <span style={{
      width: 26, height: 26, borderRadius: 7,
      background: 'rgba(255,255,255,0.06)',
      border: '1px solid rgba(255,255,255,0.08)',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>
      <Icon size={14} color={color} />
    </span>
  );
});

function formatRemaining(pos) {
  if (!pos) return null;
  if (pos.duration > 0 && pos.currentTime >= 0) {
    const minsLeft = Math.max(1, Math.round((pos.duration - pos.currentTime) / 60));
    return `${minsLeft}m left`;
  }
  if (pos.progress > 0) return `${Math.round(pos.progress)}%`;
  return null;
}

function HeroSkeleton() {
  return (
    <div className="skeleton-hero" aria-hidden="true">
      <div style={{ maxWidth: 560, width: '100%' }}>
        <div className="skeleton" style={{ width: 140, height: 24, marginBottom: 16 }} />
        <div className="skeleton" style={{ width: '80%', height: 64, marginBottom: 16 }} />
        <div className="skeleton" style={{ width: '100%', height: 18, marginBottom: 8 }} />
        <div className="skeleton" style={{ width: '70%', height: 18, marginBottom: 24 }} />
        <div style={{ display: 'flex', gap: 12 }}>
          <div className="skeleton" style={{ width: 150, height: 46 }} />
          <div className="skeleton" style={{ width: 150, height: 46 }} />
        </div>
      </div>
    </div>
  );
}

const HeroSection = memo(function HeroSection({ featured }) {
  const { setSelectedTitle, playTitle, myList, myListSet, toggleMyList, watchHistory } = useContext(AppContext);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartRef = useRef(null);

  const safeIdx = featured.length > 0 ? idx % featured.length : 0;
  const item = featured[safeIdx] || featured[0];

  const goPrev = useCallback(() => {
    if (featured.length <= 1) return;
    setIdx(i => (i - 1 + featured.length) % featured.length);
  }, [featured.length]);

  const goNext = useCallback(() => {
    if (featured.length <= 1) return;
    setIdx(i => (i + 1) % featured.length);
  }, [featured.length]);

  useEffect(() => {
    if (featured.length <= 1 || paused) return;
    const timer = setInterval(() => setIdx(i => (i + 1) % featured.length), 8000);
    return () => clearInterval(timer);
  }, [featured.length, paused]);

  if (!item) return null;

  const itemId = item.tmdbId || item.id;
  const inList = myListSet ? myListSet.has(itemId) : (myList || []).includes(itemId);
  const resumeEntry = item.type === 'tv'
    ? (watchHistory || []).find(h => h.id === itemId)
    : null;

  const handleHeroPlay = () => {
    if (item.type === 'tv' && resumeEntry?.season) {
      playTitle(item, resumeEntry.season, resumeEntry.episode || 1);
    } else {
      playTitle(item);
    }
  };

  const handleTouchStart = (e) => {
    if (featured.length <= 1 || !e.touches?.[0]) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !e.changedTouches?.[0]) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.1 } } };
  const fadeUp = (delay = 0) => ({
    hidden: { opacity: 0, y: 16 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.45, delay } },
  });

  return (
    <section
      className="hero"
      aria-label="Featured titles"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {featured.map((f, i) => (
        <div
          key={f.id}
          className="hero-bg"
          style={{ backgroundImage: `url(${f.backdrop})`, opacity: i === safeIdx ? 1 : 0 }}
        />
      ))}
      <div className="hero-overlay" />

      {featured.length > 1 && (
        <>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-prev"
            aria-label="Previous featured title"
            onClick={goPrev}
          >
            <ChevronLeft size={24} />
          </button>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-next"
            aria-label="Next featured title"
            onClick={goNext}
          >
            <ChevronRight size={24} />
          </button>
        </>
      )}

      <motion.div className="hero-content" variants={stagger} initial="hidden" animate="visible" key={item.id}>
        <motion.div className="hero-badge" variants={fadeUp(0.05)}>
          <Zap size={12} /> FEATURED {item.type === 'tv' ? 'SERIES' : 'MOVIE'}
        </motion.div>
        <motion.h1 className="hero-title" variants={fadeUp(0.15)}>{item.title}</motion.h1>
        <motion.p className="hero-desc" variants={fadeUp(0.25)}>{item.description}</motion.p>
        <motion.div className="hero-meta" variants={fadeUp(0.32)}>
          {item.score > 0 && <span className="gold">★ {item.score}</span>}
          {item.year && <><span>·</span><span>{item.year}</span></>}
          <span>·</span>
          <span>{item.type === 'tv' ? 'TV Show' : 'Movie'}</span>
          {item.genre?.length > 0 && <><span>·</span><span>{item.genre.slice(0, 2).join(' · ')}</span></>}
        </motion.div>
        <motion.div className="hero-buttons" variants={fadeUp(0.38)}>
          <button type="button" className="btn-play" onClick={handleHeroPlay}>
            <Play size={18} fill="white" />
            {resumeEntry?.season ? `RESUME S${resumeEntry.season} E${resumeEntry.episode || 1}` : 'PLAY NOW'}
          </button>
          <button type="button" className="btn-info" onClick={() => setSelectedTitle(item)}>
            <Info size={18} /> MORE INFO
          </button>
          <button
            type="button"
            className={`btn-info${inList ? ' active' : ''}`}
            aria-pressed={inList}
            onClick={() => toggleMyList(item)}
          >
            {inList ? <Check size={18} /> : <Plus size={18} />}
            {inList ? 'IN MY LIST' : 'MY LIST'}
          </button>
        </motion.div>
      </motion.div>

      {featured.length > 1 && (
        <div className="hero-dots" role="tablist" aria-label="Featured slides">
          {featured.map((f, i) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={i === safeIdx}
              aria-label={`Show featured title ${i + 1}: ${f.title}`}
              className={`hero-dot ${i === safeIdx ? 'active' : ''}`}
              onClick={() => setIdx(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
});

const ContinueWatchingCard = memo(function ContinueWatchingCard({ item, onPlay, onInfo, onRemove }) {
  const [imgError, setImgError] = useState(false);
  const pos = item._playbackPos;
  const progressPct = pos?.progress ? Math.min(100, Math.max(2, pos.progress)) : 0;
  const remaining = formatRemaining(pos);
  const imgSrc = item.thumbnail || item.backdrop || item.poster;
  const hasEp = item.type === 'tv' && item._season;

  const handleKeyDown = (e) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPlay(item);
    }
  };

  return (
    <div
      className="cw-card"
      role="button"
      tabIndex={0}
      aria-label={`Resume ${item.title}${hasEp ? `, Season ${item._season} Episode ${item._episode || 1}` : ''}`}
      onClick={() => onPlay(item)}
      onKeyDown={handleKeyDown}
    >
      <div className="cw-thumb">
        {imgSrc && !imgError ? (
          <img
            src={imgSrc}
            alt={item.title}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="poster-fallback" style={{ aspectRatio: '16/9' }}>
            {item.type === 'tv' ? <Tv size={26} /> : <Film size={26} />}
            <span className="poster-fallback-title">{item.title}</span>
          </div>
        )}

        <div className="cw-play-badge" aria-hidden="true">
          <Play size={18} fill="white" color="white" />
        </div>

        {hasEp && (
          <div className="cw-ep-badge">S{item._season} E{item._episode || 1}</div>
        )}

        {progressPct > 0 && (
          <div className="cw-progress-track" aria-label={`${Math.round(progressPct)}% watched`}>
            <div className="cw-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      <div className="cw-meta">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{
            fontSize: 13, fontWeight: 600, color: 'var(--text-primary)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {item.title}
          </div>
          <div style={{
            fontSize: 11, color: 'var(--text-muted)', marginTop: 2,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {hasEp ? `S${item._season} E${item._episode || 1}` : 'Movie'}
            {remaining ? ` · ${remaining}` : ' · Resume'}
          </div>
        </div>

        <div className="cw-actions">
          <button
            type="button"
            className="cw-action-btn"
            aria-label={`More info about ${item.title}`}
            title="Details"
            onClick={e => { e.stopPropagation(); onInfo(item); }}
          >
            <Info size={14} />
          </button>
          <button
            type="button"
            className="cw-action-btn"
            aria-label={`Remove ${item.title} from Continue Watching`}
            title="Remove"
            onClick={e => { e.stopPropagation(); onRemove(item.id); }}
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
});

const ContinueWatchingRow = memo(function ContinueWatchingRow({ items, onSeeAll }) {
  const { playTitle, setSelectedTitle, removeFromHistory } = useContext(AppContext);
  const ref = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const handlePlayItem = useCallback((item) => {
    playTitle(item, item._season || 1, item._episode || 1);
  }, [playTitle]);

  const handleInfoItem = useCallback((item) => {
    setSelectedTitle(item);
  }, [setSelectedTitle]);

  const handleRemoveItem = useCallback((id) => {
    removeFromHistory(id);
  }, [removeFromHistory]);

  const updateScrollState = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    updateScrollState();
    el.addEventListener('scroll', updateScrollState, { passive: true });
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScrollState);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', updateScrollState);
      if (ro) ro.disconnect();
    };
  }, [items, updateScrollState]);

  const scroll = useCallback((dir) => {
    const el = ref.current;
    if (!el) return;
    const distance = Math.max(320, Math.floor(el.clientWidth * 0.78));
    el.scrollBy({ left: dir * distance, behavior: 'smooth' });
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <section className="content-row" aria-label="Continue Watching">
      <div className="row-header">
        <h2 className="row-title">
          <RowIcon Icon={PlayCircle} color="var(--accent-green)" /> Continue Watching
        </h2>
        <button type="button" className="row-see-all" onClick={onSeeAll}>
          See All →
        </button>
      </div>
      <div className="row-carousel-wrap">
        {canLeft && (
          <button
            type="button"
            className="row-arrow left"
            aria-label="Scroll Continue Watching left"
            onClick={() => scroll(-1)}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        <div className="row-scroll-container no-scrollbar" ref={ref}>
          {items.map((item, i) => (
            <div key={`${item.id}-${i}`} className="card-animate" style={{ animationDelay: `${Math.min(i * 25, 250)}ms` }}>
              <ContinueWatchingCard
                item={item}
                onPlay={handlePlayItem}
                onInfo={handleInfoItem}
                onRemove={handleRemoveItem}
              />
            </div>
          ))}
        </div>
        {canRight && (
          <button
            type="button"
            className="row-arrow right"
            aria-label="Scroll Continue Watching right"
            onClick={() => scroll(1)}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </section>
  );
});

const QUICK_CATEGORIES = [
  { key: 'movies', label: 'Movies' },
  { key: 'shows', label: 'TV Shows' },
  { key: 'series', label: 'Series' },
  { key: 'filipino', label: 'Filipino' },
  { key: 'kdrama', label: 'K-Drama' },
  { key: 'anime', label: 'Anime' },
];

export default function HomeView() {
  const { catalog, watchHistory, allTitles, loading, setCurrentView, setMyListTab, playbackSyncVersion } = useContext(AppContext);

  const featured = useMemo(
    () => (catalog.trending || []).filter(t => t.featured && t.backdrop),
    [catalog.trending]
  );
  const hasHero = loading || featured.length > 0;

  // Build memoized continue watching items (deduped by ID, O(1) lookup + cached playback position)
  const continueItems = useMemo(() => {
    if (!watchHistory || watchHistory.length === 0) return [];
    const titleMap = new Map();
    for (const t of allTitles) {
      titleMap.set(t.tmdbId || t.id, t);
    }
    const items = [];
    const seen = new Set();
    for (const h of watchHistory) {
      if (!seen.has(h.id)) {
        seen.add(h.id);
        const full = titleMap.get(h.id);
        items.push({
          ...(full || {}),
          id: h.id,
          tmdbId: h.id,
          type: h.type,
          title: h.title,
          poster: full?.poster || h.poster,
          backdrop: full?.backdrop || h.backdrop,
          thumbnail: full?.thumbnail || h.backdrop,
          _season: h.season,
          _episode: h.episode,
          _playbackPos: getPlaybackPosition({
            mediaId: h.id,
            type: h.type,
            season: h.season || 1,
            episode: h.episode || 1,
          }),
        });
      }
      if (items.length >= 20) break;
    }
    return items;
  }, [watchHistory, allTitles, playbackSyncVersion]);

  const handleContinueSeeAll = useCallback(() => {
    setMyListTab?.('continue');
    setCurrentView('mylist');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [setMyListTab, setCurrentView]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      {loading ? <HeroSkeleton /> : <HeroSection featured={featured} />}

      {/* Mobile & Tablet quick category strip */}
      <div className="mobile-category-strip no-scrollbar" aria-label="Categories">
        {QUICK_CATEGORIES.map(c => (
          <button
            key={c.key}
            type="button"
            className="category-chip"
            onClick={() => { setCurrentView(c.key); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className={`home-rows-wrap${!hasHero ? ' home-rows-wrap--no-hero' : ''}`}>
        {loading ? (
          <>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </>
        ) : (
          <>
            {continueItems.length > 0 && (
              <ContinueWatchingRow
                items={continueItems}
                onSeeAll={handleContinueSeeAll}
              />
            )}
            <ContentRow title="Trending Now" items={catalog.trending} icon={<RowIcon Icon={TrendingUp} />} category="movie" ranked />
            <ContentRow title="Popular Movies" items={catalog.popularMovies} icon={<RowIcon Icon={Film} />} category="movie" />
            <ContentRow title="Popular TV Shows" items={catalog.popularTV} icon={<RowIcon Icon={Tv} />} category="tv" />
            <ContentRow title="Top Rated Movies" items={catalog.topRatedMovies} icon={<RowIcon Icon={Star} color="var(--accent-gold)" />} category="movie" />
            <ContentRow title="Now Playing" items={catalog.nowPlaying} icon={<RowIcon Icon={PlayCircle} />} category="movie" />
            <ContentRow title="Filipino Media" items={catalog.filipinoMedia} icon={<RowIcon Icon={Globe} color="#f5c518" />} category="tv" targetView="filipino" />
            <ContentRow title="K-Dramas" items={catalog.kdrama} icon={<RowIcon Icon={Heart} color="#ff4b4b" />} category="tv" targetView="kdrama" />
            <ContentRow title="Anime" items={catalog.anime} icon={<RowIcon Icon={Zap} color="#fbc531" />} category="tv" targetView="anime" />
            <ContentRow title="Top Rated TV" items={catalog.topRatedTV} icon={<RowIcon Icon={Trophy} color="var(--accent-gold)" />} category="tv" />
            <ContentRow title="Action Movies" items={catalog.actionMovies} icon={<RowIcon Icon={Zap} color="#ff6b35" />} category="movie" />
            <ContentRow title="Sci-Fi" items={catalog.sciFiMovies} icon={<RowIcon Icon={Rocket} color="#4facfe" />} category="movie" />
            <ContentRow title="Comedy" items={catalog.comedyMovies} icon={<RowIcon Icon={Laugh} color="#46d369" />} category="movie" />
            <ContentRow title="Horror" items={catalog.horrorMovies} icon={<RowIcon Icon={Skull} color="#9b59b6" />} category="movie" />
            <ContentRow title="Upcoming" items={catalog.upcoming} icon={<RowIcon Icon={CalendarDays} />} category="movie" />
            <ContentRow title="Airing Today" items={catalog.airingToday} icon={<RowIcon Icon={Radio} color="#4facfe" />} landscape category="tv" />
          </>
        )}
      </div>
    </motion.div>
  );
}

import React, { useContext, useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Play, Info, TrendingUp, Film, Tv, Star, PlayCircle, Trophy,
  Zap, Rocket, Laugh, Skull, CalendarDays, Radio, Globe, Heart,
} from 'lucide-react';
import { AppContext } from '../App.jsx';
import ContentRow, { SkeletonRow } from './ContentRow.jsx';

const RowIcon = ({ Icon, color = 'var(--accent-primary)' }) => (
  <span style={{
    width: 26, height: 26, borderRadius: 7,
    background: 'rgba(255,255,255,0.06)',
    border: '1px solid rgba(255,255,255,0.08)',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  }}>
    <Icon size={14} color={color} />
  </span>
);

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

function HeroSection() {
  const { catalog, setSelectedTitle, playTitle } = useContext(AppContext);
  const featured = catalog.trending.filter(t => t.featured && t.backdrop);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const item = featured[idx] || featured[0];

  useEffect(() => {
    if (featured.length <= 1 || paused) return;
    const timer = setInterval(() => setIdx(i => (i + 1) % featured.length), 8000);
    return () => clearInterval(timer);
  }, [featured.length, paused]);

  if (!item) return null;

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
    >
      {featured.map((f, i) => (
        <div
          key={f.id}
          className="hero-bg"
          style={{ backgroundImage: `url(${f.backdrop})`, opacity: i === idx ? 1 : 0 }}
        />
      ))}
      <div className="hero-overlay" />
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
          <button type="button" className="btn-play" onClick={() => playTitle(item)}>
            <Play size={18} fill="white" /> PLAY NOW
          </button>
          <button type="button" className="btn-info" onClick={() => setSelectedTitle(item)}>
            <Info size={18} /> MORE INFO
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
              aria-selected={i === idx}
              aria-label={`Show featured title ${i + 1}: ${f.title}`}
              className={`hero-dot ${i === idx ? 'active' : ''}`}
              onClick={() => setIdx(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

const QUICK_CATEGORIES = [
  { key: 'movies', label: 'Movies' },
  { key: 'shows', label: 'TV Shows' },
  { key: 'series', label: 'Series' },
  { key: 'filipino', label: 'Filipino' },
  { key: 'kdrama', label: 'K-Drama' },
  { key: 'anime', label: 'Anime' },
];

export default function HomeView() {
  const { catalog, watchHistory, allTitles, loading, setCurrentView } = useContext(AppContext);

  // Build continue watching items from history (deduped by ID, preserving season/episode)
  const continueItems = [];
  const seen = new Set();
  for (const h of (watchHistory || [])) {
    if (!seen.has(h.id)) {
      seen.add(h.id);
      const full = allTitles.find(t => (t.tmdbId || t.id) === h.id);
      continueItems.push({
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
      });
    }
    if (continueItems.length >= 20) break;
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      {loading ? <HeroSkeleton /> : <HeroSection />}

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

      <div className="home-rows-wrap">
        {loading ? (
          <>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </>
        ) : (
          <>
            {continueItems.length > 0 && (
              <ContentRow
                title="Continue Watching"
                items={continueItems}
                icon={<RowIcon Icon={PlayCircle} color="var(--accent-green)" />}
                targetView="mylist"
              />
            )}
            <ContentRow title="Trending Now" items={catalog.trending} icon={<RowIcon Icon={TrendingUp} />} category="movie" />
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

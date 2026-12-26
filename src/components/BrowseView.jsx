import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Film, RotateCcw } from 'lucide-react';
import { TitleCard } from './ContentRow.jsx';
import { discoverMedia, REVERSE_GENRE_MAP } from '../tmdb.js';

const TYPE_LABELS = {
  movies: 'Movies',
  shows: 'TV Shows',
  series: 'Series',
  filipino: 'Filipino Media',
  kdrama: 'K-Dramas',
  anime: 'Anime',
};

export default function BrowseView({ type }) {
  const [genre, setGenre] = useState('All');
  const [sort, setSort] = useState('popularity');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);

  const observerTarget = useRef(null);
  const requestIdRef = useRef(0);

  const fetchData = useCallback(async (pageNum, reset = false) => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const genreId = genre === 'All' ? '' : REVERSE_GENRE_MAP[genre] || '';
      const newItems = await discoverMedia(type, pageNum, genreId, sort);
      if (reqId !== requestIdRef.current) return;

      if (!newItems || newItems.length === 0) {
        if (reset) setItems([]);
        setHasMore(false);
      } else {
        setItems(prev => {
          const combined = reset ? newItems : [...prev, ...newItems];
          const unique = [];
          const seen = new Set();
          for (const item of combined) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              unique.push(item);
            }
          }
          return unique;
        });
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      console.error(err);
      if (reset) setItems([]);
      setHasMore(false);
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [type, genre, sort]);

  // Initial load & when filters change
  useEffect(() => {
    setItems([]);
    setPage(1);
    setHasMore(true);
    fetchData(1, true);
  }, [fetchData]);

  // Infinite Scroll Observer
  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0].isIntersecting && hasMore && !loading && items.length > 0) {
          const nextPage = page + 1;
          setPage(nextPage);
          fetchData(nextPage, false);
        }
      },
      { rootMargin: '400px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [page, hasMore, loading, items.length, fetchData]);

  const heroItem = items.find(i => i.backdrop) || items[0];
  const label = TYPE_LABELS[type] || 'Media';
  const allGenres = ['All', ...Object.keys(REVERSE_GENRE_MAP).sort()];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      {/* Always render hero header immediately so there is zero layout shift */}
      <div className="section-hero-short">
        {heroItem?.backdrop && (
          <div className="hero-bg" style={{ backgroundImage: `url(${heroItem.backdrop})`, opacity: 0.7 }} />
        )}
        <div className="hero-overlay" />
        <div style={{ position: 'relative', zIndex: 10 }}>
          <h1 className="hero-title" style={{ fontSize: 'clamp(36px, 5.5vw, 68px)', marginTop: 0 }}>{label}</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 15, marginTop: 6 }}>
            Explore limitless {label.toLowerCase()}
          </p>
        </div>
      </div>

      <div className="filter-bar no-scrollbar">
        <select
          className="filter-select"
          aria-label="Filter by genre"
          value={genre}
          onChange={e => setGenre(e.target.value)}
        >
          {allGenres.map(g => <option key={g} value={g}>{g === 'All' ? 'All Genres' : g}</option>)}
        </select>

        <select
          className="filter-select"
          aria-label="Sort titles"
          value={sort}
          onChange={e => setSort(e.target.value)}
        >
          <option value="popularity">Most Popular</option>
          <option value="score">Top Rated</option>
          <option value="year">Newest</option>
        </select>

        {genre !== 'All' && (
          <button
            type="button"
            className="filter-pill"
            onClick={() => setGenre('All')}
          >
            {genre} <span aria-hidden="true">✕</span>
          </button>
        )}
      </div>

      <div style={{ padding: '24px 0 40px' }}>
        {loading && items.length === 0 ? (
          <div className="browse-grid" aria-label="Loading titles">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ width: '100%', aspectRatio: '2/3' }} />
            ))}
          </div>
        ) : !loading && items.length === 0 ? (
          <div className="empty-state">
            <Film size={44} className="empty-icon" />
            <div className="empty-title">No titles found</div>
            <div className="empty-sub">
              Try picking a different genre or resetting your filters.
            </div>
            {(genre !== 'All' || sort !== 'popularity') && (
              <button
                type="button"
                className="btn-info"
                onClick={() => { setGenre('All'); setSort('popularity'); }}
              >
                <RotateCcw size={15} /> RESET FILTERS
              </button>
            )}
          </div>
        ) : (
          <div className="browse-grid">
            {items.map((item, i) => (
              <div key={item.id} className="card-animate" style={{ animationDelay: `${Math.min((i % 20) * 18, 320)}ms` }}>
                <TitleCard item={item} />
              </div>
            ))}
          </div>
        )}

        {/* Infinite Scroll Anchor */}
        <div
          ref={observerTarget}
          style={{ height: 48, width: '100%', marginTop: 24, display: 'flex', justifyContent: 'center', alignItems: 'center' }}
        >
          {loading && items.length > 0 && (
            <div style={{
              width: 26, height: 26, border: '2px solid var(--accent-primary)',
              borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite',
            }} />
          )}
          {!hasMore && items.length > 0 && (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>You've reached the end</div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

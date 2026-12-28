import React, { useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Search, X, Play, Plus, Check, Film, Tv, Clock, TrendingUp,
  AlertCircle, RotateCcw,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { AppContext } from '../App.jsx';
import { searchMulti } from '../tmdb.js';

const RECENT_KEY = 'nova-recent-searches';
const MAX_RECENT = 6;

function loadRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(s => typeof s === 'string' && s.trim()).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function persistRecentSearches(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {}
}

export default function SearchOverlay() {
  const {
    searchOpen,
    setSearchOpen,
    catalog,
    setSelectedTitle,
    playTitle,
    playDirectStream,
    myList,
    toggleMyList,
    userSettings,
    watchHistory,
    recentSearches: ctxRecentSearches,
    addRecentSearch: ctxAddRecentSearch,
    removeRecentSearch: ctxRemoveRecentSearch,
    clearRecentSearches: ctxClearRecentSearches,
  } = useContext(AppContext);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [mediaFilter, setMediaFilter] = useState('all'); // 'all' | 'movie' | 'tv'
  const [activeIdx, setActiveIdx] = useState(-1);
  const [localRecentSearches, setLocalRecentSearches] = useState(loadRecentSearches);
  const [retryNonce, setRetryNonce] = useState(0);

  const recentSearches = Array.isArray(ctxRecentSearches) ? ctxRecentSearches : localRecentSearches;

  const inputRef = useRef(null);
  const debounceRef = useRef(null);
  const requestIdRef = useRef(0);
  const rowRefs = useRef([]);

  const includeAdult = Boolean(userSettings?.matureContent);
  const trimmed = query.trim();
  const isDirectStreamUrl = /^https:\/\/[^\s]+$/i.test(trimmed);

  // Focus input on open, reset transient search state on close
  useEffect(() => {
    if (searchOpen) {
      if (!Array.isArray(ctxRecentSearches)) {
        setLocalRecentSearches(loadRecentSearches());
      }
      setActiveIdx(-1);
      // Focus immediately and on next frame for reliable desktop & mobile focus
      inputRef.current?.focus();
      const raf = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(raf);
    } else {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      requestIdRef.current += 1;
      setQuery('');
      setResults([]);
      setLoading(false);
      setError(null);
      setHasSearched(false);
      setMediaFilter('all');
      setActiveIdx(-1);
    }
  }, [searchOpen]);

  // Debounced search (220ms) with race-condition guard
  useEffect(() => {
    if (!searchOpen) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (trimmed.length < 2 || isDirectStreamUrl) {
      requestIdRef.current += 1;
      setResults([]);
      setLoading(false);
      setError(null);
      setHasSearched(false);
      setActiveIdx(-1);
      return;
    }

    setLoading(true);
    setError(null);
    const reqId = ++requestIdRef.current;

    debounceRef.current = setTimeout(async () => {
      try {
        const data = await searchMulti(trimmed, includeAdult);
        if (reqId !== requestIdRef.current) return;
        setResults(Array.isArray(data) ? data : []);
        setHasSearched(true);
        setActiveIdx(-1);
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setResults([]);
        setHasSearched(true);
        setError(err?.message || 'Unable to reach search right now. Check your connection and try again.');
      } finally {
        if (reqId === requestIdRef.current) setLoading(false);
      }
    }, 220);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [trimmed, includeAdult, searchOpen, retryNonce]);

  const counts = useMemo(() => {
    let movie = 0;
    let tv = 0;
    for (const item of results) {
      if (item.type === 'tv') tv += 1;
      else movie += 1;
    }
    return { all: results.length, movie, tv };
  }, [results]);

  const filteredResults = useMemo(() => {
    if (mediaFilter === 'all') return results;
    return results.filter(item => item.type === mediaFilter);
  }, [results, mediaFilter]);

  // Reset highlight when filter changes
  useEffect(() => {
    setActiveIdx(-1);
  }, [mediaFilter]);

  const trendingItems = useMemo(() => {
    return (catalog?.trending || []).slice(0, 6);
  }, [catalog]);

  const saveRecentSearch = useCallback((term) => {
    const clean = (term || '').trim();
    if (clean.length < 2) return;
    if (ctxAddRecentSearch) {
      ctxAddRecentSearch(clean);
      return;
    }
    setLocalRecentSearches(prev => {
      const next = [clean, ...prev.filter(s => s.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENT);
      persistRecentSearches(next);
      return next;
    });
  }, [ctxAddRecentSearch]);

  const removeRecentSearch = useCallback((term) => {
    if (ctxRemoveRecentSearch) {
      ctxRemoveRecentSearch(term);
      return;
    }
    setLocalRecentSearches(prev => {
      const next = prev.filter(s => s !== term);
      persistRecentSearches(next);
      return next;
    });
  }, [ctxRemoveRecentSearch]);

  const clearRecentSearches = useCallback(() => {
    if (ctxClearRecentSearches) {
      ctxClearRecentSearches();
      return;
    }
    setLocalRecentSearches([]);
    persistRecentSearches([]);
  }, [ctxClearRecentSearches]);

  const closeOverlay = useCallback(() => {
    setSearchOpen(false);
  }, [setSearchOpen]);

  const handleSelectItem = useCallback((item, saveTerm = true) => {
    if (!item) return;
    if (saveTerm && trimmed.length >= 2) saveRecentSearch(trimmed);
    setSelectedTitle(item);
    closeOverlay();
  }, [trimmed, saveRecentSearch, setSelectedTitle, closeOverlay]);

  const handlePlayItem = useCallback((item, saveTerm = true) => {
    if (!item) return;
    if (saveTerm && trimmed.length >= 2) saveRecentSearch(trimmed);
    const itemId = item.tmdbId || item.id;
    let season = 1;
    let episode = 1;
    if (item.type === 'tv' && Array.isArray(watchHistory)) {
      const hist = watchHistory.find(h => (h.id === itemId) && h.type === 'tv');
      if (hist) {
        season = hist.season || 1;
        episode = hist.episode || 1;
      }
    }
    playTitle(item, season, episode);
    closeOverlay();
  }, [trimmed, saveRecentSearch, watchHistory, playTitle, closeOverlay]);

  // Scroll active result row into view
  useEffect(() => {
    if (activeIdx >= 0 && rowRefs.current[activeIdx]) {
      rowRefs.current[activeIdx].scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx]);

  // Global Escape + keyboard navigation while overlay is open
  useEffect(() => {
    if (!searchOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeOverlay();
        return;
      }
      if (e.key === 'Enter' && isDirectStreamUrl && playDirectStream) {
        e.preventDefault();
        playDirectStream(trimmed, 'Direct Stream');
        return;
      }
      if (filteredResults.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx(prev => (prev + 1) % filteredResults.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx(prev => (prev <= 0 ? filteredResults.length - 1 : prev - 1));
      } else if (e.key === 'Enter') {
        // Let explicit buttons handle their own Enter key
        const tag = e.target?.tagName;
        if (tag === 'BUTTON') return;
        const target = activeIdx >= 0 ? filteredResults[activeIdx] : filteredResults[0];
        if (!target) return;
        e.preventDefault();
        if (e.shiftKey) {
          handlePlayItem(target);
        } else {
          handleSelectItem(target);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, filteredResults, activeIdx, closeOverlay, handlePlayItem, handleSelectItem, isDirectStreamUrl, trimmed, playDirectStream]);

  const isZeroQuery = trimmed.length < 2;
  const showFilterChips = !isZeroQuery && results.length > 0;

  return (
    <AnimatePresence>
      {searchOpen && (
        <motion.div
          className="search-overlay-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Search NOVA Streams"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) closeOverlay();
          }}
        >
          <motion.div
            className="search-modal"
            initial={{ opacity: 0, y: -14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
          >
            {/* Header / Sticky Search Input */}
            <div className="search-modal-header">
              <div className="search-input-wrap">
                <Search size={18} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                <input
                  ref={inputRef}
                  type="search"
                  className="search-modal-input"
                  placeholder="Search movies, TV shows, anime..."
                  aria-label="Search movies and TV shows"
                  autoFocus
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    className="search-clear-btn"
                    aria-label="Clear search query"
                    onClick={() => {
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="search-cancel-btn"
                onClick={closeOverlay}
              >
                Cancel
              </button>
            </div>

            {/* Client-side Media Type Filter Chips */}
            {showFilterChips && (
              <div className="search-filter-chips" role="tablist" aria-label="Filter results by type">
                {[
                  { key: 'all', label: 'All', count: counts.all },
                  { key: 'movie', label: 'Movies', count: counts.movie },
                  { key: 'tv', label: 'TV Shows', count: counts.tv },
                ].map(chip => (
                  <button
                    key={chip.key}
                    type="button"
                    role="tab"
                    aria-selected={mediaFilter === chip.key}
                    className="search-chip"
                    data-active={mediaFilter === chip.key ? 'true' : 'false'}
                    onClick={() => setMediaFilter(chip.key)}
                  >
                    <span>{chip.label}</span>
                    <span style={{ opacity: 0.72, fontSize: '0.85em' }}>{chip.count}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Modal Body */}
            <div className="search-modal-body">
              {/* Direct Stream URL Play Card */}
              {isDirectStreamUrl && playDirectStream && (
                <div style={{ padding: '14px 16px' }}>
                  <button
                    type="button"
                    className="search-result-row"
                    data-active="true"
                    onClick={() => playDirectStream(trimmed, 'Direct Stream')}
                    style={{ width: '100%', textAlign: 'left' }}
                  >
                    <div
                      className="search-result-poster"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'var(--accent-soft)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      <Play size={22} fill="currentColor" />
                    </div>
                    <div className="search-result-info">
                      <div style={{ fontWeight: 600, fontSize: 15, color: '#fff' }}>
                        Play Direct Stream in NOVA Player
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 460 }}>
                        {trimmed}
                      </div>
                      <div style={{ fontSize: 11, color: '#46d369', marginTop: 4 }}>
                        HLS / MP4 Proxy · Ad-Free · Press Enter to play
                      </div>
                    </div>
                  </button>
                </div>
              )}

              {/* Zero-Query Discovery State */}
              {!isDirectStreamUrl && isZeroQuery && (
                <>
                  {recentSearches.length > 0 && (
                    <section aria-label="Recent searches" style={{ marginBottom: 20 }}>
                      <div className="search-section-header">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Clock size={14} aria-hidden="true" />
                          Recent Searches
                        </span>
                        <button
                          type="button"
                          onClick={clearRecentSearches}
                          style={{
                            background: 'none', border: 'none', cursor: 'pointer',
                            color: 'var(--text-muted)', fontSize: 12, fontWeight: 500, padding: '2px 4px',
                          }}
                        >
                          Clear all
                        </button>
                      </div>
                      <div className="search-recent-chips">
                        {recentSearches.map(term => (
                          <div key={term} className="search-recent-chip">
                            <button
                              type="button"
                              onClick={() => {
                                setQuery(term);
                                inputRef.current?.focus();
                              }}
                              style={{
                                background: 'none', border: 'none', color: 'inherit',
                                cursor: 'pointer', padding: 0, font: 'inherit',
                              }}
                            >
                              {term}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove "${term}" from recent searches`}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeRecentSearch(term);
                              }}
                              style={{
                                background: 'none', border: 'none', color: 'var(--text-muted)',
                                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', padding: 2,
                              }}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {trendingItems.length > 0 && (
                    <section aria-label="Trending now">
                      <div className="search-section-header">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <TrendingUp size={14} aria-hidden="true" />
                          Trending Now
                        </span>
                      </div>
                      <div className="search-trending-grid">
                        {trendingItems.map(item => (
                          <button
                            key={`${item.type}-${item.id}`}
                            type="button"
                            className="search-trending-card"
                            onClick={() => handleSelectItem(item, false)}
                          >
                            {item.poster ? (
                              <img src={item.poster} alt={item.title} loading="lazy" />
                            ) : (
                              <div
                                style={{
                                  width: '100%', aspectRatio: '2 / 3', background: 'var(--bg-elevated)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  color: 'var(--text-muted)',
                                }}
                              >
                                {item.type === 'tv' ? <Tv size={22} /> : <Film size={22} />}
                              </div>
                            )}
                            <div style={{ padding: '6px 4px 2px', textAlign: 'left', width: '100%', minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 12, fontWeight: 600, color: 'var(--text-primary)',
                                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                                }}
                              >
                                {item.title}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span>{item.type === 'tv' ? 'TV' : 'Movie'}</span>
                                {item.year ? <span>· {item.year}</span> : null}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}

              {/* Loading Skeleton State */}
              {!isZeroQuery && loading && filteredResults.length === 0 && (
                <div className="search-result-list" aria-busy="true" aria-label="Loading search results">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="search-skeleton-row" />
                  ))}
                </div>
              )}

              {/* Network / API Error State */}
              {!isZeroQuery && !loading && error && (
                <div className="search-empty-state" role="alert">
                  <AlertCircle size={28} style={{ color: 'var(--accent-primary)', marginBottom: 8 }} aria-hidden="true" />
                  <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                    Search failed
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 14px', maxWidth: 340 }}>
                    {error}
                  </p>
                  <button
                    type="button"
                    className="search-chip"
                    data-active="true"
                    onClick={() => setRetryNonce(n => n + 1)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Try again
                  </button>
                </div>
              )}

              {/* Empty State */}
              {!isZeroQuery && !loading && !error && hasSearched && filteredResults.length === 0 && (
                <div className="search-empty-state">
                  <Search size={28} style={{ color: 'var(--text-muted)', marginBottom: 8 }} aria-hidden="true" />
                  <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                    {results.length > 0 && mediaFilter !== 'all'
                      ? `No ${mediaFilter === 'movie' ? 'movies' : 'TV shows'} found for "${trimmed}"`
                      : `No results found for "${trimmed}"`}
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 16px' }}>
                    {results.length > 0 && mediaFilter !== 'all'
                      ? 'Try switching back to All results.'
                      : 'Check your spelling or explore trending titles below.'}
                  </p>

                  {results.length > 0 && mediaFilter !== 'all' ? (
                    <button
                      type="button"
                      className="search-chip"
                      data-active="true"
                      onClick={() => setMediaFilter('all')}
                    >
                      Show all ({counts.all})
                    </button>
                  ) : trendingItems.length > 0 ? (
                    <div className="search-recent-chips" style={{ justifyContent: 'center' }}>
                      {trendingItems.map(item => (
                        <button
                          key={`fallback-${item.type}-${item.id}`}
                          type="button"
                          className="search-recent-chip"
                          onClick={() => handleSelectItem(item, false)}
                        >
                          <TrendingUp size={12} aria-hidden="true" />
                          <span>{item.title}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Rich Result Rows */}
              {!isZeroQuery && !error && filteredResults.length > 0 && (
                <div className="search-result-list" role="listbox" aria-label="Search results">
                  {filteredResults.map((item, idx) => {
                    const itemId = item.tmdbId || item.id;
                    const inList = Array.isArray(myList) && myList.includes(itemId);
                    const isActive = idx === activeIdx;

                    return (
                      <div
                        key={`${item.type}-${itemId}`}
                        ref={(el) => { rowRefs.current[idx] = el; }}
                        role="option"
                        tabIndex={-1}
                        aria-selected={isActive}
                        className="search-result-row"
                        data-active={isActive ? 'true' : 'false'}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={() => handleSelectItem(item)}
                      >
                        {item.poster ? (
                          <img
                            src={item.poster}
                            alt=""
                            className="search-result-poster"
                            loading="lazy"
                          />
                        ) : (
                          <div
                            className="search-result-poster"
                            style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              background: 'var(--bg-elevated)', color: 'var(--text-muted)',
                            }}
                          >
                            {item.type === 'tv' ? <Tv size={18} /> : <Film size={18} />}
                          </div>
                        )}

                        <div className="search-result-info">
                          <div
                            style={{
                              fontSize: 15, fontWeight: 600, color: 'var(--text-primary)',
                              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                            }}
                          >
                            {item.title}
                          </div>

                          <div
                            style={{
                              display: 'flex', alignItems: 'center', flexWrap: 'wrap',
                              gap: 6, marginTop: 4, fontSize: 12, color: 'var(--text-secondary)',
                            }}
                          >
                            <span className={item.type === 'tv' ? 'search-badge-tv' : 'search-badge-movie'}>
                              {item.type === 'tv' ? 'TV' : 'MOVIE'}
                            </span>
                            {item.year && <span>{item.year}</span>}
                            {item.score > 0 && (
                              <span style={{ color: '#f5c518', fontWeight: 600 }}>
                                ★ {item.score}
                              </span>
                            )}
                          </div>

                          {item.description && (
                            <p
                              style={{
                                margin: '5px 0 0', fontSize: 12, color: 'var(--text-muted)',
                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                              }}
                            >
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="search-result-actions">
                          <button
                            type="button"
                            className="search-play-btn"
                            aria-label={`Play ${item.title}`}
                            title="Play now (Shift+Enter)"
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePlayItem(item);
                            }}
                          >
                            <Play size={15} fill="currentColor" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            className="search-list-btn"
                            data-active={inList ? 'true' : 'false'}
                            aria-label={inList ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`}
                            title={inList ? 'In My List' : 'Add to My List'}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleMyList(item);
                            }}
                          >
                            {inList ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

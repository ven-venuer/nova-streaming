import React, { useContext, useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { X, Play, Plus, Check, ThumbsUp, ThumbsDown, Film, Tv, Calendar, Clapperboard } from 'lucide-react';
import { AppContext } from '../App.jsx';
import { fetchMovieDetails, fetchTVDetails, fetchTVSeasonEpisodes, fetchRecommendations, fetchTrailer } from '../tmdb.js';

function isUnaired(airDate) {
  if (!airDate) return false;
  const today = new Date().toISOString().slice(0, 10);
  return airDate > today;
}

export default function DetailModal({ item: propItem }) {
  const {
    selectedTitle, setSelectedTitle, playTitle,
    toggleMyList, myList, reactions, toggleReaction,
    allTitles, watchHistory,
  } = useContext(AppContext);

  const lastItemRef = useRef(propItem || selectedTitle);
  if (propItem || selectedTitle) {
    lastItemRef.current = propItem || selectedTitle;
  }
  const item = propItem || selectedTitle || lastItemRef.current;

  const [tab, setTab] = useState('overview');
  const [details, setDetails] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [heroImgError, setHeroImgError] = useState(false);
  const [trailer, setTrailer] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);

  const panelRef = useRef(null);
  const closeBtnRef = useRef(null);

  const itemId = item?.tmdbId || item?.id;
  const inList = myList.includes(itemId);
  const reaction = reactions?.[itemId] || null;

  // Check if user has a resume point in watchHistory for this title
  const resumeEntry = useMemo(() => {
    if (item.type !== 'tv') return null;
    if (item._season && item._episode) {
      return { season: Number(item._season), episode: Number(item._episode) };
    }
    const found = (watchHistory || []).find(h => h.id === itemId && h.type === 'tv' && h.season && h.episode);
    return found ? { season: Number(found.season), episode: Number(found.episode) } : null;
  }, [item, itemId, watchHistory]);

  // Lock body scroll & handle Escape key
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape') setSelectedTitle(null);
    };
    window.addEventListener('keydown', onKeyDown);

    // Focus close button for keyboard/TV accessibility
    const focusTimer = setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 50);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      clearTimeout(focusTimer);
    };
  }, [setSelectedTitle]);

  // Fetch full details & reset state when switching titles
  useEffect(() => {
    let cancelled = false;
    setLoadingDetails(true);
    setDetails(null);
    setEpisodes([]);
    setTmdbRecs([]);
    setHeroImgError(false);
    setTrailer(null);
    setShowTrailer(false);
    setTab('overview');
    setSelectedSeason(resumeEntry?.season || 1);
    if (panelRef.current) panelRef.current.scrollTop = 0;

    fetchTrailer(itemId, item.type).then(t => {
      if (!cancelled) setTrailer(t);
    }).catch(() => {});

    const fetcher = item.type === 'tv' ? fetchTVDetails : fetchMovieDetails;
    fetcher(itemId)
      .then(d => {
        if (cancelled) return;
        setDetails(d);
        if (d.type === 'tv') {
          const validSeasons = (d.seasonsData || []).filter(s => s.season_number > 0 && s.episode_count > 0);
          if (validSeasons.length > 0) {
            const targetSeason = resumeEntry?.season && validSeasons.some(s => s.season_number === resumeEntry.season)
              ? resumeEntry.season
              : validSeasons[0].season_number;
            setSelectedSeason(targetSeason);
          }
        }
        setLoadingDetails(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => { cancelled = true; };
  }, [itemId, item.type, resumeEntry?.season]);

  // Fetch episodes for active season
  useEffect(() => {
    if (item.type !== 'tv' || tab !== 'episodes') return;
    let cancelled = false;
    setLoadingEpisodes(true);
    setEpisodes([]);

    fetchTVSeasonEpisodes(itemId, selectedSeason)
      .then(eps => {
        if (!cancelled) setEpisodes(eps || []);
      })
      .catch(() => {
        if (!cancelled) setEpisodes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEpisodes(false);
      });

    return () => { cancelled = true; };
  }, [itemId, item.type, tab, selectedSeason]);

  const d = details || item;
  const scoreColor = d.score >= 8.5 ? 'var(--accent-gold)' : d.score >= 7 ? 'var(--accent-green)' : 'var(--text-muted)';

  // Valid seasons from TMDB seasonsData (only real seasons with season_number > 0 and episode_count > 0)
  const validSeasons = useMemo(() => {
    const raw = (d.seasonsData || []).filter(s => s.season_number > 0 && s.episode_count > 0);
    if (raw.length > 0) return raw;
    const count = Math.max(1, d.seasons || 1);
    return Array.from({ length: count }, (_, i) => ({
      season_number: i + 1,
      name: `Season ${i + 1}`,
      episode_count: null,
    }));
  }, [d.seasonsData, d.seasons]);

  const [tmdbRecs, setTmdbRecs] = useState([]);

  // Fetch TMDB recommendations when More Like This tab is active
  useEffect(() => {
    if (tab !== 'more') return;
    let cancelled = false;
    fetchRecommendations(itemId, item.type)
      .then(recs => {
        if (!cancelled && Array.isArray(recs)) setTmdbRecs(recs.slice(0, 12));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [itemId, item.type, tab]);

  // Real "More Like This" recommendations: TMDB recommendations with instant catalog genre-overlap fallback
  const similarTitles = useMemo(() => {
    if (tmdbRecs.length > 0) return tmdbRecs;
    const currentGenres = new Set((d.genreNames?.length ? d.genreNames : (d.genre || [])).map(g => g.toLowerCase()));
    return (allTitles || [])
      .filter(t => t && (t.tmdbId || t.id) !== itemId && t.type === d.type)
      .map(t => {
        const tGenres = (t.genreNames?.length ? t.genreNames : (t.genre || [])).map(g => g.toLowerCase());
        let overlap = 0;
        for (const g of tGenres) {
          if (currentGenres.has(g)) overlap++;
        }
        return { item: t, overlap, score: t.score || 0 };
      })
      .sort((a, b) => (b.overlap - a.overlap) || (b.score - a.score))
      .slice(0, 12)
      .map(x => x.item);
  }, [tmdbRecs, allTitles, d.genre, d.genreNames, d.type, itemId]);

  const heroImage = !heroImgError ? (d.backdrop || d.poster) : null;
  const playSeason = resumeEntry?.season || validSeasons[0]?.season_number || 1;
  const playEpisode = resumeEntry?.episode || 1;

  return (
    <motion.div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={d.title}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={() => setSelectedTitle(null)}
    >
      <motion.div
        ref={panelRef}
        className="modal-panel"
        onClick={e => e.stopPropagation()}
        initial={{ scale: 0.94, y: 28, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.94, y: 28, opacity: 0 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="modal-hero">
          {showTrailer && trailer?.key ? (
            <iframe
              src={`https://www.youtube.com/embed/${trailer.key}?autoplay=1&rel=0&modestbranding=1`}
              title={trailer.name}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                border: 'none',
                zIndex: 4,
                background: '#000',
              }}
            />
          ) : (
            <>
              {heroImage && (
                <img
                  src={heroImage}
                  alt={d.title}
                  onError={() => setHeroImgError(true)}
                />
              )}
              <div className="modal-hero-overlay" />
              <div className="modal-hero-content">
                <h2 className="modal-title">{d.title}</h2>
                <div className="modal-meta">
                  {d.score > 0 && <span style={{ color: scoreColor }}>★ {d.score}</span>}
                  {d.year && <span>{d.year}</span>}
                  {d.type === 'tv' && validSeasons.length > 0 && (
                    <span>{validSeasons.length} Season{validSeasons.length > 1 ? 's' : ''}</span>
                  )}
                  {d.runtime && <span>{d.runtime}m</span>}
                  {d.rating && <span className="rating-badge">{d.rating}</span>}
                </div>
                <div className="modal-buttons">
                  <button
                    type="button"
                    className="btn-play"
                    style={{ padding: '10px 26px', fontSize: 15, minHeight: 42 }}
                    onClick={() => {
                      playTitle(d, playSeason, playEpisode);
                      setSelectedTitle(null);
                    }}
                  >
                    <Play size={16} fill="white" />
                    {resumeEntry ? `RESUME S${resumeEntry.season} E${resumeEntry.episode}` : 'PLAY'}
                  </button>

                  {trailer?.key && (
                    <button
                      type="button"
                      className="btn-info"
                      style={{ padding: '10px 18px', fontSize: 14, minHeight: 42 }}
                      onClick={() => setShowTrailer(true)}
                    >
                      <Clapperboard size={16} />
                      TRAILER
                    </button>
                  )}

                  <button
                    type="button"
                    className={`hover-action-btn ${inList ? 'active-accent' : ''}`}
                    style={{ width: 42, height: 42 }}
                    aria-label={inList ? 'Remove from My List' : 'Add to My List'}
                    title={inList ? 'In My List' : 'Add to My List'}
                    onClick={() => toggleMyList(d)}
                  >
                    {inList ? <Check size={18} /> : <Plus size={18} />}
                  </button>

              <button
                type="button"
                className={`hover-action-btn ${reaction === 'like' ? 'active-green' : ''}`}
                style={{ width: 42, height: 42 }}
                aria-label="Like"
                aria-pressed={reaction === 'like'}
                title="Like"
                onClick={() => toggleReaction(itemId, 'like')}
              >
                <ThumbsUp size={17} />
              </button>

              <button
                type="button"
                className={`hover-action-btn ${reaction === 'dislike' ? 'active-accent' : ''}`}
                style={{ width: 42, height: 42 }}
                aria-label="Dislike"
                aria-pressed={reaction === 'dislike'}
                title="Not for me"
                onClick={() => toggleReaction(itemId, 'dislike')}
              >
                <ThumbsDown size={17} />
              </button>
            </div>
          </div>
            </>
          )}

          <button
            ref={closeBtnRef}
            type="button"
            className="modal-close"
            style={{ zIndex: 10 }}
            aria-label={showTrailer ? 'Close trailer' : 'Close modal'}
            onClick={() => (showTrailer ? setShowTrailer(false) : setSelectedTitle(null))}
          >
            <X size={18} />
          </button>
        </div>

        <div className="tabs" role="tablist">
          {['overview', ...(d.type === 'tv' ? ['episodes'] : []), 'more'].map(t => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`tab ${tab === t ? 'active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t === 'overview' ? 'Overview' : t === 'episodes' ? 'Episodes' : 'More Like This'}
              {tab === t && <motion.div className="tab-indicator" layoutId="modal-tab-indicator" />}
            </button>
          ))}
        </div>

        {loadingDetails ? (
          <div style={{ padding: 28 }}>
            <div className="skeleton" style={{ width: '35%', height: 18, marginBottom: 14 }} />
            <div className="skeleton" style={{ width: '100%', height: 14, marginBottom: 8 }} />
            <div className="skeleton" style={{ width: '88%', height: 14, marginBottom: 8 }} />
            <div className="skeleton" style={{ width: '65%', height: 14 }} />
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <div className="modal-body">
                <div className="modal-left">
                  {d.matchScore > 0 && <div className="hover-match" style={{ fontSize: 13 }}>{d.matchScore}% Match</div>}
                  <p className="modal-desc">{d.description || 'No description available.'}</p>
                  {d.cast && d.cast.length > 0 && (
                    <>
                      <div className="modal-label">Cast</div>
                      <div className="modal-value">{d.cast.join(', ')}</div>
                    </>
                  )}
                  {d.director && (
                    <>
                      <div className="modal-label">{d.type === 'tv' ? 'Creator' : 'Director'}</div>
                      <div className="modal-value">{d.director}</div>
                    </>
                  )}
                </div>
                <div className="modal-right">
                  <div className="modal-label">Genres</div>
                  <div style={{ marginTop: 4 }}>
                    {(d.genreNames?.length ? d.genreNames : (d.genre || [])).map(g => (
                      <span key={g} className="genre-pill" style={{ marginBottom: 4 }}>{g}</span>
                    ))}
                  </div>
                  <div className="modal-label">Language</div>
                  <div className="modal-value">{d.language || 'English'}</div>
                  {d.type === 'tv' && (
                    <>
                      <div className="modal-label">Seasons</div>
                      <div className="modal-value">
                        {validSeasons.length} Season{validSeasons.length > 1 ? 's' : ''}
                        {d.episodes ? ` (${d.episodes} episodes)` : ''}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {tab === 'episodes' && (
              <div style={{ padding: '16px 0 24px' }}>
                <div style={{ padding: '0 28px 16px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label htmlFor="modal-season-select" style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 }}>
                    Season
                  </label>
                  <select
                    id="modal-season-select"
                    className="filter-select"
                    value={selectedSeason}
                    onChange={e => setSelectedSeason(Number(e.target.value))}
                  >
                    {validSeasons.map(s => (
                      <option key={s.season_number} value={s.season_number}>
                        Season {s.season_number}{s.episode_count ? ` (${s.episode_count} eps)` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {loadingEpisodes && (
                  <div style={{ padding: '0 28px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {[1, 2, 3].map(n => (
                      <div key={n} className="skeleton" style={{ width: '100%', height: 92 }} />
                    ))}
                  </div>
                )}

                {!loadingEpisodes && episodes.length === 0 && (
                  <div style={{ padding: '32px 24px', color: 'var(--text-muted)', textAlign: 'center', fontSize: 14 }}>
                    No episodes found for Season {selectedSeason}.
                  </div>
                )}

                {!loadingEpisodes && episodes.map(ep => {
                  const upcoming = isUnaired(ep.airDate);
                  const isCurrent = resumeEntry && resumeEntry.season === selectedSeason && resumeEntry.episode === ep.num;
                  return (
                    <button
                      key={ep.num}
                      type="button"
                      className={`episode-item ${isCurrent ? 'is-current' : ''} ${upcoming ? 'is-upcoming' : ''}`}
                      onClick={() => {
                        playTitle(d, selectedSeason, ep.num);
                        setSelectedTitle(null);
                      }}
                    >
                      <div className="episode-thumb">
                        {ep.thumb ? (
                          <img src={ep.thumb} alt={ep.title} loading="lazy" />
                        ) : (
                          <div style={{
                            width: '100%', height: '100%', display: 'flex',
                            alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)',
                          }}>
                            <Tv size={24} />
                          </div>
                        )}
                        <div className="episode-play-overlay">
                          <Play size={24} fill="white" color="white" />
                        </div>
                      </div>
                      <div className="episode-info">
                        <div className="episode-number">
                          <span>E{ep.num} · {ep.dur}</span>
                          {isCurrent && <span className="episode-badge-watched">Last Watched</span>}
                          {upcoming && (
                            <span className="episode-badge-upcoming">
                              <Calendar size={10} style={{ marginRight: 3, verticalAlign: -1 }} />
                              Upcoming · {ep.airDate}
                            </span>
                          )}
                        </div>
                        <div className="episode-title">{ep.title || `Episode ${ep.num}`}</div>
                        <div className="episode-desc">{ep.desc || 'No episode synopsis available.'}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {tab === 'more' && (
              similarTitles.length > 0 ? (
                <div className="modal-more-grid">
                  {similarTitles.map(sim => (
                    <button
                      key={sim.id}
                      type="button"
                      className="modal-more-card"
                      onClick={() => setSelectedTitle(sim)}
                    >
                      {sim.poster ? (
                        <img src={sim.poster} alt={sim.title} loading="lazy" />
                      ) : (
                        <div className="poster-fallback" style={{ aspectRatio: '2/3' }}>
                          {sim.type === 'tv' ? <Tv size={22} /> : <Film size={22} />}
                          <span className="poster-fallback-title">{sim.title}</span>
                        </div>
                      )}
                      <div style={{ padding: '8px 10px 10px' }}>
                        <div style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {sim.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          {sim.year || '—'}{sim.score > 0 ? ` · ★ ${sim.score}` : ''}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ padding: 36, color: 'var(--text-muted)', textAlign: 'center', fontSize: 14 }}>
                  No similar titles available yet.
                </div>
              )
            )}
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

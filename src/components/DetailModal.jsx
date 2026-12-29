import React, { useContext, useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { X, Play, Plus, Check, ThumbsUp, ThumbsDown, Film, Tv, Calendar, Clapperboard } from 'lucide-react';
import { AppContext } from '../App.jsx';
import {
  fetchMovieDetails,
  fetchTVDetails,
  fetchTVSeasonEpisodes,
  fetchRecommendations,
  fetchTrailer,
  isEpisodeAired,
} from '../tmdb.js';
import { getPlaybackPosition } from '../streaming/playbackState.js';

export default function DetailModal({ item: propItem }) {
  const {
    selectedTitle, setSelectedTitle, playTitle,
    toggleMyList, myList, reactions, toggleReaction,
    allTitles, watchHistory, playbackSyncVersion,
  } = useContext(AppContext);

  const lastItemRef = useRef(propItem || selectedTitle);
  if (propItem || selectedTitle) {
    lastItemRef.current = propItem || selectedTitle;
  }
  const item = propItem || selectedTitle || lastItemRef.current;

  const [tab, setTab] = useState('overview');
  const [details, setDetails] = useState(null);
  const [episodesBySeason, setEpisodesBySeason] = useState({});
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [heroImgError, setHeroImgError] = useState(false);
  const [trailer, setTrailer] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);

  const panelRef = useRef(null);
  const closeBtnRef = useRef(null);
  const fetchedSeasonsRef = useRef(new Set());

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

  const resumeEntryRef = useRef(resumeEntry);
  resumeEntryRef.current = resumeEntry;

  // Warm the NOVA Native resolver while the user browses details, so pressing
  // play starts instantly instead of waiting on extraction + subtitle lookup.
  useEffect(() => {
    if (!itemId || !item?.type) return undefined;
    const params = new URLSearchParams({ tmdbId: String(itemId), type: item.type });
    if (item.type === 'tv') {
      params.set('season', String(resumeEntry?.season || selectedSeason || 1));
      params.set('episode', String(resumeEntry?.episode || 1));
    }
    // Intentionally not aborted on cleanup: the server-side extraction should
    // finish warming the cache even if the user keeps browsing.
    fetch(`/api/stream-source?${params.toString()}`).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, item?.type, selectedSeason, resumeEntry?.season, resumeEntry?.episode]);

  // Focus close button on mount for keyboard/TV accessibility
  useEffect(() => {
    const focusTimer = setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 50);
    return () => clearTimeout(focusTimer);
  }, []);

  // Handle Escape key (closes inline trailer first, then modal)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showTrailer) {
          setShowTrailer(false);
        } else {
          setSelectedTitle(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setSelectedTitle, showTrailer]);

  // Fetch full details (and pre-fetch active TV season episodes in parallel) when switching titles
  useEffect(() => {
    let cancelled = false;
    const initialSeason = resumeEntryRef.current?.season || 1;
    fetchedSeasonsRef.current = new Set();

    setLoadingDetails(true);
    setDetails(null);
    setEpisodesBySeason({});
    setLoadingEpisodes(item.type === 'tv');
    setTmdbRecs([]);
    setHeroImgError(false);
    setTrailer(null);
    setShowTrailer(false);
    setTab('overview');
    setSelectedSeason(initialSeason);
    if (panelRef.current) panelRef.current.scrollTop = 0;

    fetchTrailer(itemId, item.type).then(t => {
      if (!cancelled) setTrailer(t);
    }).catch(() => {});

    const fetchSeasonOnce = (seasonNum) => {
      if (fetchedSeasonsRef.current.has(seasonNum)) return;
      fetchedSeasonsRef.current.add(seasonNum);
      setLoadingEpisodes(true);
      fetchTVSeasonEpisodes(itemId, seasonNum)
        .then(eps => {
          if (cancelled) return;
          setEpisodesBySeason(prev => ({ ...prev, [seasonNum]: eps || [] }));
          setLoadingEpisodes(false);
        })
        .catch(() => {
          if (!cancelled) {
            fetchedSeasonsRef.current.delete(seasonNum);
            setEpisodesBySeason(prev => ({ ...prev, [seasonNum]: [] }));
            setLoadingEpisodes(false);
          }
        });
    };

    if (item.type === 'tv') {
      fetchSeasonOnce(initialSeason);
    }

    const fetcher = item.type === 'tv' ? fetchTVDetails : fetchMovieDetails;
    fetcher(itemId)
      .then(d => {
        if (cancelled) return;
        setDetails(d);
        if (d.type === 'tv') {
          const valid = (d.seasonsData || []).filter(s => s.season_number > 0 && s.episode_count > 0);
          if (valid.length > 0) {
            const preferredSeason = resumeEntryRef.current?.season;
            const targetSeason = preferredSeason && valid.some(s => s.season_number === preferredSeason)
              ? preferredSeason
              : valid[0].season_number;
            if (targetSeason !== initialSeason) {
              setSelectedSeason(targetSeason);
              fetchSeasonOnce(targetSeason);
            }
          }
        }
        setLoadingDetails(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => { cancelled = true; };
  }, [itemId, item.type]);

  // Fetch episodes when user switches to another season not yet fetched
  useEffect(() => {
    if (item.type !== 'tv') return;
    if (episodesBySeason[selectedSeason] || fetchedSeasonsRef.current.has(selectedSeason)) {
      if (episodesBySeason[selectedSeason]) setLoadingEpisodes(false);
      return;
    }
    let cancelled = false;
    fetchedSeasonsRef.current.add(selectedSeason);
    setLoadingEpisodes(true);

    fetchTVSeasonEpisodes(itemId, selectedSeason)
      .then(eps => {
        if (!cancelled) {
          setEpisodesBySeason(prev => ({ ...prev, [selectedSeason]: eps || [] }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          fetchedSeasonsRef.current.delete(selectedSeason);
          setEpisodesBySeason(prev => ({ ...prev, [selectedSeason]: [] }));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingEpisodes(false);
      });

    return () => { cancelled = true; };
  }, [itemId, item.type, selectedSeason, episodesBySeason]);

  const episodes = episodesBySeason[selectedSeason] || [];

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

  // Saved playback position for primary CTA (movie or active TV episode)
  const primaryPlaybackPos = useMemo(() => {
    if (!itemId) return null;
    return getPlaybackPosition({
      mediaId: itemId,
      type: d.type === 'tv' ? 'tv' : 'movie',
      season: d.type === 'tv' ? playSeason : null,
      episode: d.type === 'tv' ? playEpisode : null,
    });
  }, [itemId, d.type, playSeason, playEpisode, playbackSyncVersion]);

  const primaryProgressPct = useMemo(() => {
    if (!primaryPlaybackPos) return 0;
    if (Number.isFinite(primaryPlaybackPos.progress) && primaryPlaybackPos.progress > 0) {
      return Math.min(100, Math.round(primaryPlaybackPos.progress));
    }
    if (primaryPlaybackPos.duration > 0 && primaryPlaybackPos.currentTime > 0) {
      return Math.min(100, Math.round((primaryPlaybackPos.currentTime / primaryPlaybackPos.duration) * 100));
    }
    return 0;
  }, [primaryPlaybackPos]);

  const primaryRemainingLabel = useMemo(() => {
    if (!primaryPlaybackPos) return '';
    if (primaryPlaybackPos.duration > 0 && primaryPlaybackPos.currentTime > 0) {
      const remSec = Math.max(0, primaryPlaybackPos.duration - primaryPlaybackPos.currentTime);
      const remMin = Math.max(1, Math.ceil(remSec / 60));
      return `${remMin}m left`;
    }
    return '';
  }, [primaryPlaybackPos]);

  const primaryCtaLabel = useMemo(() => {
    if (d.type === 'tv') {
      if (resumeEntry) {
        if (primaryRemainingLabel) {
          return `RESUME S${resumeEntry.season} E${resumeEntry.episode} · ${primaryRemainingLabel}`;
        }
        return `RESUME S${resumeEntry.season} E${resumeEntry.episode}`;
      }
      if (primaryPlaybackPos) {
        if (primaryRemainingLabel) return `RESUME S${playSeason} E${playEpisode} · ${primaryRemainingLabel}`;
        return `RESUME S${playSeason} E${playEpisode}`;
      }
      return 'PLAY';
    }
    if (primaryPlaybackPos) {
      if (primaryProgressPct > 0) return `RESUME · ${primaryProgressPct}%`;
      if (primaryRemainingLabel) return `RESUME · ${primaryRemainingLabel}`;
      return 'RESUME';
    }
    return 'PLAY';
  }, [d.type, resumeEntry, primaryPlaybackPos, primaryProgressPct, primaryRemainingLabel, playSeason, playEpisode]);

  // Episode metadata for the Overview "Continue / Up Next" strip (TV only)
  const upNextEpisodeMeta = useMemo(() => {
    if (d.type !== 'tv') return null;
    const seasonEps = episodesBySeason[playSeason];
    if (!Array.isArray(seasonEps) || seasonEps.length === 0) return null;
    const exact = seasonEps.find(ep => ep.num === playEpisode && isEpisodeAired(ep.airDate));
    if (exact) return exact;
    return seasonEps.find(ep => isEpisodeAired(ep.airDate)) || null;
  }, [d.type, episodesBySeason, playSeason, playEpisode]);

  const nextUpEpisodeNum = useMemo(() => {
    if (d.type !== 'tv' || !resumeEntry || resumeEntry.season !== selectedSeason) return null;
    const nextEp = episodes.find(ep => ep.num > resumeEntry.episode && isEpisodeAired(ep.airDate));
    return nextEp ? nextEp.num : null;
  }, [d.type, resumeEntry, selectedSeason, episodes]);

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
        <div className="modal-sheet-handle" aria-hidden="true" />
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
                  {d.type === 'tv' && (
                    d.seasonsData?.length > 0 || d.seasons ? (
                      <span>{validSeasons.length} Season{validSeasons.length > 1 ? 's' : ''}</span>
                    ) : loadingDetails ? (
                      <span className="modal-inline-skeleton" style={{ width: 64, height: 14, display: 'inline-block' }} />
                    ) : null
                  )}
                  {d.runtime ? (
                    <span>{d.runtime}m</span>
                  ) : loadingDetails && d.type !== 'tv' ? (
                    <span className="modal-inline-skeleton" style={{ width: 42, height: 14, display: 'inline-block' }} />
                  ) : null}
                  {d.rating && <span className="rating-badge">{d.rating}</span>}
                </div>
                <div className="modal-buttons">
                  <button
                    type="button"
                    className="btn-play"
                    style={{ padding: '10px 26px', fontSize: 15, minHeight: 42, position: 'relative', overflow: 'hidden' }}
                    onClick={() => {
                      playTitle(d, playSeason, playEpisode);
                      setSelectedTitle(null);
                    }}
                  >
                    <Play size={16} fill="white" />
                    <span>{primaryCtaLabel}</span>
                    {primaryProgressPct > 0 && (
                      <span className="modal-cta-progress" aria-hidden="true">
                        <span
                          style={{
                            display: 'block',
                            height: '100%',
                            width: `${primaryProgressPct}%`,
                            background: 'rgba(255,255,255,0.9)',
                            borderRadius: 'inherit',
                          }}
                        />
                      </span>
                    )}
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
              {tab === t && <div className="tab-indicator" />}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <>
            {d.type === 'tv' && (
              <div className="modal-upnext-strip">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.9, color: 'var(--accent-primary)' }}>
                    {resumeEntry || primaryPlaybackPos ? 'Continue Watching' : 'Up Next'}
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#fff', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    S{playSeason} E{upNextEpisodeMeta?.num || playEpisode}
                    {upNextEpisodeMeta?.title ? ` · ${upNextEpisodeMeta.title}` : ''}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    {primaryRemainingLabel
                      ? primaryRemainingLabel
                      : upNextEpisodeMeta?.dur && upNextEpisodeMeta.dur !== '—'
                        ? upNextEpisodeMeta.dur
                        : `Season ${playSeason}`}
                  </div>
                  {primaryProgressPct > 0 && (
                    <div className="modal-ep-progress-track" style={{ position: 'relative', marginTop: 6, maxWidth: 220 }}>
                      <div className="modal-ep-progress-fill" style={{ width: `${primaryProgressPct}%` }} />
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-play"
                  style={{ padding: '8px 16px', fontSize: 13, minHeight: 38, flexShrink: 0 }}
                  onClick={() => {
                    playTitle(d, playSeason, upNextEpisodeMeta?.num || playEpisode);
                    setSelectedTitle(null);
                  }}
                >
                  <Play size={14} fill="white" />
                  {resumeEntry || primaryPlaybackPos ? 'Resume' : 'Play'}
                </button>
              </div>
            )}

            <div className="modal-body">
              <div className="modal-left">
                {d.matchScore > 0 && <div className="hover-match" style={{ fontSize: 13 }}>{d.matchScore}% Match</div>}
                {d.description ? (
                  <p className="modal-desc">{d.description}</p>
                ) : loadingDetails ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0 14px' }}>
                    <div className="modal-inline-skeleton" style={{ width: '100%', height: 14 }} />
                    <div className="modal-inline-skeleton" style={{ width: '82%', height: 14 }} />
                  </div>
                ) : (
                  <p className="modal-desc">No description available.</p>
                )}

                {d.cast && d.cast.length > 0 ? (
                  <>
                    <div className="modal-label">Cast</div>
                    <div className="modal-value">{d.cast.join(', ')}</div>
                  </>
                ) : loadingDetails ? (
                  <>
                    <div className="modal-label">Cast</div>
                    <div className="modal-inline-skeleton" style={{ width: '80%', height: 14, marginTop: 4 }} />
                  </>
                ) : null}

                {d.director ? (
                  <>
                    <div className="modal-label">{d.type === 'tv' ? 'Creator' : 'Director'}</div>
                    <div className="modal-value">{d.director}</div>
                  </>
                ) : loadingDetails ? (
                  <>
                    <div className="modal-label">{d.type === 'tv' ? 'Creator' : 'Director'}</div>
                    <div className="modal-inline-skeleton" style={{ width: '48%', height: 14, marginTop: 4 }} />
                  </>
                ) : null}
              </div>
              <div className="modal-right">
                <div className="modal-label">Genres</div>
                <div style={{ marginTop: 4 }}>
                  {(d.genreNames?.length ? d.genreNames : (d.genre || [])).length > 0 ? (
                    (d.genreNames?.length ? d.genreNames : (d.genre || [])).map(g => (
                      <span key={g} className="genre-pill" style={{ marginBottom: 4 }}>{g}</span>
                    ))
                  ) : loadingDetails ? (
                    <div className="modal-inline-skeleton" style={{ width: '75%', height: 22, marginTop: 4 }} />
                  ) : (
                    <span className="modal-value">—</span>
                  )}
                </div>
                <div className="modal-label">Language</div>
                <div className="modal-value">{d.language || 'English'}</div>
                {d.type === 'tv' && (
                  <>
                    <div className="modal-label">Seasons</div>
                    {loadingDetails && !d.seasonsData?.length ? (
                      <div className="modal-inline-skeleton" style={{ width: '60%', height: 14, marginTop: 4 }} />
                    ) : (
                      <div className="modal-value">
                        {validSeasons.length} Season{validSeasons.length > 1 ? 's' : ''}
                        {d.episodes ? ` (${d.episodes} episodes)` : ''}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'episodes' && (
          <div style={{ padding: '16px 0 24px' }}>
            <div className="modal-season-pills" role="tablist" aria-label="Seasons">
              {validSeasons.map(s => {
                const isActive = s.season_number === selectedSeason;
                return (
                  <button
                    key={s.season_number}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className="modal-season-pill"
                    data-active={isActive ? 'true' : 'false'}
                    onClick={() => setSelectedSeason(s.season_number)}
                  >
                    Season {s.season_number}
                    {s.episode_count ? ` (${s.episode_count})` : ''}
                  </button>
                );
              })}
            </div>

            {loadingEpisodes && episodes.length === 0 && (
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

            {episodes.length > 0 && episodes.map(ep => {
              const upcoming = !isEpisodeAired(ep.airDate);
              const isCurrent = resumeEntry && resumeEntry.season === selectedSeason && resumeEntry.episode === ep.num;
              const isNextUp = nextUpEpisodeNum === ep.num;
              const epPos = !upcoming
                ? getPlaybackPosition({ mediaId: itemId, type: 'tv', season: selectedSeason, episode: ep.num })
                : null;
              const epProgressPct = epPos
                ? Math.min(100, Math.round(epPos.progress || (epPos.duration > 0 ? (epPos.currentTime / epPos.duration) * 100 : 0)))
                : 0;

              return (
                <button
                  key={ep.num}
                  type="button"
                  disabled={upcoming}
                  aria-disabled={upcoming}
                  className={`episode-item ${isCurrent ? 'is-current' : ''} ${upcoming ? 'is-upcoming' : ''}`}
                  style={upcoming ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                  onClick={() => {
                    if (upcoming) return;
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
                    {!upcoming && (
                      <div className="episode-play-overlay">
                        <Play size={24} fill="white" color="white" />
                      </div>
                    )}
                    {epProgressPct > 0 && (
                      <div className="modal-ep-progress-track">
                        <div className="modal-ep-progress-fill" style={{ width: `${Math.max(3, epProgressPct)}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="episode-info">
                    <div className="episode-number">
                      <span>E{ep.num} · {ep.dur}</span>
                      {isCurrent && <span className="episode-badge-watched">Last Watched</span>}
                      {!isCurrent && isNextUp && <span className="episode-badge-watched">Next Up</span>}
                      {upcoming && (
                        <span className="episode-badge-upcoming">
                          <Calendar size={10} style={{ marginRight: 3, verticalAlign: -1 }} />
                          Airs {ep.airDate}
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
      </motion.div>
    </motion.div>
  );
}

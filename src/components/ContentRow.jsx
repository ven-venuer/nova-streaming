import React, { useContext, useRef, useState, useEffect, memo, useCallback } from 'react';
import { Play, Plus, Check, ThumbsUp, ChevronDown, ChevronLeft, ChevronRight, Film, Tv } from 'lucide-react';
import { AppContext } from '../App.jsx';

// Fire-and-forget resolver warm-up on hover/focus intent, so pressing Play
// (or opening details) hits the persistent cache instead of extracting.
const prefetchedStreamKeys = new Set();
function warmStreamCache(item) {
  const id = item?.tmdbId || item?.id;
  if (!id || !item?.type) return;
  const season = item._season || 1;
  const episode = item._episode || 1;
  const key = item.type === 'tv' ? `tv:${id}:s${season}:e${episode}` : `movie:${id}`;
  if (prefetchedStreamKeys.has(key)) return;
  prefetchedStreamKeys.add(key);
  const params = new URLSearchParams({ tmdbId: String(id), type: item.type });
  if (item.type === 'tv') {
    params.set('season', String(season));
    params.set('episode', String(episode));
  }
  fetch(`/api/stream-source?${params.toString()}`).catch(() => {});
}

const TitleCard = memo(function TitleCard({ item, landscape, rank }) {
  const { setSelectedTitle, playTitle, toggleMyList, myList, myListSet, reactions, toggleReaction } = useContext(AppContext);
  const id = item.tmdbId || item.id;
  const inList = myListSet ? myListSet.has(id) : myList.includes(id);
  const liked = reactions?.[id] === 'like';
  const [imgError, setImgError] = useState(false);

  const scoreColor = item.score >= 8.5 ? 'var(--accent-gold)' : item.score >= 7 ? 'var(--accent-green)' : 'var(--text-muted)';
  const imgSrc = landscape ? (item.thumbnail || item.backdrop || item.poster) : (item.poster || item.thumbnail || item.backdrop);
  const hasEpisodeResume = item.type === 'tv' && item._season && item._episode;
  const showRank = typeof rank === 'number' && rank >= 1 && rank <= 10;

  const handlePlay = (e) => {
    e.stopPropagation();
    playTitle(item, item._season || 1, item._episode || 1);
  };

  const handleKeyDown = (e) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedTitle(item);
    }
  };

  return (
    <div
      className={`title-card ${landscape ? 'landscape' : 'poster'}`}
      role="button"
      tabIndex={0}
      aria-label={`${item.title}${showRank ? `, Ranked number ${rank}` : ''}${hasEpisodeResume ? `, Season ${item._season} Episode ${item._episode}` : ''}`}
      onClick={() => setSelectedTitle(item)}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => warmStreamCache(item)}
      onFocus={() => warmStreamCache(item)}
    >
      {imgSrc && !imgError ? (
        <img
          src={imgSrc}
          alt={item.title}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="poster-fallback">
          {item.type === 'tv' ? <Tv size={28} /> : <Film size={28} />}
          <span className="poster-fallback-title">{item.title}</span>
        </div>
      )}

      {showRank && (
        <div className="card-rank-badge" aria-hidden="true">#{rank}</div>
      )}

      {hasEpisodeResume ? (
        <div className="card-episode-badge">S{item._season} E{item._episode}</div>
      ) : (
        <div
          className="card-type-badge"
          data-type={item.type === 'tv' ? 'tv' : 'movie'}
        >
          {item.type === 'tv' ? 'TV' : 'MOVIE'}
        </div>
      )}

      {!hasEpisodeResume && item.score > 0 && (
        <div className="card-score-badge">★ {item.score}</div>
      )}

      <div className="card-gradient" />
      <div className="card-title">{item.title}</div>

      <div className="card-hover-info">
        {item.matchScore > 0 && <div className="hover-match">{item.matchScore}% Match</div>}
        <div className="hover-title">{item.title}</div>
        <div className="hover-meta">
          {item.score > 0 && <><span style={{ color: scoreColor }}>★ {item.score}</span> · </>}
          {item.year ? `${item.year} · ` : ''}
          {hasEpisodeResume ? `S${item._season} E${item._episode}` : (item.type === 'tv' ? 'TV' : 'Movie')}
        </div>
        <div className="hover-actions">
          <button
            type="button"
            className="hover-action-btn play"
            aria-label={`Play ${item.title}`}
            onClick={handlePlay}
          >
            <Play size={14} fill="white" />
          </button>
          <button
            type="button"
            className={`hover-action-btn ${inList ? 'active-accent' : ''}`}
            aria-label={inList ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`}
            onClick={e => { e.stopPropagation(); toggleMyList(item); }}
          >
            {inList ? <Check size={14} /> : <Plus size={14} />}
          </button>
          <button
            type="button"
            className={`hover-action-btn ${liked ? 'active-green' : ''}`}
            aria-label={liked ? `Unlike ${item.title}` : `Like ${item.title}`}
            onClick={e => { e.stopPropagation(); toggleReaction(id, 'like'); }}
          >
            <ThumbsUp size={14} />
          </button>
          <button
            type="button"
            className="hover-action-btn"
            aria-label={`More info about ${item.title}`}
            onClick={e => { e.stopPropagation(); setSelectedTitle(item); }}
          >
            <ChevronDown size={14} />
          </button>
        </div>
        <div style={{ marginTop: 4 }}>
          {(item.genreNames?.length ? item.genreNames : (item.genre || [])).slice(0, 2).map(g => (
            <span key={g} className="genre-pill">{g}</span>
          ))}
        </div>
      </div>
    </div>
  );
});

const SkeletonRow = memo(function SkeletonRow({ landscape = false, count = 8 }) {
  return (
    <div className="content-row" aria-hidden="true">
      <div className="row-header">
        <div className="skeleton" style={{ width: 180, height: 24 }} />
      </div>
      <div className="row-scroll-container no-scrollbar">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className={`skeleton skeleton-card ${landscape ? 'landscape' : ''}`} />
        ))}
      </div>
    </div>
  );
});

const ContentRow = memo(function ContentRow({
  title, items, icon, landscape, category, targetView, hideSeeAll, ranked = false, onSeeAll,
}) {
  const { setCurrentView } = useContext(AppContext);
  const ref = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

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

  const handleSeeAll = () => {
    if (onSeeAll) {
      onSeeAll();
      return;
    }
    if (targetView) setCurrentView(targetView);
    else if (category === 'tv') setCurrentView('shows');
    else setCurrentView('movies');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section className="content-row" aria-label={title}>
      <div className="row-header">
        <h2 className="row-title">{icon} {title}</h2>
        {!hideSeeAll && (
          <button type="button" className="row-see-all" onClick={handleSeeAll}>
            See All →
          </button>
        )}
      </div>
      <div className="row-carousel-wrap">
        {canLeft && (
          <button
            type="button"
            className="row-arrow left"
            aria-label={`Scroll ${title} left`}
            onClick={() => scroll(-1)}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        <div className="row-scroll-container no-scrollbar" ref={ref}>
          {items.map((item, i) => (
            <div key={`${item.id}-${i}`} className="card-animate" style={{ animationDelay: `${Math.min(i * 25, 250)}ms` }}>
              <TitleCard item={item} landscape={landscape} rank={ranked && i < 10 ? i + 1 : null} />
            </div>
          ))}
        </div>
        {canRight && (
          <button
            type="button"
            className="row-arrow right"
            aria-label={`Scroll ${title} right`}
            onClick={() => scroll(1)}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </section>
  );
});

export default ContentRow;
export { TitleCard, SkeletonRow };

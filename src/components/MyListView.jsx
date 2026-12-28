import React, { useContext, useState, useMemo, useCallback, memo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Film, Clock, History, Play, Info, X, Trash2, Tv } from 'lucide-react';
import { AppContext } from '../App.jsx';
import { TitleCard } from './ContentRow.jsx';
import { getPlaybackPosition } from '../streaming/playbackState.js';

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 4) return `${weeks}w ago`;
  return new Date(ts).toLocaleDateString();
}

function formatRemaining(pos) {
  if (!pos) return null;
  if (pos.duration > 0 && pos.currentTime >= 0) {
    const minsLeft = Math.max(1, Math.round((pos.duration - pos.currentTime) / 60));
    return `${minsLeft}m left`;
  }
  if (pos.progress > 0) return `${Math.round(pos.progress)}%`;
  return null;
}

const HistoryCard = memo(function HistoryCard({ entry, onResume, onDetails, onRemove, removeExact, playbackSyncVersion = 0 }) {
  const [imgError, setImgError] = useState(false);
  const src = entry.poster || entry.backdrop;
  const pos = useMemo(() => getPlaybackPosition({
    mediaId: entry.id,
    type: entry.type,
    season: entry.season || 1,
    episode: entry.episode || 1,
  }), [entry.id, entry.type, entry.season, entry.episode, entry.watchedAt, playbackSyncVersion]);
  const progressPct = pos?.progress ? Math.min(100, Math.max(2, pos.progress)) : 0;
  const remaining = formatRemaining(pos);

  const handleKeyDown = (e) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onResume(entry);
    }
  };

  return (
    <div
      className="history-card card-animate"
      role="button"
      tabIndex={0}
      aria-label={`Resume ${entry.title}${entry.type === 'tv' && entry.season ? ` Season ${entry.season} Episode ${entry.episode}` : ''}`}
      onClick={() => onResume(entry)}
      onKeyDown={handleKeyDown}
    >
      <div style={{ position: 'relative' }}>
        {src && !imgError ? (
          <img
            src={src}
            alt={entry.title}
            style={{ width: '100%', aspectRatio: '2/3', objectFit: 'cover', display: 'block' }}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="poster-fallback" style={{ aspectRatio: '2/3' }}>
            {entry.type === 'tv' ? <Tv size={28} /> : <Film size={28} />}
            <span className="poster-fallback-title">{entry.title}</span>
          </div>
        )}

        {entry.type === 'tv' && entry.season && (
          <div className="card-episode-badge">
            S{entry.season} E{entry.episode || 1}
          </div>
        )}

        <div className="history-play-overlay">
          <div style={{
            width: 46, height: 46, borderRadius: '50%',
            background: 'var(--accent-primary)', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 4px 20px var(--accent-shadow)',
          }}>
            <Play size={20} fill="white" color="white" />
          </div>
        </div>

        <button
          type="button"
          className="history-remove-btn"
          aria-label={`Remove ${entry.title} from history`}
          onClick={e => {
            e.stopPropagation();
            if (removeExact) onRemove(entry.id, entry.season, entry.episode);
            else onRemove(entry.id);
          }}
        >
          <X size={14} />
        </button>

        {progressPct > 0 && (
          <div className="cw-progress-track" aria-label={`${Math.round(progressPct)}% watched`}>
            <div className="cw-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      <div style={{ padding: '10px 10px 12px', display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {entry.title}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Clock size={11} style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {remaining ? `${remaining} · ` : ''}{timeAgo(entry.watchedAt)}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="cw-action-btn"
          aria-label={`More info about ${entry.title}`}
          title="Details"
          onClick={e => { e.stopPropagation(); onDetails(entry); }}
        >
          <Info size={14} />
        </button>
      </div>
    </div>
  );
});

const TABS = [
  { key: 'mylist', label: 'My List', icon: Film },
  { key: 'continue', label: 'Continue Watching', icon: Play },
  { key: 'history', label: 'Watch History', icon: History },
];

export default function MyListView() {
  const {
    allTitles, myListItems, setCurrentView, setSelectedTitle,
    watchHistory, removeFromHistory, clearHistory, playTitle,
    myListTab, setMyListTab, playbackSyncVersion,
  } = useContext(AppContext);
  const [localTab, setLocalTab] = useState('mylist');

  const activeTab = setMyListTab ? (myListTab || 'mylist') : localTab;
  const setActiveTab = (tab) => {
    if (setMyListTab) setMyListTab(tab);
    else setLocalTab(tab);
  };

  const listItems = myListItems || [];

  // O(1) catalog title lookup map
  const titleMap = useMemo(() => {
    const map = new Map();
    for (const t of allTitles) {
      map.set(t.tmdbId || t.id, t);
    }
    return map;
  }, [allTitles]);

  // Continue watching: dedupe by ID (most recent entry per title)
  const continueItems = useMemo(() => {
    const items = [];
    const seenIds = new Set();
    for (const h of (watchHistory || [])) {
      if (!seenIds.has(h.id)) {
        seenIds.add(h.id);
        items.push(h);
      }
    }
    return items;
  }, [watchHistory]);

  const resolveTitle = useCallback((entry) => (
    titleMap.get(entry.id) || {
      id: entry.id,
      tmdbId: entry.id,
      type: entry.type,
      title: entry.title,
      poster: entry.poster,
      backdrop: entry.backdrop,
    }
  ), [titleMap]);

  const handleResume = useCallback((entry) => {
    playTitle(resolveTitle(entry), entry.season || 1, entry.episode || 1);
  }, [playTitle, resolveTitle]);

  const handleDetails = useCallback((entry) => {
    setSelectedTitle(resolveTitle(entry));
  }, [setSelectedTitle, resolveTitle]);

  const handleClearAll = () => {
    if (window.confirm('Clear your entire watch history?')) {
      clearHistory();
    }
  };

  return (
    <motion.div
      className="page-shell"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      <h1 className="font-display" style={{ fontSize: 'clamp(28px, 4vw, 38px)', padding: '0 var(--page-pad)', marginBottom: 10, letterSpacing: 1.5 }}>
        My List
      </h1>

      {/* Tab bar */}
      <div
        role="tablist"
        aria-label="My List sections"
        className="no-scrollbar"
        style={{
          display: 'flex', gap: 4, padding: '0 var(--page-pad)',
          borderBottom: '1px solid var(--border-subtle)', marginBottom: 24,
          overflowX: 'auto',
        }}
      >
        {TABS.map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          const count = tab.key === 'mylist'
            ? listItems.length
            : tab.key === 'continue'
              ? continueItems.length
              : watchHistory.length;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              style={{
                padding: '14px 18px', minHeight: 46, cursor: 'pointer', position: 'relative',
                display: 'inline-flex', alignItems: 'center', gap: 8,
                color: active ? 'white' : 'var(--text-secondary)',
                background: 'none', border: 'none',
                fontSize: 14, fontWeight: active ? 600 : 400,
                transition: 'color 0.2s', whiteSpace: 'nowrap', flexShrink: 0,
              }}
            >
              <Icon size={16} />
              {tab.label}
              {count > 0 && (
                <span style={{
                  fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 999,
                  background: active ? 'var(--accent-primary)' : 'rgba(255,255,255,0.1)',
                  color: 'white', minWidth: 20, textAlign: 'center',
                }}>
                  {count}
                </span>
              )}
              {active && (
                <motion.div
                  layoutId="mylist-tab-indicator"
                  style={{
                    position: 'absolute', bottom: -1, left: 0, right: 0,
                    height: 2, background: 'var(--accent-primary)', borderRadius: 2,
                  }}
                />
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {/* MY LIST TAB */}
        {activeTab === 'mylist' && (
          <motion.div key="mylist" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {listItems.length === 0 ? (
              <div className="empty-state">
                <Film size={48} className="empty-icon" />
                <div className="empty-title">Your list is empty</div>
                <div className="empty-sub">Add movies and shows from anywhere — including Search — to watch them later.</div>
                <button type="button" className="btn-play" onClick={() => setCurrentView('home')}>
                  <Film size={16} /> BROWSE CONTENT
                </button>
              </div>
            ) : (
              <div className="browse-grid">
                {listItems.map((item, i) => (
                  <div key={item.id} className="card-animate" style={{ animationDelay: `${Math.min(i * 25, 320)}ms` }}>
                    <TitleCard item={item} />
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* CONTINUE WATCHING TAB */}
        {activeTab === 'continue' && (
          <motion.div key="continue" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {continueItems.length === 0 ? (
              <div className="empty-state">
                <Play size={48} className="empty-icon" />
                <div className="empty-title">Nothing here yet</div>
                <div className="empty-sub">Start watching something and it will appear here so you can resume right where you left off.</div>
                <button type="button" className="btn-play" onClick={() => setCurrentView('home')}>
                  <Play size={16} fill="white" /> START WATCHING
                </button>
              </div>
            ) : (
              <div className="browse-grid">
                {continueItems.map(entry => (
                  <HistoryCard
                    key={`${entry.id}-${entry.season}-${entry.episode}`}
                    entry={entry}
                    onResume={handleResume}
                    onDetails={handleDetails}
                    onRemove={removeFromHistory}
                    playbackSyncVersion={playbackSyncVersion}
                  />
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* WATCH HISTORY TAB */}
        {activeTab === 'history' && (
          <motion.div key="history" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {watchHistory.length === 0 ? (
              <div className="empty-state">
                <History size={48} className="empty-icon" />
                <div className="empty-title">No watch history</div>
                <div className="empty-sub">Your recently watched movies and episodes will appear here.</div>
                <button type="button" className="btn-play" onClick={() => setCurrentView('home')}>
                  <Film size={16} /> BROWSE CONTENT
                </button>
              </div>
            ) : (
              <>
                <div style={{ padding: '0 var(--page-pad)', marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      padding: '9px 16px', minHeight: 40, borderRadius: 6,
                      border: '1px solid var(--accent-border)',
                      background: 'var(--accent-soft)', color: 'var(--accent-primary)',
                      fontSize: 13, fontWeight: 500, cursor: 'pointer', transition: 'all 0.2s',
                    }}
                  >
                    <Trash2 size={14} /> Clear All History
                  </button>
                </div>
                <div className="browse-grid">
                  {watchHistory.map(entry => (
                    <HistoryCard
                      key={`${entry.id}-${entry.season}-${entry.episode}-${entry.watchedAt}`}
                      entry={entry}
                      onResume={handleResume}
                      onDetails={handleDetails}
                      onRemove={removeFromHistory}
                      removeExact
                      playbackSyncVersion={playbackSyncVersion}
                    />
                  ))}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

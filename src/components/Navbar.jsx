import React, { useContext, useState, useEffect, useRef, useCallback } from 'react';
import { Search, Bell, X, User, Settings, LogOut, CheckCircle, Home, Film, Tv, Heart, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { AppContext } from '../App.jsx';
import { searchMulti } from '../tmdb.js';

export default function Navbar() {
  const {
    currentView, setCurrentView, searchQuery, setSearchQuery,
    setSelectedTitle, currentUser, handleSignOut, userSettings,
  } = useContext(AppContext);

  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [notifRead, setNotifRead] = useState(false);

  const debounceRef = useRef(null);
  const searchReqRef = useRef(0);
  const searchInputRef = useRef(null);
  const navRightRef = useRef(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 60);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Focus search input whenever search opens
  useEffect(() => {
    if (searchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [searchOpen]);

  // Close dropdowns on outside click or Escape key
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (navRightRef.current && !navRightRef.current.contains(e.target)) {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
          setSearchResults([]);
          setHasSearched(false);
          setActiveIdx(-1);
        }
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [searchOpen, setSearchQuery]);

  // Debounced search with race-condition protection
  const matureContent = Boolean(userSettings?.matureContent);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = (searchQuery || '').trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      setHasSearched(false);
      setActiveIdx(-1);
      return;
    }
    setSearching(true);
    const reqId = ++searchReqRef.current;
    debounceRef.current = setTimeout(async () => {
      try {
        const results = await searchMulti(trimmed, matureContent);
        if (reqId !== searchReqRef.current) return;
        setSearchResults(results || []);
        setHasSearched(true);
        setActiveIdx(-1);
      } catch {
        if (reqId !== searchReqRef.current) return;
        setSearchResults([]);
        setHasSearched(true);
      } finally {
        if (reqId === searchReqRef.current) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [searchQuery, matureContent]);

  const closeAllMenus = useCallback(() => {
    setSearchOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setHasSearched(false);
    setActiveIdx(-1);
  }, [setSearchQuery]);

  const selectSearchResult = useCallback((item) => {
    setSelectedTitle(item);
    closeAllMenus();
  }, [setSelectedTitle, closeAllMenus]);

  const handleSearchKeyDown = (e) => {
    const visible = searchResults.slice(0, 8);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (visible.length > 0) setActiveIdx(i => (i + 1) % visible.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (visible.length > 0) setActiveIdx(i => (i <= 0 ? visible.length - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIdx >= 0 && visible[activeIdx]) {
      e.preventDefault();
      selectSearchResult(visible[activeIdx]);
    }
  };

  const links = [
    { key: 'home', label: 'Home' },
    { key: 'movies', label: 'Movies' },
    { key: 'shows', label: 'TV Shows' },
    { key: 'series', label: 'Series' },
    { key: 'filipino', label: 'Filipino' },
    { key: 'kdrama', label: 'K-Drama' },
    { key: 'anime', label: 'Anime' },
    { key: 'mylist', label: 'My List' },
  ];

  const showSearchDropdown = searchOpen && (searching || searchResults.length > 0 || (hasSearched && searchQuery.trim().length >= 2));

  return (
    <nav className={`navbar ${scrolled || currentView !== 'home' ? 'scrolled' : ''}`} aria-label="Main navigation">
      <div className="logo-wrap">
        <button
          type="button"
          className="logo"
          aria-label="NOVA Home"
          onClick={() => { setCurrentView('home'); closeAllMenus(); }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M4 2L20 12L4 22V2Z" />
          </svg>
          NOVA
        </button>
        <div className="logo-sub">Made by Reuven :)</div>
      </div>

      <ul className="nav-links">
        {links.map(l => (
          <li key={l.key}>
            <button
              type="button"
              className={`nav-link-btn ${currentView === l.key ? 'active' : ''}`}
              aria-current={currentView === l.key ? 'page' : undefined}
              onClick={() => {
                setCurrentView(l.key);
                closeAllMenus();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              {l.label}
            </button>
          </li>
        ))}
      </ul>

      <div className="nav-right" ref={navRightRef}>
        {/* Search */}
        <div style={{ position: 'relative' }}>
          <div
            className="search-bar"
            style={{
              width: searchOpen ? 'min(300px, calc(100vw - 120px))' : 0,
              opacity: searchOpen ? 1 : 0,
              padding: searchOpen ? '0 10px' : 0,
              borderWidth: searchOpen ? 1 : 0,
              pointerEvents: searchOpen ? 'auto' : 'none',
            }}
          >
            <Search size={16} style={{ flexShrink: 0, color: 'var(--text-muted)' }} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search movies, TV shows..."
              aria-label="Search movies and TV shows"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              tabIndex={searchOpen ? 0 : -1}
            />
            {searching && <Loader2 size={15} className="animate-spin" style={{ flexShrink: 0, color: 'var(--accent-primary)' }} />}
            {searchOpen && (
              <button
                type="button"
                aria-label="Close search"
                onClick={closeAllMenus}
                style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', padding: 4, color: 'var(--text-secondary)' }}
              >
                <X size={16} />
              </button>
            )}
          </div>

          <AnimatePresence>
            {showSearchDropdown && (
              <motion.div
                className="nav-dropdown"
                role="listbox"
                aria-label="Search results"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                style={{ width: 'min(380px, calc(100vw - 28px))', maxHeight: 460, overflowY: 'auto' }}
              >
                {searching && searchResults.length === 0 && (
                  <div style={{ padding: '20px 16px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                    Searching...
                  </div>
                )}

                {!searching && hasSearched && searchResults.length === 0 && (
                  <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                    No results found for "{searchQuery.trim()}"
                  </div>
                )}

                {searchResults.slice(0, 8).map((item, i) => (
                  <button
                    key={`${item.type}-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={i === activeIdx}
                    className={`search-result-btn ${i === activeIdx ? 'active' : ''}`}
                    onClick={() => selectSearchResult(item)}
                    onMouseEnter={() => setActiveIdx(i)}
                  >
                    {item.poster ? (
                      <img src={item.poster} alt="" style={{ width: 42, height: 62, objectFit: 'cover', borderRadius: 4, flexShrink: 0 }} />
                    ) : (
                      <div style={{
                        width: 42, height: 62, borderRadius: 4, flexShrink: 0,
                        background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--text-muted)',
                      }}>
                        {item.type === 'tv' ? <Tv size={16} /> : <Film size={16} />}
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                        {item.type === 'tv' ? 'TV Show' : 'Movie'}
                        {item.year ? ` · ${item.year}` : ''}
                        {item.score > 0 ? ` · ★ ${item.score}` : ''}
                      </div>
                    </div>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {!searchOpen && (
          <button
            type="button"
            className="nav-icon"
            aria-label="Open search"
            onClick={() => { setSearchOpen(true); setNotifOpen(false); setProfileOpen(false); }}
          >
            <Search size={18} />
          </button>
        )}

        {/* Notifications */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="nav-icon"
            aria-label="Notifications"
            aria-expanded={notifOpen}
            onClick={() => { setNotifOpen(v => !v); setSearchOpen(false); setProfileOpen(false); }}
          >
            <Bell size={18} />
            {!notifRead && (
              <span style={{
                position: 'absolute', top: 7, right: 7, width: 7, height: 7,
                borderRadius: '50%', background: 'var(--accent-primary)',
                boxShadow: '0 0 8px var(--accent-shadow)',
              }} />
            )}
          </button>
          <AnimatePresence>
            {notifOpen && (
              <motion.div
                className="nav-dropdown"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                style={{ width: 'min(320px, calc(100vw - 28px))' }}
              >
                <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', fontWeight: 600, fontSize: 14 }}>
                  Notifications
                </div>
                <div style={{ padding: '14px 16px', display: 'flex', gap: 12, borderBottom: '1px solid var(--border-subtle)' }}>
                  <div style={{
                    width: 38, height: 38, borderRadius: 8, background: 'var(--accent-soft)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    <CheckCircle size={18} color="var(--accent-primary)" />
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Welcome to NOVA</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.45 }}>
                      Enjoy movies, TV shows, K-Dramas, Anime, and more across all your devices.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="dropdown-item-btn"
                  style={{ justifyContent: 'center', fontSize: 12, color: notifRead ? 'var(--accent-green)' : 'var(--text-secondary)' }}
                  onClick={() => setNotifRead(true)}
                >
                  {notifRead ? '✓ All caught up' : 'Mark all as read'}
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Profile */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="avatar"
            aria-label="Account menu"
            aria-expanded={profileOpen}
            onClick={() => { setProfileOpen(v => !v); setSearchOpen(false); setNotifOpen(false); }}
          >
            {currentUser ? currentUser.username.substring(0, 2).toUpperCase() : <User size={16} />}
          </button>
          <AnimatePresence>
            {profileOpen && (
              <motion.div
                className="nav-dropdown"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                style={{ width: 210 }}
              >
                {currentUser ? (
                  <>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{currentUser.username}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {currentUser.email}
                      </div>
                    </div>
                    <button type="button" className="dropdown-item-btn" onClick={() => { setCurrentView('account'); setProfileOpen(false); }}>
                      <User size={16} color="var(--text-secondary)" /> Account
                    </button>
                    <button type="button" className="dropdown-item-btn" onClick={() => { setCurrentView('settings'); setProfileOpen(false); }}>
                      <Settings size={16} color="var(--text-secondary)" /> Settings
                    </button>
                    <div style={{ height: 1, background: 'var(--border-subtle)' }} />
                    <button type="button" className="dropdown-item-btn danger" onClick={() => { setProfileOpen(false); handleSignOut(); }}>
                      <LogOut size={16} /> Sign Out
                    </button>
                  </>
                ) : (
                  <>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--text-muted)' }}>
                      Browsing as Guest
                    </div>
                    <button type="button" className="dropdown-item-btn" onClick={() => { setCurrentView('settings'); setProfileOpen(false); }}>
                      <Settings size={16} color="var(--text-secondary)" /> Settings
                    </button>
                    <div style={{ height: 1, background: 'var(--border-subtle)' }} />
                    <button type="button" className="dropdown-item-btn danger" onClick={() => { setCurrentView('login'); setProfileOpen(false); }}>
                      <User size={16} /> Sign In / Register
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </nav>
  );
}

export function MobileNav() {
  const { currentView, setCurrentView, setSearchQuery } = useContext(AppContext);
  const tabs = [
    { key: 'home', label: 'Home', icon: Home },
    { key: 'movies', label: 'Movies', icon: Film },
    { key: 'shows', label: 'Shows', icon: Tv },
    { key: 'mylist', label: 'My List', icon: Heart },
    { key: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {tabs.map(t => {
        const Icon = t.icon;
        const active = currentView === t.key;
        return (
          <button
            key={t.key}
            type="button"
            className={`mobile-nav-btn ${active ? 'active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              setCurrentView(t.key);
              setSearchQuery('');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <Icon size={20} strokeWidth={active ? 2.4 : 1.7} />
            <span>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

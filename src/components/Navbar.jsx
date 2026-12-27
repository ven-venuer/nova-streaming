import React, { useContext, useState, useEffect, useRef, useCallback } from 'react';
import { Search, Bell, User, Settings, LogOut, CheckCircle, Home, Film, Tv, Heart } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { AppContext } from '../App.jsx';

const NOTIF_READ_KEY = 'nova-notif-read';

export default function Navbar() {
  const {
    currentView, setCurrentView,
    searchOpen, setSearchOpen,
    currentUser, handleSignOut,
  } = useContext(AppContext);

  const [scrolled, setScrolled] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifRead, setNotifRead] = useState(() => {
    try {
      return localStorage.getItem(NOTIF_READ_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const navRightRef = useRef(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 60);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close dropdowns on outside pointerdown or Escape key
  useEffect(() => {
    const handlePointerDown = (e) => {
      if (navRightRef.current && !navRightRef.current.contains(e.target)) {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const closeMenus = useCallback(() => {
    setNotifOpen(false);
    setProfileOpen(false);
  }, []);

  const openSearch = useCallback(() => {
    closeMenus();
    setSearchOpen(true);
  }, [closeMenus, setSearchOpen]);

  const markNotifRead = useCallback(() => {
    setNotifRead(true);
    try {
      localStorage.setItem(NOTIF_READ_KEY, 'true');
    } catch {}
  }, []);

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

  return (
    <nav className={`navbar ${scrolled || currentView !== 'home' ? 'scrolled' : ''}`} aria-label="Main navigation">
      <div className="logo-wrap">
        <button
          type="button"
          className="logo"
          aria-label="NOVA Home"
          onClick={() => {
            setCurrentView('home');
            closeMenus();
            if (searchOpen) setSearchOpen(false);
          }}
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
                closeMenus();
                if (searchOpen) setSearchOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              {l.label}
            </button>
          </li>
        ))}
      </ul>

      <div className="nav-right" ref={navRightRef}>
        {/* Desktop Search Pill */}
        <button
          type="button"
          className="nav-search-pill"
          aria-label="Search movies and TV shows"
          aria-haspopup="dialog"
          aria-expanded={Boolean(searchOpen)}
          onClick={openSearch}
        >
          <Search size={15} aria-hidden="true" />
          <span>Search movies, TV...</span>
          <kbd className="nav-search-kbd">⌘K</kbd>
        </button>

        {/* Mobile Search Icon Button */}
        <button
          type="button"
          className="nav-search-mobile-btn"
          aria-label="Open search"
          aria-haspopup="dialog"
          aria-expanded={Boolean(searchOpen)}
          onClick={openSearch}
        >
          <Search size={18} />
        </button>

        {/* Notifications */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="nav-icon"
            aria-label="Notifications"
            aria-expanded={notifOpen}
            onClick={() => {
              setNotifOpen(v => !v);
              setProfileOpen(false);
            }}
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
                  onClick={markNotifRead}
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
            onClick={() => {
              setProfileOpen(v => !v);
              setNotifOpen(false);
            }}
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
  const { currentView, setCurrentView, searchOpen, setSearchOpen } = useContext(AppContext);
  const tabs = [
    { key: 'home', label: 'Home', icon: Home },
    { key: 'search', label: 'Search', icon: Search },
    { key: 'movies', label: 'Movies', icon: Film },
    { key: 'shows', label: 'Shows', icon: Tv },
    { key: 'mylist', label: 'My List', icon: Heart },
  ];

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {tabs.map(t => {
        const Icon = t.icon;
        const active = t.key === 'search' ? Boolean(searchOpen) : (!searchOpen && currentView === t.key);
        return (
          <button
            key={t.key}
            type="button"
            className={`mobile-nav-btn ${active ? 'active' : ''}`}
            aria-current={t.key !== 'search' && active ? 'page' : undefined}
            aria-pressed={t.key === 'search' ? active : undefined}
            onClick={() => {
              if (t.key === 'search') {
                setSearchOpen(true);
                return;
              }
              if (searchOpen) setSearchOpen(false);
              setCurrentView(t.key);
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

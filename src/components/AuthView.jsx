import React, { useState, useContext } from 'react';
import { motion } from 'framer-motion';
import { Eye, EyeOff, ArrowLeft, Mail, CheckCircle } from 'lucide-react';
import { AppContext } from '../App.jsx';
import { getAllPlaybackPositions, getPlayerPreferences } from '../streaming/playbackState.js';

const API_BASE = '/api';

export default function AuthView({ onLogin }) {
  const ctx = useContext(AppContext);
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password.trim()) { setError('Enter your username and password.'); return; }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password: password.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onLogin(data.account, data.data, data.token || null);
    } catch (err) {
      setError(err.message || 'Login failed. Check your connection.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password.trim() || !email.trim()) { setError('All fields are required.'); return; }
    if (username.trim().length < 3) { setError('Username must be at least 3 characters.'); return; }
    if (password.trim().length < 4) { setError('Password must be at least 4 characters.'); return; }
    if (!email.includes('@')) { setError('Enter a valid email address.'); return; }

    setLoading(true);
    try {
      // Carry over guest favorites, watch history, playback progress, and preferences into the new account
      const guestData = ctx && !ctx.currentUser ? {
        myList: ctx.myList || [],
        myListMeta: ctx.myListMeta || {},
        watchHistory: ctx.watchHistory || [],
        playbackPositions: getAllPlaybackPositions(null, null),
        playerPrefs: getPlayerPreferences(null, null),
        reactions: ctx.reactions || {},
        recentSearches: ctx.recentSearches || [],
        settings: ctx.userSettings || null,
      } : undefined;

      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          email: email.trim(),
          password: password.trim(),
          guestData,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onLogin(data.account, data.data || { myList: [], watchHistory: [] }, data.token || null);
    } catch (err) {
      setError(err.message || 'Registration failed. Check your connection.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSendCode(e) {
    e.preventDefault();
    setError('');
    if (!email.trim()) { setError('Enter your email address.'); return; }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), type: 'reset' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPreviewUrl(data.previewUrl);
      setMode('verify-reset');
    } catch (err) {
      setError(err.message || 'Failed to send reset email.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyReset(e) {
    e.preventDefault();
    setError('');
    if (verifyCode.length !== 6) { setError('Enter the 6-digit code.'); return; }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/verify-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code: verifyCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMode('new-password');
    } catch (err) {
      setError(err.message || 'Verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSetNewPassword(e) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 4) { setError('Password must be at least 4 characters.'); return; }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), newPassword: newPassword.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMode('login');
      setPassword('');
      setVerifyCode('');
      setPreviewUrl(null);
      setError('✓ Password changed! Sign in with your new password.');
    } catch (err) {
      setError(err.message || 'Failed to reset password.');
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    width: '100%', padding: '13px 16px', minHeight: 46, borderRadius: 8,
    background: 'rgba(255,255,255,0.07)', border: '1px solid var(--border-medium)',
    color: 'white', fontSize: 15, outline: 'none', transition: 'border-color 0.2s',
  };

  const btnStyle = {
    width: '100%', padding: '13px', minHeight: 48, borderRadius: 8, border: 'none',
    background: 'var(--accent-primary)', color: 'white', cursor: 'pointer',
    fontFamily: 'Bebas Neue', fontSize: 18, letterSpacing: 3, transition: 'all 0.2s',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  };

  const linkBtnStyle = {
    background: 'none', border: 'none', padding: '4px 6px', cursor: 'pointer',
    fontSize: 13, color: 'var(--accent-primary)', fontWeight: 500,
  };

  const backBtn = (to) => (
    <button
      type="button"
      onClick={() => { setMode(to); setError(''); setVerifyCode(''); setPreviewUrl(null); }}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13,
        color: 'var(--text-secondary)', cursor: 'pointer', marginBottom: 18,
        background: 'none', border: 'none', padding: '4px 0',
      }}
    >
      <ArrowLeft size={16} /> Back
    </button>
  );

  const isSuccess = error.startsWith('✓');

  return (
    <div style={{
      minHeight: '100dvh', background: 'var(--bg-void)', display: 'flex',
      alignItems: 'center', justifyContent: 'center',
      padding: 'calc(var(--nav-height) + 16px) 16px max(24px, env(safe-area-inset-bottom, 0px))',
      backgroundImage: 'radial-gradient(ellipse at 50% 0%, var(--accent-soft) 0%, transparent 60%)',
    }}>
      <motion.div
        key={mode}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        style={{
          width: '100%', maxWidth: 420,
          padding: 'clamp(24px, 5vw, 44px) clamp(20px, 5vw, 38px)',
          borderRadius: 16, background: 'rgba(15,15,26,0.95)',
          border: '1px solid var(--border-medium)',
          backdropFilter: 'blur(20px)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{
            fontFamily: 'Bebas Neue', fontSize: 44, color: 'var(--accent-primary)',
            letterSpacing: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
            textShadow: '0 0 36px var(--accent-shadow)',
          }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M4 2L20 12L4 22V2Z" />
            </svg>
            NOVA
          </div>
        </div>

        {/* LOGIN */}
        {mode === 'login' && (
          <form onSubmit={handleLogin}>
            <div style={{ fontSize: 14, color: 'var(--text-secondary)', textAlign: 'center', marginBottom: 22 }}>
              Welcome back. Sign in to continue.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>
                  Username or Email
                </label>
                <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Enter username or email" autoComplete="username" style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    type={showPw ? 'text' : 'password'}
                    style={{ ...inputStyle, paddingRight: 46 }}
                  />
                  <button
                    type="button"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPw(v => !v)}
                    style={{
                      position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                      cursor: 'pointer', color: 'var(--text-muted)', background: 'none', border: 'none',
                      display: 'flex', padding: 6,
                    }}
                  >
                    {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div style={{
                marginTop: 16, padding: '10px 14px', borderRadius: 8, fontSize: 13,
                background: isSuccess ? 'rgba(70,211,105,0.12)' : 'var(--accent-soft)',
                border: `1px solid ${isSuccess ? 'rgba(70,211,105,0.35)' : 'var(--accent-border)'}`,
                color: isSuccess ? 'var(--accent-green)' : '#ff8a95',
              }}>
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} style={{ ...btnStyle, marginTop: 22, opacity: loading ? 0.6 : 1 }}>
              {loading ? 'SIGNING IN...' : 'SIGN IN'}
            </button>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18 }}>
              <button type="button" style={linkBtnStyle} onClick={() => { setMode('forgot'); setError(''); }}>
                Forgot password?
              </button>
              <button type="button" style={linkBtnStyle} onClick={() => { setMode('register'); setError(''); }}>
                Register
              </button>
            </div>

            {ctx && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  onClick={() => ctx.setCurrentView('home')}
                  style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', padding: '6px 10px' }}
                >
                  ← Continue as Guest
                </button>
              </div>
            )}
          </form>
        )}

        {/* REGISTER */}
        {mode === 'register' && (
          <form onSubmit={handleRegister}>
            {backBtn('login')}
            <div style={{ fontSize: 14, color: 'var(--text-secondary)', textAlign: 'center', marginBottom: 22 }}>
              Create your NOVA account.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>Username</label>
                <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Choose a username" autoComplete="username" style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>Email</label>
                <input value={email} onChange={e => setEmail(e.target.value)} placeholder="your@email.com" type="email" autoComplete="email" style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="Choose a password"
                    autoComplete="new-password"
                    type={showPw ? 'text' : 'password'}
                    style={{ ...inputStyle, paddingRight: 46 }}
                  />
                  <button
                    type="button"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPw(v => !v)}
                    style={{
                      position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                      cursor: 'pointer', color: 'var(--text-muted)', background: 'none', border: 'none',
                      display: 'flex', padding: 6,
                    }}
                  >
                    {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            </div>
            {error && (
              <div style={{ marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
                {error}
              </div>
            )}
            <button type="submit" disabled={loading} style={{ ...btnStyle, marginTop: 22, opacity: loading ? 0.6 : 1 }}>
              {loading ? 'CREATING ACCOUNT...' : 'CREATE ACCOUNT'}
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD */}
        {mode === 'forgot' && (
          <form onSubmit={handleForgotSendCode}>
            {backBtn('login')}
            <div style={{ fontSize: 14, color: 'var(--text-secondary)', textAlign: 'center', marginBottom: 22 }}>
              Enter your email to receive a reset code.
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>Email</label>
              <input value={email} onChange={e => setEmail(e.target.value)} placeholder="your@email.com" type="email" style={inputStyle} />
            </div>
            {error && (
              <div style={{ marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
                {error}
              </div>
            )}
            <button type="submit" disabled={loading} style={{ ...btnStyle, marginTop: 22, opacity: loading ? 0.6 : 1 }}>
              {loading ? 'SENDING...' : 'SEND RESET CODE'}
            </button>
          </form>
        )}

        {/* VERIFY RESET */}
        {mode === 'verify-reset' && (
          <form onSubmit={handleVerifyReset}>
            {backBtn('forgot')}
            <div style={{ textAlign: 'center', marginBottom: 22 }}>
              <Mail size={38} color="var(--accent-primary)" style={{ marginBottom: 10 }} />
              <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>Check your email</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                We sent a password reset code to <span style={{ color: 'white' }}>{email}</span>
              </div>
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ display: 'inline-block', marginTop: 10, fontSize: 12, color: 'var(--accent-blue)', textDecoration: 'underline' }}
                >
                  View email (Ethereal test preview)
                </a>
              )}
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>Reset Code</label>
              <input
                value={verifyCode}
                onChange={e => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                maxLength={6}
                style={{ ...inputStyle, textAlign: 'center', fontSize: 26, letterSpacing: 10, fontWeight: 700, fontFamily: 'DM Mono' }}
              />
            </div>
            {error && (
              <div style={{ marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
                {error}
              </div>
            )}
            <button type="submit" disabled={loading || verifyCode.length !== 6} style={{ ...btnStyle, marginTop: 22, opacity: (loading || verifyCode.length !== 6) ? 0.6 : 1 }}>
              {loading ? 'VERIFYING...' : 'VERIFY CODE'}
            </button>
          </form>
        )}

        {/* SET NEW PASSWORD */}
        {mode === 'new-password' && (
          <form onSubmit={handleSetNewPassword}>
            <div style={{ textAlign: 'center', marginBottom: 22 }}>
              <CheckCircle size={38} color="var(--accent-green)" style={{ marginBottom: 10 }} />
              <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>Email verified!</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Choose a new password</div>
            </div>
            <div>
              <label style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: 1, textTransform: 'uppercase' }}>New Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  type={showPw ? 'text' : 'password'}
                  style={{ ...inputStyle, paddingRight: 46 }}
                />
                <button
                  type="button"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPw(v => !v)}
                  style={{
                    position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                    cursor: 'pointer', color: 'var(--text-muted)', background: 'none', border: 'none',
                    display: 'flex', padding: 6,
                  }}
                >
                  {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            {error && (
              <div style={{ marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
                {error}
              </div>
            )}
            <button type="submit" disabled={loading} style={{ ...btnStyle, marginTop: 22, opacity: loading ? 0.6 : 1 }}>
              {loading ? 'SAVING...' : 'SET NEW PASSWORD'}
            </button>
          </form>
        )}
      </motion.div>
    </div>
  );
}

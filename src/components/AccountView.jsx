import React, { useContext, useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Crown, Eye as EyeIcon, Clock, Film, Tv, Trash2, Save, Lock, Mail, EyeOff, User } from 'lucide-react';
import { AppContext } from '../App.jsx';

const API_BASE = '/api';

function ChangePasswordCard({ currentUser }) {
  const [step, setStep] = useState('idle');
  const [code, setCode] = useState('');
  const [newPw, setNewPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const resetTimerRef = useRef(null);

  useEffect(() => () => {
    clearTimeout(resetTimerRef.current);
  }, []);

  async function sendCode() {
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email, username: currentUser.username, type: 'reset' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPreviewUrl(data.previewUrl);
      setStep('verify');
    } catch (err) {
      setError(err.message || 'Failed to send email. Is the auth server running?');
    } finally {
      setLoading(false);
    }
  }

  async function verifyCode() {
    setError('');
    if (code.length !== 6) { setError('Enter the 6-digit code.'); return; }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/verify-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email, code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setStep('new-pw');
    } catch (err) {
      setError(err.message || 'Verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function saveNewPassword() {
    setError('');
    const trimmed = newPw.trim();
    if (trimmed.length < 4) { setError('Password must be at least 4 characters.'); return; }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email, newPassword: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update password.');
      setStep('done');
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        setStep('idle');
        setCode('');
        setNewPw('');
        setPreviewUrl(null);
      }, 3000);
    } catch (err) {
      setError(err.message || 'Failed to update password.');
    } finally {
      setLoading(false);
    }
  }

  const btnStyle = {
    padding: '10px 20px', minHeight: 42, borderRadius: 6, border: 'none', cursor: 'pointer',
    fontSize: 13, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6,
    transition: 'all 0.2s',
  };

  return (
    <div className="surface-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <Lock size={18} color="var(--accent-primary)" />
        <div style={{ fontSize: 16, fontWeight: 600 }}>Change Password</div>
      </div>

      {step === 'idle' && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
            We'll send a verification code to <span style={{ color: 'white' }}>{currentUser.email}</span> to confirm it's you.
          </div>
          {error && (
            <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={sendCode}
            disabled={loading}
            style={{ ...btnStyle, background: 'rgba(255,255,255,0.08)', color: 'white', border: '1px solid var(--border-medium)', opacity: loading ? 0.6 : 1 }}
          >
            <Mail size={14} /> {loading ? 'Sending...' : 'Send Verification Code'}
          </button>
        </>
      )}

      {step === 'verify' && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>
            Enter the 6-digit code sent to <span style={{ color: 'white' }}>{currentUser.email}</span>
          </div>
          {previewUrl && (
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-block', marginBottom: 12, fontSize: 12, color: 'var(--accent-blue)', textDecoration: 'underline' }}
            >
              View email (Ethereal test preview)
            </a>
          )}
          <input
            value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            maxLength={6}
            style={{
              width: '100%', padding: '12px 14px', borderRadius: 6, marginBottom: 12,
              background: 'rgba(255,255,255,0.07)', border: '1px solid var(--border-medium)',
              color: 'white', fontFamily: 'DM Mono', fontSize: 22, letterSpacing: 8,
              textAlign: 'center', outline: 'none',
            }}
          />
          {error && (
            <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
              {error}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={verifyCode}
              disabled={loading || code.length !== 6}
              style={{ ...btnStyle, background: 'var(--accent-primary)', color: 'white', opacity: (loading || code.length !== 6) ? 0.6 : 1 }}
            >
              {loading ? 'Verifying...' : 'Verify'}
            </button>
            <button
              type="button"
              onClick={() => { setStep('idle'); setCode(''); setError(''); }}
              style={{ ...btnStyle, background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border-medium)' }}
            >
              Cancel
            </button>
          </div>
        </>
      )}

      {step === 'new-pw' && (
        <>
          <div style={{ fontSize: 13, color: 'var(--accent-green)', marginBottom: 12 }}>
            ✓ Email verified. Enter your new password.
          </div>
          <div style={{ position: 'relative', marginBottom: 12 }}>
            <input
              value={newPw}
              onChange={e => setNewPw(e.target.value)}
              placeholder="New password"
              type={showPw ? 'text' : 'password'}
              style={{
                width: '100%', padding: '12px 44px 12px 14px', borderRadius: 6,
                background: 'rgba(255,255,255,0.07)', border: '1px solid var(--border-medium)',
                color: 'white', fontSize: 14, outline: 'none',
              }}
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
              {showPw ? <EyeOff size={16} /> : <EyeIcon size={16} />}
            </button>
          </div>
          {error && (
            <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 13, color: '#ff8a95' }}>
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={saveNewPassword}
            disabled={loading}
            style={{ ...btnStyle, background: 'var(--accent-primary)', color: 'white', opacity: loading ? 0.6 : 1 }}
          >
            <Save size={14} /> {loading ? 'Saving...' : 'Save New Password'}
          </button>
        </>
      )}

      {step === 'done' && (
        <div style={{ fontSize: 14, color: 'var(--accent-green)' }}>
          ✓ Password changed successfully!
        </div>
      )}
    </div>
  );
}

export default function AccountView() {
  const {
    myListItems, watchHistory, currentUser,
    userProfile, setUserProfile, handleSignOut, setCurrentView,
  } = useContext(AppContext);

  const [profile, setProfile] = useState(() => userProfile || {
    name: currentUser?.username || '',
    email: currentUser?.email || '',
    plan: 'Premium',
  });
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimerRef = useRef(null);

  useEffect(() => {
    if (userProfile) setProfile(userProfile);
  }, [userProfile]);

  useEffect(() => () => {
    clearTimeout(savedTimerRef.current);
  }, []);

  if (!currentUser) {
    return (
      <motion.div className="page-shell" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <div className="empty-state">
          <User size={48} className="empty-icon" />
          <div className="empty-title">Sign in to manage your account</div>
          <div className="empty-sub">Sync your My List, watch history, and settings across all your devices.</div>
          <button type="button" className="btn-play" onClick={() => setCurrentView('login')}>
            SIGN IN / REGISTER
          </button>
        </div>
      </motion.div>
    );
  }

  const handleSave = () => {
    setUserProfile(profile);
    setEditing(false);
    setSaved(true);
    clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setSaved(false), 2000);
  };

  const moviesInList = (myListItems || []).filter(item => item.type === 'movie').length;
  const showsInList = (myListItems || []).filter(item => item.type === 'tv').length;

  const stats = [
    { icon: <Film size={20} />, label: 'Movies in List', value: moviesInList },
    { icon: <Tv size={20} />, label: 'Shows in List', value: showsInList },
    { icon: <EyeIcon size={20} />, label: 'Titles Watched', value: (watchHistory || []).length },
    {
      icon: <Clock size={20} />,
      label: 'Member Since',
      value: currentUser?.createdAt
        ? new Date(currentUser.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
        : 'N/A',
    },
  ];

  return (
    <motion.div className="page-shell" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="page-container-narrow">
        <h1 className="font-display" style={{ fontSize: 'clamp(30px, 4vw, 38px)', letterSpacing: 2, marginBottom: 24 }}>
          Account
        </h1>

        {/* Profile Card */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 24, flexWrap: 'wrap' }}>
            <div style={{
              width: 68, height: 68, borderRadius: '50%', background: 'var(--accent-primary)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 26, fontWeight: 700, fontFamily: 'Bebas Neue', letterSpacing: 2, flexShrink: 0,
              boxShadow: '0 0 24px var(--accent-shadow)',
            }}>
              {(profile.name || currentUser.username || 'U').substring(0, 2).toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: 21, fontWeight: 600 }}>{profile.name || currentUser.username}</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>@{currentUser.username}</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Crown size={14} color="var(--accent-gold)" /> {profile.plan || 'Premium'} Plan
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>Display Name</label>
              <input
                value={profile.name}
                disabled={!editing}
                onChange={e => setProfile({ ...profile, name: e.target.value })}
                style={{
                  width: '100%', padding: '11px 14px', borderRadius: 6,
                  background: editing ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
                  border: `1px solid ${editing ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                  color: 'white', fontSize: 14, outline: 'none', transition: 'all 0.2s',
                }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>Email</label>
              <input
                value={profile.email}
                disabled={!editing}
                onChange={e => setProfile({ ...profile, email: e.target.value })}
                style={{
                  width: '100%', padding: '11px 14px', borderRadius: 6,
                  background: editing ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
                  border: `1px solid ${editing ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                  color: 'white', fontSize: 14, outline: 'none', transition: 'all 0.2s',
                }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>Username (read-only)</label>
              <div style={{
                padding: '11px 14px', borderRadius: 6,
                background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)', fontSize: 14,
              }}>
                {currentUser.username}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
            {!editing ? (
              <button
                type="button"
                onClick={() => setEditing(true)}
                style={{
                  padding: '10px 22px', minHeight: 42, borderRadius: 6, border: '1px solid var(--border-medium)',
                  background: 'rgba(255,255,255,0.08)', color: 'white', cursor: 'pointer',
                  fontSize: 13, fontWeight: 500, transition: 'all 0.2s',
                }}
              >
                Edit Profile
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleSave}
                  style={{
                    padding: '10px 22px', minHeight: 42, borderRadius: 6, border: 'none',
                    background: 'var(--accent-primary)', color: 'white', cursor: 'pointer',
                    fontSize: 13, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6,
                  }}
                >
                  <Save size={14} /> Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => { setEditing(false); setProfile(userProfile || profile); }}
                  style={{
                    padding: '10px 22px', minHeight: 42, borderRadius: 6, border: '1px solid var(--border-medium)',
                    background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer',
                    fontSize: 13,
                  }}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
          {saved && (
            <div style={{ marginTop: 12, fontSize: 13, color: 'var(--accent-green)' }}>
              ✓ Profile saved successfully
            </div>
          )}
        </div>

        {/* Change Password */}
        <ChangePasswordCard currentUser={currentUser} />

        {/* Stats Grid */}
        <div className="stats-grid">
          {stats.map((s, i) => (
            <motion.div
              key={s.label}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06 }}
              style={{
                background: 'var(--bg-surface)', borderRadius: 12, padding: 18,
                border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', gap: 14,
              }}
            >
              <div style={{
                width: 44, height: 44, borderRadius: 10,
                background: 'var(--accent-soft)', display: 'flex',
                alignItems: 'center', justifyContent: 'center', color: 'var(--accent-primary)', flexShrink: 0,
              }}>
                {s.icon}
              </div>
              <div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{s.value}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{s.label}</div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Danger Zone */}
        <div className="surface-card" style={{ borderColor: 'var(--accent-border)' }}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6, color: 'var(--accent-primary)' }}>Danger Zone</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
            Delete your local account data and sign out. This cannot be undone.
          </div>
          <button
            type="button"
            onClick={() => {
              if (window.confirm('Are you sure? This will permanently delete your account data on this device.')) {
                const username = currentUser.username;
                ['mylist', 'mylist-meta', 'history', 'settings', 'profile', 'reactions', 'recent-searches', 'playback-positions-v1', 'player-prefs-v1'].forEach(k => {
                  try { localStorage.removeItem(`nova-${username}-${k}`); } catch {}
                });
                try {
                  const accounts = JSON.parse(localStorage.getItem('nova-accounts')) || [];
                  localStorage.setItem('nova-accounts', JSON.stringify(accounts.filter(a => a.username !== username)));
                } catch {}
                handleSignOut();
              }
            }}
            style={{
              padding: '10px 20px', minHeight: 42, borderRadius: 6, border: '1px solid var(--accent-border)',
              background: 'var(--accent-soft)', color: 'var(--accent-primary)', cursor: 'pointer',
              fontSize: 13, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <Trash2 size={14} /> Delete Account
          </button>
        </div>
      </div>
    </motion.div>
  );
}

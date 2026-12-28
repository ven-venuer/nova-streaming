import React, { useContext, useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Monitor, Volume2, Globe, Bell, Shield, ShieldCheck, Palette, Save } from 'lucide-react';
import { AppContext } from '../App.jsx';
import { getPlayerPreferences, savePlayerPreferences } from '../streaming/playbackState.js';

const Toggle = ({ value, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={Boolean(value)}
    aria-label={label}
    onClick={() => onChange(!value)}
    style={{
      width: 48, height: 28, borderRadius: 999, cursor: 'pointer',
      background: value ? 'var(--accent-primary)' : 'rgba(255,255,255,0.16)',
      border: 'none', transition: 'background 0.2s', position: 'relative', flexShrink: 0,
      padding: 0,
    }}
  >
    <span style={{
      width: 22, height: 22, borderRadius: '50%', background: 'white',
      position: 'absolute', top: 3,
      left: value ? 23 : 3, transition: 'left 0.2s',
      boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
    }} />
  </button>
);

const SettingRow = ({ icon, label, description, children }) => (
  <div className="setting-row">
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 200 }}>
      <div style={{
        width: 40, height: 40, borderRadius: 10,
        background: 'var(--accent-soft)', display: 'flex',
        alignItems: 'center', justifyContent: 'center', color: 'var(--accent-primary)', flexShrink: 0,
      }}>
        {icon}
      </div>
      <div>
        <div style={{ fontSize: 14, fontWeight: 500 }}>{label}</div>
        {description && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{description}</div>}
      </div>
    </div>
    <div style={{ flexShrink: 0 }}>{children}</div>
  </div>
);

function defaults() {
  return {
    autoplay: true,
    autoNextEpisode: true,
    blockPopups: true,
    quality: 'auto',
    volume: 80,
    language: 'en',
    subtitles: true,
    notifications: true,
    newReleases: true,
    recommendations: false,
    matureContent: false,
    accentColor: 'red',
  };
}

export default function SettingsView() {
  const { userSettings, setUserSettings, applyAccentColor, accentColors } = useContext(AppContext);

  const [settings, setSettings] = useState(() => ({ ...defaults(), ...(userSettings || {}) }));
  const [saved, setSaved] = useState(false);
  const saveTimerRef = useRef(null);

  useEffect(() => () => clearTimeout(saveTimerRef.current), []);

  useEffect(() => {
    if (userSettings) setSettings(prev => ({ ...prev, ...userSettings }));
  }, [userSettings]);

  const update = (key, val) => {
    const next = { ...settings, [key]: val };
    setSettings(next);
    setUserSettings(next);
    if (key === 'accentColor') {
      applyAccentColor(val);
    }
    if (key === 'blockPopups') {
      savePlayerPreferences({
        blockPopups: Boolean(val),
        ...(val ? { sandboxDisabledProviders: [] } : {}),
      });
    }
  };

  const handleSave = () => {
    setUserSettings(settings);
    setSaved(true);
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setSaved(false), 2000);
  };

  const selectStyle = {
    background: 'rgba(255,255,255,0.08)', border: '1px solid var(--border-medium)',
    color: 'white', padding: '9px 14px', minHeight: 40, borderRadius: 6,
    fontSize: 13, cursor: 'pointer', outline: 'none',
  };
  const optionStyle = { background: 'var(--bg-elevated)', color: 'white' };

  return (
    <motion.div className="page-shell" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="page-container-narrow">
        <h1 className="font-display" style={{ fontSize: 'clamp(30px, 4vw, 38px)', letterSpacing: 2, marginBottom: 24 }}>
          Settings
        </h1>

        {/* Playback */}
        <div className="surface-card" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 2, color: 'var(--text-muted)', textTransform: 'uppercase', padding: '10px 0 6px' }}>
            Playback
          </div>
          <SettingRow icon={<Monitor size={18} />} label="Auto-play" description="Automatically start playing when you open a title">
            <Toggle label="Auto-play" value={settings.autoplay} onChange={v => update('autoplay', v)} />
          </SettingRow>
          <SettingRow icon={<Monitor size={18} />} label="Auto Next Episode" description="Automatically play the next episode when one ends">
            <Toggle label="Auto Next Episode" value={settings.autoNextEpisode} onChange={v => update('autoNextEpisode', v)} />
          </SettingRow>
          <SettingRow
            icon={<ShieldCheck size={18} />}
            label="Block New-Tab Popups"
            description="Stops embed players from auto-opening ad tabs or hijacking your screen (recommended for Smart TVs & mobile)"
          >
            <Toggle
              label="Block New-Tab Popups"
              value={settings.blockPopups !== false && getPlayerPreferences().blockPopups !== false}
              onChange={v => update('blockPopups', v)}
            />
          </SettingRow>
          <SettingRow icon={<Monitor size={18} />} label="Preferred Quality" description="Choose your default streaming quality">
            <select aria-label="Preferred Quality" value={settings.quality} onChange={e => update('quality', e.target.value)} style={selectStyle}>
              <option style={optionStyle} value="auto">Auto</option>
              <option style={optionStyle} value="4k">4K Ultra HD</option>
              <option style={optionStyle} value="1080p">1080p Full HD</option>
              <option style={optionStyle} value="720p">720p HD</option>
              <option style={optionStyle} value="480p">480p SD</option>
            </select>
          </SettingRow>
          <SettingRow icon={<Volume2 size={18} />} label={`Default Volume — ${settings.volume}%`} description="Set your preferred default volume level">
            <input
              type="range"
              aria-label="Default Volume"
              min="0"
              max="100"
              value={settings.volume}
              onChange={e => update('volume', Number(e.target.value))}
              style={{ width: 130, accentColor: 'var(--accent-primary)', cursor: 'pointer' }}
            />
          </SettingRow>
        </div>

        {/* Language */}
        <div className="surface-card" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 2, color: 'var(--text-muted)', textTransform: 'uppercase', padding: '10px 0 6px' }}>
            Language & Accessibility
          </div>
          <SettingRow icon={<Globe size={18} />} label="Display Language" description="Choose your preferred UI language">
            <select aria-label="Display Language" value={settings.language} onChange={e => update('language', e.target.value)} style={selectStyle}>
              <option style={optionStyle} value="en">English</option>
              <option style={optionStyle} value="es">Español</option>
              <option style={optionStyle} value="fr">Français</option>
              <option style={optionStyle} value="de">Deutsch</option>
              <option style={optionStyle} value="ja">日本語</option>
              <option style={optionStyle} value="ko">한국어</option>
            </select>
          </SettingRow>
          <SettingRow icon={<Globe size={18} />} label="Subtitles" description="Show subtitles by default when available">
            <Toggle label="Subtitles" value={settings.subtitles} onChange={v => update('subtitles', v)} />
          </SettingRow>
        </div>

        {/* Notifications */}
        <div className="surface-card" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 2, color: 'var(--text-muted)', textTransform: 'uppercase', padding: '10px 0 6px' }}>
            Notifications
          </div>
          <SettingRow icon={<Bell size={18} />} label="Push Notifications" description="Receive notifications about your activity">
            <Toggle label="Push Notifications" value={settings.notifications} onChange={v => update('notifications', v)} />
          </SettingRow>
          <SettingRow icon={<Bell size={18} />} label="New Releases" description="Get notified when new movies and shows drop">
            <Toggle label="New Releases" value={settings.newReleases} onChange={v => update('newReleases', v)} />
          </SettingRow>
          <SettingRow icon={<Bell size={18} />} label="Recommendations" description="Receive personalized content recommendations">
            <Toggle label="Recommendations" value={settings.recommendations} onChange={v => update('recommendations', v)} />
          </SettingRow>
        </div>

        {/* Privacy */}
        <div className="surface-card" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 2, color: 'var(--text-muted)', textTransform: 'uppercase', padding: '10px 0 6px' }}>
            Privacy & Content
          </div>
          <SettingRow icon={<Shield size={18} />} label="Mature Content" description="Allow R-rated and mature content to appear in search">
            <Toggle label="Mature Content" value={settings.matureContent} onChange={v => update('matureContent', v)} />
          </SettingRow>
        </div>

        {/* Appearance */}
        <div className="surface-card" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 2, color: 'var(--text-muted)', textTransform: 'uppercase', padding: '10px 0 6px' }}>
            Appearance
          </div>
          <SettingRow icon={<Palette size={18} />} label="Accent Color" description="Choose your preferred accent color for the UI">
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {Object.entries(accentColors).map(([key, c]) => (
                <button
                  key={key}
                  type="button"
                  aria-label={`Set accent color to ${key}`}
                  aria-pressed={settings.accentColor === key}
                  onClick={() => update('accentColor', key)}
                  style={{
                    width: 34, height: 34, borderRadius: '50%', background: c.primary, cursor: 'pointer',
                    border: settings.accentColor === key ? '2px solid white' : '2px solid transparent',
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    boxShadow: settings.accentColor === key ? `0 0 14px ${c.primary}` : 'none',
                    transform: settings.accentColor === key ? 'scale(1.1)' : 'scale(1)',
                  }}
                />
              ))}
            </div>
          </SettingRow>
        </div>

        {/* Save */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 40, flexWrap: 'wrap' }}>
          <button type="button" className="btn-play" onClick={handleSave}>
            <Save size={17} /> Save Settings
          </button>
          {saved && (
            <motion.span initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} style={{ fontSize: 14, color: 'var(--accent-green)' }}>
              ✓ Settings saved!
            </motion.span>
          )}
        </div>
      </div>
    </motion.div>
  );
}

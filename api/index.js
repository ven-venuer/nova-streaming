import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import { getDb } from './db.js';
import { buildProviderEmbedUrl } from '../src/streaming/providers.js';

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.text({ type: 'text/plain', limit: '1mb' }));

// Parse JSON strings sent via navigator.sendBeacon (Content-Type: text/plain)
app.use((req, _res, next) => {
  if (typeof req.body === 'string' && req.body.trim().startsWith('{')) {
    try {
      req.body = JSON.parse(req.body);
    } catch {
      // Leave body untouched if not JSON
    }
  }
  next();
});

// ── Test/DI hook for DB resolution (defaults to MongoDB getDb) ──
let dbResolver = getDb;
export function setDbResolver(fn) {
  dbResolver = typeof fn === 'function' ? fn : getDb;
}

// ── Persistent Session Token Helpers (Stateless HMAC-SHA256, 365-day TTL) ──
const SESSION_COOKIE_NAME = 'nova_session';
const SESSION_TTL_SECONDS = 365 * 24 * 60 * 60; // 1 year
const SESSION_ROLLING_REFRESH_SECONDS = 7 * 24 * 60 * 60; // refresh cookie if >7d old

function getSessionSecret() {
  const base =
    process.env.SESSION_SECRET ||
    process.env.JWT_SECRET ||
    process.env.NOVASTORAGE_MONGODB_URI ||
    process.env.MONGODB_URI ||
    'nova-streaming-local-dev-session-secret';
  return crypto.createHash('sha256').update(`nova-session-v1:${base}`).digest();
}

export function signSessionToken({ username, email, sessionVersion = 1 }, ttlSeconds = SESSION_TTL_SECONDS) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    u: String(username),
    e: String(email || '').toLowerCase(),
    v: Number(sessionVersion) || 1,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload.u !== 'string' || !payload.u.trim()) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req.secure || proto === 'https' || process.env.NODE_ENV === 'production');
}

function setSessionCookie(req, res, token) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractRequestToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  return null;
}

function getSessionFromRequest(req) {
  const token = extractRequestToken(req);
  if (!token) return null;
  return verifySessionToken(token);
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildUsernameFilter(username) {
  const trimmed = String(username || '').trim();
  const lower = trimmed.toLowerCase();
  return {
    $or: [
      { usernameLower: lower },
      { username: { $regex: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') } },
    ],
  };
}

// ── Account Data Sanitization & Merging ──
function sanitizePlaybackPositions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [key, val] of Object.entries(input)) {
    if (!/^(movie|tv):[a-zA-Z0-9_-]{1,32}(:s\d{1,4}:e\d{1,5})?$/.test(key)) continue;
    if (!val || typeof val !== 'object') continue;
    const currentTime = Number(val.currentTime);
    if (!Number.isFinite(currentTime) || currentTime < 5 || currentTime >= 86400) continue;
    const rawDur = Number(val.duration);
    const duration = Number.isFinite(rawDur) && rawDur > 0 && rawDur < 86400 ? Math.floor(rawDur) : 0;
    const rawProg = Number(val.progress);
    const progress = Number.isFinite(rawProg) && rawProg >= 0 && rawProg <= 100
      ? +rawProg.toFixed(1)
      : (duration > 0 ? +Math.min(100, (currentTime / duration) * 100).toFixed(1) : 0);
    const rawUpdated = Number(val.updatedAt);
    const updatedAt = Number.isFinite(rawUpdated) && rawUpdated > 0 ? Math.floor(rawUpdated) : Date.now();
    out[key] = {
      currentTime: Math.floor(currentTime),
      duration,
      progress,
      providerId: typeof val.providerId === 'string' && val.providerId.trim() ? val.providerId.trim().slice(0, 32) : null,
      updatedAt,
    };
  }
  const keys = Object.keys(out);
  if (keys.length > 200) {
    keys
      .sort((a, b) => (out[a]?.updatedAt || 0) - (out[b]?.updatedAt || 0))
      .slice(0, keys.length - 200)
      .forEach((k) => delete out[k]);
  }
  return out;
}

function mergeServerPlaybackPositions(existing, incoming, clearedKeys = []) {
  const merged = { ...sanitizePlaybackPositions(existing) };
  const incomingClean = sanitizePlaybackPositions(incoming);
  for (const [key, val] of Object.entries(incomingClean)) {
    const prev = merged[key];
    if (!prev || val.updatedAt >= prev.updatedAt) {
      merged[key] = val;
    }
  }
  if (Array.isArray(clearedKeys)) {
    for (const k of clearedKeys) {
      if (typeof k === 'string') delete merged[k];
    }
  }
  return sanitizePlaybackPositions(merged);
}

function sanitizeMyListMeta(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  const entries = Object.entries(input).slice(0, 300);
  for (const [id, item] of entries) {
    if (!item || typeof item !== 'object') continue;
    const cleanId = item.tmdbId || item.id || id;
    out[String(id)] = {
      id: cleanId,
      tmdbId: cleanId,
      type: item.type === 'tv' ? 'tv' : 'movie',
      title: typeof item.title === 'string' ? item.title.slice(0, 200) : 'Untitled',
      poster: typeof item.poster === 'string' ? item.poster : null,
      backdrop: typeof item.backdrop === 'string' ? item.backdrop : null,
      thumbnail: typeof item.thumbnail === 'string' ? item.thumbnail : null,
      score: Number.isFinite(Number(item.score)) ? Number(item.score) : 0,
      matchScore: Number.isFinite(Number(item.matchScore)) ? Number(item.matchScore) : 80,
      year: typeof item.year === 'string' ? item.year.slice(0, 10) : '',
      rating: typeof item.rating === 'string' ? item.rating.slice(0, 16) : 'PG-13',
      genre: Array.isArray(item.genre) ? item.genre.slice(0, 10) : [],
      genreNames: Array.isArray(item.genreNames) ? item.genreNames.slice(0, 10) : [],
      description: typeof item.description === 'string' ? item.description.slice(0, 600) : '',
    };
  }
  return out;
}

function sanitizeReactions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  const entries = Object.entries(input).slice(0, 500);
  for (const [id, kind] of entries) {
    if (kind === 'like' || kind === 'dislike') {
      out[String(id)] = kind;
    }
  }
  return out;
}

function sanitizeRecentSearches(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().slice(0, 80);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
    if (out.length >= 10) break;
  }
  return out;
}

function sanitizePlayerPrefs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  if ('preferredProvider' in input) {
    out.preferredProvider = typeof input.preferredProvider === 'string' ? input.preferredProvider.slice(0, 32) : null;
  }
  if ('volume' in input && Number.isFinite(Number(input.volume))) {
    out.volume = Math.max(0, Math.min(1, Number(input.volume)));
  }
  if ('muted' in input) out.muted = Boolean(input.muted);
  if ('playbackRate' in input && Number.isFinite(Number(input.playbackRate))) {
    out.playbackRate = Math.max(0.25, Math.min(4, Number(input.playbackRate)));
  }
  if ('subtitleEnabled' in input) out.subtitleEnabled = Boolean(input.subtitleEnabled);
  if ('subtitleLang' in input && typeof input.subtitleLang === 'string') {
    out.subtitleLang = input.subtitleLang.trim().slice(0, 16) || 'en';
  }
  if (['small', 'medium', 'large'].includes(input.subtitleSize)) {
    out.subtitleSize = input.subtitleSize;
  }
  if ('blockPopups' in input) out.blockPopups = Boolean(input.blockPopups);
  if (Array.isArray(input.sandboxDisabledProviders)) {
    out.sandboxDisabledProviders = Array.from(
      new Set(
        input.sandboxDisabledProviders
          .filter((id) => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id.trim()))
          .map((id) => id.trim().toLowerCase())
      )
    ).slice(0, 20);
  }
  if (Array.isArray(input.sandboxEnabledProviders)) {
    out.sandboxEnabledProviders = Array.from(
      new Set(
        input.sandboxEnabledProviders
          .filter((id) => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id.trim()))
          .map((id) => id.trim().toLowerCase())
      )
    ).slice(0, 20);
  }
  return out;
}

function formatUserAccount(user) {
  return {
    username: user.username,
    email: user.email,
    plan: user.plan || 'Premium',
    createdAt: user.createdAt,
  };
}

function formatUserData(user) {
  return {
    myList: Array.isArray(user.myList) ? user.myList : [],
    myListMeta: user.myListMeta && typeof user.myListMeta === 'object' ? user.myListMeta : {},
    watchHistory: Array.isArray(user.watchHistory) ? user.watchHistory : [],
    playbackPositions: user.playbackPositions && typeof user.playbackPositions === 'object' ? user.playbackPositions : {},
    playerPrefs: user.playerPrefs && typeof user.playerPrefs === 'object' ? user.playerPrefs : null,
    reactions: user.reactions && typeof user.reactions === 'object' ? user.reactions : {},
    recentSearches: Array.isArray(user.recentSearches) ? user.recentSearches : [],
    settings: user.settings && typeof user.settings === 'object' ? user.settings : null,
    profile: user.profile && typeof user.profile === 'object' ? user.profile : null,
    updatedAt: typeof user.updatedAt === 'number' ? user.updatedAt : null,
  };
}

// ── In-memory fallback store for verification codes (also persisted to MongoDB when available) ──
const pendingCodes = new Map();

// ── Email transporter ──
let transporter;

async function initTransporter() {
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    console.log(`📧 Using real SMTP: ${process.env.SMTP_HOST}`);
  } else {
    try {
      const testAccount = await nodemailer.createTestAccount();
      transporter = nodemailer.createTransport({
        host: 'smtp.ethereal.email', port: 587, secure: false,
        auth: { user: testAccount.user, pass: testAccount.pass },
      });
      console.log('📧 Using Ethereal test email');
    } catch {
      console.warn('⚠️  Could not create email transporter');
    }
  }
}

function generateCode() {
  return crypto.randomInt(100000, 999999).toString();
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

async function sendVerificationEmail(to, code, type) {
  if (!transporter) throw new Error('Email not configured');
  const subject = type === 'register' ? 'NOVA — Verify your email' : 'NOVA — Password reset code';
  const html = `
    <div style="font-family: 'Helvetica Neue', Arial, sans-serif; max-width: 480px; margin: 0 auto; background: #0f0f1a; color: white; border-radius: 12px; overflow: hidden; border: 1px solid #222;">
      <div style="padding: 32px; text-align: center; background: linear-gradient(135deg, #e50914 0%, #b20710 100%);">
        <h1 style="margin: 0; font-size: 36px; letter-spacing: 4px;">NOVA</h1>
      </div>
      <div style="padding: 32px; text-align: center;">
        <p style="color: #a0a0b8; font-size: 14px; margin-bottom: 24px;">
          ${type === 'register' ? 'Welcome! Enter this code to verify your email:' : 'Enter this code to reset your password:'}
        </p>
        <div style="font-size: 36px; font-weight: 700; letter-spacing: 8px; color: #e50914; background: rgba(229,9,20,0.1); padding: 16px 0; border-radius: 8px; border: 1px solid rgba(229,9,20,0.3);">
          ${code}
        </div>
        <p style="color: #505068; font-size: 12px; margin-top: 24px;">This code expires in 10 minutes.</p>
      </div>
    </div>
  `;
  const info = await transporter.sendMail({
    from: '"NOVA Streaming" <noreply@nova.stream>', to, subject, html,
  });
  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (previewUrl) console.log(`📨 Preview: ${previewUrl}`);
  return { messageId: info.messageId, previewUrl };
}

// ═══════════════════════════════════════════════════
//  AUTH ROUTES (MongoDB-backed + Persistent 1-Year Sessions)
// ═══════════════════════════════════════════════════

// ── Register ──
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password, guestData } = req.body;
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email, and password are required.' });
    }

    const cleanUsername = String(username).trim();
    const cleanEmail = String(email).toLowerCase().trim();
    const db = await dbResolver();
    const users = db.collection('users');

    // Check duplicates (regex-safe)
    const existingUser = await users.findOne({
      $or: [
        { usernameLower: cleanUsername.toLowerCase() },
        { username: { $regex: new RegExp(`^${escapeRegex(cleanUsername)}$`, 'i') } },
        { email: cleanEmail },
      ],
    });
    if (existingUser) {
      if (existingUser.username.toLowerCase() === cleanUsername.toLowerCase()) {
        return res.status(409).json({ error: 'Username already taken.' });
      }
      return res.status(409).json({ error: 'An account with that email already exists.' });
    }

    // Carry over optional guest data so watch history / favorites / progress aren't lost on sign-up
    const g = guestData && typeof guestData === 'object' ? guestData : {};
    const now = Date.now();
    const account = {
      username: cleanUsername,
      usernameLower: cleanUsername.toLowerCase(),
      email: cleanEmail,
      passwordHash: hashPassword(password),
      sessionVersion: 1,
      plan: 'Premium',
      createdAt: new Date(),
      updatedAt: now,
      myList: Array.isArray(g.myList) ? g.myList.slice(0, 300) : [],
      myListMeta: sanitizeMyListMeta(g.myListMeta),
      watchHistory: Array.isArray(g.watchHistory) ? g.watchHistory.slice(0, 100) : [],
      playbackPositions: sanitizePlaybackPositions(g.playbackPositions),
      playerPrefs: sanitizePlayerPrefs(g.playerPrefs),
      reactions: sanitizeReactions(g.reactions),
      recentSearches: sanitizeRecentSearches(g.recentSearches),
      settings: g.settings && typeof g.settings === 'object' ? g.settings : null,
      profile: { name: cleanUsername, email: cleanEmail, plan: 'Premium' },
    };
    await users.insertOne(account);

    const token = signSessionToken({
      username: account.username,
      email: account.email,
      sessionVersion: account.sessionVersion,
    });
    setSessionCookie(req, res, token);

    res.json({
      success: true,
      token,
      account: formatUserAccount(account),
      data: formatUserData(account),
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── Login ──
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const db = await dbResolver();
    const users = db.collection('users');

    // Find by username or email (regex-safe)
    const input = String(username).trim();
    const inputLower = input.toLowerCase();
    const user = await users.findOne({
      $or: [
        { usernameLower: inputLower },
        { username: { $regex: new RegExp(`^${escapeRegex(input)}$`, 'i') } },
        { email: inputLower },
      ],
    });

    if (!user) {
      return res.status(401).json({ error: 'Account not found. Register first.' });
    }

    if (user.passwordHash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }

    const token = signSessionToken({
      username: user.username,
      email: user.email,
      sessionVersion: user.sessionVersion || 1,
    });
    setSessionCookie(req, res, token);

    res.json({
      success: true,
      token,
      account: formatUserAccount(user),
      data: formatUserData(user),
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── Restore Persistent Session (Cookie or Bearer Token) ──
app.get('/api/auth/session', async (req, res) => {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ authenticated: false, code: 'NO_SESSION', error: 'Not authenticated.' });
    }

    const db = await dbResolver();
    const user = await db.collection('users').findOne(buildUsernameFilter(session.u));
    if (!user) {
      clearSessionCookie(req, res);
      return res.status(401).json({ authenticated: false, code: 'USER_NOT_FOUND', error: 'Account not found.' });
    }

    const userVersion = user.sessionVersion || 1;
    if (session.v !== userVersion) {
      clearSessionCookie(req, res);
      return res.status(401).json({ authenticated: false, code: 'SESSION_REVOKED', error: 'Session expired. Please sign in again.' });
    }

    // Rolling refresh: reissue cookie if older than 7 days so active users stay signed in indefinitely
    const nowSec = Math.floor(Date.now() / 1000);
    let activeToken = extractRequestToken(req);
    if (nowSec - (session.iat || 0) >= SESSION_ROLLING_REFRESH_SECONDS) {
      activeToken = signSessionToken({
        username: user.username,
        email: user.email,
        sessionVersion: userVersion,
      });
      setSessionCookie(req, res, activeToken);
    }

    res.json({
      authenticated: true,
      token: activeToken,
      account: formatUserAccount(user),
      data: formatUserData(user),
    });
  } catch (err) {
    console.error('Session restore error:', err);
    res.status(500).json({ authenticated: false, error: 'Failed to verify session.' });
  }
});

// ── Logout (clears HttpOnly persistent cookie) ──
app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ success: true });
});

// ── Sync full user data (myList, myListMeta, watchHistory, playbackPositions, playerPrefs, reactions, recentSearches, settings, profile) ──
app.post('/api/user/sync', async (req, res) => {
  try {
    const session = getSessionFromRequest(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const targetUsername = session?.u || (typeof body.username === 'string' ? body.username.trim() : '');
    if (!targetUsername) return res.status(400).json({ error: 'Username or active session required.' });

    const {
      myList,
      myListMeta,
      watchHistory,
      playbackPositions,
      clearedPlaybackKeys,
      playerPrefs,
      reactions,
      recentSearches,
      settings,
      profile,
    } = body;

    const db = await dbResolver();
    const users = db.collection('users');
    const filter = buildUsernameFilter(targetUsername);
    const update = {};

    if (Array.isArray(myList)) update.myList = myList.slice(0, 300);
    if (myListMeta && typeof myListMeta === 'object' && !Array.isArray(myListMeta)) {
      update.myListMeta = sanitizeMyListMeta(myListMeta);
    }
    if (Array.isArray(watchHistory)) update.watchHistory = watchHistory.slice(0, 100);
    if (playbackPositions && typeof playbackPositions === 'object' && !Array.isArray(playbackPositions)) {
      // Timestamp-aware merge on server so concurrent PC + phone progress never overwrites newer progress
      const existingDoc = await users.findOne(filter, { projection: { playbackPositions: 1 } });
      update.playbackPositions = mergeServerPlaybackPositions(
        existingDoc?.playbackPositions || {},
        playbackPositions,
        clearedPlaybackKeys
      );
    }
    if (playerPrefs && typeof playerPrefs === 'object') {
      const cleanPrefs = sanitizePlayerPrefs(playerPrefs);
      if (cleanPrefs) update.playerPrefs = cleanPrefs;
    }
    if (reactions && typeof reactions === 'object' && !Array.isArray(reactions)) {
      update.reactions = sanitizeReactions(reactions);
    }
    if (Array.isArray(recentSearches)) {
      update.recentSearches = sanitizeRecentSearches(recentSearches);
    }
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) update.settings = settings;
    if (profile && typeof profile === 'object' && !Array.isArray(profile)) update.profile = profile;

    if (Object.keys(update).length === 0) return res.json({ success: true });

    const updatedAt = Date.now();
    update.updatedAt = updatedAt;
    update.usernameLower = targetUsername.toLowerCase();

    await users.updateOne(filter, { $set: update });
    res.json({ success: true, updatedAt });
  } catch (err) {
    console.error('Sync error:', err);
    res.status(500).json({ error: 'Sync failed.' });
  }
});

// ── Fetch full user data ──
app.get('/api/user/data', async (req, res) => {
  try {
    const session = getSessionFromRequest(req);
    const targetUsername = session?.u || (typeof req.query.username === 'string' ? req.query.username.trim() : '');
    if (!targetUsername) return res.status(400).json({ error: 'Username or active session required.' });

    const db = await dbResolver();
    const user = await db.collection('users').findOne(
      buildUsernameFilter(targetUsername),
      {
        projection: {
          myList: 1,
          myListMeta: 1,
          watchHistory: 1,
          playbackPositions: 1,
          playerPrefs: 1,
          reactions: 1,
          recentSearches: 1,
          settings: 1,
          profile: 1,
          updatedAt: 1,
          _id: 0,
        },
      }
    );

    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json(formatUserData(user));
  } catch (err) {
    console.error('Fetch data error:', err);
    res.status(500).json({ error: 'Failed to fetch data.' });
  }
});

// ── Email verification (persisted to MongoDB when available, with in-memory fallback) ──
app.post('/api/auth/send-code', async (req, res) => {
  const { email, username, passwordHash, type } = req.body;
  if (!email || !type) return res.status(400).json({ error: 'Email and type are required.' });

  const cleanEmail = String(email).toLowerCase().trim();
  const code = generateCode();
  const record = {
    email: cleanEmail,
    code,
    type,
    username,
    passwordHash,
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  pendingCodes.set(cleanEmail, record);

  try {
    const db = await dbResolver();
    await db.collection('verification_codes').updateOne(
      { email: cleanEmail },
      { $set: record },
      { upsert: true }
    );
  } catch {
    // Fallback to in-memory map if DB unavailable
  }

  try {
    const result = await sendVerificationEmail(cleanEmail, code, type);
    console.log(`✅ Code sent to ${cleanEmail}: ${code}`);
    res.json({ success: true, previewUrl: result.previewUrl || null });
  } catch (err) {
    console.error('Failed to send email:', err);
    res.status(500).json({ error: 'Failed to send verification email.' });
  }
});

app.post('/api/auth/verify-code', async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ error: 'Email and code are required.' });

  const cleanEmail = String(email).toLowerCase().trim();
  let pending = pendingCodes.get(cleanEmail) || null;
  if (!pending) {
    try {
      const db = await dbResolver();
      pending = await db.collection('verification_codes').findOne({ email: cleanEmail });
    } catch {
      // Ignore DB lookup errors
    }
  }

  if (!pending) return res.status(400).json({ error: 'No verification code found. Request a new one.' });
  if (Date.now() > pending.expiresAt) {
    pendingCodes.delete(cleanEmail);
    try {
      const db = await dbResolver();
      await db.collection('verification_codes').deleteOne({ email: cleanEmail });
    } catch {}
    return res.status(400).json({ error: 'Code expired. Request a new one.' });
  }
  if (pending.code !== code) return res.status(400).json({ error: 'Incorrect code. Try again.' });

  const result = { success: true, type: pending.type, username: pending.username, passwordHash: pending.passwordHash };
  pendingCodes.delete(cleanEmail);
  try {
    const db = await dbResolver();
    await db.collection('verification_codes').deleteOne({ email: cleanEmail });
  } catch {}
  res.json(result);
});

// ── Password reset ──
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, newPassword } = req.body;
    if (!email || !newPassword) return res.status(400).json({ error: 'Email and new password required.' });

    const db = await dbResolver();
    const result = await db.collection('users').updateOne(
      { email: String(email).toLowerCase().trim() },
      { $set: { passwordHash: hashPassword(newPassword) } }
    );
    if (result.matchedCount === 0) return res.status(404).json({ error: 'Account not found.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// ── Subtitle proxy (Wyzie Subs) ──
app.get('/api/subtitles', async (req, res) => {
  try {
    const { id, season, episode, language } = req.query;
    if (!id || !/^\d{1,12}$/.test(String(id))) {
      return res.status(400).json({ error: 'TMDB or IMDB ID required.' });
    }

    const apiKey = process.env.WYZIE_API_KEY;
    if (apiKey) {
      try {
        const params = new URLSearchParams({ id: String(id), language: language || 'en', key: apiKey });
        if (season) params.set('season', String(season));
        if (episode) params.set('episode', String(episode));
        const response = await fetch(`https://sub.wyzie.io/search?${params}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) return res.json(await response.json());
      } catch {
        // Fall through to Cinesrc/OpenSubtitles below
      }
    }

    const isTv = season !== undefined || episode !== undefined;
    const tracks = await fetchTitleSubtitles({
      id: String(id),
      mediaType: isTv ? 'tv' : 'movie',
      season: season ? Number(season) : undefined,
      episode: episode ? Number(episode) : undefined,
    });
    return res.json(
      tracks.map((track) => ({
        display: track.label,
        language: track.lang,
        url: track.url,
        format: track.format,
      })),
    );
  } catch (err) {
    console.error('Subtitle proxy error:', err);
    res.status(502).json({ error: 'Failed to fetch subtitles.' });
  }
});

// ── Authorized Streaming Source Resolution (NOVA Native) ──
function parseAuthorizedCatalog() {
  const raw = process.env.AUTHORIZED_STREAM_CATALOG_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function validateServerStreamUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function detectServerStreamFormat(url, mimeType = '') {
  const mime = String(mimeType || '').toLowerCase();
  const lower = String(url || '').toLowerCase();
  if (mime.includes('mpegurl') || /\.m3u8(\?|$|#)/.test(lower)) return 'hls';
  if (mime.includes('dash+xml') || /\.mpd(\?|$|#)/.test(lower)) return 'dash';
  if (mime.includes('mp4') || /\.mp4(\?|$|#)/.test(lower)) return 'mp4';
  if (mime.includes('webm') || /\.webm(\?|$|#)/.test(lower)) return 'webm';
  return 'unknown';
}

const extractedStreamCache = new Map();
const EXTRACTED_STREAM_TTL_MS = 10 * 60 * 1000;

function getExtractionResolverUrl() {
  const configured = validateServerStreamUrl(process.env.NOVA_HLS_RESOLVER_URL || '');
  if (configured) return configured.replace(/\/+$/, '');
  if (process.env.VERCEL || process.env.NODE_ENV === 'production' || process.env.NODE_TEST_CONTEXT) {
    return '';
  }
  return 'http://127.0.0.1:3456';
}

async function extractNativeStream({ id, mediaType, season, episode }) {
  if (!/^\d{1,12}$/.test(id)) return null;
  const resolver = getExtractionResolverUrl();
  if (!resolver) return null;

  const cacheKey = mediaType === 'tv' ? `tv:${id}:s${season}:e${episode}` : `movie:${id}`;
  const cached = extractedStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < EXTRACTED_STREAM_TTL_MS) {
    return cached.manifestUrl;
  }

  const media = {
    id,
    type: mediaType,
    season: mediaType === 'tv' ? season : undefined,
    episode: mediaType === 'tv' ? episode : undefined,
  };
  const embedCandidates = [
    { providerId: 'cinesrc', url: buildProviderEmbedUrl('cinesrc', media, { autoPlay: true, muted: true }), timeoutMs: 15000 },
    { providerId: 'vidnest', url: buildProviderEmbedUrl('vidnest', media), timeoutMs: 15000 },
  ].filter((candidate) => candidate.url);

  // Skip candidates whose encode is known-broken for this title (negative cache).
  const activeCandidates = [];
  for (const candidate of embedCandidates) {
    if (!(await isBrokenCandidate(cacheKey, candidate.providerId))) {
      activeCandidates.push(candidate);
    }
  }
  if (!activeCandidates.length) return null;

  // Race candidates in parallel: first verified manifest wins, losers abort.
  // (BingeAPI extraction is excluded — its Turnstile gate never passes from
  // datacenter egress, so it only added a guaranteed 12s stall.)
  const controllers = activeCandidates.map(() => new AbortController());
  const attempts = activeCandidates.map(async (candidate, index) => {
    const timeoutTimer = setTimeout(() => controllers[index].abort(), candidate.timeoutMs + 15000);
    try {
      const response = await fetch(
        `${resolver}/api/hls?url=${encodeURIComponent(candidate.url)}&autoClick=true&timeout=${candidate.timeoutMs}`,
        { signal: controllers[index].signal }
      );
      if (!response.ok) throw new Error(`resolver HTTP ${response.status}`);
      const data = await response.json();
      const manifestUrl = validateServerStreamUrl(data?.manifestUrl);
      if (!manifestUrl) throw new Error('no manifest');
      if ((await verifyManifestPlayback(manifestUrl)) === 'broken') {
        await markBrokenCandidate(cacheKey, candidate.providerId).catch(() => {});
        throw new Error('broken segments');
      }
      return manifestUrl;
    } finally {
      clearTimeout(timeoutTimer);
    }
  });

  try {
    const manifestUrl = await Promise.any(attempts);
    controllers.forEach((controller) => controller.abort());
    extractedStreamCache.set(cacheKey, { manifestUrl, fetchedAt: Date.now() });
    return manifestUrl;
  } catch {
    return null;
  }
}

// ── Persistent cache for extracted streams (survives serverless cold starts) ──
const PERSISTENT_STREAM_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Negative cache: remembers candidates whose encodes 404 on segments, so
// repeat attempts fail over instantly instead of re-extracting dead streams.
const BROKEN_CANDIDATE_TTL_MS = 24 * 60 * 60 * 1000;
const brokenCandidateMemory = new Map();

async function isBrokenCandidate(cacheKey, providerId) {
  const key = `${cacheKey}|${providerId}`;
  const memoryHit = brokenCandidateMemory.get(key);
  if (memoryHit && Date.now() - memoryHit < BROKEN_CANDIDATE_TTL_MS) return true;
  try {
    const db = await dbResolver();
    const doc = await db.collection('broken_manifests').findOne({ _id: key });
    return Boolean(doc && Date.now() - Number(doc.fetchedAt || 0) < BROKEN_CANDIDATE_TTL_MS);
  } catch {
    return false;
  }
}

async function markBrokenCandidate(cacheKey, providerId) {
  const key = `${cacheKey}|${providerId}`;
  brokenCandidateMemory.set(key, Date.now());
  const db = await dbResolver();
  await db.collection('broken_manifests').updateOne(
    { _id: key },
    { $set: { fetchedAt: Date.now() } },
    { upsert: true },
  );
}

async function getPersistentStreamCache(cacheKey) {
  const db = await dbResolver();
  const doc = await db.collection('extracted_streams').findOne({ _id: cacheKey });
  if (!doc || typeof doc.manifestUrl !== 'string') return null;
  if (Date.now() - Number(doc.fetchedAt || 0) > PERSISTENT_STREAM_TTL_MS) return null;
  return doc;
}

async function setPersistentStreamCache(cacheKey, manifestUrl, subtitles, skipSegments = []) {
  const db = await dbResolver();
  await db.collection('extracted_streams').updateOne(
    { _id: cacheKey },
    {
      $set: {
        manifestUrl,
        subtitles: Array.isArray(subtitles) ? subtitles : [],
        skipSegments: Array.isArray(skipSegments) ? skipSegments : [],
        fetchedAt: Date.now(),
      },
    },
    { upsert: true },
  );
}

// Some Nebula encodes are incomplete: the master/variant playlists exist but
// init/segment files 404, leaving the player stuck buffering forever. Verify
// the first variant's init + first segment before trusting a Nebula manifest.
// Returns 'ok' | 'broken' (definitive 404/410) | 'unknown' (network error).
async function verifyManifestPlayback(manifestUrl) {
  let parsed;
  try {
    parsed = new URL(manifestUrl);
  } catch {
    return 'unknown';
  }
  if (
    !parsed.hostname.toLowerCase().endsWith('bright67.online') &&
    process.env.NOVA_VERIFY_ALL_MANIFESTS !== '1'
  ) {
    return 'ok';
  }

  const fetchText = async (url) => {
    const response = await fetch(url, {
      headers: { Accept: 'application/vnd.apple.mpegurl, text/plain, */*' },
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 404 || response.status === 410) return { broken: true };
    if (!response.ok) return { unknown: true };
    return { text: await response.text() };
  };
  const fetchRange = async (url) => {
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-1023' },
      signal: AbortSignal.timeout(3000),
    });
    return response.status;
  };

  try {
    const master = await fetchText(manifestUrl);
    if (master.broken) return 'broken';
    if (master.unknown || !master.text?.trimStart().startsWith('#EXTM3U')) return 'unknown';

    const masterLines = master.text.split(/\r?\n/);
    const variantUri = masterLines.find((line) => line.trim() && !line.trim().startsWith('#'));
    let variantText = master.text;
    let variantUrl = manifestUrl;
    if (variantUri) {
      variantUrl = new URL(variantUri.trim(), manifestUrl).href;
      const variant = await fetchText(variantUrl);
      if (variant.broken) return 'broken';
      if (variant.unknown || !variant.text?.trimStart().startsWith('#EXTM3U')) return 'unknown';
      variantText = variant.text;
    }

    const targets = [];
    const mapMatch = variantText.match(/#EXT-X-MAP:URI="([^"]+)"/);
    if (mapMatch) targets.push(new URL(mapMatch[1], variantUrl).href);
    const firstSegment = variantText.split(/\r?\n/).find((line) => line.trim() && !line.trim().startsWith('#'));
    if (firstSegment) targets.push(new URL(firstSegment.trim(), variantUrl).href);
    if (!targets.length) return 'unknown';

    const statuses = await Promise.all(targets.map((target) => fetchRange(target)));
    if (statuses.some((status) => status === 404 || status === 410)) return 'broken';
    if (statuses.some((status) => status !== 200 && status !== 206)) return 'unknown';
    return 'ok';
  } catch {
    return 'unknown';
  }
}

// ── Subtitles for extracted (NOVA Native) streams ──
// Cinesrc's embed player searches its subtitles API (OpenSubtitles-backed,
// files hosted on subs.bright67.online). The same search works server-side
// without a browser session, so extracted streams can ship real tracks.
const subtitleTrackCache = new Map();
const SUBTITLE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_SUBTITLE_TRACKS = 15;
const SUBTITLE_LANG_ALIASES = { pb: 'pt-BR' };

function normalizeSubtitleTracks(rawSubtitles) {
  if (!Array.isArray(rawSubtitles)) return [];
  const seen = new Set();
  const tracks = [];

  for (const entry of rawSubtitles) {
    if (!entry || typeof entry !== 'object') continue;
    const upstreamUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!upstreamUrl) continue;
    const validated = validateServerStreamUrl(upstreamUrl);
    if (!validated) continue;

    const rawLang = typeof entry.language === 'string' && entry.language.trim()
      ? entry.language.trim()
      : 'und';
    const lang = SUBTITLE_LANG_ALIASES[rawLang.toLowerCase()] || rawLang;
    const forced = entry.forced === true;
    const hearingImpaired = entry.isHearingImpaired === true;
    let label = typeof entry.display === 'string' && entry.display.trim()
      ? entry.display.trim()
      : rawLang;
    if (forced && !/forced/i.test(label)) label = `${label} (Forced)`;
    if (hearingImpaired && !/sdh/i.test(label)) label = `${label} (SDH)`;

    const dedupeKey = `${lang.toLowerCase()}|${label.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    tracks.push({
      label,
      lang,
      url: `/api/subtitle-proxy?url=${encodeURIComponent(validated)}`,
      format: typeof entry.format === 'string' && entry.format.trim() ? entry.format.trim().toLowerCase() : 'srt',
      forced,
      hearingImpaired,
      matchScore: Number.isFinite(Number(entry.matchScore)) ? Number(entry.matchScore) : 0,
    });
  }

  tracks.sort((a, b) => {
    const aEn = a.lang.toLowerCase().startsWith('en') ? 0 : 1;
    const bEn = b.lang.toLowerCase().startsWith('en') ? 0 : 1;
    if (aEn !== bEn) return aEn - bEn;
    if (a.forced !== b.forced) return a.forced ? 1 : -1;
    if (a.hearingImpaired !== b.hearingImpaired) return a.hearingImpaired ? 1 : -1;
    return b.matchScore - a.matchScore;
  });

  return tracks.slice(0, MAX_SUBTITLE_TRACKS).map(({ matchScore, hearingImpaired, ...track }) => track);
}

async function fetchVdrkSubtitles({ id, mediaType, season, episode }) {
  const path = mediaType === 'tv'
    ? `https://sub.vdrk.site/v2/tv/${encodeURIComponent(id)}/${season}/${episode}`
    : `https://sub.vdrk.site/v2/movie/${encodeURIComponent(id)}`;
  const response = await fetch(path, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => null);
  const list = Array.isArray(data) ? data : data?.subtitles;
  return normalizeSubtitleTracks(
    (Array.isArray(list) ? list : []).map((entry) => ({
      url: entry.url || entry.file || entry.link,
      language: entry.language || entry.lang,
      display: entry.label || entry.language_name || entry.lang,
      format: entry.format,
      forced: entry.forced === true,
      isHearingImpaired: entry.isHearingImpaired === true,
      matchScore: entry.matchScore,
    })),
  );
}

async function fetchTitleSubtitles({ id, mediaType, season, episode }) {
  const cacheKey = mediaType === 'tv' ? `tv:${id}:s${season}:e${episode}` : `movie:${id}`;
  const cached = subtitleTrackCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SUBTITLE_CACHE_TTL_MS) {
    return cached.tracks;
  }

  const searchUrl = process.env.NOVA_SUBTITLES_SEARCH_URL || 'https://cinesrc.st/api/subtitles/search';
  const useFallbacks = !process.env.NOVA_SUBTITLES_SEARCH_URL;
  const body = mediaType === 'tv'
    ? { tmdbId: id, season: String(season || 1), episode: String(episode || 1), builtInSubtitles: [] }
    : { tmdbId: id, builtInSubtitles: [] };

  let tracks = [];
  try {
    const response = await fetch(searchUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Origin: 'https://cinesrc.st',
        Referer: 'https://cinesrc.st/',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const data = await response.json().catch(() => null);
      tracks = normalizeSubtitleTracks(data?.subtitles);
    }
  } catch {
    tracks = [];
  }

  if (!tracks.length && useFallbacks) {
    tracks = await fetchVdrkSubtitles({ id, mediaType, season, episode }).catch(() => []);
  }

  if (tracks.length) {
    subtitleTrackCache.set(cacheKey, { tracks, fetchedAt: Date.now() });
  }
  return tracks;
}

// ── Skip intro / recap / credits (TheIntroDB, same API Cinesrc uses) ──
const skipSegmentCache = new Map();
const SKIP_SEGMENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SKIP_SEGMENT_LABELS = {
  recap: 'Skip Recap',
  intro: 'Skip Intro',
  credits: 'Skip Credits',
};

function normalizeSkipSegments(data) {
  if (!data || typeof data !== 'object') return [];
  const segments = [];
  for (const type of ['recap', 'intro', 'credits']) {
    const list = Array.isArray(data[type]) ? data[type] : [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const startSec = entry.start_ms == null ? 0 : Number(entry.start_ms) / 1000;
      const endSec = entry.end_ms == null ? null : Number(entry.end_ms) / 1000;
      if (!Number.isFinite(startSec) || startSec < 0) continue;
      if (endSec != null && (!Number.isFinite(endSec) || endSec <= startSec)) continue;
      segments.push({
        type,
        label: SKIP_SEGMENT_LABELS[type],
        startSec,
        endSec: endSec != null && Number.isFinite(endSec) ? endSec : null,
      });
    }
  }
  return segments.sort((a, b) => a.startSec - b.startSec);
}

async function fetchTitleSkipSegments({ id, mediaType, season, episode }) {
  const cacheKey = mediaType === 'tv' ? `tv:${id}:s${season}:e${episode}` : `movie:${id}`;
  const cached = skipSegmentCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SKIP_SEGMENT_CACHE_TTL_MS) {
    return cached.segments;
  }

  const baseUrl = process.env.NOVA_INTRODB_URL || 'https://api.theintrodb.org/v4/media';
  const params = new URLSearchParams({ tmdb_id: String(id) });
  if (mediaType === 'tv') {
    params.set('season', String(season || 1));
    params.set('episode', String(episode || 1));
  }

  let segments = [];
  try {
    const response = await fetch(`${baseUrl}?${params.toString()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      segments = normalizeSkipSegments(await response.json().catch(() => null));
    }
  } catch {
    segments = [];
  }

  if (segments.length) {
    skipSegmentCache.set(cacheKey, { segments, fetchedAt: Date.now() });
  }
  return segments;
}

app.get('/api/stream-source', async (req, res) => {
  try {
    const { tmdbId, type, season, episode } = req.query;
    const id = typeof tmdbId === 'string' ? tmdbId.trim() : '';
    const mediaType = type === 'tv' ? 'tv' : type === 'movie' ? 'movie' : null;

    if (!id || !/^(tt\d{5,12}|\d{1,12})$/.test(id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_MEDIA',
        error: 'Valid tmdbId (or imdbId) is required.',
      });
    }
    if (!mediaType) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_MEDIA',
        error: 'type must be "movie" or "tv".',
      });
    }

    let sNum = null;
    let eNum = null;
    if (mediaType === 'tv') {
      sNum = Number(season || 1);
      eNum = Number(episode || 1);
      if (!Number.isInteger(sNum) || sNum < 1 || !Number.isInteger(eNum) || eNum < 1) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_MEDIA',
          error: 'Valid positive integer season and episode are required for TV.',
        });
      }
    }

    const catalog = parseAuthorizedCatalog();
    if (catalog) {
      const lookupKey = mediaType === 'tv' ? `tv:${id}:s${sNum}:e${eNum}` : `movie:${id}`;
      const fallbackKey = `${mediaType}:${id}`;
      const entry = catalog[lookupKey] || catalog[fallbackKey] || catalog[id];
      const candidateUrl = typeof entry === 'string' ? entry : entry?.url;
      const validUrl = validateServerStreamUrl(candidateUrl);

      if (validUrl) {
        const mimeType = typeof entry === 'object' && entry?.mimeType ? entry.mimeType : '';
        const format = (typeof entry === 'object' && entry?.format) || detectServerStreamFormat(validUrl, mimeType);
        return res.json({
          success: true,
          provider: 'nova_native',
          authorized: true,
          url: validUrl,
          format,
          mimeType: mimeType || (format === 'hls' ? 'application/vnd.apple.mpegurl' : ''),
          subtitles: Array.isArray(entry?.subtitles) ? entry.subtitles : [],
        });
      }
    }

    const baseUrl = validateServerStreamUrl(process.env.AUTHORIZED_STREAM_BASE_URL || '');
    if (baseUrl) {
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const constructed = mediaType === 'tv'
        ? `${cleanBase}/tv/${encodeURIComponent(id)}/s${sNum}e${eNum}/master.m3u8`
        : `${cleanBase}/movie/${encodeURIComponent(id)}/master.m3u8`;
      return res.json({
        success: true,
        provider: 'nova_native',
        authorized: true,
        url: constructed,
        format: 'hls',
        mimeType: 'application/vnd.apple.mpegurl',
        subtitles: [],
      });
    }

    const streamCacheKey = mediaType === 'tv' ? `tv:${id}:s${sNum}:e${eNum}` : `movie:${id}`;

    // Persistent (instance-independent) cache: repeat plays skip extraction.
    const persistedStream = await getPersistentStreamCache(streamCacheKey).catch(() => null);
    if (persistedStream?.manifestUrl && (await verifyManifestPlayback(persistedStream.manifestUrl)) !== 'broken') {
      extractedStreamCache.set(streamCacheKey, {
        manifestUrl: persistedStream.manifestUrl,
        fetchedAt: Date.now(),
      });
      const subtitles = persistedStream.subtitles?.length
        ? persistedStream.subtitles
        : await fetchTitleSubtitles({ id, mediaType, season: sNum, episode: eNum });
      const skipSegments = Array.isArray(persistedStream.skipSegments) && persistedStream.skipSegments.length
        ? persistedStream.skipSegments
        : await fetchTitleSkipSegments({ id, mediaType, season: sNum, episode: eNum });
      return res.json({
        success: true,
        provider: 'nova_native',
        authorized: false,
        url: `/api/hls-proxy?url=${encodeURIComponent(persistedStream.manifestUrl)}`,
        format: 'hls',
        mimeType: 'application/vnd.apple.mpegurl',
        subtitles,
        skipSegments,
        resolvedBy: 'hls-extraction',
      });
    }

    // Fetch subtitles + skip segments concurrently with extraction.
    const subtitlesPromise = fetchTitleSubtitles({
      id,
      mediaType,
      season: sNum,
      episode: eNum,
    });
    const skipSegmentsPromise = fetchTitleSkipSegments({
      id,
      mediaType,
      season: sNum,
      episode: eNum,
    });
    const extractedManifestUrl = await extractNativeStream({
      id,
      mediaType,
      season: sNum,
      episode: eNum,
    });
    if (extractedManifestUrl) {
      const [subtitles, skipSegments] = await Promise.all([subtitlesPromise, skipSegmentsPromise]);
      await setPersistentStreamCache(streamCacheKey, extractedManifestUrl, subtitles, skipSegments).catch(() => {});
      return res.json({
        success: true,
        provider: 'nova_native',
        authorized: false,
        url: `/api/hls-proxy?url=${encodeURIComponent(extractedManifestUrl)}`,
        format: 'hls',
        mimeType: 'application/vnd.apple.mpegurl',
        subtitles,
        skipSegments,
        resolvedBy: 'hls-extraction',
      });
    }

    return res.status(404).json({
      success: false,
      code: 'NO_AUTHORIZED_SOURCE',
      error: 'No authorized direct stream is configured for this title.',
    });
  } catch (err) {
    console.error('Stream source error:', err);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      error: 'Failed to resolve stream source.',
    });
  }
});

// ── HLS Playlist Rewriter & Stream Proxy (CORS-safe playback in NovaPlayer) ──
function isBlockedProxyHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  // Block private IPv4 ranges (SSRF protection)
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  return false;
}

export function rewriteHlsPlaylist(playlistText, baseUrl, proxyPrefix = '/api/hls-proxy?url=') {
  const resolveAndProxy = (rawUri) => {
    const trimmed = String(rawUri || '').trim();
    if (!trimmed) return trimmed;
    try {
      const abs = new URL(trimmed, baseUrl).href;
      return `${proxyPrefix}${encodeURIComponent(abs)}`;
    } catch {
      return trimmed;
    }
  };

  return String(playlistText || '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside #EXT-X-MEDIA, #EXT-X-MAP, #EXT-X-KEY, #EXT-X-I-FRAME-STREAM-INF, etc.
        return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${resolveAndProxy(uri)}"`);
      }
      return resolveAndProxy(trimmed);
    })
    .join('\n');
}

app.options('/api/hls-proxy', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.status(204).end();
});

app.get('/api/hls-proxy', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'Missing url parameter.' });
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid URL.' });
    }

    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || isBlockedProxyHost(parsed.hostname)) {
      return res.status(400).json({ error: 'Disallowed upstream URL.' });
    }

    const upstreamHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let upstream;
    try {
      upstream = await fetch(parsed.href, {
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Content-Type');

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).json({ error: `Upstream returned HTTP ${upstream.status}` });
    }

    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    const finalUrl = upstream.url || parsed.href;

    // Detect HLS playlists by MIME type or #EXTM3U header
    const isLikelyPlaylist =
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl') ||
      /\.m3u8(\?|$|#)/i.test(finalUrl);

    if (isLikelyPlaylist) {
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewriteHlsPlaylist(text, finalUrl, '/api/hls-proxy?url=');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(rewritten);
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'text/plain; charset=utf-8');
      return res.status(upstream.status).send(text);
    }

    // Binary segments, AES-128 keys, init maps, VTT subtitles, MP4
    const buf = Buffer.from(await upstream.arrayBuffer());
    // Fallback check in case an extensionless playlist had a generic content-type
    if (buf.length < 512 * 1024 && buf.subarray(0, 7).toString('utf8') === '#EXTM3U') {
      const rewritten = rewriteHlsPlaylist(buf.toString('utf8'), finalUrl, '/api/hls-proxy?url=');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(rewritten);
    }

    if (upstream.headers.get('content-type')) {
      res.setHeader('Content-Type', upstream.headers.get('content-type'));
    }
    if (upstream.headers.get('content-range')) {
      res.setHeader('Content-Range', upstream.headers.get('content-range'));
    }
    if (upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges'));
    }
    res.setHeader('Content-Length', String(buf.length));
    return res.status(upstream.status).send(buf);
  } catch (err) {
    if (err?.name === 'AbortError') {
      return res.status(504).json({ error: 'Upstream stream timed out.' });
    }
    console.error('HLS proxy error:', err);
    return res.status(502).json({ error: 'Failed to proxy stream.' });
  }
});

// ── Subtitle File Proxy (same-origin, charset-normalized for NovaPlayer) ──
const SUBTITLE_PROXY_MAX_BYTES = 5 * 1024 * 1024;
const SUBTITLE_ENCODING_LABELS = {
  macroman: 'macintosh',
  cp1252: 'windows-1252',
  'cp-1252': 'windows-1252',
  windows1252: 'windows-1252',
  utf8: 'utf-8',
  'utf-8': 'utf-8',
};

function decodeSubtitleBytes(bytes, encodingParam) {
  const buffer = Buffer.from(bytes);
  const rawEncoding = String(encodingParam || '').trim().toLowerCase();
  const label = SUBTITLE_ENCODING_LABELS[rawEncoding];

  if (label && label !== 'utf-8') {
    try {
      // Prefer valid UTF-8 when the upstream already transcoded the file.
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      try {
        return new TextDecoder(label).decode(buffer);
      } catch {
        return new TextDecoder('windows-1252').decode(buffer);
      }
    }
  }
  return new TextDecoder('utf-8').decode(buffer);
}

app.options('/api/subtitle-proxy', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.status(204).end();
});

app.get('/api/subtitle-proxy', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'Missing url parameter.' });
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid URL.' });
    }

    const isLocalTestHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    const protocolAllowed =
      parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocalTestHost);
    if (!protocolAllowed || parsed.username || parsed.password || (!isLocalTestHost && isBlockedProxyHost(parsed.hostname))) {
      return res.status(400).json({ error: 'Disallowed upstream URL.' });
    }

    const upstream = await fetch(parsed.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });

    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `Upstream returned HTTP ${upstream.status}` });
    }

    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > SUBTITLE_PROXY_MAX_BYTES) {
      return res.status(413).json({ error: 'Subtitle file too large.' });
    }

    const text = decodeSubtitleBytes(bytes, parsed.searchParams.get('encoding')).replace(/^\uFEFF/, '');
    const trimmed = text.trimStart();
    if (!trimmed || trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
      return res.status(502).json({ error: 'Upstream did not return a subtitle file.' });
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(text);
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      return res.status(504).json({ error: 'Upstream subtitle timed out.' });
    }
    console.error('Subtitle proxy error:', err);
    return res.status(502).json({ error: 'Failed to proxy subtitles.' });
  }
});

// ── Streaming Source Availability Health Endpoint ──
app.get('/api/sources/health', (req, res) => {
  const catalog = parseAuthorizedCatalog();
  const hasBaseUrl = Boolean(validateServerStreamUrl(process.env.AUTHORIZED_STREAM_BASE_URL || ''));
  res.json({
    status: 'ok',
    authorizedDirectConfigured: Boolean(catalog || hasBaseUrl),
    catalogEntries: catalog ? Object.keys(catalog).length : 0,
    subtitlesConfigured: true,
    timestamp: Date.now(),
  });
});

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const db = await dbResolver();
    await db.command({ ping: 1 });
    res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    res.json({ status: 'ok', db: 'disconnected', error: err.message });
  }
});

// ── Start ──
const PORT = process.env.PORT || 3001;

initTransporter();

if (process.env.NODE_ENV !== 'production' && process.argv[1] && process.argv[1].endsWith('index.js')) {
  app.listen(PORT, () => {
    console.log(`\n🚀 NOVA Auth Server running on http://localhost:${PORT}\n`);
  });
}

export default app;

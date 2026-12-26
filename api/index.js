import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import { getDb } from './db.js';

const app = express();
app.use(cors());
app.use(express.json());

// ── In-memory store for verification codes (short-lived, OK for serverless) ──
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
//  AUTH ROUTES (MongoDB-backed)
// ═══════════════════════════════════════════════════

// ── Register ──
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email, and password are required.' });
    }

    const db = await getDb();
    const users = db.collection('users');

    // Check duplicates
    const existingUser = await users.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${username}$`, 'i') } },
        { email: email.toLowerCase() },
      ]
    });
    if (existingUser) {
      if (existingUser.username.toLowerCase() === username.toLowerCase()) {
        return res.status(409).json({ error: 'Username already taken.' });
      }
      return res.status(409).json({ error: 'An account with that email already exists.' });
    }

    // Create account
    const account = {
      username: username.trim(),
      email: email.toLowerCase().trim(),
      passwordHash: hashPassword(password),
      plan: 'Premium',
      createdAt: new Date(),
      myList: [],
      watchHistory: [],
    };
    await users.insertOne(account);

    // Return safe user object (no password hash)
    res.json({
      success: true,
      account: { username: account.username, email: account.email, plan: account.plan, createdAt: account.createdAt },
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

    const db = await getDb();
    const users = db.collection('users');

    // Find by username or email
    const input = username.trim().toLowerCase();
    const user = await users.findOne({
      $or: [
        { username: { $regex: new RegExp(`^${input}$`, 'i') } },
        { email: input },
      ]
    });

    if (!user) {
      return res.status(401).json({ error: 'Account not found. Register first.' });
    }

    if (user.passwordHash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }

    // Return account + user data
    res.json({
      success: true,
      account: { username: user.username, email: user.email, plan: user.plan || 'Premium', createdAt: user.createdAt },
      data: { myList: user.myList || [], watchHistory: user.watchHistory || [], settings: user.settings || null, profile: user.profile || null },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── Sync user data (myList + watchHistory + settings + profile) ──
app.post('/api/user/sync', async (req, res) => {
  try {
    const { username, myList, watchHistory, settings, profile } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required.' });

    const db = await getDb();
    const update = {};
    if (Array.isArray(myList)) update.myList = myList;
    if (Array.isArray(watchHistory)) update.watchHistory = watchHistory.slice(0, 100);
    if (settings && typeof settings === 'object') update.settings = settings;
    if (profile && typeof profile === 'object') update.profile = profile;

    if (Object.keys(update).length === 0) return res.json({ success: true });

    await db.collection('users').updateOne(
      { username: { $regex: new RegExp(`^${username}$`, 'i') } },
      { $set: update }
    );
    res.json({ success: true });
  } catch (err) {
    console.error('Sync error:', err);
    res.status(500).json({ error: 'Sync failed.' });
  }
});

// ── Fetch user data ──
app.get('/api/user/data', async (req, res) => {
  try {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'Username required.' });

    const db = await getDb();
    const user = await db.collection('users').findOne(
      { username: { $regex: new RegExp(`^${username}$`, 'i') } },
      { projection: { myList: 1, watchHistory: 1, settings: 1, profile: 1, _id: 0 } }
    );

    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json({ myList: user.myList || [], watchHistory: user.watchHistory || [], settings: user.settings || null, profile: user.profile || null });
  } catch (err) {
    console.error('Fetch data error:', err);
    res.status(500).json({ error: 'Failed to fetch data.' });
  }
});

// ── Email verification (for future use / optional) ──
app.post('/api/auth/send-code', async (req, res) => {
  const { email, username, passwordHash, type } = req.body;
  if (!email || !type) return res.status(400).json({ error: 'Email and type are required.' });

  const code = generateCode();
  pendingCodes.set(email.toLowerCase(), {
    code, type, username, passwordHash,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  try {
    const result = await sendVerificationEmail(email, code, type);
    console.log(`✅ Code sent to ${email}: ${code}`);
    res.json({ success: true, previewUrl: result.previewUrl || null });
  } catch (err) {
    console.error('Failed to send email:', err);
    res.status(500).json({ error: 'Failed to send verification email.' });
  }
});

app.post('/api/auth/verify-code', (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ error: 'Email and code are required.' });

  const pending = pendingCodes.get(email.toLowerCase());
  if (!pending) return res.status(400).json({ error: 'No verification code found. Request a new one.' });
  if (Date.now() > pending.expiresAt) {
    pendingCodes.delete(email.toLowerCase());
    return res.status(400).json({ error: 'Code expired. Request a new one.' });
  }
  if (pending.code !== code) return res.status(400).json({ error: 'Incorrect code. Try again.' });

  const result = { success: true, type: pending.type, username: pending.username, passwordHash: pending.passwordHash };
  pendingCodes.delete(email.toLowerCase());
  res.json(result);
});

// ── Password reset ──
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, newPassword } = req.body;
    if (!email || !newPassword) return res.status(400).json({ error: 'Email and new password required.' });

    const db = await getDb();
    const result = await db.collection('users').updateOne(
      { email: email.toLowerCase() },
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
    if (!id) return res.status(400).json({ error: 'TMDB or IMDB ID required.' });

    const apiKey = process.env.WYZIE_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'Subtitle API not configured.' });

    const params = new URLSearchParams({ id, language: language || 'en', key: apiKey });
    if (season) params.set('season', season);
    if (episode) params.set('episode', episode);

    const response = await fetch(`https://sub.wyzie.io/search?${params}`);
    const data = await response.json();
    res.json(data);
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

    // 1. Check configured authorized catalog map (keyed by "movie:<id>" or "tv:<id>:s<S>:e<E>")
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

    // 2. Check optional authorized CDN base URL (for self-hosted/licensed HLS assets)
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

// ── Streaming Source Availability Health Endpoint ──
app.get('/api/sources/health', (req, res) => {
  const catalog = parseAuthorizedCatalog();
  const hasBaseUrl = Boolean(validateServerStreamUrl(process.env.AUTHORIZED_STREAM_BASE_URL || ''));
  res.json({
    status: 'ok',
    authorizedDirectConfigured: Boolean(catalog || hasBaseUrl),
    catalogEntries: catalog ? Object.keys(catalog).length : 0,
    subtitlesConfigured: Boolean(process.env.WYZIE_API_KEY),
    timestamp: Date.now(),
  });
});

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const db = await getDb();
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

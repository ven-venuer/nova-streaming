import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  setPlaybackOwner,
  getPlaybackOwner,
  savePlaybackPosition,
  getPlaybackPosition,
  clearPlaybackPosition,
  getAllPlaybackPositions,
  mergePlaybackPositions,
  replacePlaybackPositions,
  savePlayerPreferences,
  getPlayerPreferences,
  subscribePlaybackState,
} from '../src/streaming/playbackState.js';

import app, {
  setDbResolver,
  signSessionToken,
  verifySessionToken,
} from '../api/index.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

/**
 * Minimal in-memory MongoDB mock implementing the subset of collection operations used by api/index.js.
 */
function createMockDb() {
  const collections = new Map();

  function matchFilter(doc, filter) {
    if (!filter || typeof filter !== 'object') return true;
    for (const [k, cond] of Object.entries(filter)) {
      if (k === '$or' && Array.isArray(cond)) {
        if (!cond.some((sub) => matchFilter(doc, sub))) return false;
        continue;
      }
      const val = doc[k];
      if (cond && typeof cond === 'object' && '$regex' in cond) {
        const re = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(cond.$regex, cond.$options || '');
        if (typeof val !== 'string' || !re.test(val)) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  }

  function applyProjection(doc, projection) {
    if (!projection) return structuredClone(doc);
    const out = {};
    for (const [k, include] of Object.entries(projection)) {
      if (include === 1 && k in doc) {
        out[k] = structuredClone(doc[k]);
      }
    }
    return out;
  }

  return {
    async command() { return { ok: 1 }; },
    collection(name) {
      if (!collections.has(name)) collections.set(name, []);
      const rows = collections.get(name);
      return {
        async findOne(filter, options = {}) {
          const found = rows.find((d) => matchFilter(d, filter));
          return found ? applyProjection(found, options.projection) : null;
        },
        async insertOne(doc) {
          rows.push(structuredClone(doc));
          return { insertedId: rows.length };
        },
        async updateOne(filter, update, options = {}) {
          const idx = rows.findIndex((d) => matchFilter(d, filter));
          if (idx === -1) {
            if (options.upsert && update?.$set) {
              rows.push(structuredClone({ ...filter, ...update.$set }));
              return { matchedCount: 0, upsertedCount: 1 };
            }
            return { matchedCount: 0, modifiedCount: 0 };
          }
          if (update?.$set) {
            Object.assign(rows[idx], structuredClone(update.$set));
          }
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async deleteOne(filter) {
          const idx = rows.findIndex((d) => matchFilter(d, filter));
          if (idx !== -1) {
            rows.splice(idx, 1);
            return { deletedCount: 1 };
          }
          return { deletedCount: 0 };
        },
      };
    },
  };
}

describe('Account-scoped playback state, merging, and subscriptions', () => {
  afterEach(() => {
    setPlaybackOwner(null);
  });

  it('isolates playback positions and player preferences per account', () => {
    const storage = createMemoryStorage();

    setPlaybackOwner('alice');
    assert.equal(getPlaybackOwner(), 'alice');
    savePlaybackPosition({ mediaId: 550, type: 'movie', currentTime: 600, duration: 7200, providerId: 'cinesrc' }, storage);
    savePlayerPreferences({ preferredProvider: 'vidlink', volume: 0.5 }, storage);

    setPlaybackOwner('bob');
    assert.equal(getPlaybackPosition({ mediaId: 550, type: 'movie' }, storage), null);
    assert.equal(getPlayerPreferences(storage).preferredProvider, null);
    savePlaybackPosition({ mediaId: 550, type: 'movie', currentTime: 1800, duration: 7200, providerId: 'vidnest' }, storage);

    setPlaybackOwner('alice');
    assert.equal(getPlaybackPosition({ mediaId: 550, type: 'movie' }, storage).currentTime, 600);
    assert.equal(getPlayerPreferences(storage).preferredProvider, 'vidlink');
  });

  it('merges local and remote playback positions by newest updatedAt and respects clearedKeys', () => {
    const local = {
      'movie:550': { currentTime: 900, duration: 7200, progress: 12.5, providerId: 'cinesrc', updatedAt: 2000 },
      'tv:1399:s1:e1': { currentTime: 100, duration: 3600, progress: 2.8, providerId: 'vidnest', updatedAt: 1000 },
    };
    const remote = {
      'movie:550': { currentTime: 400, duration: 7200, progress: 5.6, providerId: 'vidlink', updatedAt: 1500 },
      'tv:1399:s1:e1': { currentTime: 1200, duration: 3600, progress: 33.3, providerId: 'cinesrc', updatedAt: 3000 },
      'tv:1399:s1:e2': { currentTime: 500, duration: 3600, progress: 13.9, providerId: 'cinesrc', updatedAt: 2500 },
    };

    const merged = mergePlaybackPositions(local, remote, new Set(['tv:1399:s1:e2']));
    assert.equal(merged['movie:550'].currentTime, 900); // local newer
    assert.equal(merged['tv:1399:s1:e1'].currentTime, 1200); // remote newer
    assert.equal(merged['tv:1399:s1:e2'], undefined); // explicitly cleared
  });

  it('notifies subscribers on save/clear and stays silent on replacePlaybackPositions({ silent: true })', () => {
    const storage = createMemoryStorage();
    const events = [];
    const unsub = subscribePlaybackState((evt) => events.push(evt));

    setPlaybackOwner('alice');
    savePlaybackPosition({ mediaId: 550, type: 'movie', currentTime: 120, duration: 3600 }, storage);
    clearPlaybackPosition({ mediaId: 550, type: 'movie' }, storage);
    replacePlaybackPositions(
      { 'movie:550': { currentTime: 300, duration: 3600, progress: 8.3, updatedAt: Date.now() } },
      storage,
      { owner: 'alice', silent: true }
    );

    unsub();
    assert.deepEqual(events.map((e) => e.kind), ['position_saved', 'position_cleared']);
    assert.equal(getAllPlaybackPositions(storage, 'alice')['movie:550'].currentTime, 300);
  });
});

describe('Persistent session tokens and full cross-device account sync API', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const mockDb = createMockDb();
    setDbResolver(() => Promise.resolve(mockDb));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    setDbResolver(null);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  it('signs and verifies session tokens and rejects tampered or expired tokens', () => {
    const token = signSessionToken({ username: 'reuben.dev', email: 'r@example.com', sessionVersion: 1 }, 3600);
    const decoded = verifySessionToken(token);
    assert.equal(decoded.u, 'reuben.dev');
    assert.equal(decoded.v, 1);

    // Tampered token rejected
    assert.equal(verifySessionToken(`${token}tamper`), null);

    // Expired token rejected
    const expired = signSessionToken({ username: 'reuben.dev', email: 'r@example.com' }, -10);
    assert.equal(verifySessionToken(expired), null);
  });

  it('persists login via 1-year HttpOnly cookie + token and carries favorites, history, progress, and prefs across sessions', async () => {
    // 1. Register with regex-special username & guest data carry-over
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'john.doe+1',
        email: 'john@example.com',
        password: 'secretpassword',
        guestData: {
          myList: [550],
          myListMeta: { 550: { id: 550, type: 'movie', title: 'Fight Club' } },
          watchHistory: [{ id: 550, type: 'movie', title: 'Fight Club', watchedAt: 1000 }],
          playbackPositions: {
            'movie:550': { currentTime: 420, duration: 8340, progress: 5.0, providerId: 'cinesrc', updatedAt: 5000 },
          },
          reactions: { 550: 'like' },
          recentSearches: ['fight club'],
        },
      }),
    });
    assert.equal(regRes.status, 200);
    const setCookie = regRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('nova_session='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('Max-Age=31536000'));
    const cookiePair = setCookie.split(';')[0];

    const regBody = await regRes.json();
    assert.equal(regBody.success, true);
    assert.ok(regBody.token);
    assert.deepEqual(regBody.data.myList, [550]);
    assert.equal(regBody.data.playbackPositions['movie:550'].currentTime, 420);

    // 2. Simulate closing browser & wiping localStorage -> GET /api/auth/session with Cookie ONLY restores full account!
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(sessionRes.status, 200);
    const sessionBody = await sessionRes.json();
    assert.equal(sessionBody.authenticated, true);
    assert.equal(sessionBody.account.username, 'john.doe+1');
    assert.deepEqual(sessionBody.data.myList, [550]);
    assert.equal(sessionBody.data.myListMeta['550'].title, 'Fight Club');
    assert.equal(sessionBody.data.playbackPositions['movie:550'].currentTime, 420);
    assert.equal(sessionBody.data.reactions['550'], 'like');
    assert.deepEqual(sessionBody.data.recentSearches, ['fight club']);

    // 3. Sync new progress + favorites + watchHistory (including sendBeacon text/plain payload)
    const syncRes = await fetch(`${baseUrl}/api/user/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
        Authorization: `Bearer ${regBody.token}`,
      },
      body: JSON.stringify({
        myList: [550, 1399],
        myListMeta: {
          550: { id: 550, type: 'movie', title: 'Fight Club' },
          1399: { id: 1399, type: 'tv', title: 'Game of Thrones' },
        },
        watchHistory: [
          { id: 1399, type: 'tv', title: 'Game of Thrones', season: 2, episode: 4, watchedAt: 9000 },
          { id: 550, type: 'movie', title: 'Fight Club', watchedAt: 1000 },
        ],
        playbackPositions: {
          'movie:550': { currentTime: 100, duration: 8340, progress: 1.2, updatedAt: 4000 }, // stale -> must NOT overwrite 420 @ 5000!
          'tv:1399:s2:e4': { currentTime: 1450, duration: 3300, progress: 43.9, providerId: 'vidnest', updatedAt: 9500 },
        },
        playerPrefs: {
          preferredProvider: 'vidlink',
          volume: 0.75,
          muted: false,
          blockPopups: true,
          sandboxDisabledProviders: ['vidlink'],
        },
        reactions: { 550: 'like', 1399: 'like' },
        recentSearches: ['game of thrones', 'fight club'],
      }),
    });
    assert.equal(syncRes.status, 200);

    // 4. Simulate opening on a brand-new phone and signing in -> everything carries over!
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'john.doe+1', password: 'secretpassword' }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.deepEqual(loginBody.data.myList, [550, 1399]);
    assert.equal(loginBody.data.myListMeta['1399'].title, 'Game of Thrones');
    assert.equal(loginBody.data.watchHistory[0].season, 2);
    assert.equal(loginBody.data.watchHistory[0].episode, 4);
    assert.equal(loginBody.data.playbackPositions['movie:550'].currentTime, 420); // preserved newer timestamp!
    assert.equal(loginBody.data.playbackPositions['tv:1399:s2:e4'].currentTime, 1450);
    assert.equal(loginBody.data.playerPrefs.preferredProvider, 'vidlink');
    assert.equal(loginBody.data.playerPrefs.blockPopups, true);
    assert.deepEqual(loginBody.data.playerPrefs.sandboxDisabledProviders, ['vidlink']);
    assert.equal(loginBody.data.reactions['1399'], 'like');

    // 5. Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const clearCookie = logoutRes.headers.get('set-cookie') || '';
    assert.ok(clearCookie.includes('Max-Age=0'));
  });
});

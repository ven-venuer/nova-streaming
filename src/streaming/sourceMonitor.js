/**
 * Source availability and health monitor with circuit-breaker cooldowns.
 */

const STORAGE_KEY = 'nova-source-health-v1';
const BASE_COOLDOWN_MS = 30_000; // 30s after 2 consecutive failures
const MAX_COOLDOWN_MS = 5 * 60_000; // 5m max cooldown

function readSessionStorage() {
  try {
    if (typeof sessionStorage === 'undefined') return {};
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeSessionStorage(data) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota/storage errors
  }
}

function defaultEntry() {
  return {
    status: 'unknown', // 'unknown' | 'healthy' | 'degraded' | 'unavailable'
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    lastLatencyMs: null,
    lastCheckedAt: null,
    lastError: null,
    lastErrorCode: null,
    cooldownUntil: null,
  };
}

export class SourceAvailabilityMonitor {
  constructor({ persist = true, now = () => Date.now() } = {}) {
    this._persist = persist;
    this._now = now;
    this._state = persist ? readSessionStorage() : {};
    this._listeners = new Set();
  }

  _notify() {
    if (this._persist) {
      writeSessionStorage(this._state);
    }
    const snapshot = this.getAllHealth();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate listener failures
      }
    }
  }

  _ensure(providerId) {
    if (!this._state[providerId]) {
      this._state[providerId] = defaultEntry();
    }
    return this._state[providerId];
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  recordSuccess(providerId, latencyMs = null) {
    if (!providerId) return;
    const entry = this._ensure(providerId);
    entry.status = 'healthy';
    entry.successCount += 1;
    entry.consecutiveFailures = 0;
    entry.lastLatencyMs = typeof latencyMs === 'number' && Number.isFinite(latencyMs) ? Math.round(latencyMs) : entry.lastLatencyMs;
    entry.lastCheckedAt = this._now();
    entry.lastError = null;
    entry.lastErrorCode = null;
    entry.cooldownUntil = null;
    this._notify();
  }

  recordFailure(providerId, error = null) {
    if (!providerId) return;
    const entry = this._ensure(providerId);
    const now = this._now();
    entry.failureCount += 1;
    entry.consecutiveFailures += 1;
    entry.lastCheckedAt = now;
    entry.lastError = typeof error === 'string' ? error : (error?.message || 'Provider error');
    entry.lastErrorCode = typeof error === 'object' && error?.code ? error.code : null;

    if (entry.consecutiveFailures >= 2) {
      const exponent = Math.min(entry.consecutiveFailures - 2, 4);
      const cooldown = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * (2 ** exponent));
      entry.status = 'unavailable';
      entry.cooldownUntil = now + cooldown;
    } else {
      entry.status = 'degraded';
      entry.cooldownUntil = null;
    }

    this._notify();
  }

  getHealth(providerId) {
    const raw = this._state[providerId] || defaultEntry();
    const now = this._now();
    // Auto-recover from unavailable -> degraded once cooldown expires
    if (raw.status === 'unavailable' && raw.cooldownUntil && now >= raw.cooldownUntil) {
      return {
        ...raw,
        status: 'degraded',
        cooldownRemainingMs: 0,
      };
    }
    const cooldownRemainingMs =
      raw.cooldownUntil && raw.cooldownUntil > now ? raw.cooldownUntil - now : 0;
    return {
      ...raw,
      cooldownRemainingMs,
    };
  }

  getAllHealth() {
    const out = {};
    for (const id of Object.keys(this._state)) {
      out[id] = this.getHealth(id);
    }
    return out;
  }

  isAvailable(providerId) {
    const health = this.getHealth(providerId);
    return health.status !== 'unavailable';
  }

  /**
   * Ranks providers by availability, health, preference, and static priority.
   */
  rankProviders(providers, { preferredProviderId = null, excludeIds = new Set() } = {}) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
    const candidates = (providers || []).filter((p) => p && !exclude.has(p.id));

    const statusWeight = {
      healthy: 3,
      unknown: 2,
      degraded: 1,
      unavailable: 0,
    };

    return [...candidates].sort((a, b) => {
      const ha = this.getHealth(a.id);
      const hb = this.getHealth(b.id);

      const wa = statusWeight[ha.status] ?? 0;
      const wb = statusWeight[hb.status] ?? 0;

      // Preferred provider wins if it is not unavailable
      if (preferredProviderId) {
        const aPref = a.id === preferredProviderId && wa > 0;
        const bPref = b.id === preferredProviderId && wb > 0;
        if (aPref !== bPref) return aPref ? -1 : 1;
      }

      if (wa !== wb) return wb - wa;

      // Tie-break by provider static priority (lower number = higher priority)
      const pa = typeof a.priority === 'number' ? a.priority : 100;
      const pb = typeof b.priority === 'number' ? b.priority : 100;
      if (pa !== pb) return pa - pb;

      // Tie-break by lower latency if both measured
      if (ha.lastLatencyMs !== null && hb.lastLatencyMs !== null) {
        return ha.lastLatencyMs - hb.lastLatencyMs;
      }
      return 0;
    });
  }

  reset(providerId = null) {
    if (providerId) {
      delete this._state[providerId];
    } else {
      this._state = {};
    }
    this._notify();
  }
}

export const sourceMonitor = new SourceAvailabilityMonitor();

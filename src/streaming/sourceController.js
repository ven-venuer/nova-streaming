/**
 * Unified source selection, loading, and automatic failover controller.
 */

import {
  STREAM_PROVIDERS,
  DEFAULT_EMBED_PROVIDER_ID,
  getProviderById,
  isProviderCompatibleWithMedia,
  buildProviderEmbedUrl,
  resolveDirectSource,
  StreamErrorCode,
  createStreamError,
} from './providers.js';
import { validateMediaContext } from './urlValidator.js';
import { sourceMonitor as defaultMonitor } from './sourceMonitor.js';

/**
 * Selects the best initial provider for a media item based on:
 * 1. Explicit inline authorized direct source on the media item (uses nova_native)
 * 2. Deep-link or user-preferred provider (if compatible and not unavailable)
 * 3. Watch-history provider (if compatible and not unavailable)
 * 4. NOVA Native direct HLS (ad-free) when available
 * 5. Highest-ranked healthy/available embed provider (defaulting to DEFAULT_EMBED_PROVIDER_ID if all unknown)
 */
export function selectInitialProvider({
  providers = STREAM_PROVIDERS,
  preferredProviderId = null,
  historyProviderId = null,
  deepLinkProviderId = null,
  monitor = defaultMonitor,
  media = null,
} = {}) {
  const compatible = providers.filter((p) => !media || isProviderCompatibleWithMedia(p, media));
  if (compatible.length === 0) return DEFAULT_EMBED_PROVIDER_ID;

  // If the media item explicitly carries an authorized direct stream URL, prefer nova_native
  const hasInlineAuthorizedSource = Boolean(
    media && (
      (typeof media.streamUrl === 'string' && media.streamUrl.trim()) ||
      (Array.isArray(media.sources) && media.sources.some((s) => s && typeof s.url === 'string' && s.url.trim()))
    )
  );
  if (hasInlineAuthorizedSource) {
    const nativeProvider = compatible.find((p) => p.id === 'nova_native');
    if (nativeProvider && monitor.isAvailable('nova_native')) {
      return nativeProvider.id;
    }
  }

  // Check explicit preferences in priority order
  const preferenceOrder = [deepLinkProviderId, preferredProviderId, historyProviderId].filter(Boolean);
  for (const prefId of preferenceOrder) {
    const found = compatible.find((p) => p.id === prefId);
    if (found && monitor.isAvailable(found.id)) {
      return found.id;
    }
  }

  // Default to ad-free NOVA Native direct HLS first when available;
  // ranked embed providers below are the fallback order.
  const defaultNativeProvider = compatible.find((p) => p.id === 'nova_native');
  if (defaultNativeProvider && monitor.isAvailable(defaultNativeProvider.id)) {
    return defaultNativeProvider.id;
  }
  const ranked = monitor.rankProviders(compatible, {
    preferredProviderId: DEFAULT_EMBED_PROVIDER_ID,
  });

  const firstHealthyOrEmbed = ranked.find((p) => {
    const health = monitor.getHealth(p.id);
    if (health.status === 'healthy') return true;
    return p.mode === 'embed' && health.status !== 'unavailable';
  });

  return firstHealthyOrEmbed?.id || ranked[0].id;
}

/**
 * Selects the next untried provider during automatic failover.
 * Prefers healthy/unknown providers over degraded/unavailable ones,
 * and filters out providers incompatible with the media type.
 */
export function getNextFailoverProvider({
  providers = STREAM_PROVIDERS,
  triedIds = new Set(),
  failedProviderId = null,
  monitor = defaultMonitor,
  media = null,
} = {}) {
  const exclude = new Set(triedIds instanceof Set ? triedIds : Array.from(triedIds || []));
  if (failedProviderId) exclude.add(failedProviderId);

  const compatible = providers.filter((p) => !media || isProviderCompatibleWithMedia(p, media));
  const ranked = monitor.rankProviders(compatible, { excludeIds: exclude });
  if (ranked.length === 0) return null;

  // Prefer providers that are not currently in cooldown
  const available = ranked.find((p) => monitor.isAvailable(p.id));
  return available || ranked[0];
}

/**
 * Loads a playable source descriptor for the given provider and media item.
 * Handles both 'direct' (async resolution) and 'embed' (URL construction + validation).
 * Updates SourceAvailabilityMonitor telemetry automatically.
 *
 * @returns {Promise<{ ok: boolean, source: object | null, error: object | null }>}
 */
export async function loadSourceForProvider({
  providerId,
  media: mediaInput,
  options = {},
  monitor = defaultMonitor,
  signal,
  fetchImpl,
} = {}) {
  const provider = getProviderById(providerId);
  if (!provider) {
    return {
      ok: false,
      source: null,
      error: createStreamError(StreamErrorCode.INVALID_PROVIDER, `Unknown provider: "${providerId}".`),
    };
  }

  const { valid, media, error: mediaError } = validateMediaContext(mediaInput);
  if (!valid || !media) {
    return {
      ok: false,
      source: null,
      error: createStreamError(StreamErrorCode.INVALID_MEDIA, mediaError || 'Invalid media.'),
    };
  }

  if (!isProviderCompatibleWithMedia(provider, media)) {
    return {
      ok: false,
      source: null,
      error: createStreamError(
        StreamErrorCode.INVALID_MEDIA,
        `Provider "${provider.shortName}" does not support ${media.type}.`
      ),
    };
  }

  const startedAt = Date.now();

  if (provider.mode === 'embed') {
    const embedUrl = buildProviderEmbedUrl(provider.id, media, options);
    if (!embedUrl) {
      const err = createStreamError(
        StreamErrorCode.INVALID_URL,
        `Could not construct a valid embed URL for ${provider.shortName}.`
      );
      monitor.recordFailure(provider.id, err);
      return { ok: false, source: null, error: err };
    }

    return {
      ok: true,
      source: {
        mode: 'embed',
        providerId: provider.id,
        provider,
        url: embedUrl,
        format: 'embed',
        authorized: provider.authorized,
      },
      error: null,
    };
  }

  // Direct stream resolution
  try {
    const resolved = await resolveDirectSource(provider.id, media, {
      signal,
      timeoutMs: options.timeoutMs || provider.timeoutMs,
      fetchImpl,
    });
    const latencyMs = Date.now() - startedAt;
    monitor.recordSuccess(provider.id, latencyMs);

    return {
      ok: true,
      source: {
        mode: 'direct',
        providerId: provider.id,
        provider,
        url: resolved.url,
        format: resolved.format,
        mimeType: resolved.mimeType,
        subtitles: resolved.subtitles || [],
        authorized: resolved.authorized,
        latencyMs,
      },
      error: null,
    };
  } catch (err) {
    if (err?.code === StreamErrorCode.ABORTED) {
      return { ok: false, source: null, error: err };
    }
    const normalizedError = err?.code
      ? err
      : createStreamError(StreamErrorCode.NETWORK_ERROR, err?.message || 'Failed to resolve stream.');
    monitor.recordFailure(provider.id, normalizedError);
    return { ok: false, source: null, error: normalizedError };
  }
}

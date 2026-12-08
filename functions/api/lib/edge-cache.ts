import { parseNonZeroReviewThreadCounts } from '../../../src/app/core/config/package-utils.config';
import { isUntrustedTunnelOrPrivateHost } from '../../../src/app/core/config/git-providers.config';
import { clearZipCacheByPrefix, clearZipCacheIsolateState } from './zip-normalizer';

/**
 * Safely URL-decodes a Cloudflare Pages `context.params` route segment, iteratively unwrapping
 * nested `%25` double/multi-encoding (e.g. `"LC%252520Creations"` -> `"LC Creations"`) without
 * throwing `URIError` on malformed percent sequences.
 */
export function safeDecodeParam(value: unknown, maxIterations = 16): string {
  let current = String(value ?? '').replace(/%(?:25)+([0-9A-Fa-f]{2})/g, '%$1');
  for (let i = 0; i < maxIterations && current.includes('%'); i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next.replace(/%(?:25)+([0-9A-Fa-f]{2})/g, '%$1');
    } catch {
      break;
    }
  }
  return current;
}

export function normalizeGitRepoInputUrl(rawUrl?: string): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  if (isUntrustedTunnelOrPrivateHost(trimmed)) {
    return undefined;
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    const cleanedPath = u.pathname
      .replace(/\/-\/(?:tree|blob|commits|releases|tags|archive)(?:\/.*)?$/i, '')
      .replace(/\/(?:tree|blob|src|plain|log|commits|releases|tags|archive)(?:\/.*)?$/i, '')
      .replace(/^\/+|\/+$/g, '');
    const parts = cleanedPath.split('/').filter(Boolean);
    if (parts.length === 1) {
      return `${u.origin}/${parts[0].replace(/\.git$/i, '')}`;
    }
    if (parts.length >= 2) {
      if (host.includes('notabug.org')) {
        return `https://codeberg.org/${parts[0].toLowerCase()}/${parts[1].replace(/\.git$/i, '')}`;
      }
      const isStandardTwoSegmentForge =
        host === 'github.com' ||
        host.endsWith('.github.com') ||
        host === 'codeberg.org' ||
        host.endsWith('.codeberg.org') ||
        host === 'bitbucket.org' ||
        host.endsWith('.bitbucket.org') ||
        host === 'git.minetest.land';
      const repoPath = !isStandardTwoSegmentForge
        ? parts.map((p, idx) => (idx === parts.length - 1 ? p.replace(/\.git$/i, '') : p)).join('/')
        : `${parts[0]}/${parts[1].replace(/\.git$/i, '')}`;
      return `${u.origin}/${repoPath}`;
    }
  } catch {
    // Keep original if URL parsing fails
  }
  return trimmed;
}

/**
 * Single source of truth for Cloudflare Edge Cache key versions and builders.
 * Centralizes key construction and mutation invalidation so version bumps never leave stale cache entries.
 */
export const BOOT_CATALOG_EDGE_CACHE_KEY = '/__api_boot_catalog_bundle_v28';
export const IN_GAME_CATALOG_CACHE_PREFIX = '/__catalog_edge_v17_';
export const IN_GAME_CATALOG_EPOCH_KEY = 'https://cache.luantihub.internal/__ingame_catalog_epoch_v1';
export const FOR_CLIENT_CACHE_PREFIX = '/__for_client_v8';
export const PKG_DEPS_CACHE_PREFIX = '/__pkg_deps_v3';
export const UPDATES_EDGE_CACHE_KEY = 'https://cache.luantihub.internal/__api_updates_v6';
export const UPDATES_D1_OVERLAY_CACHE_KEY = 'https://cache.luantihub.internal/__api_updates_v6_d1_overlay';
export const UPDATES_EPOCH_CACHE_KEY = 'https://cache.luantihub.internal/__updates_epoch_v1';
export const PACKAGE_DETAIL_CACHE_VERSION = 'pkg-detail-v25';
export const AUTHOR_PROFILE_CACHE_PREFIX = '/__api_author_profile_v2';
export const PACKAGE_REVIEWS_CACHE_PREFIX = '/__pkg_reviews_v2';
export const SANDBOX_MANIFEST_CACHE_PREFIX = '/__sandbox_manifest_v6';

interface EdgeCacheEnvelope<T = any> {
  __lhCacheV1: 1;
  exp: number;
  swrExp?: number;
  data: T;
}

const isolateJsonCache = new Map<string, { exp: number; swrExp?: number; data: any }>();
const isolateInFlightSwr = new Map<string, Promise<any>>();
const d1BackfillCooldowns = new Map<string, { sig: string; exp: number }>();
const MAX_ISOLATE_CACHE_ENTRIES = 250;
const NATIVE_FETCH_REF = typeof fetch !== 'undefined' ? fetch : null;

export function canUseIsolateCache(): boolean {
  if (typeof fetch !== 'undefined' && NATIVE_FETCH_REF && globalThis.fetch !== NATIVE_FETCH_REF) {
    return false;
  }
  return !Boolean((globalThis.fetch as any)?.mock || (globalThis.fetch as any)?._isMockFunction);
}

export function getIsolateCacheEntry<T>(key: string): { data: T; stale: boolean } | null {
  if (!canUseIsolateCache()) return null;
  const hit = isolateJsonCache.get(key);
  if (!hit) return null;
  const now = Date.now();
  if (now <= hit.exp) {
    return { data: hit.data as T, stale: false };
  }
  if (hit.swrExp && now <= hit.swrExp) {
    return { data: hit.data as T, stale: true };
  }
  isolateJsonCache.delete(key);
  return null;
}

export function getIsolateCache<T>(key: string): T | null {
  const entry = getIsolateCacheEntry<T>(key);
  return entry && !entry.stale ? entry.data : null;
}

export function setIsolateCache(key: string, data: any, ttlSeconds: number, swrSeconds = 0): void {
  if (!canUseIsolateCache() || ttlSeconds <= 0 || data === undefined || data === null) return;
  const now = Date.now();
  if (isolateJsonCache.size >= MAX_ISOLATE_CACHE_ENTRIES) {
    for (const [k, v] of isolateJsonCache.entries()) {
      const hardExp = v.swrExp ?? v.exp;
      if (now > hardExp) isolateJsonCache.delete(k);
    }
    if (isolateJsonCache.size >= MAX_ISOLATE_CACHE_ENTRIES) {
      const oldestKey = isolateJsonCache.keys().next().value;
      if (oldestKey) isolateJsonCache.delete(oldestKey);
    }
  }
  const safeSwr = Math.max(0, Math.floor(swrSeconds));
  isolateJsonCache.set(key, {
    exp: now + ttlSeconds * 1000,
    ...(safeSwr > 0 ? { swrExp: now + (ttlSeconds + safeSwr) * 1000 } : {}),
    data
  });
}

function unwrapEdgeCacheEnvelope<T>(raw: any): { data: T; exp?: number; swrExp?: number } | null {
  if (raw === null || raw === undefined) return null;
  if (
    typeof raw === 'object' &&
    raw.__lhCacheV1 === 1 &&
    'data' in raw &&
    typeof raw.exp === 'number'
  ) {
    return {
      data: raw.data as T,
      exp: raw.exp,
      swrExp: typeof raw.swrExp === 'number' ? raw.swrExp : undefined
    };
  }
  return { data: raw as T };
}

export function clearEdgeCacheIsolateState(): void {
  isolateJsonCache.clear();
  isolateInFlightSwr.clear();
  d1BackfillCooldowns.clear();
  clearZipCacheIsolateState();
}

/**
 * Deduplicates expensive read-path D1 backfill writes inside a single Worker isolate
 * so concurrent requests do not burn duplicate D1 row writes. Always returns `true` under mocked tests.
 */
export function claimD1BackfillSlot(pkgId: string, signature: string, ttlMs = 600_000): boolean {
  if (!pkgId || !signature) return false;
  if (!canUseIsolateCache()) return true;
  const key = pkgId.trim().toLowerCase();
  const now = Date.now();
  const existing = d1BackfillCooldowns.get(key);
  if (existing && existing.exp > now && existing.sig === signature) {
    return false;
  }
  if (d1BackfillCooldowns.size >= 500) {
    for (const [k, v] of d1BackfillCooldowns.entries()) {
      if (v.exp <= now || d1BackfillCooldowns.size >= 400) {
        d1BackfillCooldowns.delete(k);
      }
      if (d1BackfillCooldowns.size < 400) break;
    }
  }
  d1BackfillCooldowns.set(key, { sig: signature, exp: now + ttlMs });
  return true;
}

/**
 * Coalesces concurrent cold cache rebuilds inside the active Worker isolate.
 */
export async function runSingleflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!canUseIsolateCache()) {
    return await fn();
  }
  const existing = isolateInFlightSwr.get(key);
  if (existing) {
    return (await existing) as T;
  }
  const promise = fn().finally(() => {
    isolateInFlightSwr.delete(key);
  });
  isolateInFlightSwr.set(key, promise);
  return await promise;
}

export function buildEdgeCacheRequestUrl(cacheKeyPath: string): string {
  if (!cacheKeyPath) return 'https://cache.luantihub.internal/';
  if (cacheKeyPath.startsWith('http://') || cacheKeyPath.startsWith('https://')) {
    return cacheKeyPath;
  }
  return `https://cache.luantihub.internal${cacheKeyPath.startsWith('/') ? cacheKeyPath : '/' + cacheKeyPath}`;
}

/**
 * Reads a cached JSON response payload from Isolate Memory or Cloudflare's Edge Cache (`caches.default`),
 * unwrapping `__lhCacheV1` TTL envelopes so Isolate LRU never outlives the remaining Edge Cache TTL.
 */
export async function readEdgeCacheJson<T = any>(cacheKeyPath: string): Promise<T | null> {
  const keyUrl = buildEdgeCacheRequestUrl(cacheKeyPath);
  const memHit = getIsolateCache<T>(keyUrl);
  if (memHit !== null) {
    return memHit;
  }

  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  if (!edgeCache) return null;
  try {
    const cacheReq = new Request(keyUrl, { method: 'GET' });
    const cached = await edgeCache.match(cacheReq);
    if (cached) {
      const rawParsed = await cached.json();
      const unwrapped = unwrapEdgeCacheEnvelope<T>(rawParsed);
      if (!unwrapped) return null;
      const now = Date.now();
      if (typeof unwrapped.exp === 'number') {
        if (now > unwrapped.exp) {
          return null;
        }
        const remSec = Math.max(1, Math.min(180, Math.ceil((unwrapped.exp - now) / 1000)));
        setIsolateCache(keyUrl, unwrapped.data, remSec);
      } else {
        setIsolateCache(keyUrl, unwrapped.data, 60);
      }
      return unwrapped.data;
    }
  } catch {
    // Ignore cache read error
  }
  return null;
}

/**
 * Reads a cached JSON response with non-blocking Stale-While-Revalidate (`swrSeconds`) via `waitUntil`,
 * deduplicating concurrent background refreshes per Worker isolate via `runSingleflight`.
 */
export async function readEdgeCacheJsonSwr<T = any>(
  cacheKeyPath: string,
  waitUntil: ((promise: Promise<any>) => void) | undefined,
  refreshFn: () => Promise<T | null | undefined>,
  isValid?: (data: T) => boolean
): Promise<{ data: T; hitType: 'HIT-EDGE' | 'STALE-EDGE' } | null> {
  const keyUrl = buildEdgeCacheRequestUrl(cacheKeyPath);
  const scheduleRefresh = () => {
    const task = runSingleflight(`swr:${keyUrl}`, () => refreshFn().catch(() => null));
    if (typeof waitUntil === 'function') {
      waitUntil(task);
    }
  };

  const memEntry = getIsolateCacheEntry<T>(keyUrl);
  if (memEntry) {
    if (isValid && !isValid(memEntry.data)) {
      return null;
    }
    if (memEntry.stale) {
      scheduleRefresh();
      return { data: memEntry.data, hitType: 'STALE-EDGE' };
    }
    return { data: memEntry.data, hitType: 'HIT-EDGE' };
  }

  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  if (!edgeCache) return null;
  try {
    const cached = await edgeCache.match(new Request(keyUrl, { method: 'GET' }));
    if (!cached) return null;
    const unwrapped = unwrapEdgeCacheEnvelope<T>(await cached.json());
    if (!unwrapped || (isValid && !isValid(unwrapped.data))) return null;
    const now = Date.now();
    if (typeof unwrapped.exp !== 'number' || now <= unwrapped.exp) {
      const remSec = typeof unwrapped.exp === 'number'
        ? Math.max(1, Math.min(180, Math.ceil((unwrapped.exp - now) / 1000)))
        : 60;
      const remSwrSec = typeof unwrapped.swrExp === 'number' && unwrapped.swrExp > now
        ? Math.max(0, Math.ceil((unwrapped.swrExp - now) / 1000) - remSec)
        : 0;
      setIsolateCache(keyUrl, unwrapped.data, remSec, remSwrSec);
      return { data: unwrapped.data, hitType: 'HIT-EDGE' };
    }
    if (typeof unwrapped.swrExp === 'number' && now <= unwrapped.swrExp) {
      setIsolateCache(keyUrl, unwrapped.data, 1, Math.min(30, Math.max(1, Math.ceil((unwrapped.swrExp - now) / 1000))));
      scheduleRefresh();
      return { data: unwrapped.data, hitType: 'STALE-EDGE' };
    }
  } catch {
    // Ignore SWR cache read error
  }
  return null;
}

/**
 * Writes a JSON response payload into Isolate Memory and Cloudflare's Edge Cache (`caches.default`)
 * wrapped in a `__lhCacheV1` envelope with optional `swrSeconds` grace storage.
 */
export async function writeEdgeCacheJson(
  cacheKeyPath: string,
  payload: any,
  ttlSeconds = 300,
  swrSeconds = 0
): Promise<void> {
  const safeTtl = Math.max(1, Math.floor(ttlSeconds));
  const safeSwr = Math.max(0, Math.floor(swrSeconds));
  const keyUrl = buildEdgeCacheRequestUrl(cacheKeyPath);
  setIsolateCache(keyUrl, payload, safeTtl, safeSwr);

  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  if (!edgeCache) return;
  try {
    const now = Date.now();
    const envelope: EdgeCacheEnvelope = {
      __lhCacheV1: 1,
      exp: now + safeTtl * 1000,
      ...(safeSwr > 0 ? { swrExp: now + (safeTtl + safeSwr) * 1000 } : {}),
      data: payload
    };
    const cacheTotalTtl = safeTtl + safeSwr;
    const cacheReq = new Request(keyUrl, { method: 'GET' });
    const cacheRes = new Response(JSON.stringify(envelope), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${cacheTotalTtl}, s-maxage=${cacheTotalTtl}`
      }
    });
    await edgeCache.put(cacheReq, cacheRes);
  } catch {
    // Ignore cache write error
  }
}

/**
 * Evicts active keys from Isolate Memory, D1 backfill cooldowns, and Cloudflare's Edge Cache (`caches.default`)
 * after a D1 mutation, pruning legacy dead version sweeps to minimize Cache API subrequest consumption.
 */
export async function invalidateEdgeCacheKeys(
  cacheKeyPaths: string[],
  options?: { includeGlobalCatalog?: boolean; includeZipCache?: boolean }
): Promise<void> {
  if (!Array.isArray(cacheKeyPaths)) return;

  const includeGlobalCatalog = options?.includeGlobalCatalog !== false;
  const includeZipCache = options?.includeZipCache !== false;

  const expandedUrls = new Set<string>(
    includeGlobalCatalog
      ? [
          buildEdgeCacheRequestUrl(BOOT_CATALOG_EDGE_CACHE_KEY),
          IN_GAME_CATALOG_EPOCH_KEY,
          UPDATES_EDGE_CACHE_KEY,
          UPDATES_D1_OVERLAY_CACHE_KEY,
          UPDATES_EPOCH_CACHE_KEY,
          'https://cache.luantihub.internal/__api_boot_recently_added_v2',
          'https://cache.luantihub.internal/__recent_reviews_v1',
          'https://cache.luantihub.internal/__d1_recent_reviews_v1',
          'https://cache.luantihub.internal/__jam_2026_standalone_delta_v1',
          'https://cache.luantihub.internal/__jam_2026_standalone_delta_v2',
          'https://cache.luantihub.internal/__promo_row_sync_v5_tags%3Djam_game_2026%7Cauthors%3D',
          'https://cache.luantihub.internal/__promo_row_sync_v5_tags%3Dgamejam%2Cjam_game_2026%7Cauthors%3D'
        ]
      : []
  );
  if (includeGlobalCatalog) {
    for (const tSig of ['all', 'game', 'mod', 'txp']) {
      for (const fmtSig of ['', 'json', 'keys']) {
        expandedUrls.add(
          `https://cache.luantihub.internal${IN_GAME_CATALOG_CACHE_PREFIX}${encodeURIComponent(`q=&a=&t=${tSig}&p=&fmt=${fmtSig}&cw=0`)}`
        );
        for (const hSig of ['deprecated', '*,deprecated']) {
          expandedUrls.add(
            `https://cache.luantihub.internal${IN_GAME_CATALOG_CACHE_PREFIX}${encodeURIComponent(`q=&a=&t=${tSig}&p=&fmt=${fmtSig}&cw=0&h=${hSig}&tg=&gm=&ev=&s=&o=&lm=&lc=`)}`
          );
        }
      }
    }
  }
  const mutatedPackageSlugs: string[] = [];
  for (const p of cacheKeyPaths) {
    if (!p) continue;
    expandedUrls.add(buildEdgeCacheRequestUrl(p));
    const pkgDetailMatch = p.match(
      /(?:\/__api_pkg_detail_v\d+\/|\/pkg-detail-v\d+\/)(?:full-readme\/|full\/|lite\/)?([^/]+)\/([^/]+)$/i
    );
    if (pkgDetailMatch) {
      const decA = safeDecodeParam(pkgDetailMatch[1]).toLowerCase();
      const decN = safeDecodeParam(pkgDetailMatch[2]).toLowerCase();
      mutatedPackageSlugs.push(`${decA}/${decN}`);
      d1BackfillCooldowns.delete(`${decA}/${decN}`);
      const a = encodeURIComponent(decA);
      const n = encodeURIComponent(decN);
      expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/full/${a}/${n}`);
      expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/full-readme/${a}/${n}`);
      expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/lite/${a}/${n}`);
      for (const loc of ['sk', 'de', 'fr', 'es', 'ru']) {
        expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/full/${loc}/${a}/${n}`);
        expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/full-readme/${loc}/${a}/${n}`);
        expandedUrls.add(`https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/lite/${loc}/${a}/${n}`);
      }
      for (const loc of ['en', 'sk', 'de', 'fr', 'es', 'ru']) {
        expandedUrls.add(`https://cache.luantihub.internal${FOR_CLIENT_CACHE_PREFIX}/${loc}/${a}/${n}/fsv=8`);
      }
      if (includeZipCache) {
        expandedUrls.add(`https://cache.luantihub.internal/__pkg_zip_v4/${a}/${n}/latest`);
        clearZipCacheByPrefix(`https://cache.luantihub.internal/__pkg_zip_v4/${a}/${n}/`);
      }
      expandedUrls.add(`https://cache.luantihub.internal${PKG_DEPS_CACHE_PREFIX}/${a}/${n}/hard`);
      expandedUrls.add(`https://cache.luantihub.internal${PKG_DEPS_CACHE_PREFIX}/${a}/${n}/all`);
      expandedUrls.add(`https://cache.luantihub.internal${SANDBOX_MANIFEST_CACHE_PREFIX}/${a}/${n}/latest`);
    }
  }

  for (const url of expandedUrls) {
    isolateJsonCache.delete(url);
  }
  const matchesMutatedSlug = (key: string): boolean =>
    mutatedPackageSlugs.some((slug) => {
      const slashIdx = slug.indexOf('/');
      if (slashIdx <= 0) return false;
      const encA = encodeURIComponent(slug.slice(0, slashIdx));
      const encN = encodeURIComponent(slug.slice(slashIdx + 1));
      return key.includes(`/${encA}/${encN}`) || key.includes(`_${encodeURIComponent(slug)}`);
    });
  for (const k of Array.from(isolateJsonCache.keys())) {
    if (includeGlobalCatalog) {
      if (
        k.startsWith('https://cache.luantihub.internal/__catalog_edge_v') ||
        k.startsWith('https://cache.luantihub.internal/__api_hydrate_v') ||
        k.startsWith('https://cache.luantihub.internal/__api_updates_v') ||
        k.startsWith('https://cache.luantihub.internal/__for_client_v') ||
        k.startsWith('https://cache.luantihub.internal/__pkg_deps_v') ||
        k.startsWith('https://cache.luantihub.internal/__sandbox_manifest_v') ||
        k.startsWith('https://cache.luantihub.internal/__sandbox_quota_v') ||
        k.startsWith('https://cache.luantihub.internal/__git_zip_size_v') ||
        k.startsWith('https://cache.luantihub.internal/__promo_row_sync_v') ||
        k.startsWith('https://cache.luantihub.internal/__jam_2026_standalone_delta_v') ||
        k.startsWith('https://cache.luantihub.internal/__unified_tags_v') ||
        (mutatedPackageSlugs.length > 0 &&
          k.includes('/__git_repo_scan_v') &&
          matchesMutatedSlug(k))
      ) {
        isolateJsonCache.delete(k);
      }
    } else if (
      mutatedPackageSlugs.length > 0 &&
      (k.startsWith('https://cache.luantihub.internal/__for_client_v') ||
        k.startsWith('https://cache.luantihub.internal/__pkg_deps_v') ||
        k.startsWith('https://cache.luantihub.internal/__sandbox_manifest_v') ||
        k.startsWith('https://cache.luantihub.internal/__api_hydrate_v') ||
        k.includes('/__git_repo_scan_v')) &&
      matchesMutatedSlug(k)
    ) {
      isolateJsonCache.delete(k);
    }
  }

  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  if (!edgeCache) return;

  await Promise.all(
    Array.from(expandedUrls).map(async (url) => {
      try {
        const req = new Request(url, { method: 'GET' });
        await edgeCache.delete(req);
      } catch {
        // Ignore individual delete error
      }
    })
  );
}

export const deleteEdgeCacheKeys = invalidateEdgeCacheKeys;

export interface SharedEdgeRatingEntry {
  score: number;
  review_thread_counts?: {
    positive: number;
    neutral: number;
    negative: number;
  };
  checked?: boolean;
}

const SHARED_EDGE_RATINGS_CACHE_KEY = '/__pkg_ratings_map_v3';

/**
 * Reads the shared Edge Cache map of hydrated package star ratings & review thread counts (`/__pkg_ratings_map_v3`).
 * Enables upstream ContentDB packages (which may not have a full row in D1 `packages`) to retain their
 * hydrated star ratings across catalog boots with zero D1 row reads.
 */
export async function readSharedEdgeRatingsMap(): Promise<Record<string, SharedEdgeRatingEntry>> {
  const cached = await readEdgeCacheJson<Record<string, SharedEdgeRatingEntry>>(SHARED_EDGE_RATINGS_CACHE_KEY);
  return cached && typeof cached === 'object' && !Array.isArray(cached) ? cached : {};
}

/**
 * Merges newly hydrated package star ratings and review thread counts into `/__pkg_ratings_map_v3`
 * in Isolate Memory + Cloudflare Edge Cache (24h TTL).
 */
export async function mergeSharedEdgeRatingsMap(
  updates: Record<string, SharedEdgeRatingEntry>
): Promise<void> {
  if (!updates || Object.keys(updates).length === 0) return;
  const current = await readSharedEdgeRatingsMap();
  let changed = false;
  for (const [rawKey, entry] of Object.entries(updates)) {
    const k = String(rawKey || '').trim().toLowerCase();
    if (!k || !entry) continue;
    const validCounts = parseNonZeroReviewThreadCounts(entry.review_thread_counts);
    const validScore = typeof entry.score === 'number' && entry.score >= 1 && entry.score <= 5 ? entry.score : 0;
    const isChecked = Boolean(entry.checked || validScore > 0 || validCounts);
    if (validScore <= 0 && !validCounts && !isChecked) continue;
    const prev = current[k];
    const isExplicitZeroReset = Boolean(entry.checked && validScore === 0 && !validCounts);
    const nextScore = isExplicitZeroReset
      ? 0
      : (validScore > 0 ? validScore : (prev?.score || 0));
    const nextCounts = isExplicitZeroReset
      ? undefined
      : (validCounts || prev?.review_thread_counts);
    const nextChecked = isChecked || Boolean(prev?.checked);
    if (
      !prev ||
      prev.score !== nextScore ||
      prev.checked !== nextChecked ||
      JSON.stringify(prev.review_thread_counts) !== JSON.stringify(nextCounts)
    ) {
      current[k] = {
        score: nextScore,
        ...(nextCounts ? { review_thread_counts: nextCounts } : {}),
        ...(nextChecked ? { checked: true } : {})
      };
      changed = true;
    }
  }
  if (changed) {
    await writeEdgeCacheJson(SHARED_EDGE_RATINGS_CACHE_KEY, current, 86400);
  }
}

/**
 * Reads an engine/protocol variant stored inside a single deterministic Edge Cache envelope key
 * so mutation invalidation clears all client engine variants in one delete call.
 */
export async function readEdgeCacheVariant<T>(
  baseCacheKey: string,
  variantKey: string,
  legacyFallbackMatch = false
): Promise<T | null> {
  const envelope = await readEdgeCacheJson<any>(baseCacheKey);
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return legacyFallbackMatch && envelope ? (envelope as T) : null;
  }
  if (envelope.__lhVariants && typeof envelope.__lhVariants === 'object') {
    const hit = envelope.__lhVariants[variantKey];
    return hit !== undefined ? (hit as T) : null;
  }
  return legacyFallbackMatch ? (envelope as T) : null;
}

/**
 * Writes an engine/protocol variant into a single deterministic Edge Cache envelope key,
 * bounding total stored variants to prevent unbounded JSON growth.
 */
export async function writeEdgeCacheVariant<T>(
  baseCacheKey: string,
  variantKey: string,
  value: T,
  ttlSeconds = 300,
  maxVariants = 12
): Promise<void> {
  const existing = await readEdgeCacheJson<any>(baseCacheKey).catch(() => null);
  const nextVariants: Record<string, any> =
    existing && typeof existing === 'object' && !Array.isArray(existing) && existing.__lhVariants && typeof existing.__lhVariants === 'object'
      ? { ...existing.__lhVariants }
      : {};
  if (!(variantKey in nextVariants)) {
    const keys = Object.keys(nextVariants);
    while (keys.length >= maxVariants) {
      const oldestKey = keys.shift();
      if (oldestKey) {
        delete nextVariants[oldestKey];
      }
    }
  }
  nextVariants[variantKey] = value;
  await writeEdgeCacheJson(baseCacheKey, { __lhVariants: nextVariants }, ttlSeconds);
}

export function buildPackageDetailEdgeCacheKey(
  author: string,
  name: string,
  mode: 'lite' | 'full' | 'full-readme',
  lang = 'en'
): string {
  const normalizedLang = String(lang || 'en').trim().toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'en';
  const langKeySegment = normalizedLang && normalizedLang !== 'en' ? `${normalizedLang}/` : '';
  const encA = encodeURIComponent(String(author || '').trim().toLowerCase());
  const encN = encodeURIComponent(String(name || '').trim().toLowerCase());
  return `https://edge-cache.luantihub.local/${PACKAGE_DETAIL_CACHE_VERSION}/${mode}/${langKeySegment}${encA}/${encN}`;
}

export function buildPackageReviewsEdgeCacheKey(author: string, name: string): string {
  const encA = encodeURIComponent(String(author || '').trim().toLowerCase());
  const encN = encodeURIComponent(String(name || '').trim().toLowerCase());
  return `${PACKAGE_REVIEWS_CACHE_PREFIX}/${encA}/${encN}`;
}

export function buildSsrPackageMetaEdgeCacheKey(author: string, name: string): string {
  const encA = encodeURIComponent(String(author || '').trim().toLowerCase());
  const encN = encodeURIComponent(String(name || '').trim().toLowerCase());
  return `/__ssr_pkg_meta_v5/${encA}/${encN}`;
}

export function buildAuthorProfileEdgeCacheKey(username: string): string {
  const encU = encodeURIComponent(String(username || '').trim().toLowerCase());
  return `${AUTHOR_PROFILE_CACHE_PREFIX}/${encU}`;
}

export function buildPackageStatsEdgeCacheKey(author: string, name: string, days: number): string {
  const encA = encodeURIComponent(String(author || '').trim().toLowerCase());
  const encN = encodeURIComponent(String(name || '').trim().toLowerCase());
  return `/__pkg_stats_v1/${encA}/${encN}/${Number(days) || 30}`;
}

export function buildAuthorStatsEdgeCacheKey(username: string, days: number): string {
  const encU = encodeURIComponent(String(username || '').trim().toLowerCase());
  return `/__author_stats_v1/${encU}/${Number(days) || 30}`;
}

export function buildSandboxManifestEdgeCacheKey(
  author: string,
  name: string,
  release = 'latest'
): string {
  const encA = encodeURIComponent(String(author || '').trim().toLowerCase());
  const encN = encodeURIComponent(String(name || '').trim().toLowerCase());
  const encRel = encodeURIComponent(String(release || 'latest').trim() || 'latest');
  return `https://cache.luantihub.internal${SANDBOX_MANIFEST_CACHE_PREFIX}/${encA}/${encN}/${encRel}`;
}

export interface PackageCacheInvalidationOptions {
  includeBootCatalog?: boolean;
  includeAuthorProfile?: boolean;
  includeGitRepoScan?: boolean;
  repoUrl?: string;
  commitSha?: string;
  extraAuthors?: string[];
}

export function buildPackageCacheInvalidationKeys(
  author: string,
  name: string,
  options?: PackageCacheInvalidationOptions
): string[] {
  const lowerA = String(author || '').trim().toLowerCase();
  const lowerN = String(name || '').trim().toLowerCase();
  const encA = encodeURIComponent(lowerA);
  const encN = encodeURIComponent(lowerN);
  const keys = new Set<string>([
    buildPackageDetailEdgeCacheKey(lowerA, lowerN, 'full', 'en'),
    buildPackageDetailEdgeCacheKey(lowerA, lowerN, 'lite', 'en'),
    buildPackageDetailEdgeCacheKey(lowerA, lowerN, 'full-readme', 'en'),
    buildPackageReviewsEdgeCacheKey(lowerA, lowerN),
    buildSandboxManifestEdgeCacheKey(lowerA, lowerN, 'latest'),
    `/__api_hydrate_v11_${encodeURIComponent(`${lowerA}/${lowerN}`)}`,
    `/__api_hydrate_v12_${encodeURIComponent(`${lowerA}/${lowerN}`)}`,
    `/__api_hydrate_v13_${encodeURIComponent(`${lowerA}/${lowerN}`)}`,
    `https://edge-cache.luantihub.local/pkg-readme-v1/${encA}/${encN}`,
    `https://edge-cache.luantihub.local/pkg-releases-v1/${encA}/${encN}`,
    buildSsrPackageMetaEdgeCacheKey(lowerA, lowerN)
  ]);

  for (const lang of ['en', 'sk', 'de', 'fr', 'es', 'ru']) {
    keys.add(`https://cache.luantihub.internal${FOR_CLIENT_CACHE_PREFIX}/${lang}/${encA}/${encN}/fsv=8`);
  }
  keys.add(`https://cache.luantihub.internal${PKG_DEPS_CACHE_PREFIX}/${encA}/${encN}/hard`);
  keys.add(`https://cache.luantihub.internal${PKG_DEPS_CACHE_PREFIX}/${encA}/${encN}/all`);

  for (const d of [7, 30, 90, 365]) {
    keys.add(buildPackageStatsEdgeCacheKey(lowerA, lowerN, d));
  }

  if (options?.includeBootCatalog !== false) {
    keys.add(BOOT_CATALOG_EDGE_CACHE_KEY);
    keys.add(`https://cache.luantihub.internal${BOOT_CATALOG_EDGE_CACHE_KEY}`);
    keys.add(IN_GAME_CATALOG_EPOCH_KEY);
    keys.add(UPDATES_EDGE_CACHE_KEY);
    keys.add(UPDATES_D1_OVERLAY_CACHE_KEY);
    keys.add(UPDATES_EPOCH_CACHE_KEY);
    keys.add('https://edge-cache.luantihub.local/pkg-top10-v1/today');
    keys.add('https://edge-cache.luantihub.local/pkg-top10-v1/week');
    keys.add('/__category_tag_index_v1_game');
    keys.add('/__category_tag_index_v1_txp');
    keys.add('/__category_tag_index_v1_mod');
  }

  const addAuthorKeys = (handle: string) => {
    const clean = String(handle || '').trim().toLowerCase();
    if (!clean) return;
    keys.add(buildAuthorProfileEdgeCacheKey(clean));
    keys.add(`/__author_sync_status_v1/${encodeURIComponent(clean)}`);
    for (const d of [7, 30, 90, 365]) {
      keys.add(buildAuthorStatsEdgeCacheKey(clean, d));
    }
  };

  if (options?.includeAuthorProfile) {
    addAuthorKeys(lowerA);
  }

  if (Array.isArray(options?.extraAuthors)) {
    for (const extra of options!.extraAuthors) {
      const cleanExtra = String(extra || '').trim().toLowerCase();
      if (cleanExtra) {
        keys.add(buildSsrPackageMetaEdgeCacheKey(cleanExtra, lowerN));
      }
      addAuthorKeys(extra);
    }
  }

  if (options?.includeGitRepoScan) {
    keys.add(`/__git_repo_scan_v11/${encA}/${encN}`);
    keys.add(`/__git_repo_scan_v12/${encA}/${encN}`);
    const normRepo = options.repoUrl ? normalizeGitRepoInputUrl(options.repoUrl) : '';
    if (normRepo) {
      for (const scanVer of ['v13', 'v14', 'v15']) {
        const baseScanKey = `/__git_repo_scan_${scanVer}/${encA}/${encN}/${encodeURIComponent(normRepo.toLowerCase())}`;
        keys.add(baseScanKey);
        const cleanSha = String(options.commitSha || '').trim().toLowerCase();
        if (cleanSha && cleanSha !== 'head' && cleanSha !== 'latest') {
          keys.add(`${baseScanKey}/sha=${encodeURIComponent(cleanSha.slice(0, 12))}`);
        }
      }
    }
  }

  return Array.from(keys);
}

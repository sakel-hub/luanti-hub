export const PKG_DETAIL_CACHE_NAME = 'lh-pkg-details-v1';
export const PKG_DETAIL_CACHE_MAX_ENTRIES = 150;
export const PKG_DETAIL_FRESH_MS = 60_000;
export const PKG_DETAIL_ONLINE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PKG_DETAIL_OFFLINE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const CACHE_LOCALES = ['en', 'sk', 'de', 'fr', 'es', 'ru'] as const;

export function canUsePackageDetailCacheStorage(): boolean {
  return (
    typeof caches !== 'undefined' &&
    Boolean(caches) &&
    typeof caches.open === 'function' &&
    typeof Response !== 'undefined'
  );
}

/**
 * Builds a deterministic relative cache URL for a package's full detail payload.
 */
export function buildPackageDetailCacheUrl(author: string, name: string, lang?: string): string {
  const cleanAuthor = String(author || '').trim().toLowerCase();
  const cleanName = String(name || '').trim().toLowerCase();
  const encAuthor = encodeURIComponent(cleanAuthor);
  const encName = encodeURIComponent(cleanName);
  const normalizedLang =
    String(lang || 'en')
      .trim()
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .slice(0, 2) || 'en';
  const qs = normalizedLang !== 'en' ? `?lang=${encodeURIComponent(normalizedLang)}` : '';
  return `/api/packages/${encAuthor}/${encName}/${qs}`;
}

/**
 * Reads a persisted package detail payload from CacheStorage (`lh-pkg-details-v1`).
 */
export async function readCachedPackageDetail(
  author: string,
  name: string,
  lang?: string
): Promise<{ data: any; ts: number } | null> {
  if (!author || !name || !canUsePackageDetailCacheStorage()) {
    return null;
  }
  try {
    const cache = await caches.open(PKG_DETAIL_CACHE_NAME);
    const cacheUrl = buildPackageDetailCacheUrl(author, name, lang);
    const match = await cache.match(cacheUrl);
    if (!match || !match.ok) return null;
    const rawHeader = match.headers?.get?.('X-LuantiHub-Cached-At');
    const parsedTs = rawHeader ? Number(rawHeader) : Date.now();
    const data = await match.json().catch(() => null);
    if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
      return null;
    }
    return {
      data,
      ts: Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : Date.now()
    };
  } catch {
    return null;
  }
}

/**
 * Writes a package detail payload into CacheStorage (`lh-pkg-details-v1`) and prunes the oldest entries
 * beyond `PKG_DETAIL_CACHE_MAX_ENTRIES`.
 */
export async function writeCachedPackageDetail(
  author: string,
  name: string,
  lang: string | undefined,
  data: any,
  ts = Date.now()
): Promise<void> {
  if (!author || !name || !data || typeof data !== 'object' || !canUsePackageDetailCacheStorage()) {
    return;
  }
  try {
    const cache = await caches.open(PKG_DETAIL_CACHE_NAME);
    const cacheUrl = buildPackageDetailCacheUrl(author, name, lang);
    const serialized = JSON.stringify(data);
    const res = new Response(serialized, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-LuantiHub-Cached-At': String(ts)
      }
    });
    await cache.put(cacheUrl, res);

    if (typeof cache.keys === 'function') {
      const keys = await cache.keys().catch(() => []);
      if (keys.length > PKG_DETAIL_CACHE_MAX_ENTRIES) {
        const overflow = keys.length - PKG_DETAIL_CACHE_MAX_ENTRIES;
        for (let i = 0; i < overflow; i++) {
          await cache.delete(keys[i]).catch(() => {});
        }
      }
    }
  } catch {
    // Ignore CacheStorage quota or security errors
  }
}

/**
 * Evicts persisted detail cache entries for a specific package across all supported locales.
 */
export async function deleteCachedPackageDetail(author: string, name: string): Promise<void> {
  if (!author || !name || !canUsePackageDetailCacheStorage()) {
    return;
  }
  try {
    const cache = await caches.open(PKG_DETAIL_CACHE_NAME);
    const encAuthor = encodeURIComponent(String(author).trim().toLowerCase());
    const encName = encodeURIComponent(String(name).trim().toLowerCase());
    const targetPrefix = `/api/packages/${encAuthor}/${encName}/`;
    if (typeof cache.keys === 'function') {
      const keys = await cache.keys().catch(() => []);
      await Promise.all(
        keys
          .filter(req => {
            const url = typeof req === 'string' ? req : String(req?.url || '');
            return url.includes(targetPrefix);
          })
          .map(req => cache.delete(req).catch(() => {}))
      );
    }
    await Promise.all(
      CACHE_LOCALES.map(lang =>
        cache.delete(buildPackageDetailCacheUrl(author, name, lang)).catch(() => {})
      )
    );
  } catch {
    // Ignore CacheStorage errors
  }
}

/**
 * Clears the entire persistent package detail CacheStorage bucket (`lh-pkg-details-v1`).
 */
export async function clearAllCachedPackageDetails(): Promise<void> {
  if (typeof caches === 'undefined' || !caches || typeof caches.delete !== 'function') {
    return;
  }
  try {
    await caches.delete(PKG_DETAIL_CACHE_NAME);
  } catch {
    // Ignore CacheStorage errors
  }
}

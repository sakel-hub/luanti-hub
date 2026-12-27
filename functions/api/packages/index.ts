import {
  DEFAULT_CONTENTDB_TAGS,
  fetchUpstreamJsonCached,
  fetchWithAnubisSupport,
  fetchGitRepoReleasesAndTags,
  fetchGitSmartHttpRefs,
  syncDebouncedGitVersionStamp,
  fetchAccurateGitZipSize,
  fetchLatestLuantiBlogPost,
  parseJsonArray,
  normalizeRepoKey,
  readEdgeCacheJson,
  readEdgeCacheJsonSwr,
  writeEdgeCacheJson,
  resolveGitProviderFromRepoUrl,
  runWithD1ColumnFallback,
  claimD1BackfillSlot,
  ensureExtendedPackageColumns,
  ensurePromotionAndTagTables,
  scanGitRepoMetadataCached,
  extractEmbeddedVideo,
  parseNonZeroReviewThreadCounts,
  deriveReviewThreadCountsFromList,
  computeStarRatingFromData,
  buildReverseDependencyCountMap,
  computeDependencyPrioritizationMultiplier,
  isPrimarilyDependencyPackage,
  readSharedEdgeRatingsMap,
  mergeSharedEdgeRatingsMap,
  SharedEdgeRatingEntry,
  isGitRepositoryAssetUrl,
  isDeadMirrorScreenshotUrl,
  sanitizePackageImageUrl,
  formatContentDbCdnUrl,
  isContentDbThumbnailUrl,
  upgradeContentDbThumbnailUrl,
  toLegacyLuantiClientThumbnailUrl,
  selectSharpPackageBanner,
  mergeScreenshotsPreferringGit,
  toProxiedGitImageIfNeeded,
  isPackageDeprecated,
  isGitProviderId,
  detectGitProviderFromUrl,
  getLastKnownActivePromotions,
  setLastKnownActivePromotions,
  getUnifiedCatalogTags,
  isValidActivePromotionRow,
  fetchRecentContentDbReviewsCached,
  normalizeUtcIsoTimestamp,
  computeLuantiHubFrecencyMetrics,
  mergeLuantiHubAndContentDbGameSupport,
  parsePackageTranslations,
  parseBadgeTagsArray,
  ORGANIC_CODE_TAG,
  BOOT_CATALOG_EDGE_CACHE_KEY,
  IN_GAME_CATALOG_CACHE_PREFIX,
  IN_GAME_CATALOG_EPOCH_KEY,
  computeLuantiClientReleaseId,
  sanitizeLuantiEngineQueryParams,
  normalizeLuantiBaseAuthor,
  sanitizeLuantiTechnicalName,
  createUpstreamRepoLookup,
  registerUpstreamRepoEntry,
  matchUpstreamRepoEntry,
  readResponseBytesBounded,
  isUntrustedTunnelOrPrivateHost
} from '../lib/upstream';
import { normalizePromotionRow } from '../promotions/index';
import {
  buildMesehubForgejoApiRawUrl,
  resolveJamBrewImageToDirectGitUrl,
  ROOT_SCREENSHOT_FILENAMES
} from '../../../src/app/core/config/git-providers.config';
import {
  isJam2026AllowedImageHost,
  isJam2026Tag,
  resolveJam2026ClientScreenshotUrl,
  syncJam2026IntoPromoRowDelta,
  applyJam2026RepoOverlayOnCatalog,
  buildJam2026StandalonePromoDelta
} from '../lib/jam-2026';

import { parseCookies, verifySessionToken } from '../auth/lib/session';
import { reconcilePackageDownloadCounts } from '../../../src/app/core/models/package.model';

interface Env {
  DB?: any;
  SESSION_SECRET?: string;
}

let lastCatalogNoCacheAt = 0;

function buildBootBundleWeakEtag(payload: any): string {
  let h = 2166136261;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= 124;
    h = Math.imul(h, 16777619);
  };
  const pkgs = Array.isArray(payload?.packages) ? payload.packages : [];
  feed(String(pkgs.length));
  for (let i = 0; i < pkgs.length; i++) {
    const p = pkgs[i];
    if (!p) continue;
    feed(
      `${p.id || ''}:${p.updated_at || ''}:${p.release || p.release_id || ''}:${p.latest_commit_sha || ''}:${p.downloads ?? 0}:${p.score ?? 0}:${p.banner || ''}:${Array.isArray(p.tags) ? p.tags.length : 0}`
    );
  }
  const promos = Array.isArray(payload?.promotions) ? payload.promotions : [];
  feed(`p=${promos.length}`);
  for (const pr of promos) {
    if (!pr) continue;
    feed(
      `${pr.id || ''}:${pr.updated_at || ''}:${pr.title || ''}:${pr.banner_url || ''}:${pr.row_enabled ? 1 : 0}:${pr.priority ?? 0}`
    );
  }
  if (payload?.latestBlogPost) {
    feed(`${payload.latestBlogPost.url || ''}:${payload.latestBlogPost.published_at || ''}`);
  }
  const recent = Array.isArray(payload?.recentlyAdded) ? payload.recentlyAdded : [];
  for (let i = 0; i < Math.min(3, recent.length); i++) {
    feed(`${recent[i]?.id || ''}:${recent[i]?.updated_at || ''}`);
  }
  const t10Today = Array.isArray(payload?.top10Today) ? payload.top10Today : [];
  for (const t of t10Today) {
    feed(`${t?.id || ''}:${t?.downloads ?? 0}`);
  }
  const t10Week = Array.isArray(payload?.top10Week) ? payload.top10Week : [];
  for (const t of t10Week) {
    feed(`${t?.id || ''}:${t?.downloads ?? 0}`);
  }
  const reviews = Array.isArray(payload?.recentReviews) ? payload.recentReviews : [];
  for (let i = 0; i < Math.min(3, reviews.length); i++) {
    feed(`${reviews[i]?.id || ''}:${reviews[i]?.created_at || ''}`);
  }
  const tags = Array.isArray(payload?.tags) ? payload.tags : [];
  feed(`tags=${tags.length}`);
  return `W/"boot-${(h >>> 0).toString(36)}"`;
}

function buildBootBundleResponse(
  payload: any,
  request: Request,
  headers: Record<string, string>
): Response {
  const etag = buildBootBundleWeakEtag(payload);
  const outHeaders: Record<string, string> = {
    ...headers,
    ETag: etag
  };
  const ifNoneMatch = request?.headers?.get('If-None-Match') || '';
  if (ifNoneMatch && ifNoneMatch.split(',').some(tag => tag.trim() === etag)) {
    return new Response(null, { status: 304, headers: outHeaders });
  }
  return new Response(JSON.stringify(payload), { headers: outHeaders });
}

interface PromoRowDelta {
  tagMap: Record<string, string[]>;
  repoTagMap?: Record<string, string[]>;
  items: any[];
}

/**
 * Syncs packages matching active Promotional Package Row #1 rules from ContentDB (`GET /api/packages/?tag=<tag>&fmt=vcs`)
 * with a 5-minute (300s) Edge Cache TTL and persists tag-to-package memberships in D1 (`promo_tag_packages`)
 * so LuantiHub remains ContentDB-agnostic even if ContentDB is offline.
 */
export async function syncActivePromotionRowPackages(
  activePromos: any[] | undefined | null,
  db?: any,
  noCache = false,
  upstreamCatalog?: any[]
): Promise<PromoRowDelta | null> {
  if (!Array.isArray(activePromos) || activePromos.length === 0) return null;

  const rowPromos = activePromos
    .map((p) => normalizePromotionRow(p))
    .filter((p) => p && p.row_enabled);
  if (rowPromos.length === 0) return null;

  const uniqueTags = Array.from(
    new Set(
      rowPromos
        .flatMap((p) => parseJsonArray(p.row_filter_tags))
        .map((t) => String(t || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 4);

  const uniqueAuthors = Array.from(
    new Set(
      rowPromos
        .filter((p) => parseJsonArray(p.row_filter_tags).length === 0 && p.row_filter_author)
        .map((p) => String(p.row_filter_author || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 2);

  if (uniqueTags.length === 0 && uniqueAuthors.length === 0) return null;

  const cacheSignature = `tags=${uniqueTags.map((t) => t.toLowerCase()).sort().join(',')}|authors=${uniqueAuthors.map((a) => a.toLowerCase()).sort().join(',')}`;
  const syncCacheKey = `/__promo_row_sync_v5_${encodeURIComponent(cacheSignature)}`;

  if (!noCache) {
    const cachedDelta = await readEdgeCacheJson<PromoRowDelta>(syncCacheKey);
    if (cachedDelta && cachedDelta.tagMap && Array.isArray(cachedDelta.items)) {
      return cachedDelta;
    }
  }

  const tagMap: Record<string, string[]> = {};
  const discoveredByKey = new Map<string, any>();
  const addTagStamp = (lowerPkgId: string, tag: string) => {
    if (!lowerPkgId || !tag) return;
    const list = tagMap[lowerPkgId] || [];
    if (!list.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      list.push(tag);
      tagMap[lowerPkgId] = list;
    }
  };

  // 1. Read persisted tag-to-package memberships from D1 `promo_tag_packages` first (offline & custom tag support)
  const existingD1Pairs = new Set<string>();
  if (db && uniqueTags.length > 0) {
    try {
      const lowerTags = uniqueTags.map((t) => t.toLowerCase());
      const placeholders = lowerTags.map(() => '?').join(', ');
      const d1RowsRes = await db
        .prepare(`SELECT tag_name, package_id FROM promo_tag_packages WHERE LOWER(tag_name) IN (${placeholders}) LIMIT 500`)
        .bind(...lowerTags)
        .all()
        .catch(() => null);
      if (Array.isArray(d1RowsRes?.results)) {
        for (const r of d1RowsRes.results) {
          if (r?.package_id && r?.tag_name) {
            const lowerPkgId = String(r.package_id).toLowerCase();
            const rawTagName = String(r.tag_name);
            existingD1Pairs.add(`${rawTagName.toLowerCase()}::${lowerPkgId}`);
            addTagStamp(lowerPkgId, rawTagName);
          }
        }
      }
    } catch {
      // Ignore if table not yet initialized
    }
  }

  // 2. Query ContentDB `/api/packages/?tag=<tag>&fmt=vcs` (300s Edge Cache per tag) and persist new associations to D1
  const d1UpsertPairs: Array<{ tag: string; pkgId: string }> = [];
  const queuedUpsertKeys = new Set<string>();

  await Promise.all([
    ...uniqueTags.map(async (tag) => {
      const list = await fetchUpstreamJsonCached<any[]>(
        `/packages/?tag=${encodeURIComponent(tag)}&fmt=vcs`,
        300
      ).catch(() => null);
      if (!Array.isArray(list)) return;
      const lowerTag = tag.toLowerCase();
      for (const item of list) {
        if (!item?.author || !item?.name) continue;
        const canonicalId = `${item.author}/${item.name}`;
        const lowerId = canonicalId.toLowerCase();
        addTagStamp(lowerId, tag);
        const pairKey = `${lowerTag}::${lowerId}`;
        if (!existingD1Pairs.has(pairKey) && !queuedUpsertKeys.has(pairKey)) {
          queuedUpsertKeys.add(pairKey);
          d1UpsertPairs.push({ tag, pkgId: canonicalId });
        }
        if (!discoveredByKey.has(lowerId)) {
          discoveredByKey.set(lowerId, item);
        }
      }
    }),
    ...uniqueAuthors.map(async (authorName) => {
      const list = await fetchUpstreamJsonCached<any[]>(
        `/packages/?author=${encodeURIComponent(authorName)}&fmt=vcs`,
        300
      ).catch(() => null);
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item?.author || !item?.name) continue;
        const lowerId = `${item.author}/${item.name}`.toLowerCase();
        if (!discoveredByKey.has(lowerId)) {
          discoveredByKey.set(lowerId, item);
        }
      }
    })
  ]);

  const repoTagMap = await syncJam2026IntoPromoRowDelta({
    uniqueTags,
    addTagStamp,
    discoveredByKey,
    existingD1Pairs,
    queuedUpsertKeys,
    d1UpsertPairs,
    db,
    noCache,
    upstreamCatalog
  });

  if (db && d1UpsertPairs.length > 0) {
    const runTagPkgUpsert = async () => {
      const stmts = d1UpsertPairs.slice(0, 120).map((pair) =>
        db
          .prepare(`
            INSERT INTO promo_tag_packages (tag_name, package_id, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(tag_name, package_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
          `)
          .bind(pair.tag, pair.pkgId)
      );
      if (typeof db.batch === 'function') {
        await db.batch(stmts);
      } else {
        for (const s of stmts) {
          await s.run();
        }
      }
    };

    try {
      await runTagPkgUpsert();
    } catch (err: any) {
      if (/no such table|no such column/i.test(String(err?.message || ''))) {
        await ensurePromotionAndTagTables(db, true);
        await runTagPkgUpsert().catch(() => {});
      }
    }
  }

  const delta: PromoRowDelta = {
    tagMap,
    ...(repoTagMap ? { repoTagMap } : {}),
    items: Array.from(discoveredByKey.values())
  };

  await writeEdgeCacheJson(syncCacheKey, delta, 300);
  return delta;
}

/**
 * Overlays synced promotional tag stamps and any brand-new ContentDB submissions onto the catalog array.
 */
export function overlayPromotionRowDeltaOnCatalog(
  packagesList: any[],
  delta: PromoRowDelta | null,
  blockedIds?: Set<string>,
  lhDownloadsMap?: Map<string, number>,
  appendMissingItems = true
): any[] {
  if (!Array.isArray(packagesList) || !delta) return packagesList;
  const tagMapEntries = Object.entries(delta.tagMap || {});
  const repoTagEntries = Object.entries(delta.repoTagMap || {});
  const items = Array.isArray(delta.items) ? delta.items : [];
  if (tagMapEntries.length === 0 && repoTagEntries.length === 0 && items.length === 0) return packagesList;

  let result: any[] | null = null;
  const indexByLowerId = new Map<string, number>();
  for (let i = 0; i < packagesList.length; i++) {
    const pkg = packagesList[i];
    const id = String(pkg?.id || (pkg?.author && pkg?.name ? `${pkg.author}/${pkg.name}` : '')).toLowerCase();
    if (id) indexByLowerId.set(id, i);
  }

  // 1. Stamp promotional tags onto existing catalog items (cloning lazily only if a tag is missing)
  for (const [lowerId, tagsToAdd] of tagMapEntries) {
    const idx = indexByLowerId.get(lowerId);
    if (idx === undefined || !Array.isArray(tagsToAdd) || tagsToAdd.length === 0) continue;
    const existingPkg = (result || packagesList)[idx];
    const existingTags: string[] = Array.isArray(existingPkg.tags) ? existingPkg.tags : [];
    let currentTags: string[] | null = null;
    for (const t of tagsToAdd) {
      if (t && !existingTags.some((ct) => String(ct).toLowerCase() === t.toLowerCase())) {
        if (!currentTags) currentTags = [...existingTags];
        if (!currentTags.some((ct) => String(ct).toLowerCase() === t.toLowerCase())) {
          currentTags.push(t);
        }
      }
    }
    if (currentTags) {
      if (!result) result = [...packagesList];
      const existingBadgeTags: string[] = Array.isArray(existingPkg.badge_tags) ? existingPkg.badge_tags : [];
      const hasJamTagStamped = currentTags.some((ct) => String(ct).toLowerCase() === 'jam_game_2026');
      const nextBadgeTags =
        hasJamTagStamped && !existingBadgeTags.some((bt) => String(bt).toLowerCase() === 'jam_game_2026')
          ? [...existingBadgeTags, 'jam_game_2026']
          : undefined;
      result[idx] = {
        ...existingPkg,
        tags: currentTags,
        ...(nextBadgeTags ? { badge_tags: nextBadgeTags } : {})
      };
    }
  }

  // 1b. Stamp promotional tags onto existing catalog items matched by repository URL (e.g. Game Jam 2026 entries also on ContentDB)
  const { packages: repoOverlaidList, matchedRepoKeys } = applyJam2026RepoOverlayOnCatalog(
    result || packagesList,
    delta.repoTagMap,
    items
  );

  // 1c. Preserve/advance release & commit metadata for existing non-official packages matched by id
  let idSyncedList: any[] | null = null;
  if (items.length > 0) {
    const deltaItemByLowerId = new Map<string, any>();
    for (const item of items) {
      if (item?.author && item?.name) {
        deltaItemByLowerId.set(`${item.author}/${item.name}`.toLowerCase(), item);
      }
    }
    for (let i = 0; i < repoOverlaidList.length; i++) {
      const existing = repoOverlaidList[i];
      const existingId = String(
        existing?.id || (existing?.author && existing?.name ? `${existing.author}/${existing.name}` : '')
      ).toLowerCase();
      if (!existingId) continue;
      const deltaItem = deltaItemByLowerId.get(existingId);
      if (!deltaItem) continue;
      const isOfficialExisting = Array.isArray(existing.sources)
        ? existing.sources.includes('official')
        : existing.source === 'official' || existing.provider === 'contentdb';
      const isOfficialDelta = Array.isArray(deltaItem.sources)
        ? deltaItem.sources.includes('official')
        : deltaItem.source === 'official' || deltaItem.provider === 'contentdb';
      if (isOfficialExisting || isOfficialDelta) continue;
      const maxRelease = Math.max(Number(existing.release) || 0, Number(deltaItem.release) || 0);
      const nextSha = deltaItem.latest_commit_sha || existing.latest_commit_sha;
      const needsDeltaLicense = Boolean(
        (deltaItem as any)?._d1LicenseSynced &&
        deltaItem.license &&
        deltaItem.license !== existing.license
      );
      if (
        (maxRelease > 0 && maxRelease !== Number(existing.release || 0)) ||
        (nextSha && existing.latest_commit_sha !== nextSha) ||
        needsDeltaLicense
      ) {
        if (!idSyncedList) idSyncedList = [...repoOverlaidList];
        idSyncedList[i] = {
          ...existing,
          ...(maxRelease > 0 ? { release: maxRelease } : {}),
          ...(nextSha ? { latest_commit_sha: nextSha } : {}),
          ...(deltaItem.updated_at && (!existing.updated_at || deltaItem.updated_at > existing.updated_at)
            ? { updated_at: deltaItem.updated_at }
            : {}),
          ...(needsDeltaLicense
            ? {
                license: deltaItem.license,
                ...(deltaItem.media_license ? { media_license: deltaItem.media_license } : {})
              }
            : {})
        };
      }
    }
  }

  // 2. Inject brand-new ContentDB or Jam 2026 submissions that arrived after the 30-min catalog bundle was built
  const baseList = idSyncedList || repoOverlaidList;
  if (!appendMissingItems) {
    return baseList;
  }
  const appendedNew: any[] = [];
  for (const item of items) {
    if (!item?.author || !item?.name) continue;
    const canonicalId = `${item.author}/${item.name}`;
    const lowerId = canonicalId.toLowerCase();
    if (blockedIds?.has(lowerId) || indexByLowerId.has(lowerId)) continue;
    const itemRepoKey = normalizeRepoKey(item.repo_url || item.repo);
    if (itemRepoKey && matchedRepoKeys.has(itemRepoKey)) continue;

    const itemTags = Array.from(
      new Set([
        ...(Array.isArray(item.tags)
          ? item.tags.map((t: any) => (typeof t === 'string' ? t : t?.name || '')).filter(Boolean)
          : []),
        ...(delta.tagMap[lowerId] || []),
        item.type || 'mod'
      ])
    ).filter(Boolean);

    const shortDesc = item.short_desc || item.short_description || '';
    const thumb = sanitizePackageImageUrl(item.thumbnail) || null;
    const banner = sanitizePackageImageUrl(item.banner) || thumb;
    const relEpochMs = Number(item.release) > 100000000 ? Number(item.release) * 1000 : Date.now();
    const isoDate = new Date(relEpochMs).toISOString();

    const isGitOnlyDeltaItem =
      item.source === 'git' &&
      (!Array.isArray(item.sources) || !item.sources.includes('official')) &&
      !(Number(item.contentdb_downloads || 0) > 0) &&
      !itemTags.includes('contentdb');
    const hasOfficialDelta =
      !isGitOnlyDeltaItem &&
      (item.provider === 'contentdb' ||
        item.source === 'official' ||
        (Array.isArray(item.sources) && item.sources.includes('official')) ||
        Number(item.contentdb_downloads || 0) > 0 ||
        itemTags.includes('contentdb'));
    const recDeltaDl = reconcilePackageDownloadCounts({
      contentdbDownloads: Number(item.contentdb_downloads || 0),
      luantihubDownloads: Math.max(
        Number(item.luantihub_downloads || 0),
        lhDownloadsMap?.get(lowerId) || 0
      ),
      reportedTotalDownloads: Number(item.downloads || 0),
      hasContentDbSource: hasOfficialDelta,
      isPureGitOnly: !hasOfficialDelta
    });
    const itemCdbDl = recDeltaDl.contentdbDownloads;
    const itemLhDl = recDeltaDl.luantihubDownloads;
    const itemTotalDl = recDeltaDl.downloads;

    const newCatalogItem = {
      ...item,
      id: canonicalId,
      author: item.author,
      name: item.name,
      title: item.title || item.name,
      type: item.type === 'modpack' ? 'mod' : (item.type || 'mod'),
      short_desc: shortDesc,
      short_description: shortDesc,
      release: Number(item.release) || 1,
      thumbnail: thumb,
      banner,
      tags: itemTags,
      downloads: itemTotalDl,
      contentdb_downloads: itemCdbDl,
      luantihub_downloads: itemLhDl,
      score: computeCatalogStarRating(item),
      contentdb_score: Number(item.score || 0),
      min_minetest_version: item.min_minetest_version || '5.0.0',
      created_at: item.created_at || isoDate,
      updated_at: item.updated_at || isoDate,
      provider: item.provider || (hasOfficialDelta ? 'contentdb' : 'github'),
      source: item.source || (hasOfficialDelta ? 'official' : 'git'),
      sources:
        Array.isArray(item.sources) && item.sources.length > 0
          ? item.sources
          : hasOfficialDelta
            ? ['official']
            : ['git']
    };
    indexByLowerId.set(lowerId, baseList.length + appendedNew.length);
    appendedNew.push(newCatalogItem);
  }

  return appendedNew.length > 0 ? [...appendedNew, ...baseList] : baseList;
}

function mergePromoDeltas(primary: PromoRowDelta | null, secondary: PromoRowDelta | null): PromoRowDelta | null {
  if (!primary) return secondary;
  if (!secondary) return primary;
  const tagMap: Record<string, string[]> = { ...(primary.tagMap || {}) };
  for (const [k, tags] of Object.entries(secondary.tagMap || {})) {
    const existing = tagMap[k] || [];
    const next = [...existing];
    for (const t of tags) {
      if (t && !next.some((et) => et.toLowerCase() === t.toLowerCase())) {
        next.push(t);
      }
    }
    tagMap[k] = next;
  }
  const repoTagMap =
    primary.repoTagMap || secondary.repoTagMap
      ? { ...(primary.repoTagMap || {}), ...(secondary.repoTagMap || {}) }
      : undefined;
  return {
    tagMap,
    ...(repoTagMap ? { repoTagMap } : {}),
    items: [...(primary.items || []), ...(secondary.items || [])]
  };
}

async function resolveActivePromosWithDbFallback(db?: any): Promise<any[]> {
  const nowMs = Date.now();
  const cachedMem = getLastKnownActivePromotions(nowMs);
  if (Array.isArray(cachedMem) && cachedMem.length > 0) {
    return cachedMem;
  }
  const cachedEdge = await readEdgeCacheJson<any[]>('/__active_promotions_v1').catch(() => null);
  if (Array.isArray(cachedEdge)) {
    const validEdge = cachedEdge
      .filter((r: any) => isValidActivePromotionRow(r, nowMs))
      .map((r: any) => normalizePromotionRow(r));
    setLastKnownActivePromotions(validEdge);
    return validEdge;
  }
  if (!db) return [];
  try {
    const res = await db
      .prepare(`SELECT * FROM hero_promotions ORDER BY priority DESC, created_at DESC LIMIT 20`)
      .all();
    const validRows = (res?.results || [])
      .filter((r: any) => isValidActivePromotionRow(r, nowMs))
      .map((r: any) => normalizePromotionRow(r));
    setLastKnownActivePromotions(validRows);
    await writeEdgeCacheJson('/__active_promotions_v1', validRows, 21600).catch(() => {});
    return validRows;
  } catch {
    return [];
  }
}

async function syncAndOverlayCatalogWithPromosAndJam(options: {
  packagesList: any[];
  activePromos?: any[] | null;
  db?: any;
  noCache?: boolean;
  upstreamCatalog?: any[];
  blockedIds?: Set<string>;
  lhDownloadsMap?: Map<string, number>;
  appendMissingItems?: boolean;
}): Promise<{ packages: any[]; effectiveDelta: PromoRowDelta | null }> {
  const {
    packagesList,
    activePromos,
    db,
    noCache = false,
    upstreamCatalog,
    blockedIds,
    lhDownloadsMap,
    appendMissingItems = true
  } = options;

  const promoDelta =
    Array.isArray(activePromos) && activePromos.length > 0
      ? await syncActivePromotionRowPackages(activePromos, db, noCache, upstreamCatalog).catch(() => null)
      : null;
  const jamDelta = !promoDelta?.repoTagMap
    ? await buildJam2026StandalonePromoDelta(db, noCache, upstreamCatalog).catch(() => null)
    : null;
  const effectiveDelta = mergePromoDeltas(promoDelta, jamDelta);
  const overlaid = effectiveDelta
    ? overlayPromotionRowDeltaOnCatalog(
        packagesList,
        effectiveDelta,
        blockedIds,
        lhDownloadsMap,
        appendMissingItems
      )
    : packagesList;
  return { packages: overlaid, effectiveDelta };
}

function computeCatalogStarRating(item: any, d1StarAvg?: number): number {
  return computeStarRatingFromData(item, 0, d1StarAvg);
}

interface PackageVelocityMetrics {
  todayDl: number;
  weekDl: number;
  todayIntentDl: number;
  weekIntentDl: number;
  todayViews: number;
  weekViews: number;
  conversionRate: number;
  dependencyRatio: number;
}

function buildTop10FromCatalog(
  mergedCatalog: any[],
  telemetryMap: Map<string, PackageVelocityMetrics>,
  favoritesMap: Map<string, number>,
  timeframe: 'today' | 'week'
): any[] {
  const activeCatalog = mergedCatalog.filter(item => !isPackageDeprecated(item));
  const catalogByLowerId = new Map<string, any>();
  for (const item of activeCatalog) {
    if (item?.id) {
      catalogByLowerId.set(String(item.id).toLowerCase(), item);
    }
  }

  const authorCounts = new Map<string, number>();
  const canTakeAuthor = (author?: string, maxPerAuthor = 2): boolean => {
    const key = String(author || '').trim().toLowerCase();
    if (!key) return true;
    return (authorCounts.get(key) || 0) < maxPerAuthor;
  };
  const markAuthor = (author?: string): void => {
    const key = String(author || '').trim().toLowerCase();
    if (key) {
      authorCounts.set(key, (authorCounts.get(key) || 0) + 1);
    }
  };

  const top10: any[] = [];
  const deferredSameAuthor: any[] = [];
  const deferredDependencyOnly: any[] = [];
  const nowMs = Date.now();

  const scoredTelemetry: Array<{
    lowerId: string;
    item: any;
    periodDl: number;
    compositeScore: number;
    isPureDep: boolean;
  }> = [];
  for (const [lowerId, m] of telemetryMap.entries()) {
    const match = catalogByLowerId.get(lowerId);
    if (!match) continue;
    const periodDl = timeframe === 'today' ? m.todayDl : m.weekDl;
    const periodIntentDl = timeframe === 'today' ? m.todayIntentDl : m.weekIntentDl;
    const periodViews = timeframe === 'today' ? m.todayViews : m.weekViews;
    if (periodDl <= 0 && periodViews <= 0) continue;

    const depMultiplier = computeDependencyPrioritizationMultiplier(
      match,
      m.dependencyRatio,
      match.reverse_dep_count
    );
    const isPureDep = isPrimarilyDependencyPackage(
      match,
      m.dependencyRatio,
      match.reverse_dep_count
    );

    const favs = favoritesMap.get(lowerId) || Number(match.favorites_count || 0);
    const starMultiplier = match.score >= 1 ? 0.85 + (Number(match.score) / 5) * 0.35 : 1.0;
    let freshnessBonus = 0;
    if (match.updated_at) {
      const updatedMs = Date.parse(String(match.updated_at)) || 0;
      if (updatedMs > 0 && nowMs - updatedMs <= 14 * 86400000) {
        freshnessBonus = timeframe === 'today' ? 1.5 : 1.0;
      }
    }

    const compositeScore =
      (periodIntentDl * (1 + m.conversionRate * 0.5) +
        periodViews * 0.18 +
        Math.min(6, favs * 0.6) +
        freshnessBonus) *
      starMultiplier *
      depMultiplier;

    if (compositeScore > 0) {
      scoredTelemetry.push({ lowerId, item: match, periodDl, compositeScore, isPureDep });
    }
  }

  scoredTelemetry.sort((a, b) => b.compositeScore - a.compositeScore || b.periodDl - a.periodDl);

  for (const entry of scoredTelemetry) {
    if (top10.length >= 10) break;
    const enrichedItem = {
      ...entry.item,
      downloads: Math.max(Number(entry.item.downloads || 0), entry.periodDl)
    };
    if (entry.isPureDep) {
      deferredDependencyOnly.push(enrichedItem);
      continue;
    }
    if (!canTakeAuthor(enrichedItem.author, 2)) {
      deferredSameAuthor.push(enrichedItem);
      continue;
    }
    markAuthor(enrichedItem.author);
    top10.push(enrichedItem);
  }

  if (top10.length < 10) {
    const remaining = [...activeCatalog].sort((a, b) => {
      const favA = favoritesMap.get(String(a.id || '').toLowerCase()) || 0;
      const favB = favoritesMap.get(String(b.id || '').toLowerCase()) || 0;
      const convA = Number(a.conversion_rate || 0);
      const convB = Number(b.conversion_rate || 0);
      const depMultA = computeDependencyPrioritizationMultiplier(
        a,
        a.dependency_ratio,
        a.reverse_dep_count
      );
      const depMultB = computeDependencyPrioritizationMultiplier(
        b,
        b.dependency_ratio,
        b.reverse_dep_count
      );
      if (timeframe === 'today') {
        const updA = Date.parse(String(a.updated_at || '')) || 0;
        const updB = Date.parse(String(b.updated_at || '')) || 0;
        const recencyA = updA > 0 && nowMs - updA <= 30 * 86400000 ? 180 : 0;
        const recencyB = updB > 0 && nowMs - updB <= 30 * 86400000 ? 180 : 0;
        const velA = Number(a.score_downloads ?? a.luantihub_score_downloads ?? 0);
        const velB = Number(b.score_downloads ?? b.luantihub_score_downloads ?? 0);
        const scoreA =
          ((Number(a.contentdb_score ?? a.score) || 0) * 8 +
            velA * 14 +
            Math.log10((Number(a.downloads) || 1) + 1) * 50 +
            convA * 120 +
            favA * 35 +
            recencyA) *
          depMultA;
        const scoreB =
          ((Number(b.contentdb_score ?? b.score) || 0) * 8 +
            velB * 14 +
            Math.log10((Number(b.downloads) || 1) + 1) * 50 +
            convB * 120 +
            favB * 35 +
            recencyB) *
          depMultB;
        return scoreB - scoreA;
      }
      const velWeekA = Number(a.score_downloads ?? a.luantihub_score_downloads ?? 0);
      const velWeekB = Number(b.score_downloads ?? b.luantihub_score_downloads ?? 0);
      const scoreA =
        ((Number(a.downloads) || 0) * (1 + convA * 0.25) +
          velWeekA * 25 +
          (Number(a.contentdb_score) || 0) * 3 +
          favA * 180) *
        depMultA;
      const scoreB =
        ((Number(b.downloads) || 0) * (1 + convB * 0.25) +
          velWeekB * 25 +
          (Number(b.contentdb_score) || 0) * 3 +
          favB * 180) *
        depMultB;
      return scoreB - scoreA;
    });

    for (const item of remaining) {
      if (top10.length >= 10) break;
      const lowerId = String(item.id || `${item.author}/${item.name}`).toLowerCase();
      if (top10.some(p => String(p.id).toLowerCase() === lowerId)) continue;
      if (isPrimarilyDependencyPackage(item, item.dependency_ratio, item.reverse_dep_count)) {
        deferredDependencyOnly.push(item);
        continue;
      }
      if (!canTakeAuthor(item.author, 2)) {
        deferredSameAuthor.push(item);
        continue;
      }
      markAuthor(item.author);
      top10.push(item);
    }
  }

  for (const fallback of [...deferredSameAuthor, ...deferredDependencyOnly]) {
    if (top10.length >= 10) break;
    const lowerId = String(fallback.id || `${fallback.author}/${fallback.name}`).toLowerCase();
    if (!top10.some(p => String(p.id).toLowerCase() === lowerId)) {
      top10.push(fallback);
    }
  }

  return top10;
}

const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
  'content.luanti.org',
  'cdn.content.luanti.org',
  'contentdb.milcho.org',
  'blog.luanti.org',
  'github.com',
  'raw.githubusercontent.com',
  'avatars.githubusercontent.com',
  'user-images.githubusercontent.com',
  'private-user-images.githubusercontent.com',
  'media.githubusercontent.com',
  'camo.githubusercontent.com',
  'objects.githubusercontent.com',
  'codeberg.org',
  'gitlab.com',
  'framagit.org',
  'salsa.debian.org',
  'secure.gravatar.com',
  'git.minetest.land',
  'mese.hub',
  'bitbucket.org',
  'api.bitbucket.org'
]);

const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024;

export function detectImageMimeType(contentTypeHeader: string, bytes: Uint8Array): string | null {
  const ct = (contentTypeHeader || '').split(';')[0].trim().toLowerCase();
  if (
    ct.includes('svg') ||
    ct.includes('xml') ||
    ct.startsWith('text/html') ||
    ct.startsWith('application/json') ||
    ct.startsWith('text/plain')
  ) {
    return null;
  }

  // Strip optional UTF-8 BOM + ASCII whitespace and reject any XML/SVG/HTML payload starting with `<` (0x3c)
  let nonWsIdx = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    nonWsIdx = 3;
  }
  while (
    nonWsIdx < bytes.length &&
    (bytes[nonWsIdx] === 0x20 ||
      bytes[nonWsIdx] === 0x09 ||
      bytes[nonWsIdx] === 0x0a ||
      bytes[nonWsIdx] === 0x0d)
  ) {
    nonWsIdx++;
  }
  if (nonWsIdx < bytes.length && bytes[nonWsIdx] === 0x3c) {
    return null;
  }

  if (bytes.length >= 4) {
    // PNG: 89 50 4E 47
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF: 47 49 46 38
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return 'image/gif';
    }
    // WEBP: 52 49 46 46 ... 57 45 42 50
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    // AVIF: .... 66 74 79 70 61 76 69 (66 | 73) ('ftypavif' / 'ftypavis')
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70 &&
      bytes[8] === 0x61 &&
      bytes[9] === 0x76 &&
      bytes[10] === 0x69 &&
      (bytes[11] === 0x66 || bytes[11] === 0x73)
    ) {
      return 'image/avif';
    }
    // BMP: 42 4D ('BM')
    if (bytes.length >= 14 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return 'image/bmp';
    }
    // ICO: 00 00 01 00
    if (bytes.length >= 6 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
      return 'image/x-icon';
    }
  }
  return null;
}

export async function onRequestGet(context: {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<any>) => void;
  _internalSwrRebuild?: boolean;
}) {
  const { request, env } = context;
  const skipEdgeRead = Boolean(context._internalSwrRebuild);
  const url = new URL(request.url);

  const proxyImageRaw = (url.searchParams.get('proxy_image') || '').trim();
  if (proxyImageRaw) {
    try {
      const targetUrl = new URL(proxyImageRaw);
      const targetHost = targetUrl.hostname.toLowerCase();
      if (targetUrl.protocol !== 'https:' || isUntrustedTunnelOrPrivateHost(targetUrl.toString())) {
        return new Response('Forbidden image host', { status: 403 });
      }

      let isAllowedCustomRepoHost = false;
      const isStaticAllowedHost = (h: string): boolean =>
        ALLOWED_IMAGE_PROXY_HOSTS.has(h) || isJam2026AllowedImageHost(h);

      if (!isStaticAllowedHost(targetHost) && env.DB && /^[a-z0-9.-]+$/.test(targetHost)) {
        try {
          const lowerPrefix = `https://${targetHost}/`;
          const upperPrefix = `https://${targetHost}0`;
          const customHostMatch = await env.DB.prepare(
            `SELECT id FROM packages WHERE status = 'active' AND LOWER(TRIM(repo_url)) >= ? AND LOWER(TRIM(repo_url)) < ? LIMIT 1`
          )
            .bind(lowerPrefix, upperPrefix)
            .first();
          isAllowedCustomRepoHost = Boolean(customHostMatch?.id);
        } catch {
          isAllowedCustomRepoHost = false;
        }
      }

      if (!isStaticAllowedHost(targetHost) && !isAllowedCustomRepoHost) {
        return new Response('Forbidden image host', { status: 403 });
      }

      const allowProxyRedirectHost = (nextHost: string, nextUrlStr: string): boolean => {
        if (!nextUrlStr.startsWith('https://') || isUntrustedTunnelOrPrivateHost(nextUrlStr)) {
          return false;
        }
        return isStaticAllowedHost(nextHost) || (isAllowedCustomRepoHost && nextHost === targetHost);
      };

      const proxyCacheKey = `https://cache.luantihub.internal/__proxy_git_img_v6/${encodeURIComponent(targetUrl.toString())}`;
      const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
      const proxyCacheReq = edgeCache ? new Request(proxyCacheKey, { method: 'GET' }) : null;
      if (edgeCache && proxyCacheReq) {
        try {
          const cachedImgRes = await edgeCache.match(proxyCacheReq);
          if (cachedImgRes) {
            return cachedImgRes;
          }
        } catch {
          // Non-fatal edge cache read error
        }
      }

      const candidateUrls: string[] = [];
      const pushCandidateUrl = (cand: string | undefined | null) => {
        if (cand && !candidateUrls.includes(cand)) {
          candidateUrls.push(cand);
        }
      };
      pushCandidateUrl(targetUrl.toString());

      if (targetHost === 'jam.greenxenith.com' && targetUrl.pathname === '/api/brews/image') {
        for (const shotFile of ROOT_SCREENSHOT_FILENAMES) {
          pushCandidateUrl(resolveJamBrewImageToDirectGitUrl(targetUrl.toString(), shotFile));
        }
      } else {
        const giteaRawMatch = targetUrl.pathname.match(
          /^\/([^/]+)\/([^/]+)\/raw\/(?:branch|commit|tag)\/([^/]+)\/(.+)$/i
        );
        if (giteaRawMatch) {
          const [, owner, repo, ref, filePath] = giteaRawMatch;
          const cleanRef = ref.trim();
          if (cleanRef && cleanRef.toUpperCase() !== 'HEAD') {
            pushCandidateUrl(
              `https://${targetUrl.host}/api/v1/repos/${owner}/${repo}/raw/${filePath}?ref=${encodeURIComponent(cleanRef)}`
            );
          }
          pushCandidateUrl(`https://${targetUrl.host}/api/v1/repos/${owner}/${repo}/raw/${filePath}`);
        } else {
          const giteaApiRawMatch = targetUrl.pathname.match(
            /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/raw\/(.+)$/i
          );
          if (giteaApiRawMatch) {
            const [, owner, repo, filePath] = giteaApiRawMatch;
            pushCandidateUrl(`https://${targetUrl.host}/${owner}/${repo}/raw/branch/main/${filePath}`);
            pushCandidateUrl(`https://${targetUrl.host}/${owner}/${repo}/raw/branch/master/${filePath}`);
          }
        }
      }

      const resolveSafeDirectRedirectTarget = (candUrl: string): string | null => {
        const directTarget =
          resolveJamBrewImageToDirectGitUrl(candUrl) ||
          buildMesehubForgejoApiRawUrl(candUrl) ||
          candUrl;
        try {
          const parsed = new URL(directTarget);
          const host = parsed.hostname.toLowerCase();
          if (
            parsed.protocol !== 'https:' ||
            host === 'jam.greenxenith.com' ||
            isUntrustedTunnelOrPrivateHost(directTarget) ||
            !allowProxyRedirectHost(host, directTarget) ||
            !/\.(?:png|jpe?g|webp|gif|avif|bmp|ico)$/i.test(parsed.pathname)
          ) {
            return null;
          }
          return directTarget;
        } catch {
          return null;
        }
      };

      let workerBlockedRedirectUrl: string | null = null;
      const recordWorkerBlockedCandidate = (candUrl: string) => {
        if (workerBlockedRedirectUrl) return;
        // Only record a 302 fallback when the target Git host itself blocks the Worker
        // (never from an upstream jam.greenxenith.com 502 before checking the Git host).
        try {
          if (new URL(candUrl).hostname.toLowerCase() === 'jam.greenxenith.com') {
            return;
          }
        } catch {
          return;
        }
        const safeTarget = resolveSafeDirectRedirectTarget(candUrl);
        if (safeTarget) {
          workerBlockedRedirectUrl = safeTarget;
        }
      };

      for (const candUrl of candidateUrls) {
        let upstreamRes: Response;
        try {
          upstreamRes = await fetchWithAnubisSupport(
            candUrl,
            {
              headers: {
                'Accept': 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.5',
                'User-Agent': 'LuantiHub-NotificationImageProxy/1.0 (+https://luantihub.org)'
              }
            },
            { allowHost: allowProxyRedirectHost }
          );
        } catch {
          recordWorkerBlockedCandidate(candUrl);
          continue;
        }
        const redirectBlocked = upstreamRes.headers?.get?.('X-LuantiHub-Redirect-Blocked') === '1';
        if (!upstreamRes.ok) {
          if (
            !redirectBlocked &&
            (upstreamRes.status === 401 ||
              upstreamRes.status === 403 ||
              upstreamRes.status === 429 ||
              upstreamRes.status === 500 ||
              upstreamRes.status === 502 ||
              upstreamRes.status === 503)
          ) {
            recordWorkerBlockedCandidate(candUrl);
          }
          continue;
        }
        const rawContentType = upstreamRes.headers.get('content-type') || '';
        const boundedBytes = await readResponseBytesBounded(upstreamRes, MAX_PROXY_IMAGE_BYTES);
        if (!boundedBytes) {
          continue;
        }
        const resolvedMime = detectImageMimeType(rawContentType, boundedBytes);
        if (!resolvedMime) {
          if (!redirectBlocked && rawContentType.toLowerCase().includes('text/html')) {
            const htmlPreview = new TextDecoder().decode(boundedBytes.subarray(0, 2048)).toLowerCase();
            if (
              htmlPreview.includes('anubis') ||
              htmlPreview.includes('within.website') ||
              htmlPreview.includes('proof-of-work') ||
              htmlPreview.includes('oh noes')
            ) {
              recordWorkerBlockedCandidate(candUrl);
            }
          }
          continue;
        }
        const safeBodyBuffer = boundedBytes.buffer.slice(
          boundedBytes.byteOffset,
          boundedBytes.byteOffset + boundedBytes.byteLength
        ) as ArrayBuffer;
        const okRes = new Response(safeBodyBuffer, {
          status: 200,
          headers: {
            'Content-Type': resolvedMime,
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=86400, s-maxage=604800'
          }
        });
        if (edgeCache && proxyCacheReq) {
          await edgeCache.put(proxyCacheReq, okRes.clone()).catch(() => {});
        }
        return okRes;
      }
      if (workerBlockedRedirectUrl) {
        return new Response(null, {
          status: 302,
          headers: {
            'Location': workerBlockedRedirectUrl,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=300',
            'X-Proxy-Fallback': 'worker-blocked-redirect'
          }
        });
      }
      return new Response('Upstream image not found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
          'X-Proxy-Fallback': 'non-image-upstream'
        }
      });
    } catch {
      return new Response('Invalid image URL', { status: 400 });
    }
  }

  const q = (url.searchParams.get('q') || '').trim();
  const types = url.searchParams
    .getAll('type')
    .map(t => t.trim().toLowerCase())
    .filter(t => Boolean(t) && t !== 'all');
  const author = (url.searchParams.get('author') || '').trim();
  const isBootBundle = url.searchParams.get('boot') === '1';
  const requestedNoCache = url.searchParams.get('nocache') === '1';
  let noCache = false;
  if (requestedNoCache) {
    const cookies = parseCookies(request);
    const sessionUserId = cookies['lh_session']
      ? await verifySessionToken(cookies['lh_session'], env.SESSION_SECRET)
      : null;
    const now = Date.now();
    if (sessionUserId && now - lastCatalogNoCacheAt > 60_000) {
      noCache = true;
      lastCatalogNoCacheAt = now;
    }
  }
  const requestedFmt = (url.searchParams.get('fmt') || '').trim().toLowerCase();
  const isWebClientQuery = url.searchParams.get('client') === 'web';
  const {
    protocolVersion: sanitizedProto,
    engineVersion: sanitizedEngine,
    versionQuery: clientVersionQuery
  } = sanitizeLuantiEngineQueryParams(url.searchParams);

  const sortedUniqueTypes = Array.from(new Set(types)).sort();
  const isAllStandardTypes =
    sortedUniqueTypes.length === 0 ||
    (sortedUniqueTypes.includes('mod') && sortedUniqueTypes.includes('game') && sortedUniqueTypes.includes('txp'));

  const bootEdgeCacheKey = `https://cache.luantihub.internal${BOOT_CATALOG_EDGE_CACHE_KEY}`;
  const rawHideAndFlags = [
    ...url.searchParams.getAll('hide'),
    ...url.searchParams.getAll('flag')
  ]
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const normalizedHideFlags = new Set<string>();
  for (const f of rawHideAndFlags) {
    if (f === 'nonfree') continue;
    if (f === 'desktop_default') {
      normalizedHideFlags.add('deprecated');
    } else if (f === 'android_default') {
      normalizedHideFlags.add('deprecated');
      normalizedHideFlags.add('*');
    } else {
      normalizedHideFlags.add(f);
    }
  }
  const normalizedHideSig = Array.from(normalizedHideFlags).sort().join(',');
  const tagFilterSig = url.searchParams.getAll('tag').map(s => s.trim().toLowerCase()).filter(Boolean).sort().join(',');
  const gameFilterSig = (url.searchParams.get('game') || '').trim().toLowerCase();
  const sortFilterSig = (url.searchParams.get('sort') || '').trim().toLowerCase();
  const orderFilterSig = (url.searchParams.get('order') || '').trim().toLowerCase();
  const limitFilterSig = (url.searchParams.get('limit') || '').trim();
  const licenseFilterSig = (url.searchParams.get('license') || '').trim().toLowerCase();
  const hasCustomUpstreamFilters = Boolean(
    tagFilterSig ||
    gameFilterSig ||
    sortFilterSig ||
    orderFilterSig ||
    limitFilterSig ||
    licenseFilterSig ||
    (isWebClientQuery && clientVersionQuery)
  );
  const upstreamParams = new URLSearchParams(url.searchParams);
  upstreamParams.delete('boot');
  upstreamParams.delete('nocache');
  if (!hasCustomUpstreamFilters) {
    // Keep engine-agnostic base cache keys clean by stripping per-client version params before upstream fetch;
    // finalizeInGameClientCatalogPayload overlays `/api/updates/?${clientVersionQuery}` per requesting engine version.
    upstreamParams.delete('protocol_version');
    upstreamParams.delete('engine_version');
  }
  // Always request `fmt=vcs` from upstream ContentDB so fetchUpstreamJsonCached receives a JSON array
  upstreamParams.set('fmt', 'vcs');
  const upstreamQuery = upstreamParams.toString();
  // Reuse the canonical `/packages/?fmt=vcs` upstream cache when fetching the full catalog across all types
  const upstreamPath = (!q && !author && isAllStandardTypes && !hasCustomUpstreamFilters)
    ? '/packages/?fmt=vcs'
    : `/packages/${upstreamQuery ? `?${upstreamQuery}` : ''}`;

  const effectiveEngineSig = hasCustomUpstreamFilters ? sanitizedEngine.toLowerCase() : '';
  const effectiveProtoSig = hasCustomUpstreamFilters ? sanitizedProto : '';
  const effectiveTypesSig = isAllStandardTypes ? 'all' : sortedUniqueTypes.join(',');
  const extraFilterSig = [
    normalizedHideSig,
    tagFilterSig,
    gameFilterSig,
    effectiveEngineSig,
    sortFilterSig,
    orderFilterSig,
    limitFilterSig,
    licenseFilterSig
  ].some(Boolean)
    ? `&h=${normalizedHideSig}&tg=${tagFilterSig}&gm=${gameFilterSig}&ev=${effectiveEngineSig}&s=${sortFilterSig}&o=${orderFilterSig}&lm=${limitFilterSig}&lc=${licenseFilterSig}`
    : '';
  const needsClientVersionOverlay = !isBootBundle && !isWebClientQuery && Boolean(clientVersionQuery);
  const fetchClientVersionUpdates = (): Promise<Record<string, number> | null> =>
    needsClientVersionOverlay
      ? fetchUpstreamJsonCached<Record<string, number>>(`/updates/?${clientVersionQuery}`, 300).catch(() => null)
      : Promise.resolve(null);
  const normalizedCatalogKey = `q=${q.toLowerCase()}&a=${author.toLowerCase()}&t=${effectiveTypesSig}&p=${effectiveProtoSig}&fmt=${requestedFmt}&cw=${isWebClientQuery ? '1' : '0'}${extraFilterSig}`;
  const catalogEdgeCacheKey = isBootBundle
    ? (!q && types.length === 0 && !author ? bootEdgeCacheKey : null)
    : `https://cache.luantihub.internal${IN_GAME_CATALOG_CACHE_PREFIX}${encodeURIComponent(normalizedCatalogKey)}`;
  const finalizedInGameCacheKey =
    !isBootBundle && !isWebClientQuery && catalogEdgeCacheKey
      ? `${catalogEdgeCacheKey}__fin=${encodeURIComponent(clientVersionQuery || 'default')}`
      : null;
  let cachedInGameEpoch: number | null = null;
  const persistFinalizedInGamePayload = async (
    payload: any,
    cacheTag: string,
    ttlSec = 300
  ): Promise<void> => {
    if (noCache || !finalizedInGameCacheKey) return;
    const writeWork = (async () => {
      let activeEpoch =
        cachedInGameEpoch ||
        (await readEdgeCacheJson<number>(IN_GAME_CATALOG_EPOCH_KEY).catch(() => null));
      if (!activeEpoch) {
        activeEpoch = Date.now();
        await writeEdgeCacheJson(IN_GAME_CATALOG_EPOCH_KEY, activeEpoch, 86400).catch(() => {});
      }
      cachedInGameEpoch = activeEpoch;
      await writeEdgeCacheJson(
        finalizedInGameCacheKey,
        { __ep: activeEpoch, cacheTag, payload },
        ttlSec
      ).catch(() => {});
    })();
    if (typeof context.waitUntil === 'function') {
      context.waitUntil(writeWork.catch(() => {}));
    } else {
      await writeWork;
    }
  };

  const lowerQ = q.toLowerCase();
  const lowerAuthor = author.toLowerCase();
  const requestedTagFilters = url.searchParams
    .getAll('tag')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  const buildInGameClientBaseCatalog = (
    packagesList: any[]
  ): { isFullWebArray: boolean; items: any[] } => {
    const filtered = (Array.isArray(packagesList) ? packagesList : []).filter((pkg: any) => {
      if (!pkg || !pkg.author || !pkg.name) return false;
      const pkgType = pkg.type === 'modpack' ? 'mod' : (pkg.type || 'mod');
      if (sortedUniqueTypes.length > 0 && !isAllStandardTypes && !sortedUniqueTypes.includes(pkgType)) {
        return false;
      }
      if (requestedTagFilters.length > 0) {
        const pkgTagsLower = new Set<string>([
          ...parseJsonArray(pkg.tags).map((t: string) => String(t).toLowerCase()),
          ...parseBadgeTagsArray(pkg.badge_tags).map((t: string) => String(t).toLowerCase())
        ]);
        if (!requestedTagFilters.every(reqTag => pkgTagsLower.has(reqTag))) {
          return false;
        }
      }
      if (lowerAuthor) {
        const pkgAuthorLower = String(pkg.author || '').toLowerCase();
        const aliasAuthorMatch = Array.isArray(pkg.aliases)
          ? pkg.aliases.some((al: string) => String(al || '').toLowerCase().startsWith(`${lowerAuthor}/`))
          : false;
        if (pkgAuthorLower !== lowerAuthor && !aliasAuthorMatch) {
          return false;
        }
      }
      if (lowerQ) {
        const haystack = [
          pkg.name,
          pkg.title,
          pkg.short_desc,
          pkg.short_description,
          pkg.author
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(lowerQ)) {
          return false;
        }
      }
      if (normalizedHideFlags.size > 0) {
        if (normalizedHideFlags.has('deprecated') && isPackageDeprecated(pkg)) {
          return false;
        }
        if (normalizedHideFlags.has('wip') && String(pkg.dev_state || '').trim().toUpperCase() === 'WIP') {
          return false;
        }
        const warnings = parseJsonArray(pkg.content_warnings);
        if (warnings.length > 0) {
          if (normalizedHideFlags.has('*')) return false;
          if (warnings.some((w: string) => normalizedHideFlags.has(String(w || '').trim().toLowerCase()))) {
            return false;
          }
        }
      }
      return true;
    });

    if (isWebClientQuery && requestedFmt !== 'keys') {
      return { isFullWebArray: true, items: filtered };
    }

    const baseSlimItems = filtered.map((pkg: any) => {
      let resolvedClientThumb: string | null = null;
      for (const cand of [pkg.thumbnail, pkg.thumbnail_url, pkg.banner, pkg.banner_url]) {
        const clientUrl =
          toLegacyLuantiClientThumbnailUrl(cand) || resolveJam2026ClientScreenshotUrl(cand);
        if (clientUrl) {
          resolvedClientThumb = clientUrl;
          break;
        }
      }
      const relNum = Number(pkg.release) || 1;
      const isOfficialCatalogItem = Array.isArray(pkg.sources)
        ? pkg.sources.includes('official')
        : (pkg.source === 'official' ||
            pkg.provider === 'contentdb' ||
            Number(pkg.contentdb_downloads || 0) > 0);
      const item: Record<string, any> = {
        author: pkg.author,
        name: pkg.name,
        title: pkg.title || pkg.name,
        type: pkg.type === 'modpack' ? 'mod' : (pkg.type || 'mod'),
        short_description: pkg.short_desc || pkg.short_description || '',
        release: relNum,
        thumbnail: resolvedClientThumb
      };
      if (pkg.aliases) item['aliases'] = pkg.aliases;
      if (pkg.featured) item['featured'] = true;
      if (isOfficialCatalogItem && relNum > 0 && relNum < 1_000_000_000) {
        item['_cdb'] = 1;
      }
      return item;
    });

    return { isFullWebArray: false, items: baseSlimItems };
  };

  const finalizeInGameClientCatalogPayload = (
    baseSlimItems: any[],
    versionedUpdatesMap: Record<string, number> | null,
    fmt: string
  ): any => {
    const lowerUpdates = new Map<string, number>();
    if (versionedUpdatesMap && typeof versionedUpdatesMap === 'object') {
      for (const [k, v] of Object.entries(versionedUpdatesMap)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          lowerUpdates.set(k.toLowerCase(), Math.floor(v));
        }
      }
    }

    const slimList: any[] = [];
    for (const rawItem of baseSlimItems) {
      if (!rawItem) continue;
      const isCdbOfficial = rawItem._cdb === 1;
      let resolvedRelease = Number(rawItem.release) || 1;
      if (lowerUpdates.size > 0) {
        const primaryKey = `${rawItem.author}/${rawItem.name}`.toLowerCase();
        let compatRel = lowerUpdates.get(primaryKey);
        if (!compatRel && rawItem.aliases) {
          const aliasList = Array.isArray(rawItem.aliases)
            ? rawItem.aliases
            : (typeof rawItem.aliases === 'string' && rawItem.aliases.trim()
                ? parseJsonArray(rawItem.aliases)
                : []);
          for (const al of aliasList) {
            const hit = lowerUpdates.get(String(al || '').toLowerCase());
            if (hit) {
              compatRel = hit;
              break;
            }
          }
        }
        if (isCdbOfficial) {
          if (!compatRel || compatRel <= 0) {
            continue;
          }
          resolvedRelease = compatRel;
        } else if (compatRel && compatRel > 0) {
          resolvedRelease = compatRel;
        }
      }
      const { _cdb, ...cleanItem } = rawItem;
      cleanItem.release = resolvedRelease;
      slimList.push(cleanItem);
    }

    if (fmt === 'keys') {
      const keys = [
        'author',
        'name',
        'title',
        'type',
        'short_description',
        'release',
        'thumbnail',
        'featured',
        'aliases'
      ];
      const rows = slimList.map((it: any) => {
        const parsedAliases = Array.isArray(it.aliases)
          ? it.aliases
          : (typeof it.aliases === 'string' && it.aliases.trim() ? parseJsonArray(it.aliases) : []);
        return [
          it.author,
          it.name,
          it.title,
          it.type,
          it.short_description,
          it.release,
          it.thumbnail,
          Boolean(it.featured),
          parsedAliases.length > 0 ? parsedAliases : null
        ];
      });
      return {
        keys,
        pkgs: rows
      };
    }

    return slimList;
  };

  const enrichRecentReviewsWithCatalog = (reviews: any[], catalogPackages: any[]): any[] => {
    if (!Array.isArray(reviews) || reviews.length === 0) return [];
    const pkgByLowerId = new Map<string, any>();
    if (Array.isArray(catalogPackages)) {
      for (const pkg of catalogPackages) {
        if (!pkg) continue;
        if (pkg.id) pkgByLowerId.set(String(pkg.id).toLowerCase(), pkg);
        if (pkg.author && pkg.name) {
          pkgByLowerId.set(`${pkg.author}/${pkg.name}`.toLowerCase(), pkg);
        }
      }
    }
    return reviews.map((r: any) => {
      const rawPkgId =
        r?.package_id ||
        r?.packageId ||
        (r?.package?.author && r?.package?.name ? `${r.package.author}/${r.package.name}` : '');
      const matched = rawPkgId ? pkgByLowerId.get(String(rawPkgId).toLowerCase()) : undefined;
      return {
        ...r,
        package_id: matched?.id || rawPkgId || r?.package_id,
        package_title: r?.package_title || matched?.title || rawPkgId,
        package_type: r?.package_type || matched?.type || 'mod',
        package_thumbnail: r?.package_thumbnail || matched?.thumbnail || undefined
      };
    });
  };

  const fetchMergedRecentReviews = async (db: any, useCache = true): Promise<any[]> => {
    if (useCache) {
      const cached = await readEdgeCacheJson<any[]>('/__recent_reviews_v1');
      if (Array.isArray(cached)) {
        return cached;
      }
    }

    const d1ReviewsPromise = (async () => {
      if (!db) return [];
      if (useCache) {
        const cachedD1 = await readEdgeCacheJson<any[]>('/__d1_recent_reviews_v1');
        if (Array.isArray(cachedD1)) {
          return cachedD1;
        }
      }
      try {
        const res = await db
          .prepare(`
            SELECT
              r.id,
              r.package_id,
              r.rating,
              r.title,
              r.comment,
              r.created_at,
              u.username AS reviewer_username,
              u.display_name AS reviewer_display_name,
              p.title AS package_title,
              p.type AS package_type,
              p.thumbnail_url AS package_thumbnail
            FROM reviews r
            LEFT JOIN users u ON r.user_id = u.id
            LEFT JOIN packages p ON LOWER(p.id) = LOWER(r.package_id)
            WHERE COALESCE(p.status, 'active') = 'active'
              AND r.created_at >= datetime('now', '-2 days')
            ORDER BY r.created_at DESC
            LIMIT 10
          `)
          .all();
        const rows = (res?.results || []).map((row: any) => {
          const rawId = String(row?.id || '');
          return {
            ...row,
            id: rawId.startsWith('lh_') || rawId.startsWith('cdb_') ? rawId : `lh_${rawId}`,
            created_at: normalizeUtcIsoTimestamp(row?.created_at),
            source: 'luantihub'
          };
        });
        if (useCache) {
          // Cache D1 recent reviews for 6 hours (evicted immediately on review POST/DELETE in reviews.ts)
          await writeEdgeCacheJson('/__d1_recent_reviews_v1', rows, 21600);
        }
        return rows;
      } catch {
        return [];
      }
    })();

    const cdbReviewsPromise = fetchRecentContentDbReviewsCached(900).catch(() => []);

    const [d1Rows, cdbRows] = await Promise.all([d1ReviewsPromise, cdbReviewsPromise]);
    const combinedById = new Map<string, any>();
    for (const item of [...d1Rows, ...cdbRows]) {
      if (!item?.id) continue;
      const key = String(item.id);
      if (!combinedById.has(key)) {
        combinedById.set(key, item);
      }
    }

    const mergedReviews = Array.from(combinedById.values())
      .sort((a, b) => {
        const ta = Date.parse(normalizeUtcIsoTimestamp(a?.created_at)) || 0;
        const tb = Date.parse(normalizeUtcIsoTimestamp(b?.created_at)) || 0;
        return tb - ta;
      })
      .slice(0, 15);

    if (useCache) {
      await writeEdgeCacheJson('/__recent_reviews_v1', mergedReviews, 900);
    }
    return mergedReviews;
  };

  const applyApprovalTrackingAndBuildRecentlyAdded = async (
    recentUpstreamMerged: any[],
    catalogPackages: any[],
    recentUpstreamRankById: Map<string, number>,
    useCache = true
  ): Promise<any[]> => {
    const approvedSeenKey = 'https://cache.luantihub.internal/__cdb_approved_seen_v1';
    const prevApprovedSeen = useCache
      ? await readEdgeCacheJson<{ seededAt: number; seen: Record<string, number> }>(approvedSeenKey).catch(() => null)
      : null;
    const nowApprovalMs = Date.now();
    const hasExistingSeed = Boolean(
      prevApprovedSeen &&
        prevApprovedSeen.seededAt > 0 &&
        prevApprovedSeen.seen &&
        typeof prevApprovedSeen.seen === 'object' &&
        Object.keys(prevApprovedSeen.seen).length > 0
    );
    const nextSeenMap: Record<string, number> = hasExistingSeed ? { ...prevApprovedSeen!.seen } : {};
    let seenMapChanged = !hasExistingSeed;

    for (let i = 0; i < recentUpstreamMerged.length; i++) {
      const pkg = recentUpstreamMerged[i];
      const lowerKey = String(pkg?.id || '').toLowerCase();
      if (!lowerKey) continue;
      const parsedCreatedMs = pkg.created_at ? Date.parse(String(pkg.created_at)) : NaN;
      const validCreatedMs = Number.isFinite(parsedCreatedMs) && parsedCreatedMs > 0 ? parsedCreatedMs : 0;
      if (hasExistingSeed) {
        if (nextSeenMap[lowerKey] === undefined) {
          if (i < 12) {
            const discoveredMs = nowApprovalMs - i * 1000;
            nextSeenMap[lowerKey] = Math.max(validCreatedMs, discoveredMs);
          } else {
            nextSeenMap[lowerKey] = validCreatedMs || (nowApprovalMs - (24 + i) * 3600 * 1000);
          }
          seenMapChanged = true;
        }
        const seenMs = nextSeenMap[lowerKey];
        if (Number.isFinite(seenMs) && seenMs > 0) {
          const effectiveMs = Math.max(validCreatedMs, seenMs);
          const effectiveIso = new Date(effectiveMs).toISOString();
          pkg.approved_at = effectiveIso;
          pkg.created_at = effectiveIso;
        }
      } else if (validCreatedMs > 0) {
        nextSeenMap[lowerKey] = validCreatedMs;
      }
    }

    let maxRecentCdbMs = 0;
    const suffixMaxMs = new Array<number>(recentUpstreamMerged.length).fill(0);
    for (let i = recentUpstreamMerged.length - 1; i >= 0; i--) {
      const pkg = recentUpstreamMerged[i];
      const parsedMs = pkg.created_at ? Date.parse(String(pkg.created_at)) : NaN;
      const validMs = Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : 0;
      if (validMs > maxRecentCdbMs) {
        maxRecentCdbMs = validMs;
      }
      const nextSuffixMax = i + 1 < recentUpstreamMerged.length ? suffixMaxMs[i + 1] : 0;
      suffixMaxMs[i] = Math.max(validMs, nextSuffixMax);
    }
    const syntheticFloorCapMs = Date.now() - 24 * 60 * 60 * 1000;
    let anchorMs = (maxRecentCdbMs > 0 ? maxRecentCdbMs : syntheticFloorCapMs) + 60_000;
    for (let i = 0; i < recentUpstreamMerged.length; i++) {
      const pkg = recentUpstreamMerged[i];
      const parsedMs = pkg.created_at ? Date.parse(String(pkg.created_at)) : NaN;
      const floorMs = suffixMaxMs[i];
      if (Number.isFinite(parsedMs) && parsedMs > 0 && parsedMs >= floorMs) {
        if (parsedMs < anchorMs) {
          anchorMs = parsedMs;
        } else {
          anchorMs -= 1_000;
          pkg.created_at = new Date(anchorMs).toISOString();
        }
      } else if (floorMs > 0) {
        const candidateMs = Math.min(
          anchorMs - 1_000,
          floorMs + (recentUpstreamMerged.length - i) * 1_000
        );
        anchorMs = Math.max(floorMs, candidateMs);
        pkg.created_at = new Date(anchorMs).toISOString();
      } else {
        anchorMs = Math.min(anchorMs, syntheticFloorCapMs) - 60_000;
        pkg.created_at = new Date(anchorMs).toISOString();
      }
      const lowerKey = String(pkg?.id || '').toLowerCase();
      if (!hasExistingSeed && lowerKey && !nextSeenMap[lowerKey]) {
        const resolvedMs = pkg.created_at ? Date.parse(String(pkg.created_at)) : 0;
        if (Number.isFinite(resolvedMs) && resolvedMs > 0) {
          nextSeenMap[lowerKey] = resolvedMs;
        }
      }
    }

    if (useCache && seenMapChanged && Object.keys(nextSeenMap).length > 0) {
      const trimmedSeen = Object.fromEntries(
        Object.entries(nextSeenMap)
          .sort((a, b) => (b[1] || 0) - (a[1] || 0))
          .slice(0, 200)
      );
      await writeEdgeCacheJson(
        approvedSeenKey,
        { seededAt: prevApprovedSeen?.seededAt || nowApprovalMs, seen: trimmedSeen },
        86400 * 30
      ).catch(() => {});
    }

    const recentlyAddedById = new Map<string, any>();
    for (const pkg of recentUpstreamMerged) {
      if (pkg?.id && !isPackageDeprecated(pkg)) {
        recentlyAddedById.set(String(pkg.id).toLowerCase(), pkg);
      }
    }
    for (const pkg of catalogPackages) {
      const isPureGit = pkg?.source === 'git' && !pkg?.sources?.includes('official');
      if (pkg?.id && isPureGit && pkg.created_at && !isPackageDeprecated(pkg)) {
        recentlyAddedById.set(String(pkg.id).toLowerCase(), pkg);
      }
    }
    return Array.from(recentlyAddedById.values())
      .sort((a, b) => {
        const ta = a.created_at ? Date.parse(String(a.created_at)) : 0;
        const tb = b.created_at ? Date.parse(String(b.created_at)) : 0;
        if (tb !== ta) return tb - ta;
        const rankA = recentUpstreamRankById.get(String(a.id || '').toLowerCase()) ?? 999;
        const rankB = recentUpstreamRankById.get(String(b.id || '').toLowerCase()) ?? 999;
        return rankA - rankB;
      })
      .slice(0, 24);
  };

  const overlayRecentlyAddedOnPackages = (basePackages: any[], recentlyAdded: any[]): any[] => {
    if (!Array.isArray(recentlyAdded) || recentlyAdded.length === 0) return basePackages;
    const recentByLowerId = new Map<string, any>();
    for (const item of recentlyAdded) {
      if (item?.id) {
        recentByLowerId.set(String(item.id).toLowerCase(), item);
      }
    }
    const seenInBase = new Set<string>();
    const updatedBase = (Array.isArray(basePackages) ? basePackages : []).map((pkg: any) => {
      const lowerId = String(pkg?.id || '').toLowerCase();
      if (!lowerId) return pkg;
      seenInBase.add(lowerId);
      const recentMatch = recentByLowerId.get(lowerId);
      if (!recentMatch) return pkg;
      const baseMs = pkg.created_at ? Date.parse(String(pkg.created_at)) : 0;
      const recentMs = recentMatch.created_at ? Date.parse(String(recentMatch.created_at)) : 0;
      const newerCreatedAt =
        Number.isFinite(recentMs) && recentMs > (Number.isFinite(baseMs) ? baseMs : 0)
          ? recentMatch.created_at
          : pkg.created_at || recentMatch.created_at;
      const mergedOverlayTags = Array.from(
        new Set([...(Array.isArray(pkg.tags) ? pkg.tags : []), ...(Array.isArray(recentMatch.tags) ? recentMatch.tags : [])])
      ).filter(Boolean);
      const mergedOverlayBadgeTags = parseBadgeTagsArray([
        ...(Array.isArray(pkg.badge_tags) ? pkg.badge_tags : []),
        ...(Array.isArray(recentMatch.badge_tags) ? recentMatch.badge_tags : [])
      ]);
      const mergedOverlaySources = Array.from(
        new Set([
          ...(Array.isArray(pkg.sources) && pkg.sources.length > 0 ? pkg.sources : [pkg.source || 'official']),
          ...(Array.isArray(recentMatch.sources) ? recentMatch.sources : [])
        ])
      );
      return {
        ...pkg,
        ...(newerCreatedAt ? { created_at: newerCreatedAt } : {}),
        ...(recentMatch.approved_at ? { approved_at: recentMatch.approved_at } : {}),
        ...(recentMatch.license && !pkg.license ? { license: recentMatch.license } : {}),
        ...(recentMatch.media_license && !pkg.media_license ? { media_license: recentMatch.media_license } : {}),
        ...(recentMatch.repo_url && !pkg.repo_url ? { repo_url: recentMatch.repo_url } : {}),
        ...(mergedOverlayTags.length > 0 ? { tags: mergedOverlayTags } : {}),
        ...(mergedOverlayBadgeTags.length > 0 ? { badge_tags: mergedOverlayBadgeTags } : {}),
        ...(mergedOverlaySources.length > 0 ? { sources: mergedOverlaySources } : {}),
        ...(recentMatch.banner && (!pkg.banner || pkg.banner === 'logo.svg') ? { banner: recentMatch.banner } : {}),
        ...(recentMatch.thumbnail && (!pkg.thumbnail || pkg.thumbnail === 'logo.svg')
          ? { thumbnail: recentMatch.thumbnail }
          : {}),
        ...(Array.isArray(recentMatch.screenshots) &&
        recentMatch.screenshots.length > 0 &&
        (!Array.isArray(pkg.screenshots) || pkg.screenshots.length === 0)
          ? { screenshots: recentMatch.screenshots }
          : {})
      };
    });
    const missingNewPackages: any[] = [];
    for (const [lowerId, item] of recentByLowerId.entries()) {
      if (!seenInBase.has(lowerId)) {
        missingNewPackages.push(item);
      }
    }
    const deduplicateSameRepoCatalogTwins = (list: any[]): any[] => {
      if (!Array.isArray(list) || list.length < 2) return list;
      const officialIdxByRepo = new Map<string, number>();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const isOff = p?.source === 'official' || (Array.isArray(p?.sources) && p.sources.includes('official'));
        if (!isOff) continue;
        const rk = normalizeRepoKey(p?.repo_url || p?.repo);
        if (rk && !officialIdxByRepo.has(rk)) {
          officialIdxByRepo.set(rk, i);
        }
      }
      if (officialIdxByRepo.size === 0) return list;
      let cloned: any[] | null = null;
      const dropIndices = new Set<number>();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const isPureGit =
          p?.source === 'git' && (!Array.isArray(p?.sources) || !p.sources.includes('official'));
        if (!isPureGit) continue;
        const rk = normalizeRepoKey(p?.repo_url || p?.repo);
        if (!rk) continue;
        const offIdx = officialIdxByRepo.get(rk);
        if (offIdx === undefined || offIdx === i) continue;
        if (!cloned) cloned = [...list];
        const offPkg = cloned[offIdx];
        const mergedTags = Array.from(
          new Set([...(Array.isArray(offPkg.tags) ? offPkg.tags : []), ...(Array.isArray(p.tags) ? p.tags : [])])
        ).filter(Boolean);
        const mergedBadges = parseBadgeTagsArray([
          ...(Array.isArray(offPkg.badge_tags) ? offPkg.badge_tags : []),
          ...(Array.isArray(p.badge_tags) ? p.badge_tags : [])
        ]);
        const mergedSources = Array.from(
          new Set([...(Array.isArray(offPkg.sources) ? offPkg.sources : ['official']), 'git'])
        );
        const mergedLhDl = Math.max(Number(offPkg.luantihub_downloads || 0), Number(p.luantihub_downloads || 0));
        const mergedCdbDl = Number(offPkg.contentdb_downloads ?? offPkg.downloads ?? 0);
        cloned[offIdx] = {
          ...offPkg,
          tags: mergedTags,
          ...(mergedBadges.length > 0 ? { badge_tags: mergedBadges } : {}),
          sources: mergedSources,
          luantihub_downloads: mergedLhDl,
          downloads: Math.max(Number(offPkg.downloads || 0), mergedCdbDl + mergedLhDl)
        };
        dropIndices.add(i);
      }
      if (!cloned || dropIndices.size === 0) return list;
      return cloned.filter((_, idx) => !dropIndices.has(idx));
    };

    return deduplicateSameRepoCatalogTwins(
      missingNewPackages.length > 0 ? [...missingNewPackages, ...updatedBase] : updatedBase
    );
  };

  const fetchLiveRecentlyAddedOverlay = async (
    basePackages: any[],
    useCache = true
  ): Promise<any[] | null> => {
    if (useCache) {
      const cachedRecent = await readEdgeCacheJson<any[]>('/__api_boot_recently_added_v2');
      if (Array.isArray(cachedRecent) && cachedRecent.length > 0) {
        return cachedRecent;
      }
    }

    const recentUpstreamList = await fetchUpstreamJsonCached<any[]>(
      '/packages/?sort=approved_at&order=desc&limit=24&fmt=vcs',
      300
    )
      .then(list => (Array.isArray(list) ? list : []))
      .catch(() => []);
    if (!Array.isArray(recentUpstreamList) || recentUpstreamList.length === 0 || recentUpstreamList.length > 100) {
      return null;
    }

    const byLowerId = new Map<string, any>();
    for (const pkg of Array.isArray(basePackages) ? basePackages : []) {
      if (pkg?.id) {
        byLowerId.set(String(pkg.id).toLowerCase(), pkg);
      }
    }

    const rankById = new Map<string, number>();
    const recentItems: any[] = [];
    for (const [idx, raw] of recentUpstreamList.slice(0, 24).entries()) {
      if (!raw?.author || !raw?.name) continue;
      const id = `${raw.author}/${raw.name}`;
      const lowerKey = id.toLowerCase();
      rankById.set(lowerKey, idx);
      const existing = byLowerId.get(lowerKey);
      if (existing) {
        if (!isPackageDeprecated(existing)) {
          recentItems.push({ ...existing });
        }
      } else {
        const sanitizedThumb = upgradeContentDbThumbnailUrl(raw.thumbnail || raw.thumbnail_url);
        const resolvedBanner =
          selectSharpPackageBanner(undefined, raw.screenshots, raw.banner, raw.banner_url, sanitizedThumb) ||
          sanitizedThumb;
        const fallbackPkg = {
          ...raw,
          id,
          short_desc: raw.short_desc || raw.short_description || '',
          ...(sanitizedThumb ? { thumbnail: sanitizedThumb } : {}),
          ...(resolvedBanner ? { banner: resolvedBanner } : {}),
          score: 0,
          contentdb_score: Number(raw.contentdb_score ?? raw.score ?? 0),
          contentdb_downloads: Number(raw.downloads || 0),
          luantihub_downloads: 0,
          downloads: Number(raw.downloads || 0),
          min_minetest_version: raw.min_minetest_version || '5.0.0',
          provider: 'contentdb',
          source: 'official',
          sources: ['official']
        };
        if (!isPackageDeprecated(fallbackPkg)) {
          recentItems.push(fallbackPkg);
        }
      }
    }

    const toHydrate = recentItems
      .slice(0, 12)
      .filter(
        it =>
          !it.created_at ||
          !it.license ||
          !it.repo_url ||
          !it.banner ||
          isContentDbThumbnailUrl(it.banner)
      );
    if (toHydrate.length > 0) {
      let recentJamScanBudget = 4;
      const recentPromoTagPairs: Array<{ tag: string; pkgId: string }> = [];
      await Promise.all(
        toHydrate.map(async pkg => {
          const detail = await fetchUpstreamJsonCached<any>(
            `/packages/${encodeURIComponent(pkg.author)}/${encodeURIComponent(pkg.name)}/`,
            3600
          ).catch(() => null);
          if (!detail) return;
          if (detail.license || detail.media_license) {
            pkg.license = detail.license || detail.media_license || pkg.license || '';
            pkg.media_license = detail.media_license || detail.license || pkg.media_license || '';
          }
          const detailRepo = detail.repo || detail.repo_url || '';
          if (detailRepo && !pkg.repo_url) {
            pkg.repo_url = detailRepo;
          }
          const rawDetailTags = Array.isArray(detail.tags)
            ? detail.tags
                .map((t: any) => (typeof t === 'string' ? t : t?.name || t?.title || ''))
                .filter(Boolean)
            : [];
          if (rawDetailTags.length > 0) {
            pkg.tags = Array.from(new Set([...(Array.isArray(pkg.tags) ? pkg.tags : []), ...rawDetailTags])).filter(
              Boolean
            );
          }
          if (detail.created_at || detail.approved_at) {
            const normExisting = pkg.created_at ? normalizeUtcIsoTimestamp(pkg.created_at) : '';
            const normCreated = detail.created_at ? normalizeUtcIsoTimestamp(detail.created_at) : '';
            const normApproved = detail.approved_at ? normalizeUtcIsoTimestamp(detail.approved_at) : '';
            const candidates = [normApproved, normCreated, normExisting]
              .filter(Boolean)
              .map(iso => ({ iso, ms: Date.parse(iso) }))
              .filter(c => Number.isFinite(c.ms) && c.ms > 0);
            if (candidates.length > 0) {
              candidates.sort((a, b) => b.ms - a.ms);
              pkg.created_at = candidates[0].iso;
            }
          }
          const detailThumb = upgradeContentDbThumbnailUrl(detail.thumbnail);
          if (detailThumb && (!pkg.thumbnail || pkg.thumbnail === 'logo.svg')) {
            pkg.thumbnail = detailThumb;
          }
          const detailShots = parseJsonArray(detail.screenshots)
            .map((s: any) => sanitizePackageImageUrl(typeof s === 'string' ? s : s?.url))
            .filter((u): u is string => Boolean(u));
          if (detailShots.length > 0) {
            pkg.screenshots = detailShots;
            pkg.banner =
              selectSharpPackageBanner(undefined, detailShots, pkg.banner, pkg.thumbnail) || pkg.banner;
          }
          if (typeof detail.downloads === 'number' && detail.downloads > (pkg.contentdb_downloads || 0)) {
            pkg.contentdb_downloads = detail.downloads;
            pkg.downloads = detail.downloads + Number(pkg.luantihub_downloads || 0);
          }
          const hasJamTagAlready = Array.isArray(pkg.tags) && pkg.tags.some((t: string) => String(t).toLowerCase() === 'jam_game_2026');
          if (
            String(pkg.type || '').toLowerCase() === 'game' &&
            pkg.repo_url &&
            !hasJamTagAlready &&
            recentJamScanBudget > 0
          ) {
            recentJamScanBudget--;
            const gitScan = await scanGitRepoMetadataCached(
              pkg.author,
              pkg.name,
              'game',
              pkg.repo_url,
              21600
            ).catch(() => null);
            if (gitScan?.jam2026Tags && gitScan.jam2026Tags.length > 0) {
              pkg.tags = Array.from(
                new Set([...(Array.isArray(pkg.tags) ? pkg.tags : []), ...gitScan.jam2026Tags])
              ).filter(Boolean);
              pkg.badge_tags = parseBadgeTagsArray([...(Array.isArray(pkg.badge_tags) ? pkg.badge_tags : []), 'jam_game_2026']);
              const canonicalId = pkg.id || `${pkg.author}/${pkg.name}`;
              for (const jt of gitScan.jam2026Tags) {
                recentPromoTagPairs.push({ tag: jt, pkgId: canonicalId });
              }
            }
          }
        })
      );
      if (env.DB && recentPromoTagPairs.length > 0) {
        try {
          const stmts = recentPromoTagPairs.map(pair =>
            env.DB.prepare(`
              INSERT INTO promo_tag_packages (tag_name, package_id, updated_at)
              VALUES (?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(tag_name, package_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
            `).bind(pair.tag, pair.pkgId)
          );
          if (typeof env.DB.batch === 'function') {
            await env.DB.batch(stmts).catch(() => {});
          } else {
            for (const s of stmts) {
              await s.run().catch(() => {});
            }
          }
        } catch {
          // Non-fatal
        }
      }
    }

    const builtRecentlyAdded = await applyApprovalTrackingAndBuildRecentlyAdded(
      recentItems,
      basePackages,
      rankById,
      useCache
    );
    if (useCache && builtRecentlyAdded.length > 0) {
      await writeEdgeCacheJson('/__api_boot_recently_added_v2', builtRecentlyAdded, 300).catch(() => {});
    }
    return builtRecentlyAdded;
  };

  if (catalogEdgeCacheKey && !noCache && !skipEdgeRead) {
    if (finalizedInGameCacheKey) {
      const [epVal, cachedFinal] = await Promise.all([
        readEdgeCacheJson<number>(IN_GAME_CATALOG_EPOCH_KEY).catch(() => null),
        readEdgeCacheJson<{ __ep: number; cacheTag: string; payload: any }>(finalizedInGameCacheKey).catch(() => null)
      ]);
      if (typeof epVal === 'number' && epVal > 0) {
        cachedInGameEpoch = epVal;
      }
      if (
        cachedInGameEpoch &&
        cachedFinal &&
        cachedFinal.__ep === cachedInGameEpoch &&
        cachedFinal.payload !== undefined
      ) {
        return new Response(JSON.stringify(cachedFinal.payload), {
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
            'X-LuantiHub-Cache': cachedFinal.cacheTag || 'HIT-EDGE'
          }
        });
      }
    }

    // Share the already-warmed Web Boot Bundle (`bootEdgeCacheKey`) first for standard in-game Luanti C++ client requests
    // (`GET /api/packages/?type=mod&type=game&type=txp...`) so in-game Content tab opens fast with zero D1 or upstream calls
    // and immediately reflects any newly submitted or synced D1 Git packages whenever `bootEdgeCacheKey` is refreshed.
    if (!isBootBundle && !q && !author && !hasCustomUpstreamFilters) {
      const cachedBoot = await readEdgeCacheJson<any>(bootEdgeCacheKey);
      if (cachedBoot && Array.isArray(cachedBoot.packages) && cachedBoot.packages.length > 0) {
        const sharedPromos = Array.isArray(cachedBoot.promotions)
          ? cachedBoot.promotions
          : (getLastKnownActivePromotions() || []);
        const { packages: overlaidBootPackages } = await syncAndOverlayCatalogWithPromosAndJam({
          packagesList: cachedBoot.packages,
          activePromos: sharedPromos,
          db: env.DB,
          noCache: false,
          upstreamCatalog: cachedBoot.packages,
          appendMissingItems: true
        });
        const baseCat = buildInGameClientBaseCatalog(overlaidBootPackages);
        let sharedClientPayload: any = baseCat.items;
        if (!baseCat.isFullWebArray) {
          const versionUpdates = await fetchClientVersionUpdates();
          sharedClientPayload = finalizeInGameClientCatalogPayload(baseCat.items, versionUpdates, requestedFmt);
        }
        await persistFinalizedInGamePayload(sharedClientPayload, 'HIT-BOOT-SHARED', 300);
        return new Response(JSON.stringify(sharedClientPayload), {
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
            'X-LuantiHub-Cache': 'HIT-BOOT-SHARED'
          }
        });
      }
    }

    let cachedCatalogHitType: 'HIT-EDGE' | 'HIT-EDGE-SWR' = 'HIT-EDGE';
    const cachedCatalog = isBootBundle
      ? await (async () => {
          const swrRes = await readEdgeCacheJsonSwr<any>(
            catalogEdgeCacheKey,
            context.waitUntil,
            async () => {
              await onRequestGet({
                ...context,
                request: new Request(request.url, { headers: request.headers }),
                _internalSwrRebuild: true
              });
              return null;
            }
          );
          if (!swrRes) return null;
          if (swrRes.hitType === 'STALE-EDGE') {
            cachedCatalogHitType = 'HIT-EDGE-SWR';
          }
          return swrRes.data;
        })()
      : await readEdgeCacheJson<any>(catalogEdgeCacheKey);
    if (
      cachedCatalog &&
      (Array.isArray(cachedCatalog) ||
        Array.isArray(cachedCatalog.keys) ||
        Array.isArray(cachedCatalog.__lhBaseSlim) ||
        (Array.isArray(cachedCatalog.packages) && cachedCatalog.packages.length > 0))
    ) {
      let edgeBody = cachedCatalog;
      if (!isBootBundle && Array.isArray(cachedCatalog.__lhBaseSlim)) {
        const versionUpdates = await fetchClientVersionUpdates();
        edgeBody = finalizeInGameClientCatalogPayload(cachedCatalog.__lhBaseSlim, versionUpdates, requestedFmt);
        await persistFinalizedInGamePayload(edgeBody, 'HIT-EDGE', 300);
      }
      if (isBootBundle) {
        const nowMs = Date.now();
        // Zero D1 reads and zero upstream subrequests on HIT-EDGE: only read Isolate/Edge Cache overlays
        const [cachedActivePromos, sharedRatings, cachedRecentReviews, liveRecentlyAdded] = await Promise.all([
          readEdgeCacheJson<any[]>('/__active_promotions_v1'),
          readSharedEdgeRatingsMap(),
          readEdgeCacheJson<any[]>('/__recent_reviews_v1'),
          fetchLiveRecentlyAddedOverlay(
            Array.isArray(cachedCatalog.packages) ? cachedCatalog.packages : [],
            true
          ).catch(() => null)
        ]);
        let rawPromos =
          Array.isArray(cachedActivePromos)
            ? cachedActivePromos
            : Array.isArray(cachedCatalog.promotions) && cachedCatalog.promotions.length > 0
              ? cachedCatalog.promotions
              : getLastKnownActivePromotions(nowMs);
        if ((!Array.isArray(rawPromos) || rawPromos.length === 0) && env.DB) {
          try {
            const promoRes = await env.DB.prepare(
              `SELECT * FROM hero_promotions ORDER BY priority DESC, created_at DESC LIMIT 20`
            ).all();
            const fetchedPromos = (promoRes?.results || [])
              .filter((r: any) => isValidActivePromotionRow(r, nowMs))
              .map((r: any) => normalizePromotionRow(r));
            setLastKnownActivePromotions(fetchedPromos);
            await writeEdgeCacheJson('/__active_promotions_v1', fetchedPromos, 21600);
            rawPromos = fetchedPromos;
          } catch {
            // Ignore D1 fallback error on HIT-EDGE
          }
        }
        let overlaidPackages = Array.isArray(cachedCatalog.packages) ? cachedCatalog.packages : [];
        if (Array.isArray(liveRecentlyAdded) && liveRecentlyAdded.length > 0) {
          overlaidPackages = overlayRecentlyAddedOnPackages(overlaidPackages, liveRecentlyAdded);
          edgeBody = {
            ...edgeBody,
            packages: overlaidPackages,
            recentlyAdded: liveRecentlyAdded
          };
        }
        const validEdgePromos = Array.isArray(rawPromos)
          ? rawPromos
              .filter((r: any) => isValidActivePromotionRow(r, nowMs))
              .map((r: any) => normalizePromotionRow(r))
          : [];
        const { packages: promoOverlaidPackages, effectiveDelta: edgePromoDelta } =
          await syncAndOverlayCatalogWithPromosAndJam({
            packagesList: overlaidPackages,
            activePromos: validEdgePromos,
            db: env.DB,
            noCache: false,
            upstreamCatalog: overlaidPackages,
            appendMissingItems: overlaidPackages.length > 0
          });
        overlaidPackages = promoOverlaidPackages;
        const overlaidRecentRaw =
          edgePromoDelta && Array.isArray(edgeBody.recentlyAdded) && edgeBody.recentlyAdded.length > 0
            ? overlayPromotionRowDeltaOnCatalog(edgeBody.recentlyAdded, edgePromoDelta, undefined, undefined, false)
            : edgeBody.recentlyAdded;
        const overlaidRecent = Array.isArray(overlaidRecentRaw)
          ? overlayRecentlyAddedOnPackages(overlaidRecentRaw, []).slice(0, 24)
          : overlaidRecentRaw;
        edgeBody = {
          ...edgeBody,
          packages: overlaidPackages,
          ...(Array.isArray(overlaidRecent) ? { recentlyAdded: overlaidRecent } : {}),
          ...(Array.isArray(rawPromos) ? { promotions: validEdgePromos } : {})
        };
        if (sharedRatings && Object.keys(sharedRatings).length > 0 && Array.isArray(edgeBody.packages)) {
          const applySharedRating = (pkg: any) => {
            if (!pkg?.id) return pkg;
            const entry = sharedRatings[String(pkg.id).toLowerCase()];
            if (!entry) return pkg;
            const nextScore = entry.score > 0 && !(pkg.score > 0) ? entry.score : pkg.score;
            const nextCounts = entry.review_thread_counts && !pkg.review_thread_counts
              ? entry.review_thread_counts
              : pkg.review_thread_counts;
            if (nextScore !== pkg.score || nextCounts !== pkg.review_thread_counts) {
              return {
                ...pkg,
                score: nextScore,
                ...(nextCounts ? { review_thread_counts: nextCounts, rating_checked: true } : {})
              };
            }
            return pkg;
          };
          edgeBody = {
            ...edgeBody,
            packages: edgeBody.packages.map(applySharedRating),
            ...(Array.isArray(edgeBody.recentlyAdded)
              ? { recentlyAdded: edgeBody.recentlyAdded.map(applySharedRating) }
              : {}),
            ...(Array.isArray(edgeBody.top10Today)
              ? { top10Today: edgeBody.top10Today.map(applySharedRating) }
              : {}),
            ...(Array.isArray(edgeBody.top10Week)
              ? { top10Week: edgeBody.top10Week.map(applySharedRating) }
              : {})
          };
        }
        if (Array.isArray(cachedRecentReviews)) {
          edgeBody = {
            ...edgeBody,
            recentReviews: enrichRecentReviewsWithCatalog(
              cachedRecentReviews,
              Array.isArray(edgeBody.packages) ? edgeBody.packages : []
            )
          };
        }
      }
      const hitHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': isBootBundle
          ? 'public, max-age=60, s-maxage=180, stale-while-revalidate=300'
          : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
        'X-LuantiHub-Cache': cachedCatalogHitType
      };
      if (isBootBundle) {
        return buildBootBundleResponse(edgeBody, request, hitHeaders);
      }
      return new Response(JSON.stringify(edgeBody), { headers: hitHeaders });
    }
  }

  // 1. Fetch Upstream Packages + Bulk Scores/Downloads + Newest ContentDB Packages (with Cloudflare Edge Cache + mirror failover)
  // Cache `/packages/?fmt=vcs` for 30 minutes (1800s) and never block non-boot in-game client requests on `/scores/` network fetches
  // (ContentDB's `/api/scores/` runs 3,700+ N+1 SQL queries on cache miss and Luanti's `contentdb.lua` never reads `score` or `downloads`).
  const upstreamTtl = upstreamPath === '/packages/?fmt=vcs' ? 1800 : 300;
  const upstreamPromise: Promise<any[]> = fetchUpstreamJsonCached<any[]>(upstreamPath, upstreamTtl)
    .then((list): any[] => (Array.isArray(list) ? list : []))
    .catch((): any[] => []);
  const clientVersionUpdatesPromise = fetchClientVersionUpdates();

  const scoresPromise = isBootBundle
    ? fetchUpstreamJsonCached<any[]>('/scores/', 900)
        .then(list => Array.isArray(list) ? list : [])
        .catch(() => [])
    : readEdgeCacheJson<any[]>('/scores/')
        .then(list => Array.isArray(list) ? list : [])
        .catch(() => []);

  const recentUpstreamPromise = isBootBundle
    ? fetchUpstreamJsonCached<any[]>('/packages/?sort=approved_at&order=desc&limit=24&fmt=vcs', 300)
        .then(list => Array.isArray(list) ? list : [])
        .catch(() => [])
    : Promise.resolve<any[]>([]);

  const tagsPromise = isBootBundle
    ? getUnifiedCatalogTags(env.DB).catch(() => DEFAULT_CONTENTDB_TAGS)
    : Promise.resolve<Array<{ name: string; title: string }> | null>(null);

  const blogPostPromise = isBootBundle
    ? fetchLatestLuantiBlogPost().catch(() => null)
    : Promise.resolve(null);

  // 2. Fetch Decentralized Packages, Review Star Averages, AND Kill-Switch Blacklist from Cloudflare D1
  let d1Promise = Promise.resolve<any[]>([]);
  let blockedPromise = Promise.resolve<Set<string>>(new Set());
  let reviewRatingsPromise = Promise.resolve<Map<string, number>>(new Map());
  let lhDownloadsMapPromise = Promise.resolve<Map<string, number>>(new Map());
  let favoritesMapPromise = Promise.resolve<Map<string, number>>(new Map());
  let velocityPromise = Promise.resolve<Map<string, PackageVelocityMetrics>>(new Map());
  let promotionsPromise = Promise.resolve<any[] | undefined>(undefined);
  const recentReviewsPromise = isBootBundle
    ? fetchMergedRecentReviews(env.DB, !noCache)
    : Promise.resolve<any[]>([]);
  let authorDisplayMapPromise = Promise.resolve<{
    byUserId: Map<string, string>;
    byHandle: Map<string, { userId?: string; displayName: string }>;
  }>({
    byUserId: new Map(),
    byHandle: new Map()
  });

  if (env.DB) {
    const selectCols =
      'id, author_id, author_name, name, title, type, short_desc, status, provider, repo_url, thumbnail_url, banner_url, screenshots, updated_at, created_at, dev_state, tags, badge_tags, content_warnings, dependencies, optional_dependencies, game_support, supports_all_games, translations, license, media_license, min_minetest_version, max_minetest_version, downloads_count, contentdb_downloads, luantihub_downloads, score, review_thread_counts, latest_commit_sha, video_url, video_thumbnail_url, download_size, file_size';
    let whereClause = `WHERE status = 'active' AND (provider != 'contentdb' OR author_id IS NOT NULL OR COALESCE(luantihub_downloads, 0) > 0 OR (tags IS NOT NULL AND tags != '' AND tags != '[]') OR (badge_tags IS NOT NULL AND badge_tags != '' AND badge_tags != '[]') OR (dev_state IS NOT NULL AND dev_state != '') OR (translations IS NOT NULL AND translations != '' AND translations != '{}') OR (video_url IS NOT NULL AND video_url != ''))`;
    const params: any[] = [];

    const d1Types =
      types.includes('mod') && !types.includes('modpack') ? [...types, 'modpack'] : types;

    if (d1Types.length === 1) {
      whereClause += ` AND type = ?`;
      params.push(d1Types[0]);
    } else if (d1Types.length > 1) {
      const placeholders = d1Types.map(() => '?').join(', ');
      whereClause += ` AND type IN (${placeholders})`;
      params.push(...d1Types);
    }
    if (q) {
      whereClause += ` AND (title LIKE ? OR name LIKE ? OR short_desc LIKE ? OR author_name LIKE ?)`;
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (author) {
      whereClause += ` AND LOWER(author_name) = LOWER(?)`;
      params.push(author);
    }

    const orderSuffix = ` ORDER BY CASE WHEN COALESCE(provider, 'contentdb') != 'contentdb' THEN 0 ELSE 1 END ASC, downloads_count DESC LIMIT 2500`;
    const query = `SELECT ${selectCols} FROM packages ${whereClause}${orderSuffix}`;
    const fallbackStarQuery = `SELECT * FROM packages ${whereClause}${orderSuffix}`;

    d1Promise = env.DB.prepare(query).bind(...params).all()
      .then((res: any) => res.results || [])
      .catch(async () => {
        try {
          const fbRes = await env.DB.prepare(fallbackStarQuery).bind(...params).all();
          return fbRes?.results || [];
        } catch {
          return [];
        }
      });

    // Instant Kill Switch: fetch any package IDs marked as 'flagged' or 'delisted'
    blockedPromise = env.DB.prepare(
      `SELECT LOWER(id) as id FROM packages WHERE status IN ('flagged', 'delisted')`
    ).all()
      .then((res: any) => new Set<string>((res.results || []).map((r: any) => String(r.id).toLowerCase())))
      .catch(() => new Set<string>());

    // Aggregate all-time LuantiHub downloads per package from `package_daily_downloads` (cached in Edge Cache for 300s).
    const lhDownloadsSumCacheKey = 'https://edge-cache.luantihub.local/__pkg_daily_dl_sum_v1';
    lhDownloadsMapPromise = (async () => {
      if (!noCache) {
        const cachedSums = await readEdgeCacheJson<Record<string, number>>(lhDownloadsSumCacheKey);
        if (cachedSums && typeof cachedSums === 'object') {
          return new Map<string, number>(
            Object.entries(cachedSums).map(([k, v]) => [k, Number(v) || 0])
          );
        }
      }
      try {
        const res: any = await env.DB.prepare(
          `SELECT LOWER(package_id) as pkg_id, SUM(downloads_count) as total_dl
           FROM package_daily_downloads
           WHERE downloads_count > 0
           GROUP BY LOWER(package_id)`
        ).all();
        const map = new Map<string, number>();
        const plainObj: Record<string, number> = {};
        for (const r of res?.results || []) {
          if (r?.pkg_id && Number(r.total_dl) > 0) {
            const key = String(r.pkg_id).toLowerCase();
            const count = Number(r.total_dl);
            map.set(key, count);
            plainObj[key] = count;
          }
        }
        await writeEdgeCacheJson(lhDownloadsSumCacheKey, plainObj, 300).catch(() => {});
        return map;
      } catch {
        return new Map<string, number>();
      }
    })();

    if (isBootBundle) {
      // Real Star Review Averages from Cloudflare D1 `reviews` table
      reviewRatingsPromise = env.DB.prepare(
        `SELECT LOWER(package_id) as pkg_id, AVG(rating) as avg_rating, COUNT(*) as cnt FROM reviews GROUP BY LOWER(package_id)`
      ).all()
        .then((res: any) => {
          const map = new Map<string, number>();
          for (const r of (res.results || [])) {
            if (r && r.pkg_id && Number(r.cnt) > 0 && r.avg_rating != null) {
              map.set(String(r.pkg_id).toLowerCase(), Number(Number(r.avg_rating).toFixed(1)));
            }
          }
          return map;
        })
        .catch(() => new Map<string, number>());

      // Community Favorites count per package from `user_favorites`
      favoritesMapPromise = env.DB.prepare(
        `SELECT LOWER(package_id) as pkg_id, COUNT(*) as fav_cnt FROM user_favorites GROUP BY LOWER(package_id)`
      ).all()
        .then((res: any) => {
          const map = new Map<string, number>();
          for (const r of (res.results || [])) {
            if (r?.pkg_id && Number(r.fav_cnt) > 0) {
              map.set(String(r.pkg_id).toLowerCase(), Number(r.fav_cnt));
            }
          }
          return map;
        })
        .catch(() => new Map<string, number>());

      // Registered Creator Display Names & Linked Identities from `users` / `user_identities`
      authorDisplayMapPromise = env.DB.prepare(`
        SELECT u.id AS user_id, u.username, u.display_name, ui.provider_username, ui.verified
        FROM users u
        LEFT JOIN user_identities ui ON ui.user_id = u.id
        WHERE u.id NOT LIKE 'ext_%'
          AND u.id NOT LIKE 'anon_%'
          AND LOWER(u.username) NOT LIKE 'anon_%'
      `).all()
        .then((res: any) => {
          const byUserId = new Map<string, string>();
          const byHandle = new Map<string, { userId?: string; displayName: string }>();
          for (const row of (res.results || [])) {
            const userId = String(row?.user_id || '').trim();
            if (!userId || userId.startsWith('ext_')) continue;
            const displayName = String(row?.display_name || '').trim();
            if (displayName) {
              byUserId.set(userId, displayName);
            }
            const uname = String(row?.username || '').trim().toLowerCase();
            if (uname) {
              byHandle.set(uname, { userId, displayName });
            }
            const displayLower = displayName.toLowerCase();
            if (displayLower && !byHandle.has(displayLower)) {
              // Unverified free-text display_name may resolve displayName only — never grant author_id ownership.
              byHandle.set(displayLower, { displayName });
            }
            if (row?.verified && row?.provider_username) {
              const provHandle = String(row.provider_username).trim().toLowerCase();
              if (provHandle) {
                byHandle.set(provHandle, { userId, displayName });
              }
            }
          }
          return { byUserId, byHandle };
        })
        .catch(() => ({
          byUserId: new Map<string, string>(),
          byHandle: new Map<string, { userId?: string; displayName: string }>()
        }));

      velocityPromise = env.DB.prepare(`
        SELECT
          LOWER(package_id) as pkg_id,
          SUM(CASE WHEN download_date = DATE('now') THEN downloads_count ELSE 0 END) as today_dl,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN downloads_count ELSE 0 END) as week_dl,
          SUM(CASE WHEN download_date = DATE('now') THEN COALESCE(reason_new, 0) ELSE 0 END) as today_new,
          SUM(CASE WHEN download_date = DATE('now') THEN COALESCE(reason_web, 0) ELSE 0 END) as today_web,
          SUM(CASE WHEN download_date = DATE('now') THEN COALESCE(reason_update, 0) ELSE 0 END) as today_upd,
          SUM(CASE WHEN download_date = DATE('now') THEN COALESCE(reason_dependency, 0) ELSE 0 END) as today_dep,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN COALESCE(reason_new, 0) ELSE 0 END) as week_new,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN COALESCE(reason_web, 0) ELSE 0 END) as week_web,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN COALESCE(reason_update, 0) ELSE 0 END) as week_upd,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN COALESCE(reason_dependency, 0) ELSE 0 END) as week_dep,
          SUM(COALESCE(reason_new, 0) + COALESCE(reason_web, 0) + COALESCE(reason_update, 0) + COALESCE(reason_dependency, 0)) as month_reason_total,
          SUM(COALESCE(reason_dependency, 0)) as month_dep,
          SUM(CASE WHEN download_date = DATE('now') THEN COALESCE(views_luanti, 0) + COALESCE(views_web, 0) ELSE 0 END) as today_views,
          SUM(CASE WHEN download_date >= DATE('now', '-7 days') THEN COALESCE(views_luanti, 0) + COALESCE(views_web, 0) ELSE 0 END) as week_views
        FROM package_daily_downloads
        WHERE download_date >= DATE('now', '-30 days')
        GROUP BY LOWER(package_id)
      `).all()
        .then((res: any) => {
          const map = new Map<string, PackageVelocityMetrics>();
          for (const row of (res.results || [])) {
            if (!row?.pkg_id) continue;
            const k = String(row.pkg_id).toLowerCase();
            const todayDl = Number(row.today_dl) || 0;
            const weekDl = Number(row.week_dl) || 0;
            const todayReasonSum =
              (Number(row.today_new) || 0) +
              (Number(row.today_web) || 0) +
              (Number(row.today_upd) || 0) +
              (Number(row.today_dep) || 0);
            const weekReasonSum =
              (Number(row.week_new) || 0) +
              (Number(row.week_web) || 0) +
              (Number(row.week_upd) || 0) +
              (Number(row.week_dep) || 0);
            const monthReasonTotal = Number(row.month_reason_total) || weekReasonSum || todayReasonSum || 0;
            const monthDep = Number(row.month_dep) || Number(row.week_dep) || Number(row.today_dep) || 0;
            const dependencyRatio =
              monthReasonTotal > 0 ? Number(Math.min(1, Math.max(0, monthDep / monthReasonTotal)).toFixed(3)) : 0;
            const depWeight = dependencyRatio >= 0.65 ? 0 : 0.02;
            const todayIntentDl =
              todayReasonSum > 0
                ? (Number(row.today_new) || 0) * 1.0 +
                  (Number(row.today_web) || 0) * 1.0 +
                  (Number(row.today_upd) || 0) * 0.6 +
                  (Number(row.today_dep) || 0) * depWeight
                : todayDl * (1 - dependencyRatio * 0.85);
            const weekIntentDl =
              weekReasonSum > 0
                ? (Number(row.week_new) || 0) * 1.0 +
                  (Number(row.week_web) || 0) * 1.0 +
                  (Number(row.week_upd) || 0) * 0.6 +
                  (Number(row.week_dep) || 0) * depWeight
                : weekDl * (1 - dependencyRatio * 0.85);
            const todayViews = Number(row.today_views) || 0;
            const weekViews = Number(row.week_views) || 0;
            const conversionRate = Number(
              Math.min(1.0, (weekIntentDl + 1.5) / (Math.max(weekIntentDl, weekViews) + 10)).toFixed(3)
            );
            map.set(k, {
              todayDl,
              weekDl,
              todayIntentDl,
              weekIntentDl,
              todayViews,
              weekViews,
              conversionRate,
              dependencyRatio
            });
          }
          return map;
        })
        .catch(() => new Map<string, PackageVelocityMetrics>());

      promotionsPromise = (async () => {
        const filterValidPromos = (rows: any[]) => {
          const nowMs = Date.now();
          return rows
            .filter((r: any) => isValidActivePromotionRow(r, nowMs))
            .map((r: any) => normalizePromotionRow(r));
        };

        if (!noCache) {
          const cachedPromos = await readEdgeCacheJson<any[]>('/__active_promotions_v1');
          if (Array.isArray(cachedPromos)) {
            const validCached = filterValidPromos(cachedPromos);
            setLastKnownActivePromotions(validCached);
            return validCached;
          }
        }

        try {
          const res = await env.DB.prepare(
            `SELECT * FROM hero_promotions ORDER BY priority DESC, created_at DESC LIMIT 20`
          ).all();
          const validRows = filterValidPromos(res?.results || []);
          setLastKnownActivePromotions(validRows);
          await writeEdgeCacheJson('/__active_promotions_v1', validRows, 21600);
          return validRows;
        } catch {
          const fallback = getLastKnownActivePromotions();
          return Array.isArray(fallback) ? fallback : undefined;
        }
      })();
    }
  }

  const [
    upstreamList,
    recentUpstreamList,
    scoresList,
    d1List,
    blockedIds,
    d1Ratings,
    lhDownloadsMap,
    favoritesMap,
    rawTags,
    velocity,
    activePromotions,
    latestBlogPost,
    recentReviews,
    authorDisplayMap
  ] = await Promise.all([
    upstreamPromise,
    recentUpstreamPromise,
    scoresPromise,
    d1Promise,
    blockedPromise,
    reviewRatingsPromise,
    lhDownloadsMapPromise,
    favoritesMapPromise,
    tagsPromise,
    velocityPromise,
    promotionsPromise,
    blogPostPromise,
    recentReviewsPromise,
    authorDisplayMapPromise
  ]);

  // Ensure any newly approved ContentDB packages from `recentUpstreamList` (15m cache) are immediately
  // present in `upstreamList` even if the bulk `/packages/?fmt=vcs` snapshot (30m cache) has not expired yet.
  if (Array.isArray(recentUpstreamList) && recentUpstreamList.length > 0 && recentUpstreamList.length <= 100) {
    const existingUpstreamKeys = new Set<string>();
    for (const item of upstreamList) {
      if (item?.author && item?.name) {
        existingUpstreamKeys.add(`${item.author}/${item.name}`.toLowerCase());
      }
    }
    for (const recentItem of recentUpstreamList.slice(0, 24)) {
      if (recentItem?.author && recentItem?.name) {
        const key = `${recentItem.author}/${recentItem.name}`.toLowerCase();
        if (!existingUpstreamKeys.has(key)) {
          existingUpstreamKeys.add(key);
          upstreamList.push({ ...recentItem });
        }
      }
    }
  }

  // Enrich upstreamList with bulk ContentDB /api/scores/ (exact downloads, score, and review counts for all 3,500+ packages in 1 call)
  if (Array.isArray(scoresList) && scoresList.length > 0) {
    const scoresMap = new Map<string, any>();
    for (const s of scoresList) {
      if (s?.author && s?.name) {
        scoresMap.set(`${s.author}/${s.name}`.toLowerCase(), s);
      }
    }
    for (const item of upstreamList) {
      if (!item?.author || !item?.name) continue;
      const s = scoresMap.get(`${item.author}/${item.name}`.toLowerCase());
      if (s) {
        if (typeof s.downloads === 'number') {
          item.downloads = s.downloads;
        }
        if (typeof s.score === 'number') {
          item.contentdb_score = Math.round(s.score * 10) / 10;
        }
        if (typeof s.score_downloads === 'number') {
          item.score_downloads = Math.round(s.score_downloads * 10) / 10;
        }
        if (typeof s.score_reviews === 'number') {
          item.score_reviews = Math.round(s.score_reviews * 10) / 10;
        }
        if (s.reviews && typeof s.reviews === 'object') {
          item.reviews = s.reviews;
        }
      }
    }
  }

  // 3. Build upstream ContentDB index by ID, monorepo-safe repo lookup, (baseAuthor + name + title), and unambiguous (baseAuthor + name + type) to prevent duplicates
  const upstreamById = new Map<string, any>();
  const upstreamRepoLookup = createUpstreamRepoLookup<any>();
  const upstreamByNameTitle = new Map<string, any>();
  const upstreamByNameTypeCount = new Map<string, number>();
  const upstreamByNameType = new Map<string, any>();
  const upstreamByGlobalNameTypeCount = new Map<string, number>();
  const upstreamByGlobalNameType = new Map<string, any>();
  const upstreamCasingByBaseAuthor = new Map<string, string>();
  const normalizeIdentityText = (s: unknown) =>
    typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';

  for (const item of upstreamList) {
    if (!item || !item.author || !item.name) continue;
    const uKey = `${item.author}/${item.name}`.toLowerCase();
    upstreamById.set(uKey, item);
    registerUpstreamRepoEntry(upstreamRepoLookup, item.repo || item.repo_url, item.name, item);
    const baseAuthor = normalizeLuantiBaseAuthor(item.author);
    if (baseAuthor && !upstreamCasingByBaseAuthor.has(baseAuthor)) {
      upstreamCasingByBaseAuthor.set(baseAuthor, String(item.author));
    }
    const ntKey = `${baseAuthor}::${String(item.name).toLowerCase()}::${String(item.title || '').trim().toLowerCase()}`;
    upstreamByNameTitle.set(ntKey, item);
    const nameTypeKey = `${baseAuthor}::${String(item.name).toLowerCase()}::${String(item.type || 'mod').toLowerCase()}`;
    upstreamByNameTypeCount.set(nameTypeKey, (upstreamByNameTypeCount.get(nameTypeKey) || 0) + 1);
    upstreamByNameType.set(nameTypeKey, item);
    const globalNameTypeKey = `${String(item.name).toLowerCase()}::${String(item.type || 'mod').toLowerCase()}`;
    upstreamByGlobalNameTypeCount.set(globalNameTypeKey, (upstreamByGlobalNameTypeCount.get(globalNameTypeKey) || 0) + 1);
    upstreamByGlobalNameType.set(globalNameTypeKey, item);
  }

  const resolveAuthorMeta = (rawAuthorId: unknown, ...handles: Array<string | undefined | null>) => {
    const cleanId =
      rawAuthorId && !String(rawAuthorId).startsWith('ext_') ? String(rawAuthorId).trim() : '';
    let resolvedUserId = cleanId || undefined;
    let resolvedDisplayName = cleanId ? authorDisplayMap.byUserId.get(cleanId) : undefined;

    for (const h of handles) {
      const lower = String(h || '').trim().toLowerCase();
      if (!lower) continue;
      const match = authorDisplayMap.byHandle.get(lower);
      if (match) {
        if (!resolvedUserId && match.userId) resolvedUserId = match.userId;
        if (!resolvedDisplayName && match.displayName) resolvedDisplayName = match.displayName;
        if (resolvedUserId && resolvedDisplayName) break;
      }
    }

    if (!resolvedUserId || !resolvedDisplayName) {
      for (const h of handles) {
        const raw = String(h || '').trim();
        if (!raw || !/[-_](?:hub|git|dev|lab|mods?)$/i.test(raw)) continue;
        const base = normalizeLuantiBaseAuthor(raw);
        if (!base) continue;
        const baseHandleMatch = authorDisplayMap.byHandle.get(base);
        if (baseHandleMatch) {
          if (!resolvedUserId && baseHandleMatch.userId) resolvedUserId = baseHandleMatch.userId;
          if (!resolvedDisplayName && baseHandleMatch.displayName) resolvedDisplayName = baseHandleMatch.displayName;
          if (resolvedUserId && resolvedDisplayName) break;
        }
        if (!resolvedDisplayName) {
          const cdbAuthor = upstreamCasingByBaseAuthor.get(base);
          if (cdbAuthor) {
            resolvedDisplayName = cdbAuthor;
            if (resolvedUserId) break;
          }
        }
      }
    }

    return {
      author_id: resolvedUserId,
      author_display_name: resolvedDisplayName
    };
  };

  // 4. Format D1 packages into standard ContentDB-compatible schema (merging with upstream ContentDB if present)
  const seenKeys = new Set<string>();
  const merged: any[] = [];
  const dualSourceBackfillStmts: any[] = [];
  const cdbDownloadBackfillCandidates: Array<{
    priority: number;
    relDelta: number;
    absDelta: number;
    id: string;
    cdbDownloads: number;
    stmt: any;
  }> = [];

  for (const p of d1List) {
    const d1Key = `${p.author_name}/${p.name}`.toLowerCase();
    if (blockedIds.has(d1Key)) continue;

    const pRepoKey = normalizeRepoKey(p.repo_url);
    const pBaseAuthor = normalizeLuantiBaseAuthor(p.author_name);
    const lowerPName = String(p.name || '').toLowerCase();
    const lowerPType = String(p.type || 'mod').toLowerCase();
    const pNameTitleKey = `${pBaseAuthor}::${lowerPName}::${String(p.title || '').trim().toLowerCase()}`;
    const pNameTypeKey = `${pBaseAuthor}::${lowerPName}::${lowerPType}`;
    const pGlobalNameTypeKey = `${lowerPName}::${lowerPType}`;
    const globalCandidate =
      upstreamByGlobalNameTypeCount.get(pGlobalNameTypeKey) === 1
        ? upstreamByGlobalNameType.get(pGlobalNameTypeKey)
        : undefined;
    const crossAuthorExactMatch = (() => {
      if (!globalCandidate) return undefined;
      const candRepoKey = normalizeRepoKey(globalCandidate.repo || globalCandidate.repo_url);
      if (candRepoKey && pRepoKey && candRepoKey !== pRepoKey) return undefined;
      const pTitleNorm = normalizeIdentityText(p.title);
      const uTitleNorm = normalizeIdentityText(globalCandidate.title);
      const pDescNorm = normalizeIdentityText(p.short_desc);
      const uDescNorm = normalizeIdentityText(globalCandidate.short_desc || globalCandidate.short_description);
      if (pTitleNorm && pTitleNorm !== lowerPName && pTitleNorm === uTitleNorm) {
        return globalCandidate;
      }
      if (pDescNorm.length >= 15 && pDescNorm === uDescNorm) {
        return globalCandidate;
      }
      return undefined;
    })();
    const rawNameTypeMatch =
      upstreamByNameTypeCount.get(pNameTypeKey) === 1 ? upstreamByNameType.get(pNameTypeKey) : undefined;
    const safeNameTypeMatch = (() => {
      if (!rawNameTypeMatch) return undefined;
      const candRepoKey = normalizeRepoKey(rawNameTypeMatch.repo || rawNameTypeMatch.repo_url);
      if (pRepoKey && candRepoKey && pRepoKey !== candRepoKey) return undefined;
      return rawNameTypeMatch;
    })();
    const matchedUpstream =
      upstreamById.get(d1Key) ||
      (pRepoKey ? matchUpstreamRepoEntry(upstreamRepoLookup, pRepoKey, p.name, true) : undefined) ||
      upstreamByNameTitle.get(pNameTitleKey) ||
      safeNameTypeMatch ||
      crossAuthorExactMatch;

    let canonicalAuthor = matchedUpstream?.author || p.author_name;
    let canonicalName = matchedUpstream?.name || p.name;
    const canonicalKey = `${canonicalAuthor}/${canonicalName}`.toLowerCase();
    if (blockedIds.has(canonicalKey) || seenKeys.has(canonicalKey)) continue;

    seenKeys.add(d1Key);
    seenKeys.add(canonicalKey);

    // Ensure strict Luanti client validation regex compliance (contentdb.lua:429-430)
    const aliases: string[] = Array.isArray(matchedUpstream?.aliases) ? [...matchedUpstream.aliases] : [];
    const safeName = sanitizeLuantiTechnicalName(canonicalName);
    if (safeName !== canonicalName) {
      aliases.push(`${canonicalAuthor}/${canonicalName}`);
      canonicalName = safeName;
    }
    if (p.author_name && p.author_name.toLowerCase() !== canonicalAuthor.toLowerCase()) {
      const aliasEntry = `${p.author_name}/${p.name}`;
      if (!aliases.includes(aliasEntry)) {
        aliases.push(aliasEntry);
      }
    }
    // Provide author variant aliases (e.g. sakel/x_mobs for sakel-hub/x_mobs) so Luanti matches mods with author = SaKeL
    if (canonicalAuthor.includes('-') || canonicalAuthor.includes('_')) {
      const baseAuthor = normalizeLuantiBaseAuthor(canonicalAuthor);
      if (baseAuthor && baseAuthor !== canonicalAuthor.toLowerCase()) {
        const baseAlias = `${baseAuthor}/${canonicalName}`;
        if (!aliases.includes(baseAlias)) {
          aliases.push(baseAlias);
        }
      }
    }

    const parsedTags = parseJsonArray(p.tags);
    const parsedBadgeTags = parseBadgeTagsArray(p.badge_tags);
    if (parsedTags.includes(ORGANIC_CODE_TAG) && !parsedBadgeTags.includes(ORGANIC_CODE_TAG)) {
      parsedBadgeTags.push(ORGANIC_CODE_TAG);
    }
    const rawProvider = String(p.provider || '').toLowerCase();
    const detectedRepoProvider = p.repo_url
      ? detectGitProviderFromUrl(p.repo_url)?.provider
      : undefined;
    const isPoisonedCdbRow = Boolean(
      upstreamList.length > 0 &&
      !matchedUpstream &&
      isGitProviderId(detectedRepoProvider) &&
      !(Number(p.contentdb_downloads || 0) > 0) &&
      (rawProvider === 'contentdb' || parsedTags.some((t: string) => String(t).toLowerCase() === 'contentdb'))
    );
    const effectiveProvider = isPoisonedCdbRow
      ? resolveGitProviderFromRepoUrl(p.repo_url, 'github')
      : (rawProvider || (matchedUpstream ? 'contentdb' : 'github'));
    const cleanParsedTags = isPoisonedCdbRow
      ? Array.from(
          new Set([
            ...parsedTags.filter((t: string) => String(t).toLowerCase() !== 'contentdb'),
            'git',
            ...(effectiveProvider && effectiveProvider !== 'custom' ? [effectiveProvider] : [])
          ])
        ).filter(Boolean)
      : parsedTags;
    const isGitSource =
      isGitProviderId(effectiveProvider) ||
      cleanParsedTags.includes('git');
    const isAlsoOfficial =
      !isPoisonedCdbRow &&
      (Boolean(matchedUpstream) ||
        effectiveProvider === 'contentdb' ||
        Number(p.contentdb_downloads || 0) > 0 ||
        cleanParsedTags.includes('contentdb'));

    const sources: Array<'official' | 'git'> = [];
    if (isAlsoOfficial) sources.push('official');
    if (isGitSource) sources.push('git');
    if (sources.length === 0) sources.push('official');

    if (
      isPoisonedCdbRow &&
      env.DB &&
      p.id &&
      dualSourceBackfillStmts.length < 15 &&
      claimD1BackfillSlot(String(p.id), `boot-heal-provider:${effectiveProvider}`)
    ) {
      dualSourceBackfillStmts.push(
        env.DB.prepare(`UPDATE packages SET provider = ?, tags = ? WHERE id = ?`).bind(
          effectiveProvider,
          JSON.stringify(cleanParsedTags),
          p.id
        )
      );
    }

    const d1StarAvg = d1Ratings.get(canonicalKey) ?? d1Ratings.get(d1Key) ?? 0;
    const d1ReviewThreadCounts = parseNonZeroReviewThreadCounts(p.review_thread_counts);
    const effectiveReviewThreadCounts =
      parseNonZeroReviewThreadCounts(matchedUpstream?.reviews) ||
      parseNonZeroReviewThreadCounts(matchedUpstream?.review_thread_counts) ||
      d1ReviewThreadCounts;
    const upstreamTags = Array.isArray(matchedUpstream?.tags)
      ? matchedUpstream.tags.map((t: any) => (typeof t === 'string' ? t : t?.name || t?.title || '')).filter(Boolean)
      : [];
    const baseCombinedTags = Array.from(new Set([...cleanParsedTags, ...upstreamTags])).filter(Boolean);
    const combinedTags =
      isAlsoOfficial &&
      isGitSource &&
      !baseCombinedTags.some((t: string) => String(t).toLowerCase() === 'contentdb')
        ? [...baseCombinedTags, 'contentdb']
        : baseCombinedTags;

    const parsedDeps = parseJsonArray(p.dependencies);
    const parsedOptDeps = parseJsonArray(p.optional_dependencies);

    const sanitizedD1Banner = sanitizePackageImageUrl(p.banner_url);
    const sanitizedD1Thumb = upgradeContentDbThumbnailUrl(p.thumbnail_url);
    const sanitizedUpstreamThumb = upgradeContentDbThumbnailUrl(matchedUpstream?.thumbnail);
    const gitShotD1 = isGitRepositoryAssetUrl(sanitizedD1Banner)
      ? sanitizedD1Banner
      : (isGitRepositoryAssetUrl(sanitizedD1Thumb) ? sanitizedD1Thumb : undefined);
    const mergedCatalogScreenshots = mergeScreenshotsPreferringGit(
      [gitShotD1, sanitizedD1Banner, sanitizedD1Thumb, sanitizedUpstreamThumb],
      parseJsonArray(p.screenshots).filter((s: string) => !isDeadMirrorScreenshotUrl(s)),
      matchedUpstream?.screenshots
    );
    const nonGitThumbCandidate =
      sanitizedUpstreamThumb ||
      (sanitizedD1Thumb && !isGitRepositoryAssetUrl(sanitizedD1Thumb)
        ? sanitizedD1Thumb
        : '') ||
      mergedCatalogScreenshots.find(s => !isGitRepositoryAssetUrl(s)) ||
      '';
    const formattedNonGitThumb = nonGitThumbCandidate
      ? (formatContentDbCdnUrl(nonGitThumbCandidate, 'tile') || nonGitThumbCandidate)
      : '';
    const rawThumbCandidate = formattedNonGitThumb || gitShotD1 || sanitizedD1Banner || '';
    const resolvedThumb = sanitizePackageImageUrl(rawThumbCandidate) || null;
    const resolvedBanner =
      selectSharpPackageBanner(
        gitShotD1,
        mergedCatalogScreenshots,
        sanitizedD1Banner,
        sanitizedUpstreamThumb,
        resolvedThumb
      ) || '';

    const rawCdbDownloads = Math.max(
      typeof matchedUpstream?.downloads === 'number' ? matchedUpstream.downloads : 0,
      typeof p.contentdb_downloads === 'number' ? p.contentdb_downloads : 0
    );
    const rawLhDownloads = Math.max(
      typeof p.luantihub_downloads === 'number' ? p.luantihub_downloads : 0,
      lhDownloadsMap.get(canonicalKey) ?? lhDownloadsMap.get(d1Key) ?? 0
    );
    const reconciledDl = reconcilePackageDownloadCounts({
      contentdbDownloads: rawCdbDownloads,
      luantihubDownloads: rawLhDownloads,
      reportedTotalDownloads: typeof p.downloads_count === 'number' ? p.downloads_count : 0,
      hasContentDbSource: isAlsoOfficial,
      isPureGitOnly: !isAlsoOfficial
    });
    const cdbDownloads = reconciledDl.contentdbDownloads;
    const lhDownloads = reconciledDl.luantihubDownloads;
    const combinedDownloads = reconciledDl.downloads;

    // Queue fairness-prioritized ContentDB download & tag backfill so lower-download dual-source packages
    // (e.g. 36 -> 116 downloads) are never starved by top-15 high-download packages in `d1List` (`ORDER BY downloads_count DESC`)
    if (env.DB && matchedUpstream && p.id) {
      const existingD1CdbDl = Number(p.contentdb_downloads || 0);
      const missingContentDbTag =
        rawProvider !== 'contentdb' &&
        !parsedTags.some((t: string) => String(t).toLowerCase() === 'contentdb');
      const absDelta = Math.max(0, cdbDownloads - existingD1CdbDl);
      const significantCdbDelta =
        (cdbDownloads > 0 && existingD1CdbDl === 0) ||
        absDelta >= 5;
      if ((missingContentDbTag || significantCdbDelta) && claimD1BackfillSlot(String(p.id), `boot-dl:${cdbDownloads}:${missingContentDbTag ? 1 : 0}`)) {
        const nextD1Tags = missingContentDbTag
          ? Array.from(new Set([...parsedTags, 'contentdb']))
          : null;
        cdbDownloadBackfillCandidates.push({
          priority: missingContentDbTag ? 2 : existingD1CdbDl === 0 ? 1 : 0,
          relDelta: absDelta / Math.max(1, existingD1CdbDl),
          absDelta,
          id: String(p.id),
          cdbDownloads,
          stmt: env.DB.prepare(
            `UPDATE packages
             SET contentdb_downloads = MAX(COALESCE(contentdb_downloads, 0), ?),
                 luantihub_downloads = MAX(COALESCE(luantihub_downloads, 0), ?),
                 downloads_count = MAX(COALESCE(downloads_count, 0), ?),
                 tags = COALESCE(?, tags)
             WHERE id = ?`
          ).bind(
            cdbDownloads,
            lhDownloads,
            combinedDownloads,
            nextD1Tags ? JSON.stringify(nextD1Tags) : null,
            p.id
          )
        });
      }
    }
    const shortDescText = p.short_desc || matchedUpstream?.short_desc || matchedUpstream?.short_description || '';
    const upstreamReleaseInt =
      Number(matchedUpstream?.release) > 0 ? Math.floor(Number(matchedUpstream.release)) : undefined;
    const releaseId = isAlsoOfficial
      ? (upstreamReleaseInt ?? 1)
      : computeLuantiClientReleaseId({ updated_at: p.updated_at, created_at: p.created_at });

    const authorMeta = resolveAuthorMeta(
      p.author_id,
      canonicalAuthor,
      p.author_name,
      matchedUpstream?.author
    );

    const itemStarScore = computeCatalogStarRating(
      {
        ...(matchedUpstream || {}),
        review_thread_counts: effectiveReviewThreadCounts,
        score: effectiveReviewThreadCounts ? (p.score ?? matchedUpstream?.score) : undefined
      },
      d1StarAvg
    );
    // Self-heal legacy SQLite `DEFAULT 5.0` score on pure-Git D1 rows that have zero reviews
    if (
      env.DB &&
      p.id &&
      !isAlsoOfficial &&
      !effectiveReviewThreadCounts &&
      !(d1StarAvg > 0) &&
      Number(p.score) > 0 &&
      dualSourceBackfillStmts.length < 20 &&
      claimD1BackfillSlot(String(p.id), 'heal-legacy-score-0')
    ) {
      dualSourceBackfillStmts.push(
        env.DB.prepare(`UPDATE packages SET score = 0 WHERE id = ?`).bind(p.id)
      );
    }
    const itemDailyDl = velocity.get(canonicalKey)?.todayDl ?? velocity.get(d1Key)?.todayDl;
    const itemWeeklyDl = velocity.get(canonicalKey)?.weekDl ?? velocity.get(d1Key)?.weekDl;
    const itemConvRate = velocity.get(canonicalKey)?.conversionRate ?? velocity.get(d1Key)?.conversionRate;
    const itemFavCount = favoritesMap.get(canonicalKey) ?? favoritesMap.get(d1Key);
    const frecency = computeLuantiHubFrecencyMetrics({
      dailyDownloads: itemDailyDl,
      weeklyDownloads: itemWeeklyDl,
      luantihubDownloads: lhDownloads,
      conversionRate: itemConvRate,
      score: itemStarScore,
      reviewThreadCounts: effectiveReviewThreadCounts,
      favoritesCount: itemFavCount,
      contentdbScore: Number(matchedUpstream?.contentdb_score ?? matchedUpstream?.score ?? 0),
      contentdbScoreDownloads: Number(matchedUpstream?.score_downloads || 0),
      contentdbScoreReviews: Number(matchedUpstream?.score_reviews || 0)
    });
    const mergedGameSupport = mergeLuantiHubAndContentDbGameSupport(
      p.game_support,
      matchedUpstream?.game_support,
      parsedDeps,
      parsedOptDeps
    );
    const mergedContentWarnings = Array.from(
      new Set([
        ...parseJsonArray(p.content_warnings),
        ...parseJsonArray(matchedUpstream?.content_warnings)
      ])
    );
    const parsedTranslations = parsePackageTranslations(p.translations);

    merged.push({
      ...(matchedUpstream || {}),
      id: `${canonicalAuthor}/${canonicalName}`,
      author: canonicalAuthor,
      ...(authorMeta.author_display_name ? { author_display_name: authorMeta.author_display_name } : {}),
      author_id: authorMeta.author_id,
      name: canonicalName,
      aliases: aliases.length > 0 ? aliases : undefined,
      title: p.title || matchedUpstream?.title || canonicalName,
      type: p.type === 'modpack' ? 'mod' : (p.type || matchedUpstream?.type || 'mod'),
      short_desc: shortDescText,
      short_description: shortDescText,
      ...(parsedTranslations ? { translations: parsedTranslations } : {}),
      release: releaseId,
      latest_commit_sha: p.latest_commit_sha ? String(p.latest_commit_sha).slice(0, 12) : undefined,
      updated_at: isGitSource
        ? (p.updated_at || matchedUpstream?.updated_at || undefined)
        : (matchedUpstream?.updated_at || undefined),
      created_at: !isAlsoOfficial && isGitSource
        ? (p.created_at || undefined)
        : (matchedUpstream?.created_at || undefined),
      thumbnail: resolvedThumb,
      banner: resolvedBanner,
      screenshots: mergedCatalogScreenshots.length > 0 ? mergedCatalogScreenshots : undefined,
      review_thread_counts: effectiveReviewThreadCounts,
      ...(d1StarAvg > 0 ? { review_score: d1StarAvg } : {}),
      score: itemStarScore,
      contentdb_score: Number(matchedUpstream?.contentdb_score ?? matchedUpstream?.score ?? 0),
      luantihub_score_downloads: frecency.luantihub_score_downloads,
      contentdb_score_downloads: frecency.contentdb_score_downloads,
      score_downloads: frecency.score_downloads,
      score_reviews: frecency.score_reviews,
      contentdb_downloads: cdbDownloads,
      luantihub_downloads: lhDownloads,
      downloads: combinedDownloads,
      license: (
        matchedUpstream && effectiveProvider === 'contentdb' && Number(p.license_override || 0) !== 1
          ? (matchedUpstream.license || p.license)
          : p.license
      ) || matchedUpstream?.license || '',
      media_license: (
        matchedUpstream && effectiveProvider === 'contentdb' && Number(p.license_override || 0) !== 1
          ? (matchedUpstream.media_license || p.media_license)
          : p.media_license
      ) || matchedUpstream?.media_license || '',
      repo_url: p.repo_url || matchedUpstream?.repo || matchedUpstream?.repo_url || undefined,
      video_url: p.video_url || matchedUpstream?.video_url || undefined,
      video_thumbnail_url: p.video_thumbnail_url || matchedUpstream?.video_thumbnail_url || undefined,
      dev_state: p.dev_state || matchedUpstream?.dev_state || undefined,
      ...(mergedContentWarnings.length > 0 ? { content_warnings: mergedContentWarnings } : {}),
      ...(p.supports_all_games ? { supports_all_games: true } : typeof matchedUpstream?.supports_all_games === 'boolean' ? { supports_all_games: matchedUpstream.supports_all_games } : {}),
      ...(mergedGameSupport.length > 0 ? { game_support: mergedGameSupport } : {}),
      download_size: Number(p.download_size) > 0 ? Number(p.download_size) : undefined,
      file_size: p.file_size || undefined,
      provider: effectiveProvider || (isGitSource ? 'github' : 'contentdb'),
      ...(matchedUpstream?.author &&
      (matchedUpstream.author !== canonicalAuthor || matchedUpstream.author !== p.author_name)
        ? { contentdb_author: matchedUpstream.author }
        : {}),
      ...(matchedUpstream?.name &&
      (matchedUpstream.name !== canonicalName || matchedUpstream.name !== p.name)
        ? { contentdb_name: matchedUpstream.name }
        : {}),
      min_minetest_version: p.min_minetest_version || matchedUpstream?.min_minetest_version || '5.0.0',
      ...(p.max_minetest_version || matchedUpstream?.max_minetest_version ? { max_minetest_version: p.max_minetest_version || matchedUpstream?.max_minetest_version } : {}),
      tags: combinedTags.length > 0 ? combinedTags : [p.type || 'mod'],
      ...(parsedBadgeTags.length > 0 ? { badge_tags: parsedBadgeTags } : {}),
      dependencies: parsedDeps.length > 0 ? parsedDeps : matchedUpstream?.dependencies,
      optional_dependencies: parsedOptDeps.length > 0 ? parsedOptDeps : matchedUpstream?.optional_dependencies,
      daily_downloads: itemDailyDl,
      weekly_downloads: itemWeeklyDl,
      weekly_views: velocity.get(canonicalKey)?.weekViews ?? velocity.get(d1Key)?.weekViews,
      conversion_rate: itemConvRate,
      dependency_ratio:
        (velocity.get(canonicalKey)?.dependencyRatio ?? velocity.get(d1Key)?.dependencyRatio) || undefined,
      rating_checked: Boolean(effectiveReviewThreadCounts || d1StarAvg > 0),
      favorites_count: itemFavCount,
      url: `/api/packages/${canonicalAuthor}/${canonicalName}/`,
      source: isGitSource ? 'git' : 'official',
      sources
    });
  }

  if (cdbDownloadBackfillCandidates.length > 0) {
    cdbDownloadBackfillCandidates.sort(
      (a, b) =>
        b.priority - a.priority ||
        b.relDelta - a.relDelta ||
        b.absDelta - a.absDelta
    );
    for (const cand of cdbDownloadBackfillCandidates.slice(0, 25)) {
      dualSourceBackfillStmts.push(cand.stmt);
    }
  }

  const sharedEdgeRatings = isBootBundle
    ? await readSharedEdgeRatingsMap().catch(() => ({} as Record<string, SharedEdgeRatingEntry>))
    : ({} as Record<string, SharedEdgeRatingEntry>);

  // 5. Append Upstream ContentDB packages (including any newly approved items in `recentUpstreamList` not yet in the 30-min `/packages/?fmt=vcs` cache)
  const combinedUpstreamList =
    isBootBundle && Array.isArray(recentUpstreamList) && recentUpstreamList.length > 0 && recentUpstreamList.length <= 100
      ? [...upstreamList, ...recentUpstreamList]
      : upstreamList;
  for (const item of combinedUpstreamList) {
    if (!item || !item.author || !item.name) continue;
    const key = `${item.author}/${item.name}`.toLowerCase();
    if (blockedIds.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const d1StarAvg = d1Ratings.get(key);
    const sharedRating = sharedEdgeRatings[key];
    const upstreamRevCounts =
      parseNonZeroReviewThreadCounts(item.reviews) ||
      parseNonZeroReviewThreadCounts(item.review_thread_counts) ||
      sharedRating?.review_thread_counts;
    const cdbDl = Number(item.downloads || 0);
    const vel = velocity.get(key);
    const lhDl = lhDownloadsMap.get(key) || vel?.weekDl || 0;
    const favCnt = favoritesMap.get(key);
    const computedScore = computeCatalogStarRating(
      { ...item, review_thread_counts: upstreamRevCounts },
      d1StarAvg
    );
    const hasExplicitZeroUpstreamReviews =
      !upstreamRevCounts &&
      !(d1StarAvg && d1StarAvg > 0) &&
      ((item.reviews &&
        Number(item.reviews.positive || 0) === 0 &&
        Number(item.reviews.neutral || 0) === 0 &&
        Number(item.reviews.negative || 0) === 0) ||
        (item.score_reviews !== undefined && Number(item.score_reviews) <= 0));
    const resolvedScore =
      computedScore > 0
        ? computedScore
        : (!hasExplicitZeroUpstreamReviews && sharedRating?.review_thread_counts ? (sharedRating?.score || 0) : 0);
    const sanitizedItemThumb = upgradeContentDbThumbnailUrl(item.thumbnail || item.thumbnail_url);
    const resolvedUpstreamBanner =
      selectSharpPackageBanner(
        undefined,
        item.screenshots,
        item.banner,
        item.banner_url,
        sanitizedItemThumb
      ) || sanitizedItemThumb;
    const upstreamAuthorMeta = resolveAuthorMeta(undefined, item.author);
    const upstreamFrecency = computeLuantiHubFrecencyMetrics({
      dailyDownloads: vel?.todayDl,
      weeklyDownloads: vel?.weekDl,
      luantihubDownloads: lhDl,
      conversionRate: vel?.conversionRate,
      score: resolvedScore,
      reviewThreadCounts: upstreamRevCounts,
      favoritesCount: favCnt,
      contentdbScore: Number(item.contentdb_score ?? item.score ?? 0),
      contentdbScoreDownloads: Number(item.score_downloads || 0),
      contentdbScoreReviews: Number(item.score_reviews || 0)
    });
    const upstreamItemTags = Array.from(
      new Set([
        ...parseJsonArray(item.tags),
        ...(requestedTagFilters.length > 0 && upstreamPath.includes('tag=') ? requestedTagFilters : [])
      ])
    ).filter(Boolean);
    merged.push({
      ...item,
      id: `${item.author}/${item.name}`,
      ...(upstreamItemTags.length > 0 ? { tags: upstreamItemTags } : {}),
      ...(upstreamAuthorMeta.author_display_name
        ? { author_display_name: upstreamAuthorMeta.author_display_name }
        : {}),
      ...(upstreamAuthorMeta.author_id ? { author_id: upstreamAuthorMeta.author_id } : {}),
      ...(sanitizedItemThumb ? { thumbnail: sanitizedItemThumb } : {}),
      ...(resolvedUpstreamBanner ? { banner: resolvedUpstreamBanner } : {}),
      ...(upstreamRevCounts ? { review_thread_counts: upstreamRevCounts, rating_checked: true } : {}),
      ...(d1StarAvg && d1StarAvg > 0 ? { review_score: d1StarAvg, rating_checked: true } : {}),
      score: resolvedScore,
      contentdb_score: Number(item.contentdb_score ?? item.score ?? 0),
      luantihub_score_downloads: upstreamFrecency.luantihub_score_downloads,
      contentdb_score_downloads: upstreamFrecency.contentdb_score_downloads,
      score_downloads: upstreamFrecency.score_downloads,
      score_reviews: upstreamFrecency.score_reviews,
      contentdb_downloads: cdbDl,
      luantihub_downloads: lhDl,
      downloads: cdbDl + lhDl,
      daily_downloads: vel?.todayDl,
      weekly_downloads: vel?.weekDl,
      weekly_views: vel?.weekViews,
      conversion_rate: vel?.conversionRate,
      dependency_ratio: vel?.dependencyRatio || undefined,
      favorites_count: favCnt,
      min_minetest_version: item.min_minetest_version || '5.0.0',
      provider: 'contentdb',
      source: 'official',
      sources: ['official']
    });
  }

  // Compute reverse-dependency counts across the catalog for dependency-aware Home/Top 10 prioritization
  if (isBootBundle) {
    const reverseDepCountMap = buildReverseDependencyCountMap(merged);
    for (const pkg of merged) {
      const revCnt = reverseDepCountMap.get(String(pkg.name || '').trim().toLowerCase()) || 0;
      if (revCnt > 0) {
        pkg.reverse_dep_count = revCnt;
      }
      const lowerKey = String(pkg.id || '').toLowerCase();
      const sharedEntry = sharedEdgeRatings[lowerKey];
      if (sharedEntry) {
        if (sharedEntry.checked && sharedEntry.score === 0 && !pkg.review_thread_counts && !d1Ratings.get(lowerKey)) {
          pkg.score = 0;
          pkg.rating_checked = true;
        } else if (!(pkg.score > 0) && sharedEntry.score > 0 && (sharedEntry.review_thread_counts || pkg.review_thread_counts)) {
          pkg.score = sharedEntry.score;
        }
        if (!pkg.review_thread_counts && sharedEntry.review_thread_counts) {
          pkg.review_thread_counts = sharedEntry.review_thread_counts;
          pkg.rating_checked = true;
        }
      }
    }
  }

  // Promote Top 10 trending packages as featured for in-game Luanti Content tab (renders gold star badge in dlg_contentdb.lua:355)
  let top10Week = buildTop10FromCatalog(merged, velocity, favoritesMap, 'week');
  let top10Today = buildTop10FromCatalog(merged, velocity, favoritesMap, 'today');
  const featuredIds = new Set<string>(
    [...top10Today.slice(0, 5), ...top10Week.slice(0, 10)].map(p => String(p.id || '').toLowerCase())
  );
  for (const pkg of merged) {
    if (featuredIds.has(String(pkg.id || '').toLowerCase())) {
      pkg.featured = true;
    }
  }

  let responsePayload: any = merged;
  if (isBootBundle) {
    const tags = Array.isArray(rawTags) && rawTags.length > 0 ? rawTags : DEFAULT_CONTENTDB_TAGS;
    const { packages: mergedWithInitialPromoStamps, effectiveDelta: promoDelta } =
      await syncAndOverlayCatalogWithPromosAndJam({
        packagesList: merged,
        activePromos: activePromotions,
        db: env.DB,
        noCache,
        upstreamCatalog: combinedUpstreamList,
        blockedIds,
        lhDownloadsMap,
        appendMissingItems: false
      });
    if (mergedWithInitialPromoStamps !== merged) {
      merged.length = 0;
      merged.push(...mergedWithInitialPromoStamps);
    }

    // Pre-hydrate licenses, tags, Git screenshots & ContentDB downloads on the server for top carousel & Git Community packages (cached in Cloudflare Edge Cache)
    const d1ById = new Map<string, any>();
    for (const row of d1List) {
      if (row?.id) {
        d1ById.set(String(row.id).toLowerCase(), row);
      }
    }

    const recentUpstreamRankById = new Map<string, number>();
    if (Array.isArray(recentUpstreamList) && recentUpstreamList.length <= 100) {
      recentUpstreamList.slice(0, 24).forEach((item: any, idx: number) => {
        if (item?.author && item?.name) {
          recentUpstreamRankById.set(`${item.author}/${item.name}`.toLowerCase(), idx);
        }
      });
    }
    const recentUpstreamMerged = merged
      .filter(p => p?.id && recentUpstreamRankById.has(String(p.id).toLowerCase()) && !isPackageDeprecated(p))
      .sort(
        (a, b) =>
          (recentUpstreamRankById.get(String(a.id).toLowerCase()) ?? 999) -
          (recentUpstreamRankById.get(String(b.id).toLowerCase()) ?? 999)
      );

    const carouselPool: any[] = [];
    const pushPool = (items: any[]) => {
      for (const it of items) {
        if (isPackageDeprecated(it)) continue;
        const needsGitScreenshotScan =
          Boolean(it?.sources?.includes('git')) &&
          (!it?.banner || it?.banner === 'logo.svg' || !isGitRepositoryAssetUrl(it?.banner));
        const needsOfficialFullResBanner =
          Boolean(it?.sources?.includes('official')) &&
          (!it?.banner || it?.banner === 'logo.svg' || isContentDbThumbnailUrl(it?.banner));
        const existingD1Row = d1ById.get(String(it?.id || '').toLowerCase());
        const needsUnsyncedGitLic =
          Boolean(it?.sources?.includes('git')) &&
          Boolean(it?.repo_url) &&
          Boolean(existingD1Row) &&
          !existingD1Row.metadata_synced_at &&
          Number(existingD1Row.license_override || 0) !== 1;
        if (
          it &&
          it.author &&
          it.name &&
          (!it.license ||
            !it.created_at ||
            needsUnsyncedGitLic ||
            (it.sources?.includes('official') &&
              (!(Number(it.contentdb_downloads || 0) > 0) || !it.review_thread_counts)) ||
            needsGitScreenshotScan ||
            needsOfficialFullResBanner) &&
          !carouselPool.some(x => x.id === it.id)
        ) {
          carouselPool.push(it);
        }
      }
    };
    const byDownloadsDesc = merged.toSorted(
      (a, b) =>
        (Number(b.downloads) || 0) * computeDependencyPrioritizationMultiplier(b) -
        (Number(a.downloads) || 0) * computeDependencyPrioritizationMultiplier(a)
    );
    pushPool(recentUpstreamMerged.slice(0, 12));
    if (promoDelta && Object.keys(promoDelta.tagMap || {}).length > 0) {
      const promoPkgKeys = new Set(Object.keys(promoDelta.tagMap));
      pushPool(merged.filter(p => promoPkgKeys.has(String(p.id || '').toLowerCase())).slice(0, 8));
    }
    pushPool(merged.filter(p => p.sources?.includes('git')));
    pushPool(top10Today);
    pushPool(top10Week);
    pushPool(byDownloadsDesc.filter(p => p.type === 'game').slice(0, 12));
    pushPool(byDownloadsDesc.filter(p => p.type === 'mod').slice(0, 12));
    pushPool(byDownloadsDesc.filter(p => p.type === 'txp').slice(0, 12));

    const batchToHydrate = carouselPool.slice(0, 20);
    if (batchToHydrate.length > 0) {
      let bootRepoScanBudget = 6;
      let bootReviewFetchBudget = 12;
      const bootHydrateStmts: any[] = [];
      const newEdgeRatings: Record<string, SharedEdgeRatingEntry> = {};
      await Promise.all(
        batchToHydrate.map(async (pkg) => {
          const lowerPkgKey = String(pkg.id || `${pkg.author}/${pkg.name}`).toLowerCase();
          const detail = pkg.sources?.includes('official')
            ? await fetchUpstreamJsonCached<any>(
                `/packages/${encodeURIComponent(pkg.contentdb_author || pkg.author)}/${encodeURIComponent(pkg.contentdb_name || pkg.name)}/`,
                3600
              ).catch(() => null)
            : null;
          if (!detail && !pkg.repo_url) return;
          const existingD1ForItem = d1ById.get(lowerPkgKey);
          const itemIsOverridden = Number(existingD1ForItem?.license_override || 0) === 1;
          let resolvedLic = detail?.license || detail?.media_license || pkg.license || '';
          let resolvedMediaLic = detail?.media_license || detail?.license || pkg.media_license || '';
          const detailTags = Array.isArray(detail?.tags)
            ? detail.tags.map((t: any) => (typeof t === 'string' ? t : t?.name || t?.title || '')).filter(Boolean)
            : [];
          if (resolvedLic && !pkg.sources?.includes('git')) {
            pkg.license = itemIsOverridden && existingD1ForItem?.license ? existingD1ForItem.license : resolvedLic;
            pkg.media_license = itemIsOverridden && existingD1ForItem?.media_license ? existingD1ForItem.media_license : resolvedMediaLic;
          } else if (resolvedLic && !pkg.license) {
            pkg.license = resolvedLic;
            pkg.media_license = resolvedMediaLic;
          }
          if (detail?.dev_state && !pkg.dev_state) {
            pkg.dev_state = detail.dev_state;
          }
          if (detail?.created_at || detail?.approved_at) {
            const normExisting = pkg.created_at ? normalizeUtcIsoTimestamp(pkg.created_at) : '';
            const normCreated = detail?.created_at ? normalizeUtcIsoTimestamp(detail.created_at) : '';
            const normApproved = detail?.approved_at ? normalizeUtcIsoTimestamp(detail.approved_at) : '';
            const candidates = [normApproved, normCreated, normExisting]
              .filter(Boolean)
              .map(iso => ({ iso, ms: Date.parse(iso) }))
              .filter(c => Number.isFinite(c.ms) && c.ms > 0);
            if (candidates.length > 0) {
              candidates.sort((a, b) => b.ms - a.ms);
              pkg.created_at = candidates[0].iso;
            } else if (!pkg.created_at) {
              pkg.created_at = normApproved || normCreated;
            }
          }
          if (detailTags.length > 0) {
            pkg.tags = Array.from(new Set([...(pkg.tags || []), ...detailTags])).filter(Boolean);
          }
          let parsedDetailRevCounts =
            parseNonZeroReviewThreadCounts(detail?.reviews) ||
            parseNonZeroReviewThreadCounts(pkg.review_thread_counts);
          let cdbRevList: any[] | null = null;
          if (
            !parsedDetailRevCounts &&
            pkg.sources?.includes('official') &&
            !sharedEdgeRatings[lowerPkgKey]?.checked &&
            bootReviewFetchBudget > 0
          ) {
            bootReviewFetchBudget--;
            cdbRevList = await fetchUpstreamJsonCached<any[]>(
              `/packages/${encodeURIComponent(pkg.contentdb_author || pkg.author)}/${encodeURIComponent(pkg.contentdb_name || pkg.name)}/reviews/`,
              3600
            ).catch(() => null);
            if (Array.isArray(cdbRevList)) {
              parsedDetailRevCounts = deriveReviewThreadCountsFromList(cdbRevList);
              pkg.rating_checked = true;
            }
          }
          if (parsedDetailRevCounts) {
            pkg.review_thread_counts = parsedDetailRevCounts;
            pkg.rating_checked = true;
          }
          const detailThumbSanitized = upgradeContentDbThumbnailUrl(detail?.thumbnail);
          if (detailThumbSanitized && (!pkg.thumbnail || pkg.thumbnail === 'logo.svg' || isDeadMirrorScreenshotUrl(pkg.thumbnail) || String(pkg.thumbnail).includes('/thumbnails/'))) {
            pkg.thumbnail = detailThumbSanitized;
          }
          if (Array.isArray(detail?.screenshots) && detail.screenshots.length > 0) {
            const mergedDetailShots = mergeScreenshotsPreferringGit(
              [pkg.banner, pkg.thumbnail, detailThumbSanitized],
              pkg.screenshots,
              detail.screenshots
            );
            if (mergedDetailShots.length > 0) {
              pkg.screenshots = mergedDetailShots;
              const firstCdbShot = mergedDetailShots.find(s => !isGitRepositoryAssetUrl(s));
              if (firstCdbShot && (!pkg.thumbnail || pkg.thumbnail === 'logo.svg' || String(pkg.thumbnail).includes('/thumbnails/'))) {
                pkg.thumbnail = formatContentDbCdnUrl(firstCdbShot, 'tile') || pkg.thumbnail;
              }
              const preferredGitExisting = isGitRepositoryAssetUrl(pkg.banner) ? pkg.banner : undefined;
              pkg.banner =
                selectSharpPackageBanner(
                  preferredGitExisting,
                  mergedDetailShots,
                  pkg.banner,
                  detailThumbSanitized,
                  pkg.thumbnail
                ) || mergedDetailShots[0];
            }
          } else {
            const preferredGitExisting = isGitRepositoryAssetUrl(pkg.banner) ? pkg.banner : undefined;
            pkg.banner =
              selectSharpPackageBanner(
                preferredGitExisting,
                pkg.screenshots,
                pkg.banner,
                detailThumbSanitized,
                pkg.thumbnail
              ) || pkg.banner;
          }
          const d1PkgRating = d1Ratings.get(lowerPkgKey);
          const hydratedScore = computeCatalogStarRating(
            {
              ...detail,
              review_thread_counts: pkg.review_thread_counts,
              reviews_list: cdbRevList,
              score: pkg.review_thread_counts ? pkg.score : undefined
            },
            d1PkgRating
          );
          if (hydratedScore > 0) {
            pkg.score = hydratedScore;
          } else if (
            Array.isArray(cdbRevList) &&
            cdbRevList.length === 0 &&
            !pkg.review_thread_counts &&
            !(d1PkgRating && d1PkgRating > 0)
          ) {
            pkg.score = 0;
          }
          if (pkg.score > 0 || pkg.review_thread_counts || pkg.rating_checked) {
            newEdgeRatings[lowerPkgKey] = {
              score: pkg.score || 0,
              ...(pkg.review_thread_counts ? { review_thread_counts: pkg.review_thread_counts } : {}),
              checked: true
            };
          }
          if (typeof detail?.downloads === 'number' && detail.downloads > 0) {
            const recBootHydrateDl = reconcilePackageDownloadCounts({
              contentdbDownloads: Math.max(Number(pkg.contentdb_downloads || 0), detail.downloads),
              luantihubDownloads: Number(pkg.luantihub_downloads || 0),
              reportedTotalDownloads: Number(pkg.downloads || 0),
              hasContentDbSource: true,
              isPureGitOnly: false
            });
            pkg.contentdb_downloads = recBootHydrateDl.contentdbDownloads;
            pkg.luantihub_downloads = recBootHydrateDl.luantihubDownloads;
            pkg.downloads = recBootHydrateDl.downloads;
          }
          const candidateRepo = pkg.repo_url || detail?.repo || detail?.repo_url || '';
          if (candidateRepo && !pkg.repo_url) {
            pkg.repo_url = candidateRepo;
          }
          let rawVideoUrl = detail?.video_url || pkg.video_url;
          const isGitPkg = Boolean(pkg.sources?.includes('git'));
          const needsGitAssetCheck =
            isGitPkg && (!pkg.banner || pkg.banner === 'logo.svg' || !isGitRepositoryAssetUrl(pkg.banner));
          const needsGameJam2026Scan =
            String(pkg.type || '').toLowerCase() === 'game' &&
            Boolean(candidateRepo) &&
            !(Array.isArray(pkg.tags) && pkg.tags.some((t: string) => String(t).toLowerCase() === 'jam_game_2026'));
          const needsGitLicRefresh =
            isGitPkg &&
            Boolean(existingD1ForItem) &&
            !existingD1ForItem.metadata_synced_at &&
            !itemIsOverridden;
          let gitScanVerifiedForLic = false;
          if ((!rawVideoUrl || needsGitAssetCheck || needsGameJam2026Scan || needsGitLicRefresh) && candidateRepo && bootRepoScanBudget > 0) {
            bootRepoScanBudget--;
            const gitScan = await scanGitRepoMetadataCached(
              pkg.author,
              pkg.name,
              pkg.type || 'mod',
              candidateRepo,
              existingD1ForItem?.latest_commit_sha ? 86400 : 21600,
              existingD1ForItem?.latest_commit_sha ? { commitSha: existingD1ForItem.latest_commit_sha } : undefined
            ).catch(() => null);
            if (gitScan?.gitRepoStatus === 'verified') {
              gitScanVerifiedForLic = true;
              if (!itemIsOverridden && gitScan.license) {
                resolvedLic = gitScan.license;
                pkg.license = gitScan.license;
              }
              if (!itemIsOverridden && gitScan.mediaLicense) {
                resolvedMediaLic = gitScan.mediaLicense;
                pkg.media_license = gitScan.mediaLicense;
              }
            }
            if (gitScan?.cdbMeta?.video_url) {
              rawVideoUrl = gitScan.cdbMeta.video_url;
            }
            if (gitScan?.jam2026Tags && gitScan.jam2026Tags.length > 0) {
              pkg.tags = Array.from(
                new Set([...(Array.isArray(pkg.tags) ? pkg.tags : []), ...gitScan.jam2026Tags])
              ).filter(Boolean);
              pkg.badge_tags = parseBadgeTagsArray([
                ...(Array.isArray(pkg.badge_tags) ? pkg.badge_tags : []),
                'jam_game_2026'
              ]);
              if (env.DB) {
                const canonicalPkgId = pkg.id || `${pkg.author}/${pkg.name}`;
                for (const jt of gitScan.jam2026Tags) {
                  bootHydrateStmts.push(
                    env.DB.prepare(`
                      INSERT INTO promo_tag_packages (tag_name, package_id, updated_at)
                      VALUES (?, ?, CURRENT_TIMESTAMP)
                      ON CONFLICT(tag_name, package_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
                    `).bind(jt, canonicalPkgId)
                  );
                }
              }
            }
            if (gitScan?.screenshotUrl || (gitScan?.screenshots && gitScan.screenshots.length > 0)) {
              const mergedShots = mergeScreenshotsPreferringGit(
                [gitScan?.screenshotUrl, ...(gitScan?.screenshots || [])],
                pkg.screenshots,
                detail?.screenshots
              );
              const primaryGitShot = sanitizePackageImageUrl(gitScan?.screenshotUrl) || mergedShots[0];
              if (primaryGitShot) {
                if (!pkg.thumbnail || pkg.thumbnail === 'logo.svg' || isGitRepositoryAssetUrl(pkg.thumbnail)) {
                  pkg.thumbnail = detailThumbSanitized || primaryGitShot;
                }
                pkg.banner = primaryGitShot;
              }
              if (mergedShots.length > 0) {
                pkg.screenshots = mergedShots;
              }
            }
          }
          const resolvedVideo = extractEmbeddedVideo(
            rawVideoUrl,
            detail?.video_thumbnail_url || pkg.video_thumbnail_url,
            typeof detail?.long_description === 'string' ? detail.long_description : undefined
          );
          if (resolvedVideo.video_url && !pkg.video_url) {
            pkg.video_url = resolvedVideo.video_url;
          }
          if (resolvedVideo.video_thumbnail_url && !pkg.video_thumbnail_url) {
            pkg.video_thumbnail_url = resolvedVideo.video_thumbnail_url;
          }

          // Only backfill D1 if this package already exists in D1 AND a previously missing field was discovered
          const existingD1 = d1ById.get(String(pkg.id || '').toLowerCase());
          if (env.DB && existingD1) {
            const existingValidRevCounts = parseNonZeroReviewThreadCounts(existingD1.review_thread_counts);
            const canUpdateD1Lic =
              !itemIsOverridden &&
              Boolean(resolvedLic) &&
              (resolvedLic !== existingD1.license || gitScanVerifiedForLic);
            const newLic = canUpdateD1Lic ? resolvedLic : null;
            const newMediaLic =
              !itemIsOverridden &&
              Boolean(resolvedMediaLic) &&
              (resolvedMediaLic !== existingD1.media_license || gitScanVerifiedForLic)
                ? resolvedMediaLic
                : null;
            const newVid = !existingD1.video_url && pkg.video_url ? pkg.video_url : null;
            const newRevCounts = !existingValidRevCounts && pkg.review_thread_counts
              ? JSON.stringify(pkg.review_thread_counts)
              : null;
            const newScore =
              !(Number(existingD1.score) >= 1 && Number(existingD1.score) <= 5) &&
              typeof pkg.score === 'number' &&
              pkg.score >= 1 &&
              pkg.score <= 5
                ? pkg.score
                : null;
            const isEphemeralD1Img = (val?: string | null): boolean => {
              const s = String(val || '');
              return s.includes('jam.greenxenith.com') || s.includes('/api/brews/') || (s.includes('proxy_image=') && s.includes('minetest.land'));
            };
            const newShot =
              (!sanitizePackageImageUrl(existingD1.banner_url) ||
                isEphemeralD1Img(existingD1.banner_url) ||
                (isContentDbThumbnailUrl(existingD1.banner_url) && !isContentDbThumbnailUrl(pkg.banner)) ||
                (!isGitRepositoryAssetUrl(existingD1.banner_url) && isGitRepositoryAssetUrl(pkg.banner))) &&
              sanitizePackageImageUrl(pkg.banner)
                ? sanitizePackageImageUrl(pkg.banner)!
                : null;
            const newThumb =
              (!sanitizePackageImageUrl(existingD1.thumbnail_url) ||
                isEphemeralD1Img(existingD1.thumbnail_url) ||
                String(existingD1.thumbnail_url || '').includes('/thumbnails/')) &&
              sanitizePackageImageUrl(pkg.thumbnail)
                ? sanitizePackageImageUrl(pkg.thumbnail)!
                : null;
            if (
              (newLic || newMediaLic || gitScanVerifiedForLic || newVid || newShot || newThumb || newRevCounts || newScore !== null) &&
              claimD1BackfillSlot(String(existingD1.id), `boot:${newLic || ''}|${newVid || ''}|${newShot || ''}|${newScore ?? ''}`)
            ) {
              bootHydrateStmts.push(
                env.DB.prepare(`
                  UPDATE packages
                  SET thumbnail_url = CASE
                        WHEN COALESCE(thumbnail_url, '') = '' OR thumbnail_url = 'logo.svg' OR thumbnail_url LIKE '%/storage/screenshots/%' OR thumbnail_url LIKE '%/shot-0.png' OR thumbnail_url LIKE '%/thumbnails/%' OR thumbnail_url LIKE '%jam.greenxenith.com%' OR thumbnail_url LIKE '%/api/brews/%' OR (thumbnail_url LIKE '%proxy_image=%' AND thumbnail_url LIKE '%minetest.land%') THEN COALESCE(?, thumbnail_url)
                        ELSE thumbnail_url
                      END,
                      banner_url = CASE
                        WHEN COALESCE(banner_url, '') = '' OR banner_url = 'logo.svg' OR banner_url LIKE '%/storage/screenshots/%' OR banner_url LIKE '%/shot-0.png' OR banner_url LIKE '%/thumbnails/%' OR banner_url LIKE '%jam.greenxenith.com%' OR banner_url LIKE '%/api/brews/%' OR (banner_url LIKE '%proxy_image=%' AND banner_url LIKE '%minetest.land%') THEN COALESCE(?, banner_url)
                        ELSE COALESCE(?, banner_url)
                      END,
                      screenshots = CASE
                        WHEN COALESCE(screenshots, '') = '' OR screenshots LIKE '%/storage/screenshots/%' OR screenshots LIKE '%jam.greenxenith.com%' OR screenshots LIKE '%/api/brews/%' OR (screenshots LIKE '%proxy_image=%' AND screenshots LIKE '%minetest.land%') THEN COALESCE(?, screenshots)
                        ELSE COALESCE(screenshots, ?)
                      END,
                      license = CASE WHEN COALESCE(license_override, 0) = 1 THEN license ELSE COALESCE(?, license) END,
                      media_license = CASE WHEN COALESCE(license_override, 0) = 1 THEN media_license ELSE COALESCE(?, media_license) END,
                      video_url = COALESCE(video_url, ?),
                      video_thumbnail_url = COALESCE(video_thumbnail_url, ?),
                      review_thread_counts = CASE
                        WHEN COALESCE(review_thread_counts, '') = '' OR review_thread_counts = '{"positive":0,"neutral":0,"negative":0}' THEN COALESCE(?, review_thread_counts)
                        ELSE review_thread_counts
                      END,
                      score = CASE WHEN ? IS NOT NULL THEN ? ELSE score END,
                      metadata_synced_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE metadata_synced_at END
                  WHERE id = ?
                `).bind(
                  sanitizePackageImageUrl(pkg.thumbnail) || newShot,
                  newShot,
                  newShot,
                  Array.isArray(pkg.screenshots) && pkg.screenshots.length > 0 ? JSON.stringify(pkg.screenshots) : null,
                  Array.isArray(pkg.screenshots) && pkg.screenshots.length > 0 ? JSON.stringify(pkg.screenshots) : null,
                  newLic,
                  newMediaLic,
                  newVid,
                  pkg.video_thumbnail_url || null,
                  newRevCounts,
                  newScore,
                  newScore,
                  gitScanVerifiedForLic || newLic ? 1 : 0,
                  existingD1.id
                )
              );
            }
          }
        })
      );
      if (Object.keys(newEdgeRatings).length > 0) {
        await mergeSharedEdgeRatingsMap(newEdgeRatings).catch(() => {});
      }
      const combinedBatchStmts = [
        ...bootHydrateStmts,
        ...dualSourceBackfillStmts.splice(0)
      ];
      if (env.DB && combinedBatchStmts.length > 0) {
        const execBootBatch = async () => {
          if (typeof env.DB.batch === 'function') {
            await env.DB.batch(combinedBatchStmts);
          } else {
            for (const stmt of combinedBatchStmts) {
              await stmt.run();
            }
          }
        };
        await runWithD1ColumnFallback(env.DB, execBootBatch).catch(() => {});
      }

      // Sync pre-hydrated fields (sharp banner, screenshots, license, score, review_thread_counts) into top10Today & top10Week
      const mergedByLowerId = new Map<string, any>();
      for (const p of merged) {
        if (p?.id) mergedByLowerId.set(String(p.id).toLowerCase(), p);
      }
      const syncPreHydratedToTop10 = (list: any[]) =>
        list.map(item => {
          const updated = item?.id ? mergedByLowerId.get(String(item.id).toLowerCase()) : undefined;
          return updated ? { ...item, ...updated } : item;
        });
      top10Today = syncPreHydratedToTop10(top10Today);
      top10Week = syncPreHydratedToTop10(top10Week);
    }

    // Re-apply promotional & Jam 2026 delta AFTER `batchToHydrate` populated `repo_url` and `detailTags` on `carouselPool`
    if (promoDelta) {
      const mergedPostHydratePromo = overlayPromotionRowDeltaOnCatalog(
        merged,
        promoDelta,
        blockedIds,
        lhDownloadsMap,
        true
      );
      if (mergedPostHydratePromo !== merged) {
        merged.length = 0;
        merged.push(...mergedPostHydratePromo);
      }
      const recentPostHydratePromo = overlayPromotionRowDeltaOnCatalog(
        recentUpstreamMerged,
        promoDelta,
        blockedIds,
        lhDownloadsMap,
        false
      );
      if (recentPostHydratePromo !== recentUpstreamMerged) {
        recentUpstreamMerged.length = 0;
        recentUpstreamMerged.push(...recentPostHydratePromo);
      }
    }

    // Build Recently Added list (up to 24 active non-deprecated packages across Git + ContentDB) with live approval timestamp tracking.
    const rawRecentlyAdded = await applyApprovalTrackingAndBuildRecentlyAdded(
      recentUpstreamMerged,
      merged,
      recentUpstreamRankById,
      !noCache
    );
    const recentlyAdded = promoDelta
      ? overlayPromotionRowDeltaOnCatalog(rawRecentlyAdded, promoDelta, blockedIds, lhDownloadsMap, false)
      : rawRecentlyAdded;
    const finalMergedPackages = overlayRecentlyAddedOnPackages(merged, recentlyAdded);
    if (!noCache && !q && types.length === 0 && !author && recentlyAdded.length > 0) {
      await writeEdgeCacheJson('/__api_boot_recently_added_v2', recentlyAdded, 300).catch(() => {});
    }

    responsePayload = {
      packages: finalMergedPackages,
      tags,
      top10Week,
      top10Today,
      recentlyAdded,
      ...(Array.isArray(activePromotions) ? { promotions: activePromotions } : {}),
      latestBlogPost: latestBlogPost || null,
      recentReviews: enrichRecentReviewsWithCatalog(
        Array.isArray(recentReviews) ? recentReviews : [],
        finalMergedPackages
      )
    };

    if (!noCache && !q && types.length === 0 && !author && Array.isArray(activePromotions)) {
      await writeEdgeCacheJson(bootEdgeCacheKey, responsePayload, 300, 600);
    }
  } else {
    const knownPromos = await resolveActivePromosWithDbFallback(env.DB);
    let activePromosForSync: any[] | null = knownPromos;
    if (requestedTagFilters.length > 0) {
      const VALID_PROMO_TAG_SLUG = /^[a-z0-9_-]{1,32}$/i;
      const knownPromoTags = new Set<string>();
      for (const promo of knownPromos) {
        const pTags = Array.isArray(promo?.row_filter_tags)
          ? promo.row_filter_tags
          : parseJsonArray(promo?.row_filter_tags);
        for (const pt of pTags) {
          if (pt) knownPromoTags.add(String(pt).trim().toLowerCase());
        }
      }
      const eligibleSyncTags = requestedTagFilters.filter((t) => {
        const lower = String(t || '').trim().toLowerCase();
        return VALID_PROMO_TAG_SLUG.test(lower) && (isJam2026Tag(lower) || knownPromoTags.has(lower));
      });
      activePromosForSync =
        eligibleSyncTags.length > 0
          ? eligibleSyncTags.map((t) => ({ row_enabled: true, row_filter_tags: [t] }))
          : knownPromos;
    }

    const { packages: mergedWithClientPromos } = await syncAndOverlayCatalogWithPromosAndJam({
      packagesList: merged,
      activePromos: activePromosForSync,
      db: env.DB,
      noCache,
      upstreamCatalog: combinedUpstreamList,
      blockedIds,
      lhDownloadsMap,
      appendMissingItems: true
    });
    if (mergedWithClientPromos !== merged) {
      merged.length = 0;
      merged.push(...mergedWithClientPromos);
    }

    // Compact ContentDB-compatible payload for in-game Luanti C++ client (`contentdb.lua` / `dlg_contentdb.lua`)
    const baseCat = buildInGameClientBaseCatalog(merged);
    const inGameTtl = upstreamList.length > 0 || q || author ? 300 : 15;
    if (!noCache && catalogEdgeCacheKey) {
      await writeEdgeCacheJson(
        catalogEdgeCacheKey,
        baseCat.isFullWebArray ? baseCat.items : { __lhBaseSlim: baseCat.items },
        inGameTtl
      );
    }
    responsePayload = baseCat.isFullWebArray
      ? baseCat.items
      : finalizeInGameClientCatalogPayload(baseCat.items, await clientVersionUpdatesPromise, requestedFmt);
    await persistFinalizedInGamePayload(responsePayload, 'HIT-EDGE', inGameTtl);
  }

  if (env.DB && dualSourceBackfillStmts.length > 0) {
    const pendingBackfills = dualSourceBackfillStmts.splice(0);
    if (typeof env.DB.batch === 'function') {
      await env.DB.batch(pendingBackfills).catch(() => {});
    } else {
      for (const stmt of pendingBackfills) {
        await stmt.run().catch(() => {});
      }
    }
  }

  const missHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': !noCache
      ? (isBootBundle
          ? 'public, max-age=60, s-maxage=180, stale-while-revalidate=300'
          : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600')
      : 'no-cache, no-store, must-revalidate',
    'X-LuantiHub-Cache': !noCache ? 'MISS-EDGE' : 'BYPASS'
  };
  if (isBootBundle && !noCache) {
    return buildBootBundleResponse(responsePayload, request, missHeaders);
  }
  return new Response(JSON.stringify(responsePayload), { headers: missHeaders });
}

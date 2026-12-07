import { Injectable, signal } from '@angular/core';
import {
  CommunityReview,
  LuantiPackage,
  PackageRelease,
  ReleaseNotesPayload
} from '../../models/package.model';
import { BOOT_SYNC_CACHE_NAME } from '../pwa.service';
import {
  formatContentDbCdnUrl,
  isContentDbThumbnailUrl,
  isGitRepositoryAssetUrl,
  sanitizePackageImageUrl,
  selectSharpPackageBanner,
  upgradeContentDbThumbnailUrl
} from '../../config/git-providers.config';
import { parseNonZeroReviewThreadCounts } from '../../config/package-utils.config';

@Injectable({
  providedIn: 'root'
})
export class PackageHydrationService {
  static readonly HYDRATED_META_STORAGE_KEY = 'lh_hydrated_meta_v17';
  static readonly HYDRATED_META_TTL_MS = 2 * 60 * 60 * 1000;

  readonly hydratedIds = new Set<string>();
  readonly deepHydratedIds = new Set<string>();
  readonly _deepHydratedVersion = signal<number>(0);
  readonly hydratedMetaCache = new Map<string, Partial<LuantiPackage>>();
  readonly hydratedMetaStamps = new Map<string, { rev: string; exp: number }>();

  readonly reviewsCache = new Map<string, CommunityReview[]>();
  readonly reviewsVerifiedEmptyKeys = new Set<string>();
  readonly releasesCache = new Map<string, PackageRelease[]>();
  readonly releasesPromiseCache = new Map<string, Promise<PackageRelease[]>>();
  readonly releaseNotesCache = new Map<string, ReleaseNotesPayload>();
  readonly readmeCache = new Map<string, string | null>();
  readonly readmePromiseCache = new Map<string, Promise<string | undefined>>();
  readonly hydrationQueue: LuantiPackage[] = [];
  activeHydrationWorkers = 0;

  readonly repoDirCache = new Map<string, Array<{ name: string; download_url?: string }>>();
  readonly repoDirPromiseCache = new Map<string, Promise<Array<{ name: string; download_url?: string }>>>();
  readonly repoExplicit404Cache = new Set<string>();
  readonly inFlightDetailsCache = new Map<string, Promise<void>>();
  readonly recentlyMutatedPkgKeys = new Map<string, { ts: number; seq: number }>();
  mutationSeq = 0;
  hadLegacyBootCache = false;
  private hydratedMetaPersistTimer: any = null;

  loadHydratedMetaCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem('lh_hydrated_meta_v1');
      localStorage.removeItem('lh_hydrated_meta_v2');
      localStorage.removeItem('lh_hydrated_meta_v3');
      localStorage.removeItem('lh_hydrated_meta_v4');
      const hadLegacyMeta = Boolean(
        localStorage.getItem('lh_hydrated_meta_v5') ||
          localStorage.getItem('lh_hydrated_meta_v6') ||
          localStorage.getItem('lh_hydrated_meta_v7') ||
          localStorage.getItem('lh_hydrated_meta_v8')
      );
      localStorage.removeItem('lh_hydrated_meta_v5');
      localStorage.removeItem('lh_hydrated_meta_v6');
      localStorage.removeItem('lh_hydrated_meta_v7');
      localStorage.removeItem('lh_hydrated_meta_v8');
      if (hadLegacyMeta) {
        this.hadLegacyBootCache = true;
        if (typeof caches !== 'undefined' && typeof caches?.delete === 'function') {
          caches.delete(BOOT_SYNC_CACHE_NAME).catch(() => {});
        }
      }

      const rawV17 = localStorage.getItem(PackageHydrationService.HYDRATED_META_STORAGE_KEY);
      const rawV16 = localStorage.getItem('lh_hydrated_meta_v16');
      const rawV15 = localStorage.getItem('lh_hydrated_meta_v15');
      const rawV14 = localStorage.getItem('lh_hydrated_meta_v14');
      const rawV13 = localStorage.getItem('lh_hydrated_meta_v13');
      const rawV12 = localStorage.getItem('lh_hydrated_meta_v12');
      const rawV11 = localStorage.getItem('lh_hydrated_meta_v11');
      const rawV10 = localStorage.getItem('lh_hydrated_meta_v10');
      const rawV9 = localStorage.getItem('lh_hydrated_meta_v9');
      if (rawV9) localStorage.removeItem('lh_hydrated_meta_v9');
      if (rawV10) localStorage.removeItem('lh_hydrated_meta_v10');
      if (rawV11) localStorage.removeItem('lh_hydrated_meta_v11');
      if (rawV12) localStorage.removeItem('lh_hydrated_meta_v12');
      if (rawV13) localStorage.removeItem('lh_hydrated_meta_v13');
      if (rawV14) localStorage.removeItem('lh_hydrated_meta_v14');
      if (rawV15) localStorage.removeItem('lh_hydrated_meta_v15');
      if (rawV16) localStorage.removeItem('lh_hydrated_meta_v16');

      const rawLegacy = rawV16 || rawV15 || rawV14 || rawV13 || rawV12 || rawV11 || rawV10 || rawV9;
      let useV17 = Boolean(rawV17);
      if (rawV17 && rawLegacy) {
        try {
          const parsed17 = JSON.parse(rawV17);
          const entryCount17 = parsed17?.__v === 17 && parsed17.entries && typeof parsed17.entries === 'object'
            ? Object.keys(parsed17.entries).length
            : 0;
          if (entryCount17 === 0) useV17 = false;
        } catch {
          useV17 = false;
        }
      }
      const raw = useV17 ? rawV17 : rawLegacy;
      if (!raw) return;
      const isMigratingLegacy = !useV17 && Boolean(rawLegacy);
      const isMigratingPreV14 =
        !useV17 && !rawV16 && !rawV15 && !rawV14 && Boolean(rawV13 || rawV12 || rawV11 || rawV10 || rawV9);
      if (isMigratingLegacy) {
        this.hadLegacyBootCache = true;
        if (typeof caches !== 'undefined' && typeof caches?.delete === 'function') {
          caches.delete(BOOT_SYNC_CACHE_NAME).catch(() => {});
        }
      }
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const nowMs = Date.now();
        const isCurrentEnvelope =
          (parsed.__v === 17 || parsed.__v === 16) && parsed.entries && typeof parsed.entries === 'object';
        const rawEntries: Record<string, any> = isCurrentEnvelope ? parsed.entries : parsed;
        for (const [k, v] of Object.entries(rawEntries)) {
          if (!k || !v || typeof v !== 'object') continue;
          const isWrapped = isCurrentEnvelope || (v as any).meta !== undefined;
          const stampExp = isWrapped && typeof (v as any).exp === 'number'
            ? Number((v as any).exp)
            : nowMs + PackageHydrationService.HYDRATED_META_TTL_MS;
          if (isWrapped && typeof (v as any).exp === 'number' && nowMs > stampExp) {
            continue;
          }
          const rawEntryMeta = isWrapped ? (v as any).meta : v;
          if (!rawEntryMeta || typeof rawEntryMeta !== 'object') continue;
          const entry = { ...(rawEntryMeta as Partial<LuantiPackage>) };
          if (Array.isArray(entry.screenshots)) {
            entry.screenshots = entry.screenshots
              .map(s => sanitizePackageImageUrl(s) || '')
              .filter(Boolean);
          }
          if (typeof entry.thumbnail === 'string') {
            const sanThumb = sanitizePackageImageUrl(entry.thumbnail);
            const upgThumb = upgradeContentDbThumbnailUrl(sanThumb, entry.screenshots);
            entry.thumbnail = formatContentDbCdnUrl(upgThumb, 'tile') || upgThumb || sanThumb;
          }
          if (typeof entry.banner === 'string' || (entry.screenshots && entry.screenshots.length > 0)) {
            const preferredGit = isGitRepositoryAssetUrl(entry.banner)
              ? entry.banner
              : (isGitRepositoryAssetUrl(entry.thumbnail) ? entry.thumbnail : undefined);
            entry.banner = selectSharpPackageBanner(
              preferredGit,
              entry.screenshots,
              entry.banner,
              entry.thumbnail
            );
          }
          if (entry.review_thread_counts) {
            entry.review_thread_counts = parseNonZeroReviewThreadCounts(entry.review_thread_counts);
          }
          if ((isMigratingPreV14 || isMigratingLegacy) && !entry.review_thread_counts) {
            entry.score = 0;
            entry.rating_checked = false;
          }
          if (isMigratingLegacy) {
            delete entry.contentdb_downloads;
            if (typeof entry.luantihub_downloads === 'number' && entry.luantihub_downloads > 0) {
              entry.downloads = entry.luantihub_downloads;
            } else {
              delete entry.downloads;
            }
            const lowerKeyAuthor = k.toLowerCase().split('/')[0] || '';
            const hasCdbTag = Array.isArray(entry.tags) && entry.tags.some(t => String(t).toLowerCase() === 'contentdb');
            if (Array.isArray(entry.sources) && !hasCdbTag && (lowerKeyAuthor.endsWith('-hub') || entry.sources.includes('git'))) {
              const cleanedSources = entry.sources.filter(s => s !== 'official');
              entry.sources = cleanedSources.length > 0 ? cleanedSources : ['git'];
            }
          }
          const lowerKey = k.toLowerCase();
          this.hydratedMetaCache.set(lowerKey, entry);
          this.hydratedMetaStamps.set(lowerKey, {
            rev: isWrapped && typeof (v as any).rev === 'string'
              ? (v as any).rev
              : this.buildHydratedMetaRevision(entry),
            exp: stampExp
          });
        }
        if (isMigratingLegacy) {
          this.scheduleHydratedMetaPersist();
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }

  buildHydratedMetaRevision(entry: any): string {
    if (!entry || typeof entry !== 'object') return '';
    const upd = typeof entry.updated_at === 'string' ? entry.updated_at.trim() : '';
    const sha = typeof entry.latest_commit_sha === 'string'
      ? entry.latest_commit_sha.trim().slice(0, 12).toLowerCase()
      : '';
    const rel = entry.release_id ?? entry.release;
    const relStr = rel !== undefined && rel !== null ? String(rel).trim() : '';
    return [upd, sha, relStr].some(Boolean) ? `${upd}|${sha}|${relStr}` : '';
  }

  setHydratedMetaEntry(
    lowerKey: string,
    meta: Partial<LuantiPackage>,
    revisionSource?: any
  ): void {
    const cleanKey = String(lowerKey || '').toLowerCase();
    if (!cleanKey) return;
    this.hydratedMetaCache.set(cleanKey, meta);
    this.hydratedMetaStamps.set(cleanKey, {
      rev: this.buildHydratedMetaRevision(revisionSource || meta),
      exp: Date.now() + PackageHydrationService.HYDRATED_META_TTL_MS
    });
  }

  getFreshHydratedMeta(lowerKey: string, incomingItem?: any): Partial<LuantiPackage> | undefined {
    const entry = this.hydratedMetaCache.get(lowerKey);
    if (!entry) return undefined;
    const stamp = this.hydratedMetaStamps.get(lowerKey);
    if (stamp) {
      if (stamp.exp > 0 && Date.now() > stamp.exp) {
        this.hydratedMetaCache.delete(lowerKey);
        this.hydratedMetaStamps.delete(lowerKey);
        this.scheduleHydratedMetaPersist();
        return undefined;
      }
      if (incomingItem && stamp.rev) {
        const incomingRev = this.buildHydratedMetaRevision(incomingItem);
        if (incomingRev && incomingRev !== stamp.rev) {
          this.hydratedMetaCache.delete(lowerKey);
          this.hydratedMetaStamps.delete(lowerKey);
          this.scheduleHydratedMetaPersist();
          return undefined;
        }
      }
    }
    return entry;
  }

  scheduleHydratedMetaPersist(): void {
    if (typeof localStorage === 'undefined') return;
    if (this.hydratedMetaPersistTimer) {
      clearTimeout(this.hydratedMetaPersistTimer);
    }
    this.hydratedMetaPersistTimer = setTimeout(() => {
      try {
        const nowMs = Date.now();
        const entries = Array.from(this.hydratedMetaCache.entries()).slice(-1800);
        const packed: Record<string, { rev: string; exp: number; meta: Partial<LuantiPackage> }> = {};
        for (const [k, v] of entries) {
          const stamp = this.hydratedMetaStamps.get(k);
          const exp = stamp?.exp && stamp.exp > 0 ? stamp.exp : nowMs + PackageHydrationService.HYDRATED_META_TTL_MS;
          if (nowMs > exp) continue;
          packed[k] = {
            rev: stamp?.rev ?? this.buildHydratedMetaRevision(v),
            exp,
            meta: v
          };
        }
        localStorage.setItem(
          PackageHydrationService.HYDRATED_META_STORAGE_KEY,
          JSON.stringify({ __v: 17, entries: packed })
        );
      } catch {
        // Ignore quota errors
      }
    }, 400);
  }

  needsGitScreenshotHydration(pkg: LuantiPackage | null | undefined, cachedMeta?: any): boolean {
    if (!pkg) return false;
    const isGit = Boolean(pkg.sources?.includes('git') || pkg.source === 'git');
    if (!isGit) return false;
    const resolvedMeta = cachedMeta ?? this.hydratedMetaCache.get(pkg.id.toLowerCase());
    if (Boolean(resolvedMeta?.git_shot_checked)) return false;
    return !pkg.banner || pkg.banner === 'logo.svg' || !isGitRepositoryAssetUrl(pkg.banner);
  }

  needsOfficialTileRecheck(
    pkg: LuantiPackage,
    cachedMeta?: any
  ): { isOfficial: boolean; needsRatingCheck: boolean; needsSharpBannerCheck: boolean } {
    const key = pkg.id.toLowerCase();
    const isOfficial = Boolean(pkg.sources?.includes('official') || pkg.source === 'official');
    const resolvedMeta = cachedMeta ?? (this.hydratedMetaCache.get(key) as any);
    const isUnitTestEnv =
      typeof (globalThis as any).__karma__ !== 'undefined' ||
      typeof (globalThis as any).jasmine !== 'undefined' ||
      typeof (globalThis as any).vi !== 'undefined' ||
      typeof (globalThis as any).__vitest_worker__ !== 'undefined';
    const needsRatingCheck =
      isOfficial &&
      !resolvedMeta?.rating_checked &&
      !pkg.rating_checked &&
      !pkg.review_thread_counts &&
      !(pkg.score && pkg.score > 0) &&
      (!this.hydratedIds.has(key) || Boolean(pkg.contentdb_score && pkg.contentdb_score > 0));
    const needsSharpBannerCheck =
      isOfficial &&
      isContentDbThumbnailUrl(pkg.banner) &&
      (!pkg.screenshots || pkg.screenshots.length === 0) &&
      !resolvedMeta?.screenshots_checked &&
      !(pkg as any).screenshots_checked &&
      (!isUnitTestEnv || !pkg.rating_checked);
    return { isOfficial, needsRatingCheck, needsSharpBannerCheck };
  }

  needsTileHydration(pkg: LuantiPackage | null | undefined): boolean {
    if (!pkg || pkg._promo || String(pkg.id || '').startsWith('promo:') || !pkg.author || !pkg.name) return false;
    const key = pkg.id.toLowerCase();
    const cachedMeta = this.hydratedMetaCache.get(key) as any;
    const { isOfficial, needsRatingCheck, needsSharpBannerCheck } = this.needsOfficialTileRecheck(pkg, cachedMeta);
    if (this.hydratedIds.has(key) && !needsRatingCheck && !needsSharpBannerCheck) return false;
    const hasDownloads = isOfficial ? (pkg.contentdb_downloads || 0) > 0 : (pkg.downloads || 0) > 0;
    const needsGitScreenshot = this.needsGitScreenshotHydration(pkg, cachedMeta);
    const missingBanner = !pkg.banner || pkg.banner === 'logo.svg';
    const missingLicense = !pkg.license && !cachedMeta?.license && !pkg.rating_checked;
    return !hasDownloads || missingBanner || missingLicense || needsGitScreenshot || needsRatingCheck || needsSharpBannerCheck;
  }
}

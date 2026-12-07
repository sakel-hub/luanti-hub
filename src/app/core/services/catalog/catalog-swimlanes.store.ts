import { Injectable, computed, inject, signal } from '@angular/core';
import {
  HeroPromotion,
  LuantiBlogPost,
  LuantiPackage,
  PackageSource,
  PromotionLocaleOverride,
  PromotionalPackageRow,
  PromoRowIcon,
  PromoRowSortOption,
  SortOption,
  ThemeIconName,
  isRegisteredGitCommunityPackage
} from '../../models/package.model';
import { SettingsService } from '../settings.service';
import { AuthService } from '../auth.service';
import { TranslationService } from '../../i18n/translation.service';
import { isPackageDeprecated } from '../../config/git-providers.config';
import {
  computeDependencyPrioritizationMultiplier,
  hasOrganicCodeTag,
  isApiOrLibraryPackage,
  isPrimarilyDependencyPackage
} from '../../config/package-utils.config';
import {
  CATEGORY_SWIMLANE_ROW_RULES,
  CategoryHubContext,
  CategorySwimlaneRowRule,
  RECOMMENDED_SWIMLANE_ID,
  countPackageTagMatches,
  getCategorySwimlaneRuleById,
  getCategorySwimlaneRuleByViewAllTag,
  hasAnyTagOrWholeWordKeyword,
  matchesCategoryHub,
  matchesCategorySwimlaneRule
} from '../../domain/category-swimlanes.domain';
import {
  CAROUSEL_CAP,
  CatalogFilterStore
} from './catalog-filter.store';

export type CategorySwimlaneViewAllAction =
  | { kind: 'row'; rowId: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'game'; game: string }
  | { kind: 'sort'; sort: SortOption }
  | { kind: 'type'; type: 'game' | 'mod' | 'txp' }
  | { kind: 'query'; query: string }
  | { kind: 'favorites' }
  | { kind: 'browseAll' };

export interface CategorySwimlane {
  readonly id: string;
  readonly icon: ThemeIconName;
  readonly titleKey: string;
  readonly infoTooltipKey: string;
  readonly packages: LuantiPackage[];
  readonly placement: 'beforeTop10Today' | 'betweenTop10' | 'afterTop10Week';
  readonly viewAllAction: CategorySwimlaneViewAllAction;
}

@Injectable({
  providedIn: 'root'
})
export class CatalogSwimlanesStore {
  private readonly filterStore = inject(CatalogFilterStore);
  private readonly settingsService = inject(SettingsService);
  private readonly authService = inject(AuthService);
  private readonly i18n = inject(TranslationService);

  readonly _promotions = signal<HeroPromotion[]>([]);
  readonly _adminPromotions = signal<HeroPromotion[]>([]);
  readonly _latestBlogPost = signal<LuantiBlogPost | null>(null);
  readonly _promoClockTick = signal<number>(Date.now());
  readonly _serverTop10Today = signal<LuantiPackage[]>([]);
  readonly _serverTop10Week = signal<LuantiPackage[]>([]);

  readonly promotions = this._promotions.asReadonly();
  readonly adminPromotions = this._adminPromotions.asReadonly();
  readonly latestBlogPost = this._latestBlogPost.asReadonly();

  readonly activePromotions = computed<HeroPromotion[]>(() => {
    const nowMs = this._promoClockTick();
    return this._promotions()
      .filter(promo => this.isValidActivePromotion(promo, nowMs))
      .sort((a, b) => Number(b.priority ?? 100) - Number(a.priority ?? 100));
  });

  readonly activeHeroPromotions = computed<HeroPromotion[]>(() => {
    this.i18n.currentLocale();
    this.i18n.currentDictionary();
    return this.activePromotions()
      .filter(promo => {
        const showInHero =
          promo.show_in_hero !== false &&
          promo.show_in_hero !== 0 &&
          (promo.show_in_hero as any) !== '0';
        const bannerUrl = String(promo.banner_url || '').trim();
        return showInHero && Boolean(promo.title && bannerUrl && !bannerUrl.includes('luanti-5-18-0'));
      })
      .map(promo => this.localizeHeroPromotion(promo));
  });

  readonly activePromotionalRows = computed<PromotionalPackageRow[]>(() => {
    this.i18n.currentLocale();
    this.i18n.currentDictionary();
    const activePromos = this.activePromotions();
    const rowPromos = activePromos.filter(promo =>
      Boolean(
        promo.row_enabled === true ||
          promo.row_enabled === 1 ||
          (promo.row_enabled as any) === '1'
      )
    );
    if (rowPromos.length === 0) return [];

    const allPkgs = this.filterStore._packages();
    const pkgByLowerId = new Map<string, LuantiPackage>();
    for (const p of allPkgs) {
      if (p.status === 'delisted' || p.status === 'flagged') continue;
      pkgByLowerId.set(p.id.toLowerCase(), p);
      pkgByLowerId.set(`${p.author}/${p.name}`.toLowerCase(), p);
    }

    const rows: PromotionalPackageRow[] = [];

    for (const promo of rowPromos) {
      const filterTags = this.parseStringList(promo.row_filter_tags);
      const combinedPackages = this.getMatchingPackagesForPromotionRow(promo, allPkgs, pkgByLowerId).slice(
        0,
        CAROUSEL_CAP
      );
      const showEmptyCta =
        promo.row_show_empty_cta !== false &&
        promo.row_show_empty_cta !== 0 &&
        (promo.row_show_empty_cta as any) !== '0';

      if (combinedPackages.length === 0 && !showEmptyCta) {
        continue;
      }

      const localizedTitle = this.resolveLocalizedPromoField(
        promo,
        'row_title',
        promo.row_title || promo.title || this.buildDefaultPromoRowTitle(promo, filterTags)
      );
      const localizedSubtitle = this.resolveLocalizedPromoField(
        promo,
        'row_subtitle',
        promo.row_subtitle || promo.short_desc || this.buildDefaultPromoRowSubtitle(promo, filterTags)
      );
      const localizedBadge = this.resolveLocalizedPromoField(
        promo,
        'badge_text',
        promo.badge_text || this.i18n.t('hero.promoted')
      );
      const localizedCta = this.resolveLocalizedPromoField(
        promo,
        'cta_label',
        promo.cta_label || this.i18n.t('hero.learnMore')
      );
      const localizedSecondaryCta = promo.secondary_cta_label
        ? this.resolveLocalizedPromoField(promo, 'secondary_cta_label', promo.secondary_cta_label)
        : null;

      const iconCandidate = String(promo.row_icon || 'trophy') as PromoRowIcon;
      const validIcon: PromoRowIcon = ['trophy', 'sparkles', 'flame', 'gamepad', 'star', 'rocket'].includes(iconCandidate)
        ? iconCandidate
        : 'trophy';

      const defaultCtaUrl = filterTags[0] ? `/?tag=${encodeURIComponent(filterTags[0])}` : '/submit';

      rows.push({
        promotion: promo,
        title: localizedTitle,
        subtitle: localizedSubtitle,
        badgeText: localizedBadge,
        icon: validIcon,
        packages: combinedPackages,
        filterTags,
        ctaLabel: localizedCta,
        ctaUrl: promo.cta_url || defaultCtaUrl,
        secondaryCtaLabel: localizedSecondaryCta,
        secondaryCtaUrl: promo.secondary_cta_url || null,
        showEmptyCta
      });
    }

    return rows;
  });

  getMatchingPackagesForPromotionRow(
    promo: Partial<HeroPromotion>,
    catalogInput?: LuantiPackage[],
    pkgByLowerIdInput?: Map<string, LuantiPackage>
  ): LuantiPackage[] {
    const allPkgs = catalogInput ?? this.filterStore._packages();
    const filterTags = this.parseStringList(promo.row_filter_tags);
    const pinnedIds = this.parseStringList(promo.row_pinned_packages);
    const filterType = String(promo.row_filter_type || 'all').toLowerCase();
    const filterSource = String(promo.row_filter_source || 'all').toLowerCase();
    const filterAuthor = String(promo.row_filter_author || '').trim().toLowerCase();
    const filterQuery = String(promo.row_filter_query || '').trim().toLowerCase();
    const sortBy: PromoRowSortOption =
      promo.row_sort_by === 'downloads' ||
      promo.row_sort_by === 'rating' ||
      promo.row_sort_by === 'trending'
        ? promo.row_sort_by
        : 'newest';

    let pkgByLowerId = pkgByLowerIdInput;
    if (!pkgByLowerId) {
      pkgByLowerId = new Map<string, LuantiPackage>();
      for (const p of allPkgs) {
        if (p.status === 'delisted' || p.status === 'flagged') continue;
        pkgByLowerId.set(p.id.toLowerCase(), p);
        pkgByLowerId.set(`${p.author}/${p.name}`.toLowerCase(), p);
      }
    }

    const pinnedPackages: LuantiPackage[] = [];
    const seenIds = new Set<string>();
    for (const pid of pinnedIds) {
      const match = pkgByLowerId.get(pid.toLowerCase());
      if (match && !seenIds.has(match.id.toLowerCase())) {
        seenIds.add(match.id.toLowerCase());
        pinnedPackages.push(match);
      }
    }

    const hasDynamicFilter =
      filterTags.length > 0 ||
      Boolean(filterAuthor) ||
      Boolean(filterQuery) ||
      filterType !== 'all' ||
      filterSource !== 'all';

    let dynamicMatches: LuantiPackage[] = [];
    if (hasDynamicFilter) {
      const lowerFilterTags = filterTags.map(t => t.toLowerCase());
      const queryTerms = filterQuery ? filterQuery.split(/\s+/).filter(Boolean) : [];

      dynamicMatches = allPkgs.filter(pkg => {
        if (pkg.status === 'delisted' || pkg.status === 'flagged') return false;
        if (isPackageDeprecated(pkg)) return false;
        if (seenIds.has(pkg.id.toLowerCase())) return false;

        if (filterType !== 'all' && pkg.type !== filterType) return false;
        if (filterSource === 'git') {
          if (!isRegisteredGitCommunityPackage(pkg)) return false;
        } else if (
          filterSource !== 'all' &&
          pkg.source !== filterSource &&
          !pkg.sources?.includes(filterSource as PackageSource)
        ) {
          return false;
        }
        if (filterAuthor && pkg.author.toLowerCase() !== filterAuthor) {
          return false;
        }
        if (lowerFilterTags.length > 0) {
          const pkgLowerTags = [
            ...(pkg.tags || []),
            ...(pkg.badge_tags || [])
          ].map(t => t.toLowerCase());
          const matchesTag = lowerFilterTags.some(ft => {
            const kw = ft.replace(/_/g, ' ');
            return pkgLowerTags.includes(ft) || pkgLowerTags.includes(kw);
          });
          if (!matchesTag) return false;
        }
        if (queryTerms.length > 0) {
          const blob = pkg._searchBlob || `${pkg.title} ${pkg.name} ${pkg.author} ${pkg.short_desc}`.toLowerCase();
          for (const term of queryTerms) {
            if (!blob.includes(term)) return false;
          }
        }
        return true;
      });

      if (sortBy === 'trending') {
        dynamicMatches = this.sortByRelevanceDesc(dynamicMatches, allPkgs.length);
      } else {
        dynamicMatches.sort((a, b) => {
          if (sortBy === 'downloads') {
            return (b.downloads || 0) - (a.downloads || 0) || (b.contentdb_score || 0) - (a.contentdb_score || 0);
          }
          if (sortBy === 'rating') {
            return (b.score || 0) - (a.score || 0) || (b.contentdb_score || 0) - (a.contentdb_score || 0) || (b.downloads || 0) - (a.downloads || 0);
          }
          const timeA = this.filterStore.getCachedUpdatedMs(a);
          const timeB = this.filterStore.getCachedUpdatedMs(b);
          if (timeB !== timeA) return timeB - timeA;
          const relA = Number(a.release_id || 0) || 0;
          const relB = Number(b.release_id || 0) || 0;
          if (relB !== relA) return relB - relA;
          return (b.downloads || 0) - (a.downloads || 0);
        });
      }
    }

    return [...pinnedPackages, ...dynamicMatches];
  }

  private buildHeroRankMaps(): {
    todayRanks: Map<string, number>;
    weekRanks: Map<string, number>;
  } {
    const todayRanks = new Map<string, number>();
    for (const [idx, p] of this._serverTop10Today().entries()) {
      const k = (p?.id || `${p?.author}/${p?.name}`).toLowerCase();
      if (k) todayRanks.set(k, idx);
    }
    const weekRanks = new Map<string, number>();
    for (const [idx, p] of this._serverTop10Week().entries()) {
      const k = (p?.id || `${p?.author}/${p?.name}`).toLowerCase();
      if (k) weekRanks.set(k, idx);
    }
    return { todayRanks, weekRanks };
  }

  private scoreHeroCandidate(
    pkg: LuantiPackage,
    todayRanks: Map<string, number>,
    weekRanks: Map<string, number>,
    nowMs: number
  ): number {
    let score = (pkg.score || 4.5) * 18;
    score += Math.min(28, Math.log10((pkg.downloads || 1) + 1) * 5.8);
    if (pkg.featured) score += 30;
    const hasRealBanner = Boolean(pkg.banner && pkg.banner !== 'logo.svg' && pkg.banner !== pkg.thumbnail);
    if (hasRealBanner) {
      score += 22;
    } else if (pkg.banner && pkg.banner !== 'logo.svg') {
      score += 12;
    }
    if (pkg.source === 'git') score += 16;

    const weekDl = Number(pkg.weekly_downloads || 0);
    const dayDl = Number(pkg.daily_downloads || 0);
    if (dayDl > 0 || weekDl > 0) {
      score += Math.min(28, Math.log10(dayDl * 3 + weekDl + 1) * 9.5);
    }
    const weekViews = Number(pkg.weekly_views || 0);
    if (weekViews > 0) {
      score += Math.min(12, Math.log10(weekViews + 1) * 4.5);
    }
    if (pkg.conversion_rate !== undefined && pkg.conversion_rate > 0) {
      score += Math.min(18, pkg.conversion_rate * 28);
    }
    if (pkg.favorites_count && pkg.favorites_count > 0) {
      score += Math.min(10, Math.log10(pkg.favorites_count + 1) * 5);
    }

    const key = (pkg.id || `${pkg.author}/${pkg.name}`).toLowerCase();
    const tRank = todayRanks.get(key);
    if (tRank !== undefined) {
      score += Math.max(22, 50 - tRank * 3);
    } else {
      const wRank = weekRanks.get(key);
      if (wRank !== undefined) {
        score += Math.max(14, 32 - wRank * 2);
      }
    }

    if (pkg.updated_at) {
      const updatedMs = Date.parse(String(pkg.updated_at)) || 0;
      if (updatedMs > 0) {
        const ageDays = (nowMs - updatedMs) / 86400000;
        if (ageDays <= 7) score += 18;
        else if (ageDays <= 30) score += 10;
      }
    }

    const matchPct = this.getMatchScore(pkg);
    score += Math.max(0, (matchPct - 75) * 0.85);

    return score * computeDependencyPrioritizationMultiplier(pkg);
  }

  private rotateShowcaseDaily(showcase: LuantiPackage[]): LuantiPackage[] {
    if (showcase.length <= 1) return showcase;
    const now = new Date();
    const dayOfYear = Math.floor((now.getTime() - Date.UTC(now.getFullYear(), 0, 0)) / 86400000);
    const shift = dayOfYear % showcase.length;
    return [...showcase.slice(shift), ...showcase.slice(0, shift)];
  }

  private selectDiverseHeroFromBuckets(
    buckets: LuantiPackage[][],
    sortedFallback: LuantiPackage[],
    targetCount = 6
  ): LuantiPackage[] {
    const showcase: LuantiPackage[] = [];
    const seenAuthors = new Set<string>();
    const pickFirstDiverse = (candidates: LuantiPackage[], allowDuplicateAuthor = false): void => {
      for (const pkg of candidates) {
        if (!pkg || showcase.some(item => item.id === pkg.id)) continue;
        const authorKey = String(pkg.author || '').toLowerCase();
        if (!allowDuplicateAuthor && authorKey && seenAuthors.has(authorKey)) continue;
        showcase.push(pkg);
        if (authorKey) seenAuthors.add(authorKey);
        return;
      }
    };

    for (const bucket of buckets) {
      pickFirstDiverse(bucket);
      if (showcase.length >= targetCount) break;
    }

    if (showcase.length < targetCount) {
      for (const p of sortedFallback) {
        pickFirstDiverse([p], false);
        if (showcase.length >= targetCount) break;
      }
      if (showcase.length < targetCount) {
        for (const p of sortedFallback) {
          pickFirstDiverse([p], true);
          if (showcase.length >= targetCount) break;
        }
      }
    }

    return this.rotateShowcaseDaily(showcase);
  }

  readonly heroShowcasePackages = computed<LuantiPackage[]>(() => {
    const category = this.filterStore.activeCategoryHub();
    const { todayRanks, weekRanks } = this.buildHeroRankMaps();
    const nowMs = Date.now();

    if (category !== 'home') {
      // Category Hubs exclude Home promo slides & blog slides — strictly organic category packages.
      const rawList = this.filterStore
        ._packages()
        .filter(
          p =>
            p.status !== 'delisted' &&
            p.status !== 'flagged' &&
            !isPackageDeprecated(p) &&
            matchesCategoryHub(p, category)
        );
      if (rawList.length === 0) return [];
      const nonDepList = rawList.filter(p => !isPrimarilyDependencyPackage(p));
      const list = nonDepList.length > 0 ? nonDepList : rawList;

      const heroScores = new Map<LuantiPackage, number>();
      for (const pkg of list) {
        heroScores.set(pkg, this.scoreHeroCandidate(pkg, todayRanks, weekRanks, nowMs));
      }
      const sortByHeroScore = (items: LuantiPackage[]): LuantiPackage[] =>
        items.toSorted((a, b) => (heroScores.get(b) || 0) - (heroScores.get(a) || 0));

      const sortedAll = sortByHeroScore(list);
      let buckets: LuantiPackage[][] = [];

      if (category === 'game') {
        buckets = [
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['survival', 'crafting', 'sandbox_game'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['adventure_and_rpg', 'magic', 'mobs'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['multiplayer', 'combat', 'pvp', 'pve'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['puzzle', 'strategy', 'minigame', 'arcade', 'racing'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['gamejam', 'jam_game_2026', 'jam_game_2025', 'jam_game_2024', 'education'])),
          sortedAll
        ];
      } else if (category === 'mod') {
        buckets = [
          sortedAll.filter(
            p =>
              hasAnyTagOrWholeWordKeyword(p, ['automation', 'circuits', 'technology', 'mesecons', 'pipe']) ||
              p.name?.toLowerCase().includes('mesecon') ||
              p.name?.toLowerCase().includes('pipe')
          ),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['mobs', 'pve', 'mapgen', 'environment'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['combat', 'magic', 'tools', 'pvp'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['building', 'decorative', 'creative'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['survival', 'plants_and_farming', 'gui', 'hud', 'inventory'])),
          sortedAll
        ];
      } else if (category === 'txp') {
        buckets = [
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['32px', '64px', '128px', '256px', '512px', 'hd', 'realistic', 'pbr'], ['32px', '64px', '128px', 'hd', 'realistic'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['16px', '16x', '8px', 'pixel', 'retro', 'classic'], ['16px', '16x', 'pixel', 'retro'])),
          sortedAll.filter(p => hasAnyTagOrWholeWordKeyword(p, ['cartoon', 'smooth', 'simple', 'stylized', 'minimal', 'fantasy', 'medieval', 'dark', 'sci-fi'], ['cartoon', 'smooth', 'stylized', 'fantasy', 'medieval'])),
          sortedAll.filter(p => this.filterStore.doesPackageExplicitlyTargetGame(p, 'minetest_game')),
          sortedAll.filter(
            p =>
              this.filterStore.doesPackageExplicitlyTargetGame(p, 'mineclone2') ||
              this.filterStore.doesPackageExplicitlyTargetGame(p, 'mineclonia')
          ),
          sortedAll
        ];
      } else if (category === 'git') {
        buckets = [
          sortedAll.filter(p => p.type === 'game'),
          sortedAll.filter(p => p.type === 'mod'),
          sortedAll.filter(p => p.type === 'txp'),
          sortedAll.filter(p => hasOrganicCodeTag(p)),
          sortedAll.filter(p => !p.sources?.includes('official')),
          sortedAll
        ];
      }

      return this.selectDiverseHeroFromBuckets(buckets, sortedAll, 6);
    }

    const promoSlides = this.activeHeroPromotions().map(promo => this.toPromotionSlidePackage(promo));
    const blogPost = this._latestBlogPost();
    const blogSlides = blogPost && blogPost.title && blogPost.url
      ? [this.toBlogSlidePackage(blogPost)]
      : [];
    const pinnedSlides = [...promoSlides, ...blogSlides];
    const rawList = this.filterStore._packages().filter(p => !isPackageDeprecated(p));
    if (rawList.length === 0) return pinnedSlides;
    const nonDepList = rawList.filter(p => !isPrimarilyDependencyPackage(p));
    const list = nonDepList.length > 0 ? nonDepList : rawList;

    const heroScores = new Map<LuantiPackage, number>();
    for (const pkg of list) {
      heroScores.set(pkg, this.scoreHeroCandidate(pkg, todayRanks, weekRanks, nowMs));
    }
    const sortByHeroScore = (items: LuantiPackage[]): LuantiPackage[] =>
      items.toSorted((a, b) => (heroScores.get(b) || 0) - (heroScores.get(a) || 0));

    const games = sortByHeroScore(list.filter(p => p.type === 'game'));

    const automation = sortByHeroScore(
      list.filter(p => p.type === 'mod' && (
        p.tags?.some(t => ['automation', 'circuits', 'technology', 'mesecons', 'pipe'].includes(t.toLowerCase())) ||
        p.name?.toLowerCase().includes('mesecon') ||
        p.name?.toLowerCase().includes('pipe')
      ))
    );
    const automationSet = new Set<LuantiPackage>(automation);

    const gitMods = sortByHeroScore(
      list.filter(p => isRegisteredGitCommunityPackage(p))
    );

    const textures = sortByHeroScore(list.filter(p => p.type === 'txp'));

    const topMods = sortByHeroScore(
      list.filter(p => p.type === 'mod' && !automationSet.has(p))
    );

    const organicSlides = this.selectDiverseHeroFromBuckets(
      [games, automation, gitMods, games.slice(1), textures, topMods],
      sortByHeroScore(list),
      6
    );

    return [...pinnedSlides, ...organicSlides];
  });

  toBlogSlidePackage(post: LuantiBlogPost): LuantiPackage {
    let formattedDate = '';
    if (post.published_at) {
      const parsedMs = Date.parse(String(post.published_at));
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        try {
          formattedDate = new Date(parsedMs).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC'
          });
        } catch {
          formattedDate = '';
        }
      }
    }
    const badgeText = formattedDate ? `LUANTI BLOG · ${formattedDate.toUpperCase()}` : 'LUANTI BLOG';
    const syntheticPromo: HeroPromotion = {
      id: `blog:${post.id || post.url}`,
      title: post.title,
      short_desc: post.summary || 'Read the latest official announcement and development update on the Luanti Blog.',
      banner_url:
        post.image_url && post.image_url !== '/promo.png' && !post.image_url.includes('luanti-5-18-0')
          ? post.image_url
          : '/screenshot-desktop.png',
      cta_label: 'Read Article',
      cta_url: post.url,
      badge_text: badgeText,
      starts_at: post.published_at || new Date(0).toISOString(),
      expires_at: new Date(Date.now() + 365 * 86400000).toISOString(),
      created_by: post.author || 'Luanti Blog'
    };
    return this.toPromotionSlidePackage(syntheticPromo);
  }

  toPromotionSlidePackage(promo: HeroPromotion): LuantiPackage {
    return {
      id: `promo:${promo.id}`,
      author: promo.created_by || 'LuantiHub',
      name: promo.id,
      title: promo.title,
      type: 'game',
      short_desc: promo.short_desc,
      thumbnail: promo.banner_url,
      banner: promo.banner_url,
      score: 0,
      downloads: 0,
      license: '',
      source: 'official',
      tags: [],
      featured: true,
      _promo: promo
    };
  }

  isValidActivePromotion(promo: HeroPromotion | null | undefined, nowMs = Date.now()): boolean {
    if (!promo || !promo.expires_at) return false;
    const bannerUrl = String(promo.banner_url || '').trim();
    const isRetiredHeroBanner = bannerUrl.includes('luanti-5-18-0');
    const showInHero =
      !isRetiredHeroBanner &&
      promo.show_in_hero !== false &&
      promo.show_in_hero !== 0 &&
      (promo.show_in_hero as any) !== '0';
    const rowEnabled = Boolean(
      promo.row_enabled === true ||
        promo.row_enabled === 1 ||
        (promo.row_enabled as any) === '1'
    );
    if (!showInHero && !rowEnabled) return false;
    if (showInHero && (!promo.title || !bannerUrl)) return false;
    if (!showInHero && rowEnabled && !promo.title && !promo.row_title) return false;

    const expMs = Date.parse(String(promo.expires_at));
    if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
    if (promo.starts_at) {
      const startMs = Date.parse(String(promo.starts_at));
      if (Number.isFinite(startMs) && startMs > nowMs) return false;
    }
    return true;
  }

  parseStringList(val: any): string[] {
    if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean);
    if (typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) return parsed.map(v => String(v || '').trim()).filter(Boolean);
        } catch {
          // fallback below
        }
      }
      return trimmed.split(',').map(v => v.trim()).filter(Boolean);
    }
    return [];
  }

  parsePromotionTranslations(
    raw: Record<string, PromotionLocaleOverride> | string | null | undefined
  ): Record<string, PromotionLocaleOverride> {
    if (!raw) return {};
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, PromotionLocaleOverride>;
        }
      } catch {
        return {};
      }
      return {};
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, PromotionLocaleOverride>;
    }
    return {};
  }

  private evaluateI18nTemplateString(rawVal: string): string {
    const trimmed = String(rawVal || '').trim();
    if (!trimmed.startsWith('i18n:')) return trimmed;
    const withoutPrefix = trimmed.slice(5);
    const parts = withoutPrefix.split('|');
    const key = parts[0].trim();
    const params: Record<string, string> = {};
    for (let i = 1; i < parts.length; i++) {
      const eq = parts[i].indexOf('=');
      if (eq !== -1) {
        params[parts[i].slice(0, eq).trim()] = parts[i].slice(eq + 1).trim();
      }
    }
    return this.i18n.t(key, params);
  }

  private buildDefaultPromoRowTitle(promo: HeroPromotion, filterTags: string[]): string {
    const jamTag = filterTags.find(t => /^jam_game_(\d{4})$/i.test(t) || t.toLowerCase() === 'gamejam');
    if (jamTag) {
      const yearMatch = jamTag.match(/(\d{4})/) || String(promo.title || '').match(/(20\d{2})/);
      const year = yearMatch ? yearMatch[1] : new Date().getFullYear().toString();
      return this.i18n.t('carousel.promoGameJamTitle', { year });
    }
    if (filterTags.length > 0) {
      const tagTitle = this.filterStore.getTagDisplayTitle(filterTags[0]);
      return this.i18n.t('carousel.promoTagShowcaseTitle', { tag: tagTitle });
    }
    return this.i18n.t('carousel.promoCuratedTitle');
  }

  private buildDefaultPromoRowSubtitle(promo: HeroPromotion, filterTags: string[]): string {
    const jamTag = filterTags.find(t => /^jam_game_(\d{4})$/i.test(t) || t.toLowerCase() === 'gamejam');
    if (jamTag) {
      const yearMatch = jamTag.match(/(\d{4})/) || String(promo.title || '').match(/(20\d{2})/);
      const year = yearMatch ? yearMatch[1] : new Date().getFullYear().toString();
      return this.i18n.t('carousel.promoGameJamSubtitle', { year });
    }
    if (filterTags.length > 0) {
      return this.i18n.t('carousel.promoTagShowcaseSubtitle', { tag: filterTags[0] });
    }
    return this.i18n.t('carousel.promoCuratedSubtitle');
  }

  resolveLocalizedPromoField(
    promo: HeroPromotion,
    field: keyof PromotionLocaleOverride,
    fallback: string
  ): string {
    const locale = this.i18n.currentLocale();
    const translations = this.parsePromotionTranslations(promo.translations);
    const localeEntry = translations[locale];
    if (localeEntry && typeof localeEntry[field] === 'string' && localeEntry[field]!.trim()) {
      return this.evaluateI18nTemplateString(localeEntry[field]!.trim());
    }

    const rawBase = String((promo as any)?.[field] || fallback || '').trim();
    if (rawBase.startsWith('i18n:')) {
      return this.evaluateI18nTemplateString(rawBase);
    }

    if (locale !== 'en') {
      const filterTags = this.parseStringList(promo.row_filter_tags);
      if (field === 'row_title') {
        const jamMatch = rawBase.match(/^Luanti Game Jam (\d{4}) Submissions$/i);
        if (jamMatch) {
          return this.i18n.t('carousel.promoGameJamTitle', { year: jamMatch[1] });
        }
        const showcaseMatch = rawBase.match(/^Featured Showcase:\s*(.+)$/i);
        if (showcaseMatch) {
          return this.i18n.t('carousel.promoTagShowcaseTitle', { tag: showcaseMatch[1].trim() });
        }
        if (/^Community Spotlight & Featured Picks$/i.test(rawBase)) {
          return this.i18n.t('carousel.promoCuratedTitle');
        }
      } else if (field === 'row_subtitle') {
        const jamSubMatch = rawBase.match(/Luanti Game Jam (\d{4})/i);
        if (jamSubMatch && /synced from ContentDB/i.test(rawBase)) {
          return this.i18n.t('carousel.promoGameJamSubtitle', { year: jamSubMatch[1] });
        }
        if (filterTags.length > 0 && /tagged with #/i.test(rawBase)) {
          return this.i18n.t('carousel.promoTagShowcaseSubtitle', { tag: filterTags[0] });
        }
      } else if (field === 'badge_text' && rawBase.toUpperCase() === 'PROMOTED') {
        return this.i18n.t('hero.promoted');
      } else if (field === 'cta_label' && /^Learn More$/i.test(rawBase)) {
        return this.i18n.t('hero.learnMore');
      }
    }

    const enEntry = translations['en'];
    if (enEntry && typeof enEntry[field] === 'string' && enEntry[field]!.trim()) {
      return this.evaluateI18nTemplateString(enEntry[field]!.trim());
    }

    return rawBase || fallback;
  }

  localizeHeroPromotion(promo: HeroPromotion): HeroPromotion {
    const filterTags = this.parseStringList(promo.row_filter_tags);
    const localizedRowTitle = promo.row_title
      ? this.resolveLocalizedPromoField(promo, 'row_title', promo.row_title)
      : '';
    const localizedRowSubtitle = promo.row_subtitle
      ? this.resolveLocalizedPromoField(promo, 'row_subtitle', promo.row_subtitle)
      : '';
    const defaultCtaUrl = filterTags[0] ? `/?tag=${encodeURIComponent(filterTags[0])}` : '/';
    return {
      ...promo,
      title: this.resolveLocalizedPromoField(promo, 'title', promo.title || localizedRowTitle),
      short_desc: this.resolveLocalizedPromoField(promo, 'short_desc', promo.short_desc || localizedRowSubtitle),
      badge_text: this.resolveLocalizedPromoField(promo, 'badge_text', promo.badge_text || 'PROMOTED'),
      cta_label: this.resolveLocalizedPromoField(promo, 'cta_label', promo.cta_label || 'Learn More'),
      cta_url: promo.cta_url || defaultCtaUrl,
      secondary_cta_label: promo.secondary_cta_label
        ? this.resolveLocalizedPromoField(promo, 'secondary_cta_label', promo.secondary_cta_label)
        : promo.secondary_cta_label,
      row_title: localizedRowTitle || promo.row_title,
      row_subtitle: localizedRowSubtitle || promo.row_subtitle
    };
  }

  refreshPromoClock(customNowMs?: number): void {
    this._promoClockTick.set(customNowMs ?? Date.now());
  }

  loadActivePromotionsCache(): void {
    if (typeof localStorage === 'undefined') return;
    const isUnitTestEnv =
      typeof (globalThis as any).__karma__ !== 'undefined' ||
      typeof (globalThis as any).jasmine !== 'undefined' ||
      typeof (globalThis as any).vi !== 'undefined' ||
      typeof (globalThis as any).__vitest_worker__ !== 'undefined';
    if (isUnitTestEnv) return;
    try {
      const rawPromos = localStorage.getItem('lh_active_promotions_v1');
      if (!rawPromos) return;
      const parsedPromos = JSON.parse(rawPromos);
      if (Array.isArray(parsedPromos) && parsedPromos.length > 0) {
        const nowMs = Date.now();
        const validPromos = parsedPromos.filter((p: any) => this.isValidActivePromotion(p, nowMs));
        if (validPromos.length > 0) {
          this._promotions.set(validPromos);
          if (validPromos.length !== parsedPromos.length) {
            localStorage.setItem('lh_active_promotions_v1', JSON.stringify(validPromos));
          }
        } else {
          localStorage.removeItem('lh_active_promotions_v1');
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  persistActivePromotionsCache(promotions: HeroPromotion[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const nowMs = Date.now();
      const activeOnly = (Array.isArray(promotions) ? promotions : []).filter(p =>
        this.isValidActivePromotion(p, nowMs)
      );
      if (activeOnly.length > 0) {
        localStorage.setItem('lh_active_promotions_v1', JSON.stringify(activeOnly));
      } else {
        localStorage.removeItem('lh_active_promotions_v1');
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  private computeSwimlaneRelevance(
    pkg: LuantiPackage,
    nowMs = Date.now(),
    ignoreDependencyPenalty = false
  ): number {
    const dayDl = Number(pkg.daily_downloads || 0);
    const weekDl = Number(pkg.weekly_downloads || 0);
    const weekViews = Number(pkg.weekly_views || 0);
    const conv = Number(pkg.conversion_rate ?? 0.22);
    const favs = Number(pkg.favorites_count || 0);
    const allTimeDl = Number(pkg.downloads || 0);
    const cdbScore = Number(pkg.contentdb_score || 0);
    const stars = Number(pkg.score || 0);

    let score = Math.log10(dayDl * 3 + weekDl * 1.5 + 1) * 32;
    if (weekViews > 0) {
      score += Math.log10(weekViews + 1) * 8;
    }

    score += conv * 36;
    if (favs > 0) {
      score += Math.log10(favs + 1) * 14;
    }

    score += Math.log10(allTimeDl + 1) * 14;
    score += Math.log10(cdbScore + 1) * 10;
    if (stars >= 1 && stars <= 5) {
      score += stars * 7;
    }
    if (pkg.featured) {
      score += 20;
    }

    if (pkg.updated_at) {
      const updatedMs = this.filterStore.getCachedUpdatedMs(pkg);
      if (updatedMs > 0) {
        const ageDays = (nowMs - updatedMs) / 86400000;
        if (ageDays <= 7) score += 24;
        else if (ageDays <= 30) score += 14;
        else if (ageDays <= 90) score += 6;
      }
    }

    const matchPct = this.getMatchScore(pkg);
    score += Math.max(0, (matchPct - 72) * 1.15);

    return ignoreDependencyPenalty ? score : score * computeDependencyPrioritizationMultiplier(pkg);
  }

  private sortByRelevanceDesc(
    items: LuantiPackage[],
    limit = CAROUSEL_CAP,
    bonusFn?: (pkg: LuantiPackage) => number,
    ignoreDependencyPenalty = false
  ): LuantiPackage[] {
    const activeItems = items.filter(
      pkg => pkg.status !== 'delisted' && pkg.status !== 'flagged' && !isPackageDeprecated(pkg)
    );
    if (activeItems.length === 0) return [];
    const nowMs = Date.now();
    return activeItems
      .map(pkg => ({
        pkg,
        score:
          this.computeSwimlaneRelevance(pkg, nowMs, ignoreDependencyPenalty) +
          (bonusFn ? bonusFn(pkg) : 0)
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(entry => entry.pkg);
  }

  sortPackagesBySwimlaneRelevance(
    items: readonly LuantiPackage[],
    options?: { rowId?: string | null; selectedTag?: string | null; gitMode?: boolean }
  ): LuantiPackage[] {
    if (items.length <= 1) return [...items];
    const tag = options?.selectedTag?.trim();
    const rule =
      getCategorySwimlaneRuleById(options?.rowId) ??
      (tag && tag.toLowerCase() !== 'all' ? getCategorySwimlaneRuleByViewAllTag(tag) : undefined);
    const ignoreDependencyPenalty = Boolean(rule?.ignoreDependencyPenalty);
    const bonusFn: ((pkg: LuantiPackage) => number) | undefined =
      rule?.id === 'git-originals'
        ? (pkg: LuantiPackage) => (pkg.latest_commit_sha ? 8 : 0) + 6
        : rule && rule.tags.length > 0
          ? (pkg: LuantiPackage) => countPackageTagMatches(pkg, rule.tags) * 10
          : options?.gitMode
            ? (pkg: LuantiPackage) =>
                (pkg.latest_commit_sha ? 8 : 0) +
                (pkg.source === 'git' && !pkg.sources?.includes('official') ? 6 : 0)
            : undefined;
    const nowMs = Date.now();
    return items
      .map(pkg => ({
        pkg,
        score:
          this.computeSwimlaneRelevance(pkg, nowMs, ignoreDependencyPenalty) +
          (bonusFn ? bonusFn(pkg) : 0)
      }))
      .sort((a, b) => b.score - a.score)
      .map(entry => entry.pkg);
  }

  private applyTop10DiversityCap(sortedList: LuantiPackage[], maxPerAuthor = 2): LuantiPackage[] {
    const selected: LuantiPackage[] = [];
    const overflow: LuantiPackage[] = [];
    const authorCounts = new Map<string, number>();

    for (const pkg of sortedList) {
      if (selected.length >= 10) break;
      const authorKey = String(pkg.author || '').toLowerCase();
      const count = authorCounts.get(authorKey) || 0;
      if (authorKey && count >= maxPerAuthor) {
        overflow.push(pkg);
        continue;
      }
      selected.push(pkg);
      if (authorKey) authorCounts.set(authorKey, count + 1);
    }

    for (const pkg of overflow) {
      if (selected.length >= 10) break;
      selected.push(pkg);
    }
    return selected;
  }

  private buildRankedTop10(
    serverList: LuantiPackage[],
    list: LuantiPackage[],
    fallbackScorer: (pkg: LuantiPackage) => number
  ): LuantiPackage[] {
    if (serverList.length >= 5) {
      const byLowerId = new Map<string, LuantiPackage>();
      for (const p of list) {
        byLowerId.set(p.id.toLowerCase(), p);
      }
      const hydrated = serverList
        .map(item => {
          const live = byLowerId.get(item.id.toLowerCase());
          if (!live) return item;
          return {
            ...item,
            ...live,
            downloads: Math.max(live.downloads || 0, item.downloads || 0)
          };
        })
        .filter(pkg => !isPackageDeprecated(pkg));
      const nonDepHydrated = hydrated.filter(pkg => !isPrimarilyDependencyPackage(pkg));
      const seenIds = new Set(nonDepHydrated.map(p => p.id.toLowerCase()));
      const backfillCandidates =
        nonDepHydrated.length < 10
          ? list
              .filter(
                pkg =>
                  !isPackageDeprecated(pkg) &&
                  !isPrimarilyDependencyPackage(pkg) &&
                  !seenIds.has(pkg.id.toLowerCase())
              )
              .sort((a, b) => (b.daily_downloads || b.weekly_downloads || b.downloads || 0) - (a.daily_downloads || a.weekly_downloads || a.downloads || 0))
          : [];
      const combinedNonDep = [...nonDepHydrated, ...backfillCandidates];
      const effectiveHydrated =
        combinedNonDep.length >= 5
          ? combinedNonDep
          : [...combinedNonDep, ...hydrated.filter(pkg => isPrimarilyDependencyPackage(pkg))];
      if (effectiveHydrated.length >= 5) {
        return this.applyTop10DiversityCap(effectiveHydrated, 2);
      }
    }
    const activeList = list.filter(pkg => !isPackageDeprecated(pkg));
    if (activeList.length === 0) return [];
    const sorted = activeList.toSorted((a, b) => fallbackScorer(b) - fallbackScorer(a));
    const nonDepSorted = sorted.filter(pkg => !isPrimarilyDependencyPackage(pkg));
    const depSorted = sorted.filter(pkg => isPrimarilyDependencyPackage(pkg));
    return this.applyTop10DiversityCap([...nonDepSorted, ...depSorted], 2);
  }

  private readonly todayTop10FallbackScorer = (p: LuantiPackage): number =>
    ((Number(p.daily_downloads || 0) * 180) +
      (Number(p.weekly_downloads || 0) * 35) +
      (Number(p.conversion_rate || 0) * 400) +
      Number(p.contentdb_score || 0) +
      ((p.score || 0) * 180) +
      (p.source === 'git' ? 220 : 0)) *
    computeDependencyPrioritizationMultiplier(p);

  private readonly weekTop10FallbackScorer = (p: LuantiPackage): number =>
    ((Number(p.weekly_downloads || 0) * 120) +
      (Number(p.conversion_rate || 0) * 600) +
      (p.downloads || 0) +
      Number(p.contentdb_score || 0) * 2 +
      ((p.score || 0) * 500) +
      (p.featured ? 2500 : 0)) *
    computeDependencyPrioritizationMultiplier(p);

  readonly top10TodayPackages = computed<LuantiPackage[]>(() => {
    return this.buildRankedTop10(
      this._serverTop10Today(),
      this.filterStore._packages(),
      this.todayTop10FallbackScorer
    );
  });

  readonly top10WeekPackages = computed<LuantiPackage[]>(() => {
    return this.buildRankedTop10(
      this._serverTop10Week(),
      this.filterStore._packages(),
      this.weekTop10FallbackScorer
    );
  });

  private buildCategoryTop10(
    serverList: LuantiPackage[],
    category: CategoryHubContext,
    fallbackScorer: (pkg: LuantiPackage) => number
  ): LuantiPackage[] {
    const allPackages = this.filterStore._packages();
    const catalog = allPackages.filter(
      pkg =>
        pkg.status !== 'delisted' &&
        pkg.status !== 'flagged' &&
        !isPackageDeprecated(pkg) &&
        matchesCategoryHub(pkg, category)
    );
    if (catalog.length === 0 && serverList.length === 0) return [];

    // Build lookup from all packages so server Top 10 rows (which omit fields like author_id)
    // inherit live catalog metadata BEFORE category filtering.
    const byLowerId = new Map<string, LuantiPackage>();
    for (const p of allPackages) {
      byLowerId.set(p.id.toLowerCase(), p);
    }

    const hydratedServer = serverList
      .map(item => {
        const live = byLowerId.get(item.id.toLowerCase());
        if (!live) return item;
        return {
          ...item,
          ...live,
          downloads: Math.max(live.downloads || 0, item.downloads || 0)
        };
      })
      .filter(
        pkg =>
          pkg.status !== 'delisted' &&
          pkg.status !== 'flagged' &&
          !isPackageDeprecated(pkg) &&
          matchesCategoryHub(pkg, category)
      );

    const nonDepServer = hydratedServer.filter(pkg => !isPrimarilyDependencyPackage(pkg));
    const seenIds = new Set(nonDepServer.map(p => p.id.toLowerCase()));

    const remainingCatalog = catalog
      .filter(pkg => !seenIds.has(pkg.id.toLowerCase()))
      .toSorted((a, b) => fallbackScorer(b) - fallbackScorer(a));

    const nonDepRemaining = remainingCatalog.filter(pkg => !isPrimarilyDependencyPackage(pkg));
    const depRemaining = remainingCatalog.filter(pkg => isPrimarilyDependencyPackage(pkg));

    const combined = [...nonDepServer, ...nonDepRemaining, ...depRemaining];
    return this.applyTop10DiversityCap(combined, 2);
  }

  readonly activeTop10TodayPackages = computed<LuantiPackage[]>(() => {
    const category = this.filterStore.activeCategoryHub();
    if (category === 'home') return this.top10TodayPackages();
    return this.buildCategoryTop10(this._serverTop10Today(), category, this.todayTop10FallbackScorer);
  });

  readonly activeTop10WeekPackages = computed<LuantiPackage[]>(() => {
    const category = this.filterStore.activeCategoryHub();
    if (category === 'home') return this.top10WeekPackages();
    return this.buildCategoryTop10(this._serverTop10Week(), category, this.weekTop10FallbackScorer);
  });

  readonly trendingPackages = computed(() => {
    return this.sortByRelevanceDesc(
      this.filterStore._packages().filter(p => p.type === 'mod')
    );
  });

  readonly standaloneGames = computed(() => {
    return this.sortByRelevanceDesc(
      this.filterStore._packages().filter(p => p.type === 'game')
    );
  });

  readonly decentralizedGitPackages = computed(() => {
    return this.sortByRelevanceDesc(
      this.filterStore._packages().filter(p => isRegisteredGitCommunityPackage(p)),
      CAROUSEL_CAP,
      pkg => (pkg.latest_commit_sha ? 8 : 0) + (pkg.source === 'git' && !pkg.sources?.includes('official') ? 6 : 0)
    );
  });

  readonly automationMods = computed(() => {
    const coreAutomationTags = new Set(['automation', 'circuits', 'technology', 'mesecons', 'transport', 'machinery']);
    return this.sortByRelevanceDesc(
      this.filterStore._packages().filter(p =>
        p.type === 'mod' && (
          p.tags?.some(t => coreAutomationTags.has(t.toLowerCase())) ||
          p.name?.toLowerCase().includes('mesecon') ||
          p.name?.toLowerCase().includes('pipe') ||
          p.name?.toLowerCase().includes('tech') ||
          p.name?.toLowerCase().includes('worldedit') ||
          p.title?.toLowerCase().includes('automation') ||
          p.title?.toLowerCase().includes('tech')
        )
      ),
      CAROUSEL_CAP,
      pkg => (pkg.tags || []).filter(t => coreAutomationTags.has(t.toLowerCase())).length * 10
    );
  });

  readonly texturePacks = computed(() => {
    return this.sortByRelevanceDesc(
      this.filterStore._packages().filter(p => p.type === 'txp')
    );
  });

  private buildSwimlaneFromRule(pool: LuantiPackage[], rule: CategorySwimlaneRowRule): CategorySwimlane {
    const explicitGameMatcher = (pkg: Partial<LuantiPackage>, gameSlug: string) =>
      this.filterStore.doesPackageExplicitlyTargetGame(pkg, gameSlug);
    const matched = pool.filter(pkg => matchesCategorySwimlaneRule(pkg, rule, explicitGameMatcher));
    const bonusFn =
      rule.id === 'git-originals'
        ? (pkg: LuantiPackage) => (pkg.latest_commit_sha ? 8 : 0) + 6
        : (pkg: LuantiPackage) => countPackageTagMatches(pkg, rule.tags) * 10;
    const packages = this.sortByRelevanceDesc(
      matched,
      CAROUSEL_CAP,
      bonusFn,
      Boolean(rule.ignoreDependencyPenalty)
    );
    return {
      id: rule.id,
      icon: rule.icon,
      titleKey: rule.titleKey,
      infoTooltipKey: rule.infoTooltipKey,
      packages,
      placement: rule.placement,
      viewAllAction:
        rule.viewAllMode === 'tag' && rule.viewAllTag
          ? { kind: 'tag', tag: rule.viewAllTag }
          : { kind: 'row', rowId: rule.id }
    };
  }

  private buildCategoryRecentlyAdded(pool: LuantiPackage[], category: CategoryHubContext): LuantiPackage[] {
    const globalRecent = this.filterStore
      .recentlyAddedPackages()
      .filter(pkg => matchesCategoryHub(pkg, category));
    if (globalRecent.length >= 8) {
      return globalRecent.slice(0, CAROUSEL_CAP);
    }

    const seenIds = new Set(globalRecent.map(p => p.id.toLowerCase()));
    const extraRecent = pool
      .filter(pkg => !seenIds.has(pkg.id.toLowerCase()))
      .map(pkg => ({
        pkg,
        createdMs: pkg.created_at ? Date.parse(String(pkg.created_at)) || 0 : 0,
        updatedMs: this.filterStore.getCachedUpdatedMs(pkg)
      }))
      .filter(entry => entry.createdMs > 0 || entry.updatedMs > 0)
      .sort(
        (a, b) =>
          b.createdMs - a.createdMs ||
          b.updatedMs - a.updatedMs ||
          (b.pkg.downloads || 0) - (a.pkg.downloads || 0)
      )
      .map(entry => entry.pkg);

    return [...globalRecent, ...extraRecent].slice(0, CAROUSEL_CAP);
  }

  readonly activeCategorySwimlanes = computed<CategorySwimlane[]>(() => {
    const category = this.filterStore.activeCategoryHub();
    if (category === 'home') return [];

    const pool = this.filterStore.categoryScopedPackages().filter(pkg => !isPackageDeprecated(pkg));
    if (pool.length === 0) return [];

    const recentlyAdded = this.buildCategoryRecentlyAdded(pool, category);
    const recommended = this.orderWithAuthorDiversity(
      this.allRecommendedFromFavorites().filter(pkg => matchesCategoryHub(pkg, category)),
      2,
      CAROUSEL_CAP
    ).slice(0, CAROUSEL_CAP);

    const ruleLanes = CATEGORY_SWIMLANE_ROW_RULES.filter(r => r.category === category).map(rule =>
      this.buildSwimlaneFromRule(pool, rule)
    );

    const lanes: CategorySwimlane[] = [];

    if (category === 'game') {
      lanes.push(
        {
          id: 'game-recently-added',
          icon: 'sparkles',
          titleKey: 'carousel.gamesRecentlyAdded',
          infoTooltipKey: 'carousel.infoGamesRecentlyAdded',
          packages: recentlyAdded,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'sort', sort: 'created' }
        },
        {
          id: 'game-recommended',
          icon: 'sparkles',
          titleKey: 'carousel.gamesRecommended',
          infoTooltipKey: 'carousel.infoRecommendedFavorites',
          packages: recommended,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'row', rowId: RECOMMENDED_SWIMLANE_ID }
        },
        ...ruleLanes
      );
    } else if (category === 'mod') {
      lanes.push(
        {
          id: 'mod-recently-added',
          icon: 'sparkles',
          titleKey: 'carousel.modsRecentlyAdded',
          infoTooltipKey: 'carousel.infoModsRecentlyAdded',
          packages: recentlyAdded,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'sort', sort: 'created' }
        },
        {
          id: 'mod-recommended',
          icon: 'sparkles',
          titleKey: 'carousel.modsRecommended',
          infoTooltipKey: 'carousel.infoRecommendedFavorites',
          packages: recommended,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'row', rowId: RECOMMENDED_SWIMLANE_ID }
        },
        ...ruleLanes
      );
    } else if (category === 'txp') {
      lanes.push(
        {
          id: 'txp-recently-added',
          icon: 'sparkles',
          titleKey: 'carousel.texturesRecentlyAdded',
          infoTooltipKey: 'carousel.infoTexturesRecentlyAdded',
          packages: recentlyAdded,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'sort', sort: 'created' }
        },
        {
          id: 'txp-recommended',
          icon: 'sparkles',
          titleKey: 'carousel.texturesRecommended',
          infoTooltipKey: 'carousel.infoRecommendedFavorites',
          packages: recommended,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'row', rowId: RECOMMENDED_SWIMLANE_ID }
        },
        ...ruleLanes
      );
    } else if (category === 'git') {
      const freshCommits = pool
        .filter(pkg => this.filterStore.getCachedUpdatedMs(pkg) > 0)
        .toSorted((a, b) => {
          const timeDiff = this.filterStore.getCachedUpdatedMs(b) - this.filterStore.getCachedUpdatedMs(a);
          if (timeDiff !== 0) return timeDiff;
          return (b.downloads || 0) - (a.downloads || 0);
        })
        .slice(0, CAROUSEL_CAP);

      lanes.push(
        {
          id: 'git-recently-published',
          icon: 'sparkles',
          titleKey: 'carousel.gitRecentlyPublished',
          infoTooltipKey: 'carousel.infoGitRecentlyPublished',
          packages: recentlyAdded,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'sort', sort: 'created' }
        },
        {
          id: 'git-recommended',
          icon: 'sparkles',
          titleKey: 'carousel.gitRecommended',
          infoTooltipKey: 'carousel.infoRecommendedFavorites',
          packages: recommended,
          placement: 'beforeTop10Today',
          viewAllAction: { kind: 'row', rowId: RECOMMENDED_SWIMLANE_ID }
        },
        {
          id: 'git-games',
          icon: 'gamepad',
          titleKey: 'carousel.gitGames',
          infoTooltipKey: 'carousel.infoGitGames',
          packages: this.sortByRelevanceDesc(pool.filter(pkg => pkg.type === 'game')),
          placement: 'betweenTop10',
          viewAllAction: { kind: 'type', type: 'game' }
        },
        {
          id: 'git-mods',
          icon: 'cpu',
          titleKey: 'carousel.gitMods',
          infoTooltipKey: 'carousel.infoGitMods',
          packages: this.sortByRelevanceDesc(pool.filter(pkg => pkg.type === 'mod')),
          placement: 'betweenTop10',
          viewAllAction: { kind: 'type', type: 'mod' }
        },
        {
          id: 'git-textures',
          icon: 'palette',
          titleKey: 'carousel.gitTextures',
          infoTooltipKey: 'carousel.infoGitTextures',
          packages: this.sortByRelevanceDesc(pool.filter(pkg => pkg.type === 'txp')),
          placement: 'betweenTop10',
          viewAllAction: { kind: 'type', type: 'txp' }
        },
        {
          id: 'git-organic-code',
          icon: 'leaf',
          titleKey: 'carousel.gitOrganicCode',
          infoTooltipKey: 'carousel.infoGitOrganicCode',
          packages: this.sortByRelevanceDesc(pool.filter(pkg => hasOrganicCodeTag(pkg))),
          placement: 'afterTop10Week',
          viewAllAction: { kind: 'tag', tag: 'organic_code' }
        },
        ...ruleLanes,
        {
          id: 'git-fresh-commits',
          icon: 'terminal',
          titleKey: 'carousel.gitFreshCommits',
          infoTooltipKey: 'carousel.infoGitFreshCommits',
          packages: freshCommits,
          placement: 'afterTop10Week',
          viewAllAction: { kind: 'sort', sort: 'updated' }
        }
      );
    }

    return lanes.filter(lane => lane.packages.length > 0);
  });

  orderWithAuthorDiversity(
    list: LuantiPackage[],
    maxPerAuthor = 2,
    preferredSlots = CAROUSEL_CAP
  ): LuantiPackage[] {
    const selected: LuantiPackage[] = [];
    const overflow: LuantiPackage[] = [];
    const remaining: LuantiPackage[] = [];
    const authorCounts = new Map<string, number>();

    for (const pkg of list) {
      if (selected.length >= preferredSlots) {
        remaining.push(pkg);
        continue;
      }
      const authorKey = String(pkg.author || '').toLowerCase();
      const count = authorCounts.get(authorKey) || 0;
      if (authorKey && count >= maxPerAuthor) {
        overflow.push(pkg);
        continue;
      }
      selected.push(pkg);
      if (authorKey) authorCounts.set(authorKey, count + 1);
    }

    return [...selected, ...overflow, ...remaining];
  }

  readonly allRecommendedFromFavorites = computed<LuantiPackage[]>(() => {
    const rawFavs = this.settingsService.favorites();
    if (!Array.isArray(rawFavs) || rawFavs.length === 0) return [];
    const catalog = this.filterStore._packages();
    if (catalog.length === 0) return [];

    const favLowerSet = new Set(rawFavs.map(id => String(id || '').toLowerCase().trim()).filter(Boolean));
    if (favLowerSet.size === 0) return [];

    const favPackages = catalog.filter(
      p => favLowerSet.has(p.id.toLowerCase()) || favLowerSet.has(p.name.toLowerCase())
    );
    if (favPackages.length === 0) return [];

    const hideWipDeprecated = this.settingsService.hideWipDeprecated();
    const hideWarnings = this.settingsService.hideContentWarnings();
    const prefGame = String(this.settingsService.preferredGame() || 'all').trim().toLowerCase();

    const systemTagSet = new Set(['git', 'github', 'codeberg', 'gitlab', 'mesehub', 'contentdb', 'mod', 'game', 'txp', 'modpack']);
    const favTagCounts = new Map<string, number>();
    const favAuthors = new Set<string>();
    const favDirectNames = new Set<string>();
    const favDepNames = new Set<string>();
    const explicitFavGames = new Set<string>();
    const favModGames = new Set<string>();

    for (const fp of favPackages) {
      if (fp.author && !this.filterStore.isOwnedByCurrentUser(fp)) {
        favAuthors.add(fp.author.toLowerCase());
      }
      if (fp.name) {
        favDirectNames.add(fp.name.toLowerCase());
      }
      for (const prov of fp.provides || []) {
        const cleanProv = String(prov || '').toLowerCase().trim();
        if (cleanProv && cleanProv !== 'default') {
          favDirectNames.add(cleanProv);
        }
      }
      if (fp.type === 'game' && fp.name) {
        explicitFavGames.add(fp.name.toLowerCase());
      }
      for (const t of fp.tags || []) {
        const clean = String(t || '').toLowerCase().trim();
        if (clean && !systemTagSet.has(clean)) {
          favTagCounts.set(clean, (favTagCounts.get(clean) || 0) + 1);
        }
      }
      for (const d of [...(fp.dependencies || []), ...(fp.optional_dependencies || [])]) {
        const clean = String(d || '').toLowerCase().trim();
        if (clean && clean !== 'default') {
          favDepNames.add(clean);
        }
      }
      for (const gs of fp.game_support || []) {
        if (gs?.supports !== false && gs?.game?.name) {
          favModGames.add(gs.game.name.toLowerCase());
        }
      }
    }

    const totalFavCount = Math.max(1, favPackages.length);

    const rankedCandidates = this.sortByRelevanceDesc(
      catalog.filter(cand => {
        if (!cand || cand.status === 'delisted' || cand.status === 'flagged') return false;
        if (isPackageDeprecated(cand)) return false;
        if (this.filterStore.isOwnedByCurrentUser(cand)) return false;
        if (hideWipDeprecated && cand.dev_state === 'WIP') return false;
        if (hideWarnings && Array.isArray(cand.content_warnings) && cand.content_warnings.length > 0) return false;
        if (prefGame !== 'all' && !this.filterStore.doesPackageSupportGame(cand, prefGame)) return false;
        if (favLowerSet.has(cand.id.toLowerCase()) || favLowerSet.has(cand.name.toLowerCase())) return false;

        const candName = String(cand.name || '').toLowerCase();
        const candProvideNames = (cand.provides || []).map(p => String(p || '').toLowerCase().trim()).filter(Boolean);
        const candReqDeps = (cand.dependencies || []).map(d => String(d || '').toLowerCase().trim()).filter(Boolean);
        const candOptDeps = (cand.optional_dependencies || []).map(d => String(d || '').toLowerCase().trim()).filter(Boolean);

        const hasSharedTag = (cand.tags || []).some(t => favTagCounts.has(String(t || '').toLowerCase()));
        const hasSameAuthor = favAuthors.has(String(cand.author || '').toLowerCase());
        const hasDirectDep =
          favDepNames.has(candName) ||
          candProvideNames.some(p => favDepNames.has(p)) ||
          candReqDeps.some(d => favDirectNames.has(d)) ||
          candOptDeps.some(d => favDirectNames.has(d));
        const hasSharedEcosystemDep =
          candReqDeps.some(d => favDepNames.has(d)) ||
          candOptDeps.some(d => favDepNames.has(d));
        const hasExplicitFavGame =
          explicitFavGames.size > 0 &&
          Array.from(explicitFavGames).some(g => this.filterStore.doesPackageExplicitlyTargetGame(cand, g));

        return hasSharedTag || hasSameAuthor || hasDirectDep || hasSharedEcosystemDep || hasExplicitFavGame;
      }),
      Number.MAX_SAFE_INTEGER,
      cand => {
        let bonus = 0;
        let tagBonus = 0;
        for (const t of cand.tags || []) {
          const count = favTagCounts.get(String(t || '').toLowerCase()) || 0;
          if (count > 0) {
            const concentrationBoost = Math.round((count / totalFavCount) * 8);
            tagBonus += 16 + count * 5 + concentrationBoost;
          }
        }
        bonus += Math.min(72, tagBonus);

        if (favAuthors.has(String(cand.author || '').toLowerCase())) {
          bonus += 20;
        }

        const candName = String(cand.name || '').toLowerCase();
        const candProvideNames = (cand.provides || []).map(p => String(p || '').toLowerCase().trim()).filter(Boolean);
        const candReqDeps = (cand.dependencies || []).map(d => String(d || '').toLowerCase().trim()).filter(Boolean);
        const candOptDeps = (cand.optional_dependencies || []).map(d => String(d || '').toLowerCase().trim()).filter(Boolean);

        const isDirectReqOrRequiredBy =
          favDepNames.has(candName) ||
          candProvideNames.some(p => favDepNames.has(p)) ||
          candReqDeps.some(d => favDirectNames.has(d));
        const isDirectOptAddon = candOptDeps.some(d => favDirectNames.has(d));
        const isSharedEcosystemDep =
          candReqDeps.some(d => favDepNames.has(d)) ||
          candOptDeps.some(d => favDepNames.has(d));

        if (isDirectReqOrRequiredBy) {
          bonus += 28;
        } else if (isDirectOptAddon) {
          bonus += 22;
        } else if (isSharedEcosystemDep) {
          bonus += 14;
        }

        if (
          explicitFavGames.size > 0 &&
          Array.from(explicitFavGames).some(g => this.filterStore.doesPackageExplicitlyTargetGame(cand, g))
        ) {
          bonus += 20;
        } else if (
          favModGames.size > 0 &&
          Array.from(favModGames).some(g => this.filterStore.doesPackageExplicitlyTargetGame(cand, g))
        ) {
          bonus += 14;
        }

        return bonus;
      }
    );

    return this.orderWithAuthorDiversity(rankedCandidates, 2, CAROUSEL_CAP);
  });

  readonly recommendedFromFavorites = computed<LuantiPackage[]>(() =>
    this.allRecommendedFromFavorites().slice(0, CAROUSEL_CAP)
  );

  private readonly userTasteProfile = computed(() => {
    const favIds = this.settingsService.favorites().map(id => id.toLowerCase());
    const dlMap = this.settingsService.downloadedPackages();
    const recentViews = this.settingsService.recentlyViewedPackages();
    const userPkgs = this.authService.currentUser()?.packages || [];
    const catalog = this.filterStore._packages();

    const pkgWeights = new Map<string, number>();
    for (const favId of favIds) {
      pkgWeights.set(favId, (pkgWeights.get(favId) || 0) + 3.0);
    }
    for (const [dlId, count] of Object.entries(dlMap)) {
      if (count > 0) {
        const dlWeight = 1.5 + Math.min(3.5, Math.log2(count + 1));
        const key = dlId.toLowerCase();
        pkgWeights.set(key, (pkgWeights.get(key) || 0) + dlWeight);
      }
    }
    for (const up of userPkgs) {
      if (up?.id) {
        const key = up.id.toLowerCase();
        pkgWeights.set(key, (pkgWeights.get(key) || 0) + 2.5);
      }
    }
    for (let i = 0; i < recentViews.length; i++) {
      const viewedKey = String(recentViews[i] || '').toLowerCase();
      if (!viewedKey) continue;
      const recencyFactor = Math.max(0.45, 1.35 - i * 0.03);
      pkgWeights.set(viewedKey, (pkgWeights.get(viewedKey) || 0) + recencyFactor);
    }

    const authorWeights = new Map<string, number>();
    const tagWeights = new Map<string, number>();
    const typeWeights: Record<string, number> = { mod: 0, game: 0, txp: 0, modpack: 0 };
    const ecosystemNames = new Set<string>();
    const preferredGames = new Set<string>();
    const explicitPrefGame = String(this.settingsService.preferredGame() || 'all').trim().toLowerCase();
    if (explicitPrefGame && explicitPrefGame !== 'all') {
      preferredGames.add(explicitPrefGame);
    }
    let totalTypeWeight = 0;

    const matchedKeys = new Set<string>();
    if (pkgWeights.size > 0 && catalog.length > 0) {
      for (const item of catalog) {
        if (isPackageDeprecated(item)) continue;
        const idLower = item.id.toLowerCase();
        const nameLower = item.name.toLowerCase();
        const weight = pkgWeights.get(idLower) || pkgWeights.get(nameLower) || 0;
        if (weight <= 0) continue;

        matchedKeys.add(idLower);
        matchedKeys.add(nameLower);

        if (!this.filterStore.isOwnedByCurrentUser(item)) {
          const authorKey = item.author.toLowerCase();
          authorWeights.set(authorKey, (authorWeights.get(authorKey) || 0) + weight);
        }

        typeWeights[item.type] = (typeWeights[item.type] || 0) + weight;
        totalTypeWeight += weight;

        ecosystemNames.add(nameLower);
        if (item.type === 'game') {
          preferredGames.add(nameLower);
        }
        for (const dep of item.dependencies || []) {
          if (dep) {
            const depLower = dep.toLowerCase();
            ecosystemNames.add(depLower);
            if (depLower.startsWith('mcl_')) preferredGames.add('mineclonia');
            else if (depLower === 'default') preferredGames.add('minetest_game');
            else if (depLower.startsWith('nc_')) preferredGames.add('nodecore');
            else if (depLower.startsWith('rp_')) preferredGames.add('repixture');
          }
        }
        for (const gs of item.game_support || []) {
          if (gs?.supports === false) continue;
          if (gs?.game?.name) preferredGames.add(gs.game.name.toLowerCase());
          if (gs?.game?.title) preferredGames.add(gs.game.title.toLowerCase());
        }

        for (const t of item.tags || []) {
          const tagKey = t.toLowerCase();
          if (tagKey === 'mod' || tagKey === 'game' || tagKey === 'txp' || tagKey === 'contentdb' || tagKey === 'git') {
            continue;
          }
          tagWeights.set(tagKey, (tagWeights.get(tagKey) || 0) + weight);
        }
      }
    }

    for (const [pkgKey, weight] of pkgWeights.entries()) {
      if (matchedKeys.has(pkgKey) || weight <= 0) continue;
      if (pkgKey.includes('/')) {
        const [authorPart, namePart] = pkgKey.split('/');
        if (authorPart) {
          authorWeights.set(authorPart, (authorWeights.get(authorPart) || 0) + weight);
        }
        if (namePart) {
          ecosystemNames.add(namePart);
        }
      } else {
        ecosystemNames.add(pkgKey);
      }
    }

    let maxTagWeight = 1;
    for (const w of tagWeights.values()) {
      if (w > maxTagWeight) maxTagWeight = w;
    }

    return {
      hasHistory: pkgWeights.size > 0 || preferredGames.size > 0,
      pkgWeights,
      authorWeights,
      tagWeights,
      maxTagWeight,
      typeWeights,
      totalTypeWeight,
      ecosystemNames,
      preferredGames
    };
  });

  getMatchScore(pkg: LuantiPackage): number {
    if (!pkg) return 85;

    const profile = this.userTasteProfile();
    const cdbScore = Number(pkg.contentdb_score || 0);

    let score = 64;

    if (cdbScore > 5) {
      score += Math.min(20, Math.log10(cdbScore + 1) * 5.8);
    } else if (pkg.score >= 1 && pkg.score <= 5) {
      score += pkg.score * 4.2;
    } else {
      const idStr = `${pkg.author}/${pkg.name}`;
      let hash = 0;
      for (let i = 0; i < idStr.length; i++) {
        hash = (hash * 31 + idStr.charCodeAt(i)) % 100;
      }
      score += 5 + (hash % 11);
    }

    if (pkg.score >= 1 && pkg.score <= 5) {
      score += (pkg.score - 3.8) * 3.0;
    }

    if (pkg.downloads > 0) {
      score += Math.min(3.0, Math.log10(pkg.downloads + 1) * 0.7);
    }

    const velocityDl = Number(pkg.score_downloads ?? pkg.luantihub_score_downloads ?? 0);
    if (velocityDl > 0) {
      score += Math.min(2.5, Math.log10(velocityDl + 1) * 0.85);
    }
    if (pkg.favorites_count && pkg.favorites_count > 0) {
      score += Math.min(2.0, Math.log10(pkg.favorites_count + 1) * 0.9);
    }

    if (pkg.conversion_rate !== undefined && pkg.conversion_rate > 0) {
      score += Math.min(2.2, pkg.conversion_rate * 3.2);
    }
    if (pkg.weekly_downloads && pkg.weekly_downloads > 0) {
      score += Math.min(1.5, Math.log10(pkg.weekly_downloads + 1) * 0.6);
    }

    const prefEngine = this.settingsService.preferredEngine();
    if (prefEngine && pkg.min_minetest_version && String(pkg.min_minetest_version).startsWith('5.')) {
      score += 1.0;
    }

    if (profile.hasHistory) {
      const pkgIdLower = pkg.id.toLowerCase();
      const pkgNameLower = pkg.name.toLowerCase();

      const directWeight = profile.pkgWeights.get(pkgIdLower) || profile.pkgWeights.get(pkgNameLower) || 0;
      if (directWeight > 0) {
        score += Math.min(7, 2.5 + directWeight * 0.9);
      }

      const authorWeight = profile.authorWeights.get(pkg.author.toLowerCase()) || 0;
      if (authorWeight > 0) {
        score += Math.min(6, 2.2 + Math.log2(authorWeight + 1) * 1.4);
      }

      let matchedTagScore = 0;
      for (const t of pkg.tags || []) {
        const w = profile.tagWeights.get(t.toLowerCase()) || 0;
        if (w > 0) {
          matchedTagScore += 2.2 + (w / profile.maxTagWeight) * 2.3;
        }
      }
      if (matchedTagScore > 0) {
        score += Math.min(12, matchedTagScore);
      }

      const isIncompatibleWithPreferredGame =
        profile.preferredGames.size > 0 &&
        (pkg.game_support || []).some(
          gs =>
            gs?.supports === false &&
            ((gs?.game?.name && profile.preferredGames.has(gs.game.name.toLowerCase())) ||
              (gs?.game?.title && profile.preferredGames.has(gs.game.title.toLowerCase())))
        );

      const inDepEcosystem =
        (pkg.dependencies || []).some(d => profile.ecosystemNames.has(d.toLowerCase())) ||
        (pkg.optional_dependencies || []).some(d => profile.ecosystemNames.has(d.toLowerCase()));
      const inGameEcosystem =
        !isIncompatibleWithPreferredGame &&
        profile.preferredGames.size > 0 && (
          profile.preferredGames.has(pkgNameLower) ||
          (pkg.game_support || []).some(gs =>
            gs?.supports !== false && (
              (gs?.game?.name && profile.preferredGames.has(gs.game.name.toLowerCase())) ||
              (gs?.game?.title && profile.preferredGames.has(gs.game.title.toLowerCase()))
            )
          ) ||
          (pkg.dependencies || []).some(d => {
            const dl = d.toLowerCase();
            return (
              (dl.startsWith('mcl_') && (profile.preferredGames.has('mineclonia') || profile.preferredGames.has('voxelibre'))) ||
              (dl === 'default' && profile.preferredGames.has('minetest_game')) ||
              (dl.startsWith('nc_') && profile.preferredGames.has('nodecore'))
            );
          })
        );
      if (inDepEcosystem || inGameEcosystem) {
        score += inDepEcosystem && inGameEcosystem ? 5 : 3.5;
      }

      if (profile.totalTypeWeight > 0) {
        const typeShare = (profile.typeWeights[pkg.type] || 0) / profile.totalTypeWeight;
        score += typeShare * 3.5;
      }

      if (isPrimarilyDependencyPackage(pkg)) {
        const likesLibrary =
          (profile.tagWeights.get('library') || 0) > 0 || (profile.tagWeights.get('api') || 0) > 0;
        if (!likesLibrary) {
          score -= isApiOrLibraryPackage(pkg) ? 14 : 10;
        }
      }

      const clamped = Math.min(99, Math.max(64, Math.round(score)));
      return isIncompatibleWithPreferredGame ? Math.max(64, clamped - 12) : clamped;
    }

    if (isPrimarilyDependencyPackage(pkg)) {
      const likesLibrary =
        (profile.tagWeights.get('library') || 0) > 0 || (profile.tagWeights.get('api') || 0) > 0;
      if (!likesLibrary) {
        score -= isApiOrLibraryPackage(pkg) ? 14 : 10;
      }
    }

    return Math.min(99, Math.max(64, Math.round(score)));
  }

  getSimilarPackages(pkg: LuantiPackage | null | undefined, limit = 4): LuantiPackage[] {
    if (!pkg) return [];
    const catalog = this.filterStore._packages();
    if (catalog.length === 0) return [];

    const SYSTEM_TAGS = new Set([
      'git',
      'github',
      'codeberg',
      'gitlab',
      'mesehub',
      'contentdb',
      'mod',
      'game',
      'txp',
      'modpack'
    ]);
    const STOP_WORDS = new Set([
      'mod',
      'mods',
      'game',
      'games',
      'luanti',
      'minetest',
      'pack',
      'adds',
      'with',
      'from',
      'that',
      'this',
      'your',
      'into',
      'more',
      'some',
      'very',
      'simple',
      'basic'
    ]);

    const selfId = (pkg.id || `${pkg.author}/${pkg.name}`).toLowerCase();
    const selfAuthor = (pkg.author || '').toLowerCase();
    const selfName = (pkg.name || '').toLowerCase();
    const selfType = pkg.type || 'mod';

    const selfTags = new Set(
      (pkg.tags || [])
        .map(t => String(t).toLowerCase().trim())
        .filter(t => Boolean(t) && !SYSTEM_TAGS.has(t))
    );

    const selfDeps = new Set(
      [...(pkg.dependencies || []), ...(pkg.optional_dependencies || []), ...(pkg.provides || [])]
        .map(d => String(d).toLowerCase().trim())
        .filter(d => Boolean(d) && d !== 'default')
    );

    const selfGames = new Set(
      (pkg.game_support || [])
        .map(gs => String(gs?.game?.id || gs?.game?.name || '').toLowerCase().trim())
        .filter(Boolean)
    );

    const extractTokens = (text: string): string[] =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, ' ')
        .split(/[_\s]+/)
        .filter(tok => tok.length >= 4 && !STOP_WORDS.has(tok));

    const selfKeywords = new Set(
      extractTokens(`${pkg.title || ''} ${pkg.name || ''} ${pkg.short_desc || ''}`)
    );

    const hideWipDeprecated = this.settingsService.hideWipDeprecated();
    const hideWarnings = this.settingsService.hideContentWarnings();
    const scored: Array<{ item: LuantiPackage; score: number; sameAuthor: boolean }> = [];

    for (const cand of catalog) {
      if (!cand || cand.status === 'delisted' || cand.status === 'flagged') continue;
      if (isPackageDeprecated(cand)) continue;
      if (this.filterStore.isOwnedByCurrentUser(cand)) continue;
      if (hideWipDeprecated && cand.dev_state === 'WIP') continue;
      if (hideWarnings && Array.isArray(cand.content_warnings) && cand.content_warnings.length > 0) continue;
      const candId = (cand.id || `${cand.author}/${cand.name}`).toLowerCase();
      if (candId === selfId) continue;
      if ((cand.author || '').toLowerCase() === selfAuthor && (cand.name || '').toLowerCase() === selfName) {
        continue;
      }

      let score = 0;

      if (cand.type === selfType) {
        score += 40;
      } else if (
        (selfType === 'mod' && cand.type === 'modpack') ||
        (selfType === 'modpack' && cand.type === 'mod')
      ) {
        score += 20;
      }

      let sharedTagCount = 0;
      if (selfTags.size > 0 && Array.isArray(cand.tags)) {
        for (const t of cand.tags) {
          const clean = String(t).toLowerCase().trim();
          if (selfTags.has(clean)) {
            sharedTagCount++;
          }
        }
      }
      if (sharedTagCount > 0) {
        score += Math.min(85, sharedTagCount * 25);
      }

      const candDeps = [
        ...(cand.dependencies || []),
        ...(cand.optional_dependencies || []),
        ...(cand.provides || [])
      ].map(d => String(d).toLowerCase().trim());

      const candName = (cand.name || '').toLowerCase();
      if (candDeps.includes(selfName) || selfDeps.has(candName)) {
        score += 30;
      }
      let sharedDepCount = 0;
      for (const d of candDeps) {
        if (d && d !== 'default' && selfDeps.has(d)) {
          sharedDepCount++;
        }
      }
      if (sharedDepCount > 0) {
        score += Math.min(45, sharedDepCount * 15);
      }

      if (selfGames.size > 0 && Array.isArray(cand.game_support)) {
        for (const gs of cand.game_support) {
          const gKey = String(gs?.game?.id || gs?.game?.name || '').toLowerCase().trim();
          if (gKey && selfGames.has(gKey)) {
            score += 12;
            break;
          }
        }
      }

      let sharedKeywordCount = 0;
      if (selfKeywords.size > 0) {
        const candTokens = extractTokens(`${cand.title || ''} ${cand.name || ''} ${cand.short_desc || ''}`);
        const seenCandTok = new Set<string>();
        for (const tok of candTokens) {
          if (!seenCandTok.has(tok) && selfKeywords.has(tok)) {
            seenCandTok.add(tok);
            sharedKeywordCount++;
          }
        }
      }
      if (sharedKeywordCount > 0) {
        score += Math.min(40, sharedKeywordCount * 10);
      }

      const sameAuthor = Boolean(selfAuthor && (cand.author || '').toLowerCase() === selfAuthor);
      if (sameAuthor) {
        score += 15;
      }

      score += Math.min(12, Math.log10((cand.downloads || 1) + 1) * 2.5) + (cand.score || 0);

      scored.push({ item: cand, score, sameAuthor });
    }

    scored.sort((a, b) => b.score - a.score || (b.item.downloads || 0) - (a.item.downloads || 0));

    const selected: LuantiPackage[] = [];
    const deferredSameAuthor: LuantiPackage[] = [];
    let sameAuthorCount = 0;

    for (const entry of scored) {
      if (selected.length >= limit) break;
      if (entry.sameAuthor && sameAuthorCount >= 1) {
        deferredSameAuthor.push(entry.item);
        continue;
      }
      if (entry.sameAuthor) {
        sameAuthorCount++;
      }
      selected.push(entry.item);
    }

    for (const fallback of deferredSameAuthor) {
      if (selected.length >= limit) break;
      selected.push(fallback);
    }

    return selected;
  }
}

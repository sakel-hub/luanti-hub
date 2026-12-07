import { Injectable, computed, inject, signal } from '@angular/core';
import {
  ContentDbTag,
  LuantiPackage,
  LuantiHubBadgeTagOption,
  PackageSource,
  SortOption,
  isRegisteredGitCommunityPackage
} from '../../models/package.model';
import { SettingsService } from '../settings.service';
import { PwaService } from '../pwa.service';
import { AuthService } from '../auth.service';
import { TranslationService } from '../../i18n/translation.service';
import { isPackageDeprecated } from '../../config/git-providers.config';
import {
  LUANTIHUB_BADGE_TAGS,
  LUANTIHUB_CONTENT_WARNINGS,
  LUANTIHUB_DEV_STATES,
  LUANTIHUB_ENGINE_VERSIONS,
  LUANTIHUB_POPULAR_GAMES,
  ORGANIC_CODE_LABEL,
  ORGANIC_CODE_TAG,
  hasOrganicCodeTag,
  inferGameSupportFromDependencies,
  stripAuthorDisplaySuffix
} from '../../config/package-utils.config';

import {
  CategoryHubContext,
  OFFICIAL_GAME_CATEGORY_TAGS,
  OFFICIAL_TXP_RESOLUTION_TAGS,
  getCategorySwimlaneRuleById,
  matchesCategoryHub,
  matchesCategorySwimlaneRule
} from '../../domain/category-swimlanes.domain';

const GAME_CATEGORY_TAG_SET = new Set(OFFICIAL_GAME_CATEGORY_TAGS.map(t => t.toLowerCase()));
const TXP_RESOLUTION_TAG_SET = new Set(OFFICIAL_TXP_RESOLUTION_TAGS.map(t => t.toLowerCase()));
const GAME_CATEGORY_ORDER = new Map(
  OFFICIAL_GAME_CATEGORY_TAGS.map((t, idx) => [t.toLowerCase(), idx])
);
const TXP_RESOLUTION_ORDER = new Map(
  OFFICIAL_TXP_RESOLUTION_TAGS.map((t, idx) => [t.toLowerCase(), idx])
);

export const PAGE_SIZE = 32;
export const CAROUSEL_CAP = 24;

export type { CategoryHubContext };

export const DEFAULT_CONTENTDB_TAGS: ContentDbTag[] = [
  ...LUANTIHUB_BADGE_TAGS.map(b => ({ name: b.name, title: b.title })),
  { name: 'category_survival', title: 'Survival Sandbox', kind: 'category', package_types: ['game'] },
  { name: 'category_creative', title: 'Creative & Building', kind: 'category', package_types: ['game'] },
  { name: 'category_adventure', title: 'Adventure & RPG', kind: 'category', package_types: ['game'] },
  { name: 'category_puzzle', title: 'Puzzle', kind: 'category', package_types: ['game'] },
  { name: 'category_action', title: 'Action & Combat', kind: 'category', package_types: ['game'] },
  { name: 'category_multiplayer', title: 'Multiplayer & Party', kind: 'category', package_types: ['game'] },
  { name: 'category_arcade', title: 'Arcade & Racing', kind: 'category', package_types: ['game'] },
  { name: 'category_learning', title: 'Learning', kind: 'category', package_types: ['game'] },
  { name: 'category_strategy', title: 'Strategy & Simulation', kind: 'category', package_types: ['game'] },
  { name: 'category_dev_tools', title: 'Developer Tools', kind: 'category', package_types: ['game'] },
  { name: 'less_than_px', title: '<16px', kind: 'feature', package_types: ['txp'] },
  { name: '16px', title: '16px', kind: 'feature', package_types: ['txp'] },
  { name: '32px', title: '32px', kind: 'feature', package_types: ['txp'] },
  { name: '64px', title: '64px', kind: 'feature', package_types: ['txp'] },
  { name: '128px', title: '128px+', kind: 'feature', package_types: ['txp'] },
  { name: 'adventure__rpg', title: 'Adventure / RPG' },
  { name: 'building', title: 'Building' },
  { name: 'building_mechanics', title: 'Building Mechanics and Tools' },
  { name: 'chat', title: 'Chat / Commands' },
  { name: 'commerce', title: 'Commerce / Economy' },
  { name: 'crafting', title: 'Crafting' },
  { name: 'creative', title: 'Creative' },
  { name: 'custom_mapgen', title: 'Custom mapgen' },
  { name: 'decorative', title: 'Decorative' },
  { name: 'developer_tools', title: 'Developer Tools' },
  { name: 'education', title: 'Education' },
  { name: 'environment', title: 'Environment / Weather' },
  { name: 'food', title: 'Food / Drinks' },
  { name: 'gamejam', title: 'Game Jam' },
  { name: 'gui', title: 'GUI' },
  { name: 'hud', title: 'HUD' },
  { name: 'inventory', title: 'Inventory' },
  { name: 'jam_combat_mod', title: 'Jam / Combat 2020' },
  { name: 'jam_game_2021', title: 'Jam / Game 2021' },
  { name: 'jam_game_2022', title: 'Jam / Game 2022' },
  { name: 'jam_game_2023', title: 'Jam / Game 2023' },
  { name: 'jam_game_2024', title: 'Jam / Game 2024' },
  { name: 'jam_game_2025', title: 'Jam / Game 2025' },
  { name: 'jam_game_2026', title: 'Jam / Game 2026' },
  { name: 'library', title: 'API / Library' },
  { name: 'magic', title: 'Magic / Enchanting' },
  { name: 'mapgen', title: 'Mapgen / Biomes / Decoration' },
  { name: 'mini-game', title: 'Mini-game' },
  { name: 'mobs', title: 'Mobs / Animals / NPCs' },
  { name: 'multiplayer', title: 'Multiplayer-focused' },
  { name: 'oneofakind__original', title: 'One-of-a-kind / Original' },
  { name: 'plants_and_farming', title: 'Plants and Farming' },
  { name: 'player_effects', title: 'Player Effects / Power Ups' },
  { name: 'puzzle', title: 'Puzzle' },
  { name: 'pve', title: 'Player vs Environment (PvE)' },
  { name: 'pvp', title: 'Player vs Player (PvP)' },
  { name: 'server_tools', title: 'Server Moderation and Tools' },
  { name: 'shooter', title: 'Shooter' },
  { name: 'simulation', title: 'Sims' },
  { name: 'singleplayer', title: 'Singleplayer-focused' },
  { name: 'sound_music', title: 'Sounds / Music' },
  { name: 'sports', title: 'Sports' },
  { name: 'storage', title: 'Storage' },
  { name: 'strategy_rts', title: 'Strategy / RTS' },
  { name: 'survival', title: 'Survival' },
  { name: 'technology', title: 'Machines / Electronics' },
  { name: 'tools', title: 'Tools / Weapons / Armor' },
  { name: 'transport', title: 'Transport' },
  { name: 'world_tools', title: 'World Maintenance and Tools' }
];

export function formatTagDisplayTitle(tagName: string): string {
  const clean = String(tagName || '').trim();
  if (!clean) return '';
  const knownBadge = LUANTIHUB_BADGE_TAGS.find(b => b.name.toLowerCase() === clean.toLowerCase());
  if (knownBadge) return knownBadge.title;
  const known = DEFAULT_CONTENTDB_TAGS.find(t => t.name.toLowerCase() === clean.toLowerCase());
  if (known) return known.title;
  const jamMatch = clean.match(/^jam_game_(\d{4})$/i);
  if (jamMatch) return `Game Jam ${jamMatch[1]}`;
  return clean
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

@Injectable({
  providedIn: 'root'
})
export class CatalogFilterStore {
  private readonly settingsService = inject(SettingsService);
  private readonly pwaService = inject(PwaService);
  private readonly authService = inject(AuthService);
  private readonly i18n = inject(TranslationService);

  readonly _packages = signal<LuantiPackage[]>([]);
  readonly _searchInput = signal<string>('');
  readonly _searchQuery = signal<string>('');
  readonly _selectedType = signal<string>('all');
  readonly _selectedSource = signal<string>('all');
  readonly _selectedTag = signal<string>('all');
  readonly _selectedGame = signal<string>('all');
  readonly _availableTags = signal<ContentDbTag[]>(DEFAULT_CONTENTDB_TAGS);
  readonly _sortBy = signal<SortOption>('downloads');
  readonly _showFavoritesOnly = signal<boolean>(false);
  readonly _browseAllGrid = signal<boolean>(false);
  readonly _selectedSwimlane = signal<string | null>(null);
  readonly _visibleCount = signal<number>(PAGE_SIZE);
  readonly _serverRecentlyAdded = signal<LuantiPackage[]>([]);

  readonly packages = this._packages.asReadonly();
  readonly searchInput = this._searchInput.asReadonly();
  readonly searchQuery = this._searchQuery.asReadonly();
  readonly selectedType = this._selectedType.asReadonly();
  readonly selectedSource = this._selectedSource.asReadonly();
  readonly selectedTag = this._selectedTag.asReadonly();
  readonly selectedGame = this._selectedGame.asReadonly();
  readonly availableTags = this._availableTags.asReadonly();
  readonly availableBadgeTags = signal<LuantiHubBadgeTagOption[]>([...LUANTIHUB_BADGE_TAGS]).asReadonly();
  readonly availableGames = signal(LUANTIHUB_POPULAR_GAMES).asReadonly();
  readonly availableDevStates = signal(LUANTIHUB_DEV_STATES).asReadonly();
  readonly availableContentWarnings = signal(LUANTIHUB_CONTENT_WARNINGS).asReadonly();
  readonly availableEngineVersions = signal(LUANTIHUB_ENGINE_VERSIONS).asReadonly();
  readonly sortBy = this._sortBy.asReadonly();
  readonly showFavoritesOnly = this._showFavoritesOnly.asReadonly();
  readonly browseAllGrid = this._browseAllGrid.asReadonly();
  readonly selectedSwimlane = this._selectedSwimlane.asReadonly();
  readonly visibleCount = this._visibleCount.asReadonly();

  readonly selectableGenreTags = computed<ContentDbTag[]>(() => {
    const badgeNames = new Set(LUANTIHUB_BADGE_TAGS.map(b => b.name.toLowerCase()));
    return this._availableTags().filter(t => !badgeNames.has(t.name.toLowerCase()));
  });

  getSelectableTagsForPackageType(
    pkgType?: string | null,
    selectedTags: readonly string[] = []
  ): ContentDbTag[] {
    const base = this.selectableGenreTags();
    const cleanType = String(pkgType || '').trim().toLowerCase();
    if (!cleanType || cleanType === 'all') {
      return base;
    }

    const selectedLower = new Set(
      (Array.isArray(selectedTags) ? selectedTags : [])
        .map(t => String(t || '').trim().toLowerCase())
        .filter(Boolean)
    );

    let filtered = base.filter(tag => {
      const lower = tag.name.toLowerCase();
      if (selectedLower.has(lower)) return true;
      if (cleanType === 'game') {
        if (TXP_RESOLUTION_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes('game')) {
          return false;
        }
        return true;
      }
      if (cleanType === 'mod' || cleanType === 'modpack') {
        if (GAME_CATEGORY_TAG_SET.has(lower) || TXP_RESOLUTION_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes(cleanType)) {
          return false;
        }
        return true;
      }
      if (cleanType === 'txp') {
        if (GAME_CATEGORY_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes('txp')) {
          return false;
        }
        return true;
      }
      return true;
    });

    if (cleanType === 'game') {
      const categoryTitles = new Set(
        filtered
          .filter(t => GAME_CATEGORY_TAG_SET.has(t.name.toLowerCase()))
          .map(t => t.title.trim().toLowerCase())
      );
      filtered = filtered.filter(t => {
        const lower = t.name.toLowerCase();
        if (GAME_CATEGORY_TAG_SET.has(lower) || selectedLower.has(lower)) return true;
        return !categoryTitles.has(t.title.trim().toLowerCase());
      });
    }

    return [...filtered].sort((a, b) => {
      const lowerA = a.name.toLowerCase();
      const lowerB = b.name.toLowerCase();
      if (cleanType === 'game') {
        const orderA = GAME_CATEGORY_ORDER.get(lowerA);
        const orderB = GAME_CATEGORY_ORDER.get(lowerB);
        if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
        if (orderA !== undefined) return -1;
        if (orderB !== undefined) return 1;
      } else if (cleanType === 'txp') {
        const orderA = TXP_RESOLUTION_ORDER.get(lowerA);
        const orderB = TXP_RESOLUTION_ORDER.get(lowerB);
        if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
        if (orderA !== undefined) return -1;
        if (orderB !== undefined) return 1;
      }
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    });
  }

  readonly hasCatalogPackages = computed(() => this._packages().length > 0);

  readonly hasActiveFilters = computed<boolean>(() => {
    return (
      this._searchQuery().trim().length > 0 ||
      this._selectedType() !== 'all' ||
      this._selectedSource() !== 'all' ||
      this._selectedTag() !== 'all' ||
      this._selectedGame() !== 'all' ||
      Boolean(this._selectedSwimlane()) ||
      this._sortBy() === 'relevance' ||
      this._sortBy() === 'created' ||
      this._showFavoritesOnly()
    );
  });

  readonly activeCategoryHub = computed<CategoryHubContext>(() => {
    const source = this._selectedSource();
    const type = this._selectedType();
    if (source === 'git' && type === 'all') return 'git';
    if (source === 'all' && (type === 'game' || type === 'mod' || type === 'txp')) {
      return type;
    }
    return 'home';
  });

  readonly isSearchGridActive = computed<boolean>(() => {
    return (
      this._browseAllGrid() ||
      Boolean(this._selectedSwimlane()) ||
      this._searchQuery().trim().length > 0 ||
      this._selectedTag() !== 'all' ||
      this._selectedGame() !== 'all' ||
      this._sortBy() !== 'downloads' ||
      this._showFavoritesOnly() ||
      (this._selectedSource() !== 'all' && this._selectedSource() !== 'git') ||
      (this._selectedSource() === 'git' && this._selectedType() !== 'all')
    );
  });

  readonly categoryScopedPackages = computed<LuantiPackage[]>(() => {
    const category = this.activeCategoryHub();
    return this._packages().filter(
      pkg =>
        pkg.status !== 'delisted' &&
        pkg.status !== 'flagged' &&
        matchesCategoryHub(pkg, category)
    );
  });

  readonly categoryAvailableTags = computed<ContentDbTag[]>(() => {
    const category = this.activeCategoryHub();
    const allTags = this._availableTags();
    if (category === 'home') return allTags;

    const scoped = this.categoryScopedPackages();
    const freq = new Map<string, number>();
    for (const pkg of scoped) {
      const seenInPkg = new Set<string>();
      for (const t of pkg.tags || []) {
        const lower = String(t || '').trim().toLowerCase();
        if (lower && !seenInPkg.has(lower)) {
          seenInPkg.add(lower);
          freq.set(lower, (freq.get(lower) || 0) + 1);
        }
      }
      for (const bt of pkg.badge_tags || []) {
        const lower = String(bt || '').trim().toLowerCase();
        if (lower && !seenInPkg.has(lower)) {
          seenInPkg.add(lower);
          freq.set(lower, (freq.get(lower) || 0) + 1);
        }
      }
      if (hasOrganicCodeTag(pkg) && !seenInPkg.has(ORGANIC_CODE_TAG)) {
        seenInPkg.add(ORGANIC_CODE_TAG);
        freq.set(ORGANIC_CODE_TAG, (freq.get(ORGANIC_CODE_TAG) || 0) + 1);
      }
    }

    const activeLower = this._selectedTag().toLowerCase();
    const isSelected = (lower: string) => activeLower !== 'all' && lower === activeLower;

    const isAllowedForCategory = (tag: ContentDbTag): boolean => {
      const lower = tag.name.toLowerCase();
      if (isSelected(lower)) return true;

      if (category === 'game') {
        if (TXP_RESOLUTION_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes('game')) {
          return false;
        }
        return true;
      }

      if (category === 'mod') {
        if (GAME_CATEGORY_TAG_SET.has(lower) || TXP_RESOLUTION_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes('mod')) {
          return false;
        }
        return true;
      }

      if (category === 'txp') {
        if (GAME_CATEGORY_TAG_SET.has(lower)) return false;
        if (tag.package_types && tag.package_types.length > 0 && !tag.package_types.includes('txp')) {
          return false;
        }
        return true;
      }

      return true;
    };

    if (scoped.length === 0) {
      return allTags.filter(isAllowedForCategory);
    }

    let filtered = allTags.filter(t => {
      if (!isAllowedForCategory(t)) return false;
      const lower = t.name.toLowerCase();
      if (isSelected(lower)) return true;
      if (category === 'game' && GAME_CATEGORY_TAG_SET.has(lower)) {
        return true;
      }
      return (freq.get(lower) || 0) > 0;
    });

    if (category === 'game') {
      const includedCategoryTitles = new Set(
        filtered
          .filter(t => GAME_CATEGORY_TAG_SET.has(t.name.toLowerCase()))
          .map(t => t.title.trim().toLowerCase())
      );
      filtered = filtered.filter(t => {
        const lower = t.name.toLowerCase();
        if (GAME_CATEGORY_TAG_SET.has(lower) || isSelected(lower)) return true;
        return !includedCategoryTitles.has(t.title.trim().toLowerCase());
      });
    }

    if (filtered.length === 0) {
      return allTags.filter(isAllowedForCategory);
    }

    return filtered.sort((a, b) => {
      const lowerA = a.name.toLowerCase();
      const lowerB = b.name.toLowerCase();

      if (category === 'game') {
        const orderA = GAME_CATEGORY_ORDER.get(lowerA);
        const orderB = GAME_CATEGORY_ORDER.get(lowerB);
        if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
        if (orderA !== undefined) return -1;
        if (orderB !== undefined) return 1;
      } else if (category === 'txp') {
        const orderA = TXP_RESOLUTION_ORDER.get(lowerA);
        const orderB = TXP_RESOLUTION_ORDER.get(lowerB);
        if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
        if (orderA !== undefined) return -1;
        if (orderB !== undefined) return 1;
      }

      const countDiff = (freq.get(lowerB) || 0) - (freq.get(lowerA) || 0);
      if (countDiff !== 0) return countDiff;
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    });
  });

  readonly authorBaseDisplayMap = computed<Map<string, string>>(() => {
    const map = new Map<string, string>();
    const officialSet = new Set<string>();
    for (const p of this._packages()) {
      const base = stripAuthorDisplaySuffix(p.author || '').toLowerCase();
      if (!base) continue;
      const isOfficial = Boolean(p.sources?.includes('official') || p.source === 'official');
      if (p.author_display_name && p.author_display_name.trim()) {
        if (isOfficial || !officialSet.has(base)) {
          map.set(base, p.author_display_name.trim());
          if (isOfficial) officialSet.add(base);
        }
      } else if (isOfficial && !officialSet.has(base)) {
        map.set(base, p.author);
        officialSet.add(base);
      }
    }
    return map;
  });

  private readonly updatedTsCache = new WeakMap<LuantiPackage, { raw: string; ms: number }>();

  getCachedUpdatedMs(pkg: LuantiPackage): number {
    const raw = pkg.updated_at || pkg.created_at || '';
    if (!raw) return 0;
    const hit = this.updatedTsCache.get(pkg);
    if (hit && hit.raw === raw) return hit.ms;
    const ms = Date.parse(String(raw)) || 0;
    this.updatedTsCache.set(pkg, { raw, ms });
    return ms;
  }

  getTagDisplayTitle(tagName: string): string {
    const clean = String(tagName || '').trim();
    if (!clean) return '';
    if (clean.toLowerCase() === ORGANIC_CODE_TAG) {
      return this.i18n.t('card.organicCodeLabel') || ORGANIC_CODE_LABEL;
    }
    const badgeMatch = this.availableBadgeTags().find(b => b.name.toLowerCase() === clean.toLowerCase());
    if (badgeMatch) return badgeMatch.title;
    const existing = this._availableTags().find(t => t.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing.title;
    return formatTagDisplayTitle(clean);
  }

  buildSearchBlob(pkg: Partial<LuantiPackage>): string {
    return [
      pkg.title || '',
      pkg.name || '',
      pkg.author || '',
      pkg.author_display_name || '',
      pkg.short_desc || '',
      pkg.license || '',
      ...(pkg.tags || []),
      ...(pkg.badge_tags || []),
      ...(pkg.badge_tags || []).map(bt => formatTagDisplayTitle(bt)),
      ...(hasOrganicCodeTag(pkg) ? ['100% organic code', 'organic'] : [])
    ]
      .join(' ')
      .toLowerCase();
  }

  isOwnedByCurrentUser(pkg: Partial<LuantiPackage> | null | undefined): boolean {
    if (!pkg) return false;
    const currentUser = this.authService.currentUser();
    if (!currentUser) return false;
    if (this.authService.isPackageAuthor(pkg)) return true;

    const normalizeBase = (h: string) =>
      String(h || '')
        .trim()
        .toLowerCase()
        .replace(/[-_](?:hub|git|dev|lab|mods?)$/i, '');

    const rawAuthor = String(pkg.author || (pkg as any).author_name || '').trim().toLowerCase();
    const rawDisplay = String(pkg.author_display_name || '').trim().toLowerCase();
    const baseAuthor = normalizeBase(rawAuthor);

    const ownedHandles = new Set<string>();
    const ownedBaseHandles = new Set<string>();
    const addHandle = (h?: string | null) => {
      const clean = String(h || '').trim().toLowerCase();
      if (!clean) return;
      ownedHandles.add(clean);
      const base = normalizeBase(clean);
      if (base) ownedBaseHandles.add(base);
    };

    addHandle(currentUser.username);
    addHandle(currentUser.display_name);
    for (const id of currentUser.identities || []) {
      if (id?.verified && id?.username) {
        addHandle(id.username);
      }
    }

    if (rawAuthor && ownedHandles.has(rawAuthor)) return true;
    if (rawDisplay && ownedHandles.has(rawDisplay)) return true;
    if (baseAuthor && ownedBaseHandles.has(baseAuthor)) return true;

    return false;
  }

  private evaluateGameCompatibility(
    pkg: Partial<LuantiPackage> | null | undefined,
    rawGameSlug: string,
    includeUniversalSupport: boolean
  ): boolean {
    const gameSlug = String(rawGameSlug || '').trim().toLowerCase();
    if (!pkg || !gameSlug || gameSlug === 'all') return includeUniversalSupport;
    const pkgName = String(pkg.name || '').toLowerCase();
    const pkgId = String(pkg.id || '').toLowerCase();
    if (pkgName === gameSlug || pkgId === gameSlug || pkgId.endsWith('/' + gameSlug)) return true;

    const supportList = Array.isArray(pkg.game_support) ? pkg.game_support : [];
    const matchesGameEntry = (gs: any, expectedSupport: boolean) => {
      if (expectedSupport ? gs?.supports === false : gs?.supports !== false) return false;
      const gName = String(gs?.game?.name || '').toLowerCase();
      const gId = String(gs?.game?.id || '').toLowerCase();
      return gName === gameSlug || gId === gameSlug || gId.endsWith('/' + gameSlug);
    };

    if (supportList.some(gs => matchesGameEntry(gs, false))) return false;
    if (includeUniversalSupport && (pkg.supports_all_games || pkg.type === 'txp')) return true;
    if (supportList.some(gs => matchesGameEntry(gs, true))) return true;

    const inferred = inferGameSupportFromDependencies([
      ...(pkg.dependencies || []),
      ...(pkg.optional_dependencies || [])
    ]);
    return inferred.some(gs => gs.supports !== false && gs.game.name.toLowerCase() === gameSlug);
  }

  doesPackageExplicitlyTargetGame(pkg: Partial<LuantiPackage> | null | undefined, rawGameSlug: string): boolean {
    return this.evaluateGameCompatibility(pkg, rawGameSlug, false);
  }

  doesPackageSupportGame(pkg: Partial<LuantiPackage> | null | undefined, rawGameSlug: string): boolean {
    return this.evaluateGameCompatibility(pkg, rawGameSlug, true);
  }

  readonly recentlyAddedPackages = computed<LuantiPackage[]>(() => {
    const serverList = this._serverRecentlyAdded();
    const list = this._packages();
    const recentDiscoveries = this.pwaService.recentDiscoveredPackages();
    const byLowerId = new Map<string, LuantiPackage>();
    for (const p of list) {
      byLowerId.set(p.id.toLowerCase(), p);
    }

    const pickNewerIso = (a?: string, b?: string): string | undefined => {
      if (!a) return b;
      if (!b) return a;
      const msA = Date.parse(String(a));
      const msB = Date.parse(String(b));
      if (Number.isFinite(msA) && Number.isFinite(msB)) {
        return msA >= msB ? a : b;
      }
      return a || b;
    };

    const serverRankById = new Map<string, number>();
    const candidatesById = new Map<string, LuantiPackage>();
    for (const [idx, item] of serverList.entries()) {
      const key = item.id.toLowerCase();
      serverRankById.set(key, idx);
      const live = byLowerId.get(key);
      const mergedItem = live
        ? {
            ...item,
            ...live,
            created_at: pickNewerIso(item.created_at, live.created_at),
            downloads: Math.max(live.downloads || 0, item.downloads || 0)
          }
        : item;
      if (!isPackageDeprecated(mergedItem)) {
        candidatesById.set(key, mergedItem);
      }
    }

    for (const pkg of list) {
      const isPureGit = pkg.source === 'git' && !pkg.sources?.includes('official');
      const allowCreatedAt = isPureGit || serverList.length === 0;
      if (allowCreatedAt && pkg.created_at && !isPackageDeprecated(pkg)) {
        const key = pkg.id.toLowerCase();
        const existing = candidatesById.get(key);
        candidatesById.set(
          key,
          existing
            ? {
                ...existing,
                ...pkg,
                created_at: pickNewerIso(existing.created_at, pkg.created_at)
              }
            : pkg
        );
      }
    }

    const nowMs = Date.now();
    const maxDiscoveryAgeMs = 7 * 24 * 60 * 60 * 1000;
    for (const [lowerId, discoveredAtMs] of Object.entries(recentDiscoveries || {})) {
      if (!Number.isFinite(discoveredAtMs) || discoveredAtMs <= 0 || nowMs - discoveredAtMs > maxDiscoveryAgeMs) {
        continue;
      }
      const inCandidates = candidatesById.get(lowerId);
      if (inCandidates?.created_at) {
        continue;
      }
      const existing = inCandidates || byLowerId.get(lowerId);
      if (!existing || isPackageDeprecated(existing)) continue;
      const discoveredIso = new Date(discoveredAtMs).toISOString();
      candidatesById.set(lowerId, {
        ...existing,
        created_at: pickNewerIso(existing.created_at, discoveredIso)
      });
    }

    return Array.from(candidatesById.values())
      .sort((a, b) => {
        const timeA = a.created_at ? Date.parse(String(a.created_at)) || 0 : 0;
        const timeB = b.created_at ? Date.parse(String(b.created_at)) || 0 : 0;
        if (timeB !== timeA) return timeB - timeA;
        const rankA = serverRankById.get(a.id.toLowerCase()) ?? 9999;
        const rankB = serverRankById.get(b.id.toLowerCase()) ?? 9999;
        return rankA - rankB;
      })
      .slice(0, CAROUSEL_CAP);
  });

  filterCatalogList(sourceList: readonly LuantiPackage[]): LuantiPackage[] {
    const q = this._searchQuery().trim().toLowerCase();
    const type = this._selectedType();
    const source = this._selectedSource();
    const tag = this._selectedTag().toLowerCase();
    const game = this._selectedGame().toLowerCase();
    const hideWipDeprecated = this.settingsService.hideWipDeprecated();
    const hideWarnings = this.settingsService.hideContentWarnings();
    const sortBy = this._sortBy();
    const favsOnly = this._showFavoritesOnly();
    const favSet = favsOnly
      ? new Set(this.settingsService.favorites().map(id => id.toLowerCase()))
      : null;

    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const tagKeyword = tag !== 'all' ? tag.replace(/_/g, ' ') : '';
    const activeRowRule = getCategorySwimlaneRuleById(this._selectedSwimlane());
    const explicitGameMatcher = (p: Partial<LuantiPackage>, gameSlug: string) =>
      this.doesPackageExplicitlyTargetGame(p, gameSlug);

    const filtered = sourceList.filter(pkg => {
      if (pkg.status === 'delisted' || pkg.status === 'flagged') return false;
      if (activeRowRule) {
        if (isPackageDeprecated(pkg)) return false;
        if (!matchesCategoryHub(pkg, activeRowRule.category)) return false;
        if (!matchesCategorySwimlaneRule(pkg, activeRowRule, explicitGameMatcher)) return false;
      }
      if (favSet && !favSet.has(pkg.id.toLowerCase()) && !favSet.has(pkg.name.toLowerCase())) {
        return false;
      }
      if (hideWipDeprecated && (pkg.dev_state === 'WIP' || isPackageDeprecated(pkg))) {
        return false;
      }
      if (hideWarnings && Array.isArray(pkg.content_warnings) && pkg.content_warnings.length > 0) {
        return false;
      }
      if (type !== 'all' && pkg.type !== type) return false;
      if (source === 'git') {
        if (!isRegisteredGitCommunityPackage(pkg)) return false;
      } else if (
        source !== 'all' &&
        pkg.source !== source &&
        !pkg.sources?.includes(source as PackageSource)
      ) {
        return false;
      }
      if (game !== 'all' && !this.doesPackageSupportGame(pkg, game)) {
        return false;
      }

      if (tag !== 'all') {
        if (tag === ORGANIC_CODE_TAG) {
          if (!hasOrganicCodeTag(pkg)) return false;
        } else {
          const hasExactTag =
            pkg.tags?.some(t => t.toLowerCase() === tag || t.toLowerCase() === tagKeyword) ||
            pkg.badge_tags?.some(bt => bt.toLowerCase() === tag || bt.toLowerCase() === tagKeyword);
          if (tag.startsWith('category_') || TXP_RESOLUTION_TAG_SET.has(tag)) {
            if (!hasExactTag) return false;
          } else {
            const matchesSearchBlob = Boolean(
              pkg._searchBlob && (pkg._searchBlob.includes(tag) || pkg._searchBlob.includes(tagKeyword))
            );
            if (!hasExactTag && !matchesSearchBlob) return false;
          }
        }
      }

      if (terms.length > 0) {
        const blob = pkg._searchBlob || '';
        for (let i = 0; i < terms.length; i++) {
          if (!blob.includes(terms[i])) return false;
        }
      }
      return true;
    });

    const recentCreatedMsById = new Map<string, number>();
    const recentRankById = new Map<string, number>();
    if (sortBy === 'created') {
      for (const [idx, item] of this.recentlyAddedPackages().entries()) {
        const key = item.id.toLowerCase();
        recentRankById.set(key, idx);
        const ms = item?.created_at ? Date.parse(String(item.created_at)) : 0;
        if (ms > 0) {
          recentCreatedMsById.set(key, ms);
        }
      }
    }

    if (sortBy === 'relevance') {
      return filtered;
    }

    return filtered.sort((a, b) => {
      if (sortBy === 'score') {
        return (b.score || 0) - (a.score || 0) || (b.contentdb_score || 0) - (a.contentdb_score || 0) || (b.downloads || 0) - (a.downloads || 0);
      }
      if (sortBy === 'created') {
        const keyA = a.id.toLowerCase();
        const keyB = b.id.toLowerCase();
        const isPureGitA = a.source === 'git' && !a.sources?.includes('official');
        const isPureGitB = b.source === 'git' && !b.sources?.includes('official');
        const timeA =
          recentCreatedMsById.get(keyA) ||
          ((isPureGitA || !a.sources?.includes('git')) && a.created_at ? Date.parse(String(a.created_at)) : 0) ||
          0;
        const timeB =
          recentCreatedMsById.get(keyB) ||
          ((isPureGitB || !b.sources?.includes('git')) && b.created_at ? Date.parse(String(b.created_at)) : 0) ||
          0;
        if (timeB !== timeA) return timeB - timeA;
        const rankA = recentRankById.get(keyA) ?? 9999;
        const rankB = recentRankById.get(keyB) ?? 9999;
        if (rankA !== rankB) return rankA - rankB;
        return (b.downloads || 0) - (a.downloads || 0);
      }
      if (sortBy === 'updated') {
        const timeA = this.getCachedUpdatedMs(a);
        const timeB = this.getCachedUpdatedMs(b);
        return timeB - timeA || (b.downloads || 0) - (a.downloads || 0);
      }
      if (sortBy === 'title') {
        return (a.title || a.name).localeCompare(b.title || b.name);
      }
      return (b.downloads || 0) - (a.downloads || 0) || (b.contentdb_score || 0) - (a.contentdb_score || 0);
    });
  }

  readonly filteredPackages = computed<LuantiPackage[]>(() => this.filterCatalogList(this._packages()));
}

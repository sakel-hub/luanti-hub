import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  computeServerSimilarityScore,
  matchesPackageOnServer,
  scoreServerFuzzyQuery
} from '../domain/server-fuzzy-search.domain';
import {
  canonicalGameAliases,
  normalizeRawServerListSnapshot
} from '../domain/server-text.domain';
import { LuantiPackage } from '../models/package.model';
import {
  PublicServerEntry,
  ServerListSnapshot,
  ServerListTotals,
  ServerRegionCode,
  ServerSnapshotSource,
  ServerSortField,
  ServerViewMode,
  SortDirection
} from '../models/server.model';
import { TranslationService } from '../i18n/translation.service';
import { PackageService } from './package.service';
import { PwaService } from './pwa.service';
import { SettingsService } from './settings.service';

const UPSTREAM_FALLBACK_URL = 'https://servers.luanti.org/list';
const AUTO_REFRESH_INTERVAL_MS = 60_000;
const SERVERS_PAGE_SIZE = 40;
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export interface ServerFilterCountOption {
  value: string;
  label: string;
  count: number;
}

export interface ServerRegionCountOption {
  region: ServerRegionCode;
  count: number;
  players: number;
}

const DEFAULT_SORT_DIRECTION: Record<ServerSortField, SortDirection> = {
  rank: 'asc',
  name: 'asc',
  address: 'asc',
  clients: 'desc',
  version: 'desc',
  mods: 'desc',
  uptime: 'desc',
  game_time: 'desc',
  ping: 'asc'
};

@Injectable({
  providedIn: 'root'
})
export class ServerListService {
  private readonly packageService = inject(PackageService);
  private readonly settingsService = inject(SettingsService);
  private readonly pwaService = inject(PwaService);
  private readonly i18n = inject(TranslationService, { optional: true });
  private readonly router = inject(Router, { optional: true });

  private readonly _servers = signal<PublicServerEntry[]>([]);
  private readonly _total = signal<ServerListTotals>({ servers: 0, clients: 0 });
  private readonly _totalMax = signal<ServerListTotals>({ servers: 0, clients: 0 });
  private readonly _fetchedAt = signal<string | null>(null);
  private readonly _fetchedAtMs = signal<number>(0);
  private readonly _dataSource = signal<ServerSnapshotSource | null>(null);
  private readonly _isStale = signal<boolean>(false);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isRefreshing = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  private readonly _searchQuery = signal<string>('');
  private readonly _selectedGame = signal<string>('all');
  private readonly _selectedRegion = signal<ServerRegionCode | 'all'>('all');
  private readonly _selectedVersion = signal<string>('all');
  private readonly _selectedModFilter = signal<string>('');
  private readonly _similarToServerId = signal<string | null>(null);

  private readonly _onlyWithPlayers = signal<boolean>(false);
  private readonly _onlyNoPassword = signal<boolean>(false);
  private readonly _onlyCreative = signal<boolean>(false);
  private readonly _onlyPvp = signal<boolean>(false);
  private readonly _onlyDamage = signal<boolean>(false);
  private readonly _onlyWithMods = signal<boolean>(false);
  private readonly _onlyDedicated = signal<boolean>(false);
  private readonly _onlyFavorites = signal<boolean>(false);

  private readonly _sortField = signal<ServerSortField>('rank');
  private readonly _sortDirection = signal<SortDirection>('asc');
  private readonly _expandedServerIds = signal<Set<string>>(new Set());
  private readonly _activeServer = signal<PublicServerEntry | null>(null);
  private readonly _visibleCount = signal<number>(SERVERS_PAGE_SIZE);
  private readonly _lastUpdatedSecondsAgo = signal<number>(0);
  private readonly _copiedServerId = signal<string | null>(null);
  private readonly _copyAnnouncement = signal<string>('');
  private readonly _sortAnnouncement = signal<string>('');

  // Public readonly signals
  readonly servers = this._servers.asReadonly();
  readonly total = this._total.asReadonly();
  readonly totalMax = this._totalMax.asReadonly();
  readonly fetchedAt = this._fetchedAt.asReadonly();
  readonly dataSource = this._dataSource.asReadonly();
  readonly isStale = this._isStale.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isRefreshing = this._isRefreshing.asReadonly();
  readonly error = this._error.asReadonly();

  readonly searchQuery = this._searchQuery.asReadonly();
  readonly selectedGame = this._selectedGame.asReadonly();
  readonly selectedRegion = this._selectedRegion.asReadonly();
  readonly selectedVersion = this._selectedVersion.asReadonly();
  readonly selectedModFilter = this._selectedModFilter.asReadonly();
  readonly similarToServerId = this._similarToServerId.asReadonly();

  readonly onlyWithPlayers = this._onlyWithPlayers.asReadonly();
  readonly onlyNoPassword = this._onlyNoPassword.asReadonly();
  readonly onlyCreative = this._onlyCreative.asReadonly();
  readonly onlyPvp = this._onlyPvp.asReadonly();
  readonly onlyDamage = this._onlyDamage.asReadonly();
  readonly onlyWithMods = this._onlyWithMods.asReadonly();
  readonly onlyDedicated = this._onlyDedicated.asReadonly();
  readonly onlyFavorites = this._onlyFavorites.asReadonly();

  readonly sortField = this._sortField.asReadonly();
  readonly sortDirection = this._sortDirection.asReadonly();
  readonly expandedServerIds = this._expandedServerIds.asReadonly();
  readonly activeServer = this._activeServer.asReadonly();
  readonly visibleCount = this._visibleCount.asReadonly();
  readonly lastUpdatedSecondsAgo = this._lastUpdatedSecondsAgo.asReadonly();
  readonly copiedServerId = this._copiedServerId.asReadonly();
  readonly copyAnnouncement = this._copyAnnouncement.asReadonly();
  readonly sortAnnouncement = this._sortAnnouncement.asReadonly();

  readonly autoRefreshEnabled = this.settingsService.serverAutoRefresh;
  readonly viewMode = this.settingsService.serverViewMode;

  private inFlightLoad: Promise<void> | null = null;
  private loadRequestSeq = 0;
  private refreshIntervalId: ReturnType<typeof setInterval> | null = null;
  private tickIntervalId: ReturnType<typeof setInterval> | null = null;
  private copiedResetTimer: ReturnType<typeof setTimeout> | null = null;
  private lastVisibilityListener: (() => void) | null = null;
  private autoRefreshRefCount = 0;
  private lastCopyText = '';
  private lastSortText = '';
  private pendingDeepLinkServerId: string | null = null;
  private lastPushedServersUrl: string | null = null;

  // Derived catalog lookup for instant Game & Mod -> LuantiHub Package cross-linking
  readonly catalogLookup = computed(() => {
    const gamesBySlug = new Map<string, LuantiPackage>();
    const modsBySlug = new Map<string, LuantiPackage>();

    const preferPkg = (map: Map<string, LuantiPackage>, rawKey: string, pkg: LuantiPackage) => {
      const key = String(rawKey || '').trim().toLowerCase();
      if (!key) return;
      const existing = map.get(key);
      if (!existing || (pkg.downloads || 0) > (existing.downloads || 0)) {
        map.set(key, pkg);
      }
    };

    const packages = this.packageService.packages();
    for (let i = 0; i < packages.length; i++) {
      const pkg = packages[i];
      if (!pkg || pkg.status === 'delisted') continue;
      if (pkg.type === 'game') {
        for (const alias of canonicalGameAliases(pkg.name)) {
          preferPkg(gamesBySlug, alias, pkg);
        }
      } else if (pkg.type === 'mod' || pkg.type === 'modpack') {
        preferPkg(modsBySlug, pkg.name, pkg);
        preferPkg(modsBySlug, pkg.name.replace(/-/g, '_'), pkg);
        if (Array.isArray(pkg.provides)) {
          for (const prov of pkg.provides) {
            preferPkg(modsBySlug, prov, pkg);
            preferPkg(modsBySlug, prov.replace(/-/g, '_'), pkg);
          }
        }
      }
    }

    return { gamesBySlug, modsBySlug };
  });

  readonly activeServerCount = computed(() => {
    const list = this._servers();
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].clients > 0) count++;
    }
    return count;
  });

  readonly regionCounts = computed<ServerRegionCountOption[]>(() => {
    const map = new Map<ServerRegionCode, { count: number; players: number }>();
    for (const srv of this._servers()) {
      const prev = map.get(srv.geo_continent) ?? { count: 0, players: 0 };
      prev.count += 1;
      prev.players += srv.clients;
      map.set(srv.geo_continent, prev);
    }
    return Array.from(map.entries())
      .map(([region, stats]) => ({ region, count: stats.count, players: stats.players }))
      .sort((a, b) => b.count - a.count || a.region.localeCompare(b.region));
  });

  readonly availableGames = computed<ServerFilterCountOption[]>(() => {
    const map = new Map<string, number>();
    for (const srv of this._servers()) {
      const g = (srv.gameid || 'unknown').trim();
      if (!g) continue;
      map.set(g, (map.get(g) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([value, count]) => ({ value, label: value, count }))
      .sort((a, b) => b.count - a.count || COLLATOR.compare(a.label, b.label));
  });

  readonly availableVersions = computed<ServerFilterCountOption[]>(() => {
    const map = new Map<string, number>();
    for (const srv of this._servers()) {
      const v = this.extractMajorMinorVersion(srv.version);
      if (!v) continue;
      map.set(v, (map.get(v) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([value, count]) => ({ value, label: value, count }))
      .sort((a, b) => COLLATOR.compare(b.value, a.value));
  });

  readonly similarReferenceServer = computed<PublicServerEntry | null>(() => {
    const refId = this._similarToServerId();
    if (!refId) return null;
    const lower = refId.toLowerCase();
    return this._servers().find(s => s.id === lower) ?? null;
  });

  readonly hasActiveFilters = computed<boolean>(() =>
    Boolean(
      this._searchQuery().trim() ||
      this._selectedGame() !== 'all' ||
      this._selectedRegion() !== 'all' ||
      this._selectedVersion() !== 'all' ||
      this._selectedModFilter().trim() ||
      this._similarToServerId() ||
      this._onlyWithPlayers() ||
      this._onlyNoPassword() ||
      this._onlyCreative() ||
      this._onlyPvp() ||
      this._onlyDamage() ||
      this._onlyWithMods() ||
      this._onlyDedicated() ||
      this._onlyFavorites()
    )
  );

  readonly filteredServers = computed<PublicServerEntry[]>(() => {
    const all = this._servers();
    if (all.length === 0) return [];

    const query = this._searchQuery().trim();
    const gameFilter = this._selectedGame().toLowerCase();
    const regionFilter = this._selectedRegion();
    const versionFilter = this._selectedVersion();
    const modFilter = this._selectedModFilter().trim().toLowerCase();
    const similarRef = this.similarReferenceServer();
    const favSet = this.settingsService.favoriteServerSet();

    const onlyPlayers = this._onlyWithPlayers();
    const onlyNoPwd = this._onlyNoPassword();
    const onlyCreative = this._onlyCreative();
    const onlyPvp = this._onlyPvp();
    const onlyDamage = this._onlyDamage();
    const onlyMods = this._onlyWithMods();
    const onlyDed = this._onlyDedicated();
    const onlyFavs = this._onlyFavorites();

    const gameAliasesFilter = gameFilter !== 'all' ? new Set(canonicalGameAliases(gameFilter)) : null;

    const scored: Array<{ server: PublicServerEntry; fuzzyScore: number; similarityScore: number }> = [];

    for (let i = 0; i < all.length; i++) {
      const s = all[i];

      if (onlyPlayers && s.clients <= 0) continue;
      if (onlyNoPwd && s.password) continue;
      if (onlyCreative && !s.creative) continue;
      if (onlyPvp && !s.pvp) continue;
      if (onlyDamage && !s.damage) continue;
      if (onlyMods && (!s.mods || s.mods.length === 0)) continue;
      if (onlyDed && s.dedicated !== true) continue;
      if (onlyFavs && !favSet.has(s.id)) continue;

      if (regionFilter !== 'all' && s.geo_continent !== regionFilter) continue;

      if (gameAliasesFilter) {
        const srvAliases = canonicalGameAliases(s.gameid);
        if (!srvAliases.some(a => gameAliasesFilter.has(a))) continue;
      }

      if (versionFilter !== 'all' && this.extractMajorMinorVersion(s.version) !== versionFilter) {
        continue;
      }

      if (modFilter) {
        if (!s.mods || !s.mods.some(m => m.toLowerCase() === modFilter || m.toLowerCase().replace(/-/g, '_') === modFilter.replace(/-/g, '_'))) {
          continue;
        }
      }

      let similarityScore = 0;
      if (similarRef) {
        if (s.id === similarRef.id) continue;
        similarityScore = computeServerSimilarityScore(similarRef, s);
        if (similarityScore < 16) continue;
      }

      let fuzzyScore = 0;
      if (query) {
        const match = scoreServerFuzzyQuery(s, query);
        if (!match.matched) continue;
        fuzzyScore = match.score;
      }

      scored.push({ server: s, fuzzyScore, similarityScore });
    }

    const field = this._sortField();
    const dir = this._sortDirection();
    const factor = dir === 'asc' ? 1 : -1;

    scored.sort((a, b) => {
      // When "Find Similar Servers" is active and sort is default rank, sort by similarity first
      if (similarRef && field === 'rank' && dir === 'asc') {
        const diff = b.similarityScore - a.similarityScore;
        if (diff !== 0) return diff;
        return b.server.clients - a.server.clients || a.server.rank - b.server.rank;
      }

      // When actively fuzzy-searching and sort is default rank, sort by fuzzy relevance first
      if (query && field === 'rank' && dir === 'asc') {
        const diff = b.fuzzyScore - a.fuzzyScore;
        if (diff !== 0) return diff;
        return b.server.clients - a.server.clients || a.server.rank - b.server.rank;
      }

      return this.compareServersByField(a.server, b.server, field, factor);
    });

    return scored.map(item => item.server);
  });

  readonly paginatedServers = computed<PublicServerEntry[]>(() =>
    this.filteredServers().slice(0, this._visibleCount())
  );

  readonly remainingCount = computed<number>(() =>
    Math.max(0, this.filteredServers().length - this.paginatedServers().length)
  );

  private extractMajorMinorVersion(version: string): string {
    const match = String(version || '').match(/^(\d+\.\d+)/);
    return match ? match[1] : '';
  }

  private compareNullableNumber(a: number | null, b: number | null, factor: number): number {
    const aNull = a === null || !Number.isFinite(a);
    const bNull = b === null || !Number.isFinite(b);
    if (aNull && bNull) return 0;
    if (aNull) return 1; // Always push missing data to the bottom
    if (bNull) return -1;
    return (a - b) * factor;
  }

  private compareServersByField(
    a: PublicServerEntry,
    b: PublicServerEntry,
    field: ServerSortField,
    factor: number
  ): number {
    let cmp = 0;
    switch (field) {
      case 'name':
        cmp = COLLATOR.compare(a.name, b.name) * factor;
        break;
      case 'address':
        cmp = COLLATOR.compare(a.display_address, b.display_address) * factor;
        break;
      case 'clients':
        cmp = (a.clients - b.clients) * factor;
        if (cmp === 0) cmp = (a.clients_max - b.clients_max) * factor;
        break;
      case 'version':
        cmp = COLLATOR.compare(a.version, b.version) * factor;
        if (cmp === 0) cmp = COLLATOR.compare(a.gameid, b.gameid) * factor;
        break;
      case 'mods':
        cmp = this.compareNullableNumber(
          a.mods ? a.mods.length : null,
          b.mods ? b.mods.length : null,
          factor
        );
        break;
      case 'uptime':
        cmp = this.compareNullableNumber(a.uptime, b.uptime, factor);
        break;
      case 'game_time':
        cmp = this.compareNullableNumber(a.game_time, b.game_time, factor);
        break;
      case 'ping':
        cmp = this.compareNullableNumber(a.ping, b.ping, factor);
        break;
      case 'rank':
      default:
        cmp = (a.rank - b.rank) * factor;
        break;
    }
    return cmp !== 0 ? cmp : a.rank - b.rank;
  }

  findCatalogPackageForGame(gameid: string): LuantiPackage | null {
    if (!gameid) return null;
    const { gamesBySlug } = this.catalogLookup();
    for (const alias of canonicalGameAliases(gameid)) {
      const hit = gamesBySlug.get(alias);
      if (hit) return hit;
    }
    return null;
  }

  findCatalogPackageForMod(modName: string): LuantiPackage | null {
    const clean = String(modName || '').trim().toLowerCase();
    if (!clean) return null;
    const { modsBySlug } = this.catalogLookup();
    return modsBySlug.get(clean) ?? modsBySlug.get(clean.replace(/-/g, '_')) ?? null;
  }

  countMatchedMods(server: PublicServerEntry): number {
    if (!server.mods || server.mods.length === 0) return 0;
    const { modsBySlug } = this.catalogLookup();
    let count = 0;
    for (let i = 0; i < server.mods.length; i++) {
      const lower = server.mods[i].toLowerCase();
      if (modsBySlug.has(lower) || modsBySlug.has(lower.replace(/-/g, '_'))) {
        count++;
      }
    }
    return count;
  }

  getServersUsingPackage(pkg: LuantiPackage): PublicServerEntry[] {
    if (!pkg || pkg.type === 'txp') return [];
    const matched = this._servers().filter(srv =>
      matchesPackageOnServer(srv, pkg.name, pkg.type, pkg.provides)
    );
    return matched.sort((a, b) => b.clients - a.clients || a.rank - b.rank);
  }

  getSimilarityScore(server: PublicServerEntry): number {
    const ref = this.similarReferenceServer();
    if (!ref) return 0;
    return computeServerSimilarityScore(ref, server);
  }

  searchServersQuick(query: string, limit = 5): PublicServerEntry[] {
    const clean = String(query || '').trim();
    if (!clean) return [];
    const maxItems = Math.max(1, Math.min(25, Math.trunc(limit)));
    const matches: Array<{ server: PublicServerEntry; score: number }> = [];
    const list = this._servers();
    for (let i = 0; i < list.length; i++) {
      const res = scoreServerFuzzyQuery(list[i], clean);
      if (res.matched) {
        matches.push({ server: list[i], score: res.score });
      }
    }
    matches.sort((a, b) => b.score - a.score || b.server.clients - a.server.clients || a.server.rank - b.server.rank);
    return matches.slice(0, maxItems).map(m => m.server);
  }

  async ensureLoaded(signal?: AbortSignal): Promise<void> {
    if (this._servers().length > 0) return;
    await this.loadServers(false, signal);
  }

  async loadServers(forceRefresh = false, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    if (this.inFlightLoad && !forceRefresh) {
      return this.inFlightLoad;
    }

    const seq = ++this.loadRequestSeq;
    const isInitial = this._servers().length === 0;
    if (isInitial) {
      this._isLoading.set(true);
    } else {
      this._isRefreshing.set(true);
    }
    this._error.set(null);

    const task = (async () => {
      try {
        const snapshot = await this.fetchSnapshotWithFallback(forceRefresh, signal);
        if (!snapshot || seq !== this.loadRequestSeq) return;
        this.applySnapshot(snapshot);
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted || seq !== this.loadRequestSeq) return;
        if (this._servers().length === 0) {
          this._error.set(err?.message || 'Unable to load public server list.');
        }
      } finally {
        if (seq === this.loadRequestSeq) {
          this._isLoading.set(false);
          this._isRefreshing.set(false);
          this.inFlightLoad = null;
        }
      }
    })();

    this.inFlightLoad = task;
    return task;
  }

  private async fetchSnapshotWithFallback(
    forceRefresh: boolean,
    signal?: AbortSignal
  ): Promise<ServerListSnapshot | null> {
    const edgeUrl = forceRefresh ? '/api/servers?refresh=1' : '/api/servers';

    try {
      const edgeRes = await fetch(edgeUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal
      });
      const edgeContentType = (edgeRes.headers.get('content-type') || '').toLowerCase();
      if (edgeRes.ok && edgeContentType.includes('json')) {
        const data = await edgeRes.json();
        if (data && Array.isArray(data.list)) {
          return data as ServerListSnapshot;
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw err;
      }
      // Fall through to direct upstream fallback (e.g., local ng serve without Pages Functions)
    }

    const directRes = await fetch(UPSTREAM_FALLBACK_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal
    });
    if (!directRes.ok) {
      throw new Error(`Server list upstream returned HTTP ${directRes.status}`);
    }
    const raw = await directRes.json();
    return normalizeRawServerListSnapshot(raw, new Date().toISOString(), 'direct', false);
  }

  private applySnapshot(snapshot: ServerListSnapshot): void {
    const list = Array.isArray(snapshot.list) ? snapshot.list : [];
    this._servers.set(list);
    this._total.set(snapshot.total || { servers: list.length, clients: 0 });
    this._totalMax.set(snapshot.total_max || { servers: list.length, clients: 0 });
    this._fetchedAt.set(snapshot.fetched_at || new Date().toISOString());
    const parsedMs = Date.parse(snapshot.fetched_at || '');
    this._fetchedAtMs.set(Number.isFinite(parsedMs) ? parsedMs : Date.now());
    this._lastUpdatedSecondsAgo.set(
      Math.max(0, Math.floor((Date.now() - this._fetchedAtMs()) / 1000))
    );
    this._dataSource.set(snapshot.source || 'upstream');
    this._isStale.set(Boolean(snapshot.stale));
    this._error.set(null);

    // Keep open ServerDetailModal synced with latest metrics
    const currentActive = this._activeServer();
    if (currentActive) {
      const updated = list.find(s => s.id === currentActive.id);
      if (updated) this._activeServer.set(updated);
    }

    // Resolve deep-linked ?server=host:port once loaded
    if (this.pendingDeepLinkServerId) {
      const targetId = this.pendingDeepLinkServerId.toLowerCase();
      this.pendingDeepLinkServerId = null;
      const hit = list.find(s => s.id === targetId);
      if (hit) {
        this._activeServer.set(hit);
      }
    }
  }

  startAutoRefreshLoop(): void {
    this.autoRefreshRefCount++;
    if (this.autoRefreshRefCount > 1 || typeof window === 'undefined') return;

    this.tickIntervalId = setInterval(() => {
      const ts = this._fetchedAtMs();
      if (ts > 0) {
        this._lastUpdatedSecondsAgo.set(Math.max(0, Math.floor((Date.now() - ts) / 1000)));
      }
    }, 1000);

    this.refreshIntervalId = setInterval(() => {
      if (!this.settingsService.serverAutoRefresh()) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      void this.loadServers(false);
    }, AUTO_REFRESH_INTERVAL_MS);

    if (typeof document !== 'undefined') {
      const onVisChange = () => {
        if (document.hidden || !this.settingsService.serverAutoRefresh()) return;
        const ageMs = Date.now() - this._fetchedAtMs();
        if (this._fetchedAtMs() > 0 && ageMs >= AUTO_REFRESH_INTERVAL_MS) {
          void this.loadServers(false);
        }
      };
      document.addEventListener('visibilitychange', onVisChange);
      this.lastVisibilityListener = () =>
        document.removeEventListener('visibilitychange', onVisChange);
    }
  }

  stopAutoRefreshLoop(): void {
    this.autoRefreshRefCount = Math.max(0, this.autoRefreshRefCount - 1);
    if (this.autoRefreshRefCount > 0) return;
    if (this.refreshIntervalId) {
      clearInterval(this.refreshIntervalId);
      this.refreshIntervalId = null;
    }
    if (this.tickIntervalId) {
      clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
    if (this.lastVisibilityListener) {
      this.lastVisibilityListener();
      this.lastVisibilityListener = null;
    }
  }

  setAutoRefreshEnabled(enabled: boolean): void {
    this.settingsService.setServerAutoRefresh(enabled);
  }

  setViewMode(mode: ServerViewMode): void {
    this.settingsService.setServerViewMode(mode);
    this.syncRouteQueryParams(true);
  }

  setSearchQuery(query: string, syncUrl = true): void {
    this._searchQuery.set(query);
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    if (syncUrl) this.syncRouteQueryParams(true);
  }

  setGameFilter(game: string, syncUrl = true): void {
    this._selectedGame.set(game || 'all');
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    if (syncUrl) this.syncRouteQueryParams(true);
  }

  setRegionFilter(region: ServerRegionCode | 'all', syncUrl = true): void {
    this._selectedRegion.set(region || 'all');
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    if (syncUrl) this.syncRouteQueryParams(true);
  }

  setVersionFilter(version: string, syncUrl = true): void {
    this._selectedVersion.set(version || 'all');
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    if (syncUrl) this.syncRouteQueryParams(true);
  }

  setModFilter(modName: string, syncUrl = true): void {
    this._selectedModFilter.set(modName.trim());
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    if (syncUrl) this.syncRouteQueryParams(true);
  }

  findSimilarServers(server: PublicServerEntry): void {
    this._similarToServerId.set(server.id);
    this._sortField.set('rank');
    this._sortDirection.set('asc');
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    this._activeServer.set(null);
    this.syncRouteQueryParams(false);
  }

  clearSimilarFilter(): void {
    this._similarToServerId.set(null);
    this.syncRouteQueryParams(true);
  }

  toggleFilterFlag(
    flag:
      | 'players'
      | 'nopassword'
      | 'creative'
      | 'pvp'
      | 'damage'
      | 'mods'
      | 'dedicated'
      | 'favorites'
  ): void {
    switch (flag) {
      case 'players':
        this._onlyWithPlayers.update(v => !v);
        break;
      case 'nopassword':
        this._onlyNoPassword.update(v => !v);
        break;
      case 'creative':
        this._onlyCreative.update(v => !v);
        break;
      case 'pvp':
        this._onlyPvp.update(v => !v);
        break;
      case 'damage':
        this._onlyDamage.update(v => !v);
        break;
      case 'mods':
        this._onlyWithMods.update(v => !v);
        break;
      case 'dedicated':
        this._onlyDedicated.update(v => !v);
        break;
      case 'favorites':
        this._onlyFavorites.update(v => !v);
        break;
    }
    this._visibleCount.set(SERVERS_PAGE_SIZE);
  }

  resetFilters(): void {
    this._searchQuery.set('');
    this._selectedGame.set('all');
    this._selectedRegion.set('all');
    this._selectedVersion.set('all');
    this._selectedModFilter.set('');
    this._similarToServerId.set(null);
    this._onlyWithPlayers.set(false);
    this._onlyNoPassword.set(false);
    this._onlyCreative.set(false);
    this._onlyPvp.set(false);
    this._onlyDamage.set(false);
    this._onlyWithMods.set(false);
    this._onlyDedicated.set(false);
    this._onlyFavorites.set(false);
    this._sortField.set('rank');
    this._sortDirection.set('asc');
    this._visibleCount.set(SERVERS_PAGE_SIZE);
    this.syncRouteQueryParams(true);
  }

  toggleSort(field: ServerSortField): void {
    if (this._sortField() === field) {
      this._sortDirection.update(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      this._sortField.set(field);
      this._sortDirection.set(DEFAULT_SORT_DIRECTION[field]);
    }
    const fieldLabelKeyMap: Record<ServerSortField, string> = {
      rank: 'servers.sortRecommended',
      name: 'servers.colServer',
      address: 'servers.colAddress',
      clients: 'servers.colPlayers',
      version: 'servers.specVersion',
      mods: 'servers.colMods',
      uptime: 'servers.colUptimeAge',
      game_time: 'servers.colUptimeAge',
      ping: 'servers.sortPing'
    };
    const fieldLabel = this.i18n ? this.i18n.t(fieldLabelKeyMap[field] as any) : field;
    const dirLabel = this._sortDirection() === 'asc' ? 'ascending' : 'descending';
    let msg = `${fieldLabel}, ${dirLabel}, ${this.filteredServers().length}`;
    if (msg === this.lastSortText) msg += '\u00A0';
    this.lastSortText = msg;
    this._sortAnnouncement.set(msg);
    this.syncRouteQueryParams(true);
  }

  loadMore(): void {
    this._visibleCount.update(v => v + SERVERS_PAGE_SIZE);
  }

  toggleExpanded(serverId: string): void {
    const key = serverId.toLowerCase();
    this._expandedServerIds.update(curr => {
      const next = new Set(curr);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  isExpanded(serverId: string): boolean {
    return this._expandedServerIds().has(serverId.toLowerCase());
  }

  openServerDetail(server: PublicServerEntry, updateUrl = true): void {
    this._activeServer.set(server);
    if (updateUrl && this.router && this.packageService.isServersRoute()) {
      this.syncRouteQueryParams(false);
    }
  }

  closeServerDetail(updateUrl = true): void {
    this._activeServer.set(null);
    if (updateUrl && this.router && this.packageService.isServersRoute()) {
      this.syncRouteQueryParams(true);
    }
  }

  toggleFavorite(server: PublicServerEntry): void {
    this.settingsService.toggleFavoriteServer(server.id);
  }

  isFavorite(serverId: string): boolean {
    return this.settingsService.isFavoriteServer(serverId);
  }

  async copyServerAddress(server: PublicServerEntry): Promise<boolean> {
    return this.copyText(server.display_address, server.id, 'servers.addressCopied');
  }

  async copyServerShareLink(server: PublicServerEntry): Promise<boolean> {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://luantihub.org';
    const url = `${origin}/servers?server=${encodeURIComponent(server.id)}`;
    return this.copyText(url, `share:${server.id}`, 'servers.linkCopied');
  }

  private async copyText(text: string, copiedKey: string, toastKey: string): Promise<boolean> {
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      } else {
        ok = this.legacyCopy(text);
      }
    } catch {
      ok = this.legacyCopy(text);
    }

    if (ok) {
      if (this.copiedResetTimer) clearTimeout(this.copiedResetTimer);
      this._copiedServerId.set(copiedKey);
      this.pwaService.showToast(toastKey as any, 2200);
      this.copiedResetTimer = setTimeout(() => {
        if (this._copiedServerId() === copiedKey) {
          this._copiedServerId.set(null);
        }
        this.copiedResetTimer = null;
      }, 2000);
    }

    let announcement = ok
      ? (this.i18n ? this.i18n.t('servers.copiedShort' as any) : 'Copied')
      : (this.i18n ? this.i18n.t('servers.copyFailed' as any) : 'Copy failed');
    if (announcement === this.lastCopyText) announcement += '\u00A0';
    this.lastCopyText = announcement;
    this._copyAnnouncement.set(announcement);

    return ok;
  }

  private legacyCopy(text: string): boolean {
    if (typeof document === 'undefined') return false;
    const previousFocus = document.activeElement as HTMLElement | null;
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      try {
        previousFocus?.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration error
      }
    }
  }

  syncFromServersRouteUrl(rawUrl: string): void {
    const [pathPart, queryPart] = String(rawUrl || '').split('?');
    const path = pathPart || '/';
    if (path !== '/servers' && !path.startsWith('/servers/')) return;
    const normalized = this.buildCanonicalServersUrl(new URLSearchParams(queryPart || ''));
    if (this.lastPushedServersUrl && normalized === this.lastPushedServersUrl) {
      this.lastPushedServersUrl = null;
      return;
    }
    this.lastPushedServersUrl = null;
    this.applyRouteQueryParams(new URLSearchParams(queryPart || ''), true);
  }

  private buildCanonicalServersUrl(params: URLSearchParams): string {
    const sorted = new URLSearchParams();
    Array.from(params.entries())
      .filter(([, v]) => v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([k, v]) => sorted.set(k, v));
    const qs = sorted.toString();
    return qs ? `/servers?${qs}` : '/servers';
  }

  applyRouteQueryParams(params: URLSearchParams, resetMissing = false): void {
    const q = params.get('q');
    if (q !== null) this._searchQuery.set(q);
    else if (resetMissing) this._searchQuery.set('');

    const game = params.get('game');
    if (game !== null) this._selectedGame.set(game || 'all');
    else if (resetMissing) this._selectedGame.set('all');

    const region = params.get('region');
    if (region !== null) {
      const upper = region.toUpperCase();
      if (['EU', 'NA', 'AS', 'SA', 'OC', 'AF', 'UNKNOWN'].includes(upper)) {
        this._selectedRegion.set(upper as ServerRegionCode);
      } else {
        this._selectedRegion.set('all');
      }
    } else if (resetMissing) {
      this._selectedRegion.set('all');
    }

    const version = params.get('version');
    if (version !== null) this._selectedVersion.set(version || 'all');
    else if (resetMissing) this._selectedVersion.set('all');

    const mod = params.get('mod');
    if (mod !== null) this._selectedModFilter.set(mod);
    else if (resetMissing) this._selectedModFilter.set('');

    const similar = params.get('similar');
    if (similar !== null) this._similarToServerId.set(similar || null);
    else if (resetMissing) this._similarToServerId.set(null);

    const sort = params.get('sort') as ServerSortField | null;
    const validSorts = new Set<ServerSortField>([
      'rank', 'name', 'address', 'clients', 'version', 'mods', 'uptime', 'game_time', 'ping'
    ]);
    if (sort && validSorts.has(sort)) {
      this._sortField.set(sort);
    } else if (resetMissing) {
      this._sortField.set('rank');
    }

    const dir = params.get('dir');
    if (dir === 'asc' || dir === 'desc') {
      this._sortDirection.set(dir);
    } else if (resetMissing) {
      this._sortDirection.set('asc');
    }

    const view = params.get('view');
    if (view === 'cards' || view === 'table') {
      this.settingsService.setServerViewMode(view);
    }

    const serverParam = params.get('server');
    if (serverParam) {
      const targetId = serverParam.trim().toLowerCase();
      const loaded = this._servers().find(s => s.id === targetId);
      if (loaded) {
        this.pendingDeepLinkServerId = null;
        this._activeServer.set(loaded);
      } else {
        this.pendingDeepLinkServerId = targetId;
      }
    } else if (resetMissing) {
      this.pendingDeepLinkServerId = null;
      this._activeServer.set(null);
    }
  }

  private syncRouteQueryParams(replaceUrl: boolean): void {
    if (!this.router || !this.packageService.isServersRoute()) return;
    const queryParams: Record<string, string | null> = {
      q: this._searchQuery().trim() || null,
      game: this._selectedGame() !== 'all' ? this._selectedGame() : null,
      region: this._selectedRegion() !== 'all' ? this._selectedRegion() : null,
      version: this._selectedVersion() !== 'all' ? this._selectedVersion() : null,
      mod: this._selectedModFilter().trim() || null,
      similar: this._similarToServerId() || null,
      sort: this._sortField() !== 'rank' ? this._sortField() : null,
      dir: this._sortField() !== 'rank' || this._sortDirection() !== 'asc' ? this._sortDirection() : null,
      view: this.settingsService.serverViewMode() !== 'cards' ? this.settingsService.serverViewMode() : null,
      server: this._activeServer()?.id || null
    };
    const canonicalParams = new URLSearchParams();
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== null) canonicalParams.set(k, v);
    }
    this.lastPushedServersUrl = this.buildCanonicalServersUrl(canonicalParams);
    void this.router.navigate(['/servers'], { queryParams, replaceUrl }).catch(() => {
      this.lastPushedServersUrl = null;
    });
  }
}

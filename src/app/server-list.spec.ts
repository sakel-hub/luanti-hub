import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  D1ServerListSnapshotRepository,
  resetD1ServerListRepositoryState
} from '../../functions/api/lib/serverlist/d1-repository';
import { DefaultServerListNormalizer } from '../../functions/api/lib/serverlist/normalizer';
import { ServerListApplicationService } from '../../functions/api/lib/serverlist/service';
import {
  ServerListCacheStore,
  ServerListSnapshotRepository,
  ServerListSourceProvider
} from '../../functions/api/lib/serverlist/types';
import {
  computeServerSimilarityScore,
  matchesPackageOnServer,
  scoreServerFuzzyQuery
} from './core/domain/server-fuzzy-search.domain';
import {
  formatLatencyMs,
  formatServerAddressPort,
  formatServerDuration,
  normalizeRawServerListSnapshot,
  sanitizeServerUrl,
  stripLuantiControlCodes,
  tokenizeTextWithLinks
} from './core/domain/server-text.domain';
import { preloadAllTranslationLocales } from './core/i18n/translation.service';
import { LuantiPackage } from './core/models/package.model';
import { PublicServerEntry, ServerListSnapshot } from './core/models/server.model';
import { PackageService } from './core/services/package.service';
import { PwaService } from './core/services/pwa.service';
import { ServerListService } from './core/services/server-list.service';
import { SettingsService } from './core/services/settings.service';
import { HeaderComponent } from './features/header/header.component';
import { PackageServersSectionComponent } from './features/modal/sections/package-servers-section.component';
import { ServerCardRowComponent } from './features/servers/server-card-row.component';
import { ServersPageComponent } from './features/servers/servers-page.component';
import { ServerDetailModalComponent } from './features/servers/server-detail-modal.component';

const RAW_SERVERLIST_FIXTURE = {
  total: { servers: 3, clients: 22 },
  total_max: { servers: 10, clients: 100 },
  list: [
    {
      address: 'your-land.de',
      port: 30000,
      name: 'Your \x1b(c@#00ff00)Land\x1b',
      description: 'Visit https://your-land.de! Also see https://discord.gg/example.',
      url: 'https://your-land.de',
      clients: 18,
      clients_max: 50,
      clients_top: 40,
      pop_v: 15,
      clients_list: ['Alice', 'Bob', 'SaKeL'],
      version: '5.18.1',
      proto_min: 37,
      proto_max: 52,
      gameid: 'minetest',
      mapgen: 'valleys',
      privs: 'interact,shout,home',
      mods: ['3d_armor', 'areas', 'everness', 'mobs'],
      creative: false,
      damage: true,
      pvp: true,
      password: false,
      dedicated: true,
      rollback: true,
      can_see_far_names: false,
      uptime: 86400 * 3,
      game_time: 86400 * 400,
      ping: 0.042,
      lag: 0.156,
      geo_continent: 'EU'
    },
    {
      address: '2a01:4f8:c2c:6491::1',
      port: 30001,
      name: 'Mineclonia Frontier',
      description: 'Survival world running Mineclonia',
      url: 'javascript:alert(1)',
      clients: 4,
      clients_max: 20,
      clients_top: 12,
      pop_v: 3,
      clients_list: ['MinerJoe'],
      version: '5.17.0',
      proto_min: 37,
      proto_max: 52,
      gameid: 'mineclonia',
      mapgen: 'v7',
      privs: 'interact,shout',
      mods: ['areas', 'custom_shop'],
      creative: false,
      damage: true,
      pvp: true,
      password: true,
      dedicated: true,
      uptime: 3600,
      game_time: 86400 * 10,
      ping: 0.21,
      lag: 0.08,
      geo_continent: 'NA'
    },
    {
      address: 'creative.example.org',
      port: 30000,
      name: 'Quiet Builder Sandbox',
      description: '',
      clients: 0,
      clients_max: 30,
      clients_top: 8,
      pop_v: 1,
      version: '5.18.0',
      gameid: 'minetest_game',
      creative: true,
      damage: false,
      pvp: false,
      password: false,
      geo_continent: 'EU'
    }
  ]
};

describe('Server List Domain Helpers', () => {
  it('strips Luanti escape sequences and validates URLs strictly', () => {
    expect(stripLuantiControlCodes('Your \x1b(c@#00ff00)Land\x1b')).toBe('Your Land');
    expect(sanitizeServerUrl('https://your-land.de')).toBe('https://your-land.de/');
    expect(sanitizeServerUrl('http://example.org/test')).toBe('http://example.org/test');
    expect(sanitizeServerUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeServerUrl('data:text/html,hi')).toBeNull();
    expect(sanitizeServerUrl('https://bad url.com')).toBeNull();
  });

  it('formats IPv4/IPv6 addresses, durations, and latency accurately', () => {
    expect(formatServerAddressPort('your-land.de', 30000)).toBe('your-land.de:30000');
    expect(formatServerAddressPort('2a01:4f8:c2c:6491::1', 30001)).toBe('[2a01:4f8:c2c:6491::1]:30001');
    expect(formatServerDuration(45)).toBe('45s');
    expect(formatServerDuration(7200)).toBe('2h');
    expect(formatServerDuration(86400 * 5)).toBe('5d');
    expect(formatServerDuration(null)).toBe('?');
    expect(formatLatencyMs(0.042)).toBe('42 ms');
    expect(formatLatencyMs(null)).toBe('—');
  });

  it('tokenizes plain text with clickable http(s) links safely without HTML', () => {
    const tokens = tokenizeTextWithLinks('Discord: https://discord.gg/test! Visit https://luanti.org.');
    expect(tokens.filter(t => t.type === 'link')).toEqual([
      { type: 'link', value: 'https://discord.gg/test', href: 'https://discord.gg/test', host: 'discord.gg' },
      { type: 'link', value: 'https://luanti.org', href: 'https://luanti.org/', host: 'luanti.org' }
    ]);
  });

  it('normalizes raw upstream payloads and strips unsafe urls', () => {
    const snapshot = normalizeRawServerListSnapshot(
      RAW_SERVERLIST_FIXTURE,
      '2026-12-31T00:00:00.000Z',
      'upstream',
      false
    );
    expect(snapshot.list.length).toBe(3);
    expect(snapshot.list[0].name).toBe('Your Land');
    expect(snapshot.list[1].display_address).toBe('[2a01:4f8:c2c:6491::1]:30001');
    expect(snapshot.list[1].url).toBeNull();
    expect(snapshot.list[2].mods).toBeNull();
    expect(snapshot.list[2].clients_list).toBeNull();
  });
});

describe('Server Fuzzy Search, Similarity & Package Matching', () => {
  const snapshot = normalizeRawServerListSnapshot(
    RAW_SERVERLIST_FIXTURE,
    '2026-12-31T00:00:00.000Z',
    'upstream',
    false
  );
  const [yourLand, mineclonia, quietBuilder] = snapshot.list;

  it('supports typo-tolerant fuzzy matching across names, games, mods, and players', () => {
    expect(scoreServerFuzzyQuery(mineclonia, 'mnclnia').matched).toBe(true);
    expect(scoreServerFuzzyQuery(yourLand, 'everness').matched).toBe(true);
    expect(scoreServerFuzzyQuery(yourLand, 'SaKeL').matched).toBe(true);
    expect(scoreServerFuzzyQuery(quietBuilder, 'everness').matched).toBe(false);
  });

  it('computes similarity scores and matches packages with game aliases & provides', () => {
    // quietBuilder matches minetest <-> minetest_game (+40), EU (+8), open access (+4) = 52
    // mineclonia differs in gameid (+0), shares pvp/damage (+8) + partial mod overlap (+6) + flags = 18
    expect(computeServerSimilarityScore(yourLand, quietBuilder)).toBeGreaterThan(
      computeServerSimilarityScore(yourLand, mineclonia)
    );
    expect(matchesPackageOnServer(yourLand, 'minetest_game', 'game')).toBe(true);
    expect(matchesPackageOnServer(mineclonia, 'mineclonia', 'game')).toBe(true);
    expect(matchesPackageOnServer(yourLand, 'everness', 'mod')).toBe(true);
    expect(matchesPackageOnServer(yourLand, 'custom_alias', 'mod', ['3d_armor'])).toBe(true);
    expect(matchesPackageOnServer(yourLand, 'some_txp', 'txp')).toBe(false);
  });
});

describe('SOLID ServerListApplicationService & D1 Fallback', () => {
  beforeEach(() => {
    resetD1ServerListRepositoryState();
  });

  it('fetches upstream, writes cache & D1, and falls back to D1 on upstream outage', async () => {
    let shouldFailUpstream = false;
    const provider: ServerListSourceProvider = {
      name: 'stub',
      async fetchRaw() {
        if (shouldFailUpstream) throw new Error('upstream 502');
        return RAW_SERVERLIST_FIXTURE;
      }
    };

    let cachedSnap: ServerListSnapshot | null = null;
    const cache: ServerListCacheStore = {
      async readSwr() {
        return cachedSnap ? { snapshot: cachedSnap, status: 'HIT-EDGE' } : null;
      },
      async write(snap) {
        cachedSnap = snap;
      }
    };

    let d1Snap: ServerListSnapshot | null = null;
    let saveCalls = 0;
    const repo: ServerListSnapshotRepository = {
      async readLatest() {
        return d1Snap;
      },
      async saveLatest(snap) {
        saveCalls++;
        d1Snap = { ...snap, source: 'd1-snapshot', stale: true };
      }
    };

    const service = new ServerListApplicationService(
      provider,
      new DefaultServerListNormalizer(),
      cache,
      repo
    );

    const first = await service.getSnapshot();
    expect(first.cacheStatus).toBe('UPSTREAM');
    expect(saveCalls).toBe(1);

    const hit = await service.getSnapshot();
    expect(hit.cacheStatus).toBe('HIT-EDGE');

    // Simulate cache miss + upstream failure -> must serve D1 fallback
    cachedSnap = null;
    shouldFailUpstream = true;
    const fallback = await service.getSnapshot();
    expect(fallback.cacheStatus).toBe('D1-SNAPSHOT');
    expect(fallback.snapshot.stale).toBe(true);
    expect(fallback.snapshot.list.length).toBe(3);

    const usage = service.getServersUsingPackage(fallback.snapshot, {
      name: 'everness',
      type: 'mod',
      limit: 10
    });
    expect(usage.total_servers).toBe(1);
    expect(usage.total_players).toBe(18);
  });

  it('throttles D1 snapshot writes within the configured cooldown window', async () => {
    let runCount = 0;
    const fakeDb = {
      prepare(sql: string) {
        return {
          bind() {
            return {
              async run() {
                if (sql.includes('INSERT INTO server_list_snapshots')) runCount++;
                return { success: true };
              },
              async first() {
                return null;
              }
            };
          },
          async run() {
            return { success: true };
          }
        };
      }
    };

    const repo = new D1ServerListSnapshotRepository(fakeDb, 60_000);
    const snap = normalizeRawServerListSnapshot(
      RAW_SERVERLIST_FIXTURE,
      '2026-12-31T00:00:00.000Z',
      'upstream',
      false
    );
    await repo.saveLatest(snap);
    await repo.saveLatest(snap);
    expect(runCount).toBe(1);
  });

  it('enforces 10s forceRefresh cooldown when a fresh cached snapshot exists', async () => {
    let fetchCount = 0;
    const provider: ServerListSourceProvider = {
      name: 'stub',
      async fetchRaw() {
        fetchCount++;
        return RAW_SERVERLIST_FIXTURE;
      }
    };
    let cachedSnap: ServerListSnapshot | null = null;
    const cache: ServerListCacheStore = {
      async readSwr() {
        return cachedSnap ? { snapshot: cachedSnap, status: 'HIT-EDGE' } : null;
      },
      async write(snap) {
        cachedSnap = snap;
      }
    };
    const repo: ServerListSnapshotRepository = {
      async readLatest() {
        return null;
      },
      async saveLatest() {}
    };

    const service = new ServerListApplicationService(
      provider,
      new DefaultServerListNormalizer(),
      cache,
      repo
    );

    await service.getSnapshot();
    expect(fetchCount).toBe(1);

    const cooled = await service.getSnapshot({ forceRefresh: true });
    expect(cooled.cacheStatus).toBe('HIT-EDGE');
    expect(fetchCount).toBe(1);
  });
});

describe('ServerListService & UI Integration', () => {
  const pkgFixtures: LuantiPackage[] = [
    {
      id: 'SaKeL/everness',
      author: 'SaKeL',
      name: 'everness',
      title: 'Everness',
      type: 'mod',
      short_desc: 'Biomes & exploration mod',
      thumbnail: '/logo.svg',
      score: 4.9,
      downloads: 120000,
      license: 'LGPL-2.1-or-later',
      source: 'official',
      tags: ['biomes'],
      status: 'active'
    },
    {
      id: 'Wuzzy/mineclonia',
      author: 'Wuzzy',
      name: 'mineclonia',
      title: 'Mineclonia',
      type: 'game',
      short_desc: 'Survival sandbox game',
      thumbnail: '/logo.svg',
      score: 4.8,
      downloads: 400000,
      license: 'GPL-3.0-or-later',
      source: 'official',
      tags: ['survival'],
      status: 'active'
    }
  ];

  let openOverRouteSpy: ReturnType<typeof vi.fn>;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await preloadAllTranslationLocales();
    localStorage.clear();
    openOverRouteSpy = vi.fn();

    const snap = normalizeRawServerListSnapshot(
      RAW_SERVERLIST_FIXTURE,
      new Date().toISOString(),
      'edge-cache',
      false
    );

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(snap), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await TestBed.configureTestingModule({
      providers: [
        {
          provide: PackageService,
          useValue: {
            packages: signal(pkgFixtures).asReadonly(),
            isServersRoute: signal(true).asReadonly(),
            openPackageModalOverCurrentRoute: openOverRouteSpy,
            openPackageModal: vi.fn(),
            closePackageModal: vi.fn()
          }
        }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    TestBed.resetTestingModule();
  });

  it('defaults to cards, switches to sortable table with aria-sort on active column only, and expands rows independently', async () => {
    const fixture = TestBed.createComponent(ServersPageComponent);
    const service = TestBed.inject(ServerListService);
    fixture.detectChanges();
    await service.ensureLoaded();
    fixture.detectChanges();

    expect(service.viewMode()).toBe('cards');
    const cardListEl = fixture.nativeElement.querySelector('[data-testid="servers-card-list"]') as HTMLElement;
    expect(cardListEl.className).toContain('flex-col');
    expect(cardListEl.className).toContain('gap-3');
    const cardRows = Array.from(fixture.nativeElement.querySelectorAll('app-server-card-row')) as HTMLElement[];
    expect(cardRows.length).toBe(3);
    expect(cardRows.every(el => el.classList.contains('block'))).toBe(true);

    // Switch to Compact Table view
    const tableBtn = fixture.nativeElement.querySelector('[data-testid="servers-view-table-btn"]') as HTMLButtonElement;
    tableBtn.click();
    fixture.detectChanges();

    expect(service.viewMode()).toBe('table');
    const table = fixture.nativeElement.querySelector('table');
    expect(table).toBeTruthy();

    // Sort by players (desc by default) and assert only that <th> carries aria-sort
    service.toggleSort('clients');
    fixture.detectChanges();
    const sortedHeaders = Array.from(table.querySelectorAll('th[aria-sort]')) as HTMLElement[];
    expect(sortedHeaders.length).toBe(1);
    expect(sortedHeaders[0].getAttribute('aria-sort')).toBe('descending');
    expect(service.filteredServers()[0].name).toBe('Your Land');

    // Toggle direction -> asc
    service.toggleSort('clients');
    fixture.detectChanges();
    expect(service.filteredServers()[0].name).toBe('Quiet Builder Sandbox');
  });

  it('opens matched LuantiHub package over /servers from ServerDetailModal and lists servers inside PackageServersSection', async () => {
    const service = TestBed.inject(ServerListService);
    await service.ensureLoaded();
    const targetServer = service.servers()[0] as PublicServerEntry;

    const modalFixture = TestBed.createComponent(ServerDetailModalComponent);
    modalFixture.componentRef.setInput('server', targetServer);
    modalFixture.detectChanges();

    // Switch to Mods tab and open matched Everness package directly over /servers
    const modsTab = modalFixture.nativeElement.querySelector('#tab-server-mods') as HTMLButtonElement;
    modsTab.click();
    modalFixture.detectChanges();

    const buttons = Array.from(modalFixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
    const evernessBtn = buttons.find(b => b.textContent?.includes('everness'));
    expect(evernessBtn).toBeTruthy();
    evernessBtn!.click();
    expect(openOverRouteSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'SaKeL/everness' }));

    // PackageServersSection shows Your Land running Everness
    const pkgSecFixture = TestBed.createComponent(PackageServersSectionComponent);
    pkgSecFixture.componentRef.setInput('pkg', pkgFixtures[0]);
    pkgSecFixture.detectChanges();
    expect(pkgSecFixture.nativeElement.textContent).toContain('Your Land');
  });

  it('resets ServerDetailModal tab/filters when switching servers, preserves them on same-server refresh, and supports Back/Forward sync', async () => {
    const service = TestBed.inject(ServerListService);
    await service.ensureLoaded();
    const [first, second] = service.servers();

    const modalFixture = TestBed.createComponent(ServerDetailModalComponent);
    modalFixture.componentRef.setInput('server', first);
    modalFixture.detectChanges();

    const modsTab = modalFixture.nativeElement.querySelector('#tab-server-mods') as HTMLButtonElement;
    modsTab.click();
    modalFixture.detectChanges();
    expect(modsTab.getAttribute('aria-selected')).toBe('true');

    // Same server ID refresh keeps Mods tab active
    modalFixture.componentRef.setInput('server', { ...first, clients: first.clients + 1 });
    modalFixture.detectChanges();
    expect(
      (modalFixture.nativeElement.querySelector('#tab-server-mods') as HTMLButtonElement).getAttribute('aria-selected')
    ).toBe('true');

    // Switching to a different server ID resets to Players tab
    modalFixture.componentRef.setInput('server', second);
    modalFixture.detectChanges();
    expect(
      (modalFixture.nativeElement.querySelector('#tab-server-players') as HTMLButtonElement).getAttribute('aria-selected')
    ).toBe('true');

    // Browser Back/Forward URL sync closes activeServer and resets absent filters
    service.setRegionFilter('EU', false);
    service.openServerDetail(first, false);
    expect(service.activeServer()?.id).toBe(first.id);
    service.syncFromServersRouteUrl('/servers');
    expect(service.activeServer()).toBeNull();
    expect(service.selectedRegion()).toBe('all');
  });

  it('surfaces matched LuantiHub mods located past index 14 inside expanded ServerCardRowComponent', async () => {
    const service = TestBed.inject(ServerListService);
    await service.ensureLoaded();
    const manyMods = [
      ...Array.from({ length: 20 }, (_, i) => `custom_unlisted_mod_${i}`),
      'everness'
    ];
    const srvWithLateMatch: PublicServerEntry = {
      ...service.servers()[0],
      id: 'late.match:30000',
      mods: manyMods
    };

    const cardFixture = TestBed.createComponent(ServerCardRowComponent);
    cardFixture.componentRef.setInput('server', srvWithLateMatch);
    cardFixture.componentRef.setInput('expanded', true);
    cardFixture.detectChanges();

    expect(cardFixture.nativeElement.textContent).toContain('everness ↗');
  });

  it('loads and displays live servers when PackageServersSection switches from a txp to a mod', async () => {
    const txpPkg: LuantiPackage = {
      id: 'author/my_txp',
      author: 'author',
      name: 'my_txp',
      title: 'My TXP',
      type: 'txp',
      short_desc: 'Texture pack',
      thumbnail: '/logo.svg',
      score: 4,
      downloads: 100,
      license: 'CC-BY-SA-4.0',
      source: 'official',
      tags: ['16px'],
      status: 'active'
    };

    const pkgSecFixture = TestBed.createComponent(PackageServersSectionComponent);
    pkgSecFixture.componentRef.setInput('pkg', txpPkg);
    pkgSecFixture.detectChanges();
    expect(pkgSecFixture.nativeElement.textContent.trim()).toBe('');

    pkgSecFixture.componentRef.setInput('pkg', pkgFixtures[0]);
    pkgSecFixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    pkgSecFixture.detectChanges();

    expect(pkgSecFixture.nativeElement.textContent).toContain('Your Land');
  });
});

describe('Header WCO & Inline Category Nav Parity', () => {
  beforeEach(async () => {
    await preloadAllTranslationLocales();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('renders identical nav item styling, tooltips, and count pill badges in WCO titlebar Row 2 and inline desktop nav', async () => {
    const snap = normalizeRawServerListSnapshot(
      RAW_SERVERLIST_FIXTURE,
      new Date().toISOString(),
      'edge-cache',
      false
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/servers')) {
        return new Response(JSON.stringify(snap), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    });

    const pwaService = TestBed.inject(PwaService);
    const settingsService = TestBed.inject(SettingsService);
    const serverListService = TestBed.inject(ServerListService);

    settingsService.toggleFavorite('SaKeL/everness');
    settingsService.toggleFavorite('Wuzzy/mineclonia');
    await serverListService.ensureLoaded();

    pwaService.isWcoActive.set(true);
    try {
      const fixture = TestBed.createComponent(HeaderComponent);
      fixture.detectChanges();
      const rootEl = fixture.nativeElement as HTMLElement;

      const inlineNav = rootEl.querySelector('nav[aria-label="Category navigation"]') as HTMLElement;
      const row2Nav = rootEl.querySelector('div.border-t.overflow-x-auto') as HTMLElement;
      expect(inlineNav).toBeTruthy();
      expect(row2Nav).toBeTruthy();
      expect(row2Nav.getAttribute('role')).toBe('navigation');
      expect(row2Nav.getAttribute('aria-label')).toBe('Category navigation');

      const inlineItems = Array.from(inlineNav.querySelectorAll('a, button'));
      const row2Items = Array.from(row2Nav.querySelectorAll('a, button'));
      expect(row2Items.length).toBe(7);
      expect(inlineItems.length).toBe(7);

      // Identical item classes & count pill badges between inline desktop nav and WCO Row 2
      row2Items.forEach((el, idx) => {
        expect(el.className).toBe(inlineItems[idx].className);
        expect(el.className).toContain('py-1.5');
      });

      const serversLink = row2Items[5] as HTMLAnchorElement;
      const serversBadge = serversLink.querySelector('span.bg-cyan-500\\/20');
      expect(serversBadge).toBeTruthy();
      expect(serversBadge?.textContent?.trim()).toBe('22');

      const favoritesBtn = row2Items[6] as HTMLButtonElement;
      const favoritesBadge = favoritesBtn.querySelector('span.bg-rose-500\\/20');
      expect(favoritesBadge).toBeTruthy();
      expect(favoritesBadge?.textContent?.trim()).toBe('2');
      expect(favoritesBtn.textContent).not.toContain('(2)');

      fixture.destroy();
    } finally {
      pwaService.isWcoActive.set(false);
    }
  });
});

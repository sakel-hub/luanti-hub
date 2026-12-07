import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import {
  abbreviateGitRefLabel,
  compareSemanticVersionsDesc,
  normalizeReleaseTagKey,
  sanitizeReleaseNotesText,
  sortAndCapReleases
} from './core/domain/semver-release.domain';
import { serializeSafeJsonLd } from './core/domain/safe-json.domain';
import {
  normalizeBaseAuthorHandle,
  resolveCanonicalAuthorIdentity
} from './core/domain/author-identity.domain';
import {
  buildDualPeriodDateRange,
  buildUtcDateRange,
  formatUtcDate
} from './core/domain/telemetry-series.domain';
import {
  createTimeoutSignal,
  isAbortOrTimeoutError
} from './core/domain/timeout-signal.domain';
import { rewriteRelativeMarkdownUrls } from './core/domain/markdown-media.domain';
import { SettingsService } from './core/services/settings.service';
import { PackageService } from './core/services/package.service';
import { PackageCardComponent } from './features/card/package-card.component';
import { OverlayFocusDirective } from './shared/directives/overlay-focus.directive';
import {
  createSessionToken,
  verifySessionTokenClaims
} from '../../functions/api/auth/lib/session';
import { onRequest as middlewareOnRequest } from '../../functions/_middleware';
import { onRequestPost as logoutOnRequestPost } from '../../functions/api/auth/logout';
import {
  safeDecodeParam,
  normalizeGitRepoInputUrl,
  buildPackageDetailEdgeCacheKey,
  buildPackageCacheInvalidationKeys
} from '../../functions/api/lib/edge-cache';
import {
  buildSharedZipCacheKey,
  readResponseBytesBounded,
  normalizeLuantiPackageZip
} from '../../functions/api/lib/zip-normalizer';
import {
  escapeHtml,
  fetchSpaShellHtml,
  injectSsrSeoIntoHtml
} from '../../functions/api/lib/ssr-html';
import { DomSanitizer } from '@angular/platform-browser';
import {
  getSafeExternalHref,
  getExternalHostLabel,
  parseSafeMarkdownHtml
} from './features/modal/package-markdown.helper';
import { CatalogFilterStore } from './core/services/catalog/catalog-filter.store';
import { CatalogSwimlanesStore } from './core/services/catalog/catalog-swimlanes.store';
import { OverlayNavigationService } from './core/services/catalog/overlay-navigation.service';
import { PackageHydrationService } from './core/services/catalog/package-hydration.service';
import { AuthService } from './core/services/auth.service';
import { SubmitModalComponent } from './features/submit/submit-modal.component';
import { ProfileDrawerComponent } from './features/profile/profile-drawer.component';

@Component({
  selector: 'app-overlay-focus-wrapper-host',
  imports: [OverlayFocusDirective],
  template: `
    @if (open()) {
      <div
        id="wrapped-backdrop"
        class="luanti-modal-backdrop"
        role="dialog"
        aria-modal="true"
        (click)="open.set(false)">
        <div class="wrapper-layer">
          <div id="wrapped-panel" appOverlayFocus (click)="$event.stopPropagation()">
            <p id="wrapped-text">Wrapped content</p>
          </div>
        </div>
      </div>
    }
  `
})
class OverlayFocusWrapperHostComponent {
  readonly open = signal(true);
}

@Component({
  selector: 'app-overlay-focus-test-host',
  imports: [OverlayFocusDirective],
  template: `
    <button id="opener-btn" type="button" (click)="open.set(true)">Open</button>
    @if (open()) {
      <div
        id="overlay-backdrop"
        class="luanti-modal-backdrop"
        role="dialog"
        aria-modal="true"
        (click)="open.set(false)">
        <div id="overlay-panel" appOverlayFocus (click)="$event.stopPropagation()">
          <p id="panel-text">Modal content</p>
        </div>
      </div>
    }
  `
})
class OverlayFocusTestHostComponent {
  readonly open = signal(false);
}

describe('Pass 1 Audit & Modernization Invariants', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('Shared core/domain helpers', () => {
    it('sorts and caps releases newest-first without mutating input array', () => {
      const original = [
        { id: 1, tag_name: 'v1.2.0', release_date: '2025-01-01T00:00:00Z' },
        { id: 2, tag_name: 'v2.0.10', release_date: '2026-01-05T00:00:00Z' },
        { id: 3, commit_sha: 'HEAD', id_str: 'fallback', title: 'main' } as any,
        { id: 4, tag_name: 'v2.0.3', release_date: '2026-01-01T00:00:00Z' }
      ];
      const snapshot = original.map(x => x.id);
      const sorted = sortAndCapReleases(original, 3);

      expect(original.map(x => x.id)).toEqual(snapshot);
      expect(sorted.map(x => x.tag_name)).toEqual(['v2.0.10', 'v2.0.3', 'v1.2.0']);
      expect(compareSemanticVersionsDesc('v2.1.0', 'v2.0.9')).toBeLessThan(0);
      expect(normalizeReleaseTagKey('Release v1.4.2')).toBe('1.4.2');
      expect(sanitizeReleaseNotesText('v1.4.2', '1.4.2')).toBeUndefined();
      expect(sanitizeReleaseNotesText('Added multiplayer support', '1.4.2')).toBe('Added multiplayer support');
      expect(abbreviateGitRefLabel('0123456789abcdef0123456789abcdef01234567')).toBe('0123456');
    });

    it('escapes HTML breakout characters in JSON-LD serialization', () => {
      const json = serializeSafeJsonLd({
        name: '</script><script>alert(1)</script>',
        desc: 'A & B'
      });
      expect(json).not.toContain('</script>');
      expect(json).toContain('\\u003c/script\\u003e');
      expect(json).toContain('\\u0026');
    });

    it('resolves canonical author identity across forge suffixes and SaKeL casing', () => {
      expect(normalizeBaseAuthorHandle('sakel-hub')).toBe('sakel');
      const sakel = resolveCanonicalAuthorIdentity('sakel-git');
      expect(sakel.canonicalSlug).toBe('SaKeL');
      expect(sakel.isSakel).toBe(true);

      const indie = resolveCanonicalAuthorIdentity('tenplus1-dev', 'TenPlus1');
      expect(indie.canonicalSlug).toBe('TenPlus1');
      expect(indie.baseAuthor).toBe('tenplus1');
    });

    it('builds continuous UTC telemetry date ranges and dual periods', () => {
      expect(formatUtcDate(new Date('2026-03-04T23:59:59Z'))).toBe('2026-03-04');
      const range = buildUtcDateRange(7);
      expect(range.dates.length).toBe(7);
      expect(range.startDateStr).toBe(range.dates[0]);
      expect(range.endDateStr).toBe(range.dates[6]);

      const dual = buildDualPeriodDateRange(5);
      expect(dual.prevDates.length).toBe(5);
      expect(dual.dates.length).toBe(5);
      expect(dual.allDates.length).toBe(10);
    });

    it('creates declarative AbortSignal timeouts and detects AbortError/TimeoutError', () => {
      const controller = new AbortController();
      const signal = createTimeoutSignal(5000, controller.signal);
      expect(signal.aborted).toBe(false);
      controller.abort();
      expect(signal.aborted).toBe(true);

      expect(isAbortOrTimeoutError(new DOMException('timed out', 'TimeoutError'))).toBe(true);
      expect(isAbortOrTimeoutError(new DOMException('aborted', 'AbortError'))).toBe(true);
      expect(isAbortOrTimeoutError(new Error('network'))).toBe(false);
    });

    it('rewrites relative markdown and img URLs to raw asset base', () => {
      const md = '![Shot](./media/shot.png) and <img src="assets/banner.jpg">';
      const out = rewriteRelativeMarkdownUrls(md, 'https://raw.githubusercontent.com/user/repo/main');
      expect(out).toContain('![Shot](https://raw.githubusercontent.com/user/repo/main/media/shot.png)');
      expect(out).toContain('<img src="https://raw.githubusercontent.com/user/repo/main/assets/banner.jpg">');
    });
  });

  describe('UTF-8 Base64 session round-trip', () => {
    it('preserves multi-byte Unicode display names in HMAC session tokens', async () => {
      const token = await createSessionToken('u_unicode', 'test-secret-1234', {
        username: 'juraj_sakel',
        displayName: 'Juraj Šakel 🎮',
        provider: 'github',
        role: 'user',
        verified: true
      });
      const claims = await verifySessionTokenClaims(token, 'test-secret-1234');
      expect(claims).not.toBeNull();
      expect(claims?.userId).toBe('u_unicode');
      expect(claims?.displayName).toBe('Juraj Šakel 🎮');
    });
  });

  describe('SettingsService granular persistence & O(1) favoriteSet', () => {
    it('uses favoriteSet for case-insensitive lookup and writes only lh_favorites on toggle', () => {
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting()]
      });
      const settings = TestBed.inject(SettingsService);
      TestBed.flushEffects();

      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      expect(settings.toggleFavorite('SaKeL/everness')).toBe(true);
      TestBed.flushEffects();

      expect(settings.favoriteSet().has('sakel/everness')).toBe(true);
      expect(settings.isFavorite('SAKEL/EVERNESS')).toBe(true);
      expect(setItemSpy).toHaveBeenCalledTimes(1);
      expect(setItemSpy).toHaveBeenCalledWith('lh_favorites', JSON.stringify(['SaKeL/everness']));
    });
  });

  describe('WCAG 2.2 AA Card Semantics & OverlayFocusDirective', () => {
    it('renders PackageCardComponent using <article> without nested [role="button"] wrapper', () => {
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting()]
      });
      const pkgService = TestBed.inject(PackageService);
      const fixture = TestBed.createComponent(PackageCardComponent);
      fixture.componentRef.setInput(
        'package',
        (pkgService as any).normalizePackage({
          id: 'TenPlus1/farming',
          author: 'TenPlus1',
          name: 'farming',
          title: 'Farming Redo',
          type: 'mod',
          short_desc: 'Adds crops and food.',
          thumbnail: 'logo.svg'
        })
      );
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      const card = el.querySelector('article.glass-card') as HTMLElement | null;
      expect(card).toBeTruthy();
      expect(card?.classList.contains('scale-100')).toBe(true);
      expect(card?.classList.contains('translate-y-0')).toBe(true);
      expect(
        card?.classList.contains('transition-[transform,translate,scale,box-shadow,border-color]')
      ).toBe(true);
      expect(card?.classList.contains('motion-reduce:transition-none')).toBe(true);
      expect(el.querySelector('article[role="button"]')).toBeNull();
      expect(el.querySelector('[role="button"]')).toBeNull();
    });

    it('moves focus to overlay panel and restores focus to opener on close', () => {
      TestBed.configureTestingModule({
        imports: [OverlayFocusTestHostComponent]
      });
      const fixture = TestBed.createComponent(OverlayFocusTestHostComponent);
      document.body.appendChild(fixture.nativeElement);
      try {
        fixture.detectChanges();
        const opener = fixture.nativeElement.querySelector('#opener-btn') as HTMLButtonElement;
        opener.focus();
        expect(document.activeElement).toBe(opener);

        fixture.componentInstance.open.set(true);
        fixture.detectChanges();
        const panel = fixture.nativeElement.querySelector('#overlay-panel') as HTMLElement;
        expect(panel).toBeTruthy();
        expect(panel.getAttribute('tabindex')).toBe('-1');
        expect(document.activeElement).toBe(panel);

        fixture.componentInstance.open.set(false);
        fixture.detectChanges();
        expect(document.activeElement).toBe(opener);
      } finally {
        fixture.destroy();
        fixture.nativeElement.remove();
      }
    });

    it('prevents backdrop dismissal when pointer starts inside panel and clicks outside on backdrop', () => {
      TestBed.configureTestingModule({
        imports: [OverlayFocusTestHostComponent]
      });
      const fixture = TestBed.createComponent(OverlayFocusTestHostComponent);
      document.body.appendChild(fixture.nativeElement);
      try {
        fixture.componentInstance.open.set(true);
        fixture.detectChanges();

        const backdrop = fixture.nativeElement.querySelector('#overlay-backdrop') as HTMLElement;
        const panelText = fixture.nativeElement.querySelector('#panel-text') as HTMLElement;

        // Simulate user starting text selection inside the modal and releasing over the backdrop
        panelText.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        backdrop.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);

        // Genuine click originating on the backdrop closes the modal
        backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        backdrop.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
      } finally {
        fixture.destroy();
        fixture.nativeElement.remove();
      }
    });
  });

  describe('Edge Security & Crawler Headers', () => {
    it('attaches X-Robots-Tag: noindex, nofollow to /api/* middleware responses', async () => {
      const res = await middlewareOnRequest({
        request: new Request('https://luantihub.org/api/packages?limit=5', { method: 'GET' }),
        next: async () => Response.json({ ok: true }),
        env: {}
      });
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    });

    it('emits Clear-Site-Data: "cookies" header on logout POST', async () => {
      const res = await logoutOnRequestPost({
        request: new Request('https://luantihub.org/api/auth/logout', {
          method: 'POST',
          headers: { Origin: 'https://luantihub.org' }
        })
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('Clear-Site-Data')).toBe('"cookies"');
      expect(res.headers.get('Cache-Control')).toContain('no-store');
    });
  });

  describe('Pass 2 Modularized Edge & Modal Helpers', () => {
    it('builds consistent Edge Cache keys and invalidation lists', () => {
      expect(safeDecodeParam('LC%252520Creations')).toBe('LC Creations');
      expect(normalizeGitRepoInputUrl('https://github.com/user/repo.git/tree/main')).toBe(
        'https://github.com/user/repo'
      );
      expect(normalizeGitRepoInputUrl('http://127.0.0.1/private/repo')).toBeUndefined();

      const key = buildPackageDetailEdgeCacheKey('Alice', 'CoolMod', 'full', 'sk');
      expect(key).toContain('/full/sk/alice/coolmod');

      const invalidations = buildPackageCacheInvalidationKeys('Alice', 'CoolMod', {
        includeBootCatalog: true,
        includeAuthorProfile: true
      });
      expect(invalidations).toContain(buildPackageDetailEdgeCacheKey('Alice', 'CoolMod', 'full', 'en'));
      expect(invalidations).toContain('/__api_author_profile_v2/alice');
    });

    it('enforces bounded ZIP reads and deterministic shared ZIP keys', async () => {
      expect(buildSharedZipCacheKey('SaKeL', 'Everness', 'v1.2')).toBe(
        'https://cache.luantihub.internal/__pkg_zip_v4/sakel/everness/v1.2'
      );

      const small = await readResponseBytesBounded(new Response(new Uint8Array([1, 2, 3, 4])), 10);
      expect(small?.byteLength).toBe(4);

      const oversized = await readResponseBytesBounded(
        new Response(new Uint8Array(32), { headers: { 'content-length': '32' } }),
        8
      );
      expect(oversized).toBeNull();

      const nonZip = new Uint8Array([0x00, 0x01, 0x02]);
      expect(normalizeLuantiPackageZip(nonZip, 'mod')).toBe(nonZip);
    });

    it('escapes HTML and injects SSR SEO tags via shared ssr-html helpers', async () => {
      expect(escapeHtml('<script>"test"</script>')).toBe('&lt;script&gt;&quot;test&quot;&lt;/script&gt;');
      const fallbackHtml = await fetchSpaShellHtml(undefined, 'https://luantihub.org');
      const rendered = injectSsrSeoIntoHtml(fallbackHtml, {
        fullTitle: 'CoolMod — Luanti Hub',
        description: 'Fast mod',
        keywordsContent: 'luanti, coolmod',
        canonicalUrl: 'https://luantihub.org/package/alice/coolmod',
        imageUrl: 'https://luantihub.org/banner.png',
        semanticBodyHtml: '<h1>CoolMod</h1>',
        scriptBlock: '<script id="luanti-pkg-jsonld" type="application/ld+json">{}</script>'
      });
      expect(rendered).toContain('<title>CoolMod — Luanti Hub</title>');
      expect(rendered).toContain('<main class="sr-only"><h1>CoolMod</h1></main>');
      expect(rendered).toContain('luanti-pkg-jsonld');
    });

    it('sanitizes markdown HTML and validates safe external links', () => {
      TestBed.configureTestingModule({});
      const sanitizer = TestBed.inject(DomSanitizer);

      expect(getSafeExternalHref('https://codeberg.org/tenplus1/farming')).toBe(
        'https://codeberg.org/tenplus1/farming'
      );
      expect(getSafeExternalHref('javascript:alert(1)')).toBeNull();
      expect(getExternalHostLabel('https://www.github.com/minetest/minetest')).toBe('github.com');

      const html = parseSafeMarkdownHtml(
        '# Hello\n\n[Safe](https://github.com/luanti-org/luanti) [Bad](javascript:alert(1)) <script>evil()</script>',
        sanitizer
      );
      expect(html).toContain('https://github.com/luanti-org/luanti');
      expect(html).not.toContain('javascript:');
      expect(html).not.toContain('<script');
    });
  });

  describe('Pass 2 Catalog Sub-Stores & Facade Parity', () => {
    it('shares exact state signals and stores across PackageService and catalog sub-stores', () => {
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting()]
      });

      const pkgService = TestBed.inject(PackageService);
      const filterStore = TestBed.inject(CatalogFilterStore);
      const swimlanesStore = TestBed.inject(CatalogSwimlanesStore);
      const overlayNav = TestBed.inject(OverlayNavigationService);
      const hydrationService = TestBed.inject(PackageHydrationService);

      const samplePkg: any = {
        id: 'alice/skybox',
        author: 'alice',
        name: 'skybox',
        title: 'Skybox',
        type: 'mod',
        short_desc: 'Dynamic skies',
        source: 'official',
        downloads: 1200,
        score: 4.8,
        tags: ['environment']
      };

      filterStore._packages.set([samplePkg]);
      expect(pkgService.packages().length).toBe(1);
      expect(pkgService.filteredPackages()[0].id).toBe('alice/skybox');
      expect(swimlanesStore.trendingPackages()[0].id).toBe('alice/skybox');
      expect(swimlanesStore.getMatchScore(samplePkg)).toBe(pkgService.getMatchScore(samplePkg));

      overlayNav._activePackage.set(samplePkg);
      expect(pkgService.activePackage()?.id).toBe('alice/skybox');
      expect(overlayNav.buildCanonicalUrlString('/mods', { q: 'sky', empty: null })).toBe('/mods?q=sky');

      hydrationService.setHydratedMetaEntry('alice/skybox', { license: 'MIT' });
      expect((pkgService as any).hydratedMetaCache.get('alice/skybox')?.license).toBe('MIT');
    });
  });

  describe('Pass 2 Zoneless OnPush & Overlay Regression Guards', () => {
    it('tracks SubmitModalComponent repoUrl programmatically and autofills verifyUsername on input under OnPush', () => {
      TestBed.configureTestingModule({
        imports: [SubmitModalComponent],
        providers: [provideHttpClient(), provideHttpClientTesting()]
      });

      const fixture = TestBed.createComponent(SubmitModalComponent);
      const comp = fixture.componentInstance;
      fixture.detectChanges();

      comp.repoUrl = 'https://codeberg.org/tenplus1/farming';
      expect(comp.parsedRepoTarget()).toEqual({
        provider: 'codeberg',
        owner: 'tenplus1',
        repo: 'farming'
      });

      const input = fixture.nativeElement.querySelector('#git-url') as HTMLInputElement;
      expect(input).toBeTruthy();
      input.value = 'https://github.com/luanti-org/minetest_game';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();

      expect(comp.parsedRepoTarget()).toEqual({
        provider: 'github',
        owner: 'luanti-org',
        repo: 'minetest_game'
      });
      expect(comp.verifyUsername).toBe('luanti-org');
    });

    it('preserves pre-mount ProfileDrawerComponent promo dates and reflects signal updates into datetime-local inputs', () => {
      TestBed.configureTestingModule({
        imports: [ProfileDrawerComponent],
        providers: [provideHttpClient(), provideHttpClientTesting()]
      });

      const authService = TestBed.inject(AuthService);
      (authService as any)._currentUser.set({
        id: 'admin-1',
        username: 'sakel',
        display_name: 'SaKeL',
        avatar_url: 'logo.svg',
        role: 'admin',
        is_admin: true,
        identities: [{ provider: 'contentdb', username: 'sakel', verified: true }],
        packages: []
      });

      const fixture = TestBed.createComponent(ProfileDrawerComponent);
      const comp = fixture.componentInstance;

      // Mutate dates before mounting ProfilePromotionsTabComponent
      comp.promoStartsAtLocal = '2026-12-01T09:30';
      comp.setPromoPresetDays(10);
      expect(comp.promoExpiresAtLocal).toBe('2026-12-11T09:30');

      comp.activeTab.set('promotions');
      comp.showPromoForm.set(true);
      fixture.detectChanges();

      const pickers = Array.from(
        fixture.nativeElement.querySelectorAll('input[type="datetime-local"]')
      ) as HTMLInputElement[];
      expect(pickers.length).toBe(2);
      expect(comp.promoExpiresAtLocal).toBe('2026-12-11T09:30');
    });

    it('blocks drag-outside backdrop dismissal even when an intermediate wrapper sits between backdrop and panel', () => {
      TestBed.configureTestingModule({
        imports: [OverlayFocusWrapperHostComponent]
      });
      const fixture = TestBed.createComponent(OverlayFocusWrapperHostComponent);
      document.body.appendChild(fixture.nativeElement);
      try {
        fixture.detectChanges();
        const backdrop = fixture.nativeElement.querySelector('#wrapped-backdrop') as HTMLElement;
        const wrappedText = fixture.nativeElement.querySelector('#wrapped-text') as HTMLElement;

        wrappedText.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        backdrop.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(true);

        backdrop.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        backdrop.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.open()).toBe(false);
      } finally {
        fixture.destroy();
        fixture.nativeElement.remove();
      }
    });
  });
});

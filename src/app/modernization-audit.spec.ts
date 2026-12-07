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
      expect(el.querySelector('article.glass-card')).toBeTruthy();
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
});

import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';
import {
  LuantiBlogPost,
  LuantiPackage,
  PackageModalFocusRequest,
  PublicAuthorProfile
} from '../../models/package.model';
import { SeoService } from '../seo.service';

@Injectable({
  providedIn: 'root'
})
export class OverlayNavigationService {
  readonly router = inject(Router, { optional: true });
  private readonly titleService = inject(Title, { optional: true });
  private readonly metaService = inject(Meta, { optional: true });
  private readonly seoService = inject(SeoService, { optional: true });

  readonly _activePackage = signal<LuantiPackage | null>(null);
  readonly _pendingModalFocus = signal<PackageModalFocusRequest | null>(null);
  readonly _isSubmitModalOpen = signal<boolean>(false);
  readonly _isSetupModalOpen = signal<boolean>(false);
  readonly _isLegalModalOpen = signal<boolean>(false);
  readonly _activeAuthorUsername = signal<string | null>(null);
  readonly _activeAuthorProfile = signal<PublicAuthorProfile | null>(null);
  readonly _isLoadingAuthorProfile = signal<boolean>(false);
  readonly _activeVideoTheater = signal<{ pkg: LuantiPackage; startSeconds: number } | null>(null);
  readonly _activeBlogArticle = signal<LuantiBlogPost | null>(null);

  readonly activePackage = this._activePackage.asReadonly();
  readonly pendingModalFocus = this._pendingModalFocus.asReadonly();
  readonly isSubmitModalOpen = this._isSubmitModalOpen.asReadonly();
  readonly isSetupModalOpen = this._isSetupModalOpen.asReadonly();
  readonly isLegalModalOpen = this._isLegalModalOpen.asReadonly();
  readonly activeAuthorUsername = this._activeAuthorUsername.asReadonly();
  readonly activeAuthorProfile = this._activeAuthorProfile.asReadonly();
  readonly isLoadingAuthorProfile = this._isLoadingAuthorProfile.asReadonly();
  readonly activeVideoTheater = this._activeVideoTheater.asReadonly();
  readonly activeBlogArticle = this._activeBlogArticle.asReadonly();
  readonly startInEditTagsMode = signal(false);

  initialUrlSynced = false;
  wasOnAnalyticsRoute = false;
  inAppModalHistoryDepth = 0;
  pendingRoutePackage: { author: string; name: string } | null = null;
  pendingRouteBlogModal = false;
  modalOpenRequestSeq = 0;
  authorDrawerRequestSeq = 0;
  dismissedOverlayUrl: string | null = null;
  lastDismissedCatalogUrl: string | null = null;
  pendingDismissalReplace = false;
  returnToPackageAfterModal: LuantiPackage | null = null;
  returnToPackageAfterAuthorDrawer: LuantiPackage | null = null;
  returnToAuthorAfterPackageModal: string | null = null;
  returnContextBeforeAnalytics: {
    type: 'package' | 'author';
    pkg?: LuantiPackage;
    username?: string;
  } | null = null;

  readonly catalogScrollByUrl = new Map<string, number>();
  scrollActionSeq = 0;
  modalCloseScrollOverride: number | null = null;

  buildCanonicalUrlString(targetPath: string, queryParams: Record<string, string | null>): string {
    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(queryParams)) {
      if (val !== null && val !== undefined && val !== '') {
        searchParams.set(key, val);
      }
    }
    const qs = searchParams.toString();
    return qs ? `${targetPath}?${qs}` : targetPath;
  }

  clearModalCloseScrollOverride(): void {
    this.modalCloseScrollOverride = null;
  }

  consumeModalCloseScrollOverride(): number | null {
    const val = this.modalCloseScrollOverride;
    this.modalCloseScrollOverride = null;
    return val;
  }

  isModalUrlPath(rawPath: string): boolean {
    const path = (rawPath || '/').split('?')[0] || '/';
    return (
      path === '/package' ||
      path.startsWith('/package/') ||
      path === '/packages' ||
      path.startsWith('/packages/') ||
      path === '/author' ||
      path.startsWith('/author/') ||
      path === '/analytics' ||
      path.startsWith('/analytics/') ||
      path === '/blog' ||
      path === '/submit' ||
      path === '/setup' ||
      path === '/profile' ||
      path === '/legal' ||
      path === '/privacy' ||
      path === '/delete-account'
    );
  }

  getCurrentBrowserUrl(): string {
    if (typeof window !== 'undefined' && window.location) {
      return (window.location.pathname || '/') + (window.location.search || '');
    }
    return this.router?.url || '/';
  }

  saveCurrentCatalogScrollPosition(): void {
    if (typeof window === 'undefined') return;
    const currentUrl = this.getCurrentBrowserUrl();
    const scrollY = Math.max(0, Math.round(window.scrollY || 0));
    if (!this.isModalUrlPath(currentUrl)) {
      this.catalogScrollByUrl.set(currentUrl, scrollY);
    }
    if (window.history && typeof window.history.replaceState === 'function') {
      try {
        const currentState =
          window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};
        window.history.replaceState({ ...currentState, __lhScrollY: scrollY }, '', currentUrl);
      } catch {
        // Ignore history replaceState errors in restricted environments
      }
    }
  }

  safeWindowScrollTo(options: ScrollToOptions): void {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    const isUnmockedJsdom =
      typeof navigator !== 'undefined' &&
      /jsdom/i.test(navigator.userAgent || '') &&
      !(window.scrollTo as any).mock &&
      !(window.scrollTo as any).__customScrollStub;
    if (isUnmockedJsdom) return;

    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    const bodyEl = typeof document !== 'undefined' ? document.body : null;
    const prevDocScrollBehavior = docEl ? docEl.style.scrollBehavior : '';
    const prevBodyScrollBehavior = bodyEl ? bodyEl.style.scrollBehavior : '';
    const prevDocOverflowAnchor = docEl ? (docEl.style as any).overflowAnchor : '';
    const prevBodyOverflowAnchor = bodyEl ? (bodyEl.style as any).overflowAnchor : '';

    if (docEl) {
      docEl.style.scrollBehavior = 'auto';
      (docEl.style as any).overflowAnchor = 'none';
    }
    if (bodyEl) {
      bodyEl.style.scrollBehavior = 'auto';
      (bodyEl.style as any).overflowAnchor = 'none';
    }

    try {
      window.scrollTo(options);
    } finally {
      if (docEl) {
        docEl.style.scrollBehavior = prevDocScrollBehavior;
        (docEl.style as any).overflowAnchor = prevDocOverflowAnchor;
      }
      if (bodyEl) {
        bodyEl.style.scrollBehavior = prevBodyScrollBehavior;
        (bodyEl.style as any).overflowAnchor = prevBodyOverflowAnchor;
      }
    }
  }

  scrollToCatalogTop(expectedSeq?: number): number {
    if (expectedSeq !== undefined && expectedSeq !== this.scrollActionSeq) {
      return this.scrollActionSeq;
    }
    const seq = expectedSeq ?? ++this.scrollActionSeq;
    this.modalCloseScrollOverride = 0;

    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return seq;

    if (
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    ) {
      try {
        const rect = document.activeElement.getBoundingClientRect?.();
        if (rect && rect.top > 180) {
          document.activeElement.blur();
        }
      } catch {
        // Ignore blur errors
      }
    }

    this.safeWindowScrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });

    const enforceTopIfNeeded = () => {
      if (this.scrollActionSeq !== seq) return;
      if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
      const currentY =
        window.scrollY ||
        (typeof document !== 'undefined'
          ? (document.documentElement?.scrollTop || 0) || (document.body?.scrollTop || 0)
          : 0);
      if (currentY > 0) {
        this.safeWindowScrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
      }
    };

    queueMicrotask(enforceTopIfNeeded);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        enforceTopIfNeeded();
        if (this.scrollActionSeq === seq && typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(enforceTopIfNeeded);
        }
      });
    }
    setTimeout(enforceTopIfNeeded, 0);
    return seq;
  }

  restoreCatalogScrollPositionOnPopState(currentUrl: string): void {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    if (this.isModalUrlPath(currentUrl)) return;
    const stateScrollY =
      typeof window.history?.state?.__lhScrollY === 'number' &&
      Number.isFinite(window.history.state.__lhScrollY)
        ? Math.max(0, Math.round(window.history.state.__lhScrollY))
        : undefined;
    const mapScrollY = this.catalogScrollByUrl.get(currentUrl);
    const targetScrollY = stateScrollY ?? mapScrollY;
    if (typeof targetScrollY !== 'number' || targetScrollY < 0) return;

    const seq = ++this.scrollActionSeq;
    this.modalCloseScrollOverride = targetScrollY;
    this.catalogScrollByUrl.set(currentUrl, targetScrollY);

    this.safeWindowScrollTo({ top: targetScrollY, left: 0, behavior: 'instant' as ScrollBehavior });

    const enforceTargetScrollIfNeeded = () => {
      if (this.scrollActionSeq !== seq) return;
      if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
      if (Math.abs((window.scrollY || 0) - targetScrollY) > 1) {
        this.safeWindowScrollTo({ top: targetScrollY, left: 0, behavior: 'instant' as ScrollBehavior });
      }
    };

    queueMicrotask(enforceTargetScrollIfNeeded);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        enforceTargetScrollIfNeeded();
        if (this.scrollActionSeq === seq && typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(enforceTargetScrollIfNeeded);
        }
      });
    }
    setTimeout(enforceTargetScrollIfNeeded, 0);
  }

  restoreDismissedOverlayBeforePush(nextUrl: string): boolean {
    const pendingOverlayUrl = this.dismissedOverlayUrl;
    this.dismissedOverlayUrl = null;
    this.lastDismissedCatalogUrl = null;
    if (!pendingOverlayUrl) {
      return false;
    }
    if (pendingOverlayUrl === nextUrl) {
      return true;
    }
    if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function') {
      try {
        window.history.replaceState(window.history.state, '', pendingOverlayUrl);
      } catch {
        // Ignore history state restoration errors
      }
    }
    return false;
  }

  updateSeoMeta(pkg: LuantiPackage): void {
    if (this.seoService) {
      this.seoService.updateForPackage(pkg);
      return;
    }
    const title = `${pkg.title} by ${pkg.author} — Luanti Hub`;
    this.titleService?.setTitle(title);
    this.metaService?.updateTag({ name: 'description', content: pkg.short_desc });
  }

  closeVideoTheater(): void {
    this._activeVideoTheater.set(null);
  }
}

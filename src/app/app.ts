import { Component, ChangeDetectionStrategy, inject, effect, signal, computed } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { HeaderComponent } from './features/header/header.component';
import { PackageDetailModalComponent } from './features/modal/package-detail-modal.component';
import { ServerDetailModalComponent } from './features/servers/server-detail-modal.component';
import { SubmitModalComponent } from './features/submit/submit-modal.component';
import { SetupGuideModalComponent } from './features/setup-guide/setup-guide-modal.component';
import { AuthModalComponent } from './features/auth/auth-modal.component';
import { ProfileDrawerComponent } from './features/profile/profile-drawer.component';
import { AuthorDrawerComponent } from './features/author/author-drawer.component';
import { VideoTheaterModalComponent } from './features/overlays/video-theater-modal.component';
import { BlogArticleModalComponent } from './features/overlays/blog-article-modal.component';
import { LegalModalComponent } from './features/overlays/legal-modal.component';
import { FrostedPreloaderComponent } from './shared/components/frosted-preloader.component';
import { BackToTopComponent } from './shared/components/back-to-top.component';
import { PackageService } from './core/services/package.service';
import { ServerListService } from './core/services/server-list.service';
import { PwaService } from './core/services/pwa.service';
import { AuthService } from './core/services/auth.service';
import { TranslatePipe } from './core/i18n/translate.pipe';
import { LucideCheck } from '@lucide/angular';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:scroll)': 'updatePageScrollState()',
    '(window:resize)': 'updatePageScrollState()',
    '(window:keydown)': 'handleKeyDown($event)'
  },
  imports: [
    RouterOutlet,
    TranslatePipe,
    HeaderComponent,
    PackageDetailModalComponent,
    ServerDetailModalComponent,
    SubmitModalComponent,
    SetupGuideModalComponent,
    AuthModalComponent,
    ProfileDrawerComponent,
    AuthorDrawerComponent,
    VideoTheaterModalComponent,
    BlogArticleModalComponent,
    LegalModalComponent,
    FrostedPreloaderComponent,
    BackToTopComponent,
    LucideCheck
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  readonly packageService = inject(PackageService);
  readonly serverListService = inject(ServerListService);
  readonly pwaService = inject(PwaService);
  readonly authService = inject(AuthService);
  private readonly router = inject(Router, { optional: true });
  private readonly sanitizer = inject(DomSanitizer);
  readonly currentYear = new Date().getFullYear();

  readonly theaterSafeEmbedUrl = computed<SafeResourceUrl | null>(() => {
    const state = this.packageService.activeVideoTheater();
    const rawUrl = state?.pkg?.video_url;
    if (!rawUrl || this.packageService.isDirectVideoUrl(rawUrl)) return null;
    const embedUrl = this.packageService.buildVideoEmbedUrl(rawUrl, {
      autoplay: true,
      mute: false,
      minimalControls: false,
      startSeconds: state.startSeconds
    });
    if (!embedUrl) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(embedUrl);
  });

  private savedScrollY = 0;
  private wasModalOpen = false;
  readonly isPageScrolledPastViewport = signal(false);

  readonly anyOverlayOpen = computed(() =>
    Boolean(
      this.packageService.activePackage() ||
      this.serverListService.activeServer() ||
      this.packageService.activeVideoTheater() ||
      this.packageService.activeBlogArticle() ||
      this.packageService.activeAuthorUsername() ||
      this.packageService.isSubmitModalOpen() ||
      this.packageService.isSetupModalOpen() ||
      this.packageService.isLegalModalOpen() ||
      this.authService.isAuthModalOpen() ||
      this.authService.isCompletingOAuth() ||
      this.authService.isOAuthRedirecting() ||
      (this.authService.isProfileDrawerOpen() && (this.authService.currentUser() || this.authService.isLoading()))
    )
  );

  readonly showPageBackToTop = computed(
    () => this.isPageScrolledPastViewport() && !this.anyOverlayOpen()
  );

  constructor() {
    // Lock background scroll whenever a modal or drawer is open while preserving scroll position
    effect(() => {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      const anyModalOpen = this.anyOverlayOpen();
      if (anyModalOpen && !this.wasModalOpen) {
        this.packageService.clearModalCloseScrollOverride();
        this.savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        this.wasModalOpen = true;
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        if (this.savedScrollY > 0 && window.scrollY !== this.savedScrollY) {
          window.scrollTo({ top: this.savedScrollY, behavior: 'instant' as ScrollBehavior });
        }
      } else if (!anyModalOpen && this.wasModalOpen) {
        const overrideScrollY = this.packageService.consumeModalCloseScrollOverride();
        const restoreY = overrideScrollY !== null ? overrideScrollY : this.savedScrollY;
        this.savedScrollY = 0;
        this.wasModalOpen = false;
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
        if (restoreY >= 0 && window.scrollY !== restoreY && (overrideScrollY !== null || restoreY > 0)) {
          window.scrollTo({ top: restoreY, left: 0, behavior: 'instant' as ScrollBehavior });
        }
        this.updatePageScrollState();
      }
    });
  }

  updatePageScrollState(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    const isPast = scrollY > viewportHeight;
    if (this.isPageScrolledPastViewport() !== isPast) {
      this.isPageScrolledPastViewport.set(isPast);
    }
  }

  scrollToTopOfPage(): void {
    if (typeof window === 'undefined') return;
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }

  onOpenAccountDeletionFromLegal(): void {
    this.packageService.closeLegalModal(!this.authService.isLoggedIn());
    this.authService.openAccountDeletionFlow();
  }

  onFooterServersClick(event: MouseEvent): void {
    if (event && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
    }
    this.packageService.closeAllModals(false);
    this.serverListService.closeServerDetail(false);
    if (this.router) {
      void this.router.navigate(['/servers']).catch(() => {});
    }
  }

  onFooterNavClick(
    event: MouseEvent,
    target: 'game' | 'mod' | 'txp' | 'git' | 'setup' | 'submit' | 'legal'
  ): void {
    if (event && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
    }
    if (target === 'setup') {
      this.packageService.openSetupModal();
    } else if (target === 'submit') {
      this.packageService.openSubmitModal();
    } else if (target === 'legal') {
      this.packageService.openLegalModal();
    } else {
      this.packageService.selectPrimaryNavTab(target);
    }
  }

  // Keyboard Shortcuts: '/' to search, 'Escape' to close modals
  handleKeyDown(event: KeyboardEvent): void {
    const activeTag = document.activeElement?.tagName;
    if (event.key === '/' && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
      event.preventDefault();
      document.getElementById('main-search-input')?.focus();
    } else if (event.key === 'Escape') {
      if (this.packageService.activeVideoTheater()) {
        this.packageService.closeVideoTheater();
      } else if (this.packageService.activeBlogArticle()) {
        this.packageService.closeBlogArticleModal();
      } else if (this.authService.isAuthModalOpen()) {
        this.authService.closeAuthModal();
      } else if (this.authService.isProfileDrawerOpen()) {
        this.authService.closeProfileDrawer();
      } else if (this.packageService.activeAuthorUsername()) {
        this.packageService.closeAuthorDrawer();
      } else if (this.packageService.activePackage()) {
        if (this.packageService.tryCloseModalSubOverlay()) {
          return;
        }
        this.packageService.closePackageModal();
      } else if (this.serverListService.activeServer()) {
        this.serverListService.closeServerDetail();
      } else if (this.packageService.isSubmitModalOpen()) {
        this.packageService.closeSubmitModal();
      } else if (this.packageService.isSetupModalOpen()) {
        this.packageService.closeSetupModal();
      } else if (this.packageService.isLegalModalOpen()) {
        this.packageService.closeLegalModal();
      }
    }
  }
}

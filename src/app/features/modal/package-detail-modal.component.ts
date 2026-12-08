import {
  Component,
  ChangeDetectionStrategy,
  Input,
  viewChild,
  ElementRef,
  NgZone,
  inject,
  signal,
  computed,
  effect,
  untracked,
  OnInit,
  OnChanges,
  AfterViewInit,
  OnDestroy
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import {
  LuantiPackage,
  CommunityReview,
  PackageRelease,
  ReleaseNotesPayload,
  PackageModalFocusRequest,
  hasComplementaryContentDbSource,
  reconcilePackageDownloadCounts
} from '../../core/models/package.model';
import {
  buildDirectGitScreenshotFallbackUrls,
  buildRawDirectoryBaseUrl,
  formatContentDbCdnUrl,
  isContentDbThumbnailUrl,
  upgradeContentDbThumbnailUrl
} from '../../core/config/git-providers.config';
import {
  hasOrganicCodeTag,
  inferGameSupportFromDependencies,
  ORGANIC_CODE_TAG,
  parseBadgeTagsArray
} from '../../core/config/package-utils.config';
import { PackageService } from '../../core/services/package.service';
import { SettingsService } from '../../core/services/settings.service';
import { PwaService } from '../../core/services/pwa.service';
import { AuthService } from '../../core/services/auth.service';
import { SandboxMemoryGuardService } from '../../core/services/sandbox-memory-guard.service';
import { PwaSandboxModalComponent } from '../sandbox/pwa-sandbox-modal.component';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { CompactNumberPipe } from '../../shared/pipes/compact-number.pipe';
import { PackageBadgesComponent } from '../../shared/components/package-badges.component';
import { DownloadAnalyticsChartComponent } from '../../shared/components/download-analytics-chart.component';
import { PackageCardComponent } from '../card/package-card.component';
import { BackToTopComponent } from '../../shared/components/back-to-top.component';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TranslationService } from '../../core/i18n/translation.service';
import { ThemeIconComponent } from '../../shared/components/theme-icon.component';
import { PackageDependenciesSectionComponent } from './sections/package-dependencies-section.component';
import { PackageReviewsSectionComponent } from './sections/package-reviews-section.component';
import { PackageReleasesSectionComponent } from './sections/package-releases-section.component';
import {
  getExternalHostLabel as resolveExternalHostLabel,
  getSafeExternalHref as resolveSafeExternalHref,
  normalizeTextForDedup,
  parseSafeMarkdownHtml
} from './package-markdown.helper';
import {
  LucideX,
  LucideShare2,
  LucideHeart,
  LucideCopy,
  LucideCheck,
  LucideStar,
  LucideShieldCheck,
  LucideShieldAlert,
  LucideFlag,
  LucideGitBranch,
  LucideGlobe,
  LucideDownload,
  LucideTerminal,
  LucideBookOpen,
  LucideExternalLink,
  LucideMessageSquare,
  LucideAlertCircle,
  LucideImage,
  LucideUser,
  LucideChevronDown,
  LucideChevronLeft,
  LucideChevronRight,
  LucideTag,
  LucideTrash2,
  LucideTrendingUp,
  LucideRefreshCw,
  LucidePlay,
  LucideMaximize2,
  LucideZoomIn,
  LucideZoomOut,
  LucideLeaf
} from '@lucide/angular';

@Component({
  selector: 'app-package-detail-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'handleWindowKeyDown($event)'
  },
  imports: [
    DatePipe,
    FormsModule,
    ImgFallbackDirective,
    TooltipDirective,
    OverlayFocusDirective,
    CompactNumberPipe,
    PackageBadgesComponent,
    DownloadAnalyticsChartComponent,
    PackageCardComponent,
    BackToTopComponent,
    TranslatePipe,
    ThemeIconComponent,
    PwaSandboxModalComponent,
    PackageDependenciesSectionComponent,
    PackageReviewsSectionComponent,
    PackageReleasesSectionComponent,
    LucideX,
    LucideShare2,
    LucideHeart,
    LucideCopy,
    LucideCheck,
    LucideStar,
    LucideShieldCheck,
    LucideShieldAlert,
    LucideFlag,
    LucideGitBranch,
    LucideGlobe,
    LucideDownload,
    LucideTerminal,
    LucideBookOpen,
    LucideExternalLink,
    LucideMessageSquare,
    LucideAlertCircle,
    LucideImage,
    LucideUser,
    LucideChevronDown,
    LucideChevronLeft,
    LucideChevronRight,
    LucideTag,
    LucideTrash2,
    LucideTrendingUp,
    LucideRefreshCw,
    LucidePlay,
    LucideMaximize2,
    LucideZoomIn,
    LucideZoomOut,
    LucideLeaf
  ],
  templateUrl: './package-detail-modal.component.html'
})
export class PackageDetailModalComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy {
  @Input({ required: true }) package!: LuantiPackage;

  readonly packageService = inject(PackageService);
  readonly settingsService = inject(SettingsService);
  readonly pwaService = inject(PwaService);
  readonly authService = inject(AuthService);
  readonly sandboxGuard = inject(SandboxMemoryGuardService);
  private readonly i18n = inject(TranslationService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly ngZone = inject(NgZone);

  readonly isSandboxOpen = signal<boolean>(false);
  readonly sandboxManifestCompatible = signal<boolean>(true);
  readonly sandboxManifestNoSupportedGame = signal<boolean>(false);
  readonly sandboxManifestHasSupportedGame = signal<boolean>(false);
  private sandboxVerifiedForKey = '';

  readonly hasSupportedGameForSandbox = computed<boolean>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return false;
    if (pkg.type === 'game' || pkg.type === 'txp') return true;
    if (this.sandboxManifestNoSupportedGame()) return false;
    if (
      pkg.supports_all_games ||
      this.compatibleGames().length > 0 ||
      this.sandboxManifestHasSupportedGame()
    ) {
      return true;
    }
    if (inferGameSupportFromDependencies(pkg.dependencies, pkg.optional_dependencies).length > 0) {
      return true;
    }
    return false;
  });

  readonly isSandboxButtonDisabled = computed<boolean>(() => !this.hasSupportedGameForSandbox());

  readonly isSandboxEnabled = computed<boolean>(() => {
    if (!this.sandboxGuard.isSandboxFeatureEnabled() || this.isPackageDelisted()) {
      return false;
    }
    const pkg = this.packageService.activePackage() || this.package;
    return (
      this.sandboxManifestCompatible() &&
      this.sandboxGuard.isPackageEligibleForSandbox(pkg, this.releases())
    );
  });

  readonly activeTab = signal<'reviews' | 'releases' | 'compliance' | 'analytics'>('reviews');
  readonly reviews = signal<CommunityReview[]>([]);
  readonly isLoadingReviews = signal<boolean>(true);
  readonly luantiHubReviewsCount = computed(() =>
    this.reviews().filter(r => r.source !== 'contentdb').length
  );
  readonly contentDbReviewsCount = computed(() =>
    this.reviews().filter(r => r.source === 'contentdb').length
  );
  readonly releases = signal<PackageRelease[]>([]);
  readonly isLoadingReleases = signal<boolean>(true);
  readonly isReadmeExpanded = signal<boolean>(false);
  readonly isLoadingReadme = signal<boolean>(false);
  readonly dependenciesManualOverride = signal<boolean | null>(null);
  readonly DEPENDENCIES_COLLAPSE_THRESHOLD = 20;

  getTotalDependenciesCount(pkg?: LuantiPackage | null): number {
    const target = pkg ?? this.packageService.activePackage() ?? this.package;
    if (!target) return 0;
    return (
      (target.dependencies?.length ?? 0) +
      (target.optional_dependencies?.length ?? 0) +
      (target.provides?.length ?? 0)
    );
  }

  readonly isDependenciesExpanded = computed<boolean>(() => {
    const manual = this.dependenciesManualOverride();
    if (manual !== null) return manual;
    const pkg = this.packageService.activePackage() ?? this.package;
    return this.getTotalDependenciesCount(pkg) <= this.DEPENDENCIES_COLLAPSE_THRESHOLD;
  });

  toggleDependencies(): void {
    this.dependenciesManualOverride.set(!this.isDependenciesExpanded());
  }

  readonly reverseDepsManualOverride = signal<boolean | null>(null);
  readonly reverseDependencies = computed(() => {
    const pkg = this.packageService.activePackage() ?? this.package;
    return this.packageService.getReverseDependencies(pkg, 24);
  });

  readonly isReverseDepsExpanded = computed<boolean>(() => {
    const manual = this.reverseDepsManualOverride();
    if (manual !== null) return manual;
    return this.reverseDependencies().totalCount <= 12;
  });

  toggleReverseDependencies(): void {
    this.reverseDepsManualOverride.set(!this.isReverseDepsExpanded());
  }

  readonly compatibleGames = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    const gsList = Array.isArray(pkg?.game_support) ? pkg.game_support : [];
    return gsList.filter(gs => gs && gs.game && gs.supports !== false);
  });

  readonly incompatibleGames = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    const gsList = Array.isArray(pkg?.game_support) ? pkg.game_support : [];
    return gsList.filter(gs => gs && gs.game && gs.supports === false);
  });
  readonly isHydratingDetails = computed<boolean>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return false;
    if (this.packageService.isPackageDeepHydrated(pkg)) return false;
    return this.packageService.isLoadingDetails();
  });
  readonly RELEASES_PAGE_SIZE = 5;
  readonly MAX_RELEASES_CAP = 10;
  readonly releasesPage = signal<number>(1);
  readonly cappedReleases = computed<PackageRelease[]>(() => {
    const realReleases = this.releases().filter(
      r => r && r.commit_sha !== 'HEAD' && r.version !== 'latest' && String(r.id) !== 'git-branch-fallback'
    );
    return this.packageService.sortAndCapReleases(realReleases, this.MAX_RELEASES_CAP);
  });
  readonly totalReleasePages = computed<number>(() =>
    Math.max(1, Math.ceil(this.cappedReleases().length / this.RELEASES_PAGE_SIZE))
  );
  readonly paginatedReleases = computed<PackageRelease[]>(() => {
    const list = this.cappedReleases();
    const page = Math.min(Math.max(1, this.releasesPage()), this.totalReleasePages());
    const start = (page - 1) * this.RELEASES_PAGE_SIZE;
    return list.slice(start, start + this.RELEASES_PAGE_SIZE);
  });

  // Paginated & Lazy-Loaded "Community Reviews" state (5 per page, triggered within 280px of viewport)
  readonly REVIEWS_PAGE_SIZE = 5;
  readonly reviewsPage = signal<number>(1);
  readonly totalReviewPages = computed<number>(() =>
    Math.max(1, Math.ceil(this.reviews().length / this.REVIEWS_PAGE_SIZE))
  );
  readonly paginatedReviews = computed<CommunityReview[]>(() => {
    const list = this.reviews();
    const page = Math.min(Math.max(1, this.reviewsPage()), this.totalReviewPages());
    const start = (page - 1) * this.REVIEWS_PAGE_SIZE;
    return list.slice(start, start + this.REVIEWS_PAGE_SIZE);
  });
  readonly reviewsRangeStart = computed<number>(() => {
    const total = this.reviews().length;
    if (total === 0) return 0;
    const page = Math.min(Math.max(1, this.reviewsPage()), this.totalReviewPages());
    return (page - 1) * this.REVIEWS_PAGE_SIZE + 1;
  });
  readonly reviewsRangeEnd = computed<number>(() => {
    const total = this.reviews().length;
    if (total === 0) return 0;
    return Math.min(total, this.reviewsRangeStart() + this.REVIEWS_PAGE_SIZE - 1);
  });
  readonly totalReviewCount = computed<number>(() => {
    const loaded = this.reviews().length;
    const pkg = this.packageService.activePackage() || this.package;
    const tc = pkg?.review_thread_counts;
    const threadSum = tc
      ? Number(tc.positive || 0) + Number(tc.neutral || 0) + Number(tc.negative || 0)
      : 0;
    return Math.max(loaded, threadSum);
  });

  // Lazy-Loaded "Similar Packages" & "Community Reviews" sentinels
  readonly modalScrollContainerRef = viewChild<ElementRef<HTMLDivElement>>('modalScrollContainer');
  readonly similarSentinelRef = viewChild<ElementRef<HTMLElement>>('similarSectionSentinel');
  readonly reviewsSentinelRef = viewChild<ElementRef<HTMLElement>>('reviewsSectionSentinel');
  readonly isSimilarNearViewport = signal<boolean>(false);
  readonly isReviewsNearViewport = signal<boolean>(false);
  private similarObserver: IntersectionObserver | null = null;
  private reviewsObserver: IntersectionObserver | null = null;
  private reviewsFetchTriggeredForKey = '';
  readonly similarPackages = computed<LuantiPackage[]>(() => {
    if (!this.isSimilarNearViewport()) return [];
    const pkg = this.packageService.activePackage() || this.package;
    return this.packageService.getSimilarPackages(pkg, 4);
  });

  readonly copied = signal(false);
  readonly copiedUrl = signal(false);
  readonly copiedTechId = signal(false);
  readonly showConfLocations = signal(false);
  readonly activeBannerUrl = signal<string | null>(null);

  // Media Carousel, Video Player & Zoom Lightbox state
  readonly mediaThumbStripRef = viewChild<ElementRef<HTMLDivElement>>('mediaThumbStrip');
  readonly lightboxViewportRef = viewChild<ElementRef<HTMLDivElement>>('lightboxViewport');
  readonly mediaCarouselIndex = signal<number>(0);
  readonly isVideoPlaying = signal<boolean>(false);
  readonly lightboxImageUrl = signal<string | null>(null);
  readonly isLightboxZoomed = signal<boolean>(false);
  readonly isLightboxDragging = signal<boolean>(false);
  readonly failedScreenshotUrls = signal<Set<string>>(new Set());
  private mediaTouchStartX = 0;
  private mediaTouchStartY = 0;
  private lightboxTouchStartX = 0;
  private lightboxTouchStartY = 0;
  private lightboxDragStartX = 0;
  private lightboxDragStartY = 0;
  private lightboxDragScrollLeft = 0;
  private lightboxDragScrollTop = 0;
  private lightboxDragMoved = false;

  onScreenshotLoad(event: Event, url?: string | null): void {
    const img = event?.target as HTMLImageElement | null;
    if (!img) return;
    const failed1x1 = img.getAttribute('data-lh-failed-1x1');
    if (failed1x1) {
      img.removeAttribute('data-lh-failed-1x1');
      this.onScreenshotError(url || failed1x1);
      return;
    }
    if (img.naturalWidth > 0 && img.naturalWidth <= 1 && img.naturalHeight > 0 && img.naturalHeight <= 1) {
      this.onScreenshotError(url, event);
    }
  }

  onScreenshotError(url?: string | null, event?: Event): void {
    const img = event?.target as HTMLImageElement | null;
    const failedAttr = img?.getAttribute('data-lh-failed-src') || '';
    if (failedAttr && img) {
      img.removeAttribute('data-lh-failed-src');
    }
    const domSrc = img ? (failedAttr || img.getAttribute('src') || img.currentSrc || img.src || '') : '';
    const rawCandidate = (url?.trim() || domSrc).trim();
    const clean = this.packageService.toProxiedGitImageIfNeeded(rawCandidate) || rawCandidate;
    if (!clean || clean === 'logo.svg' || clean.endsWith('/logo.svg')) return;
    if (this.activeBannerUrl() === clean || this.activeBannerUrl() === rawCandidate) {
      this.activeBannerUrl.set(null);
    }
    const currentFailed = this.failedScreenshotUrls();
    if (!currentFailed.has(clean)) {
      const next = new Set(currentFailed);
      next.add(clean);
      if (rawCandidate && rawCandidate !== clean) {
        next.add(rawCandidate);
      }
      this.failedScreenshotUrls.set(next);
    }
    const totalAfter = this.mediaSlides().length;
    if (totalAfter > 0 && this.mediaCarouselIndex() >= totalAfter) {
      this.mediaCarouselIndex.set(Math.max(0, totalAfter - 1));
    }
  }

  readonly activeScreenshots = computed<string[]>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return [];
    const failed = this.failedScreenshotUrls();
    const merged = this.packageService.mergePackageScreenshots(
      [pkg.banner, pkg.thumbnail],
      pkg.screenshots
    );
    return merged.filter(u => !failed.has(u));
  });

  getScreenshotCaption(url?: string | null): string | undefined {
    if (!url) return undefined;
    const pkg = this.packageService.activePackage() || this.package;
    const metaList = Array.isArray(pkg?.screenshot_meta) ? pkg.screenshot_meta : [];
    if (metaList.length === 0) return undefined;
    const direct = metaList.find(m => m && m.url === url && m.title);
    if (direct?.title) return direct.title;
    const shots = this.activeScreenshots();
    const idx = shots.indexOf(url);
    if (idx >= 0 && idx < metaList.length && metaList[idx]?.title) {
      return metaList[idx].title;
    }
    return undefined;
  }

  readonly mediaSlides = computed<Array<{ type: 'video' | 'image'; url: string; thumbnail: string; caption?: string }>>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return [];
    const slides: Array<{ type: 'video' | 'image'; url: string; thumbnail: string; caption?: string }> = [];
    if (pkg.video_url) {
      slides.push({
        type: 'video',
        url: pkg.video_url,
        thumbnail: pkg.video_thumbnail_url || this.bannerImage
      });
    }
    const shots = this.activeScreenshots();
    const metaList = Array.isArray(pkg.screenshot_meta) ? pkg.screenshot_meta : [];
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      const matchedMeta = metaList.find(m => m && m.url === shot && m.title) || metaList[i];
      slides.push({
        type: 'image',
        url: shot,
        thumbnail: formatContentDbCdnUrl(shot, 'tile') || shot,
        caption: matchedMeta?.title || undefined
      });
    }
    return slides;
  });

  readonly MAX_VISIBLE_DOTS = 9;

  readonly visibleMediaDots = computed<Array<{ index: number; url: string; edgeScale: 'normal' | 'sm' | 'xs' }>>(() => {
    const slides = this.mediaSlides();
    const total = slides.length;
    const maxDots = this.MAX_VISIBLE_DOTS;
    if (total <= maxDots) {
      return slides.map((s, index) => ({ index, url: s.url, edgeScale: 'normal' }));
    }

    const current = Math.min(Math.max(0, this.mediaCarouselIndex()), total - 1);
    const half = Math.floor(maxDots / 2);
    let start = Math.max(0, current - half);
    let end = start + maxDots - 1;
    if (end >= total) {
      end = total - 1;
      start = Math.max(0, end - maxDots + 1);
    }

    const hasMoreLeft = start > 0;
    const hasMoreRight = end < total - 1;
    const result: Array<{ index: number; url: string; edgeScale: 'normal' | 'sm' | 'xs' }> = [];

    for (let idx = start; idx <= end; idx++) {
      const offsetFromLeft = idx - start;
      const offsetFromRight = end - idx;
      let edgeScale: 'normal' | 'sm' | 'xs' = 'normal';

      if (idx !== current) {
        if ((hasMoreLeft && offsetFromLeft === 0) || (hasMoreRight && offsetFromRight === 0)) {
          edgeScale = 'xs';
        } else if ((hasMoreLeft && offsetFromLeft === 1) || (hasMoreRight && offsetFromRight === 1)) {
          edgeScale = 'sm';
        }
      }
      result.push({ index: idx, url: slides[idx].url, edgeScale });
    }
    return result;
  });

  readonly safeVideoEmbedUrl = computed<SafeResourceUrl | null>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    const rawUrl = pkg?.video_url;
    if (!rawUrl || this.isDirectVideoUrl(rawUrl)) return null;
    const embedUrl = this.buildVideoEmbedUrl(rawUrl);
    if (!embedUrl) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(embedUrl);
  });

  readonly devStateBadge = computed<{ label: string; classes: string } | null>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    const raw = (pkg?.dev_state || '').trim().toUpperCase();
    if (!raw) return null;
    switch (raw) {
      case 'ACTIVELY_DEVELOPED':
        return { label: 'Actively Developed', classes: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40' };
      case 'MAINTENANCE_ONLY':
        return { label: 'Maintenance Only', classes: 'bg-sky-500/20 text-sky-300 border-sky-400/40' };
      case 'WIP':
        return { label: 'Work in Progress', classes: 'bg-amber-500/20 text-amber-300 border-amber-400/40' };
      case 'AS_IS':
        return { label: 'Provided As-Is', classes: 'bg-slate-500/20 text-slate-300 border-slate-400/40' };
      case 'DEPRECATED':
        return { label: 'Deprecated', classes: 'bg-rose-500/20 text-rose-300 border-rose-400/40' };
      case 'LOOKING_FOR_MAINTAINER':
        return { label: 'Needs Maintainer', classes: 'bg-purple-500/20 text-purple-300 border-purple-400/40' };
      default:
        return {
          label: raw.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()),
          classes: 'bg-slate-500/20 text-slate-300 border-slate-400/40'
        };
    }
  });

  readonly extraMaintainers = computed<string[]>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg || !Array.isArray(pkg.maintainers)) return [];
    const authorLower = (pkg.author || '').toLowerCase();
    return pkg.maintainers.filter(m => Boolean(m) && m.toLowerCase() !== authorLower);
  });

  // Review Form state
  readonly userRating = signal(5);
  readonly _reviewTitle = signal('');
  readonly _reviewComment = signal('');
  readonly isSubmittingReview = signal(false);
  readonly flaggingReviewId = signal<string | null>(null);
  readonly _flagReviewReason = signal('');
  readonly isSubmittingReviewFlag = signal(false);
  readonly flaggedReviewIds = signal<Set<string>>(new Set());
  readonly deletingReviewId = signal<string | null>(null);

  // Report & Moderation state
  readonly isReportOpen = signal(false);
  private readonly _reportReason = signal('dmca');
  private readonly _reportDetails = signal('');
  readonly isReporting = signal(false);
  readonly isModerating = signal(false);
  readonly isConfirmingRemove = signal(false);

  get reviewTitle(): string { return this._reviewTitle(); }
  set reviewTitle(v: string) { this._reviewTitle.set(v); }
  get reviewComment(): string { return this._reviewComment(); }
  set reviewComment(v: string) { this._reviewComment.set(v); }
  get flagReviewReason(): string { return this._flagReviewReason(); }
  set flagReviewReason(v: string) { this._flagReviewReason.set(v); }
  get reportReason(): string { return this._reportReason(); }
  set reportReason(v: string) { this._reportReason.set(v); }
  get reportDetails(): string { return this._reportDetails(); }
  set reportDetails(v: string) { this._reportDetails.set(v); }

  // Author Metadata & Tag Editing state (LuantiHub-First)
  readonly isEditingTags = signal(false);
  readonly editableTags = signal<string[]>([]);
  readonly editableBadgeTags = signal<string[]>([]);
  readonly editableDevState = signal<string>('');
  readonly editableMinEngineVersion = signal<string>('');
  readonly editableMaxEngineVersion = signal<string>('');
  readonly editableLicense = signal<string>('');
  readonly editableMediaLicense = signal<string>('');
  readonly isResyncingGit = signal(false);
  readonly editableSupportsAllGames = signal<boolean>(false);
  readonly editableGameSupportMap = signal<Record<string, 'compatible' | 'incompatible'>>({});
  readonly editableContentWarnings = signal<string[]>([]);
  readonly editableTranslationLang = signal<string>('de');
  readonly editableTranslatedTitle = signal<string>('');
  readonly editableTranslatedShortDesc = signal<string>('');
  readonly editableTranslationsMap = signal<Record<string, { title?: string; short_desc?: string; desc?: string }>>({});
  readonly isSavingTags = signal(false);

  readonly editableTagOptions = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    return this.packageService.getSelectableTagsForPackageType(pkg?.type, this.editableTags());
  });
  readonly editableCategoryTags = computed(() =>
    this.editableTagOptions().filter(t => t.name.toLowerCase().startsWith('category_'))
  );
  readonly editableFeatureTags = computed(() =>
    this.editableTagOptions().filter(t => !t.name.toLowerCase().startsWith('category_'))
  );

  // Expandable Release Notes & Live Git Tag Sync state
  readonly expandedReleaseKeys = signal<Set<string>>(new Set());
  readonly loadingReleaseNotesKey = signal<string | null>(null);
  readonly releaseNotesByKey = signal<Map<string, ReleaseNotesPayload>>(new Map());
  readonly isSyncingReleases = signal(false);

  readonly canModerate = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    return this.authService.canManagePackage(pkg);
  });

  readonly isGitSubmittedPackage = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return false;
    return (
      pkg.source === 'git' ||
      (Array.isArray(pkg.sources) && pkg.sources.includes('git')) ||
      Boolean(pkg.provider && pkg.provider !== 'contentdb')
    );
  });

  readonly isPackageAuthor = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    return this.authService.isPackageAuthor(pkg);
  });

  readonly isPackageDelisted = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return false;
    if (pkg.status === 'delisted' || pkg.status === 'flagged') return true;
    const targetId = (pkg.id || `${pkg.author}/${pkg.name}`).toLowerCase();
    return this.authService
      .delistedPackages()
      .some(d => (d.id || `${d.author}/${d.name}`).toLowerCase() === targetId);
  });

  getSafeExternalHref(rawUrl?: string | null): string | null {
    return resolveSafeExternalHref(rawUrl);
  }

  getExternalHostLabel(rawUrl?: string | null): string {
    return resolveExternalHostLabel(rawUrl);
  }

  onMarkdownContentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#')) return;
    const safeExt = this.getSafeExternalHref(rawHref);
    if (safeExt && typeof window !== 'undefined') {
      event.preventDefault();
      window.open(safeExt, '_blank', 'noopener,noreferrer');
    }
  }

  parseSafeMarkdown(markdownText: string): string {
    return parseSafeMarkdownHtml(markdownText, this.sanitizer);
  }

  private normalizeTextForDedup(text: string): string {
    return normalizeTextForDedup(text);
  }

  private getRawAssetBase(pkg: LuantiPackage): string | undefined {
    const repoUrl = this.packageService.normalizeGitRepoUrl(pkg?.repo_url);
    if (!repoUrl) return undefined;
    return buildRawDirectoryBaseUrl(repoUrl, pkg.default_branch || 'main');
  }

  readonly renderedDescription = computed<string | null>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return null;
    const localized = this.packageService.getLocalizedPackageText(pkg);
    const rawDesc = (localized.desc || pkg.desc || '').trim();
    const rawReadme = (pkg.readme || '').trim();
    const shortDesc = (localized.short_desc || pkg.short_desc || '').trim();
    const isPureGit = pkg.source === 'git' && (!pkg.sources || !pkg.sources.includes('official'));

    // Only deduplicate description against README when the README accordion is actively expanded
    if (rawReadme && this.isReadmeExpanded()) {
      const normDesc = this.normalizeTextForDedup(rawDesc);
      const normReadme = this.normalizeTextForDedup(rawReadme);
      const isDescDuplicateOfReadme =
        isPureGit ||
        !normDesc ||
        normDesc === normReadme ||
        (normDesc.length > 40 && (normReadme.includes(normDesc) || normDesc.includes(normReadme)));

      if (isDescDuplicateOfReadme) {
        const normShort = this.normalizeTextForDedup(shortDesc);
        if (!shortDesc || normShort === normReadme) {
          return null;
        }
        const rewrittenShort = this.packageService.rewriteRelativeMarkdownUrls(shortDesc, this.getRawAssetBase(pkg));
        return this.parseSafeMarkdown(rewrittenShort);
      }
    }

    const raw = rawDesc || shortDesc;
    if (!raw) return null;
    const rewritten = this.packageService.rewriteRelativeMarkdownUrls(raw, this.getRawAssetBase(pkg));
    return this.parseSafeMarkdown(rewritten);
  });

  readonly renderedReadme = computed<string | null>(() => {
    const pkg = this.packageService.activePackage() || this.package;
    const rawReadme = (pkg?.readme || this.packageService.getCachedReadme(pkg) || '').trim();
    if (!rawReadme) return null;
    const rewritten = this.packageService.rewriteRelativeMarkdownUrls(rawReadme, this.getRawAssetBase(pkg));
    return this.parseSafeMarkdown(rewritten);
  });

  async toggleReadme(): Promise<void> {
    const nextExpanded = !this.isReadmeExpanded();
    this.isReadmeExpanded.set(nextExpanded);
    if (!nextExpanded) return;

    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    const existingReadme = (pkg.readme || this.packageService.getCachedReadme(pkg) || '').trim();
    if (existingReadme || this.isLoadingReadme()) return;

    const targetKey = this.loadedPackageKey;
    this.isLoadingReadme.set(true);
    try {
      await this.packageService.fetchPackageReadme(pkg);
    } finally {
      if (this.loadedPackageKey === targetKey) {
        this.isLoadingReadme.set(false);
      }
    }
  }

  get shareUrl(): string {
    const pkg = this.packageService.activePackage() || this.package;
    if (typeof window === 'undefined' || !pkg) return '';
    const resolvedAuthor =
      pkg.author ||
      (pkg as any).author_name ||
      (typeof pkg.id === 'string' && pkg.id.includes('/') ? pkg.id.split('/')[0] : '');
    return `${window.location.origin}/package/${encodeURIComponent(resolvedAuthor)}/${encodeURIComponent(pkg.name)}`;
  }

  protected get effectivePackage(): LuantiPackage {
    return this.packageService.activePackage() || this.package;
  }

  get hasComplementaryContentDb(): boolean {
    return hasComplementaryContentDbSource(this.effectivePackage);
  }

  get verifiedGitRepoHref(): string {
    const pkg = this.effectivePackage;
    const normalized = this.packageService.normalizeGitRepoUrl(pkg?.repo_url);
    return normalized && pkg?.git_repo_status !== 'broken_404' ? normalized : '';
  }

  get contentDbPackageHref(): string {
    if (!this.hasComplementaryContentDb) return '';
    const pkg = this.effectivePackage;
    const cdbAuthor = pkg?.contentdb_author || pkg?.author;
    const cdbName = pkg?.contentdb_name || pkg?.name;
    if (!cdbAuthor || !cdbName) return '';
    return `https://content.luanti.org/packages/${encodeURIComponent(cdbAuthor)}/${encodeURIComponent(cdbName)}/`;
  }

  get hasValidGitRepo(): boolean {
    return Boolean(this.verifiedGitRepoHref);
  }

  get gitRepoUrl(): string {
    return this.verifiedGitRepoHref || this.contentDbPackageHref;
  }

  private get reconciledDownloadStats() {
    const pkg = this.effectivePackage;
    return reconcilePackageDownloadCounts({
      contentdbDownloads: pkg?.contentdb_downloads,
      luantihubDownloads: pkg?.luantihub_downloads,
      reportedTotalDownloads: pkg?.downloads,
      hasContentDbSource: this.hasComplementaryContentDb,
      isPureGitOnly: !this.hasComplementaryContentDb
    });
  }

  get reconciledTotalDownloads(): number {
    return this.reconciledDownloadStats.downloads;
  }

  get reconciledHubDownloads(): number {
    return this.reconciledDownloadStats.luantihubDownloads;
  }

  get reconciledContentDbDownloads(): number {
    return this.reconciledDownloadStats.contentdbDownloads;
  }

  get bannerImage(): string {
    const pkg = this.packageService.activePackage() || this.package;
    const failed = this.failedScreenshotUrls();
    const preferredGitShot = [pkg?.banner, pkg?.thumbnail, this.package?.banner, this.package?.thumbnail]
      .map(u => this.packageService.toProxiedGitImageIfNeeded(u))
      .find(u => Boolean(u) && u !== 'logo.svg' && !failed.has(u) && this.packageService.isGitScreenshotUrl(u));
    if (preferredGitShot) {
      return preferredGitShot;
    }
    const shots = this.activeScreenshots();
    if (shots.length > 0) {
      return shots[0];
    }
    for (const rawBanner of [pkg?.banner, this.package?.banner]) {
      const candidateBanner = this.packageService.toProxiedGitImageIfNeeded(rawBanner);
      if (
        candidateBanner &&
        candidateBanner !== 'logo.svg' &&
        !candidateBanner.includes('/storage/screenshots/') &&
        !isContentDbThumbnailUrl(candidateBanner) &&
        !failed.has(candidateBanner)
      ) {
        return candidateBanner;
      }
    }
    for (const rawCandidate of [pkg?.banner, this.package?.banner, pkg?.thumbnail, this.package?.thumbnail]) {
      const candidate = this.packageService.toProxiedGitImageIfNeeded(rawCandidate);
      const upgraded = upgradeContentDbThumbnailUrl(candidate) || candidate;
      if (
        upgraded &&
        upgraded !== 'logo.svg' &&
        !upgraded.includes('/storage/screenshots/') &&
        !failed.has(upgraded)
      ) {
        return upgraded;
      }
    }
    for (const rawThumb of [pkg?.thumbnail, this.package?.thumbnail]) {
      const candidateThumb = this.packageService.toProxiedGitImageIfNeeded(rawThumb);
      const upgradedThumb = upgradeContentDbThumbnailUrl(candidateThumb) || candidateThumb;
      if (
        upgradedThumb &&
        upgradedThumb !== 'logo.svg' &&
        !upgradedThumb.includes('/storage/screenshots/') &&
        !this.packageService.isGitScreenshotUrl(upgradedThumb)
      ) {
        return upgradedThumb;
      }
    }
    if (failed.size > 0) {
      for (const rawCandidate of [
        pkg?.banner,
        ...(pkg?.screenshots ?? []),
        this.package?.banner,
        ...(this.package?.screenshots ?? []),
        pkg?.thumbnail,
        this.package?.thumbnail
      ]) {
        if (!rawCandidate || !this.packageService.isGitScreenshotUrl(rawCandidate)) continue;
        const alt = buildDirectGitScreenshotFallbackUrls(rawCandidate).find(u => !failed.has(u));
        if (alt) return alt;
      }
    }
    return 'logo.svg';
  }

  get modalHeaderBannerUrl(): string {
    const raw = this.activeBannerUrl() || this.bannerImage;
    if (!raw || raw === 'logo.svg' || this.packageService.isGitScreenshotUrl(raw)) {
      return raw || 'logo.svg';
    }
    return formatContentDbCdnUrl(raw, 'banner') || raw;
  }

  getSlideDisplayUrl(url: string): string {
    if (!url || url === 'logo.svg' || this.packageService.isGitScreenshotUrl(url)) {
      return url || 'logo.svg';
    }
    return formatContentDbCdnUrl(url, 'gallery') || url;
  }

  getLightboxDisplayUrl(url: string): string {
    if (!url || url === 'logo.svg' || this.packageService.isGitScreenshotUrl(url)) {
      return url || 'logo.svg';
    }
    return formatContentDbCdnUrl(url, 'original') || url;
  }

  get fallbackBannerThumbnail(): string | undefined {
    const pkg = this.packageService.activePackage() || this.package;
    const currentBanner = this.activeBannerUrl() || this.bannerImage;
    const failed = this.failedScreenshotUrls();
    const pkgThumb = this.packageService.toProxiedGitImageIfNeeded(pkg?.thumbnail);
    const inputThumb = this.packageService.toProxiedGitImageIfNeeded(this.package?.thumbnail);
    const candidates = [
      ...(this.activeScreenshots() || []),
      pkgThumb,
      inputThumb
    ];
    return (
      candidates.find(u => Boolean(u) && u !== 'logo.svg' && u !== currentBanner && !failed.has(u)) ||
      [pkgThumb, inputThumb].find(u => Boolean(u) && u !== 'logo.svg' && !failed.has(u))
    );
  }

  private static readonly savedViewStateByPkg = new Map<string, {
    scrollTop: number;
    isSimilarNearViewport: boolean;
    isReviewsNearViewport: boolean;
    activeTab: 'reviews' | 'releases' | 'compliance' | 'analytics';
    releasesPage: number;
    reviewsPage: number;
  }>();

  private loadedPackageKey = '';
  private lastKnownScrollTop = 0;
  private scrollRafId: number | null = null;
  private cleanupScrollListener: (() => void) | null = null;
  readonly showModalBackToTop = signal<boolean>(false);
  readonly highlightedReviewId = signal<string | null>(null);
  private activeFocusRequest: PackageModalFocusRequest | null = null;
  private highlightReviewTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const pending = this.packageService.pendingModalFocus();
      if (pending && this.loadedPackageKey) {
        this.consumeAndApplyPendingFocus();
      }
    });

    effect(() => {
      const refreshSeq = this.packageService.detailRefreshedVersion();
      if (!refreshSeq) return;
      untracked(() => {
        if (!this.loadedPackageKey) return;
        const latestPkg = this.packageService.activePackage() || this.package;
        if (!latestPkg) return;
        const latestKey = (latestPkg.id || `${latestPkg.author}/${latestPkg.name}`).toLowerCase();
        if (latestKey !== this.loadedPackageKey) return;

        const freshReviews = this.packageService.getCachedReviews(latestPkg);
        if (freshReviews !== undefined) {
          if (freshReviews !== this.reviews()) {
            this.reviews.set(freshReviews);
          }
          this.isLoadingReviews.set(false);
        }

        const freshReleases = this.packageService.getCachedReleases(latestPkg);
        if (freshReleases && freshReleases.length > 0) {
          if (freshReleases !== this.releases()) {
            this.releases.set(freshReleases);
          }
          this.isLoadingReleases.set(false);
        }
      });
    });
  }

  private scrollElementIntoModalContainer(
    targetOrSelector: HTMLElement | string | null | undefined,
    block: ScrollLogicalPosition = 'start'
  ): void {
    const apply = () => {
      const container = this.modalScrollContainerRef()?.nativeElement;
      const targetEl =
        typeof targetOrSelector === 'string'
          ? (container?.querySelector(targetOrSelector) as HTMLElement | null)
          : (targetOrSelector ?? null);
      if (!targetEl) return;
      if (container) {
        const cRect = container.getBoundingClientRect?.();
        const tRect = targetEl.getBoundingClientRect?.();
        if (cRect && tRect && (cRect.height > 0 || tRect.top !== 0 || targetEl.offsetTop > 0)) {
          const relativeTop =
            cRect.height > 0 && (tRect.top !== 0 || tRect.bottom !== 0)
              ? container.scrollTop + (tRect.top - cRect.top) - 16
              : Math.max(0, targetEl.offsetTop - 16);
          const nextTop = Math.max(0, relativeTop);
          this.lastKnownScrollTop = nextTop;
          if (typeof container.scrollTo === 'function') {
            container.scrollTo({ top: nextTop, behavior: 'smooth' });
          } else {
            container.scrollTop = nextTop;
          }
        }
      }
      if (typeof targetEl.scrollIntoView === 'function') {
        try {
          targetEl.scrollIntoView({ behavior: 'smooth', block });
        } catch {
          targetEl.scrollIntoView();
        }
      }
    };
    apply();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => apply());
    }
    setTimeout(() => apply(), 40);
  }

  private hasMatchingReviewInList(reviewId: string | undefined, list: CommunityReview[]): boolean {
    if (!reviewId || !Array.isArray(list) || list.length === 0) return false;
    const rawTarget = reviewId.trim().toLowerCase();
    const cleanTarget = rawTarget.replace(/^(lh_|cdb_)/i, '');
    return list.some(r => {
      const rId = String(r?.id || '').trim().toLowerCase();
      const rClean = rId.replace(/^(lh_|cdb_)/i, '');
      return rId === rawTarget || (cleanTarget.length > 0 && rClean === cleanTarget);
    });
  }

  private consumeAndApplyPendingFocus(): boolean {
    if (!this.loadedPackageKey) return false;
    const req = this.packageService.consumeModalSectionFocus(this.loadedPackageKey);
    if (req) {
      this.activeFocusRequest = req;
      PackageDetailModalComponent.savedViewStateByPkg.delete(this.loadedPackageKey);
      if (req.section === 'reviews') {
        this.activeTab.set('reviews');
        this.isReviewsNearViewport.set(true);
        const needsFreshReviewFetch = Boolean(
          req.reviewId && !this.hasMatchingReviewInList(req.reviewId, this.reviews())
        );
        if (needsFreshReviewFetch) {
          this.isLoadingReviews.set(true);
          this.reviewsFetchTriggeredForKey = '';
          this.triggerReviewsLoad(true);
        } else {
          this.triggerReviewsLoad();
        }
      } else if (req.section === 'releases') {
        this.activeTab.set('releases');
        this.releasesPage.set(1);
      }
      this.scrollElementIntoModalContainer(this.reviewsSentinelRef()?.nativeElement, 'start');
    }
    if (this.activeFocusRequest) {
      this.fulfillActiveFocusRequest();
      return true;
    }
    return false;
  }

  private fulfillActiveFocusRequest(): void {
    const req = this.activeFocusRequest;
    if (!req) return;

    if (req.section === 'reviews') {
      if (this.activeTab() !== 'reviews') {
        this.activeTab.set('reviews');
      }
      const list = this.reviews();
      if (list.length > 0) {
        if (req.reviewId) {
          const rawTarget = req.reviewId.trim().toLowerCase();
          const cleanTarget = rawTarget.replace(/^(lh_|cdb_)/i, '');
          const matchIdx = list.findIndex(r => {
            const rId = String(r.id || '').trim().toLowerCase();
            const rClean = rId.replace(/^(lh_|cdb_)/i, '');
            return rId === rawTarget || (cleanTarget.length > 0 && rClean === cleanTarget);
          });
          if (matchIdx >= 0) {
            const matched = list[matchIdx];
            const targetPage = Math.floor(matchIdx / this.REVIEWS_PAGE_SIZE) + 1;
            if (this.reviewsPage() !== targetPage) {
              this.reviewsPage.set(targetPage);
            }
            this.highlightedReviewId.set(matched.id);
            if (this.highlightReviewTimer) {
              clearTimeout(this.highlightReviewTimer);
            }
            this.highlightReviewTimer = setTimeout(() => {
              this.highlightedReviewId.set(null);
            }, 4500);
            this.activeFocusRequest = null;
            const safeSelector = `[data-review-id="${String(matched.id).replace(/"/g, '\\"')}"]`;
            this.scrollElementIntoModalContainer(safeSelector, 'center');
            return;
          }
        }
        if (!req.reviewId || !this.isLoadingReviews()) {
          this.activeFocusRequest = null;
          this.scrollElementIntoModalContainer(this.reviewsSentinelRef()?.nativeElement, 'start');
        }
      } else if (!this.isLoadingReviews()) {
        this.activeFocusRequest = null;
        this.scrollElementIntoModalContainer(this.reviewsSentinelRef()?.nativeElement, 'start');
      }
      return;
    }

    if (req.section === 'releases') {
      if (this.activeTab() !== 'releases') {
        this.activeTab.set('releases');
      }
      if (this.releasesPage() !== 1) {
        this.releasesPage.set(1);
      }
      const pageRels = this.paginatedReleases();
      if (pageRels.length > 0) {
        const firstRel = pageRels[0];
        if (req.expandReleaseNotes) {
          const relKey = this.getReleaseNotesKey(firstRel, 0);
          if (!this.isReleaseNotesExpanded(relKey)) {
            void this.toggleReleaseNotes(firstRel, 0);
          } else if (
            this.hasValidGitRepo &&
            !this.releaseNotesByKey().has(relKey) &&
            this.loadingReleaseNotesKey() !== relKey
          ) {
            const nextExpanded = new Set(this.expandedReleaseKeys());
            nextExpanded.delete(relKey);
            this.expandedReleaseKeys.set(nextExpanded);
            void this.toggleReleaseNotes(firstRel, 0);
          }
          if (this.hasValidGitRepo || !this.isHydratingDetails()) {
            this.activeFocusRequest = null;
          }
        } else {
          this.activeFocusRequest = null;
        }
        this.scrollElementIntoModalContainer('[data-release-idx="0"]', 'nearest');
      } else if (!this.isLoadingReleases()) {
        if (this.hasValidGitRepo || !this.isHydratingDetails()) {
          this.activeFocusRequest = null;
        }
        if (req.expandReleaseNotes && this.cappedReleases().length === 0 && this.hasValidGitRepo) {
          if (!this.isReleaseNotesExpanded('branch-fallback')) {
            void this.toggleBranchFallbackNotes();
          }
          this.scrollElementIntoModalContainer('[data-release-idx="branch-fallback"]', 'nearest');
        } else {
          this.scrollElementIntoModalContainer(this.reviewsSentinelRef()?.nativeElement, 'start');
        }
      }
    }
  }

  private computeModalScrollThreshold(container?: HTMLElement | null): number {
    if (container && container.clientHeight > 0) {
      return container.clientHeight;
    }
    if (typeof window !== 'undefined' && window.innerHeight > 0) {
      return window.innerHeight;
    }
    return 800;
  }

  private updateModalBackToTopState(scrollTop: number, container?: HTMLElement | null): void {
    const nextVisible = scrollTop > this.computeModalScrollThreshold(container);
    if (this.showModalBackToTop() !== nextVisible) {
      this.ngZone.run(() => {
        this.showModalBackToTop.set(nextVisible);
      });
    }
  }

  scrollModalToTop(): void {
    const scrollEl = this.modalScrollContainerRef()?.nativeElement;
    this.lastKnownScrollTop = 0;
    this.showModalBackToTop.set(false);
    this.persistCurrentViewState();
    if (scrollEl) {
      if (typeof scrollEl.scrollTo === 'function') {
        scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        scrollEl.scrollTop = 0;
      }
    }
  }

  private persistCurrentViewState(): void {
    if (!this.loadedPackageKey) return;
    PackageDetailModalComponent.savedViewStateByPkg.set(this.loadedPackageKey, {
      scrollTop: this.lastKnownScrollTop,
      isSimilarNearViewport: this.isSimilarNearViewport(),
      isReviewsNearViewport: this.isReviewsNearViewport(),
      activeTab: this.activeTab(),
      releasesPage: this.releasesPage(),
      reviewsPage: this.reviewsPage()
    });
  }

  private restoreSavedScrollPosition(targetScrollTop: number): void {
    this.lastKnownScrollTop = targetScrollTop;
    const applyScroll = () => {
      const scrollEl = this.modalScrollContainerRef()?.nativeElement;
      if (scrollEl && targetScrollTop > 0) {
        scrollEl.scrollTop = targetScrollTop;
      }
      this.updateModalBackToTopState(targetScrollTop, scrollEl);
    };
    applyScroll();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => applyScroll());
    }
    setTimeout(() => applyScroll(), 0);
    setTimeout(() => applyScroll(), 60);
  }

  ngOnInit(): void {
    this.packageService.registerModalSubOverlayCloser(() => {
      if (this.isSandboxOpen()) {
        this.closeSandboxModal();
        return true;
      }
      if (this.lightboxImageUrl()) {
        this.closeLightbox();
        return true;
      }
      if (this.isConfirmingRemove()) {
        this.isConfirmingRemove.set(false);
        return true;
      }
      if (this.isReportOpen()) {
        this.isReportOpen.set(false);
        return true;
      }
      if (this.isEditingTags()) {
        this.isEditingTags.set(false);
        return true;
      }
      return false;
    });
    this.ensureExtraDataLoaded();
  }

  ngOnChanges(): void {
    this.ensureExtraDataLoaded();
  }

  ngAfterViewInit(): void {
    const hasFocusReq = this.consumeAndApplyPendingFocus();
    const savedState =
      !hasFocusReq && this.loadedPackageKey
        ? PackageDetailModalComponent.savedViewStateByPkg.get(this.loadedPackageKey)
        : undefined;
    if (savedState && savedState.scrollTop > 0) {
      this.restoreSavedScrollPosition(savedState.scrollTop);
    }
    this.setupPassiveScrollListener();
    this.setupSimilarIntersectionObserver();
    this.setupReviewsIntersectionObserver();
  }

  ngOnDestroy(): void {
    if (this.highlightReviewTimer) {
      clearTimeout(this.highlightReviewTimer);
      this.highlightReviewTimer = null;
    }
    this.teardownPassiveScrollListener();
    this.persistCurrentViewState();
    this.disconnectSimilarObserver();
    this.disconnectReviewsObserver();
    this.packageService.registerModalSubOverlayCloser(null);
  }

  onSelectReviewsTab(): void {
    this.activeTab.set('reviews');
    this.persistCurrentViewState();
    this.triggerReviewsLoad();
  }

  prevReviewsPage(): void {
    this.reviewsPage.update(p => Math.max(1, p - 1));
    this.persistCurrentViewState();
  }

  nextReviewsPage(): void {
    this.reviewsPage.update(p => Math.min(this.totalReviewPages(), p + 1));
    this.persistCurrentViewState();
  }

  prevReleasesPage(): void {
    this.releasesPage.update(p => Math.max(1, p - 1));
    this.persistCurrentViewState();
  }

  nextReleasesPage(): void {
    this.releasesPage.update(p => Math.min(this.totalReleasePages(), p + 1));
    this.persistCurrentViewState();
  }

  private setupPassiveScrollListener(): void {
    this.teardownPassiveScrollListener();
    const container = this.modalScrollContainerRef()?.nativeElement;
    if (!container) return;

    this.ngZone.runOutsideAngular(() => {
      const onScroll = () => {
        if (this.scrollRafId !== null) return;
        if (typeof requestAnimationFrame === 'function') {
          this.scrollRafId = requestAnimationFrame(() => {
            this.scrollRafId = null;
            this.onModalContainerScroll();
          });
        } else {
          this.onModalContainerScroll();
        }
      };
      container.addEventListener('scroll', onScroll, { passive: true });
      this.cleanupScrollListener = () => {
        container.removeEventListener('scroll', onScroll);
      };
    });
  }

  private teardownPassiveScrollListener(): void {
    if (this.scrollRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    if (this.cleanupScrollListener) {
      this.cleanupScrollListener();
      this.cleanupScrollListener = null;
    }
  }

  onModalContainerScroll(): void {
    const container = this.modalScrollContainerRef()?.nativeElement;
    if (container) {
      this.lastKnownScrollTop = container.scrollTop;
      this.updateModalBackToTopState(container.scrollTop, container);
      this.persistCurrentViewState();
    }
  }

  private disconnectSimilarObserver(): void {
    if (this.similarObserver) {
      this.similarObserver.disconnect();
      this.similarObserver = null;
    }
  }

  private setupSimilarIntersectionObserver(): void {
    this.disconnectSimilarObserver();
    if (this.isSimilarNearViewport()) return;

    const sentinel = this.similarSentinelRef()?.nativeElement;
    if (!sentinel) return;

    if (typeof IntersectionObserver === 'undefined') {
      this.triggerSimilarPackagesLoad();
      return;
    }

    const rootEl = this.modalScrollContainerRef()?.nativeElement || null;
    this.similarObserver = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting || e.intersectionRatio > 0)) {
          this.triggerSimilarPackagesLoad();
        }
      },
      {
        root: rootEl,
        rootMargin: '240px 0px',
        threshold: 0.01
      }
    );
    this.similarObserver.observe(sentinel);
  }

  triggerSimilarPackagesLoad(): void {
    if (this.isSimilarNearViewport()) return;
    this.isSimilarNearViewport.set(true);
    this.persistCurrentViewState();
    this.disconnectSimilarObserver();
    const recs = this.similarPackages();
    if (recs.length > 0) {
      this.packageService.prioritizeVisiblePackages(recs);
    }
  }

  private disconnectReviewsObserver(): void {
    if (this.reviewsObserver) {
      this.reviewsObserver.disconnect();
      this.reviewsObserver = null;
    }
  }

  private setupReviewsIntersectionObserver(): void {
    this.disconnectReviewsObserver();
    if (this.isReviewsNearViewport()) {
      this.triggerReviewsLoad();
      return;
    }

    const sentinel = this.reviewsSentinelRef()?.nativeElement;
    if (!sentinel) return;

    if (typeof IntersectionObserver === 'undefined') {
      this.triggerReviewsLoad();
      return;
    }

    const rootEl = this.modalScrollContainerRef()?.nativeElement || null;
    try {
      const sentinelRect = sentinel.getBoundingClientRect();
      const rootRect = rootEl ? rootEl.getBoundingClientRect() : null;
      const isLayoutlessTestEnv = sentinelRect.height === 0 && (!rootRect || rootRect.height === 0);
      const isAlreadyWithinMargin =
        rootRect && rootRect.height > 0 && sentinelRect.top <= rootRect.bottom + 280;
      if (isLayoutlessTestEnv || isAlreadyWithinMargin) {
        this.triggerReviewsLoad();
        return;
      }
    } catch {
      // Fall through to IntersectionObserver
    }

    this.reviewsObserver = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting || e.intersectionRatio > 0)) {
          this.triggerReviewsLoad();
        }
      },
      {
        root: rootEl,
        rootMargin: '280px 0px',
        threshold: 0.01
      }
    );
    this.reviewsObserver.observe(sentinel);
  }

  triggerReviewsLoad(forceRefresh = false): void {
    if (!this.isReviewsNearViewport()) {
      this.isReviewsNearViewport.set(true);
      this.persistCurrentViewState();
    }
    this.disconnectReviewsObserver();

    const key = this.loadedPackageKey;
    if (!key || (!forceRefresh && this.reviewsFetchTriggeredForKey === key)) return;
    this.reviewsFetchTriggeredForKey = key;

    const latestPkg = this.packageService.activePackage() || this.package;
    if (!latestPkg) return;

    const savedState = PackageDetailModalComponent.savedViewStateByPkg.get(key);
    if (this.reviews().length === 0 || forceRefresh) {
      this.isLoadingReviews.set(true);
    }

    this.packageService
      .fetchReviews(latestPkg, forceRefresh)
      .then(res => {
        if (this.loadedPackageKey !== key) return;
        if (res.length > 0 || this.reviews().length === 0) {
          this.reviews.set(res);
        }
        this.isLoadingReviews.set(false);
        if (this.activeFocusRequest) {
          this.fulfillActiveFocusRequest();
        } else {
          const currentSaved = PackageDetailModalComponent.savedViewStateByPkg.get(key);
          if (currentSaved && currentSaved.scrollTop > 0) {
            this.restoreSavedScrollPosition(currentSaved.scrollTop);
          }
        }
      })
      .catch(() => {
        if (this.loadedPackageKey === key) {
          this.isLoadingReviews.set(false);
          if (this.activeFocusRequest) {
            this.fulfillActiveFocusRequest();
          }
        }
      });
  }

  handleWindowKeyDown(event: KeyboardEvent): void {
    if (!this.lightboxImageUrl()) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.prevLightboxImage(event);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.nextLightboxImage(event);
    }
  }

  private async ensureExtraDataLoaded(): Promise<void> {
    if (!this.package) return;
    const resolvedAuthor = this.package.author || (this.package as any).author_name || '';
    const key = (this.package.id || `${resolvedAuthor}/${this.package.name}`).toLowerCase();
    if (this.loadedPackageKey === key) {
      if (this.sandboxVerifiedForKey !== key) {
        this.verifySandboxEligibilityInBackground(resolvedAuthor, this.package.name, key);
      }
      if (this.packageService.startInEditTagsMode()) {
        this.packageService.startInEditTagsMode.set(false);
        this.openEditTags();
      }
      return;
    }
    const isSwitchingPackage = Boolean(this.loadedPackageKey && this.loadedPackageKey !== key);
    if (isSwitchingPackage) {
      this.persistCurrentViewState();
    }
    this.loadedPackageKey = key;
    this.isEditingTags.set(false);
    this.isReportOpen.set(false);
    this.reportDetails = '';
    this.isConfirmingRemove.set(false);
    this.flaggingReviewId.set(null);
    this.flagReviewReason = '';
    this.reviewTitle = '';
    this.reviewComment = '';
    this.releaseNotesByKey.set(new Map());
    if (this.packageService.startInEditTagsMode()) {
      this.packageService.startInEditTagsMode.set(false);
      this.openEditTags();
    }
    this.activeBannerUrl.set(null);
    this.failedScreenshotUrls.set(new Set());
    this.mediaCarouselIndex.set(0);
    this.isVideoPlaying.set(false);
    this.lightboxImageUrl.set(null);
    this.isLightboxZoomed.set(false);
    this.expandedReleaseKeys.set(new Set());
    this.loadingReleaseNotesKey.set(null);
    this.isReadmeExpanded.set(false);
    this.isLoadingReadme.set(false);
    this.dependenciesManualOverride.set(null);
    this.reverseDepsManualOverride.set(null);
    this.sandboxVerifiedForKey = '';
    this.sandboxManifestCompatible.set(true);
    this.sandboxManifestNoSupportedGame.set(false);
    this.sandboxManifestHasSupportedGame.set(false);
    this.verifySandboxEligibilityInBackground(resolvedAuthor, this.package.name, key);

    const initialCachedReviews = this.packageService.getCachedReviews(this.package);
    if (initialCachedReviews !== undefined && initialCachedReviews.length > 0) {
      this.reviews.set(initialCachedReviews);
      this.isLoadingReviews.set(false);
    } else if (isSwitchingPackage || this.reviews().length === 0) {
      this.reviews.set([]);
      this.isLoadingReviews.set(true);
    } else {
      this.isLoadingReviews.set(false);
    }

    const initialCachedReleases = this.packageService.getCachedReleases(this.package);
    if (initialCachedReleases) {
      this.releases.set(initialCachedReleases);
      this.isLoadingReleases.set(false);
    } else if (isSwitchingPackage || this.releases().length === 0) {
      this.releases.set([]);
      this.isLoadingReleases.set(true);
    } else {
      this.isLoadingReleases.set(false);
    }

    const savedState = PackageDetailModalComponent.savedViewStateByPkg.get(key);
    this.reviewsFetchTriggeredForKey = '';
    this.highlightedReviewId.set(null);
    const hasInitialFocusReq = this.consumeAndApplyPendingFocus();
    if (!hasInitialFocusReq && savedState) {
      this.isSimilarNearViewport.set(savedState.isSimilarNearViewport);
      this.isReviewsNearViewport.set(savedState.isReviewsNearViewport);
      this.activeTab.set(savedState.activeTab);
      this.releasesPage.set(savedState.releasesPage);
      this.reviewsPage.set(savedState.reviewsPage || 1);
      this.restoreSavedScrollPosition(savedState.scrollTop);
    } else if (!hasInitialFocusReq && isSwitchingPackage) {
      this.lastKnownScrollTop = 0;
      this.showModalBackToTop.set(false);
      this.isSimilarNearViewport.set(false);
      this.isReviewsNearViewport.set(false);
      this.activeTab.set('reviews');
      this.releasesPage.set(1);
      this.reviewsPage.set(1);
      const scrollEl = this.modalScrollContainerRef()?.nativeElement;
      if (scrollEl) {
        if (typeof scrollEl.scrollTo === 'function') {
          scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          scrollEl.scrollTop = 0;
        }
      }
      setTimeout(() => {
        this.setupSimilarIntersectionObserver();
        this.setupReviewsIntersectionObserver();
      }, 0);
    } else if (!hasInitialFocusReq) {
      this.reviewsPage.set(1);
    }

    // Wait for bundled package details first (which populates reviewsCache & releasesCache in 1 request)
    await this.packageService.loadPackageDetails(this.package, true);
    if (this.loadedPackageKey !== key) return;

    const latestPkg = this.packageService.activePackage() || this.package;
    const bundledCachedReviews = this.packageService.getCachedReviews(latestPkg);
    if (bundledCachedReviews !== undefined && bundledCachedReviews.length > 0) {
      this.reviews.set(bundledCachedReviews);
      this.isLoadingReviews.set(false);
    }

    const bundledCachedReleases = this.packageService.getCachedReleases(latestPkg);
    if (bundledCachedReleases && bundledCachedReleases.length > 0) {
      this.releases.set(bundledCachedReleases);
      this.isLoadingReleases.set(false);
    }

    if (this.activeFocusRequest) {
      this.fulfillActiveFocusRequest();
    }

    if (this.isReviewsNearViewport() || !this.reviewsSentinelRef()?.nativeElement) {
      this.triggerReviewsLoad();
    } else {
      this.setupReviewsIntersectionObserver();
    }

    this.packageService
      .fetchPackageReleases(this.package)
      .then(res => {
        if (this.loadedPackageKey !== key) return;
        if (res.length > 0 || this.releases().length === 0 || isSwitchingPackage) {
          this.releases.set(res);
        }
        this.isLoadingReleases.set(false);
        if (this.activeFocusRequest) {
          this.fulfillActiveFocusRequest();
        } else {
          const currentSaved = PackageDetailModalComponent.savedViewStateByPkg.get(key);
          if (currentSaved && currentSaved.scrollTop > 0) {
            this.restoreSavedScrollPosition(currentSaved.scrollTop);
          }
        }
      })
      .catch(() => {
        if (this.loadedPackageKey === key) {
          this.isLoadingReleases.set(false);
          if (this.activeFocusRequest) {
            this.fulfillActiveFocusRequest();
          }
        }
      });
  }

  isDirectVideoUrl(url?: string): boolean {
    return this.packageService.isDirectVideoUrl(url);
  }

  private buildVideoEmbedUrl(rawUrl: string): string | null {
    return this.packageService.buildVideoEmbedUrl(rawUrl, {
      autoplay: true,
      mute: false,
      minimalControls: false
    });
  }

  playModalVideo(): void {
    this.isVideoPlaying.set(true);
  }

  enlargeModalVideo(event?: Event): void {
    if (event) event.stopPropagation();
    this.isVideoPlaying.set(false);
    const pkg = this.packageService.activePackage() || this.package;
    if (pkg) {
      this.packageService.openVideoTheater(pkg, 0);
    }
  }

  private scrollActiveThumbnailIntoView(idx: number): void {
    const strip = this.mediaThumbStripRef()?.nativeElement;
    if (!strip) return;
    const btn = strip.querySelector(`[data-thumb-idx="${idx}"]`) as HTMLElement | null;
    if (!btn) return;
    const targetLeft = Math.max(0, btn.offsetLeft - strip.clientWidth / 2 + btn.clientWidth / 2);
    if (typeof strip.scrollTo === 'function') {
      strip.scrollTo({
        left: targetLeft,
        behavior: 'smooth'
      });
    } else {
      strip.scrollLeft = targetLeft;
    }
  }

  prevMediaSlide(event?: Event): void {
    if (event) event.stopPropagation();
    const slides = this.mediaSlides();
    if (slides.length <= 1) return;
    this.isVideoPlaying.set(false);
    const nextIdx = (this.mediaCarouselIndex() - 1 + slides.length) % slides.length;
    this.mediaCarouselIndex.set(nextIdx);
    this.scrollActiveThumbnailIntoView(nextIdx);
  }

  nextMediaSlide(event?: Event): void {
    if (event) event.stopPropagation();
    const slides = this.mediaSlides();
    if (slides.length <= 1) return;
    this.isVideoPlaying.set(false);
    const nextIdx = (this.mediaCarouselIndex() + 1) % slides.length;
    this.mediaCarouselIndex.set(nextIdx);
    this.scrollActiveThumbnailIntoView(nextIdx);
  }

  goToMediaSlide(idx: number, event?: Event): void {
    if (event) event.stopPropagation();
    const slides = this.mediaSlides();
    if (idx < 0 || idx >= slides.length) return;
    if (idx !== this.mediaCarouselIndex()) {
      this.isVideoPlaying.set(false);
    }
    this.mediaCarouselIndex.set(idx);
    this.scrollActiveThumbnailIntoView(idx);
  }

  openLightbox(imageUrl: string, event?: Event): void {
    if (event) event.stopPropagation();
    if (!imageUrl) return;
    this.lightboxImageUrl.set(imageUrl);
    this.isLightboxZoomed.set(false);
    this.isLightboxDragging.set(false);
    this.lightboxDragMoved = false;
  }

  closeLightbox(event?: Event): void {
    if (event) event.stopPropagation();
    if (this.lightboxDragMoved) {
      this.lightboxDragMoved = false;
      this.isLightboxDragging.set(false);
      return;
    }
    this.lightboxImageUrl.set(null);
    this.isLightboxZoomed.set(false);
    this.isLightboxDragging.set(false);
  }

  toggleLightboxZoom(event?: Event): void {
    if (event) event.stopPropagation();
    if (this.lightboxDragMoved) {
      this.lightboxDragMoved = false;
      this.isLightboxDragging.set(false);
      return;
    }
    const willZoomIn = !this.isLightboxZoomed();
    let ratioX = 0.5;
    let ratioY = 0.5;
    if (
      willZoomIn &&
      event &&
      typeof (event as MouseEvent).clientX === 'number' &&
      event.target instanceof HTMLElement &&
      event.target.tagName === 'IMG'
    ) {
      const rect = event.target.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        ratioX = Math.min(1, Math.max(0, ((event as MouseEvent).clientX - rect.left) / rect.width));
        ratioY = Math.min(1, Math.max(0, ((event as MouseEvent).clientY - rect.top) / rect.height));
      }
    }
    this.isLightboxZoomed.set(willZoomIn);
    this.isLightboxDragging.set(false);
    if (willZoomIn) {
      setTimeout(() => {
        const vp = this.lightboxViewportRef()?.nativeElement;
        if (!vp) return;
        const maxLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
        const maxTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
        vp.scrollLeft = Math.round(maxLeft * ratioX);
        vp.scrollTop = Math.round(maxTop * ratioY);
      }, 0);
    }
  }

  onLightboxMouseDown(event: MouseEvent): void {
    if (!this.isLightboxZoomed() || event.button !== 0) return;
    const vp = this.lightboxViewportRef()?.nativeElement;
    if (!vp) return;
    this.isLightboxDragging.set(true);
    this.lightboxDragMoved = false;
    this.lightboxDragStartX = event.clientX;
    this.lightboxDragStartY = event.clientY;
    this.lightboxDragScrollLeft = vp.scrollLeft;
    this.lightboxDragScrollTop = vp.scrollTop;
  }

  onLightboxMouseMove(event: MouseEvent): void {
    if (!this.isLightboxDragging() || !this.isLightboxZoomed()) return;
    const vp = this.lightboxViewportRef()?.nativeElement;
    if (!vp) return;
    const dx = event.clientX - this.lightboxDragStartX;
    const dy = event.clientY - this.lightboxDragStartY;
    if (!this.lightboxDragMoved && Math.hypot(dx, dy) > 5) {
      this.lightboxDragMoved = true;
    }
    if (this.lightboxDragMoved) {
      event.preventDefault();
      vp.scrollLeft = Math.max(0, this.lightboxDragScrollLeft - dx);
      vp.scrollTop = Math.max(0, this.lightboxDragScrollTop - dy);
    }
  }

  onLightboxMouseUp(): void {
    if (this.isLightboxDragging()) {
      this.isLightboxDragging.set(false);
    }
  }

  onLightboxViewportClick(event: MouseEvent): void {
    if (this.lightboxDragMoved) {
      event.stopPropagation();
      this.lightboxDragMoved = false;
      this.isLightboxDragging.set(false);
      return;
    }
    if (this.isLightboxZoomed()) {
      event.stopPropagation();
    }
  }

  prevLightboxImage(event?: Event): void {
    if (event) event.stopPropagation();
    const shots = this.activeScreenshots();
    const current = this.lightboxImageUrl();
    if (shots.length <= 1 || !current) return;
    const idx = shots.indexOf(current);
    const prevIdx = ((idx >= 0 ? idx : 0) - 1 + shots.length) % shots.length;
    const nextShot = shots[prevIdx];
    this.lightboxImageUrl.set(nextShot);
    this.isLightboxZoomed.set(false);
    this.isLightboxDragging.set(false);
    this.lightboxDragMoved = false;
    const slideIdx = this.mediaSlides().findIndex(s => s.url === nextShot);
    if (slideIdx >= 0) {
      this.mediaCarouselIndex.set(slideIdx);
      this.scrollActiveThumbnailIntoView(slideIdx);
    }
  }

  nextLightboxImage(event?: Event): void {
    if (event) event.stopPropagation();
    const shots = this.activeScreenshots();
    const current = this.lightboxImageUrl();
    if (shots.length <= 1 || !current) return;
    const idx = shots.indexOf(current);
    const nextIdx = ((idx >= 0 ? idx : 0) + 1) % shots.length;
    const nextShot = shots[nextIdx];
    this.lightboxImageUrl.set(nextShot);
    this.isLightboxZoomed.set(false);
    this.isLightboxDragging.set(false);
    this.lightboxDragMoved = false;
    const slideIdx = this.mediaSlides().findIndex(s => s.url === nextShot);
    if (slideIdx >= 0) {
      this.mediaCarouselIndex.set(slideIdx);
      this.scrollActiveThumbnailIntoView(slideIdx);
    }
  }

  onMediaTouchStart(event: TouchEvent): void {
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    this.mediaTouchStartX = touch.clientX;
    this.mediaTouchStartY = touch.clientY;
  }

  onMediaTouchEnd(event: TouchEvent): void {
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    const dx = touch.clientX - this.mediaTouchStartX;
    const dy = touch.clientY - this.mediaTouchStartY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        this.nextMediaSlide();
      } else {
        this.prevMediaSlide();
      }
    }
  }

  onLightboxTouchStart(event: TouchEvent): void {
    const touch = event.touches?.[0] || event.changedTouches?.[0];
    if (!touch) return;
    this.lightboxTouchStartX = touch.clientX;
    this.lightboxTouchStartY = touch.clientY;
    this.lightboxDragMoved = false;
    if (this.isLightboxZoomed() && (!event.touches || event.touches.length <= 1)) {
      const vp = this.lightboxViewportRef()?.nativeElement;
      if (vp) {
        this.lightboxDragScrollLeft = vp.scrollLeft;
        this.lightboxDragScrollTop = vp.scrollTop;
      }
    }
  }

  onLightboxTouchMove(event: TouchEvent): void {
    if (!this.isLightboxZoomed()) return;
    if (event.touches && event.touches.length > 1) return;
    const touch = event.touches?.[0] || event.changedTouches?.[0];
    if (!touch) return;
    const dx = touch.clientX - this.lightboxTouchStartX;
    const dy = touch.clientY - this.lightboxTouchStartY;
    if (!this.lightboxDragMoved && Math.hypot(dx, dy) > 6) {
      this.lightboxDragMoved = true;
    }
    if (this.lightboxDragMoved) {
      const vp = this.lightboxViewportRef()?.nativeElement;
      if (vp) {
        if (event.cancelable) {
          event.preventDefault();
        }
        vp.scrollLeft = Math.max(0, this.lightboxDragScrollLeft - dx);
        vp.scrollTop = Math.max(0, this.lightboxDragScrollTop - dy);
      }
    }
  }

  onLightboxTouchEnd(event: TouchEvent): void {
    if (this.isLightboxZoomed()) {
      if (this.lightboxDragMoved) {
        setTimeout(() => {
          this.lightboxDragMoved = false;
        }, 300);
      }
      return;
    }
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    const dx = touch.clientX - this.lightboxTouchStartX;
    const dy = touch.clientY - this.lightboxTouchStartY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        this.nextLightboxImage();
      } else {
        this.prevLightboxImage();
      }
    }
  }

  copyTechnicalId(): void {
    const pkg = this.packageService.activePackage() || this.package;
    const techId = pkg?.name || '';
    if (!techId) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(techId).catch(() => {});
    }
    this.copiedTechId.set(true);
    setTimeout(() => this.copiedTechId.set(false), 2000);
  }

  hasOrganicCode(pkg?: LuantiPackage | null): boolean {
    return hasOrganicCodeTag(pkg ?? this.packageService.activePackage() ?? this.package);
  }

  openEditTags(): void {
    if (!this.canModerate()) return;
    const pkg = this.packageService.activePackage() || this.package;
    const systemTagSet = new Set([
      'git',
      'github',
      'codeberg',
      'gitlab',
      'mesehub',
      'bitbucket',
      'custom',
      'contentdb',
      'mod',
      'game',
      'txp',
      'modpack'
    ]);
    const currentCustom = (Array.isArray(pkg?.tags) ? pkg.tags : [])
      .map(t => String(t).toLowerCase())
      .filter(t => Boolean(t) && !systemTagSet.has(t));
    this.editableTags.set(currentCustom.slice(0, 8));
    const currentBadgeTags = parseBadgeTagsArray(pkg?.badge_tags);
    if (hasOrganicCodeTag(pkg) && !currentBadgeTags.includes(ORGANIC_CODE_TAG)) {
      currentBadgeTags.push(ORGANIC_CODE_TAG);
    }
    this.editableBadgeTags.set(currentBadgeTags);
    this.editableDevState.set((pkg?.dev_state || '').trim().toUpperCase());
    this.editableMinEngineVersion.set((pkg?.min_minetest_version || '').trim());
    this.editableMaxEngineVersion.set((pkg?.max_minetest_version || '').trim());
    this.editableLicense.set((pkg?.license || '').trim());
    this.editableMediaLicense.set((pkg?.media_license || '').trim());
    this.editableSupportsAllGames.set(Boolean(pkg?.supports_all_games));

    const gameMap: Record<string, 'compatible' | 'incompatible'> = {};
    for (const gs of Array.isArray(pkg?.game_support) ? pkg.game_support : []) {
      const gName = (gs?.game?.name || '').trim().toLowerCase();
      if (!gName) continue;
      gameMap[gName] = gs.supports === false ? 'incompatible' : 'compatible';
    }
    this.editableGameSupportMap.set(gameMap);
    this.editableContentWarnings.set(
      (Array.isArray(pkg?.content_warnings) ? pkg.content_warnings : []).map(w => String(w).trim().toLowerCase())
    );

    const translationsClone: Record<string, { title?: string; short_desc?: string; desc?: string }> = {};
    if (pkg?.translations && typeof pkg.translations === 'object') {
      for (const [lang, entry] of Object.entries(pkg.translations)) {
        if (entry && typeof entry === 'object') {
          translationsClone[lang] = { ...entry };
        }
      }
    }
    this.editableTranslationsMap.set(translationsClone);
    const defaultLang = this.editableTranslationLang() || 'de';
    const currentLangEntry = translationsClone[defaultLang] || {};
    this.editableTranslatedTitle.set(currentLangEntry.title || '');
    this.editableTranslatedShortDesc.set(currentLangEntry.short_desc || '');
    this.isEditingTags.set(true);
  }

  cancelEditTags(): void {
    this.isEditingTags.set(false);
  }

  isEditableTagSelected(tagName: string): boolean {
    return this.editableTags().includes(tagName.toLowerCase());
  }

  isEditableBadgeTagSelected(tagName: string): boolean {
    return this.editableBadgeTags().includes(tagName.toLowerCase());
  }

  toggleEditableBadgeTag(tagName: string): void {
    const normalized = tagName.toLowerCase();
    const current = this.editableBadgeTags();
    if (current.includes(normalized)) {
      this.editableBadgeTags.set(current.filter(t => t !== normalized));
    } else {
      this.editableBadgeTags.set([...current, normalized]);
    }
  }

  toggleEditableTag(tagName: string): void {
    const normalized = tagName.toLowerCase();
    const current = this.editableTags();
    if (current.includes(normalized)) {
      this.editableTags.set(current.filter(t => t !== normalized));
    } else if (current.length < 8) {
      this.editableTags.set([...current, normalized]);
    }
  }

  getEditableGameState(gameName: string): 'compatible' | 'incompatible' | 'none' {
    return this.editableGameSupportMap()[gameName.toLowerCase()] || 'none';
  }

  cycleEditableGameSupport(game: { name: string; title: string; author?: string }): void {
    const key = game.name.toLowerCase();
    const current = { ...this.editableGameSupportMap() };
    const state = current[key];
    if (!state) {
      current[key] = 'compatible';
    } else if (state === 'compatible') {
      current[key] = 'incompatible';
    } else {
      delete current[key];
    }
    this.editableGameSupportMap.set(current);
  }

  isEditableContentWarningSelected(warningName: string): boolean {
    return this.editableContentWarnings().includes(warningName.toLowerCase());
  }

  toggleEditableContentWarning(warningName: string): void {
    const key = warningName.toLowerCase();
    const current = this.editableContentWarnings();
    if (current.includes(key)) {
      this.editableContentWarnings.set(current.filter(w => w !== key));
    } else {
      this.editableContentWarnings.set([...current, key]);
    }
  }

  onChangeEditableTranslationLang(nextLang: string): void {
    const prevLang = this.editableTranslationLang();
    const map = { ...this.editableTranslationsMap() };
    const prevTitle = this.editableTranslatedTitle().trim();
    const prevShortDesc = this.editableTranslatedShortDesc().trim();
    if (prevTitle || prevShortDesc) {
      map[prevLang] = {
        ...(map[prevLang] || {}),
        ...(prevTitle ? { title: prevTitle } : {}),
        ...(prevShortDesc ? { short_desc: prevShortDesc } : {})
      };
    } else {
      delete map[prevLang];
    }
    this.editableTranslationsMap.set(map);
    this.editableTranslationLang.set(nextLang);
    const nextEntry = map[nextLang] || {};
    this.editableTranslatedTitle.set(nextEntry.title || '');
    this.editableTranslatedShortDesc.set(nextEntry.short_desc || '');
  }

  async onSaveTags(): Promise<void> {
    if (!this.canModerate()) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    // Persist current translation inputs into map before saving
    const currentLang = this.editableTranslationLang();
    const translationsPayload = { ...this.editableTranslationsMap() };
    const cleanTitle = this.editableTranslatedTitle().trim();
    const cleanShortDesc = this.editableTranslatedShortDesc().trim();
    if (cleanTitle || cleanShortDesc) {
      translationsPayload[currentLang] = {
        ...(translationsPayload[currentLang] || {}),
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanShortDesc ? { short_desc: cleanShortDesc } : {})
      };
    } else {
      delete translationsPayload[currentLang];
    }

    // Build game_support array from editableGameSupportMap
    const availableGames = this.packageService.availableGames();
    const existingGames = Array.isArray(pkg.game_support) ? pkg.game_support : [];
    const gameSupportPayload: Array<{
      confidence: number;
      supports: boolean;
      game: { id: string; author: string; name: string; title: string; thumbnail?: string };
    }> = [];
    for (const [gName, status] of Object.entries(this.editableGameSupportMap())) {
      const existing = existingGames.find(gs => gs?.game?.name?.toLowerCase() === gName);
      const popular = availableGames.find(g => g.name.toLowerCase() === gName);
      const author = existing?.game?.author || popular?.author || '';
      const name = existing?.game?.name || popular?.name || gName;
      const title = existing?.game?.title || popular?.title || gName;
      gameSupportPayload.push({
        confidence: 11,
        supports: status === 'compatible',
        game: {
          id: existing?.game?.id || (author ? `${author}/${name}` : name),
          author,
          name,
          title,
          thumbnail: existing?.game?.thumbnail
        }
      });
    }

    const nextLicense = this.editableLicense().trim();
    const origLicense = (pkg.license || '').trim();
    const nextMediaLicense = this.editableMediaLicense().trim();
    const origMediaLicense = (pkg.media_license || '').trim();

    this.isSavingTags.set(true);
    const res = await this.packageService.updatePackageMetadata(pkg, {
      tags: this.editableTags(),
      badge_tags: this.editableBadgeTags(),
      dev_state: this.editableDevState() || undefined,
      content_warnings: this.editableContentWarnings(),
      min_minetest_version: this.editableMinEngineVersion() || null,
      max_minetest_version: this.editableMaxEngineVersion() || null,
      supports_all_games: this.editableSupportsAllGames(),
      game_support: gameSupportPayload,
      translations: translationsPayload,
      ...(nextLicense !== origLicense ? { license: nextLicense || null } : {}),
      ...(nextMediaLicense !== origMediaLicense ? { media_license: nextMediaLicense || null } : {})
    });
    this.isSavingTags.set(false);
    if (res.success) {
      this.package = {
        ...this.package,
        tags: res.tags ?? this.package.tags,
        badge_tags: res.badge_tags ?? this.editableBadgeTags(),
        dev_state: res.dev_state ?? this.package.dev_state,
        content_warnings: res.content_warnings ?? this.package.content_warnings,
        min_minetest_version: res.min_minetest_version ?? undefined,
        max_minetest_version: res.max_minetest_version ?? undefined,
        supports_all_games: res.supports_all_games ?? this.package.supports_all_games,
        game_support: res.game_support ?? this.package.game_support,
        translations: res.translations ?? this.package.translations,
        ...(res.license !== undefined ? { license: res.license } : {}),
        ...(res.media_license !== undefined ? { media_license: res.media_license } : {}),
        ...(res.provider ? { provider: res.provider } : {}),
        ...(res.source ? { source: res.source } : {}),
        ...(res.sources ? { sources: res.sources } : {}),
        ...(res.latest_commit_sha ? { latest_commit_sha: res.latest_commit_sha } : {})
      };
      this.sandboxGuard.clearManifestCache();
      this.sandboxVerifiedForKey = '';
      this.sandboxManifestNoSupportedGame.set(false);
      this.sandboxManifestHasSupportedGame.set(false);
      this.verifySandboxEligibilityInBackground(
        this.package.author || (this.package as any).author_name || '',
        this.package.name,
        this.loadedPackageKey
      );
      this.isEditingTags.set(false);
      this.pwaService.showToast('Package metadata updated!');
    } else if (res.message) {
      this.pwaService.showToast(res.message);
    }
  }

  async onResyncFromGit(): Promise<void> {
    if (!this.canModerate() || !this.hasValidGitRepo || this.isResyncingGit()) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    this.isResyncingGit.set(true);
    const res = await this.packageService.updatePackageMetadata(pkg, { resync_git: true });
    this.isResyncingGit.set(false);
    if (res.success) {
      if (res.license !== undefined) {
        this.editableLicense.set(res.license || '');
      }
      if (res.media_license !== undefined || res.license !== undefined) {
        this.editableMediaLicense.set(res.media_license || res.license || '');
      }
      this.package = {
        ...this.package,
        tags: res.tags ?? this.package.tags,
        badge_tags: res.badge_tags ?? this.package.badge_tags,
        min_minetest_version: res.min_minetest_version ?? this.package.min_minetest_version,
        ...(res.license !== undefined ? { license: res.license } : {}),
        ...(res.media_license !== undefined ? { media_license: res.media_license } : {}),
        ...(res.provider ? { provider: res.provider } : {}),
        ...(res.source ? { source: res.source } : {}),
        ...(res.sources ? { sources: res.sources } : {}),
        ...(res.latest_commit_sha ? { latest_commit_sha: res.latest_commit_sha } : {})
      };
      this.pwaService.showToast(this.i18n.t('modal.resyncFromGitSuccess'));
    } else if (res.message) {
      this.pwaService.showToast(res.message);
    }
  }

  onOpenPackageAnalytics(): void {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;
    const resolvedAuthor =
      pkg.author ||
      (pkg as any).author_name ||
      (typeof pkg.id === 'string' && pkg.id.includes('/') ? pkg.id.split('/')[0] : '');
    if (!resolvedAuthor || !pkg.name) return;
    this.packageService.openAnalyticsPage({
      author: resolvedAuthor,
      name: pkg.name
    });
  }

  async onSyncGitReleases(): Promise<void> {
    if (this.isSyncingReleases()) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    const targetKey = this.loadedPackageKey;
    const prevLatestVersion = this.cappedReleases()[0]?.version || this.cappedReleases()[0]?.tag_name || '';
    this.isSyncingReleases.set(true);
    try {
      const freshReleases = await this.packageService.fetchPackageReleases(pkg, true);
      this.sandboxGuard.clearManifestCache();
      this.sandboxVerifiedForKey = '';
      if (this.loadedPackageKey === targetKey) {
        this.verifySandboxEligibilityInBackground(
          pkg.author || (pkg as any).author_name || '',
          pkg.name,
          targetKey
        );
        this.releases.set(freshReleases);
        this.releasesPage.set(1);
        this.releaseNotesByKey.set(new Map());
        const nextLatestVersion = freshReleases[0]?.version || freshReleases[0]?.tag_name || '';
        if (nextLatestVersion && nextLatestVersion !== prevLatestVersion) {
          this.pwaService.showToast(`Synced new Git release: ${nextLatestVersion}`);
        } else {
          this.pwaService.showToast('Synced latest Git tags & releases');
        }
      }
    } finally {
      if (this.loadedPackageKey === targetKey) {
        this.isSyncingReleases.set(false);
      }
    }
  }

  getReleaseNotesKey(rel: PackageRelease, pageIdx: number): string {
    return String(rel.id || `${rel.version || 'rel'}-${pageIdx}`);
  }

  isReleaseNotesExpanded(key: string): boolean {
    return this.expandedReleaseKeys().has(key);
  }

  getReleaseNotesPayload(key: string): ReleaseNotesPayload | undefined {
    return this.releaseNotesByKey().get(key);
  }

  getCleanReleaseNotes(rel?: PackageRelease | null): string | undefined {
    if (!rel) return undefined;
    return this.packageService.sanitizeReleaseNotesText(
      rel.release_notes || rel.changelog,
      rel.version || rel.tag_name
    );
  }

  formatRefLabel(ref?: string | null): string {
    return this.packageService.abbreviateGitRefLabel(ref);
  }

  async toggleBranchFallbackNotes(): Promise<void> {
    if (!this.hasValidGitRepo) return;
    const key = 'branch-fallback';
    const nextExpanded = new Set(this.expandedReleaseKeys());
    if (nextExpanded.has(key)) {
      nextExpanded.delete(key);
      this.expandedReleaseKeys.set(nextExpanded);
      return;
    }
    nextExpanded.add(key);
    this.expandedReleaseKeys.set(nextExpanded);

    if (this.releaseNotesByKey().has(key)) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    const targetPackageKey = this.loadedPackageKey;
    this.loadingReleaseNotesKey.set(key);
    const headRef = pkg.default_branch || 'main';
    const payload = await this.packageService.fetchReleaseNotesForRelease(pkg, headRef, undefined);
    if (this.loadedPackageKey !== targetPackageKey) {
      return;
    }
    if (this.loadingReleaseNotesKey() === key) {
      this.loadingReleaseNotesKey.set(null);
    }
    if (payload) {
      const nextMap = new Map(this.releaseNotesByKey());
      nextMap.set(key, payload);
      this.releaseNotesByKey.set(nextMap);
    }
  }

  async toggleReleaseNotes(rel: PackageRelease, pageIdx: number): Promise<void> {
    const cleanNotes = this.getCleanReleaseNotes(rel);
    if (!this.hasValidGitRepo && !cleanNotes) return;

    const key = this.getReleaseNotesKey(rel, pageIdx);
    const nextExpanded = new Set(this.expandedReleaseKeys());
    if (nextExpanded.has(key)) {
      nextExpanded.delete(key);
      this.expandedReleaseKeys.set(nextExpanded);
      return;
    }
    nextExpanded.add(key);
    this.expandedReleaseKeys.set(nextExpanded);

    if (!this.hasValidGitRepo || this.releaseNotesByKey().has(key)) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return;

    const allCapped = this.cappedReleases();
    const globalIdx = (this.releasesPage() - 1) * this.RELEASES_PAGE_SIZE + pageIdx;
    const olderRelease = globalIdx >= 0 && globalIdx + 1 < allCapped.length ? allCapped[globalIdx + 1] : undefined;

    const extractRef = (r?: PackageRelease): string | undefined => {
      if (!r) return undefined;
      if (r.commit_sha && r.commit_sha !== 'HEAD') return r.commit_sha;
      const candidate = (r.tag_name || r.version || '').trim();
      if (
        !candidate ||
        candidate.toLowerCase().startsWith('branch') ||
        candidate.toLowerCase().startsWith('release') ||
        candidate.startsWith('#') ||
        /^\d{4}-\d{2}-\d{2}$/.test(candidate) ||
        /^\d+$/.test(candidate)
      ) {
        return undefined;
      }
      return candidate.split(/\s+/)[0];
    };

    const headRef = extractRef(rel) || pkg.default_branch || 'main';
    const baseRef = extractRef(olderRelease);

    const targetPackageKey = this.loadedPackageKey;
    this.loadingReleaseNotesKey.set(key);
    const payload = await this.packageService.fetchReleaseNotesForRelease(
      pkg,
      headRef,
      baseRef,
      this.getCleanReleaseNotes(rel),
      rel.released_at
    );
    if (this.loadedPackageKey !== targetPackageKey) {
      return;
    }
    if (this.loadingReleaseNotesKey() === key) {
      this.loadingReleaseNotesKey.set(null);
    }
    if (payload) {
      const nextMap = new Map(this.releaseNotesByKey());
      nextMap.set(key, payload);
      this.releaseNotesByKey.set(nextMap);
    }
  }

  readonly topRank = computed(() => {
    const pkg = this.packageService.activePackage() || this.package;
    if (!pkg) return null;
    return this.packageService.getTop10Rank(pkg);
  });

  onDownloadClick(): void {
    this.packageService.downloadPackage(this.package);
  }

  onDownloadRelease(rel: PackageRelease): void {
    this.packageService.downloadPackage(this.package, rel.download_url);
  }

  onBackdropClick(_event: MouseEvent): void {
    if (this.isSandboxOpen()) return;
    this.packageService.closePackageModal();
  }

  openSetupModal(): void {
    const pkg = this.packageService.activePackage() || this.package;
    this.packageService.closePackageModal(false);
    this.packageService.openSetupModal(true, pkg);
  }

  openSandboxModal(): void {
    if (!this.isSandboxEnabled() || this.isSandboxButtonDisabled()) return;
    this.isSandboxOpen.set(true);
  }

  closeSandboxModal(): void {
    this.isSandboxOpen.set(false);
  }

  private applySandboxManifestEligibility(data: any): void {
    if (!data) return;
    if (data.quota) {
      this.sandboxGuard.updateQuotaStatus(data.quota);
    }
    if (
      data.quotaExhausted === true ||
      data.incompatibleReason === 'UNVERIFIED_PACKAGE' ||
      (data.compatible === false && data.incompatibleReason !== 'NO_SUPPORTED_GAME')
    ) {
      this.sandboxManifestCompatible.set(false);
    }
    if (data.incompatibleReason === 'NO_SUPPORTED_GAME') {
      this.sandboxManifestNoSupportedGame.set(true);
      this.sandboxManifestHasSupportedGame.set(false);
    } else if (data.compatible === true) {
      this.sandboxManifestNoSupportedGame.set(false);
      this.sandboxManifestHasSupportedGame.set(true);
    }
  }

  private verifySandboxEligibilityInBackground(author: string, name: string, expectedKey: string): void {
    if (typeof fetch === 'undefined' || !this.sandboxGuard.isSandboxFeatureEnabled()) return;
    if (!author || !name) return;
    const pkg = this.packageService.activePackage() || this.package;
    if (!this.sandboxGuard.isVerifiedGitPackage(pkg)) return;

    this.sandboxVerifiedForKey = expectedKey;
    const cached = this.sandboxGuard.getCachedManifest(author, name, 'latest');
    if (cached) {
      this.applySandboxManifestEligibility(cached);
      return;
    }

    const url = `/api/sandbox/manifest?author=${encodeURIComponent(author)}&name=${encodeURIComponent(name)}`;
    fetch(url, { headers: { Accept: 'application/json', 'X-Purpose': 'preview' } })
      .then(async res => ({
        status: res.status,
        ok: res.ok,
        data: await res.json().catch(() => null)
      }))
      .then(({ status, ok, data }) => {
        if (data && (ok || status === 429)) {
          this.sandboxGuard.setCachedManifest(author, name, 'latest', data);
        } else if (status === 403 || status === 451) {
          this.sandboxGuard.setCachedManifest(author, name, 'latest', {
            compatible: false,
            incompatibleReason: data?.incompatibleReason || 'UNVERIFIED_PACKAGE',
            ...(data?.quota ? { quota: data.quota } : {}),
            ...(data?.quotaExhausted !== undefined ? { quotaExhausted: data.quotaExhausted } : {}),
            bundles: []
          });
        }
        if (this.loadedPackageKey !== expectedKey) return;
        if (status === 403 || status === 451) {
          this.sandboxManifestCompatible.set(false);
        }
        if (data) {
          this.applySandboxManifestEligibility(data);
        }
      })
      .catch(() => {});
  }

  openSignInForReview(): void {
    this.authService.openAuthModal(true);
  }

  onFavoriteClick(): void {
    this.packageService.togglePackageFavorite(this.package);
  }

  filterByTerm(term: string): void {
    this.packageService.searchByTermFromModal(term);
  }

  openAuthorProfile(username: string): void {
    this.packageService.openAuthorDrawer(username, true, this.package);
  }

  getAuthorProfileUrl(username: string): string {
    const trimmed = (username || '').trim();
    const canonical =
      trimmed.toLowerCase() === 'sakel-hub' || trimmed.toLowerCase() === 'sakel' ? 'SaKeL' : trimmed;
    return `/author/${encodeURIComponent(canonical)}`;
  }

  onAuthorProfileClick(event: MouseEvent, username: string): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.openAuthorProfile(username);
  }

  filterByTag(tag: string): void {
    this.packageService.filterByTagFromModal(tag);
  }

  copyRegistryUrl(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.settingsService.contentDbUrl());
      this.copiedUrl.set(true);
      setTimeout(() => this.copiedUrl.set(false), 2000);
    }
  }

  toggleConfLocations(): void {
    this.showConfLocations.update(v => !v);
  }

  copyRegistryConfig(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(`contentdb_url = ${this.settingsService.contentDbUrl()}`);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    }
  }

  async onSubmitReview(): Promise<void> {
    if (!this.authService.isLoggedIn() || this.isPackageAuthor() || !this.reviewComment.trim()) return;

    this.isSubmittingReview.set(true);
    const res = await this.packageService.submitReview(this.package, {
      rating: this.userRating(),
      title: this.reviewTitle.trim() || undefined,
      comment: this.reviewComment.trim()
    });

    this.isSubmittingReview.set(false);

    if (res.success && res.review) {
      const newReview: CommunityReview = {
        ...res.review,
        author: {
          username: res.review.author?.username || this.authService.currentUser()?.username || 'user',
          display_name: res.review.author?.display_name || this.authService.currentUser()?.display_name,
          avatar_url: res.review.author?.avatar_url || this.authService.currentUser()?.avatar_url || 'logo.svg'
        }
      };
      const existingFiltered = this.reviews().filter(
        r => r.id !== newReview.id && r.author.username.toLowerCase() !== newReview.author.username.toLowerCase()
      );
      const updatedList = [newReview, ...existingFiltered];
      this.reviews.set(updatedList);
      this.reviewsPage.set(1);
      this.persistCurrentViewState();
      this.packageService.applyReviewAverageToPackage(this.package, updatedList);
      this.reviewTitle = '';
      this.reviewComment = '';
    } else if (res.message) {
      this.pwaService.showToast(res.message);
    }
  }

  isOwnReview(rev: CommunityReview): boolean {
    const user = this.authService.currentUser();
    if (!user || !rev?.author?.username) return false;
    const revAuthor = rev.author.username.toLowerCase();
    if (user.username && user.username.toLowerCase() === revAuthor) return true;
    return (user.identities || []).some(id => (id.username || '').toLowerCase() === revAuthor);
  }

  canDeleteReview(rev: CommunityReview): boolean {
    if (!rev || rev.source === 'contentdb') return false;
    if (this.authService.isAdmin()) return true;
    return this.isOwnReview(rev);
  }

  toggleFlagReviewPrompt(reviewId: string): void {
    if (!this.authService.isLoggedIn()) {
      this.openSignInForReview();
      return;
    }
    const targetRev = this.reviews().find(r => r.id === reviewId);
    if (targetRev && this.isOwnReview(targetRev)) return;
    if (this.flaggingReviewId() === reviewId) {
      this.flaggingReviewId.set(null);
      this.flagReviewReason = '';
    } else {
      this.flaggingReviewId.set(reviewId);
      this.flagReviewReason = '';
    }
  }

  async onConfirmFlagReview(rev: CommunityReview): Promise<void> {
    if (!this.authService.isLoggedIn() || !rev || this.isOwnReview(rev)) return;
    this.isSubmittingReviewFlag.set(true);
    const res = await this.packageService.flagReview(this.package, rev.id, this.flagReviewReason);
    this.isSubmittingReviewFlag.set(false);
    if (res.success) {
      const nextSet = new Set(this.flaggedReviewIds());
      nextSet.add(rev.id);
      this.flaggedReviewIds.set(nextSet);
      this.flaggingReviewId.set(null);
      this.flagReviewReason = '';
      this.pwaService.showToast(res.message || 'Review flagged for moderation.');
    } else if (res.message) {
      this.pwaService.showToast(res.message);
    }
  }

  async onDeleteReview(rev: CommunityReview): Promise<void> {
    if (!this.canDeleteReview(rev)) return;
    this.deletingReviewId.set(rev.id);
    const res = await this.packageService.deleteReview(this.package, rev.id);
    this.deletingReviewId.set(null);
    if (res.success) {
      const updatedList = this.reviews().filter(r => r.id !== rev.id);
      this.reviews.set(updatedList);
      if (this.reviewsPage() > this.totalReviewPages()) {
        this.reviewsPage.set(this.totalReviewPages());
      }
      this.persistCurrentViewState();
      this.packageService.applyReviewAverageToPackage(this.package, updatedList);
      this.pwaService.showToast(res.message || 'Review removed.');
    } else if (res.message) {
      this.pwaService.showToast(res.message);
    }
  }

  toggleReportForm(): void {
    if (this.isPackageAuthor()) return;
    if (!this.authService.isLoggedIn()) {
      this.openSignInForReview();
      return;
    }
    const next = !this.isReportOpen();
    this.isReportOpen.set(next);
    if (next) {
      this.isConfirmingRemove.set(false);
    }
  }

  toggleConfirmRemove(): void {
    if (!this.canModerate()) return;
    const next = !this.isConfirmingRemove();
    this.isConfirmingRemove.set(next);
    if (next) {
      this.isReportOpen.set(false);
    }
  }

  async onSubmitReport(): Promise<void> {
    if (!this.authService.isLoggedIn() || this.isPackageAuthor() || !this.reportDetails.trim()) return;
    this.isReporting.set(true);
    const res = await this.packageService.reportPackage(this.package, this.reportReason, this.reportDetails.trim());
    this.isReporting.set(false);
    if (res.success) {
      this.reportDetails = '';
      this.isReportOpen.set(false);
    }
  }

  async onKillSwitch(action: 'delist' | 'flag' | 'restore' | 'remove'): Promise<void> {
    if (!this.canModerate()) return;
    if ((action === 'delist' || action === 'flag' || action === 'restore') && !this.authService.isAdmin()) {
      return;
    }
    this.isModerating.set(true);
    this.isConfirmingRemove.set(false);
    await this.packageService.moderatePackage(this.package, action, `Executed ${action} from Package Detail Modal`);
    this.isModerating.set(false);
  }
}

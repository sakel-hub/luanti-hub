import {
  Component,
  ChangeDetectionStrategy,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { LuantiPackage } from '../../core/models/package.model';
import { PackageService } from '../../core/services/package.service';
import { SettingsService } from '../../core/services/settings.service';
import {
  buildDirectGitScreenshotFallbackUrls,
  formatContentDbCdnUrl,
  isContentDbThumbnailUrl
} from '../../core/config/git-providers.config';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { CompactNumberPipe } from '../../shared/pipes/compact-number.pipe';
import { PackageBadgesComponent } from '../../shared/components/package-badges.component';
import {
  PREVIEW_EMBED_FALLBACK_READY_MS,
  PreviewVideoPlayerComponent
} from '../../shared/components/preview-video-player.component';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import {
  LucideStar,
  LucideHeart,
  LucideChevronDown,
  LucideDownload,
  LucideUser,
  LucideMaximize2,
  LucideVolume2,
  LucideVolumeX
} from '@lucide/angular';

export const HOVER_VIDEO_INTENT_MS = 180;
export const HOVER_EMBED_FALLBACK_READY_MS = PREVIEW_EMBED_FALLBACK_READY_MS;

export interface TrustedPreviewVideoEmbed {
  safeUrl: SafeResourceUrl;
  origin: string;
  rawEmbedUrl: string;
}

/**
 * Shared vetted helper inside `package-card.component.ts` that builds a minimal-controls,
 * allowlisted preview embed URL via `PackageService.buildVideoEmbedUrl` and wraps it with
 * `DomSanitizer.bypassSecurityTrustResourceUrl` for `PreviewVideoPlayerComponent`.
 */
export function buildTrustedPreviewVideoEmbed(
  sanitizer: DomSanitizer,
  packageService: PackageService,
  rawUrl?: string | null,
  startSeconds = 0
): TrustedPreviewVideoEmbed | null {
  if (!rawUrl || packageService.isDirectVideoUrl(rawUrl)) return null;
  const cleanStart = Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : undefined;
  const embed = packageService.buildVideoEmbedUrl(rawUrl, {
    autoplay: true,
    mute: true,
    minimalControls: true,
    startSeconds: cleanStart
  });
  if (!embed) return null;
  try {
    const origin = new URL(embed).origin;
    return {
      safeUrl: sanitizer.bypassSecurityTrustResourceUrl(embed),
      origin,
      rawEmbedUrl: embed
    };
  } catch {
    return null;
  }
}

@Component({
  selector: 'app-package-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [':host { display: flex; height: 100%; }'],
  imports: [
    ImgFallbackDirective,
    TooltipDirective,
    CompactNumberPipe,
    PackageBadgesComponent,
    PreviewVideoPlayerComponent,
    TranslatePipe,
    LucideStar,
    LucideHeart,
    LucideChevronDown,
    LucideDownload,
    LucideUser,
    LucideMaximize2,
    LucideVolume2,
    LucideVolumeX
  ],
  template: `
    @let pkg = package();
    <article
      (click)="onCardSurfaceClick($event)"
      (mouseenter)="onCardMouseEnter()"
      (mouseleave)="onCardMouseLeave()"
      (focusin)="onCardFocusIn()"
      (focusout)="onCardFocusOut($event)"
      [class.origin-left]="isFirst()"
      [class.origin-right]="isLast()"
      [class.origin-center]="!isFirst() && !isLast()"
      class="group relative flex flex-col h-full min-h-[352px] w-full max-w-sm rounded-2xl glass-card cursor-pointer scale-100 translate-y-0 transition-[transform,translate,scale,box-shadow,border-color] motion-reduce:transition-none duration-300 ease-out hover:scale-105 sm:hover:scale-[1.06] hover:-translate-y-1.5 hover:z-30 overflow-hidden">

      <!-- Thumbnail with True 16:9 Widescreen Aspect Ratio + Desktop Hover Video Preview -->
      <div class="relative w-full aspect-video flex-shrink-0">
        <!-- Isolated inner clip ends 1px above the bottom edge with a multi-stop alpha feather mask so the scaled <img> blends seamlessly into glass-card without a solid dark bar or zoom seam -->
        <div class="absolute inset-x-0 top-0 bottom-px overflow-hidden card-thumbnail-mask">
          <img
            [src]="cardBannerUrl()"
            [fallbackThumbnail]="cardFallbackThumbnail()"
            appImgFallback
            (error)="onCardBannerError(cardBannerUrl(), $event)"
            [alt]="seoImageAlt()"
            loading="lazy"
            decoding="async"
            class="w-full h-full object-cover block group-hover:scale-105 transition-transform duration-300"
          />
        </div>

        <!-- Netflix-Style Desktop Hover Video Player (Muted by Default with Mute/Unmute & Enlarge Controls + Obstruction-Free Crop) -->
        @if (isHoverVideoActive() && pkg.video_url) {
          <div class="absolute inset-0 z-20 bg-slate-950 overflow-hidden animate-fade-in">
            <app-preview-video-player
              #previewPlayer
              [videoUrl]="pkg.video_url"
              [safeEmbedUrl]="hoverEmbedSafeUrl()"
              [embedOrigin]="hoverEmbedOriginSignal()"
              [posterUrl]="cardBannerUrl()"
              [fallbackThumbnail]="cardFallbackThumbnail()"
              [title]="pkg.title"
              [playing]="isHoverVideoActive()"
              [muted]="isHoverMuted()"
              [coverMode]="'card'"
              (readyChange)="isEmbedVideoReady.set($event)"
              (timeChange)="currentHoverSeconds = $event"
            />

            <!-- Floating Enlarge & Mute/Unmute Action Buttons -->
            <div class="absolute bottom-2 right-2 z-30 flex items-center gap-1.5">
              <button
                type="button"
                (click)="enlargeHoverVideo($event)"
                [appTooltip]="'card.enlargeVideo' | translate"
                [attr.aria-label]="'card.enlargeVideo' | translate"
                class="w-7 h-7 rounded-xl glass-btn text-slate-100 hover:text-sky-300 flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer shadow-lg">
                <svg lucideMaximize2 class="w-3.5 h-3.5"></svg>
              </button>

              <button
                type="button"
                (click)="toggleHoverMute($event)"
                [appTooltip]="(isHoverMuted() ? 'card.unmuteVideo' : 'card.muteVideo') | translate"
                [attr.aria-label]="(isHoverMuted() ? 'card.unmuteVideo' : 'card.muteVideo') | translate"
                class="w-7 h-7 rounded-xl glass-btn text-slate-100 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer shadow-lg">
                @if (isHoverMuted()) {
                  <svg lucideVolumeX class="w-3.5 h-3.5 text-slate-300"></svg>
                } @else {
                  <svg lucideVolume2 class="w-3.5 h-3.5 text-sky-400"></svg>
                }
              </button>
            </div>
          </div>
        }

        <!-- Soft feathered z-10 vignette blends the bottom of the thumbnail into glass-card without a solid dark bar (removed while hover video plays and restored on mouse leave) -->
        @if (!(isHoverVideoActive() && pkg.video_url)) {
          <div
            data-testid="card-thumbnail-vignette"
            class="absolute inset-x-0 bottom-0 top-0 z-10 card-thumbnail-vignette pointer-events-none">
          </div>
        }

        <!-- Rating pill on top right -->
        @if (pkg.score > 0) {
          <div class="absolute top-2.5 right-2.5 z-20 flex items-center gap-1 text-[11px] font-bold text-amber-400 glass-pill px-2 py-0.5 rounded-full">
            <svg lucideStar class="w-3 h-3 fill-amber-400 text-amber-400" [style.fill]="'#fbbf24'" [color]="'#fbbf24'"></svg>
            <span>{{ pkg.score }}</span>
          </div>
        }
      </div>

      <!-- Content Details with Equalized Flex Layout -->
      <div class="px-3.5 pt-3.5 pb-4 flex flex-col flex-1 justify-between min-h-0">

        <div class="space-y-2.5">
          <!-- Action Buttons Row (Direct .zip Download, Favorite, Details) -->
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="onDownload($event)"
              [appTooltip]="('card.quickInstall' | translate) + (pkg.file_size ? ' (' + pkg.file_size + ')' : '') + ' — ' + (((pkg.source === 'git' || pkg.sources?.includes('git')) ? 'card.downloadSecurityTooltipGit' : 'card.downloadSecurityTooltipContentDb') | translate)"
              [attr.aria-label]="'card.downloadZip' | translate"
              class="w-8 h-8 rounded-full glass-btn-primary text-white flex items-center justify-center transition hover:scale-105 cursor-pointer">
              <svg lucideDownload class="w-4 h-4 text-white"></svg>
            </button>

            <button
              type="button"
              (click)="onFavoriteClick($event)"
              [attr.aria-label]="settingsService.isFavorite(pkg.id) ? ('card.unfavoriteTooltip' | translate) : ('card.favoriteTooltip' | translate)"
              [appTooltip]="settingsService.isFavorite(pkg.id) ? ('card.unfavoriteTooltip' | translate) : ('card.favoriteTooltip' | translate)"
              [class]="settingsService.isFavorite(pkg.id)
                ? 'w-8 h-8 rounded-full glass-icon-btn-rose-active text-rose-300 flex items-center justify-center transition hover:scale-105 cursor-pointer'
                : 'w-8 h-8 rounded-full glass-icon-btn-rose text-rose-200/90 hover:text-rose-300 flex items-center justify-center transition hover:scale-105 cursor-pointer'">
              <svg
                lucideHeart
                [class]="settingsService.isFavorite(pkg.id) ? 'w-3.5 h-3.5 fill-rose-500 text-rose-500 transition-colors' : 'w-3.5 h-3.5 transition-colors'"
                [style.fill]="settingsService.isFavorite(pkg.id) ? '#f43f5e' : 'none'"
                [color]="settingsService.isFavorite(pkg.id) ? '#f43f5e' : 'currentColor'">
              </svg>
            </button>

            @if (pkg.downloads > 0) {
              <span class="text-[10px] font-mono text-slate-400 ml-1">
                {{ pkg.downloads | compactNumber }} dl
              </span>
            }

            <button
              type="button"
              (click)="openDetails($event)"
              [appTooltip]="'card.moreInfo' | translate"
              aria-label="More Information"
              class="w-8 h-8 rounded-full glass-icon-btn-sky text-sky-200/90 hover:text-white flex items-center justify-center ml-auto transition hover:scale-105 cursor-pointer">
              <svg lucideChevronDown class="w-4 h-4"></svg>
            </button>
          </div>

          <!-- Category & Source Badges Row in Content Section -->
          <app-package-badges
            [package]="pkg"
            [showGitTooltip]="true">
          </app-package-badges>

          <!-- Key Metrics: Match %, Real Engine Compatibility & License -->
          <div class="flex items-center gap-2 text-xs overflow-hidden whitespace-nowrap">
            <span
              class="text-emerald-400 font-bold text-[11px] flex-shrink-0 cursor-help"
              [appTooltip]="'card.matchTooltip' | translate">
              {{ packageService.getMatchScore(pkg) }}% {{ 'card.match' | translate }}
            </span>
            @if (pkg.min_minetest_version) {
              <span class="text-[10px] font-mono px-1.5 py-0.2 rounded glass-pill text-slate-300 flex-shrink-0">
                {{ pkg.min_minetest_version }}+
              </span>
            }
            @if (pkg.license || pkg.media_license) {
              <span class="text-[10px] font-mono text-slate-400 uppercase truncate">
                {{ pkg.license || pkg.media_license }}
              </span>
            }
          </div>

          <!-- Title (Fixed 1 line with Crawlable Internal Package Link) & Short Description (Fixed 2-line height) -->
          <div>
            <h3 class="text-xs sm:text-sm font-bold text-white group-hover:text-sky-300 transition-colors line-clamp-1">
              <a
                [href]="packageUrl()"
                (click)="onTitleLinkClick($event)"
                class="text-inherit hover:text-sky-300 no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
                {{ packageService.getLocalizedPackageText(pkg).title || pkg.title }}
              </a>
            </h3>
            <p class="text-[11px] text-slate-400 line-clamp-2 min-h-[2.25rem] leading-relaxed mt-0.5">
              {{ packageService.getLocalizedPackageText(pkg).short_desc || pkg.short_desc }}
            </p>
          </div>
        </div>

        <!-- Bottom Capped Single-Line Tags / Author Footer -->
        <div class="mt-auto pt-2 pb-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-400 whitespace-nowrap min-h-[28px]">
          <div class="flex items-center gap-1.5 overflow-hidden min-w-0">
            @if (displayTags().length > 0) {
              @for (t of displayTags(); track t; let last = $last) {
                <button
                  type="button"
                  (click)="onTagClick($event, t)"
                  class="min-w-6 min-h-6 px-1 inline-flex items-center justify-center hover:text-sky-300 transition truncate max-w-[78px] cursor-pointer">
                  #{{ t }}
                </button>
                @if (!last) {
                  <span class="text-slate-400 flex-shrink-0">•</span>
                }
              }
            } @else {
              <span class="text-slate-400 truncate">{{ 'card.byAuthor' | translate }} {{ authorDisplayName() }}</span>
            }
          </div>

          <a
            [href]="authorUrl()"
            (click)="onAuthorClick($event)"
            [appTooltip]="('author.viewProfile' | translate) + ' (@' + authorDisplayName() + ')'"
            [attr.aria-label]="('author.viewProfile' | translate) + ' ' + authorDisplayName()"
            class="min-w-6 min-h-6 px-2 py-0.5 rounded-md glass-pill text-slate-300 hover:text-sky-300 hover:border-sky-400/40 inline-flex items-center gap-1 flex-shrink-0 max-w-[110px] transition cursor-pointer no-underline">
            <svg lucideUser class="w-2.5 h-2.5 text-sky-400 flex-shrink-0"></svg>
            <span class="truncate font-medium">{{ authorDisplayName() }}</span>
          </a>
        </div>

      </div>

    </article>
  `
})
export class PackageCardComponent implements OnDestroy {
  readonly package = input.required<LuantiPackage>();
  readonly isFirst = input<boolean>(false);
  readonly isLast = input<boolean>(false);

  readonly previewPlayerRef = viewChild<PreviewVideoPlayerComponent>('previewPlayer');

  readonly packageService = inject(PackageService);
  readonly settingsService = inject(SettingsService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly isHoverVideoActive = signal<boolean>(false);
  readonly isHoverMuted = signal<boolean>(true);
  readonly isEmbedVideoReady = signal<boolean>(false);
  readonly hoverEmbedSafeUrl = signal<SafeResourceUrl | null>(null);
  readonly hoverEmbedOriginSignal = signal<string | null>(null);
  readonly failedBannerUrls = signal<Set<string>>(new Set());

  private hoverIntentTimer: ReturnType<typeof setTimeout> | null = null;
  private detailPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
  private idleWarmupHandle: number | null = null;
  private idleWarmupIsTimeout = false;
  private isPointerHovering = false;
  private activeHoverPkgId: string | null = null;
  currentHoverSeconds = 0;

  constructor() {
    effect(onCleanup => {
      const pkg = this.package();
      if (pkg && this.packageService.needsTileHydration(pkg)) {
        this.packageService.ensurePackageHydrated(pkg);
      }
      if (pkg?.video_url && this.isDesktopHoverViewport()) {
        this.cancelIdleWarmup();
        if (typeof window !== 'undefined' && typeof (window as any).requestIdleCallback === 'function') {
          this.idleWarmupIsTimeout = false;
          this.idleWarmupHandle = (window as any).requestIdleCallback(
            () => {
              this.idleWarmupHandle = null;
              if (pkg.video_url) {
                this.packageService.warmUpVideoPreview(pkg.video_url, pkg.video_thumbnail_url, false);
              }
            },
            { timeout: 1800 }
          );
        } else if (typeof window !== 'undefined') {
          this.idleWarmupIsTimeout = true;
          this.idleWarmupHandle = window.setTimeout(() => {
            this.idleWarmupHandle = null;
            if (pkg.video_url) {
              this.packageService.warmUpVideoPreview(pkg.video_url, pkg.video_thumbnail_url, false);
            }
          }, 900);
        }
        onCleanup(() => this.cancelIdleWarmup());
      }
    });
  }

  private cancelIdleWarmup(): void {
    if (this.idleWarmupHandle === null || typeof window === 'undefined') return;
    if (!this.idleWarmupIsTimeout && typeof (window as any).cancelIdleCallback === 'function') {
      (window as any).cancelIdleCallback(this.idleWarmupHandle);
    } else {
      clearTimeout(this.idleWarmupHandle);
    }
    this.idleWarmupHandle = null;
  }

  ngOnDestroy(): void {
    this.cancelIdleWarmup();
    this.clearHoverVideo();
  }

  onCardBannerError(url: string, event?: Event): void {
    const imgEl = event?.target as HTMLImageElement | null;
    const actualFailedSrc =
      imgEl?.getAttribute('data-lh-failed-src')?.trim() ||
      url;
    const normalized = this.packageService.toProxiedGitImageIfNeeded(actualFailedSrc) ?? actualFailedSrc;
    this.failedBannerUrls.update(prev => {
      const next = new Set(prev);
      if (actualFailedSrc && actualFailedSrc !== 'logo.svg') next.add(actualFailedSrc);
      if (normalized && normalized !== 'logo.svg') next.add(normalized);
      return next;
    });
  }

  readonly cardBannerUrl = computed<string>(() => {
    const pkg = this.package();
    const failed = this.failedBannerUrls();
    const gitCandidates = [
      pkg?.banner,
      ...(pkg?.screenshots ?? []),
      pkg?.thumbnail
    ].filter(u => Boolean(u) && this.packageService.isGitScreenshotUrl(u));
    const nonThumbBanner =
      pkg?.banner && !isContentDbThumbnailUrl(pkg.banner)
        ? pkg.banner
        : undefined;
    const nonThumbScreenshots = (pkg?.screenshots ?? []).filter(
      u => Boolean(u) && !isContentDbThumbnailUrl(u)
    );
    const rawCandidates = [
      ...gitCandidates,
      nonThumbBanner,
      ...nonThumbScreenshots,
      pkg?.video_thumbnail_url,
      pkg?.banner,
      ...(pkg?.screenshots ?? []),
      pkg?.thumbnail
    ];
    const candidates = rawCandidates
      .map(u => {
        if (typeof u !== 'string' || !u.trim()) return undefined;
        const proxied = this.packageService.toProxiedGitImageIfNeeded(u) ?? u;
        if (this.packageService.isGitScreenshotUrl(proxied)) return proxied;
        return formatContentDbCdnUrl(proxied, 'tile') || proxied;
      })
      .filter((u): u is string => Boolean(u) && u !== 'logo.svg');
    const primary = candidates.find(u => !failed.has(u));
    if (primary) return primary;
    for (const u of candidates) {
      if (!this.packageService.isGitScreenshotUrl(u)) continue;
      const alt = buildDirectGitScreenshotFallbackUrls(u).find(v => !failed.has(v));
      if (alt) return alt;
    }
    return (
      candidates.find(u => !this.packageService.isGitScreenshotUrl(u)) ||
      'logo.svg'
    );
  });

  readonly cardFallbackThumbnail = computed<string | undefined>(() => {
    const pkg = this.package();
    const primary = this.cardBannerUrl();
    const failed = this.failedBannerUrls();
    const rawThumb = pkg?.thumbnail;
    const proxiedThumbRaw = this.packageService.toProxiedGitImageIfNeeded(rawThumb) ?? rawThumb;
    const proxiedThumb =
      proxiedThumbRaw && !this.packageService.isGitScreenshotUrl(proxiedThumbRaw)
        ? formatContentDbCdnUrl(proxiedThumbRaw, 'tile') || proxiedThumbRaw
        : proxiedThumbRaw;
    if (proxiedThumb && proxiedThumb !== 'logo.svg' && proxiedThumb !== primary && !failed.has(proxiedThumb)) {
      return proxiedThumb;
    }
    const distinctShot = (pkg?.screenshots ?? [])
      .map(url => {
        const p = this.packageService.toProxiedGitImageIfNeeded(url) ?? url;
        return p && !this.packageService.isGitScreenshotUrl(p)
          ? formatContentDbCdnUrl(p, 'tile') || p
          : p;
      })
      .find(url => Boolean(url) && url !== 'logo.svg' && url !== primary && !failed.has(url));
    if (distinctShot) {
      return distinctShot;
    }
    if (proxiedThumb && proxiedThumb !== 'logo.svg' && !this.packageService.isGitScreenshotUrl(proxiedThumb)) {
      return proxiedThumb;
    }
    return undefined;
  });

  readonly displayTags = computed<string[]>(() => {
    const pkg = this.package();
    const pkgType = pkg?.type?.toLowerCase();
    return (pkg?.tags || [])
      .filter(t => {
        const lower = t.toLowerCase();
        return lower !== pkgType && lower !== 'mod' && lower !== 'game' && lower !== 'txp' && lower !== 'texture_pack';
      })
      .slice(0, 3);
  });

  isDirectVideo(url?: string): boolean {
    return this.packageService.isDirectVideoUrl(url);
  }

  private isDesktopHoverViewport(): boolean {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)').matches;
  }

  private buildHoverEmbedUrl(rawUrl: string): string | null {
    return this.packageService.buildVideoEmbedUrl(rawUrl, {
      autoplay: true,
      mute: true,
      minimalControls: true
    });
  }

  onWindowMessage(event: MessageEvent): void {
    if (!this.isHoverVideoActive()) return;
    this.previewPlayerRef()?.handleWindowMessage(event);
  }

  private scheduleDetailPrefetch(): void {
    const pkg = this.package();
    if (!pkg?.author || !pkg?.name) return;
    if (this.detailPrefetchTimer) {
      clearTimeout(this.detailPrefetchTimer);
    }
    this.detailPrefetchTimer = setTimeout(() => {
      this.detailPrefetchTimer = null;
      this.packageService.prefetchPackageDetails(this.package());
    }, 200);
  }

  onCardFocusIn(): void {
    this.scheduleDetailPrefetch();
    const pkg = this.package();
    if (pkg?.video_url && this.isDesktopHoverViewport()) {
      this.packageService.warmUpVideoPreview(pkg.video_url, pkg.video_thumbnail_url, false);
    }
  }

  onCardFocusOut(event: FocusEvent): void {
    const currentTarget = event.currentTarget as HTMLElement | null;
    const nextTarget = event.relatedTarget as Node | null;
    if (currentTarget && nextTarget && currentTarget.contains(nextTarget)) {
      return;
    }
    if (this.detailPrefetchTimer) {
      clearTimeout(this.detailPrefetchTimer);
      this.detailPrefetchTimer = null;
    }
  }

  onCardMouseEnter(): void {
    if (!this.isDesktopHoverViewport()) return;
    this.isPointerHovering = true;
    this.scheduleDetailPrefetch();

    const pkg = this.package();
    const rawUrl = pkg?.video_url;
    if (!rawUrl) return;

    const rawThumbUrl = pkg?.video_thumbnail_url;
    // Pre-warm existing video preview URL if already present on the package object (zero D1/API cost)
    this.packageService.warmUpVideoPreview(rawUrl, rawThumbUrl, true);

    if (this.hoverIntentTimer) {
      clearTimeout(this.hoverIntentTimer);
    }
    this.hoverIntentTimer = setTimeout(() => {
      this.hoverIntentTimer = null;
      const currentPkg = this.package();
      if (!this.isPointerHovering || !currentPkg) return;

      const activeVideoUrl = currentPkg?.video_url;
      if (!activeVideoUrl) return;

      this.packageService.warmUpVideoPreview(activeVideoUrl, currentPkg?.video_thumbnail_url, true);
      this.currentHoverSeconds = 0;
      this.isHoverMuted.set(true);
      this.isEmbedVideoReady.set(false);
      if (!this.isDirectVideo(activeVideoUrl)) {
        const trusted = buildTrustedPreviewVideoEmbed(this.sanitizer, this.packageService, activeVideoUrl);
        if (!trusted) return;
        this.hoverEmbedOriginSignal.set(trusted.origin);
        this.hoverEmbedSafeUrl.set(trusted.safeUrl);
      } else {
        this.hoverEmbedOriginSignal.set(null);
        this.hoverEmbedSafeUrl.set(null);
      }
      this.activeHoverPkgId = currentPkg.id;
      this.packageService.setActiveHoverVideoPackageId(currentPkg.id);
      this.isHoverVideoActive.set(true);
    }, HOVER_VIDEO_INTENT_MS);
  }

  onCardMouseLeave(): void {
    this.clearHoverVideo();
  }

  private clearHoverVideo(): void {
    this.isPointerHovering = false;
    if (this.activeHoverPkgId) {
      this.packageService.clearActiveHoverVideoPackageId(this.activeHoverPkgId);
      this.activeHoverPkgId = null;
    }
    if (this.detailPrefetchTimer) {
      clearTimeout(this.detailPrefetchTimer);
      this.detailPrefetchTimer = null;
    }
    if (this.hoverIntentTimer) {
      clearTimeout(this.hoverIntentTimer);
      this.hoverIntentTimer = null;
    }
    this.currentHoverSeconds = 0;
    if (this.isHoverVideoActive()) {
      this.isHoverVideoActive.set(false);
      this.isEmbedVideoReady.set(false);
      this.hoverEmbedOriginSignal.set(null);
      this.hoverEmbedSafeUrl.set(null);
      this.isHoverMuted.set(true);
    }
  }

  enlargeHoverVideo(event: MouseEvent): void {
    event.stopPropagation();
    const playerSec = this.previewPlayerRef()?.getCurrentSeconds() ?? 0;
    const rawSec = playerSec > 0 ? playerSec : this.currentHoverSeconds;
    const startSec = Number.isFinite(rawSec) && rawSec > 0 ? Math.floor(rawSec) : 0;
    const targetPkg = this.package();
    this.clearHoverVideo();
    this.packageService.openVideoTheater(targetPkg, startSec);
  }

  toggleHoverMute(event: MouseEvent): void {
    event.stopPropagation();
    this.isHoverMuted.update(m => !m);
  }

  readonly packageUrl = computed<string>(() => {
    const pkg = this.package();
    const author = pkg?.author || '';
    const name = pkg?.name || '';
    return `/package/${encodeURIComponent(author)}/${encodeURIComponent(name)}`;
  });

  readonly authorDisplayName = computed<string>(() => {
    return this.packageService.getAuthorDisplayName(this.package());
  });

  readonly authorUrl = computed<string>(() => {
    const slug = this.authorDisplayName() || this.package()?.author || '';
    return `/author/${encodeURIComponent(slug)}`;
  });

  readonly seoImageAlt = computed<string>(() => {
    const pkg = this.package();
    if (!pkg) return 'Luanti Package';
    const display = this.authorDisplayName();
    const typeLabel =
      pkg.type === 'game'
        ? 'Game'
        : pkg.type === 'txp'
          ? 'Texture Pack'
          : 'Mod';
    return `${pkg.title} – Luanti ${typeLabel} by ${display}`;
  });

  onTitleLinkClick(event: MouseEvent): void {
    // Allow Cmd+Click / Ctrl+Click / Middle-Click / Shift+Click to open in a new tab naturally
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.openDetails();
  }

  onCardSurfaceClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button')) return;
    this.openDetails();
  }

  openDetails(event?: MouseEvent): void {
    if (event) event.stopPropagation();
    this.packageService.openPackageModal(this.package());
  }

  onDownload(event: MouseEvent): void {
    event.stopPropagation();
    this.packageService.downloadPackage(this.package());
  }

  onFavoriteClick(event: MouseEvent): void {
    event.stopPropagation();
    this.packageService.togglePackageFavorite(this.package());
  }

  onTagClick(event: MouseEvent, tag: string): void {
    event.stopPropagation();
    if (this.packageService.activePackage()) {
      this.packageService.filterByTagFromModal(tag);
    } else {
      this.packageService.setTagFilter(tag);
    }
  }

  onAuthorClick(event: MouseEvent): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const pkg = this.package();
    this.packageService.openAuthorDrawer(this.authorDisplayName() || pkg.author, true, this.packageService.activePackage());
  }
}

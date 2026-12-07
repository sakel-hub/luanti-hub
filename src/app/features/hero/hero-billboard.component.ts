import {
  Component,
  ChangeDetectionStrategy,
  inject,
  signal,
  computed,
  effect,
  viewChild,
  viewChildren,
  OnInit,
  AfterViewInit,
  OnDestroy,
  NgZone,
  ElementRef
} from '@angular/core';
import { LowerCasePipe } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { CategoryHubContext, PackageService } from '../../core/services/package.service';
import { AuthService } from '../../core/services/auth.service';
import { LuantiPackage, hasComplementaryContentDbSource } from '../../core/models/package.model';
import { selectSharpPackageBanner } from '../../core/config/git-providers.config';
import { getVideoEmbedProvider } from '../../core/config/package-utils.config';
import { navigateSafePromoUrl } from '../../core/utils/promo-navigation';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { CompactNumberPipe } from '../../shared/pipes/compact-number.pipe';
import { PackageBadgesComponent } from '../../shared/components/package-badges.component';
import { PreviewVideoPlayerComponent } from '../../shared/components/preview-video-player.component';
import {
  TrustedPreviewVideoEmbed,
  buildTrustedPreviewVideoEmbed
} from '../card/package-card.component';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideInfo,
  LucideStar,
  LucideGitBranch,
  LucideGlobe,
  LucideDownload,
  LucideExternalLink,
  LucidePlay,
  LucidePause,
  LucideMaximize2,
  LucideVolume2,
  LucideVolumeX
} from '@lucide/angular';

export const HERO_INITIAL_VIDEO_DELAY_MS = 900;
export const HERO_SLIDE_SETTLE_DELAY_MS = 350;
export const HERO_MAX_WARM_PLAYERS = 3;
export const HERO_SLIDE_DURATION_MS = 12000;
export const HERO_VIDEO_SLIDE_DURATION_MS = 24000;

@Component({
  selector: 'app-hero-billboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LowerCasePipe,
    ImgFallbackDirective,
    TooltipDirective,
    CompactNumberPipe,
    PackageBadgesComponent,
    PreviewVideoPlayerComponent,
    TranslatePipe,
    LucideChevronLeft,
    LucideChevronRight,
    LucideInfo,
    LucideStar,
    LucideGitBranch,
    LucideGlobe,
    LucideDownload,
    LucideExternalLink,
    LucidePlay,
    LucidePause,
    LucideMaximize2,
    LucideVolume2,
    LucideVolumeX
  ],
  template: `
    <div class="relative w-full max-w-[1760px] mx-auto px-2 sm:px-8 lg:px-12 xl:px-14 mt-2 sm:mt-4">
      <div class="relative w-full">
        <!-- Rectangular Ambient Backlight Glow Derived from Active Hero Artwork (LCP-Safe 32x18 Dual-Canvas Crossfade — All Viewports, Zero Extra Network Requests & Never Flagged as LCP) -->
        <div
          aria-hidden="true"
          data-testid="hero-ambient-glow"
          style="background: linear-gradient(135deg, rgba(56, 189, 248, 0.20) 0%, rgba(99, 102, 241, 0.14) 50%, rgba(14, 165, 233, 0.18) 100%);"
          class="block pointer-events-none select-none absolute inset-0 sm:-inset-1.5 lg:-inset-3 z-0 rounded-2xl sm:rounded-3xl overflow-visible blur-[22px] sm:blur-[36px] lg:blur-[48px] xl:blur-[60px] saturate-[1.85]">
          <canvas
            #glowCanvasA
            width="32"
            height="18"
            [class]="activeGlowBuffer() === 0 ? 'opacity-60' : 'opacity-0'"
            class="absolute inset-0 w-full h-full rounded-2xl sm:rounded-3xl transform-gpu will-change-[opacity] transition-opacity duration-700 ease-out"
          ></canvas>
          <canvas
            #glowCanvasB
            width="32"
            height="18"
            [class]="activeGlowBuffer() === 1 ? 'opacity-60' : 'opacity-0'"
            class="absolute inset-0 w-full h-full rounded-2xl sm:rounded-3xl transform-gpu will-change-[opacity] transition-opacity duration-700 ease-out"
          ></canvas>
        </div>

        <div
          #heroCarouselEl
          (mouseenter)="onMouseEnter()"
        (mouseleave)="onMouseLeave()"
        (touchstart)="onTouchStart($event)"
        (touchend)="onTouchEnd($event)"
        (keydown.arrowleft)="prev()"
        (keydown.arrowright)="next()"
        tabindex="0"
        role="region"
        aria-roledescription="carousel"
        [attr.aria-label]="currentPkg()?.title || 'Featured showcase'"
        class="relative z-10 w-full aspect-video min-h-[400px] sm:min-h-[500px] lg:min-h-[600px] max-h-[820px] xl:max-h-[860px] rounded-2xl sm:rounded-3xl overflow-hidden select-none bg-slate-950 shadow-[0_28px_80px_-15px_rgba(0,0,0,0.85)] border border-white/15 focus:outline-none focus:ring-2 focus:ring-sky-500/50">

        @if (showcase().length > 0 && currentPkg(); as pkg) {
          <!-- Hardware-Accelerated Horizontal Slide Track (Smooth Slide-In/Out without Image Flash) -->
          <div
            class="relative z-10 flex w-full h-full transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
            [style.transform]="'translate3d(-' + (currentIndex() * 100) + '%, 0, 0)'">
            @for (slidePkg of showcase(); track slidePkg.id; let idx = $index) {
              <div
                class="w-full h-full flex-shrink-0 relative overflow-hidden bg-slate-950"
                [attr.aria-hidden]="idx !== currentIndex()"
                [attr.inert]="idx !== currentIndex() ? '' : null">

                <!-- Slide Background Image with Subtle Ken-Burns Scale Transition + Hybrid Auto-Play Video Layer -->
                <div class="absolute inset-0 bg-slate-950">
                  <img
                    #slideImg
                    [src]="getSlideBanner(slidePkg)"
                    [fallbackThumbnail]="slidePkg.thumbnail"
                    appImgFallback
                    [alt]="slidePkg.title"
                    [attr.fetchpriority]="idx === 0 ? 'high' : 'low'"
                    [attr.loading]="idx === currentIndex() || idx === (currentIndex() + 1) % showcase().length ? 'eager' : 'lazy'"
                    [attr.decoding]="idx === 0 ? 'sync' : 'async'"
                    (load)="onSlideImageLoad($event, idx)"
                    [class]="idx === currentIndex() ? 'w-full h-full object-cover object-center scale-100 transition-transform duration-1000 ease-out' : 'w-full h-full object-cover object-center scale-105 transition-transform duration-1000 ease-out'"
                  />
                  @if (isSlideVideoMounted(slidePkg.id) && hasPlayableVideo(slidePkg) && slidePkg.video_url) {
                    <div class="absolute inset-0 z-[2] overflow-hidden pointer-events-none animate-fade-in">
                      <app-preview-video-player
                        [videoUrl]="slidePkg.video_url"
                        [safeEmbedUrl]="getSlideSafeEmbedUrl(slidePkg)"
                        [embedOrigin]="getSlideEmbedOrigin(slidePkg)"
                        [posterUrl]="getSlideBanner(slidePkg)"
                        [fallbackThumbnail]="slidePkg.thumbnail"
                        [title]="slidePkg.title"
                        [playing]="isSlideVideoPlaying(slidePkg, idx)"
                        [muted]="idx === currentIndex() ? isHeroVideoMuted() : true"
                        [startSeconds]="getSlideMountStartSeconds(slidePkg.id)"
                        [coverMode]="'hero'"
                        (timeChange)="onHeroVideoTimeChange(slidePkg.id, $event)"
                        (durationChange)="onHeroVideoDurationChange(slidePkg.id, $event)"
                        (ended)="onHeroVideoEnded(slidePkg.id)"
                      />
                    </div>
                  }
                  <div class="absolute inset-0 z-[5] bg-gradient-to-r from-slate-950/90 via-slate-950/40 to-transparent w-full md:w-3/5"></div>
                  <div class="absolute inset-0 z-[5] bg-gradient-to-t from-slate-950/95 via-slate-950/25 to-transparent"></div>
                </div>

                <!-- Slide Foreground Content with Staggered Fade + Slide-Up Reveal -->
                <div class="relative w-full px-6 sm:px-10 lg:px-14 h-full flex flex-col justify-end pb-16 sm:pb-20 lg:pb-24 z-10 pointer-events-none">
                  <div
                    [class]="idx === currentIndex() ? 'max-w-2xl lg:max-w-3xl space-y-4 pointer-events-auto opacity-100 translate-y-0 transition-all duration-700 delay-100 ease-out' : 'max-w-2xl lg:max-w-3xl space-y-4 pointer-events-none opacity-0 translate-y-4 transition-all duration-500 ease-out'">

                    <!-- Category & Source Badges (or Promotional / Luanti Blog Badge Pill) -->
                    @if (slidePkg._promo; as promo) {
                      <div class="flex items-center gap-2 flex-wrap">
                        <span
                          [class]="promo.id.startsWith('blog:')
                            ? 'px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider glass-badge-sky shadow-[0_0_16px_rgba(56,189,248,0.25)]'
                            : 'px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider glass-badge-amber shadow-[0_0_16px_rgba(245,158,11,0.25)]'">
                          {{ promo.badge_text || ('hero.promoted' | translate) }}
                        </span>
                      </div>
                    } @else {
                      <app-package-badges [package]="slidePkg">
                        <button
                          type="button"
                          (click)="$event.stopPropagation()"
                          [attr.tabindex]="idx === currentIndex() ? null : -1"
                          [appTooltip]="heroInfoTooltipKey() | translate"
                          [appTooltipMultiline]="true"
                          appTooltipPlacement="right"
                          aria-label="How this showcase is curated"
                          class="w-6 h-6 rounded-full glass-pill text-slate-300 hover:text-sky-300 hover:border-sky-400/50 flex items-center justify-center transition cursor-help">
                          <svg lucideInfo class="w-3.5 h-3.5"></svg>
                        </button>
                      </app-package-badges>
                    }

                    <!-- Title -->
                    <h2 class="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white drop-shadow-md">
                      @if (!slidePkg._promo) {
                        <a
                          [href]="getPackageUrl(slidePkg)"
                          (click)="onSlideTitleClick($event, slidePkg)"
                          [attr.tabindex]="idx === currentIndex() ? null : -1"
                          class="text-inherit hover:text-sky-300 transition-colors no-underline focus:outline-none">
                          {{ slidePkg.title }}
                        </a>
                      } @else {
                        {{ slidePkg.title }}
                      }
                    </h2>

                    <!-- Description -->
                    <p class="text-sm sm:text-base lg:text-lg text-slate-200 line-clamp-3 leading-relaxed drop-shadow max-w-2xl">
                      {{ slidePkg.short_desc }}
                    </p>

                    <!-- Stats & Meta (Organic Packages Only) -->
                    @if (!slidePkg._promo) {
                      <div class="flex items-center gap-3 sm:gap-4 text-xs text-slate-300 flex-wrap">
                        @if (slidePkg.score > 0) {
                          <div class="flex items-center gap-1 text-amber-400 font-bold">
                            <svg lucideStar class="w-4 h-4 fill-amber-400 text-amber-400" [style.fill]="'#fbbf24'" [color]="'#fbbf24'"></svg>
                            <span>{{ slidePkg.score }}</span>
                          </div>
                          <span>•</span>
                        }
                        <span>{{ slidePkg.downloads | compactNumber }} {{ 'hero.downloads' | translate | lowercase }}</span>
                        @if (slidePkg.license || slidePkg.media_license) {
                          <span>•</span>
                          <span class="text-slate-400 font-mono">License: {{ slidePkg.license || slidePkg.media_license }}</span>
                        }
                      </div>
                    }

                    <!-- Frosted Glass & High-Contrast CTA Buttons -->
                    @if (slidePkg._promo; as promo) {
                      <div class="flex items-center gap-3 pt-2 flex-wrap">
                        @if (promo.id.startsWith('blog:') || isInternalPromoUrl(promo.cta_url)) {
                          <button
                            type="button"
                            (click)="onPromoCtaClick(promo.cta_url, $event)"
                            [attr.tabindex]="idx === currentIndex() ? null : -1"
                            class="h-11 px-6 sm:px-7 rounded-xl glass-btn-primary text-white font-black text-xs sm:text-sm flex items-center gap-2.5 hover:scale-[1.03] transition-all whitespace-nowrap cursor-pointer">
                            <span>{{ promo.cta_label || ('hero.learnMore' | translate) }}</span>
                            <svg lucideChevronRight class="w-4 h-4 text-sky-300 flex-shrink-0"></svg>
                          </button>
                        } @else {
                          <a
                            [href]="promo.cta_url"
                            target="_blank"
                            rel="noopener noreferrer"
                            [attr.tabindex]="idx === currentIndex() ? null : -1"
                            class="h-11 px-6 sm:px-7 rounded-xl glass-btn-primary text-white font-black text-xs sm:text-sm flex items-center gap-2.5 hover:scale-[1.03] transition-all whitespace-nowrap cursor-pointer">
                            <span>{{ promo.cta_label || ('hero.learnMore' | translate) }}</span>
                            <svg lucideExternalLink class="w-4 h-4 text-sky-300 flex-shrink-0"></svg>
                          </a>
                        }

                        @if (promo.secondary_cta_label && promo.secondary_cta_url) {
                          @if (isInternalPromoUrl(promo.secondary_cta_url)) {
                            <button
                              type="button"
                              (click)="onPromoCtaClick(promo.secondary_cta_url, $event)"
                              [attr.tabindex]="idx === currentIndex() ? null : -1"
                              class="h-11 px-5 sm:px-6 rounded-xl glass-btn text-white font-bold text-xs sm:text-sm flex items-center gap-2.5 transition whitespace-nowrap cursor-pointer">
                              <span>{{ promo.secondary_cta_label }}</span>
                            </button>
                          } @else {
                            <a
                              [href]="promo.secondary_cta_url"
                              target="_blank"
                              rel="noopener noreferrer"
                              [attr.tabindex]="idx === currentIndex() ? null : -1"
                              class="h-11 px-5 sm:px-6 rounded-xl glass-btn text-white font-bold text-xs sm:text-sm flex items-center gap-2.5 transition whitespace-nowrap cursor-pointer">
                              <span>{{ promo.secondary_cta_label }}</span>
                              <svg lucideExternalLink class="w-4 h-4 text-sky-400 flex-shrink-0"></svg>
                            </a>
                          }
                        }
                      </div>
                    } @else {
                      <div class="flex items-center gap-3 pt-2 flex-wrap">
                        <!-- Primary Direct .zip Download Button with File Size -->
                        <button
                          type="button"
                          (click)="onDownload(slidePkg)"
                          [attr.tabindex]="idx === currentIndex() ? null : -1"
                          [appTooltip]="('card.quickInstall' | translate) + (slidePkg.file_size ? ' (' + slidePkg.file_size + ')' : '')"
                          class="h-11 px-6 sm:px-7 rounded-xl glass-btn-primary text-white font-black text-xs sm:text-sm flex items-center gap-2.5 hover:scale-[1.03] transition-all whitespace-nowrap cursor-pointer">
                          <svg lucideDownload class="w-5 h-5 text-sky-300 flex-shrink-0"></svg>
                          <span>{{ 'hero.downloadZip' | translate }}</span>
                          @if (slidePkg.file_size) {
                            <span class="text-slate-200 font-bold text-xs">({{ slidePkg.file_size }})</span>
                          }
                        </button>

                        <!-- Secondary Frosted Glass More Info Button -->
                        <button
                          type="button"
                          (click)="packageService.openPackageModal(slidePkg)"
                          [attr.tabindex]="idx === currentIndex() ? null : -1"
                          [appTooltip]="'hero.viewDetails' | translate"
                          class="h-11 px-5 sm:px-6 rounded-xl glass-btn text-white font-bold text-xs sm:text-sm flex items-center gap-2.5 transition whitespace-nowrap cursor-pointer">
                          <svg lucideInfo class="w-5 h-5 text-sky-400 flex-shrink-0"></svg>
                          <span>{{ 'hero.viewDetails' | translate }}</span>
                        </button>

                        @if (getSlideGitUrl(slidePkg); as slideExternalUrl) {
                          <a
                            data-testid="hero-slide-external-link"
                            [href]="slideExternalUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            [attr.tabindex]="idx === currentIndex() ? null : -1"
                            [appTooltip]="(hasSlideGitRepo(slidePkg) ? 'hero.viewGit' : 'modal.viewOnContentDb') | translate"
                            class="h-11 w-11 rounded-xl glass-btn hover:text-white flex items-center justify-center transition cursor-pointer"
                            [class.text-amber-300]="hasSlideGitRepo(slidePkg)"
                            [class.text-emerald-300]="!hasSlideGitRepo(slidePkg)"
                            [attr.aria-label]="(hasSlideGitRepo(slidePkg) ? 'hero.viewGit' : 'modal.viewOnContentDb') | translate">
                            @if (hasSlideGitRepo(slidePkg)) {
                              <svg lucideGitBranch class="w-5 h-5"></svg>
                            } @else {
                              <svg lucideGlobe class="w-5 h-5"></svg>
                            }
                          </a>
                        }
                      </div>
                    }

                  </div>
                </div>

              </div>
            }
          </div>

          <!-- Carousel Navigation & Video Controls -->
          <div class="absolute bottom-5 right-6 sm:right-8 z-40 pointer-events-auto flex items-center gap-2">
            @if (hasPlayableVideo(pkg)) {
              @if (isHeroVideoEnvironmentAllowed()) {
                <button
                  type="button"
                  data-testid="hero-video-play-pause"
                  (click)="toggleHeroVideoPlayPause($event)"
                  [appTooltip]="(isHeroVideoUserPaused() ? 'card.playVideo' : 'card.pauseVideo') | translate"
                  [attr.aria-label]="(isHeroVideoUserPaused() ? 'card.playVideo' : 'card.pauseVideo') | translate"
                  [attr.aria-pressed]="!isHeroVideoUserPaused()"
                  class="p-2.5 rounded-xl glass-btn text-slate-100 hover:text-white transition hover:scale-105 active:scale-95 cursor-pointer">
                  @if (isHeroVideoUserPaused()) {
                    <svg lucidePlay class="w-4 h-4 text-sky-400"></svg>
                  } @else {
                    <svg lucidePause class="w-4 h-4"></svg>
                  }
                </button>

                <button
                  type="button"
                  data-testid="hero-video-mute"
                  (click)="toggleHeroVideoMute($event)"
                  [appTooltip]="(isHeroVideoMuted() ? 'card.unmuteVideo' : 'card.muteVideo') | translate"
                  [attr.aria-label]="(isHeroVideoMuted() ? 'card.unmuteVideo' : 'card.muteVideo') | translate"
                  [attr.aria-pressed]="!isHeroVideoMuted()"
                  class="p-2.5 rounded-xl glass-btn text-slate-100 hover:text-white transition hover:scale-105 active:scale-95 cursor-pointer">
                  @if (isHeroVideoMuted()) {
                    <svg lucideVolumeX class="w-4 h-4 text-slate-300"></svg>
                  } @else {
                    <svg lucideVolume2 class="w-4 h-4 text-sky-400"></svg>
                  }
                </button>
              }

              <button
                type="button"
                data-testid="hero-video-enlarge"
                (click)="enlargeHeroVideo($event)"
                [appTooltip]="'card.enlargeVideo' | translate"
                [attr.aria-label]="'card.enlargeVideo' | translate"
                class="p-2.5 rounded-xl glass-btn text-slate-100 hover:text-sky-300 transition hover:scale-105 active:scale-95 cursor-pointer">
                <svg lucideMaximize2 class="w-4 h-4"></svg>
              </button>

              <span aria-hidden="true" class="w-px h-5 bg-white/15 mx-0.5"></span>
            }

            <button
              type="button"
              (click)="prev($event)"
              [appTooltip]="'hero.prevSlide' | translate"
              aria-label="Previous slide"
              class="p-2.5 rounded-xl glass-btn text-slate-200 hover:text-white transition hover:scale-105 active:scale-95 cursor-pointer">
              <svg lucideChevronLeft class="w-4 h-4"></svg>
            </button>

            <button
              type="button"
              (click)="next($event)"
              [appTooltip]="'hero.nextSlide' | translate"
              aria-label="Next slide"
              class="p-2.5 rounded-xl glass-btn text-slate-200 hover:text-white transition hover:scale-105 active:scale-95 cursor-pointer">
              <svg lucideChevronRight class="w-4 h-4"></svg>
            </button>
          </div>

          <!-- Slide Indicators / Frosted Pill Dock (WCAG 2.2 AA 24x24px Hit Targets) -->
          <div class="absolute bottom-5 left-1/2 -translate-x-1/2 z-40 pointer-events-auto hidden md:flex items-center gap-1 px-2.5 py-0.5 rounded-full glass-pill">
            @for (item of showcase(); track item.id; let idx = $index) {
              <button
                type="button"
                (click)="goTo(idx, $event)"
                [appTooltip]="item.title"
                [attr.aria-label]="'Go to slide ' + (idx + 1) + ': ' + item.title"
                class="min-w-6 min-h-6 flex items-center justify-center cursor-pointer group focus:outline-none">
                <span
                  class="h-2 rounded-full transition-all duration-500 ease-out overflow-hidden block"
                  [class.w-8]="idx === currentIndex()"
                  [class.bg-sky-400]="idx === currentIndex()"
                  [class.shadow-\[0_0_8px_rgba\(56\,189\,248\,0\.6\)\]]="idx === currentIndex()"
                  [class.w-2.5]="idx !== currentIndex()"
                  [class.bg-white/35]="idx !== currentIndex()"
                  [class.group-hover:bg-white/60]="idx !== currentIndex()">
                </span>
              </button>
            }
          </div>

        } @else {
          <!-- Professional 16:9 Hero Billboard Skeleton Preloader Overlay -->
          <div class="relative z-10 w-full h-full" aria-busy="true">
            <div class="absolute inset-0 skeleton-shimmer opacity-30"></div>
            <div class="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/60 to-transparent"></div>

            <div class="relative w-full px-6 sm:px-10 lg:px-14 h-full flex flex-col justify-end pb-16 sm:pb-20 lg:pb-24 z-10">
              <div class="max-w-2xl space-y-4">
                <div class="flex items-center gap-2">
                  <div class="h-5 w-14 rounded-md skeleton-shimmer"></div>
                  <div class="h-5 w-24 rounded-md skeleton-shimmer"></div>
                </div>
                <div class="h-10 sm:h-14 w-3/4 sm:w-2/3 rounded-2xl skeleton-shimmer"></div>
                <div class="space-y-2">
                  <div class="h-4 w-full rounded-lg skeleton-shimmer"></div>
                  <div class="h-4 w-5/6 rounded-lg skeleton-shimmer"></div>
                </div>
                <div class="flex items-center gap-3 pt-1">
                  <div class="h-4 w-16 rounded-md skeleton-shimmer"></div>
                  <div class="h-4 w-28 rounded-md skeleton-shimmer"></div>
                </div>
                <div class="flex items-center gap-3 pt-2">
                  <div class="h-11 w-44 rounded-xl skeleton-shimmer border border-white/15"></div>
                  <div class="h-11 w-36 rounded-xl skeleton-shimmer border border-white/10"></div>
                  <div class="h-11 w-11 rounded-xl skeleton-shimmer border border-white/10"></div>
                </div>
              </div>
            </div>
          </div>
        }
        </div>
      </div>
    </div>
  `
})
export class HeroBillboardComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly packageService = inject(PackageService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router, { optional: true });
  private readonly sanitizer = inject(DomSanitizer);
  private readonly ngZone = inject(NgZone);

  readonly heroCarouselRef = viewChild<ElementRef<HTMLElement>>('heroCarouselEl');
  readonly glowCanvasARef = viewChild<ElementRef<HTMLCanvasElement>>('glowCanvasA');
  readonly glowCanvasBRef = viewChild<ElementRef<HTMLCanvasElement>>('glowCanvasB');
  readonly slideImgRefs = viewChildren<ElementRef<HTMLImageElement>>('slideImg');
  readonly heroVideoPlayers = viewChildren(PreviewVideoPlayerComponent);

  readonly showcase = this.packageService.heroShowcasePackages;
  readonly heroInfoTooltipKey = computed<string>(() => {
    switch (this.packageService.activeCategoryHub()) {
      case 'game':
        return 'carousel.infoHeroGames';
      case 'mod':
        return 'carousel.infoHeroMods';
      case 'txp':
        return 'carousel.infoHeroTextures';
      case 'git':
        return 'carousel.infoHeroGit';
      default:
        return 'carousel.infoHero';
    }
  });
  readonly currentIndex = signal<number>(0);
  readonly isPaused = signal<boolean>(false);
  readonly activeGlowBuffer = signal<0 | 1>(0);

  readonly isDesktopOrTablet = signal<boolean>(this.readMediaQueryMatch('(min-width: 768px)'));
  readonly prefersReducedMotion = signal<boolean>(this.readMediaQueryMatch('(prefers-reduced-motion: reduce)'));
  readonly isSaveData = signal<boolean>(this.readSaveDataFlag());
  readonly isHeroInViewport = signal<boolean>(true);
  readonly isDocumentVisible = signal<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );

  readonly hasBlockingOverlay = computed<boolean>(() =>
    Boolean(
      this.packageService.activeVideoTheater() ||
      this.packageService.activePackage() ||
      this.packageService.activeBlogArticle() ||
      this.packageService.activeAuthorUsername() ||
      this.packageService.isSubmitModalOpen() ||
      this.packageService.isSetupModalOpen() ||
      this.packageService.isLegalModalOpen() ||
      this.authService.isAuthModalOpen() ||
      this.authService.isProfileDrawerOpen()
    )
  );

  readonly isHeroVideoEnvironmentAllowed = computed<boolean>(
    () => this.isDesktopOrTablet() && !this.prefersReducedMotion() && !this.isSaveData()
  );

  readonly isExternallyPaused = computed<boolean>(
    () =>
      !this.isHeroInViewport() ||
      !this.isDocumentVisible() ||
      this.hasBlockingOverlay() ||
      Boolean(this.packageService.activeHoverVideoPackageId())
  );

  readonly mountedSlideIds = signal<string[]>([]);
  readonly activatedSlideId = signal<string | null>(null);
  readonly isHeroVideoMuted = signal<boolean>(true);
  readonly isHeroVideoUserPaused = signal<boolean>(false);

  readonly currentPkg = computed<LuantiPackage | null>(() => {
    const list = this.showcase();
    if (list.length === 0) return null;
    const idx = this.currentIndex() % list.length;
    return list[idx];
  });

  readonly isAutoSlidePausedByUnmutedVideo = computed<boolean>(
    () =>
      !this.isHeroVideoMuted() &&
      this.hasPlayableVideo(this.currentPkg()) &&
      !this.isHeroVideoUserPaused() &&
      this.isHeroVideoEnvironmentAllowed()
  );

  private activeSlidePkgId: string | null = null;
  private lastCategoryHub: CategoryHubContext = this.packageService.activeCategoryHub();
  private seenPromoIds = new Set<string>();
  private autoSlideTimer: ReturnType<typeof setTimeout> | null = null;
  private videoActivationTimer: ReturnType<typeof setTimeout> | null = null;
  private touchStartX = 0;
  private lastTouchTime = 0;
  private lastGlowSrc = '';
  private isDestroyed = false;

  private lastHandledSlidePkg: LuantiPackage | null = null;
  private lastHandledSlideId: string | null = null;
  private lastHandledSlideVideoUrl: string | null = null;
  private lastHandledEnvAllowed = false;
  private readonly slideResumeSeconds = new Map<string, number>();
  private readonly slideDurations = new Map<string, number>();
  private readonly tier2ActivatedAtMs = new Map<string, number>();
  private readonly slideMountStartSeconds = new Map<string, number>();
  private readonly slideEmbedCache = new Map<string, TrustedPreviewVideoEmbed | null>();

  private viewportObserver: IntersectionObserver | null = null;
  private desktopMql: MediaQueryList | null = null;
  private reducedMotionMql: MediaQueryList | null = null;
  private readonly boundDesktopMqlHandler = (e: MediaQueryListEvent) => {
    this.ngZone.run(() => this.isDesktopOrTablet.set(e.matches));
  };
  private readonly boundReducedMotionMqlHandler = (e: MediaQueryListEvent) => {
    this.ngZone.run(() => this.prefersReducedMotion.set(e.matches));
  };
  private readonly boundVisibilityHandler = () => {
    if (typeof document === 'undefined') return;
    this.ngZone.run(() => this.isDocumentVisible.set(document.visibilityState !== 'hidden'));
  };

  constructor() {
    effect(() => {
      const category = this.packageService.activeCategoryHub();
      const list = this.showcase();
      if (category !== this.lastCategoryHub) {
        this.lastCategoryHub = category;
        this.activeSlidePkgId = list[0]?.id || null;
        this.currentIndex.set(0);
        this.lastGlowSrc = '';
        this.isHeroVideoMuted.set(true);
        this.isHeroVideoUserPaused.set(false);
        this.clearAllMountedVideos();
        this.lastHandledSlidePkg = null;
        this.lastHandledSlideId = null;
        this.lastHandledSlideVideoUrl = null;
        this.restartAutoSlide();
        return;
      }
      if (list.length === 0) {
        this.activeSlidePkgId = null;
        return;
      }
      const firstSlide = list[0];
      if (firstSlide?._promo && !this.seenPromoIds.has(firstSlide.id)) {
        for (const item of list) {
          if (item._promo) this.seenPromoIds.add(item.id);
        }
        this.activeSlidePkgId = firstSlide.id;
        if (this.currentIndex() !== 0) {
          this.currentIndex.set(0);
        }
        return;
      }
      for (const item of list) {
        if (item._promo) this.seenPromoIds.add(item.id);
      }
      if (this.activeSlidePkgId) {
        const foundIdx = list.findIndex(p => p.id.toLowerCase() === this.activeSlidePkgId!.toLowerCase());
        if (foundIdx >= 0 && foundIdx !== this.currentIndex()) {
          this.currentIndex.set(foundIdx);
          return;
        }
      }
      const safeIdx = this.currentIndex() % list.length;
      if (safeIdx !== this.currentIndex()) {
        this.currentIndex.set(safeIdx);
      }
      this.activeSlidePkgId = list[safeIdx]?.id || null;
    });

    effect(() => {
      // Track active slide index and showcase list to synchronize the 32x18 ambient backlight canvas
      this.currentIndex();
      this.showcase();
      queueMicrotask(() => this.syncActiveSlideGlow());
    });

    effect(() => {
      const list = this.showcase();
      const activePkg = this.currentPkg();
      const envAllowed = this.isHeroVideoEnvironmentAllowed();
      queueMicrotask(() => {
        if (this.isDestroyed) return;
        this.pruneRemovedSlides(list);
        if (activePkg && !activePkg._promo && !activePkg.video_url) {
          this.packageService.ensureHeroSlideVideoHydrated(activePkg);
        }
        if (!envAllowed) {
          this.clearAllMountedVideos();
          this.lastHandledEnvAllowed = false;
          this.lastHandledSlidePkg = activePkg;
          this.lastHandledSlideId = activePkg?.id ?? null;
          this.lastHandledSlideVideoUrl = activePkg?.video_url ?? null;
          return;
        }
        const isInitial = this.lastHandledSlideId === null;
        const slideChanged = (activePkg?.id ?? null) !== this.lastHandledSlideId;
        const envJustEnabled = !this.lastHandledEnvAllowed && envAllowed;
        const nextVideoUrl = activePkg?.video_url ?? null;
        const videoUrlChanged = nextVideoUrl !== this.lastHandledSlideVideoUrl;
        if (slideChanged || envJustEnabled || videoUrlChanged) {
          this.onSlideSelectionChanged(activePkg, isInitial);
          if (envJustEnabled && activePkg?.video_url && !isInitial) {
            this.restartAutoSlide();
          }
        }
      });
    });
  }

  private readMediaQueryMatch(query: string): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return Boolean(window.matchMedia(query)?.matches);
  }

  private readSaveDataFlag(): boolean {
    if (typeof navigator === 'undefined') return false;
    const conn = (navigator as any).connection;
    if (!conn) return false;
    return Boolean(conn.saveData) || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
  }

  ngAfterViewInit(): void {
    this.syncActiveSlideGlow();
    this.setupViewportObserver();
  }

  onSlideImageLoad(event: Event, idx: number): void {
    if (idx === this.currentIndex()) {
      this.paintGlowFromImage(event.target as HTMLImageElement | null);
    }
  }

  syncActiveSlideGlow(): void {
    const slides = this.slideImgRefs();
    const activeIdx = this.currentIndex();
    const activeSlideImg = slides[activeIdx]?.nativeElement;
    if (activeSlideImg) {
      this.paintGlowFromImage(activeSlideImg);
    }
  }

  paintGlowFromImage(img: HTMLImageElement | null | undefined): boolean {
    if (!img || !img.complete || img.naturalWidth === 0) return false;
    const src = img.currentSrc || img.src || '';
    if (!src || src === this.lastGlowSrc) return false;
    const isFirstPaint = this.lastGlowSrc === '';
    const targetBuffer: 0 | 1 = isFirstPaint ? 0 : (this.activeGlowBuffer() === 0 ? 1 : 0);
    const canvas = targetBuffer === 0
      ? this.glowCanvasARef()?.nativeElement
      : this.glowCanvasBRef()?.nativeElement;
    if (!canvas || typeof canvas.getContext !== 'function') return false;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      this.lastGlowSrc = src;
      this.activeGlowBuffer.set(targetBuffer);
      return true;
    } catch {
      return false;
    }
  }

  isInternalPromoUrl(url?: string | null): boolean {
    const raw = (url || '').trim();
    if (!raw) return false;
    if (raw.startsWith('/') && !raw.startsWith('//')) return true;
    if (typeof window !== 'undefined' && (raw.startsWith('https://') || raw.startsWith('http://'))) {
      try {
        const parsed = new URL(raw);
        return parsed.origin === window.location.origin;
      } catch {
        return false;
      }
    }
    return false;
  }

  getSlideBanner(pkg: LuantiPackage): string {
    if (pkg?._promo?.banner_url) {
      return pkg._promo.banner_url;
    }
    const preferredGit = this.packageService.isGitScreenshotUrl(pkg?.banner)
      ? pkg.banner
      : (this.packageService.isGitScreenshotUrl(pkg?.thumbnail) ? pkg.thumbnail : undefined);
    return (
      selectSharpPackageBanner(preferredGit, pkg?.screenshots, pkg?.banner, pkg?.thumbnail) ||
      pkg?.banner ||
      pkg?.thumbnail ||
      'logo.svg'
    );
  }

  onPromoCtaClick(url?: string | null, event?: Event): void {
    if (event) event.stopPropagation();
    const raw = (url || '').trim();
    const activePromo = this.currentPkg()?._promo;
    const activePromoId = activePromo?.id || '';
    if (raw === '/blog/latest' || activePromoId.startsWith('blog:')) {
      const current = this.currentPkg();
      const slideBanner = activePromo?.banner_url || (current ? this.getSlideBanner(current) : undefined);
      this.packageService.openBlogArticleModal(undefined, slideBanner);
      return;
    }
    navigateSafePromoUrl(raw, this.router);
  }

  ngOnInit(): void {
    this.attachEnvironmentListeners();
    this.startAutoSlide();
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.stopAutoSlide();
    this.clearVideoActivationTimer();
    this.detachEnvironmentListeners();
    if (this.viewportObserver) {
      this.viewportObserver.disconnect();
      this.viewportObserver = null;
    }
  }

  private attachEnvironmentListeners(): void {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.desktopMql = window.matchMedia('(min-width: 768px)');
      if (this.desktopMql) {
        this.isDesktopOrTablet.set(Boolean(this.desktopMql.matches));
        if (typeof this.desktopMql.addEventListener === 'function') {
          this.desktopMql.addEventListener('change', this.boundDesktopMqlHandler);
        }
      }

      this.reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (this.reducedMotionMql) {
        this.prefersReducedMotion.set(Boolean(this.reducedMotionMql.matches));
        if (typeof this.reducedMotionMql.addEventListener === 'function') {
          this.reducedMotionMql.addEventListener('change', this.boundReducedMotionMqlHandler);
        }
      }
    }

    if (typeof document !== 'undefined') {
      this.isDocumentVisible.set(document.visibilityState !== 'hidden');
      this.ngZone.runOutsideAngular(() => {
        document.addEventListener('visibilitychange', this.boundVisibilityHandler);
      });
    }
  }

  private detachEnvironmentListeners(): void {
    if (this.desktopMql && typeof this.desktopMql.removeEventListener === 'function') {
      this.desktopMql.removeEventListener('change', this.boundDesktopMqlHandler);
    }
    this.desktopMql = null;
    if (this.reducedMotionMql && typeof this.reducedMotionMql.removeEventListener === 'function') {
      this.reducedMotionMql.removeEventListener('change', this.boundReducedMotionMqlHandler);
    }
    this.reducedMotionMql = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
  }

  private setupViewportObserver(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    const hostEl = this.heroCarouselRef()?.nativeElement;
    if (!hostEl) return;
    this.viewportObserver = new IntersectionObserver(
      entries => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
        if (this.isHeroInViewport() !== visible) {
          this.ngZone.run(() => this.isHeroInViewport.set(visible));
        }
      },
      { threshold: [0, 0.35] }
    );
    this.viewportObserver.observe(hostEl);
  }

  hasPlayableVideo(pkg?: LuantiPackage | null): boolean {
    return Boolean(pkg?.video_url && getVideoEmbedProvider(pkg.video_url) !== null);
  }

  isTier1Provider(url?: string): boolean {
    const provider = getVideoEmbedProvider(url);
    return provider === 'direct' || provider === 'youtube' || provider === 'vimeo';
  }

  isSlideVideoMounted(pkgId: string): boolean {
    return this.mountedSlideIds().includes(pkgId);
  }

  isSlideVideoPlaying(slidePkg: LuantiPackage, idx: number): boolean {
    return (
      idx === this.currentIndex() &&
      this.isHeroVideoEnvironmentAllowed() &&
      this.activatedSlideId() === slidePkg.id &&
      !this.isHeroVideoUserPaused() &&
      !this.isExternallyPaused()
    );
  }

  getSlideSafeEmbedUrl(slidePkg: LuantiPackage): SafeResourceUrl | null {
    return this.slideEmbedCache.get(slidePkg.id)?.safeUrl ?? null;
  }

  getSlideEmbedOrigin(slidePkg: LuantiPackage): string | null {
    return this.slideEmbedCache.get(slidePkg.id)?.origin ?? null;
  }

  getSlideMountStartSeconds(pkgId: string): number {
    return this.slideMountStartSeconds.get(pkgId) ?? 0;
  }

  getSlideStartSeconds(pkgId: string): number {
    const saved = this.slideResumeSeconds.get(pkgId) ?? 0;
    if (!Number.isFinite(saved) || saved <= 0) return 0;
    const duration = this.slideDurations.get(pkgId);
    if (duration && Number.isFinite(duration) && duration > 4 && saved >= duration - 2) {
      this.slideResumeSeconds.set(pkgId, 0);
      return 0;
    }
    return Math.floor(saved);
  }

  onHeroVideoTimeChange(pkgId: string, sec: number): void {
    if (Number.isFinite(sec) && sec >= 0) {
      this.slideResumeSeconds.set(pkgId, sec);
    }
  }

  onHeroVideoDurationChange(pkgId: string, dur: number): void {
    if (Number.isFinite(dur) && dur > 0) {
      this.slideDurations.set(pkgId, dur);
    }
  }

  onHeroVideoEnded(pkgId: string): void {
    this.slideResumeSeconds.set(pkgId, 0);
    if (this.tier2ActivatedAtMs.has(pkgId)) {
      this.tier2ActivatedAtMs.set(pkgId, Date.now());
    }
  }

  toggleHeroVideoPlayPause(event: Event): void {
    event.stopPropagation();
    const pkg = this.currentPkg();
    if (!pkg?.video_url) return;
    const nextPaused = !this.isHeroVideoUserPaused();
    this.isHeroVideoUserPaused.set(nextPaused);
    if (!nextPaused && this.isHeroVideoEnvironmentAllowed() && this.activatedSlideId() !== pkg.id) {
      this.clearVideoActivationTimer();
      this.activateSlideVideo(pkg);
    }
  }

  toggleHeroVideoMute(event: Event): void {
    event.stopPropagation();
    const pkg = this.currentPkg();
    if (!pkg?.video_url) return;
    const nextMuted = !this.isHeroVideoMuted();
    this.isHeroVideoMuted.set(nextMuted);
    if (!nextMuted) {
      if (this.isHeroVideoUserPaused()) {
        this.isHeroVideoUserPaused.set(false);
      }
      if (this.isHeroVideoEnvironmentAllowed() && this.activatedSlideId() !== pkg.id) {
        this.clearVideoActivationTimer();
        this.activateSlideVideo(pkg);
      }
    } else {
      this.restartAutoSlide();
    }
  }

  enlargeHeroVideo(event: Event): void {
    event.stopPropagation();
    const pkg = this.currentPkg();
    if (!pkg?.video_url) return;
    const activePlayer = this.heroVideoPlayers().find(p => p.videoUrl() === pkg.video_url);
    const liveSec = activePlayer?.getCurrentSeconds() ?? 0;
    const savedSec = this.slideResumeSeconds.get(pkg.id) ?? 0;
    const rawSec = liveSec > 0 ? liveSec : savedSec;
    const startSec = Number.isFinite(rawSec) && rawSec > 0 ? Math.floor(rawSec) : 0;
    this.packageService.openVideoTheater(pkg, startSec);
  }

  private clearVideoActivationTimer(): void {
    if (this.videoActivationTimer) {
      clearTimeout(this.videoActivationTimer);
      this.videoActivationTimer = null;
    }
  }

  private clearAllMountedVideos(): void {
    this.clearVideoActivationTimer();
    this.activatedSlideId.set(null);
    if (this.mountedSlideIds().length > 0) {
      this.mountedSlideIds.set([]);
    }
    this.slideEmbedCache.clear();
    this.slideMountStartSeconds.clear();
    this.tier2ActivatedAtMs.clear();
  }

  private unmountSlide(pkgId: string): void {
    this.mountedSlideIds.update(curr => curr.filter(id => id !== pkgId));
    this.slideEmbedCache.delete(pkgId);
    this.slideMountStartSeconds.delete(pkgId);
    this.tier2ActivatedAtMs.delete(pkgId);
  }

  private pruneRemovedSlides(list: LuantiPackage[]): void {
    const validIds = new Set(list.map(p => p.id));
    const currentMounted = this.mountedSlideIds();
    const filtered = currentMounted.filter(id => validIds.has(id));
    if (filtered.length !== currentMounted.length) {
      for (const id of currentMounted) {
        if (!validIds.has(id)) {
          this.slideEmbedCache.delete(id);
          this.slideMountStartSeconds.delete(id);
          this.tier2ActivatedAtMs.delete(id);
        }
      }
      this.mountedSlideIds.set(filtered);
    }
    const activeId = this.activatedSlideId();
    if (activeId && !validIds.has(activeId)) {
      this.activatedSlideId.set(null);
    }
  }

  getActiveSlideAutoAdvanceMs(): number {
    return this.hasPlayableVideo(this.currentPkg()) && this.isHeroVideoEnvironmentAllowed()
      ? HERO_VIDEO_SLIDE_DURATION_MS
      : HERO_SLIDE_DURATION_MS;
  }

  private onSlideSelectionChanged(nextPkg: LuantiPackage | null, isInitial: boolean): void {
    const prevPkg = this.lastHandledSlidePkg;
    const prevVideoUrl = this.lastHandledSlideVideoUrl;
    const nextId = nextPkg?.id ?? null;
    const nextVideoUrl = nextPkg?.video_url ?? null;

    if (prevPkg && prevPkg.id !== nextId) {
      if (this.activatedSlideId() === prevPkg.id && !this.isTier1Provider(prevPkg.video_url)) {
        const startedAt = this.tier2ActivatedAtMs.get(prevPkg.id);
        if (startedAt && !this.isHeroVideoUserPaused() && !this.isExternallyPaused()) {
          const elapsedSec = Math.max(0, (Date.now() - startedAt) / 1000);
          const prevSaved = this.slideResumeSeconds.get(prevPkg.id) ?? 0;
          this.slideResumeSeconds.set(prevPkg.id, prevSaved + elapsedSec);
        }
        this.unmountSlide(prevPkg.id);
      }

      this.isHeroVideoMuted.set(true);
      this.isHeroVideoUserPaused.set(false);
      this.clearVideoActivationTimer();
      this.activatedSlideId.set(null);
    } else if (prevPkg && prevPkg.id === nextId && prevVideoUrl && !nextVideoUrl) {
      this.clearVideoActivationTimer();
      this.activatedSlideId.set(null);
      this.unmountSlide(nextPkg!.id);
    }

    const sameSlideGainedVideo = Boolean(
      prevPkg && prevPkg.id === nextId && !prevVideoUrl && Boolean(nextVideoUrl)
    );

    this.lastHandledSlidePkg = nextPkg;
    this.lastHandledSlideId = nextId;
    this.lastHandledSlideVideoUrl = nextVideoUrl;
    this.lastHandledEnvAllowed = this.isHeroVideoEnvironmentAllowed();

    if (!this.isHeroVideoEnvironmentAllowed()) {
      return;
    }

    if ((isInitial && Boolean(nextVideoUrl)) || sameSlideGainedVideo) {
      this.restartAutoSlide();
    }

    const list = this.showcase();
    if (nextPkg?.video_url) {
      this.packageService.warmUpVideoPreview(nextPkg.video_url, nextPkg.video_thumbnail_url, false);
    }
    if (list.length > 1) {
      const lookaheadPkg = list[(this.currentIndex() + 1) % list.length];
      if (lookaheadPkg?.video_url) {
        this.packageService.warmUpVideoPreview(lookaheadPkg.video_url, lookaheadPkg.video_thumbnail_url, false);
      }
    }

    if (!this.hasPlayableVideo(nextPkg) || !nextPkg?.video_url) {
      return;
    }

    this.clearVideoActivationTimer();
    const delayMs = isInitial ? HERO_INITIAL_VIDEO_DELAY_MS : HERO_SLIDE_SETTLE_DELAY_MS;
    this.videoActivationTimer = setTimeout(() => {
      this.videoActivationTimer = null;
      if (this.isDestroyed || this.currentPkg()?.id !== nextPkg.id || !this.isHeroVideoEnvironmentAllowed()) {
        return;
      }
      this.activateSlideVideo(nextPkg);
    }, delayMs);
  }

  private activateSlideVideo(pkg: LuantiPackage): void {
    if (!this.hasPlayableVideo(pkg) || !pkg.video_url || !this.isHeroVideoEnvironmentAllowed()) return;
    const startSec = this.getSlideStartSeconds(pkg.id);
    const isDirect = this.packageService.isDirectVideoUrl(pkg.video_url);

    let trusted: TrustedPreviewVideoEmbed | null = null;
    if (!this.slideEmbedCache.has(pkg.id)) {
      trusted = isDirect
        ? null
        : buildTrustedPreviewVideoEmbed(this.sanitizer, this.packageService, pkg.video_url, startSec);
      if (!isDirect && !trusted) {
        return;
      }
      this.slideMountStartSeconds.set(pkg.id, startSec);
      this.slideEmbedCache.set(pkg.id, trusted);
    }

    this.mountedSlideIds.update(curr => {
      const withoutTarget = curr.filter(id => id !== pkg.id);
      const next = [...withoutTarget, pkg.id];
      while (next.length > HERO_MAX_WARM_PLAYERS) {
        const evictedId = next.shift();
        if (evictedId) {
          this.slideEmbedCache.delete(evictedId);
          this.slideMountStartSeconds.delete(evictedId);
          this.tier2ActivatedAtMs.delete(evictedId);
        }
      }
      return next;
    });

    if (!this.isTier1Provider(pkg.video_url)) {
      this.tier2ActivatedAtMs.set(pkg.id, Date.now());
    }
    this.activatedSlideId.set(pkg.id);
  }

  private startAutoSlide(): void {
    if (typeof window === 'undefined' || this.isDestroyed) return;
    this.stopAutoSlide();
    const delayMs = this.getActiveSlideAutoAdvanceMs();
    this.ngZone.runOutsideAngular(() => {
      this.autoSlideTimer = setTimeout(() => {
        this.autoSlideTimer = null;
        if (this.isDestroyed) return;
        if (
          !this.isPaused() &&
          !this.isAutoSlidePausedByUnmutedVideo() &&
          !this.hasBlockingOverlay() &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible'
        ) {
          this.ngZone.run(() => this.next());
        } else {
          this.startAutoSlide();
        }
      }, delayMs);
    });
  }

  private stopAutoSlide(): void {
    if (this.autoSlideTimer) {
      clearTimeout(this.autoSlideTimer);
      this.autoSlideTimer = null;
    }
  }

  next(event?: Event): void {
    if (event) event.stopPropagation();
    this.packageService.refreshPromoClock();
    const list = this.showcase();
    const total = list.length;
    if (total <= 1) return;
    const nextIdx = (this.currentIndex() + 1) % total;
    this.activeSlidePkgId = list[nextIdx]?.id || null;
    this.currentIndex.set(nextIdx);
    this.onSlideSelectionChanged(this.currentPkg(), false);
    this.restartAutoSlide();
  }

  prev(event?: Event): void {
    if (event) event.stopPropagation();
    this.packageService.refreshPromoClock();
    const list = this.showcase();
    const total = list.length;
    if (total <= 1) return;
    const prevIdx = (this.currentIndex() - 1 + total) % total;
    this.activeSlidePkgId = list[prevIdx]?.id || null;
    this.currentIndex.set(prevIdx);
    this.onSlideSelectionChanged(this.currentPkg(), false);
    this.restartAutoSlide();
  }

  onDownload(pkg: LuantiPackage): void {
    this.packageService.downloadPackage(pkg);
  }

  hasSlideGitRepo(pkg: LuantiPackage): boolean {
    const normalized = this.packageService.normalizeGitRepoUrl(pkg?.repo_url);
    return Boolean(normalized && pkg?.git_repo_status !== 'broken_404');
  }

  getSlideGitUrl(pkg: LuantiPackage): string {
    const normalized = this.packageService.normalizeGitRepoUrl(pkg?.repo_url);
    if (normalized && pkg?.git_repo_status !== 'broken_404') {
      return normalized;
    }
    if (!hasComplementaryContentDbSource(pkg)) {
      return '';
    }
    const cdbAuthor = String(pkg.contentdb_author || pkg.author || '').trim();
    const cdbName = String(pkg.contentdb_name || pkg.name || '').trim();
    if (!cdbAuthor || !cdbName) return '';
    return `https://content.luanti.org/packages/${encodeURIComponent(cdbAuthor)}/${encodeURIComponent(cdbName)}/`;
  }

  getPackageUrl(pkg: LuantiPackage): string {
    return `/package/${encodeURIComponent(pkg?.author || '')}/${encodeURIComponent(pkg?.name || '')}`;
  }

  onSlideTitleClick(event: MouseEvent, pkg: LuantiPackage): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.packageService.openPackageModal(pkg);
  }

  goTo(index: number, event?: Event): void {
    if (event) event.stopPropagation();
    const list = this.showcase();
    if (index >= 0 && index < list.length) {
      this.activeSlidePkgId = list[index]?.id || null;
    }
    this.currentIndex.set(index);
    this.onSlideSelectionChanged(this.currentPkg(), false);
    this.restartAutoSlide();
  }

  private restartAutoSlide(): void {
    this.startAutoSlide();
  }

  onMouseEnter(): void {
    if (Date.now() - this.lastTouchTime < 800) return;
    this.isPaused.set(true);
  }

  onMouseLeave(): void {
    if (Date.now() - this.lastTouchTime < 800) return;
    this.isPaused.set(false);
    this.startAutoSlide();
  }

  onTouchStart(e: TouchEvent): void {
    this.lastTouchTime = Date.now();
    this.touchStartX = e.changedTouches[0]?.screenX ?? 0;
    this.isPaused.set(true);
  }

  onTouchEnd(e: TouchEvent): void {
    this.lastTouchTime = Date.now();
    const touchEndX = e.changedTouches[0]?.screenX ?? this.touchStartX;
    const diff = touchEndX - this.touchStartX;
    this.isPaused.set(false);
    if (Math.abs(diff) > 40) {
      if (diff > 0) {
        this.prev();
      } else {
        this.next();
      }
    } else {
      this.startAutoSlide();
    }
  }
}

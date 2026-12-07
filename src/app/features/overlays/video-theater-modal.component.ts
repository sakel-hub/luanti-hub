import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { SafeResourceUrl } from '@angular/platform-browser';
import { LuantiPackage } from '../../core/models/package.model';
import { PackageService } from '../../core/services/package.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { LucideDownload, LucideInfo, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-video-theater-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe,
    ImgFallbackDirective,
    OverlayFocusDirective,
    LucideDownload,
    LucideInfo,
    LucideX
  ],
  template: `
    @let activeTheater = theater();
    <div
      (click)="packageService.closeVideoTheater()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-theater-title"
      class="z-[60] flex items-center justify-center p-3 sm:p-6 overflow-y-auto luanti-modal-backdrop">
      <div
        appOverlayFocus
        (click)="$event.stopPropagation()"
        class="w-full max-w-5xl glass-modal rounded-3xl p-3 sm:p-5 space-y-3 sm:space-y-4 luanti-dialog-panel my-auto focus:outline-none">

        <!-- Sleek Frosted Header Bar: Package Context + Quick Actions + Close -->
        <div class="flex items-center justify-between gap-3 flex-wrap px-1">
          <div class="flex items-center gap-3 min-w-0">
            <img
              [src]="activeTheater.pkg.banner || activeTheater.pkg.thumbnail || 'logo.svg'"
              [fallbackThumbnail]="activeTheater.pkg.thumbnail || ''"
              appImgFallback
              [alt]="activeTheater.pkg.title"
              class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover bg-slate-900 border border-white/15 flex-shrink-0"
            />
            <div class="min-w-0">
              <h2 id="video-theater-title" class="text-sm sm:text-base font-extrabold text-white truncate">
                {{ activeTheater.pkg.title }}
              </h2>
              <p class="text-[11px] text-slate-400 truncate">
                {{ 'card.byAuthor' | translate }} <span class="text-sky-400 font-mono">&#64;{{ activeTheater.pkg.author }}</span>
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 ml-auto">
            @if (!packageService.activePackage() || packageService.activePackage()?.id !== activeTheater.pkg.id) {
              <button
                type="button"
                (click)="packageService.openPackageFromVideoTheater()"
                class="px-3 py-1.5 rounded-xl glass-btn text-slate-100 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer">
                <svg lucideInfo class="w-3.5 h-3.5 text-sky-400"></svg>
                <span class="hidden xs:inline">{{ 'card.viewPackageDetails' | translate }}</span>
              </button>
            }

            <button
              type="button"
              (click)="packageService.downloadPackage(activeTheater.pkg)"
              class="px-3.5 py-1.5 rounded-xl glass-btn-primary text-white text-xs font-bold flex items-center gap-1.5 transition hover:scale-105 cursor-pointer">
              <svg lucideDownload class="w-3.5 h-3.5"></svg>
              <span>{{ 'card.downloadZip' | translate }}</span>
              @if (activeTheater.pkg.file_size) {
                <span class="text-[10px] text-sky-100 hidden sm:inline">({{ activeTheater.pkg.file_size }})</span>
              }
            </button>

            <button
              type="button"
              (click)="packageService.closeVideoTheater()"
              [attr.aria-label]="'modal.close' | translate"
              class="p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer">
              <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5"></svg>
            </button>
          </div>
        </div>

        <!-- 16:9 Widescreen Cinema Stage -->
        <div class="relative w-full aspect-video rounded-2xl overflow-hidden bg-black border border-white/10 shadow-2xl">
          @if (packageService.isDirectVideoUrl(activeTheater.pkg.video_url)) {
            <video
              [src]="activeTheater.pkg.video_url"
              [poster]="activeTheater.pkg.video_thumbnail_url || activeTheater.pkg.banner || activeTheater.pkg.thumbnail"
              (loadedmetadata)="onTheaterVideoLoadedMetadata($event, activeTheater.startSeconds)"
              preload="auto"
              controls
              autoplay
              playsinline
              class="w-full h-full object-contain bg-black">
            </video>
          } @else if (safeEmbedUrl(); as safeTheaterEmbed) {
            <iframe
              [src]="safeTheaterEmbed"
              [title]="activeTheater.pkg.title + ' video'"
              sandbox="allow-scripts allow-same-origin allow-presentation"
              referrerpolicy="strict-origin-when-cross-origin"
              class="w-full h-full border-0 bg-black"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowfullscreen>
            </iframe>
          }
        </div>

      </div>
    </div>
  `
})
export class VideoTheaterModalComponent {
  readonly theater = input.required<{ pkg: LuantiPackage; startSeconds: number }>();
  readonly safeEmbedUrl = input<SafeResourceUrl | null>(null);
  readonly packageService = inject(PackageService);

  onTheaterVideoLoadedMetadata(event: Event, startSeconds: number): void {
    if (!startSeconds || startSeconds <= 0) return;
    const videoEl = event.target as HTMLVideoElement | null;
    if (videoEl && Number.isFinite(startSeconds)) {
      try {
        videoEl.currentTime = startSeconds;
      } catch {
        // Ignore seek errors before stream is seekable
      }
    }
  }
}

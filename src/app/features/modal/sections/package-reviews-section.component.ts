import { ChangeDetectionStrategy, Component, inject, input, model, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  LucideAlertCircle,
  LucideChevronLeft,
  LucideChevronRight,
  LucideExternalLink,
  LucideFlag,
  LucideGlobe,
  LucideStar,
  LucideTrash2,
  LucideUser
} from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { CommunityReview, LuantiPackage } from '../../../core/models/package.model';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { TooltipDirective } from '../../../shared/directives/tooltip.directive';
import { ImgFallbackDirective } from '../../../shared/directives/img-fallback.directive';
import { ThemeIconComponent } from '../../../shared/components/theme-icon.component';

@Component({
  selector: 'app-package-reviews-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    DatePipe,
    FormsModule,
    TranslatePipe,
    TooltipDirective,
    ImgFallbackDirective,
    ThemeIconComponent,
    LucideStar,
    LucideAlertCircle,
    LucideUser,
    LucideGlobe,
    LucideExternalLink,
    LucideFlag,
    LucideTrash2,
    LucideChevronLeft,
    LucideChevronRight
  ],
  template: `
    <!-- Reviews Content (Always shows interactive Rate & Review box!) -->
    <div class="pt-4 space-y-4 luanti-tab-enter">
      <div class="p-4 rounded-2xl glass-panel space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div>
            <span class="text-xs font-bold text-white block">{{ 'modal.rateAndReviewTitle' | translate }}</span>
            <span class="text-[11px] text-slate-400">{{ 'modal.leaveReview' | translate }}</span>
          </div>
          @if (authService.currentUser() && !isPackageAuthor()) {
            <div class="flex items-center gap-1 bg-slate-950/70 px-3 py-1.5 rounded-xl border border-white/10">
              @for (star of [1, 2, 3, 4, 5]; track star) {
                <button
                  type="button"
                  (click)="userRating.set(star)"
                  [attr.aria-label]="'Rate ' + star + ' stars'"
                  class="focus:outline-none p-0.5 hover:scale-110 transition cursor-pointer">
                  <svg
                    lucideStar
                    [class]="userRating() >= star ? 'w-5 h-5 fill-amber-400 text-amber-400 transition-colors' : 'w-5 h-5 text-slate-500 transition-colors'"
                    [style.fill]="userRating() >= star ? '#fbbf24' : 'none'"
                    [color]="userRating() >= star ? '#fbbf24' : '#64748b'">
                  </svg>
                </button>
              }
              <span class="ml-1.5 text-xs font-bold text-amber-400">{{ userRating() }}.0</span>
            </div>
          } @else if (pkg().score > 0) {
            <div
              [appTooltip]="(isPackageAuthor() ? 'Authors cannot rate their own packages' : ('modal.signInToReviewPrompt' | translate))"
              aria-disabled="true"
              class="flex items-center gap-1 bg-slate-950/50 px-3 py-1.5 rounded-xl border border-white/10 opacity-55 cursor-not-allowed select-none">
              @for (star of [1, 2, 3, 4, 5]; track star) {
                <span class="p-0.5">
                  <svg
                    lucideStar
                    [class]="pkg().score >= star - 0.25 ? 'w-4 h-4 fill-amber-400/70 text-amber-400/70' : 'w-4 h-4 text-slate-600'"
                    [style.fill]="pkg().score >= star - 0.25 ? '#fbbf24' : 'none'"
                    [color]="pkg().score >= star - 0.25 ? '#fbbf24' : '#475569'">
                  </svg>
                </span>
              }
              <span class="ml-1.5 text-xs font-bold text-slate-400">{{ pkg().score }}</span>
            </div>
          }
        </div>

        @if (isPackageAuthor()) {
          <div class="pt-2 border-t border-white/10 flex items-center gap-2 text-xs text-amber-300/90">
            <svg lucideAlertCircle class="w-4 h-4 text-amber-400 flex-shrink-0"></svg>
            <span>Authors cannot star-rate or comment on their own packages.</span>
          </div>
        } @else if (authService.currentUser()) {
          <form (ngSubmit)="submitReview.emit()" class="space-y-3 pt-1">
            <input
              type="text"
              [ngModel]="reviewTitle()"
              (ngModelChange)="reviewTitle.set($event)"
              name="reviewTitle"
              [placeholder]="'modal.reviewTitlePlaceholder' | translate"
              class="w-full glass-input rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
            />
            <textarea
              [ngModel]="reviewComment()"
              (ngModelChange)="reviewComment.set($event)"
              name="reviewComment"
              required
              rows="2"
              [placeholder]="'modal.reviewBodyPlaceholder' | translate"
              class="w-full glass-input rounded-xl p-3 text-xs text-white placeholder-slate-500 focus:outline-none"></textarea>
            <div class="flex justify-end">
              <button
                type="submit"
                [disabled]="isSubmittingReview() || !reviewComment().trim()"
                class="px-5 py-2 rounded-xl glass-btn-sky text-white font-bold text-xs disabled:opacity-50 transition cursor-pointer">
                {{ 'modal.postReview' | translate }}
              </button>
            </div>
          </form>
        } @else {
          <div class="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/10">
            <p class="text-xs text-slate-300">
              {{ 'modal.signInToReviewPrompt' | translate }}
            </p>
            <button
              type="button"
              (click)="openSignInForReview.emit()"
              class="px-4 py-2 rounded-xl glass-btn-sky text-white font-bold text-xs flex items-center gap-2 whitespace-nowrap transition cursor-pointer self-start sm:self-auto">
              <svg lucideUser class="w-3.5 h-3.5"></svg>
              <span>{{ 'modal.signInToReviewBtn' | translate }}</span>
            </button>
          </div>
        }
      </div>

      @if (isLoadingReviews() && reviews().length === 0) {
        <div class="space-y-3" aria-busy="true" aria-label="Loading community reviews">
          @for (placeholder of [1, 2]; track placeholder) {
            <div class="p-3.5 rounded-2xl glass-panel space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <div class="w-7 h-7 rounded-xl skeleton-shimmer flex-shrink-0"></div>
                  <div class="w-24 h-3.5 rounded skeleton-shimmer"></div>
                  <div class="w-12 h-3.5 rounded skeleton-shimmer"></div>
                  <div class="w-16 h-4 rounded-md skeleton-shimmer"></div>
                </div>
                <div class="w-16 h-3 rounded skeleton-shimmer"></div>
              </div>
              <div class="w-1/3 h-3.5 rounded skeleton-shimmer"></div>
              <div class="space-y-1.5">
                <div class="w-full h-3 rounded skeleton-shimmer"></div>
                <div class="w-4/5 h-3 rounded skeleton-shimmer"></div>
              </div>
            </div>
          }
        </div>
      } @else if (reviews().length === 0) {
        <p class="text-xs text-slate-500 text-center py-4">{{ 'modal.noReviews' | translate }}</p>
      } @else {
        <!-- Reviews Source Summary Bar (Luanti Hub vs. ContentDB) -->
        <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/40 border border-white/10 text-[11px]">
          <span class="text-slate-400 font-semibold">
            @if (totalReviewPages() > 1) {
              Showing <span class="text-white font-bold">{{ reviewsRangeStart() }}–{{ reviewsRangeEnd() }}</span> of <span class="text-white font-bold">{{ reviews().length }}</span> community {{ reviews().length === 1 ? 'review' : 'reviews' }}
            } @else {
              Showing <span class="text-white font-bold">{{ reviews().length }}</span> community {{ reviews().length === 1 ? 'review' : 'reviews' }}
            }
          </span>
          <div class="flex items-center gap-2 flex-wrap">
            <span
              [appTooltip]="'Reviews submitted directly on Luanti Hub'"
              class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-bold text-[10px]">
              <img src="logo.svg" alt="Luanti Hub" class="w-3.5 h-3.5 object-contain flex-shrink-0" />
              <span>Luanti Hub ({{ luantiHubReviewsCount() }})</span>
            </span>
            @if (hasComplementaryContentDb() || contentDbReviewsCount() > 0) {
              <span
                [appTooltip]="'Reviews synced from the official Luanti ContentDB registry'"
                class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300 font-bold text-[10px]">
                <svg lucideGlobe class="w-3 h-3 text-sky-300 flex-shrink-0"></svg>
                <span>ContentDB ({{ contentDbReviewsCount() }})</span>
              </span>
            }
          </div>
        </div>

        <div class="space-y-3">
          @for (rev of paginatedReviews(); track rev.id) {
            <div
              [attr.data-review-id]="rev.id"
              [class]="(rev.source === 'contentdb' ? 'border-l-2 border-l-sky-400/60' : 'border-l-2 border-l-emerald-400/60') + (highlightedReviewId() === rev.id ? ' ring-2 ring-sky-400/80 bg-sky-500/10' : '')"
              class="p-3.5 rounded-2xl glass-panel space-y-2 text-xs transition-all duration-300">
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5 min-w-0 flex-wrap">
                  <!-- Reviewer Avatar + Platform Corner Badge -->
                  <div class="relative flex-shrink-0">
                    @if (rev.source === 'contentdb') {
                      <div class="w-7 h-7 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-[11px] font-black text-sky-300 uppercase select-none">
                        {{ (rev.author.display_name || rev.author.username || 'C').slice(0, 1) }}
                      </div>
                      <span
                        [appTooltip]="'Official ContentDB Review'"
                        class="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-slate-950 border border-sky-400/50 flex items-center justify-center shadow">
                        <svg lucideGlobe class="w-2.5 h-2.5 text-sky-300"></svg>
                      </span>
                    } @else {
                      <img
                        [src]="rev.author.avatar_url || 'logo.svg'"
                        appImgFallback="logo.svg"
                        [alt]="rev.author.display_name || rev.author.username"
                        class="w-7 h-7 rounded-xl object-cover bg-slate-900 border border-emerald-400/30" />
                      <span
                        [appTooltip]="'Verified Luanti Hub Review'"
                        class="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-slate-950 border border-emerald-400/50 flex items-center justify-center p-0.5 shadow">
                        <img src="logo.svg" alt="" class="w-full h-full object-contain" />
                      </span>
                    }
                  </div>

                  <button
                    type="button"
                    (click)="openAuthorProfile.emit(rev.author.username)"
                    class="font-bold text-white hover:text-sky-300 transition truncate cursor-pointer">
                    {{ rev.author.display_name || rev.author.username }}
                  </button>
                  <div class="flex items-center gap-0.5 text-amber-400 flex-shrink-0">
                    <svg lucideStar class="w-3 h-3 fill-amber-400 text-amber-400" [style.fill]="'#fbbf24'" [color]="'#fbbf24'"></svg>
                    <span class="font-bold text-[11px]">{{ rev.rating }}/5</span>
                  </div>

                  <!-- Distinct Platform Source Badge with Logo / Icon -->
                  @if (rev.source === 'contentdb') {
                    <span
                      [appTooltip]="'Synced from Official Luanti ContentDB'"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-sky-500/15 text-sky-300 border-sky-400/35 text-[9px] font-bold uppercase tracking-wider">
                      <svg lucideGlobe class="w-2.5 h-2.5 text-sky-300 flex-shrink-0"></svg>
                      <span>ContentDB</span>
                    </span>
                    @if (rev.is_positive !== undefined) {
                      <span
                        [class]="rev.is_positive ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/25' : 'bg-rose-500/10 text-rose-300 border-rose-400/25'"
                        class="px-1.5 py-0.5 rounded-md border text-[9px] font-semibold inline-flex items-center gap-1">
                        <app-theme-icon [name]="rev.is_positive ? 'thumbs-up' : 'thumbs-down'" sizeClass="w-2.5 h-2.5" [useThemeColor]="false"></app-theme-icon>
                        <span>{{ rev.is_positive ? 'Recommended' : 'Not Recommended' }}</span>
                      </span>
                    }
                  } @else {
                    <span
                      [appTooltip]="'Submitted directly on Luanti Hub'"
                      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-emerald-500/15 text-emerald-300 border-emerald-400/35 text-[9px] font-bold uppercase tracking-wider">
                      <img src="logo.svg" alt="" class="w-3 h-3 object-contain flex-shrink-0" />
                      <span>Luanti Hub</span>
                    </span>
                  }

                  @if (rev.votes && rev.votes.helpful > 0) {
                    <span class="text-[10px] text-slate-400 font-medium">
                      • {{ rev.votes.helpful }} helpful
                    </span>
                  }
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                  @if (rev.thread_url) {
                    <a
                      [href]="rev.thread_url"
                      target="_blank"
                      rel="noopener noreferrer"
                      [appTooltip]="'View review thread on ContentDB'"
                      class="text-[10px] text-sky-400 hover:text-sky-300 flex items-center gap-0.5 transition">
                      <svg lucideExternalLink class="w-2.5 h-2.5"></svg>
                    </a>
                  }
                  <span class="text-[10px] text-slate-500">{{ rev.created_at | date }}</span>
                  @if (authService.currentUser() && !isOwnReview(rev)) {
                    @if (flaggedReviewIds().has(rev.id)) {
                      <span class="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-400/30 text-[10px] font-semibold text-amber-300 flex items-center gap-1">
                        <svg lucideFlag class="w-2.5 h-2.5"></svg>
                        <span>{{ 'modal.reviewFlagged' | translate }}</span>
                      </span>
                    } @else {
                      <button
                        type="button"
                        (click)="toggleFlagReviewPrompt.emit(rev.id)"
                        [appTooltip]="'modal.flagReview' | translate"
                        [attr.aria-label]="'modal.flagReview' | translate"
                        class="p-1.5 rounded-lg glass-icon-btn-amber text-amber-200/80 hover:text-amber-300 transition cursor-pointer">
                        <svg lucideFlag class="w-3 h-3"></svg>
                      </button>
                    }
                  }
                  @if (canDeleteReview(rev)) {
                    <button
                      type="button"
                      (click)="deleteReview.emit(rev)"
                      [disabled]="deletingReviewId() === rev.id"
                      [appTooltip]="'modal.removeReview' | translate"
                      [attr.aria-label]="'modal.removeReview' | translate"
                      class="px-2 py-0.5 rounded-lg glass-btn-rose text-[10px] font-bold flex items-center gap-1 disabled:opacity-50 transition cursor-pointer">
                      <svg lucideTrash2 class="w-3 h-3"></svg>
                      <span class="hidden sm:inline">{{ 'modal.removeReview' | translate }}</span>
                    </button>
                  }
                </div>
              </div>
              @if (rev.title) {
                <h4 class="font-bold text-slate-200 text-xs">{{ rev.title }}</h4>
              }
              <p class="text-slate-300 leading-relaxed">{{ rev.comment }}</p>

              @if (flaggingReviewId() === rev.id) {
                <div class="pt-2 mt-2 border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    [ngModel]="flagReviewReason()"
                    (ngModelChange)="flagReviewReason.set($event)"
                    [placeholder]="'modal.flagReviewPrompt' | translate"
                    class="flex-1 glass-input rounded-xl px-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 focus:outline-none" />
                  <div class="flex items-center gap-1.5 justify-end">
                    <button
                      type="button"
                      (click)="flaggingReviewId.set(null)"
                      class="px-2.5 py-1 rounded-lg glass-pill text-[10px] text-slate-300 hover:text-white transition cursor-pointer">
                      {{ 'profile.cancel' | translate }}
                    </button>
                    <button
                      type="button"
                      (click)="confirmFlagReview.emit(rev)"
                      [disabled]="isSubmittingReviewFlag()"
                      class="px-2.5 py-1 rounded-lg glass-btn-amber text-[10px] font-bold flex items-center gap-1 disabled:opacity-50 transition cursor-pointer">
                      <svg lucideFlag class="w-3 h-3"></svg>
                      <span>{{ 'modal.flagReview' | translate }}</span>
                    </button>
                  </div>
                </div>
              }
            </div>
          }
        </div>

        @if (totalReviewPages() > 1) {
          <div class="pt-2 flex items-center justify-between gap-3 flex-wrap text-xs" data-testid="reviews-pagination-bar">
            <span class="text-[11px] text-slate-400 font-medium">
              {{ 'modal.reviewsShowingRange' | translate:{ start: reviewsRangeStart(), end: reviewsRangeEnd(), total: reviews().length } }}
            </span>
            <div class="flex items-center gap-2 ml-auto">
              <button
                type="button"
                (click)="prevReviewsPage.emit()"
                [disabled]="reviewsPage() <= 1"
                aria-label="Previous reviews page"
                class="px-3 py-1.5 rounded-xl glass-btn text-slate-200 hover:text-white disabled:opacity-40 disabled:pointer-events-none font-bold text-[11px] flex items-center gap-1 transition cursor-pointer">
                <svg lucideChevronLeft class="w-3.5 h-3.5"></svg>
                <span>{{ 'profile.prevPage' | translate }}</span>
              </button>
              <span class="px-2.5 py-1 rounded-lg bg-slate-950/60 border border-white/10 text-[11px] font-mono text-slate-300">
                {{ 'profile.pageLabel' | translate }} {{ reviewsPage() }} / {{ totalReviewPages() }}
              </span>
              <button
                type="button"
                (click)="nextReviewsPage.emit()"
                [disabled]="reviewsPage() >= totalReviewPages()"
                aria-label="Next reviews page"
                class="px-3 py-1.5 rounded-xl glass-btn text-slate-200 hover:text-white disabled:opacity-40 disabled:pointer-events-none font-bold text-[11px] flex items-center gap-1 transition cursor-pointer">
                <span>{{ 'profile.nextPage' | translate }}</span>
                <svg lucideChevronRight class="w-3.5 h-3.5"></svg>
              </button>
            </div>
          </div>
        }
      }
    </div>
  `
})
export class PackageReviewsSectionComponent {
  readonly authService = inject(AuthService);

  readonly pkg = input.required<LuantiPackage>();
  readonly reviews = input.required<CommunityReview[]>();
  readonly paginatedReviews = input.required<CommunityReview[]>();
  readonly isLoadingReviews = input(false);
  readonly isPackageAuthor = input(false);
  readonly hasComplementaryContentDb = input(false);
  readonly userRating = model(5);
  readonly reviewTitle = model('');
  readonly reviewComment = model('');
  readonly isSubmittingReview = input(false);
  readonly reviewsPage = input(1);
  readonly totalReviewPages = input(1);
  readonly reviewsRangeStart = input(1);
  readonly reviewsRangeEnd = input(0);
  readonly luantiHubReviewsCount = input(0);
  readonly contentDbReviewsCount = input(0);
  readonly highlightedReviewId = input<string | null>(null);
  readonly flaggedReviewIds = input.required<Set<string>>();
  readonly flaggingReviewId = model<string | null>(null);
  readonly flagReviewReason = model('');
  readonly isSubmittingReviewFlag = input(false);
  readonly deletingReviewId = input<string | null>(null);

  readonly submitReview = output<void>();
  readonly openSignInForReview = output<void>();
  readonly openAuthorProfile = output<string>();
  readonly toggleFlagReviewPrompt = output<string>();
  readonly confirmFlagReview = output<CommunityReview>();
  readonly deleteReview = output<CommunityReview>();
  readonly prevReviewsPage = output<void>();
  readonly nextReviewsPage = output<void>();

  protected isOwnReview(rev: CommunityReview): boolean {
    const user = this.authService.currentUser();
    if (!user || !rev?.author?.username) return false;
    const revAuthor = rev.author.username.toLowerCase();
    if (user.username && user.username.toLowerCase() === revAuthor) return true;
    return (user.identities || []).some(id => (id.username || '').toLowerCase() === revAuthor);
  }

  protected canDeleteReview(rev: CommunityReview): boolean {
    if (!rev || rev.source === 'contentdb') return false;
    if (this.authService.isAdmin()) return true;
    return this.isOwnReview(rev);
  }
}

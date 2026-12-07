import { ChangeDetectionStrategy, Component, SecurityContext, computed, inject, input } from '@angular/core';
import { UpperCasePipe } from '@angular/common';
import { DomSanitizer } from '@angular/platform-browser';
import { LuantiBlogPost, sanitizeAndFormatBlogHtml } from '../../core/models/package.model';
import { PackageService } from '../../core/services/package.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { LucideX } from '@lucide/angular';

@Component({
  selector: 'app-blog-article-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    UpperCasePipe,
    TranslatePipe,
    ImgFallbackDirective,
    OverlayFocusDirective,
    LucideX
  ],
  template: `
    @let blogPost = article();
    <div
      (click)="packageService.closeBlogArticleModal()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="blog-article-modal-title"
      class="z-50 flex items-center justify-center p-0 sm:p-4 overflow-y-auto luanti-modal-backdrop">
      <div
        appOverlayFocus
        (click)="$event.stopPropagation()"
        class="relative w-full max-w-5xl xl:max-w-[1120px] max-h-screen sm:max-h-[94vh] glass-modal rounded-none sm:rounded-3xl overflow-hidden flex flex-col luanti-dialog-panel my-auto focus:outline-none">

        <div class="overflow-y-auto flex-1 flex flex-col luanti-modal-scroll">
          <!-- Top Banner Hero (True 16:9 Widescreen Aspect Ratio, Matched to Package Detail Dialog) -->
          <div class="relative w-full aspect-video min-h-[260px] sm:min-h-[380px] lg:min-h-[480px] max-h-[630px] bg-slate-950 flex-shrink-0 overflow-hidden">
            <img
              [src]="blogPost.image_url || '/screenshot-desktop.png'"
              [fallbackThumbnail]="'/screenshot-desktop.png'"
              appImgFallback
              [alt]="blogPost.title"
              decoding="async"
              class="w-full h-full object-cover object-center"
            />
            <div class="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/30 to-transparent w-full sm:w-2/3"></div>
            <div class="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/20 to-transparent"></div>

            <!-- Floating Frosted Glass Close Button (Top Right) -->
            <button
              type="button"
              (click)="packageService.closeBlogArticleModal()"
              [attr.aria-label]="'modal.close' | translate"
              class="absolute top-4 right-4 p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 z-30 cursor-pointer">
              <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5"></svg>
            </button>

            <!-- Foreground Hero Content (Matched to Hero & Package Detail Dialog) -->
            <div class="absolute bottom-5 left-5 sm:left-8 right-5 sm:right-8 flex flex-col justify-end gap-3 z-20">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider glass-badge-sky shadow-[0_0_16px_rgba(56,189,248,0.25)]">
                  LUANTI BLOG{{ formattedBlogArticleDate() ? ' · ' + (formattedBlogArticleDate() | uppercase) : '' }}
                </span>
                @if (blogPost.author) {
                  <span class="glass-badge glass-badge-sky font-mono">
                    {{ 'card.byAuthor' | translate }} {{ blogPost.author.includes(' ') ? blogPost.author : '@' + blogPost.author }}
                  </span>
                }
              </div>
              <h2 id="blog-article-modal-title" class="text-2xl sm:text-4xl lg:text-5xl font-black text-white drop-shadow-2xl">
                {{ blogPost.title }}
              </h2>
            </div>
          </div>

          <!-- Formatted Blog Article Content Body (Matched to Package Detail Dialog Padding & Panel Style) -->
          <div class="p-6 sm:p-8 lg:p-10 space-y-7">
            <div class="p-5 sm:p-7 rounded-2xl glass-panel">
              <article
                (click)="onBlogArticleContentClick($event)"
                class="luanti-markdown luanti-blog-article text-slate-200 text-sm sm:text-base leading-relaxed space-y-3 break-words"
                [innerHTML]="safeBlogArticleHtml()">
              </article>
            </div>
          </div>
        </div>

      </div>
    </div>
  `
})
export class BlogArticleModalComponent {
  readonly article = input.required<LuantiBlogPost>();
  readonly packageService = inject(PackageService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly formattedBlogArticleDate = computed<string>(() => {
    const post = this.article();
    if (!post?.published_at) return '';
    const parsedMs = Date.parse(String(post.published_at));
    if (!Number.isFinite(parsedMs) || parsedMs <= 0) return '';
    try {
      return new Date(parsedMs).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      });
    } catch {
      return '';
    }
  });

  readonly safeBlogArticleHtml = computed<string>(() => {
    const post = this.article();
    if (!post) return '';
    const rawHtml =
      post.content_html ||
      `<p>${String(post.summary || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}</p>`;
    const formatted = sanitizeAndFormatBlogHtml(rawHtml, post.image_url)
      .replace(/\s+target="_blank"/gi, '')
      .replace(/\s+loading="lazy"/gi, '')
      .replace(/\s+decoding="async"/gi, '');
    return this.sanitizer.sanitize(SecurityContext.HTML, formatted) ?? '';
  });

  onBlogArticleContentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#')) return;
    if (/^https:\/\//i.test(rawHref)) {
      event.preventDefault();
      try {
        const parsed = new URL(rawHref);
        if (parsed.protocol === 'https:') {
          window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
        }
      } catch {
        // Ignore invalid URL
      }
    }
  }
}

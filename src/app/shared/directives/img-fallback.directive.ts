import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import {
  buildDirectGitScreenshotFallbackUrls,
  toProxiedGitImageIfNeeded
} from '../../core/config/git-providers.config';

@Directive({
  selector: 'img[appImgFallback]',
  host: {
    'referrerpolicy': 'no-referrer',
    '(load)': 'onLoad()',
    '(error)': 'onError()'
  }
})
export class ImgFallbackDirective {
  private readonly el = inject<ElementRef<HTMLImageElement>>(ElementRef);
  readonly fallbackThumbnail = input<string | undefined>(undefined);
  private failedFallbackSrc = '';
  private lastPrimarySrc = '';
  private lastAssignedFallbackSrc = '';
  private readonly triedSrcs = new Set<string>();

  constructor() {
    effect(() => {
      this.fallbackThumbnail();
      this.failedFallbackSrc = '';
      this.lastPrimarySrc = '';
      this.lastAssignedFallbackSrc = '';
      this.triedSrcs.clear();
    });
  }

  private assignSrc(img: HTMLImageElement, nextUrl: string): void {
    this.lastAssignedFallbackSrc = nextUrl;
    img.src = nextUrl;
  }

  private recordTried(url?: string | null): void {
    const clean = url?.trim();
    if (clean && !clean.endsWith('logo.svg')) {
      this.triedSrcs.add(clean);
    }
  }

  private isTried(url?: string | null): boolean {
    const clean = url?.trim();
    if (!clean) return true;
    if (this.triedSrcs.has(clean)) return true;
    for (const seen of this.triedSrcs) {
      if (clean.startsWith('/') && seen.endsWith(clean)) return true;
    }
    return false;
  }

  onLoad(): void {
    const img = this.el.nativeElement;
    const currentSrc = img.getAttribute('src') ?? img.src ?? '';
    if (
      currentSrc.includes('proxy_image=') &&
      img.naturalWidth === 1 &&
      img.naturalHeight === 1
    ) {
      img.setAttribute('data-lh-failed-1x1', currentSrc);
      this.onError();
      return;
    }
    this.failedFallbackSrc = '';
    this.lastPrimarySrc = '';
    this.lastAssignedFallbackSrc = '';
    this.triedSrcs.clear();
    img.removeAttribute('data-lh-failed-src');
  }

  onError(): void {
    const img = this.el.nativeElement;
    const attrSrc = img.getAttribute('src') ?? '';
    const resolvedSrc = img.src ?? '';
    const currentSrc = attrSrc || resolvedSrc;

    // Detect recycled <img> elements where Angular changed [src] externally
    if (
      this.lastAssignedFallbackSrc &&
      attrSrc !== this.lastAssignedFallbackSrc &&
      resolvedSrc !== this.lastAssignedFallbackSrc &&
      !resolvedSrc.endsWith(this.lastAssignedFallbackSrc)
    ) {
      this.failedFallbackSrc = '';
      this.lastPrimarySrc = '';
      this.lastAssignedFallbackSrc = '';
      this.triedSrcs.clear();
    }

    if (currentSrc && !currentSrc.endsWith('logo.svg')) {
      img.setAttribute('data-lh-failed-src', currentSrc);
    }
    this.recordTried(attrSrc);
    this.recordTried(resolvedSrc);

    // Step 1: If high-res PNG failed, try high-res JPG
    if (currentSrc.includes('shot-0.png')) {
      const nextShot = img.src.replace('shot-0.png', 'shot-0.jpg');
      if (!this.isTried(nextShot)) {
        this.assignSrc(img, nextShot);
        return;
      }
    }

    // Step 2: If a /api/packages?proxy_image=... URL failed, unwrap it to its direct browser-safe Git/Forgejo API URL
    if (currentSrc.includes('proxy_image=')) {
      const unwrappedCandidates = buildDirectGitScreenshotFallbackUrls(currentSrc);
      const nextDirect = unwrappedCandidates.find((u) => !this.isTried(u));
      if (nextDirect) {
        if (!this.lastPrimarySrc) this.lastPrimarySrc = currentSrc;
        this.assignSrc(img, nextDirect);
        return;
      }
    }

    // Step 3: Try the package's fallbackThumbnail (normalized through Git/MeseHub direct helper if needed).
    const candidateFallback = toProxiedGitImageIfNeeded(this.fallbackThumbnail());
    const isCurrentlyOnFallback =
      Boolean(candidateFallback) &&
      (currentSrc === candidateFallback ||
        currentSrc.endsWith(candidateFallback) ||
        resolvedSrc === candidateFallback ||
        resolvedSrc.endsWith(candidateFallback));

    if (!isCurrentlyOnFallback && currentSrc && !currentSrc.endsWith('logo.svg') && !this.lastPrimarySrc) {
      this.lastPrimarySrc = currentSrc;
      this.failedFallbackSrc = '';
    }

    if (isCurrentlyOnFallback && candidateFallback) {
      this.failedFallbackSrc = candidateFallback;
      this.recordTried(candidateFallback);
    }

    if (
      candidateFallback &&
      candidateFallback !== 'logo.svg' &&
      !isCurrentlyOnFallback &&
      this.failedFallbackSrc !== candidateFallback &&
      !this.isTried(candidateFallback)
    ) {
      this.assignSrc(img, candidateFallback);
      return;
    }

    // Step 4: Try direct Git root screenshot extension variants (.png -> .jpg -> .jpeg -> .webp)
    const fallbackSeeds = [currentSrc, this.lastPrimarySrc, candidateFallback].filter(Boolean);
    for (const seed of fallbackSeeds) {
      const variants = buildDirectGitScreenshotFallbackUrls(seed);
      const nextVariant = variants.find((u) => !this.isTried(u));
      if (nextVariant) {
        this.assignSrc(img, nextVariant);
        return;
      }
    }

    // Step 5: If all candidates failed, fall back to LuantiHub SVG logo
    if (!img.src.endsWith('logo.svg')) {
      this.assignSrc(img, 'logo.svg');
    }
  }
}

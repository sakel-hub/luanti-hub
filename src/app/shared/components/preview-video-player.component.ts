import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  viewChild
} from '@angular/core';
import { SafeResourceUrl } from '@angular/platform-browser';
import { getVideoEmbedProvider } from '../../core/config/package-utils.config';
import { ImgFallbackDirective } from '../directives/img-fallback.directive';

export const PREVIEW_EMBED_FALLBACK_READY_MS = 320;

@Component({
  selector: 'app-preview-video-player',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImgFallbackDirective],
  host: {
    class: 'block relative w-full h-full overflow-hidden'
  },
  styles: [':host { container-type: size; }'],
  template: `
    @if (isDirect()) {
      <video
        #videoEl
        width="1280"
        height="720"
        [src]="videoUrl()"
        [poster]="posterUrl()"
        [muted]="muted()"
        preload="auto"
        autoplay
        loop
        playsinline
        disablePictureInPicture
        controlsList="nodownload nofullscreen noremoteplayback"
        (loadedmetadata)="onDirectLoadedMetadata()"
        (canplay)="onDirectReady()"
        (playing)="onDirectReady()"
        (timeupdate)="onDirectTimeUpdate()"
        (ended)="onDirectEnded()"
        class="w-full h-full object-cover block pointer-events-none">
      </video>
    } @else if (safeEmbedUrl(); as safeEmbed) {
      <iframe
        #iframeEl
        [src]="safeEmbed"
        [title]="title() ? title() + ' preview' : 'Video preview'"
        (load)="onIframeLoad()"
        sandbox="allow-scripts allow-same-origin allow-presentation"
        referrerpolicy="strict-origin-when-cross-origin"
        tabindex="-1"
        aria-hidden="true"
        [class]="coverMode() === 'hero'
          ? 'absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 min-w-[108%] min-h-[240%] w-[max(108%,192cqh)] h-[max(240%,135cqw)] border-0 pointer-events-none select-none'
          : 'absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[108%] h-[240%] border-0 pointer-events-none select-none'"
        allow="autoplay; encrypted-media">
      </iframe>

      @if (showPosterCurtain() && posterUrl()) {
        <img
          [src]="posterUrl()"
          [fallbackThumbnail]="fallbackThumbnail()"
          appImgFallback
          alt=""
          aria-hidden="true"
          [class]="'absolute inset-0 w-full h-full object-cover block pointer-events-none transition-opacity duration-200 ' + (isReady() && playing() ? 'opacity-0' : 'opacity-100')"
        />
      }
    }
  `
})
export class PreviewVideoPlayerComponent implements OnDestroy {
  readonly videoUrl = input.required<string>();
  readonly safeEmbedUrl = input<SafeResourceUrl | null>(null);
  readonly embedOrigin = input<string | null>(null);
  readonly posterUrl = input<string>('');
  readonly fallbackThumbnail = input<string | undefined>(undefined);
  readonly title = input<string>('');
  readonly playing = input<boolean>(true);
  readonly muted = input<boolean>(true);
  readonly startSeconds = input<number>(0);
  readonly coverMode = input<'card' | 'hero'>('card');
  readonly showPosterCurtain = input<boolean>(true);

  readonly readyChange = output<boolean>();
  readonly timeChange = output<number>();
  readonly durationChange = output<number>();
  readonly ended = output<void>();

  readonly videoElRef = viewChild<ElementRef<HTMLVideoElement>>('videoEl');
  readonly iframeRef = viewChild<ElementRef<HTMLIFrameElement>>('iframeEl');

  private readonly ngZone = inject(NgZone);

  readonly provider = computed(() => getVideoEmbedProvider(this.videoUrl()));
  readonly isDirect = computed(() => this.provider() === 'direct');
  readonly isReady = linkedSignal<string, boolean>({
    source: this.videoUrl,
    computation: () => false
  });

  private currentSeconds = 0;
  private hasAppliedInitialDirectStart = false;
  private hasIframeLoaded = false;
  private isMessageListenerAttached = false;
  private embedReadyTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTrackedVideoUrl = '';
  private readonly boundWindowMessageHandler = (event: MessageEvent) => this.handleWindowMessage(event);

  constructor() {
    effect(() => {
      const url = this.videoUrl();
      if (url !== this.lastTrackedVideoUrl) {
        this.lastTrackedVideoUrl = url;
        this.currentSeconds = 0;
        this.hasAppliedInitialDirectStart = false;
        this.hasIframeLoaded = false;
        this.clearEmbedReadyTimer();
      }
    });

    effect(() => {
      const hasEmbed = !this.isDirect() && Boolean(this.safeEmbedUrl() && this.embedOrigin());
      if (hasEmbed) {
        this.attachMessageListener();
      } else {
        this.detachMessageListener();
      }
    });

    effect(() => {
      const playing = this.playing();
      const muted = this.muted();
      const direct = this.isDirect();
      const videoEl = this.videoElRef()?.nativeElement;
      const iframeEl = this.iframeRef()?.nativeElement;

      if (direct && videoEl) {
        videoEl.muted = muted;
        if (!muted) {
          videoEl.volume = 0.75;
        }
        if (playing) {
          const playPromise = typeof videoEl.play === 'function' ? videoEl.play() : undefined;
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
          }
        } else if (typeof videoEl.pause === 'function') {
          videoEl.pause();
        }
        return;
      }

      if (!direct && iframeEl && this.hasIframeLoaded) {
        this.syncIframePlaybackAndAudio(playing, muted);
        if (playing && !this.isReady()) {
          this.scheduleFallbackReadyTimer();
        } else if (!playing) {
          this.clearEmbedReadyTimer();
        }
      }
    });
  }

  ngOnDestroy(): void {
    this.clearEmbedReadyTimer();
    this.detachMessageListener();
  }

  getCurrentSeconds(): number {
    const videoEl = this.videoElRef()?.nativeElement;
    if (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0) {
      return videoEl.currentTime;
    }
    return this.currentSeconds;
  }

  onDirectLoadedMetadata(): void {
    const videoEl = this.videoElRef()?.nativeElement;
    if (!videoEl) return;
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      this.durationChange.emit(videoEl.duration);
    }
    const startSec = this.startSeconds();
    if (!this.hasAppliedInitialDirectStart && Number.isFinite(startSec) && startSec > 0) {
      this.hasAppliedInitialDirectStart = true;
      try {
        videoEl.currentTime = startSec;
        this.currentSeconds = startSec;
      } catch {
        // Ignore seek errors before stream is seekable
      }
    }
  }

  onDirectReady(): void {
    this.setReady(true);
  }

  onDirectTimeUpdate(): void {
    const videoEl = this.videoElRef()?.nativeElement;
    if (!videoEl || !Number.isFinite(videoEl.currentTime)) return;
    const nextSec = videoEl.currentTime;
    // Detect native <video loop> wrap back to 0:00
    if (this.currentSeconds > 2 && nextSec < 0.5) {
      this.ended.emit();
    }
    this.currentSeconds = nextSec;
    this.timeChange.emit(nextSec);
  }

  onDirectEnded(): void {
    this.currentSeconds = 0;
    this.timeChange.emit(0);
    this.ended.emit();
    const videoEl = this.videoElRef()?.nativeElement;
    if (videoEl && this.playing()) {
      try {
        videoEl.currentTime = 0;
      } catch {
        // Ignore seek error
      }
      const playPromise = typeof videoEl.play === 'function' ? videoEl.play() : undefined;
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    }
  }

  onIframeLoad(): void {
    this.hasIframeLoaded = true;
    const origin = this.embedOrigin();
    const iframeWin = this.iframeRef()?.nativeElement?.contentWindow;
    if (iframeWin && origin) {
      try {
        if (this.provider() === 'youtube') {
          iframeWin.postMessage(JSON.stringify({ event: 'listening' }), origin);
          iframeWin.postMessage(
            JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
            origin
          );
        } else if (this.provider() === 'vimeo') {
          iframeWin.postMessage(JSON.stringify({ method: 'addEventListener', value: 'play' }), origin);
          iframeWin.postMessage(JSON.stringify({ method: 'addEventListener', value: 'playProgress' }), origin);
          iframeWin.postMessage(JSON.stringify({ method: 'addEventListener', value: 'ended' }), origin);
          iframeWin.postMessage(JSON.stringify({ method: 'addEventListener', value: 'finish' }), origin);
        }
      } catch {
        // Ignore cross-origin postMessage restrictions
      }
    }

    this.syncIframePlaybackAndAudio(this.playing(), this.muted());

    if (this.playing()) {
      this.scheduleFallbackReadyTimer();
    }
  }

  handleWindowMessage(event: MessageEvent): void {
    const origin = this.embedOrigin();
    if (!origin || event.origin !== origin) return;
    const iframeWin = this.iframeRef()?.nativeElement?.contentWindow;
    if (iframeWin && event.source && event.source !== window && event.source !== iframeWin) {
      return;
    }

    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (!data || typeof data !== 'object') return;

      // YouTube IFrame API events (onStateChange / infoDelivery)
      if (data.event === 'onStateChange') {
        const state = Number(data.info);
        if (state === 1) {
          if (!this.playing()) {
            this.postYouTubeCommand('pauseVideo');
          } else {
            this.markEmbedReadyFromMessage();
          }
          return;
        }
        if (state === 0) {
          this.handleEmbedEnded('youtube');
          return;
        }
      }

      if (data.event === 'infoDelivery' && data.info && typeof data.info === 'object') {
        if (typeof data.info.duration === 'number' && data.info.duration > 0) {
          const dur = data.info.duration;
          this.ngZone.run(() => this.durationChange.emit(dur));
        }
        if (typeof data.info.currentTime === 'number' && data.info.currentTime >= 0) {
          const t = data.info.currentTime;
          this.currentSeconds = t;
          this.ngZone.run(() => this.timeChange.emit(t));
        }
        const playerState = Number(data.info.playerState);
        if (playerState === 0) {
          this.handleEmbedEnded('youtube');
          return;
        }
        if (playerState === 1 || (Number.isNaN(playerState) && Number(data.info.currentTime) > 0.05)) {
          if (!this.playing()) {
            this.postYouTubeCommand('pauseVideo');
          } else {
            this.markEmbedReadyFromMessage();
          }
        }
        return;
      }

      // Vimeo player events (play / playProgress / ended / finish)
      if (data.event === 'ended' || data.event === 'finish') {
        this.handleEmbedEnded('vimeo');
        return;
      }

      if (data.event === 'play' || data.event === 'playProgress') {
        if (typeof data.data?.duration === 'number' && data.data.duration > 0) {
          const dur = data.data.duration;
          this.ngZone.run(() => this.durationChange.emit(dur));
        }
        if (typeof data.data?.seconds === 'number' && data.data.seconds >= 0) {
          const sec = data.data.seconds;
          this.currentSeconds = sec;
          this.ngZone.run(() => this.timeChange.emit(sec));
        }
        if (!this.playing()) {
          this.postVimeoMethod('pause');
        } else {
          this.markEmbedReadyFromMessage();
        }
      }
    } catch {
      // Ignore non-JSON messages
    }
  }

  private handleEmbedEnded(kind: 'youtube' | 'vimeo'): void {
    this.currentSeconds = 0;
    this.ngZone.run(() => {
      this.timeChange.emit(0);
      this.ended.emit();
    });
    if (this.playing()) {
      if (kind === 'youtube') {
        this.postYouTubeCommand('seekTo', [0, true]);
        this.postYouTubeCommand('playVideo');
      } else {
        this.postVimeoMethod('setCurrentTime', 0);
        this.postVimeoMethod('play');
      }
    }
  }

  private syncIframePlaybackAndAudio(playing: boolean, muted: boolean): void {
    const prov = this.provider();
    if (prov === 'youtube') {
      this.postYouTubeCommand(playing ? 'playVideo' : 'pauseVideo');
      this.postYouTubeCommand(muted ? 'mute' : 'unMute');
      if (!muted) {
        this.postYouTubeCommand('setVolume', [75]);
      }
    } else if (prov === 'vimeo') {
      this.postVimeoMethod(playing ? 'play' : 'pause');
      this.postVimeoMethod('setMuted', muted);
      this.postVimeoMethod('setVolume', muted ? 0 : 0.75);
    }
  }

  private postYouTubeCommand(func: string, args: unknown[] = []): void {
    const origin = this.embedOrigin();
    const iframeWin = this.iframeRef()?.nativeElement?.contentWindow;
    if (!iframeWin || !origin) return;
    try {
      iframeWin.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        origin
      );
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  }

  private postVimeoMethod(method: string, value?: unknown): void {
    const origin = this.embedOrigin();
    const iframeWin = this.iframeRef()?.nativeElement?.contentWindow;
    if (!iframeWin || !origin) return;
    try {
      const payload = value === undefined ? { method } : { method, value };
      iframeWin.postMessage(JSON.stringify(payload), origin);
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  }

  private scheduleFallbackReadyTimer(): void {
    this.clearEmbedReadyTimer();
    this.embedReadyTimer = setTimeout(() => {
      this.embedReadyTimer = null;
      if (this.playing()) {
        this.setReady(true);
      }
    }, PREVIEW_EMBED_FALLBACK_READY_MS);
  }

  private clearEmbedReadyTimer(): void {
    if (this.embedReadyTimer) {
      clearTimeout(this.embedReadyTimer);
      this.embedReadyTimer = null;
    }
  }

  private markEmbedReadyFromMessage(): void {
    this.clearEmbedReadyTimer();
    if (!this.isReady()) {
      this.ngZone.run(() => {
        this.setReady(true);
      });
    }
  }

  private setReady(next: boolean): void {
    if (this.isReady() !== next) {
      this.isReady.set(next);
      this.readyChange.emit(next);
    }
  }

  private attachMessageListener(): void {
    if (this.isMessageListenerAttached || typeof window === 'undefined') return;
    this.isMessageListenerAttached = true;
    this.ngZone.runOutsideAngular(() => {
      window.addEventListener('message', this.boundWindowMessageHandler);
    });
  }

  private detachMessageListener(): void {
    if (!this.isMessageListenerAttached || typeof window === 'undefined') return;
    this.isMessageListenerAttached = false;
    window.removeEventListener('message', this.boundWindowMessageHandler);
  }
}

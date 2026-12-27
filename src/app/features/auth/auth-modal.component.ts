import { Component, ChangeDetectionStrategy, OnDestroy, inject, signal, effect, viewChild, ElementRef } from '@angular/core';
import { FormField, FormRoot, form, required } from '@angular/forms/signals';
import { AuthService } from '../../core/services/auth.service';
import { GitProvider } from '../../core/models/package.model';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { FrostedPreloaderComponent } from '../../shared/components/frosted-preloader.component';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { LucideX, LucideChevronRight, LucideChevronDown, LucideGitBranch, LucideGlobe, LucideUser, LucideInfo, LucideKeyRound, LucideShieldCheck } from '@lucide/angular';

@Component({
  selector: 'app-auth-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormField,
    FormRoot,
    TranslatePipe,
    TooltipDirective,
    FrostedPreloaderComponent,
    OverlayFocusDirective,
    LucideX,
    LucideChevronRight,
    LucideChevronDown,
    LucideGitBranch,
    LucideGlobe,
    LucideUser,
    LucideInfo,
    LucideKeyRound,
    LucideShieldCheck
  ],
  template: `
    <div
      (click)="authService.closeAuthModal()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      class="z-50 flex items-center justify-center p-4 overflow-y-auto luanti-modal-backdrop">

      <div
        appOverlayFocus
        (click)="$event.stopPropagation()"
        class="w-full max-w-md glass-modal rounded-3xl p-6 sm:p-7 space-y-5 luanti-dialog-panel my-auto focus:outline-none">

        <!-- Header -->
        <div class="flex items-center justify-between border-b border-white/10 pb-4">
          <div class="flex items-center gap-3">
            <img src="logo.svg" alt="LuantiHub" width="36" height="36" class="w-9 h-9 rounded-xl shadow" />
            <div>
              <h2 id="auth-modal-title" class="text-lg font-bold text-white">
                {{ 'auth.title' | translate }}
              </h2>
              <p class="text-xs text-slate-400">
                {{ 'auth.subtitle' | translate }}
              </p>
            </div>
          </div>

          <button
            type="button"
            (click)="authService.closeAuthModal()"
            aria-label="Close sign in dialog"
            class="p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer">
            <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5"></svg>
          </button>
        </div>

        @if (authService.authError() || localError()) {
          <div class="p-3 rounded-xl bg-amber-950/50 border border-amber-800/80 text-amber-300 text-xs">
            @if (authService.authError() === 'oauth_not_configured') {
              {{ 'auth.oauthNotConfiguredNotice' | translate:{ provider: authService.selectedProvider() } }}
            } @else {
              {{ localError() || authService.authError() }}
            }
          </div>
        }

        @if (authService.isOAuthRedirecting() || authService.isLoading()) {
          <app-frosted-preloader
            variant="card"
            size="md"
            [label]="'auth.signingIn' | translate"
            [sublabel]="(authService.isOAuthRedirecting() ? 'auth.redirectingToProvider' : 'auth.preparingProfile') | translate">
          </app-frosted-preloader>
        }

        <!-- 1-Click OAuth / Provider Selection Buttons (Ordered by Popularity & Authentic Brand Colors) -->
        <div
          [class.opacity-50]="authService.isOAuthRedirecting() || authService.isLoading()"
          [class.pointer-events-none]="authService.isOAuthRedirecting() || authService.isLoading()"
          class="space-y-2.5">
          <div class="flex items-center justify-between">
            <button
              type="button"
              data-testid="oauth-security-pill"
              [appTooltip]="'auth.oauthSecurityTooltip' | translate"
              [appTooltipTap]="true"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/30 text-[10px] font-bold text-emerald-300 hover:text-emerald-200 transition cursor-pointer">
              <svg lucideShieldCheck class="w-3 h-3 text-emerald-400 shrink-0"></svg>
              <span>{{ 'auth.oauthSecurityBadge' | translate }}</span>
              <svg lucideInfo class="w-3 h-3 text-emerald-400/80 shrink-0"></svg>
            </button>
          </div>
          <!-- 1. ContentDB Official (Luanti Sky Cyan) -->
          <button
            type="button"
            (click)="signIn('contentdb')"
            [class.ring-2]="authService.selectedProvider() === 'contentdb'"
            [class.ring-sky-400]="authService.selectedProvider() === 'contentdb'"
            class="w-full p-3 rounded-xl bg-sky-950/40 hover:bg-sky-900/50 border border-sky-500/35 backdrop-blur-md text-white font-bold text-xs flex items-center justify-between transition shadow group cursor-pointer">
            <div class="flex items-center gap-3">
              <div class="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-500/35 flex items-center justify-center text-sky-400">
                <svg lucideGlobe class="w-4 h-4"></svg>
              </div>
              <div class="text-left">
                <span class="block text-sky-100 group-hover:text-white transition-colors">{{ 'auth.contentdbTitle' | translate }}</span>
                <span class="block text-[10px] text-sky-400 font-normal">{{ 'auth.contentdbDesc' | translate }}</span>
              </div>
            </div>
            <svg lucideChevronRight class="w-4 h-4 text-sky-400 group-hover:translate-x-0.5 transition-transform"></svg>
          </button>

          <!-- 2. GitHub (GitHub Monochrome Slate / White) -->
          <button
            type="button"
            (click)="signIn('github')"
            [class.ring-2]="authService.selectedProvider() === 'github'"
            [class.ring-slate-300]="authService.selectedProvider() === 'github'"
            class="w-full p-3 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-slate-500/35 backdrop-blur-md text-white font-bold text-xs flex items-center justify-between transition shadow group cursor-pointer">
            <div class="flex items-center gap-3">
              <div class="w-8 h-8 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center text-slate-100">
                <svg lucideGitBranch class="w-4 h-4"></svg>
              </div>
              <div class="text-left">
                <span class="block text-slate-100 group-hover:text-white transition-colors">{{ 'auth.githubTitle' | translate }}</span>
                <span class="block text-[10px] text-slate-400 font-normal">{{ 'auth.githubDesc' | translate }}</span>
              </div>
            </div>
            <svg lucideChevronRight class="w-4 h-4 text-slate-300 group-hover:translate-x-0.5 transition-transform"></svg>
          </button>

          <!-- 3. Codeberg (Codeberg Official Iceberg Blue / Indigo) -->
          <button
            type="button"
            (click)="signIn('codeberg')"
            [class.ring-2]="authService.selectedProvider() === 'codeberg'"
            [class.ring-indigo-400]="authService.selectedProvider() === 'codeberg'"
            class="w-full p-3 rounded-xl bg-indigo-950/45 hover:bg-indigo-900/55 border border-indigo-500/35 backdrop-blur-md text-white font-bold text-xs flex items-center justify-between transition shadow group cursor-pointer">
            <div class="flex items-center gap-3">
              <div class="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-500/35 flex items-center justify-center text-indigo-300">
                <svg lucideGitBranch class="w-4 h-4"></svg>
              </div>
              <div class="text-left">
                <span class="block text-indigo-100 group-hover:text-white transition-colors">{{ 'auth.codebergTitle' | translate }}</span>
                <span class="block text-[10px] text-indigo-300 font-normal">{{ 'auth.codebergDesc' | translate }}</span>
              </div>
            </div>
            <svg lucideChevronRight class="w-4 h-4 text-indigo-300 group-hover:translate-x-0.5 transition-transform"></svg>
          </button>

          <!-- 4. GitLab (GitLab Official Fox Orange) -->
          <button
            type="button"
            (click)="signIn('gitlab')"
            [class.ring-2]="authService.selectedProvider() === 'gitlab'"
            [class.ring-orange-400]="authService.selectedProvider() === 'gitlab'"
            class="w-full p-3 rounded-xl bg-orange-950/40 hover:bg-orange-900/50 border border-orange-500/35 backdrop-blur-md text-white font-bold text-xs flex items-center justify-between transition shadow group cursor-pointer">
            <div class="flex items-center gap-3">
              <div class="w-8 h-8 rounded-lg bg-orange-500/20 border border-orange-500/35 flex items-center justify-center text-orange-400">
                <svg lucideGitBranch class="w-4 h-4"></svg>
              </div>
              <div class="text-left">
                <span class="block text-orange-100 group-hover:text-white transition-colors">{{ 'auth.gitlabTitle' | translate }}</span>
                <span class="block text-[10px] text-orange-400 font-normal">{{ 'auth.gitlabDesc' | translate }}</span>
              </div>
            </div>
            <svg lucideChevronRight class="w-4 h-4 text-orange-400 group-hover:translate-x-0.5 transition-transform"></svg>
          </button>

          <!-- 5. Mesehub - git.minetest.land (Gitea / Mese Emerald Green) -->
          <button
            type="button"
            (click)="signIn('mesehub')"
            [class.ring-2]="authService.selectedProvider() === 'mesehub'"
            [class.ring-emerald-400]="authService.selectedProvider() === 'mesehub'"
            class="w-full p-3 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-500/35 backdrop-blur-md text-white font-bold text-xs flex items-center justify-between transition shadow group cursor-pointer">
            <div class="flex items-center gap-3">
              <div class="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/35 flex items-center justify-center text-emerald-400">
                <svg lucideGitBranch class="w-4 h-4"></svg>
              </div>
              <div class="text-left">
                <span class="block text-emerald-100 group-hover:text-white transition-colors">{{ 'auth.mesehubTitle' | translate }}</span>
                <span class="block text-[10px] text-emerald-400 font-normal">{{ 'auth.mesehubDesc' | translate }}</span>
              </div>
            </div>
            <svg lucideChevronRight class="w-4 h-4 text-emerald-400 group-hover:translate-x-0.5 transition-transform"></svg>
          </button>
        </div>

        <!-- Collapsible Direct Author / Community Handle Sign-In (Collapsed by Default) -->
        <div class="rounded-2xl glass-panel overflow-hidden transition-all">
          <div class="w-full px-4 py-3 flex items-center justify-between gap-2">
            <button
              type="button"
              (click)="toggleDirectSignIn()"
              [attr.aria-expanded]="isDirectSignInExpanded()"
              class="flex-1 flex items-center justify-between gap-2 text-left text-xs font-bold text-sky-400 hover:text-sky-300 transition cursor-pointer">
              <span class="flex items-center gap-2">
                <svg lucideUser class="w-4 h-4 flex-shrink-0"></svg>
                <span>{{ 'auth.directLoginTitle' | translate }}</span>
              </span>
              <svg
                lucideChevronDown
                [class]="isDirectSignInExpanded() ? 'w-4 h-4 text-slate-400 rotate-180 transition-transform duration-200' : 'w-4 h-4 text-slate-400 transition-transform duration-200'">
              </svg>
            </button>
            <button
              type="button"
              (click)="$event.stopPropagation()"
              [appTooltip]="'auth.directLoginDesc' | translate"
              aria-label="About direct sign-in"
              class="text-slate-400 hover:text-sky-300 transition cursor-help p-0.5">
              <svg lucideInfo class="w-3.5 h-3.5"></svg>
            </button>
          </div>

          @if (isDirectSignInExpanded()) {
            <form [formRoot]="directLoginForm" (submit)="$event.preventDefault(); onDirectSignIn()" class="px-4 pb-4 pt-2 border-t border-white/10 space-y-3.5 animate-in fade-in duration-150">
              <!-- Field 1: Provider & Username -->
              <div class="space-y-1.5">
                <label for="auth-handle-input" class="block text-[11px] font-semibold text-slate-300">
                  {{ 'auth.platformAndUsernameLabel' | translate }}
                </label>
                <div class="flex gap-2">
                  <select
                    [value]="authService.selectedProvider()"
                    (change)="authService.setSelectedProvider($any($event.target).value)"
                    name="selectedProvider"
                    aria-label="Select forge provider"
                    class="glass-input rounded-xl px-2.5 py-2 text-xs text-white font-semibold focus:outline-none cursor-pointer">
                    <option value="contentdb" class="bg-slate-900">ContentDB</option>
                    <option value="github" class="bg-slate-900">GitHub</option>
                    <option value="codeberg" class="bg-slate-900">Codeberg</option>
                    <option value="gitlab" class="bg-slate-900">GitLab</option>
                    <option value="mesehub" class="bg-slate-900">Mesehub (git.minetest.land)</option>
                  </select>
                  <input
                    #handleInputEl
                    id="auth-handle-input"
                    type="text"
                    [formField]="directLoginForm.handleInput"
                    autocomplete="off"
                    autocapitalize="off"
                    autocorrect="off"
                    spellcheck="false"
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    [placeholder]="'auth.usernamePlaceholder' | translate"
                    class="flex-1 min-w-0 glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-mono"
                  />
                </div>
              </div>

              <!-- Field 2: Required Access Token / API Key with Zero-Storage Security Guarantee Tooltip -->
              <div class="space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <label for="auth-token-input" class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <svg lucideKeyRound class="w-3 h-3 text-slate-400"></svg>
                    <span>{{ 'auth.tokenLabel' | translate }}</span>
                    <span class="text-[10px] font-normal text-amber-400">{{ 'auth.tokenRequiredBadge' | translate }}</span>
                  </label>
                  <button
                    type="button"
                    data-testid="auth-token-security-tooltip-btn"
                    (click)="$event.stopPropagation()"
                    [appTooltip]="'auth.tokenSecurityTooltip' | translate"
                    [appTooltipTap]="true"
                    aria-label="How is my access token handled securely?"
                    class="text-slate-400 hover:text-sky-300 transition flex items-center gap-1 text-[10px] cursor-help">
                    <svg lucideInfo class="w-3.5 h-3.5"></svg>
                  </button>
                </div>
                <input
                  #tokenInputEl
                  id="auth-token-input"
                  type="password"
                  [formField]="directLoginForm.tokenInput"
                  autocomplete="off"
                  autocapitalize="off"
                  autocorrect="off"
                  spellcheck="false"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  [placeholder]="'auth.tokenPlaceholder' | translate"
                  class="w-full glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-mono"
                />
                <p data-testid="auth-token-scope-hint" class="text-[10.5px] text-slate-400 leading-snug">
                  @switch (authService.selectedProvider()) {
                    @case ('github') { {{ 'auth.tokenScopeHintGithub' | translate }} }
                    @case ('codeberg') { {{ 'auth.tokenScopeHintForgejo' | translate }} }
                    @case ('mesehub') { {{ 'auth.tokenScopeHintForgejo' | translate }} }
                    @case ('gitlab') { {{ 'auth.tokenScopeHintGitlab' | translate }} }
                    @default { {{ 'auth.tokenScopeHintContentdb' | translate }} }
                  }
                </p>
              </div>

              <button
                type="submit"
                [disabled]="authService.isLoading() || authService.isOAuthRedirecting() || !handleInput.trim() || !tokenInput.trim()"
                class="w-full py-2.5 rounded-xl glass-btn-sky disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer">
                @if (authService.isLoading()) {
                  <app-frosted-preloader variant="inline" size="sm" [label]="'auth.signingIn' | translate"></app-frosted-preloader>
                } @else {
                  <span>{{ 'auth.directLoginBtn' | translate }}</span>
                }
              </button>
            </form>
          }
        </div>

        <p class="text-center text-[11px] text-slate-500">
          {{ 'auth.footerNote' | translate }}
        </p>

      </div>

    </div>
  `
})
export class AuthModalComponent implements OnDestroy {
  readonly authService = inject(AuthService);

  readonly handleInputEl = viewChild<ElementRef<HTMLInputElement>>('handleInputEl');
  readonly tokenInputEl = viewChild<ElementRef<HTMLInputElement>>('tokenInputEl');

  readonly directLoginModel = signal({ handleInput: '', tokenInput: '' });
  readonly directLoginForm = form(this.directLoginModel, path => {
    required(path.handleInput);
    required(path.tokenInput);
  });

  get handleInput(): string {
    return this.directLoginModel().handleInput;
  }
  set handleInput(value: string) {
    this.directLoginModel.update(m => ({ ...m, handleInput: value }));
  }

  get tokenInput(): string {
    return this.directLoginModel().tokenInput;
  }
  set tokenInput(value: string) {
    this.directLoginModel.update(m => ({ ...m, tokenInput: value }));
  }

  readonly localError = signal<string | null>(null);
  readonly isDirectSignInExpanded = signal<boolean>(
    this.shouldAutoExpandForAuthError(this.authService.authError()) || this.authService.expandDirectSignInOnOpen()
  );

  constructor() {
    effect(() => {
      if (this.authService.expandDirectSignInOnOpen() || this.shouldAutoExpandForAuthError(this.authService.authError())) {
        this.isDirectSignInExpanded.set(true);
        setTimeout(() => {
          this.handleInputEl()?.nativeElement?.focus({ preventScroll: true });
        }, 0);
      }
    });
  }

  private shouldAutoExpandForAuthError(err: string | null): boolean {
    return Boolean(err && (err === 'oauth_not_configured' || err.includes('Direct Author / Community Sign-In')));
  }

  ngOnDestroy(): void {
    this.clearSensitiveTokenFromMemory();
  }

  private clearSensitiveTokenFromMemory(): void {
    this.tokenInput = '';
    const tokenEl = this.tokenInputEl()?.nativeElement;
    if (tokenEl) {
      tokenEl.value = '';
    }
  }

  toggleDirectSignIn(): void {
    this.isDirectSignInExpanded.update(v => !v);
  }

  async signIn(provider: GitProvider): Promise<void> {
    this.authService.setSelectedProvider(provider);
    this.localError.set(null);

    if (!this.authService.isOAuthConfigured(provider)) {
      await this.authService.ensureOAuthConfigLoaded();
    }

    // If OAuth credentials are configured on Cloudflare for this provider, redirect to 1-click OAuth
    if (this.authService.isOAuthConfigured(provider)) {
      this.clearSensitiveTokenFromMemory();
      this.authService.loginWith(provider, this.handleInput.trim() || undefined);
      return;
    }

    // If OAuth Client ID is not configured, seamlessly expand Direct Provider Sign-In without a broken redirect:
    this.isDirectSignInExpanded.set(true);
    if (this.handleInput.trim() && this.tokenInput.trim()) {
      await this.onDirectSignIn();
    } else {
      setTimeout(() => {
        this.handleInputEl()?.nativeElement?.focus({ preventScroll: true });
      }, 0);
    }
  }

  async onDirectSignIn(): Promise<void> {
    const cleanHandle = this.handleInput.trim();
    const oneTimeToken = this.tokenInput.trim();
    if (!cleanHandle || !oneTimeToken) return;

    // Immediately wipe the one-time token from component memory & DOM before awaiting network I/O
    this.clearSensitiveTokenFromMemory();
    this.localError.set(null);

    const res = await this.authService.loginWithHandle(
      this.authService.selectedProvider(),
      cleanHandle,
      oneTimeToken
    );
    if (!res.success && res.message) {
      this.localError.set(res.message);
    }
  }
}

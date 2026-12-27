import { Injectable, signal, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  AuthUser,
  GitProvider,
  ModerationReport,
  LuantiPackage,
  RegisteredMemberSummary
} from '../models/package.model';
import { SettingsService } from './settings.service';
import { PwaService } from './pwa.service';

export function sanitizeUserFacingError(
  rawError: any,
  fallbackMessage = 'A temporary error occurred. Please try again in a moment.'
): string {
  const raw = typeof rawError === 'string' ? rawError.trim() : String(rawError?.message || '').trim();
  if (!raw) return fallbackMessage;

  const sensitivePattern =
    /\b(D1_[A-Z_]*|SQLITE_[A-Z_]*|SQLITE\b|no such table|no such column|has no column named|table [a-z0-9_]+ has no|UNIQUE constraint failed|FOREIGN KEY constraint failed|NOT NULL constraint failed|CHECK constraint failed|SYNTAX_ERROR|near ".+": syntax error|PRAGMA\b|ALTER TABLE\b|INSERT INTO\b|UPDATE [a-z0-9_]+ SET|DELETE FROM\b|SELECT .+ FROM|TypeError:|ReferenceError:|SyntaxError:|RangeError:|Cannot read propert(y|ies) of|Workers? runtime|cloudflare-internal|invalid token payload|token exchange failed|user profile fetch failed|whoami fetch failed|anti-bot challenge|anubis_challenge|Invalid OAuth CSRF state|bad_verification_code|invalid_grant|invalid_client|redirect_uri_mismatch|Unexpected token|JSON\.parse|Failed to fetch|NetworkError|Load failed|AbortError|HTTP [45]\d\d)\b/i;

  const lower = raw.toLowerCase();
  if (
    sensitivePattern.test(raw) ||
    lower.startsWith('<!doctype') ||
    lower.startsWith('<html') ||
    /\bat\s+[a-zA-Z0-9_.$]+\s*\(/.test(raw)
  ) {
    return fallbackMessage;
  }

  return raw;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  contentdb: 'ContentDB',
  github: 'GitHub',
  codeberg: 'Codeberg',
  gitlab: 'GitLab',
  mesehub: 'Mesehub'
};

export function formatFriendlyAuthError(
  rawError: string,
  provider?: GitProvider | string | null
): string {
  const trimmed = (rawError || '').trim();
  if (!trimmed) {
    return 'We couldn\'t complete sign-in right now. Please try again in a moment.';
  }
  if (trimmed === 'oauth_not_configured') {
    return 'oauth_not_configured';
  }

  const lower = trimmed.toLowerCase();
  const providerLabel = (provider && PROVIDER_DISPLAY_NAMES[provider.toLowerCase()]) || 'the selected provider';

  if (
    lower === 'auth_cancelled' ||
    lower.includes('no authorization code') ||
    lower.includes('access_denied') ||
    lower.includes('cancelled') ||
    lower.includes('canceled')
  ) {
    return 'Sign-in was cancelled before completion. Please try again whenever you are ready.';
  }

  if (
    lower === 'session_expired' ||
    lower.includes('csrf') ||
    lower.includes('state') ||
    lower.includes('expired')
  ) {
    return 'Your sign-in session expired. Please try signing in again.';
  }

  if (
    lower === 'provider_busy' ||
    lower.includes('429') ||
    lower.includes('503') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return `${providerLabel} is temporarily busy. Please wait a moment and try signing in again.`;
  }

  if (
    lower === 'provider_unavailable' ||
    lower.includes('token') ||
    lower.includes('payload') ||
    lower.includes('challenge') ||
    lower.includes('anubis') ||
    lower.includes('profile fetch') ||
    lower.includes('whoami') ||
    lower.includes('invalid_grant') ||
    lower.includes('invalid_client') ||
    lower.includes('bad_verification_code') ||
    lower.includes('redirect_uri') ||
    lower.includes('http ') ||
    lower.includes('auth failure') ||
    lower.includes('unsupported provider')
  ) {
    return `We couldn't complete sign-in with ${providerLabel} right now. Please try again in a moment, or use Direct Author / Community Sign-In below.`;
  }

  return sanitizeUserFacingError(
    trimmed,
    `We couldn't complete sign-in with ${providerLabel} right now. Please try again in a moment, or use Direct Author / Community Sign-In below.`
  );
}

export type ProfileDrawerTab = 'packages' | 'favorites' | 'account' | 'moderation' | 'promotions';

export interface PackageGitSyncStatus {
  state: 'syncing' | 'synced' | 'failed' | 'conflict';
  message?: string;
}

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly settingsService = inject(SettingsService);
  private readonly pwaService = inject(PwaService);
  private readonly router = inject(Router, { optional: true });
  private profileHistoryNavigator?: (action: 'open' | 'close' | 'tab', tab?: ProfileDrawerTab) => void;
  private packageNotificationNavigator?: (data: {
    packageId: string;
    modalSection?: 'reviews' | 'releases';
    reviewId?: string;
    expandReleaseNotes?: boolean;
  }) => void;

  registerProfileHistoryNavigator(
    fn: (action: 'open' | 'close' | 'tab', tab?: ProfileDrawerTab) => void
  ): void {
    this.profileHistoryNavigator = fn;
  }

  registerPackageNotificationNavigator(
    fn: (data: {
      packageId: string;
      modalSection?: 'reviews' | 'releases';
      reviewId?: string;
      expandReleaseNotes?: boolean;
    }) => void
  ): void {
    this.packageNotificationNavigator = fn;
  }

  private readonly _currentUser = signal<AuthUser | null>(null);
  private readonly _isAuthModalOpen = signal<boolean>(false);
  private readonly _isProfileDrawerOpen = signal<boolean>(false);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isOAuthRedirecting = signal<boolean>(false);
  private readonly _isCompletingOAuth = signal<boolean>(false);
  private readonly _authError = signal<string | null>(null);
  private readonly _selectedProvider = signal<GitProvider>('contentdb');
  private readonly _oauthProviders = signal<Record<string, boolean>>({});
  private readonly _moderationReports = signal<ModerationReport[]>([]);
  private readonly _myReports = signal<ModerationReport[]>([]);
  private readonly _myReportsPage = signal<number>(1);
  private readonly _myReportsPageSize = signal<number>(5);
  private readonly _myReportsTotal = signal<number>(0);
  private readonly _myReportsTotalPages = signal<number>(1);
  private readonly _delistedPackages = signal<LuantiPackage[]>([]);
  private readonly _registeredMembers = signal<RegisteredMemberSummary[]>([]);
  private readonly _registeredMembersCount = signal<number>(0);
  private readonly _moderationPage = signal<number>(1);
  private readonly _moderationPageSize = signal<number>(10);
  private readonly _moderationTotal = signal<number>(0);
  private readonly _moderationTotalPages = signal<number>(1);
  private readonly _moderationStatusFilter = signal<'open' | 'closed' | 'delisted' | 'members'>('open');
  private readonly _moderationReasonFilter = signal<string>('all');
  private readonly _closedReportsCount = signal<number>(0);
  private readonly _requestedDrawerTab = signal<ProfileDrawerTab | null>(null);
  private readonly _activeProfileTab = signal<ProfileDrawerTab>('packages');
  private readonly _expandDirectSignInOnOpen = signal<boolean>(false);
  readonly requestAccountDeleteConfirm = signal<boolean>(false);
  readonly expandDirectSignInOnOpen = this._expandDirectSignInOnOpen.asReadonly();
  readonly isSyncingAuthorGit = signal<boolean>(false);
  readonly syncAuthorGitProgress = signal<{ processed: number; total: number } | null>(null);
  readonly packageSyncStatuses = signal<Record<string, PackageGitSyncStatus>>({});
  private lastModerationFetchAt = 0;
  private lastModerationFetchKey = '';
  private lastMyReportsFetchAt = 0;
  private lastAuthFetchAt = 0;
  private inFlightInitAuth: Promise<void> | null = null;

  readonly currentUser = this._currentUser.asReadonly();
  readonly isAuthModalOpen = this._isAuthModalOpen.asReadonly();
  readonly isProfileDrawerOpen = this._isProfileDrawerOpen.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isOAuthRedirecting = this._isOAuthRedirecting.asReadonly();
  readonly isCompletingOAuth = this._isCompletingOAuth.asReadonly();
  readonly isBusyAuthenticating = computed(
    () =>
      this._isOAuthRedirecting() ||
      this._isCompletingOAuth() ||
      (this._isLoading() && (this._isProfileDrawerOpen() || this._isAuthModalOpen()))
  );
  readonly authError = this._authError.asReadonly();
  readonly selectedProvider = this._selectedProvider.asReadonly();
  readonly oauthProviders = this._oauthProviders.asReadonly();
  readonly moderationReports = this._moderationReports.asReadonly();
  readonly myReports = this._myReports.asReadonly();
  readonly myReportsPage = this._myReportsPage.asReadonly();
  readonly myReportsPageSize = this._myReportsPageSize.asReadonly();
  readonly myReportsTotal = this._myReportsTotal.asReadonly();
  readonly myReportsTotalPages = this._myReportsTotalPages.asReadonly();
  readonly delistedPackages = this._delistedPackages.asReadonly();
  readonly registeredMembers = this._registeredMembers.asReadonly();
  readonly registeredMembersCount = this._registeredMembersCount.asReadonly();
  readonly moderationPage = this._moderationPage.asReadonly();
  readonly moderationPageSize = this._moderationPageSize.asReadonly();
  readonly moderationTotal = this._moderationTotal.asReadonly();
  readonly moderationTotalPages = this._moderationTotalPages.asReadonly();
  readonly moderationStatusFilter = this._moderationStatusFilter.asReadonly();
  readonly moderationReasonFilter = this._moderationReasonFilter.asReadonly();
  readonly closedReportsCount = this._closedReportsCount.asReadonly();
  readonly requestedDrawerTab = this._requestedDrawerTab.asReadonly();
  readonly activeProfileTab = this._activeProfileTab.asReadonly();

  readonly isLoggedIn = computed(() => this._currentUser() !== null);
  readonly isAdmin = computed(() => {
    const u = this._currentUser();
    if (!u) return false;
    const hasAdminFlag = Boolean(u.is_admin || u.role === 'admin');
    if (!hasAdminFlag) return false;
    // If identities array is populated, require at least one cryptographically verified identity
    if (Array.isArray(u.identities) && u.identities.length > 0) {
      return u.identities.some(id => Boolean(id.verified));
    }
    return hasAdminFlag;
  });
  readonly openReportsCount = computed(() => this._currentUser()?.open_reports_count || 0);
  readonly linkedIdentities = computed(() => this._currentUser()?.identities || []);
  private backgroundAuthDigestTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.pwaService.registerNotificationClickHandler((data: any) => {
      if (data?.targetTab) {
        this._requestedDrawerTab.set(data.targetTab);
        this.openProfileDrawer();
        return;
      }
      if (data?.packageId && typeof data.packageId === 'string') {
        const [author, name] = data.packageId.split('/');
        if (author && name) {
          this.closeProfileDrawer(false);
          if (this.packageNotificationNavigator) {
            this.packageNotificationNavigator(data);
          }
          const queryParams: Record<string, string> = {};
          if (data.modalSection === 'reviews' || data.modalSection === 'releases') {
            queryParams['tab'] = data.modalSection;
          }
          if (data.reviewId && typeof data.reviewId === 'string') {
            queryParams['reviewId'] = data.reviewId;
          }
          if (data.expandReleaseNotes) {
            queryParams['notes'] = '1';
          }
          if (this.router) {
            if (Object.keys(queryParams).length > 0) {
              this.router.navigate(['/package', author, name], { queryParams });
            } else {
              this.router.navigate(['/package', author, name]);
            }
          } else if (!this.packageNotificationNavigator && typeof window !== 'undefined') {
            const qs = new URLSearchParams(queryParams).toString();
            window.location.href = `/package/${encodeURIComponent(author)}/${encodeURIComponent(name)}${qs ? '?' + qs : ''}`;
          }
          return;
        }
      }
      if (data?.ctaUrl && typeof data.ctaUrl === 'string') {
        const rawUrl = data.ctaUrl.trim();
        if (rawUrl) {
          this.closeProfileDrawer(false);
          if (rawUrl.startsWith('/') && !rawUrl.startsWith('//') && !rawUrl.startsWith('/\\')) {
            if (this.router) {
              this.router.navigateByUrl(rawUrl).catch(() => {});
            } else if (typeof window !== 'undefined') {
              window.location.href = rawUrl;
            }
            return;
          }
          if (typeof window !== 'undefined' && /^https:\/\//i.test(rawUrl)) {
            try {
              const parsed = new URL(rawUrl, window.location.origin);
              if (parsed.protocol === 'https:') {
                if (parsed.origin === window.location.origin && this.router) {
                  this.router.navigateByUrl(parsed.pathname + parsed.search + parsed.hash).catch(() => {});
                } else {
                  window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
                }
                return;
              }
            } catch {
              // Fall through
            }
          }
        }
      }
      this.openProfileDrawer();
    });
    this.handleUrlAuthParams();
    this.initAuth();
    this.initBackgroundAuthDigestRefresh();
  }

  private sanitizeClientReturnPath(rawPath?: string | null): string | undefined {
    if (!rawPath || typeof rawPath !== 'string') return undefined;
    const trimmed = rawPath.trim();
    if (
      !trimmed.startsWith('/') ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('/\\') ||
      /[\r\n\0]/.test(trimmed) ||
      trimmed.length > 240
    ) {
      return undefined;
    }
    try {
      const baseOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://luantihub.org';
      const parsed = new URL(trimmed, baseOrigin);
      if (parsed.origin !== baseOrigin) return undefined;
      parsed.searchParams.delete('auth_success');
      parsed.searchParams.delete('auth_error');
      parsed.searchParams.delete('provider');
      const qs = parsed.searchParams.toString();
      return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
    } catch {
      return undefined;
    }
  }

  private isNonDrawerReturnRoute(path?: string | null): boolean {
    if (!path) return false;
    return (
      path.startsWith('/package/') ||
      path.startsWith('/packages/') ||
      path.startsWith('/submit') ||
      path.startsWith('/author/') ||
      path.startsWith('/analytics') ||
      path.startsWith('/setup')
    );
  }

  private resolveOAuthReturnPath(explicitReturnTo?: string): string | undefined {
    const cleanExplicit = this.sanitizeClientReturnPath(explicitReturnTo || this.pendingAuthReturnTo);
    if (cleanExplicit && cleanExplicit !== '/') {
      return cleanExplicit;
    }

    let isAccountDeleteFlow = this.requestAccountDeleteConfirm();
    try {
      if (!isAccountDeleteFlow && typeof sessionStorage !== 'undefined') {
        isAccountDeleteFlow = sessionStorage.getItem('lh_oauth_account_delete') === '1';
      }
    } catch {
      // Ignore storage error
    }
    if (isAccountDeleteFlow) {
      return '/profile?tab=account&confirm_delete=1';
    }

    if (this.returnToProfileDrawerOnAuthClose || this._isProfileDrawerOpen()) {
      const tab: ProfileDrawerTab = this.returnToProfileDrawerOnAuthClose
        ? 'account'
        : this._activeProfileTab();
      return tab && tab !== 'packages' ? `/profile?tab=${encodeURIComponent(tab)}` : '/profile';
    }

    if (typeof window !== 'undefined') {
      const currentPath = window.location.pathname || '/';
      if (this.isNonDrawerReturnRoute(currentPath)) {
        return this.sanitizeClientReturnPath(currentPath + (window.location.search || ''));
      }
    }

    return undefined;
  }

  protected navigateToUrl(url: string): void {
    if (typeof window !== 'undefined') {
      window.location.href = url;
    }
  }

  private initBackgroundAuthDigestRefresh(): void {
    if (typeof window === 'undefined') return;

    const isUnitTestEnv =
      typeof (globalThis as any).__karma__ !== 'undefined' ||
      typeof (globalThis as any).jasmine !== 'undefined' ||
      typeof (globalThis as any).vi !== 'undefined' ||
      typeof (globalThis as any).__vitest_worker__ !== 'undefined';

    if (!isUnitTestEnv) {
      if (this.backgroundAuthDigestTimer) {
        clearInterval(this.backgroundAuthDigestTimer);
      }
      const DIGEST_INTERVAL_MS = 30 * 60 * 1000;
      this.backgroundAuthDigestTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        if (this.isLoggedIn() && this.pwaService.isOnline()) {
          this.initAuth(true).catch(() => {});
        }
      }, DIGEST_INTERVAL_MS);

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (
            document.visibilityState === 'visible' &&
            this.isLoggedIn() &&
            this.pwaService.isOnline() &&
            this.lastAuthFetchAt > 0 &&
            Date.now() - this.lastAuthFetchAt >= DIGEST_INTERVAL_MS
          ) {
            this.initAuth(true).catch(() => {});
          }
        });
      }
    }
  }

  setSelectedProvider(provider: GitProvider): void {
    this._selectedProvider.set(provider);
  }

  isOAuthConfigured(provider: GitProvider): boolean {
    return Boolean(this._oauthProviders()[provider]);
  }

  async ensureOAuthConfigLoaded(): Promise<void> {
    if (this.inFlightInitAuth) {
      await this.inFlightInitAuth;
    }
  }

  private handleUrlAuthParams(): void {
    if (typeof window === 'undefined' || !window.location?.search) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const authError = params.get('auth_error');
      const authSuccess = params.get('auth_success');
      const confirmDelete = params.get('confirm_delete') === '1';
      const tabParam = params.get('tab');
      const providerParam = params.get('provider') as GitProvider | null;
      if (providerParam && ['codeberg', 'mesehub', 'gitlab', 'github', 'contentdb'].includes(providerParam)) {
        this._selectedProvider.set(providerParam);
      }
      if (authError) {
        this.clearAuthCache();
        this._isCompletingOAuth.set(false);
        this._authError.set(formatFriendlyAuthError(authError, providerParam || this._selectedProvider()));
        this._isAuthModalOpen.set(true);
      } else if (authSuccess) {
        this.clearAuthCache();
        this._isCompletingOAuth.set(true);
        let returnedToNonDrawerRoute = this.isNonDrawerReturnRoute(window.location.pathname);

        if (
          window.location.pathname === '/profile' &&
          tabParam &&
          ['packages', 'favorites', 'account', 'moderation', 'promotions'].includes(tabParam)
        ) {
          this._activeProfileTab.set(tabParam as ProfileDrawerTab);
          this._requestedDrawerTab.set(tabParam as ProfileDrawerTab);
        }

        if (confirmDelete) {
          this._activeProfileTab.set('account');
          this._requestedDrawerTab.set('account');
          this.requestAccountDeleteConfirm.set(true);
          returnedToNonDrawerRoute = false;
        }

        try {
          if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('lh_oauth_account_delete') === '1') {
            sessionStorage.removeItem('lh_oauth_account_delete');
            this._activeProfileTab.set('account');
            this._requestedDrawerTab.set('account');
            this.requestAccountDeleteConfirm.set(true);
            returnedToNonDrawerRoute = false;
          }
          const savedPath = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('lh_oauth_return_path') : null;
          if (savedPath) {
            sessionStorage.removeItem('lh_oauth_return_path');
            const cleanSaved = this.sanitizeClientReturnPath(savedPath);
            if (cleanSaved && this.isNonDrawerReturnRoute(cleanSaved)) {
              returnedToNonDrawerRoute = true;
              if (window.location.pathname === '/' && this.router) {
                setTimeout(() => this.router?.navigateByUrl(cleanSaved), 0);
              }
            }
          }
        } catch {
          // Ignore storage error
        }
        if (!returnedToNonDrawerRoute) {
          this._isProfileDrawerOpen.set(true);
        }
      }
      if (authError || authSuccess) {
        params.delete('auth_error');
        params.delete('auth_success');
        params.delete('provider');
        params.delete('confirm_delete');
        const cleanQuery = params.toString();
        const cleanUrl = window.location.pathname + (cleanQuery ? `?${cleanQuery}` : '');
        window.history.replaceState({}, '', cleanUrl);
      }
    } catch {
      // Ignore URL parse error
    }
  }

  clearAuthCache(): void {
    this.lastAuthFetchAt = 0;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('lh_auth_cache_v1');
        sessionStorage.removeItem('lh_auth_cache_v2');
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('lh_local_user');
      }
    } catch {
      // Ignore storage error
    }
  }

  /**
   * Checks whether the currently authenticated user has a cryptographically verified
   * identity on the target Git forge (or is an admin) matching the repository owner.
   */
  hasVerifiedProviderOwnership(provider: GitProvider, repoOwner?: string): boolean {
    const user = this._currentUser();
    if (!user) return false;
    if (this.isAdmin()) return true;

    const verifiedOnProvider = (user.identities || []).filter(
      id => id.provider === provider && Boolean(id.verified)
    );
    if (verifiedOnProvider.length === 0) return false;
    if (!repoOwner) return true;

    const targetOwner = repoOwner.trim().toLowerCase();
    return verifiedOnProvider.some(id => id.username.trim().toLowerCase() === targetOwner);
  }

  inferPackageProvider(pkg?: Partial<LuantiPackage> | null): GitProvider {
    const explicit = String(pkg?.provider || '').trim().toLowerCase();
    if (
      explicit === 'github' ||
      explicit === 'codeberg' ||
      explicit === 'gitlab' ||
      explicit === 'mesehub' ||
      explicit === 'contentdb'
    ) {
      return explicit;
    }
    const repoUrl = String(pkg?.repo_url || '').trim().toLowerCase();
    if (repoUrl.includes('github.com')) return 'github';
    if (repoUrl.includes('codeberg.org')) return 'codeberg';
    if (repoUrl.includes('gitlab.com')) return 'gitlab';
    if (repoUrl.includes('minetest.land')) return 'mesehub';
    return 'contentdb';
  }

  /**
   * Checks whether the current user is the cryptographically verified or claimed
   * author/owner of the given package.
   */
  isPackageAuthor(pkg?: Partial<LuantiPackage> | null): boolean {
    const user = this._currentUser();
    if (!user || !pkg) return false;

    const pkgAuthorId = String((pkg as any).author_id || '').trim();
    if (pkgAuthorId && user.id && !pkgAuthorId.startsWith('ext_') && pkgAuthorId === String(user.id)) {
      return true;
    }

    const provider = this.inferPackageProvider(pkg);
    const matchesVerifiedIdentityOnProvider = (ownerHandle: string): boolean => {
      const targetOwner = ownerHandle.trim().toLowerCase();
      if (!targetOwner) return false;
      return (user.identities || []).some(
        id =>
          id.provider === provider &&
          Boolean(id.verified) &&
          String(id.username || '').trim().toLowerCase() === targetOwner
      );
    };

    const pkgAuthor = String(pkg.author || (pkg as any).author_name || '').trim();
    if (pkgAuthor && matchesVerifiedIdentityOnProvider(pkgAuthor)) {
      return true;
    }

    if (pkg.repo_url) {
      try {
        const parts = new URL(pkg.repo_url).pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && matchesVerifiedIdentityOnProvider(parts[0])) {
          return true;
        }
      } catch {
        // ignore
      }
    }

    const pkgId = String(pkg.id || `${pkgAuthor}/${pkg.name || ''}`).toLowerCase();
    const isClaimedByCurrentUser = (user.packages || []).some((up: any) => {
      const upAuthor = up.author || up.author_name || user.username;
      const upId = String(up.id || `${upAuthor}/${up.name}`).toLowerCase();
      return upId === pkgId && (!up.author_id || String(up.author_id) === String(user.id));
    });
    if (isClaimedByCurrentUser) {
      return true;
    }

    return false;
  }

  /**
   * Checks whether the current user is an administrator or the cryptographically verified
   * owner of the given package on its hosting forge provider.
   */
  canManagePackage(pkg?: Partial<LuantiPackage> | null): boolean {
    const user = this._currentUser();
    if (!user || !pkg) return false;
    if (this.isAdmin()) return true;
    return this.isPackageAuthor(pkg);
  }

  /**
   * Public analytics model (matching ContentDB): any visitor can view package and author download analytics.
   */
  canViewAuthorAnalytics(username?: string | null): boolean {
    return Boolean(username && username.trim().length > 0);
  }

  async initAuth(forceRefresh = false): Promise<void> {
    const task = this.performInitAuth(forceRefresh);
    this.inFlightInitAuth = task;
    try {
      await task;
    } finally {
      if (this.inFlightInitAuth === task) {
        this.inFlightInitAuth = null;
      }
    }
  }

  private async performInitAuth(forceRefresh = false): Promise<void> {
    try {
      this._isLoading.set(true);
      this.clearLegacyBrowserAuthStorage();

      // Use in-memory cache only (never persist user profiles or identities in browser storage)
      if (!forceRefresh && this.lastAuthFetchAt > 0 && Date.now() - this.lastAuthFetchAt < 120_000) {
        return;
      }

      const res = await fetch('/api/auth/me', {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        this.settingsService.edgeApiAvailable.set(true);
        const data = await res.json();
        if (data?.oauthProviders && typeof data.oauthProviders === 'object') {
          this._oauthProviders.set(data.oauthProviders);
        }
        if (res.ok) {
          this.lastAuthFetchAt = Date.now();
          if (data.user) {
            this._currentUser.set(data.user);
            this.settingsService.isAuthenticatedSession.set(true);
            this.settingsService.mergeServerDownloads(data.user.downloads);
            await this.settingsService.mergeServerFavorites(data.user.favorites, data.user.id);
            this.processNotificationDigest(data.user);
            if (this.isAdmin() && !data.transientDbFallback) {
              this.fetchModerationQueue();
            }
            return;
          }
          // Genuine 200 OK unauthenticated response
          this._currentUser.set(null);
          this.settingsService.isAuthenticatedSession.set(false);
          if (this._isProfileDrawerOpen()) {
            this._isProfileDrawerOpen.set(false);
          }
          return;
        }
        // Transient server/database error (e.g. 500/503 D1 quota): preserve existing in-memory session if already logged in
        if (this._currentUser()) {
          return;
        }
      }

      if (!this._currentUser()) {
        this.settingsService.isAuthenticatedSession.set(false);
        if (this._isProfileDrawerOpen()) {
          this._isProfileDrawerOpen.set(false);
        }
      }
    } catch {
      // Offline / unauthenticated
    } finally {
      this._isLoading.set(false);
      this._isCompletingOAuth.set(false);
    }
  }

  private clearLegacyBrowserAuthStorage(): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('lh_auth_cache_v1');
        sessionStorage.removeItem('lh_auth_cache_v2');
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('lh_local_user');
      }
    } catch {
      // Ignore storage access errors
    }
  }

  private returnToPackageOnAuthClose = false;
  private returnToProfileDrawerOnAuthClose = false;
  private pendingAuthReturnTo: string | null = null;

  openAuthModal(
    fromPackageReview = false,
    options?: {
      allowWhenLoggedIn?: boolean;
      expandDirectSignIn?: boolean;
      preserveSelectedProvider?: boolean;
      returnToProfileDrawer?: boolean;
      returnTo?: string;
    }
  ): void {
    if (this.isBusyAuthenticating()) {
      return;
    }
    if (this._currentUser() && !options?.allowWhenLoggedIn) {
      this.openProfileDrawer();
      return;
    }
    if (options?.expandDirectSignIn && !options?.preserveSelectedProvider) {
      const linked = new Set((this._currentUser()?.identities || []).map(i => i.provider));
      const unlinkedOrder: GitProvider[] = ['contentdb', 'github', 'codeberg', 'gitlab', 'mesehub'];
      const firstUnlinked = unlinkedOrder.find(p => !linked.has(p));
      if (firstUnlinked) {
        this._selectedProvider.set(firstUnlinked);
      }
    }
    this.returnToPackageOnAuthClose = fromPackageReview;
    this.returnToProfileDrawerOnAuthClose = Boolean(options?.returnToProfileDrawer);
    this.pendingAuthReturnTo = this.sanitizeClientReturnPath(options?.returnTo) || null;
    this._expandDirectSignInOnOpen.set(Boolean(options?.expandDirectSignIn));
    this._authError.set(null);
    this._isAuthModalOpen.set(true);
  }

  closeAuthModal(restoreProfileDrawer = true): void {
    const shouldReturnToDrawer =
      restoreProfileDrawer && this.returnToProfileDrawerOnAuthClose && Boolean(this._currentUser());
    this._isAuthModalOpen.set(false);
    this._expandDirectSignInOnOpen.set(false);
    this._authError.set(null);
    this.returnToPackageOnAuthClose = false;
    this.returnToProfileDrawerOnAuthClose = false;
    this.pendingAuthReturnTo = null;
    if (shouldReturnToDrawer) {
      this._requestedDrawerTab.set('account');
      this.openProfileDrawer();
      return;
    }
    if (!this._isOAuthRedirecting() && !this.isLoggedIn()) {
      this.requestAccountDeleteConfirm.set(false);
      if (this._requestedDrawerTab() === 'account') {
        this._requestedDrawerTab.set(null);
      }
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem('lh_oauth_account_delete');
        }
      } catch {
        // Ignore storage error
      }
    }
  }

  openProfileDrawer(updateUrl = true, tab?: ProfileDrawerTab): void {
    const resolvedTab: ProfileDrawerTab = tab ?? this._requestedDrawerTab() ?? 'packages';
    this._activeProfileTab.set(resolvedTab);
    this._requestedDrawerTab.set(resolvedTab);
    this._isProfileDrawerOpen.set(true);
    if (this.isAdmin()) {
      this.fetchModerationQueue();
    }
    if (updateUrl) {
      if (this.profileHistoryNavigator) {
        this.profileHistoryNavigator('open', resolvedTab);
      } else if (this.router) {
        const savedY = typeof window !== 'undefined' ? window.scrollY : 0;
        this.router
          .navigate(['/profile'], {
            queryParams: { tab: resolvedTab !== 'packages' ? resolvedTab : null },
            queryParamsHandling: 'merge'
          })
          .then(() => {
            if (typeof window !== 'undefined' && savedY > 0 && window.scrollY !== savedY) {
              window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
            }
          });
      }
    }
  }

  selectProfileDrawerTab(tab: ProfileDrawerTab, updateUrl = true): void {
    this._activeProfileTab.set(tab);
    this._requestedDrawerTab.set(tab);
    if (updateUrl && this._isProfileDrawerOpen()) {
      if (this.profileHistoryNavigator) {
        this.profileHistoryNavigator('tab', tab);
      } else if (this.router) {
        const savedY = typeof window !== 'undefined' ? window.scrollY : 0;
        this.router
          .navigate(['/profile'], {
            queryParams: { tab: tab !== 'packages' ? tab : null },
            queryParamsHandling: 'merge'
          })
          .then(() => {
            if (typeof window !== 'undefined' && savedY > 0 && window.scrollY !== savedY) {
              window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
            }
          });
      }
    }
  }

  closeProfileDrawer(updateUrl = true): void {
    this._isProfileDrawerOpen.set(false);
    this._requestedDrawerTab.set(null);
    if (updateUrl) {
      if (this.profileHistoryNavigator) {
        this.profileHistoryNavigator('close');
      } else if (this.router && typeof window !== 'undefined' && window.location.pathname === '/profile') {
        const savedY = window.scrollY;
        this.router
          .navigate(['/'], {
            queryParams: { tab: null },
            queryParamsHandling: 'merge',
            replaceUrl: true
          })
          .then(() => {
            if (savedY > 0 && window.scrollY !== savedY) {
              window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
            }
          });
      }
    }
  }

  loginWith(
    provider: GitProvider,
    loginHint?: string,
    forceAccountSelect = true,
    options?: { returnTo?: string }
  ): void {
    this._selectedProvider.set(provider);
    this._authError.set(null);
    if (this.isOAuthConfigured(provider)) {
      if (this._isOAuthRedirecting()) return;
      this._isOAuthRedirecting.set(true);
      this.clearAuthCache();
      if (typeof window !== 'undefined') {
        const returnPath = this.resolveOAuthReturnPath(options?.returnTo);
        try {
          if (typeof sessionStorage !== 'undefined' && returnPath && this.isNonDrawerReturnRoute(returnPath)) {
            sessionStorage.setItem('lh_oauth_return_path', returnPath);
          }
        } catch {
          // Ignore storage error
        }
        const cleanHint = (loginHint || '').trim();
        const query = new URLSearchParams();
        if (cleanHint) query.set('login', cleanHint);
        if (forceAccountSelect) query.set('prompt', 'select_account');
        if (returnPath && returnPath !== '/') query.set('return_to', returnPath);

        const qs = query.toString();
        this.navigateToUrl(`/api/auth/${provider}/login${qs ? `?${qs}` : ''}`);
      }
      setTimeout(() => {
        this._isOAuthRedirecting.set(false);
      }, 4000);
      return;
    }
    const capturedReturnTo = options?.returnTo ?? this.resolveOAuthReturnPath();
    if (this.inFlightInitAuth) {
      void this.inFlightInitAuth.then(() => {
        if (this.isOAuthConfigured(provider)) {
          this.loginWith(provider, loginHint, forceAccountSelect, {
            ...options,
            returnTo: capturedReturnTo
          });
          return;
        }
        this.fallbackToDirectAuthModal(provider, capturedReturnTo);
      });
      return;
    }
    // When OAuth credentials are not configured for this origin/provider, open Auth Modal pre-selected to it
    this.fallbackToDirectAuthModal(provider, capturedReturnTo);
  }

  private fallbackToDirectAuthModal(provider: GitProvider, explicitReturnTo?: string): void {
    const wasInDrawer = this._isProfileDrawerOpen();
    if (wasInDrawer) {
      this.closeProfileDrawer(false);
    }
    this._selectedProvider.set(provider);
    this.openAuthModal(false, {
      allowWhenLoggedIn: true,
      expandDirectSignIn: true,
      preserveSelectedProvider: true,
      returnToProfileDrawer: wasInDrawer,
      returnTo: explicitReturnTo
    });
  }

  async loginWithHandle(provider: GitProvider, username: string, token?: string): Promise<{ success: boolean; message?: string }> {
    const cleanHandle = username.trim();
    const cleanToken = (token || '').trim();
    if (!cleanHandle) {
      return { success: false, message: 'Username is required.' };
    }

    try {
      this._isLoading.set(true);
      const res = await fetch('/api/auth/me', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          username: cleanHandle,
          token: cleanToken || undefined
        })
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          return {
            success: false,
            message: sanitizeUserFacingError(data.error, 'Could not verify account handle.')
          };
        }
        this.clearAuthCache();
        await this.initAuth(true);
        const stayOnPackage = this.returnToPackageOnAuthClose;
        const wasLinkingFromDrawer = this.returnToProfileDrawerOnAuthClose;
        this.closeAuthModal(false);
        if (!stayOnPackage) {
          if (wasLinkingFromDrawer) {
            this._requestedDrawerTab.set('account');
          }
          this.openProfileDrawer();
        }
        return { success: true };
      }

      // Fallback when running `ng serve` locally without Cloudflare Pages Worker (in-memory only)
      const localUser: AuthUser = {
        id: `local-${cleanHandle.toLowerCase()}`,
        username: cleanHandle,
        display_name: cleanHandle,
        avatar_url: provider === 'github' ? `https://github.com/${cleanHandle}.png` : 'logo.svg',
        bio: 'Luanti Community Member',
        role: 'user',
        is_admin: false,
        identities: [
          {
            provider,
            username: cleanHandle,
            profile_url: provider === 'contentdb'
              ? `https://content.luanti.org/users/${cleanHandle}/`
              : provider === 'mesehub'
                ? `https://git.minetest.land/${cleanHandle}`
                : provider === 'codeberg'
                  ? `https://codeberg.org/${cleanHandle}`
                  : `https://${provider}.com/${cleanHandle}`,
            verified: false
          }
        ],
        packages: []
      };
      this._currentUser.set(localUser);
      const stayOnPackage = this.returnToPackageOnAuthClose;
      const wasLinkingFromDrawer = this.returnToProfileDrawerOnAuthClose;
      this.closeAuthModal(false);
      if (!stayOnPackage) {
        if (wasLinkingFromDrawer) {
          this._requestedDrawerTab.set('account');
        }
        this.openProfileDrawer();
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, message: sanitizeUserFacingError(err, 'Connection error during sign-in.') };
    } finally {
      this._isLoading.set(false);
    }
  }

  /**
   * Inline verification used inside the Submit Modal to verify ownership of a Git provider account
   * via a read-only Personal Access Token over HTTPS without storing credentials in the browser
   * and without closing the Submit Modal.
   */
  async verifyProviderOwnershipInline(
    provider: GitProvider,
    username: string,
    token: string
  ): Promise<{ success: boolean; message?: string }> {
    const cleanHandle = username.trim();
    const cleanToken = token.trim();
    if (!cleanHandle || !cleanToken) {
      return {
        success: false,
        message: 'Both your Git provider username and a read-only Personal Access Token are required to verify ownership.'
      };
    }

    try {
      this._isLoading.set(true);
      const res = await fetch('/api/auth/me', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          provider,
          username: cleanHandle,
          token: cleanToken
        })
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (!res.ok) {
          return {
            success: false,
            message: sanitizeUserFacingError(data.error, 'Could not verify token against the Git provider API.')
          };
        }
        this.clearAuthCache();
        await this.initAuth(true);
        return { success: true };
      }

      return { success: false, message: 'Verification endpoint unavailable.' };
    } catch (err: any) {
      return {
        success: false,
        message: sanitizeUserFacingError(err, 'Network error while verifying repository ownership.')
      };
    } finally {
      this._isLoading.set(false);
    }
  }

  async updateProfile(payload: {
    display_name?: string;
    bio?: string;
    avatar_url?: string;
  }): Promise<{ success: boolean; message?: string }> {
    if (!this.isLoggedIn()) {
      return { success: false, message: 'Authentication required to update profile.' };
    }
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          return {
            success: false,
            message: sanitizeUserFacingError(data.error, 'Failed to update profile.')
          };
        }
        this.clearAuthCache();
        await this.initAuth(true);
        this.pwaService.showToast('profile.savedSuccess');
        return { success: true };
      }

      if (this.settingsService.edgeApiAvailable() && !res.ok) {
        return { success: false, message: 'Failed to update profile.' };
      }

      // Local in-memory fallback update (only when running `ng serve` without Edge worker)
      this._currentUser.update(u => {
        if (!u) return null;
        return {
          ...u,
          display_name: payload.display_name ?? u.display_name,
          bio: payload.bio ?? u.bio,
          avatar_url: payload.avatar_url ?? u.avatar_url
        };
      });
      this.pwaService.showToast('profile.savedSuccess');
      return { success: true };
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to update profile.' };
    }
  }

  async unlinkIdentity(provider: GitProvider, username?: string): Promise<{ success: boolean; message?: string }> {
    if (!this.isLoggedIn()) {
      return { success: false, message: 'Authentication required to unlink identity.' };
    }
    try {
      const cleanUsername = (username || '').trim();
      const query = `provider=${encodeURIComponent(provider)}${cleanUsername ? `&username=${encodeURIComponent(cleanUsername)}` : ''}`;
      const res = await fetch(`/api/auth/me?${query}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        this.clearAuthCache();
        await this.initAuth(true);
        return { success: true };
      }
      const data = await res.json().catch(() => ({}));
      return { success: false, message: sanitizeUserFacingError(data.error, 'Could not unlink identity.') };
    } catch (err: any) {
      return { success: false, message: sanitizeUserFacingError(err, 'Error unlinking identity.') };
    }
  }

  openAccountDeletionFlow(): void {
    this._requestedDrawerTab.set('account');
    this.requestAccountDeleteConfirm.set(true);
    if (this.isLoggedIn()) {
      this.openProfileDrawer();
    } else {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('lh_oauth_account_delete', '1');
        }
      } catch {
        // Ignore storage error
      }
      this.openAuthModal();
    }
  }

  async deleteAccount(options?: { deleteSubmittedPackages?: boolean }): Promise<{ success: boolean; message?: string }> {
    if (!this.isLoggedIn()) {
      return { success: false, message: 'Authentication required to delete account.' };
    }
    const deletePackagesParam = options?.deleteSubmittedPackages === false ? '0' : '1';
    try {
      const res = await fetch(`/api/auth/me?account=1&deletePackages=${deletePackagesParam}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: {
          'X-Confirm-Account-Delete': 'permanent'
        }
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            success: false,
            message: sanitizeUserFacingError(data.error, 'Could not delete account right now. Please try again.')
          };
        }
      }
      this.clearAuthCache();
      this.requestAccountDeleteConfirm.set(false);
      this.settingsService.clearPendingFavoriteOps();
      this.settingsService.favorites.set([]);
      this.settingsService.downloadedPackages.set({});
      this.settingsService.recentlyViewedPackages.set([]);
      this.settingsService.isAuthenticatedSession.set(false);
      this._myReports.set([]);
      this._currentUser.set(null);
      this.closeProfileDrawer();
      this.pwaService.showToast('profile.accountDeletedToast');
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        message: sanitizeUserFacingError(err, 'Network error while deleting account.')
      };
    }
  }

  async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin'
      });
    } catch {
      // Ignore network error on logout
    } finally {
      this.clearAuthCache();
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('lh_local_user');
      }
      this.settingsService.clearAccountFavoritesOnLogout();
      this.settingsService.isAuthenticatedSession.set(false);
      this._currentUser.set(null);
      this._myReports.set([]);
      this._myReportsTotal.set(0);
      this._myReportsPage.set(1);
      this._myReportsTotalPages.set(1);
      this._moderationReports.set([]);
      this._delistedPackages.set([]);
      this._registeredMembers.set([]);
      this._registeredMembersCount.set(0);
      this._closedReportsCount.set(0);
      this._moderationTotal.set(0);
      this._moderationTotalPages.set(1);
      this.packageSyncStatuses.set({});
      this.lastModerationFetchAt = 0;
      this.lastModerationFetchKey = '';
      this.lastMyReportsFetchAt = 0;
      this.closeProfileDrawer();
    }
  }

  async fetchModerationQueue(
    force = false,
    page?: number,
    status?: 'open' | 'closed' | 'delisted' | 'members',
    reason?: string
  ): Promise<void> {
    if (!this.isAdmin()) return;

    const targetPage = page ?? this._moderationPage();
    const targetStatus = status ?? this._moderationStatusFilter();
    const targetReason = reason ?? this._moderationReasonFilter();
    const fetchKey = `${targetPage}:${targetStatus}:${targetReason}`;
    const keyChanged = fetchKey !== this.lastModerationFetchKey;

    this._moderationPage.set(targetPage);
    this._moderationStatusFilter.set(targetStatus);
    this._moderationReasonFilter.set(targetReason);

    if (!force && !keyChanged && this.lastModerationFetchAt > 0 && Date.now() - this.lastModerationFetchAt < 60_000) {
      return;
    }
    try {
      const apiStatus = targetStatus === 'delisted' || targetStatus === 'members' ? 'open' : targetStatus;
      const params = new URLSearchParams({
        status: apiStatus,
        reason: targetReason,
        page: String(targetPage),
        limit: String(this._moderationPageSize())
      });
      const res = await fetch(`/api/admin/moderation?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (res.ok) {
        this.lastModerationFetchAt = Date.now();
        this.lastModerationFetchKey = fetchKey;
        const data = await res.json();
        if (Array.isArray(data.reports)) {
          this._moderationReports.set(data.reports);
        }
        if (Array.isArray(data.delistedPackages)) {
          this._delistedPackages.set(data.delistedPackages);
        }
        if (Array.isArray(data.registeredMembers)) {
          this._registeredMembers.set(data.registeredMembers);
        }
        if (typeof data.registeredMembersCount === 'number') {
          this._registeredMembersCount.set(data.registeredMembersCount);
        } else if (Array.isArray(data.registeredMembers)) {
          this._registeredMembersCount.set(data.registeredMembers.length);
        }
        const openCnt = typeof data.openCount === 'number'
          ? data.openCount
          : (data.reports || []).filter((r: ModerationReport) => r.status === 'open').length;
        const closedCnt = typeof data.closedCount === 'number' ? data.closedCount : 0;

        this._closedReportsCount.set(closedCnt);
        this._moderationTotal.set(typeof data.total === 'number' ? data.total : (data.reports || []).length);
        this._moderationTotalPages.set(Math.max(1, Number(data.totalPages || 1)));
        this._currentUser.update(u => u ? { ...u, open_reports_count: openCnt } : null);
        this.pwaService.syncAppBadge(openCnt);
      }
    } catch {
      // Ignore
    }
  }

  async fetchMyReports(force = false, page?: number): Promise<void> {
    if (!this.isLoggedIn()) return;
    const targetPage = Math.max(1, page ?? this._myReportsPage());
    const pageChanged = targetPage !== this._myReportsPage();
    this._myReportsPage.set(targetPage);

    if (!force && !pageChanged && this.lastMyReportsFetchAt > 0 && Date.now() - this.lastMyReportsFetchAt < 60_000) {
      return;
    }
    this.lastMyReportsFetchAt = Date.now();
    try {
      const limit = this._myReportsPageSize();
      const params = new URLSearchParams({
        mine: '1',
        page: String(targetPage),
        limit: String(limit)
      });
      const res = await fetch(`/api/admin/moderation?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.reports)) {
          this._myReports.set(data.reports);
          const total = typeof data.total === 'number' ? data.total : data.reports.length;
          const totalPages = typeof data.totalPages === 'number'
            ? Math.max(1, data.totalPages)
            : Math.max(1, Math.ceil(total / limit));
          this._myReportsTotal.set(total);
          this._myReportsTotalPages.set(totalPages);
        }
      }
    } catch {
      // Ignore
    }
  }

  async actOnModerationReport(
    reportId: string | number,
    action: 'dismiss' | 'resolve' | 'reopen' | 'reply' | 'recheck',
    note?: string
  ): Promise<{ success: boolean; message?: string; online?: boolean }> {
    if (!this.isLoggedIn()) {
      return { success: false, message: 'Authentication required.' };
    }
    if (action === 'reopen' && !this.isAdmin()) {
      return { success: false, message: 'Only administrators can reopen moderation reports.' };
    }
    try {
      const res = await fetch('/api/admin/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reportId, note })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, message: sanitizeUserFacingError(data.error, 'Could not update moderation report.') };
      }
      if (this.isAdmin()) {
        await this.fetchModerationQueue(true);
      }
      await this.fetchMyReports(true);
      if (data.message) {
        this.pwaService.showToast(data.message);
      }
      return { success: true, message: data.message, online: data.online };
    } catch (err: any) {
      return { success: false, message: sanitizeUserFacingError(err, 'Network error updating report.') };
    }
  }

  async bulkModerationAction(
    action: 'dismiss_all_broken' | 'clear_closed',
    note?: string
  ): Promise<{ success: boolean; message?: string }> {
    if (!this.isLoggedIn() || !this.isAdmin()) {
      return { success: false, message: 'Administrator privileges required.' };
    }
    try {
      const res = await fetch('/api/admin/moderation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, message: sanitizeUserFacingError(data.error, 'Bulk moderation action failed.') };
      }
      await this.fetchModerationQueue(true, 1);
      if (data.message) {
        this.pwaService.showToast(data.message);
      }
      return { success: true, message: data.message };
    } catch (err: any) {
      return { success: false, message: sanitizeUserFacingError(err, 'Network error executing bulk action.') };
    }
  }

  consumeRequestedDrawerTab(): 'packages' | 'favorites' | 'account' | 'moderation' | 'promotions' | null {
    const tab = this._requestedDrawerTab();
    this._requestedDrawerTab.set(null);
    return tab;
  }

  clearPackageSyncStatuses(): void {
    this.packageSyncStatuses.set({});
    this.syncAuthorGitProgress.set(null);
  }

  async fetchAuthorGitSyncStatus(
    username: string
  ): Promise<{
    success: boolean;
    isRegistered: boolean;
    userId: string | null;
    username: string;
    authorHandles: string[];
    totalContentDbPackages: number;
    alreadySyncedCount: number;
    pendingQueueCount: number;
    skippedNoRepoCount: number;
    brokenReportCount: number;
    conflictCount: number;
    packages?: Array<{
      id: string;
      title: string;
      repoUrl: string;
      state: 'synced' | 'pending_queue' | 'skipped_no_repo' | 'broken_report' | 'conflict';
      reason?: string;
      provider?: string;
    }>;
  } | null> {
    const clean = (username || '').trim();
    if (!clean) return null;
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(clean)}/sync-contentdb`, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin'
      });
      if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) {
        return null;
      }
      const data = await res.json().catch(() => null);
      return data && data.success ? data : null;
    } catch {
      return null;
    }
  }

  async syncAuthorGitPackages(
    username?: string,
    candidatePackageIds?: string[],
    force = false
  ): Promise<{
    success: boolean;
    syncedCount: number;
    alreadySyncedCount: number;
    skippedCount: number;
    failedCount: number;
    conflictCount: number;
  }> {
    const currentUser = this._currentUser();
    const targetUsername = (username || currentUser?.username || '').trim();
    if (!targetUsername || this.isSyncingAuthorGit()) {
      return {
        success: false,
        syncedCount: 0,
        alreadySyncedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        conflictCount: 0
      };
    }

    const normalizedCandidates = Array.from(
      new Set((candidatePackageIds || []).map(id => String(id || '').trim().toLowerCase()).filter(Boolean))
    );

    this.isSyncingAuthorGit.set(true);
    if (normalizedCandidates.length > 0) {
      this.syncAuthorGitProgress.set({ processed: 0, total: normalizedCandidates.length });
      this.packageSyncStatuses.update(curr => {
        const next = { ...curr };
        for (const pkgId of normalizedCandidates) {
          next[pkgId] = { state: 'syncing' };
        }
        return next;
      });
    } else {
      this.syncAuthorGitProgress.set({ processed: 0, total: 1 });
    }

    let totalSynced = 0;
    let totalAlreadySynced = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let totalConflict = 0;
    const syncedIds = new Set<string>();

    try {
      const maxBatches = 15;
      for (let batch = 0; batch < maxBatches; batch++) {
        const res = await fetch(`/api/users/${encodeURIComponent(targetUsername)}/sync-contentdb`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            force: batch === 0 ? force : false,
            maxNewImports: 8
          })
        });

        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          break;
        }

        const data = await res.json().catch(() => null);
        if (!data || !data.success) {
          break;
        }

        const batchItems: Array<{
          packageId?: string;
          id?: string;
          status?: string;
          message?: string;
        }> = Array.isArray(data.packages) ? data.packages : [];

        const batchSynced: string[] = Array.isArray(data.syncedPackages)
          ? [...data.syncedPackages]
          : [];
        const batchFailed: Array<{ id: string; reason: string }> = Array.isArray(data.failedPackages)
          ? [...data.failedPackages]
          : [];
        const batchConflicts: Array<{ id: string; reason: string }> = Array.isArray(data.conflictPackages)
          ? [...data.conflictPackages]
          : [];

        for (const item of batchItems) {
          const pkgId = String(item?.packageId || item?.id || '').trim();
          if (!pkgId) continue;
          if (item.status === 'imported') {
            batchSynced.push(pkgId);
          } else if (item.status === 'failed_broken' || item.status === 'held_moderation') {
            batchFailed.push({ id: pkgId, reason: item.message || 'Git repository unreachable or requires review.' });
          } else if (item.status === 'conflict') {
            batchConflicts.push({ id: pkgId, reason: item.message || 'Ownership conflict requires review.' });
          }
        }

        totalSynced += Number(data.newlyImportedCount ?? data.syncedCount ?? batchSynced.length ?? 0);
        totalAlreadySynced = Math.max(totalAlreadySynced, Number(data.alreadySyncedCount || 0));
        totalSkipped = Math.max(totalSkipped, Number(data.skippedNoRepoCount ?? data.skippedNoGitCount ?? 0));
        totalFailed += Number(data.failedBrokenCount ?? batchFailed.length ?? 0);
        totalConflict += Number(data.conflictCount ?? batchConflicts.length ?? 0);

        if (batchSynced.length > 0 || batchFailed.length > 0 || batchConflicts.length > 0) {
          this.packageSyncStatuses.update(curr => {
            const next = { ...curr };
            for (const pkgId of batchSynced) {
              const lower = String(pkgId || '').trim().toLowerCase();
              if (lower) {
                syncedIds.add(lower);
                next[lower] = { state: 'synced' };
              }
            }
            for (const item of batchFailed) {
              const lower = String(item?.id || '').trim().toLowerCase();
              if (lower) {
                next[lower] = { state: 'failed', message: item?.reason };
              }
            }
            for (const item of batchConflicts) {
              const lower = String(item?.id || '').trim().toLowerCase();
              if (lower) {
                next[lower] = { state: 'conflict', message: item?.reason };
              }
            }
            return next;
          });
        }

        const remaining = Number(data.remainingQueuedCount || 0);
        const processedSoFar = totalSynced + totalFailed + totalConflict;
        const estimatedTotal = Math.max(
          normalizedCandidates.length,
          processedSoFar + remaining,
          1
        );
        this.syncAuthorGitProgress.set({
          processed: Math.min(processedSoFar, estimatedTotal),
          total: estimatedTotal
        });

        if (remaining <= 0) {
          break;
        }
      }

      // Clear any leftover 'syncing' entries that were skipped or already synced
      this.packageSyncStatuses.update(curr => {
        const next: Record<string, PackageGitSyncStatus> = {};
        for (const [k, v] of Object.entries(curr)) {
          if (v.state !== 'syncing') {
            next[k] = v;
          }
        }
        return next;
      });

      // Automatically fade out temporary 'synced' badges after 8 seconds
      if (syncedIds.size > 0) {
        setTimeout(() => {
          this.packageSyncStatuses.update(curr => {
            const next = { ...curr };
            for (const id of syncedIds) {
              if (next[id]?.state === 'synced') {
                delete next[id];
              }
            }
            return next;
          });
        }, 8000);
      }

      if (totalSynced > 0 || totalFailed > 0 || totalConflict > 0) {
        if (this._currentUser()) {
          this.clearAuthCache();
          await this.initAuth(true);
          await this.fetchMyReports(true);
          if (this.isAdmin()) {
            await this.fetchModerationQueue(true);
          }
        }
        if (totalSynced > 0) {
          this.pwaService.showToast('profile.syncGitSuccessToast');
        }
      }

      return {
        success: true,
        syncedCount: totalSynced,
        alreadySyncedCount: totalAlreadySynced,
        skippedCount: totalSkipped,
        failedCount: totalFailed,
        conflictCount: totalConflict
      };
    } catch {
      this.packageSyncStatuses.update(curr => {
        const next: Record<string, PackageGitSyncStatus> = {};
        for (const [k, v] of Object.entries(curr)) {
          if (v.state !== 'syncing') {
            next[k] = v;
          }
        }
        return next;
      });
      return {
        success: false,
        syncedCount: totalSynced,
        alreadySyncedCount: totalAlreadySynced,
        skippedCount: totalSkipped,
        failedCount: totalFailed,
        conflictCount: totalConflict
      };
    } finally {
      this.isSyncingAuthorGit.set(false);
      this.syncAuthorGitProgress.set(null);
    }
  }

  private processNotificationDigest(user: AuthUser): void {
    const digest = user.notification_digest;
    const openCnt = Number(user.open_reports_count || 0);
    this.pwaService.syncAppBadge(openCnt);

    if (!digest) return;

    if (Array.isArray(digest.user_alerts)) {
      this._myReports.set(digest.user_alerts);
      const total = typeof digest.my_reports_total === 'number'
        ? Math.max(digest.my_reports_total, digest.user_alerts.length)
        : digest.user_alerts.length;
      this._myReportsTotal.set(total);
      this._myReportsTotalPages.set(Math.max(1, Math.ceil(total / this._myReportsPageSize())));

      for (const alert of digest.user_alerts) {
        const isResolvedOrReplied = alert.status !== 'open' || Boolean(alert.resolution_note);
        const isAuthorAlert = String(alert.reporter_user_id || '') !== String(user.id);
        if (!isResolvedOrReplied && !isAuthorAlert) continue;

        const stamp = alert.updated_at || alert.resolved_at || alert.created_at;
        const tag = `lh-mod-user-${alert.id}-${alert.status}-${stamp}`;
        const title = alert.status === 'resolved'
          ? `Issue Resolved · ${alert.package_id}`
          : alert.status === 'dismissed'
            ? `Report Dismissed · ${alert.package_id}`
            : `Moderation Update · ${alert.package_id}`;
        const body = alert.resolution_note
          ? String(alert.resolution_note).split('\n').pop() || String(alert.resolution_note)
          : `${alert.reason.toUpperCase()}: ${alert.details || ''}`;

        this.pwaService.sendNativeNotification({
          title,
          body,
          tag,
          category: 'moderation',
          variant: alert.status === 'resolved'
            ? 'resolved'
            : alert.status === 'dismissed'
              ? 'dismissed'
              : 'moderation',
          data: {
            targetTab: 'account',
            packageId: alert.package_id,
            reportId: String(alert.id)
          }
        });
      }
    }

    if (this.isAdmin() && Array.isArray(digest.admin_latest_open)) {
      for (const rep of digest.admin_latest_open) {
        const tag = `lh-mod-admin-${rep.id}-${rep.created_at}`;
        this.pwaService.sendNativeNotification({
          title: `New Moderation Report · ${rep.package_id}`,
          body: `[${String(rep.reason || 'other').toUpperCase()}] ${rep.details || 'Requires moderator review.'}`,
          tag,
          category: 'admin_queue',
          variant: 'admin_queue',
          data: {
            targetTab: 'moderation',
            packageId: rep.package_id,
            reportId: String(rep.id)
          }
        });
      }
    }

    if (Array.isArray(digest.latest_git_packages) && digest.latest_git_packages.length > 0) {
      this.pwaService.checkAndNotifyNewGitPackages(digest.latest_git_packages, {
        isBaselineSeedAllowed: false
      });
    }

    if (Array.isArray(digest.recently_updated_packages) && digest.recently_updated_packages.length > 0) {
      this.pwaService.checkAndNotifyUpdatedPackages(digest.recently_updated_packages, {
        isBaselineSeedAllowed: false
      });
    }

    if (Array.isArray(digest.latest_reviews) && digest.latest_reviews.length > 0) {
      this.pwaService.checkAndNotifyNewReviews(digest.latest_reviews, {
        isBaselineSeedAllowed: false,
        excludeAuthorUsername: user.username
      });
    }
  }
}

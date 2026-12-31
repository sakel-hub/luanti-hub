import { Injectable, computed, effect, signal } from '@angular/core';
import { ServerViewMode } from '../models/server.model';
import { enqueueBackgroundSyncMutation } from '../utils/background-sync-outbox';

@Injectable({
  providedIn: 'root'
})
export class SettingsService {
  readonly contentDbUrl = signal<string>(
    typeof window !== 'undefined' &&
      window.location?.origin &&
      !window.location.origin.includes('luanti-hub.pages.dev')
      ? window.location.origin
      : 'https://luantihub.org'
  );
  readonly preferredEngine = signal<string>('5.11.0');
  readonly preferredGame = signal<string>('all');
  readonly hideWipDeprecated = signal<boolean>(false);
  readonly hideContentWarnings = signal<boolean>(false);
  readonly favorites = signal<string[]>([]);
  readonly favoritesOwnerUserId = signal<string>('');
  readonly favoriteSet = computed<Set<string>>(
    () => new Set(this.favorites().map(id => id.toLowerCase()))
  );
  readonly downloadedPackages = signal<Record<string, number>>({});
  readonly recentlyViewedPackages = signal<string[]>([]);
  readonly serverViewMode = signal<ServerViewMode>('cards');
  readonly serverAutoRefresh = signal<boolean>(true);
  readonly favoriteServers = signal<string[]>([]);
  readonly favoriteServerSet = computed<Set<string>>(
    () => new Set(this.favoriteServers().map(id => id.toLowerCase()))
  );
  readonly notificationsEnabled = signal<boolean>(false);
  readonly notifyModeration = signal<boolean>(true);
  readonly notifyAdminQueue = signal<boolean>(true);
  readonly notifyAppUpdates = signal<boolean>(true);
  readonly notifyNewGitPackages = signal<boolean>(true);
  readonly notifyPackageUpdates = signal<boolean>(true);
  readonly notifyPromotions = signal<boolean>(true);
  readonly notifyNewReviews = signal<boolean>(true);
  readonly isAuthenticatedSession = signal<boolean>(false);
  readonly edgeApiAvailable = signal<boolean>(false);
  readonly clientId = signal<string>('anon_default');
  private favoriteOpSeq = 0;
  private readonly pendingLocalFavoriteOps = new Map<
    string,
    { action: 'add' | 'remove'; id: string; seq: number }
  >();

  constructor() {
    this.loadSettings();

    // Auto-persist each setting slice independently to avoid rewriting unrelated localStorage keys
    this.persistKeyEffect('lh_contentdb_url', () => this.contentDbUrl());
    this.persistKeyEffect('lh_preferred_engine', () => this.preferredEngine());
    this.persistKeyEffect('lh_preferred_game', () => this.preferredGame());
    this.persistKeyEffect('lh_hide_wip_deprecated', () => String(this.hideWipDeprecated()));
    this.persistKeyEffect('lh_hide_content_warnings', () => String(this.hideContentWarnings()));
    this.persistKeyEffect('lh_favorites', () => JSON.stringify(this.favorites()));
    this.persistKeyEffect('lh_favorites_owner_uid', () => this.favoritesOwnerUserId());
    this.persistKeyEffect('lh_downloaded_packages', () => JSON.stringify(this.downloadedPackages()));
    this.persistKeyEffect('lh_recently_viewed_v1', () => JSON.stringify(this.recentlyViewedPackages()));
    this.persistKeyEffect('lh_server_view_mode', () => this.serverViewMode());
    this.persistKeyEffect('lh_server_auto_refresh', () => String(this.serverAutoRefresh()));
    this.persistKeyEffect('lh_favorite_servers', () => JSON.stringify(this.favoriteServers()));
    this.persistKeyEffect('lh_notification_prefs', () =>
      JSON.stringify({
        enabled: this.notificationsEnabled(),
        moderation: this.notifyModeration(),
        adminQueue: this.notifyAdminQueue(),
        appUpdates: this.notifyAppUpdates(),
        newGitPackages: this.notifyNewGitPackages(),
        packageUpdates: this.notifyPackageUpdates(),
        promotions: this.notifyPromotions(),
        newReviews: this.notifyNewReviews()
      })
    );
    this.persistKeyEffect('lh_client_id', () => this.clientId());
  }

  private persistKeyEffect(storageKey: string, readValue: () => string): void {
    effect(() => {
      const serialized = readValue();
      try {
        localStorage.setItem(storageKey, serialized);
      } catch {
        // LocalStorage disabled or quota exceeded
      }
    });
  }

  private loadSettings(): void {
    try {
      let savedClient = localStorage.getItem('lh_client_id');
      if (!savedClient || savedClient.length < 8) {
        const rand = typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
        savedClient = `anon_${rand}`;
      }
      this.clientId.set(savedClient);

      const savedUrl = localStorage.getItem('lh_contentdb_url');
      if (savedUrl && !savedUrl.includes('luanti-hub.pages.dev')) {
        this.contentDbUrl.set(savedUrl);
      }

      const savedEngine = localStorage.getItem('lh_preferred_engine');
      if (savedEngine) this.preferredEngine.set(savedEngine);

      const savedGame = localStorage.getItem('lh_preferred_game');
      if (savedGame) this.preferredGame.set(savedGame);

      const savedHideWip = localStorage.getItem('lh_hide_wip_deprecated');
      if (savedHideWip === 'true' || savedHideWip === 'false') {
        this.hideWipDeprecated.set(savedHideWip === 'true');
      }

      const savedHideWarnings = localStorage.getItem('lh_hide_content_warnings');
      if (savedHideWarnings === 'true' || savedHideWarnings === 'false') {
        this.hideContentWarnings.set(savedHideWarnings === 'true');
      }

      const savedFavOwner = localStorage.getItem('lh_favorites_owner_uid');
      if (savedFavOwner) {
        this.favoritesOwnerUserId.set(savedFavOwner.trim());
      }

      const savedFavs = localStorage.getItem('lh_favorites');
      if (savedFavs) {
        const parsed = JSON.parse(savedFavs);
        if (Array.isArray(parsed)) {
          // Keep only valid 'author/name' package IDs (filter out any legacy mock IDs like '1' or 'pkg-1')
          const validFavs = Array.from(
            new Set(
              parsed.filter((id: any) => typeof id === 'string' && id.includes('/') && id.trim().length > 2)
            )
          );
          this.favorites.set(validFavs);
        }
      }

      const savedNotifPrefs = localStorage.getItem('lh_notification_prefs');
      if (savedNotifPrefs) {
        const parsedPrefs = JSON.parse(savedNotifPrefs);
        if (parsedPrefs && typeof parsedPrefs === 'object') {
          if (typeof parsedPrefs.enabled === 'boolean') {
            this.notificationsEnabled.set(parsedPrefs.enabled);
          }
          if (typeof parsedPrefs.moderation === 'boolean') {
            this.notifyModeration.set(parsedPrefs.moderation);
          }
          if (typeof parsedPrefs.adminQueue === 'boolean') {
            this.notifyAdminQueue.set(parsedPrefs.adminQueue);
          }
          if (typeof parsedPrefs.appUpdates === 'boolean') {
            this.notifyAppUpdates.set(parsedPrefs.appUpdates);
          }
          if (typeof parsedPrefs.newGitPackages === 'boolean') {
            this.notifyNewGitPackages.set(parsedPrefs.newGitPackages);
          }
          if (typeof parsedPrefs.packageUpdates === 'boolean') {
            this.notifyPackageUpdates.set(parsedPrefs.packageUpdates);
          }
          if (typeof parsedPrefs.promotions === 'boolean') {
            this.notifyPromotions.set(parsedPrefs.promotions);
          }
          if (typeof parsedPrefs.newReviews === 'boolean') {
            this.notifyNewReviews.set(parsedPrefs.newReviews);
          }
        }
      }

      const savedDownloads = localStorage.getItem('lh_downloaded_packages');
      if (savedDownloads) {
        const parsedDl = JSON.parse(savedDownloads);
        if (parsedDl && typeof parsedDl === 'object' && !Array.isArray(parsedDl)) {
          const cleanDl: Record<string, number> = {};
          for (const [k, v] of Object.entries(parsedDl)) {
            const count = Number(v);
            if (k && k.includes('/') && Number.isFinite(count) && count > 0) {
              cleanDl[k.toLowerCase()] = Math.floor(count);
            }
          }
          this.downloadedPackages.set(cleanDl);
        }
      }

      const savedViews = localStorage.getItem('lh_recently_viewed_v1');
      if (savedViews) {
        const parsedViews = JSON.parse(savedViews);
        if (Array.isArray(parsedViews)) {
          const validViews = Array.from(
            new Set(
              parsedViews
                .filter((id: any) => typeof id === 'string' && id.includes('/') && id.trim().length > 2)
                .map((id: string) => id.trim().toLowerCase())
            )
          ).slice(0, 30);
          this.recentlyViewedPackages.set(validViews);
        }
      }

      const savedServerView = localStorage.getItem('lh_server_view_mode');
      if (savedServerView === 'cards' || savedServerView === 'table') {
        this.serverViewMode.set(savedServerView);
      }

      const savedServerAutoRefresh = localStorage.getItem('lh_server_auto_refresh');
      if (savedServerAutoRefresh === 'true' || savedServerAutoRefresh === 'false') {
        this.serverAutoRefresh.set(savedServerAutoRefresh === 'true');
      }

      const savedFavServers = localStorage.getItem('lh_favorite_servers');
      if (savedFavServers) {
        const parsedFavServers = JSON.parse(savedFavServers);
        if (Array.isArray(parsedFavServers)) {
          const validServers = Array.from(
            new Set(
              parsedFavServers
                .filter((id: unknown): id is string => typeof id === 'string' && id.includes(':') && id.trim().length > 2)
                .map(id => id.trim().toLowerCase())
            )
          );
          this.favoriteServers.set(validServers);
        }
      }
    } catch {
      // Defaults kept
    }
  }

  recordPackageView(packageId: string): void {
    if (!packageId || !packageId.includes('/')) return;
    const key = packageId.trim().toLowerCase();
    this.recentlyViewedPackages.update(curr => {
      const next = [key, ...curr.filter(id => id !== key)].slice(0, 30);
      return next;
    });
  }

  recordLocalDownload(packageId: string): void {
    if (!packageId || !packageId.includes('/')) return;
    const key = packageId.toLowerCase();
    this.downloadedPackages.update(curr => ({
      ...curr,
      [key]: (curr[key] || 0) + 1
    }));
  }

  getDownloadCount(packageId: string): number {
    if (!packageId) return 0;
    return this.downloadedPackages()[packageId.toLowerCase()] || 0;
  }

  mergeServerDownloads(serverDownloads?: Record<string, number>): void {
    if (!serverDownloads || typeof serverDownloads !== 'object') return;
    this.downloadedPackages.update(local => {
      const merged: Record<string, number> = { ...local };
      for (const [pkgId, count] of Object.entries(serverDownloads)) {
        const cleanCount = Number(count);
        if (pkgId && pkgId.includes('/') && Number.isFinite(cleanCount) && cleanCount > 0) {
          const key = pkgId.toLowerCase();
          merged[key] = Math.max(merged[key] || 0, Math.floor(cleanCount));
        }
      }
      return merged;
    });
  }

  toggleFavorite(packageId: string): boolean {
    let added = false;
    const lowerTarget = packageId.toLowerCase();
    this.favorites.update(favs => {
      if (favs.some(id => id.toLowerCase() === lowerTarget)) {
        added = false;
        return favs.filter(id => id.toLowerCase() !== lowerTarget);
      }
      added = true;
      return [...favs, packageId];
    });

    if (this.isAuthenticatedSession()) {
      const seq = ++this.favoriteOpSeq;
      this.pendingLocalFavoriteOps.set(lowerTarget, { action: added ? 'add' : 'remove', id: packageId, seq });
      this.syncFavoriteAction(added ? 'add' : 'remove', packageId, seq);
    }
    return added;
  }

  removeFavorite(packageId: string): void {
    const lowerTarget = packageId.toLowerCase();
    this.favorites.update(favs => favs.filter(id => id.toLowerCase() !== lowerTarget));
    if (this.isAuthenticatedSession()) {
      const seq = ++this.favoriteOpSeq;
      this.pendingLocalFavoriteOps.set(lowerTarget, { action: 'remove', id: packageId, seq });
      this.syncFavoriteAction('remove', packageId, seq);
    }
  }

  clearPendingFavoriteOps(): void {
    this.pendingLocalFavoriteOps.clear();
  }

  clearAccountFavoritesOnLogout(): void {
    this.pendingLocalFavoriteOps.clear();
    if (this.favoritesOwnerUserId()) {
      this.favorites.set([]);
      this.favoritesOwnerUserId.set('');
    }
  }

  isFavorite(packageId: string): boolean {
    if (!packageId) return false;
    return this.favoriteSet().has(packageId.toLowerCase());
  }

  private reconcileWithPendingLocalFavoriteOps(candidates: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of candidates) {
      if (typeof id !== 'string' || !id.includes('/')) continue;
      const lower = id.toLowerCase();
      if (this.pendingLocalFavoriteOps.get(lower)?.action === 'remove') continue;
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(id);
      }
    }
    for (const [lower, op] of this.pendingLocalFavoriteOps) {
      if (op.action === 'add' && !seen.has(lower)) {
        seen.add(lower);
        out.push(op.id);
      }
    }
    return out;
  }

  async mergeServerFavorites(serverFavs?: string[], userId?: string): Promise<void> {
    const normalizedUserId = (userId || '').trim();
    const previousOwner = this.favoritesOwnerUserId();
    const switchedAuthenticatedAccount = Boolean(
      normalizedUserId && previousOwner && previousOwner !== normalizedUserId
    );
    if (switchedAuthenticatedAccount) {
      this.pendingLocalFavoriteOps.clear();
    }
    const localBaseline = switchedAuthenticatedAccount ? [] : this.favorites();
    const validServerFavs = (serverFavs || []).filter(id => typeof id === 'string' && id.includes('/'));
    const serverLowerSet = new Set(validServerFavs.map(id => id.toLowerCase()));
    const hasUnsyncedLocal = localBaseline.some(id => !serverLowerSet.has(id.toLowerCase()));

    const combined = this.reconcileWithPendingLocalFavoriteOps([...localBaseline, ...validServerFavs]);
    this.favorites.set(combined);
    if (normalizedUserId) {
      this.favoritesOwnerUserId.set(normalizedUserId);
    }

    // Only call POST /api/auth/favorites when the browser actually has unsynced local favorites not yet on the server
    if (hasUnsyncedLocal && combined.length > 0 && this.edgeApiAvailable()) {
      try {
        const res = await fetch('/api/auth/favorites', {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': this.clientId()
          },
          body: JSON.stringify({
            action: 'sync',
            packageIds: combined,
            clientId: this.clientId()
          })
        });
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
          const data = await res.json();
          if (Array.isArray(data.favorites) && data.favorites.length > 0) {
            const serverSynced = data.favorites.filter((id: any) => typeof id === 'string' && id.includes('/'));
            this.favorites.set(
              this.reconcileWithPendingLocalFavoriteOps([...this.favorites(), ...serverSynced])
            );
          }
        }
      } catch {
        // Offline or unauthenticated - localStorage keeps state
      }
    }
  }

  private clearPendingFavoriteOpIfSeq(lowerTarget: string, seq: number): void {
    if (this.pendingLocalFavoriteOps.get(lowerTarget)?.seq === seq) {
      this.pendingLocalFavoriteOps.delete(lowerTarget);
    }
  }

  private syncFavoriteAction(action: 'add' | 'remove', packageId: string, seq: number): void {
    const lowerTarget = packageId.toLowerCase();
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      this.clearPendingFavoriteOpIfSeq(lowerTarget, seq);
      return;
    }
    const headers = {
      'Content-Type': 'application/json',
      'X-Client-Id': this.clientId()
    };
    const body = {
      action,
      packageId,
      clientId: this.clientId()
    };
    const outboxId = `fav:${lowerTarget}`;
    const queueFavoriteMutation = () => {
      this.clearPendingFavoriteOpIfSeq(lowerTarget, seq);
      enqueueBackgroundSyncMutation({
        id: outboxId,
        url: '/api/auth/favorites',
        method: 'POST',
        headers,
        body
      }).catch(() => {});
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      queueFavoriteMutation();
      return;
    }

    if (!this.edgeApiAvailable()) {
      this.clearPendingFavoriteOpIfSeq(lowerTarget, seq);
      return;
    }

    fetch('/api/auth/favorites', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(body)
    })
      .then(res => {
        if (res.ok || res.status === 400 || res.status === 401 || res.status === 403) {
          this.clearPendingFavoriteOpIfSeq(lowerTarget, seq);
        }
      })
      .catch(() => {
        // Queue for W3C Background Sync / online replay
        queueFavoriteMutation();
      });
  }

  setServerViewMode(mode: ServerViewMode): void {
    this.serverViewMode.set(mode === 'table' ? 'table' : 'cards');
  }

  setServerAutoRefresh(enabled: boolean): void {
    this.serverAutoRefresh.set(Boolean(enabled));
  }

  isFavoriteServer(serverId: string): boolean {
    if (!serverId) return false;
    return this.favoriteServerSet().has(serverId.trim().toLowerCase());
  }

  toggleFavoriteServer(serverId: string): boolean {
    const key = String(serverId || '').trim().toLowerCase();
    if (!key) return false;
    let added = false;
    this.favoriteServers.update(curr => {
      if (curr.some(id => id.toLowerCase() === key)) {
        return curr.filter(id => id.toLowerCase() !== key);
      }
      added = true;
      return [...curr, key];
    });
    return added;
  }
}

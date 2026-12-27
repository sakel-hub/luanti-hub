import {
  Component,
  ChangeDetectionStrategy,
  inject,
  signal,
  computed,
  OnInit,
  effect,
  ElementRef,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService, PackageGitSyncStatus } from '../../core/services/auth.service';
import { PackageService } from '../../core/services/package.service';
import { SettingsService } from '../../core/services/settings.service';
import { PwaService } from '../../core/services/pwa.service';
import {
  GitProvider,
  LuantiPackage,
  ModerationReport,
  SortOption
} from '../../core/models/package.model';
import { isEligibleGitRepoUrl as checkEligibleGitRepoUrl } from '../../core/config/git-providers.config';
import { CompactNumberPipe } from '../../shared/pipes/compact-number.pipe';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { PackageBadgesComponent } from '../../shared/components/package-badges.component';
import {
  DrawerPackageCategoryFilter,
  DrawerPaginationComponent,
  computeDrawerTotalPages,
  filterAndSortDrawerPackages,
  sliceDrawerPage
} from '../../shared/components/drawer-pagination.component';
import { ProfileModerationTabComponent } from './tabs/profile-moderation-tab.component';
import {
  ProfilePromotionsTabComponent,
  formatLocalDatetimeInput
} from './tabs/profile-promotions-tab.component';
import {
  LucideX,
  LucideCheck,
  LucideGitBranch,
  LucideGlobe,
  LucidePlus,
  LucideHeart,
  LucideDownload,
  LucideTrash,
  LucideUser,
  LucideShieldAlert,
  LucideLayers,
  LucideTag,
  LucideRefreshCw,
  LucideMessageSquare,
  LucideSlidersHorizontal,
  LucideChevronRight,
  LucideChevronDown,
  LucideTrendingUp,
  LucideStar,
  LucideShieldCheck
} from '@lucide/angular';

@Component({
  selector: 'app-profile-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    CompactNumberPipe,
    TranslatePipe,
    TooltipDirective,
    ImgFallbackDirective,
    OverlayFocusDirective,
    PackageBadgesComponent,
    DrawerPaginationComponent,
    ProfileModerationTabComponent,
    ProfilePromotionsTabComponent,
    LucideX,
    LucideCheck,
    LucideGitBranch,
    LucideGlobe,
    LucidePlus,
    LucideHeart,
    LucideDownload,
    LucideTrash,
    LucideUser,
    LucideShieldAlert,
    LucideLayers,
    LucideTag,
    LucideRefreshCw,
    LucideMessageSquare,
    LucideSlidersHorizontal,
    LucideChevronRight,
    LucideChevronDown,
    LucideTrendingUp,
    LucideStar,
    LucideShieldCheck
  ],
  templateUrl: './profile-drawer.component.html'
})
export class ProfileDrawerComponent implements OnInit {
  readonly authService = inject(AuthService);
  readonly packageService = inject(PackageService);
  readonly settingsService = inject(SettingsService);
  readonly pwaService = inject(PwaService);

  readonly myPackagesSectionTop = viewChild<ElementRef<HTMLElement>>('myPackagesSectionTop');

  readonly activeTab = signal<'packages' | 'favorites' | 'account' | 'moderation' | 'promotions'>('packages');
  readonly selectedPackageCategory = signal<DrawerPackageCategoryFilter>('all');
  readonly packagesSortBy = signal<SortOption>('downloads');
  readonly packagesSearchTerm = signal<string>('');
  readonly packagesCurrentPage = signal<number>(1);
  readonly favoritesCurrentPage = signal<number>(1);

  // Admin Promotional Slide & Package Row #1 Facade State (delegates form state to ProfilePromotionsTabComponent)
  readonly promotionsTabRef = viewChild(ProfilePromotionsTabComponent);
  readonly showPromoForm = signal(false);
  readonly promoStartsAtLocalSignal = signal(formatLocalDatetimeInput(new Date()));
  readonly promoExpiresAtLocalSignal = signal(formatLocalDatetimeInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)));

  private readonly _editDisplayName = signal('');
  private readonly _editBio = signal('');
  get editDisplayName(): string { return this._editDisplayName(); }
  set editDisplayName(v: string) { this._editDisplayName.set(v); }
  get editBio(): string { return this._editBio(); }
  set editBio(v: string) { this._editBio.set(v); }
  readonly isSavingProfile = signal(false);
  readonly isDeleteSectionExpanded = signal(false);
  readonly isConfirmingAccountDelete = signal(false);
  readonly deleteAccountIncludePackages = signal(true);
  readonly isDeletingAccount = signal(false);
  readonly deleteAccountError = signal<string | null>(null);

  private readonly noteInputs = signal<Record<string, string>>({});
  private readonly actingReportIds = signal<Record<string, boolean>>({});
  readonly myReportsManualOpen = signal<boolean | null>(null);
  readonly confirmingPackageId = signal<string | null>(null);
  readonly managingPackageId = signal<string | null>(null);
  private hydratedProfileUserId: string | null = null;
  private readonly autoSyncedUserKeysInSession = new Set<string>();

  readonly myReportsCount = computed<number>(() => {
    return Math.max(this.authService.myReportsTotal(), this.authService.myReports().length);
  });

  // Open by default when <= 5 alerts, collapsed by default when > 5 alerts (unless manually toggled)
  readonly isMyReportsOpen = computed<boolean>(() => {
    const manual = this.myReportsManualOpen();
    if (manual !== null) return manual;
    return this.myReportsCount() <= 5;
  });

  readonly myReportsTotalPages = computed<number>(() => {
    const pageSize = this.authService.myReportsPageSize();
    return Math.max(
      this.authService.myReportsTotalPages(),
      Math.ceil(this.myReportsCount() / pageSize),
      1
    );
  });

  readonly paginatedMyReports = computed<ModerationReport[]>(() => {
    const list = this.authService.myReports();
    const pageSize = this.authService.myReportsPageSize();
    if (list.length <= pageSize) {
      return list;
    }
    const page = Math.min(Math.max(1, this.authService.myReportsPage()), this.myReportsTotalPages());
    const start = (page - 1) * pageSize;
    return list.slice(start, start + pageSize);
  });

  constructor() {
    effect(() => {
      const current = this.authService.currentUser();
      if (current && current.id !== this.hydratedProfileUserId) {
        this.hydratedProfileUserId = current.id;
        this.editDisplayName = current.display_name || current.username;
        this.editBio = current.bio || '';
      } else if (!current) {
        this.hydratedProfileUserId = null;
      }

      const requestedTab = this.authService.requestedDrawerTab();
      if (requestedTab) {
        this.authService.consumeRequestedDrawerTab();
        if (requestedTab === 'moderation') {
          if (this.authService.isAdmin()) {
            this.onSelectModerationTab(false);
          }
        } else if (requestedTab === 'promotions') {
          if (this.authService.isAdmin()) {
            this.onSelectPromotionsTab(false);
          }
        } else if (requestedTab === 'account') {
          this.onSelectAccountTab(false);
        } else if (requestedTab === 'favorites') {
          this.onSelectFavoritesTab(false);
        } else {
          this.onSelectPackagesTab(false);
        }
      }
      if (this.authService.requestAccountDeleteConfirm()) {
        this.authService.requestAccountDeleteConfirm.set(false);
        this.onSelectAccountTab(false);
        this.isDeleteSectionExpanded.set(true);
        this.isConfirmingAccountDelete.set(true);
        this.deleteAccountError.set(null);
      }
      if (this.authService.isProfileDrawerOpen()) {
        const user = this.authService.currentUser();
        const unsynced = this.unsyncedEligibleGitPackages();
        const hasVerifiedIdentity = Boolean(
          user && (user.identities || []).some(i => Boolean(i.verified))
        );
        if (user && hasVerifiedIdentity && unsynced.length > 0 && !this.authService.isSyncingAuthorGit()) {
          const sessionKey = `${user.id}:${(user.identities || []).map(i => `${i.provider}:${i.username}`).join(',')}`;
          if (!this.autoSyncedUserKeysInSession.has(sessionKey)) {
            this.autoSyncedUserKeysInSession.add(sessionKey);
            queueMicrotask(() => {
              this.triggerAutomaticAuthorGitSync(
                user.username,
                unsynced.map(p => p.id)
              );
            });
          }
        }
      }
    });
  }

  // Merge D1 user.packages with catalog packages matching the user's claimed author_id or verified identities
  readonly userPackages = computed<LuantiPackage[]>(() => {
    const user = this.authService.currentUser();
    if (!user) return [];

    const verifiedHandles = new Set<string>(
      (user.identities || [])
        .filter(i => Boolean(i.verified) && Boolean(i.username))
        .map(i => i.username.toLowerCase())
    );
    if (verifiedHandles.size > 0 && user.username) {
      verifiedHandles.add(user.username.toLowerCase());
    }

    const fromCatalog = this.packageService.packages().filter(
      p =>
        (p.author_id && !String(p.author_id).startsWith('ext_') && String(p.author_id) === String(user.id)) ||
        verifiedHandles.has(p.author.toLowerCase())
    );
    const parseTagsOrDeps = (raw: any, fallback: string[] = []): string[] => {
      if (Array.isArray(raw)) return raw;
      if (typeof raw === 'string' && raw.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        } catch {
          // ignore
        }
      }
      return fallback;
    };

    const fromD1: LuantiPackage[] = (user.packages || []).map((p: any) => {
      const resolvedAuthor = p.author || p.author_name || (typeof p.id === 'string' && p.id.includes('/') ? p.id.split('/')[0] : user.username);
      const isGitSource = p.source === 'git' || (p.provider && p.provider !== 'contentdb');
      return {
        id: p.id || `${resolvedAuthor}/${p.name}`,
        author: resolvedAuthor,
        author_id: p.author_id || user.id,
        name: p.name,
        title: p.title || p.name,
        type: p.type || 'mod',
        short_desc: p.short_desc || '',
        thumbnail: this.packageService.toProxiedGitImageIfNeeded(p.thumbnail_url ?? p.thumbnail) || 'logo.svg',
        banner: this.packageService.toProxiedGitImageIfNeeded(p.banner_url ?? p.banner ?? p.thumbnail_url ?? p.thumbnail) || 'logo.svg',
        score: (typeof p.score === 'number' && p.score >= 1 && p.score <= 5) ? p.score : 0,
        downloads: p.downloads_count ?? p.downloads ?? 0,
        license: p.license || '',
        media_license: p.media_license || p.license || '',
        repo_url: p.repo_url || p.repo || undefined,
        provider: p.provider || (isGitSource ? 'github' : 'contentdb'),
        default_branch: p.default_branch || 'main',
        min_minetest_version: p.min_minetest_version || '5.0.0',
        source: isGitSource ? 'git' : 'official',
        sources: isGitSource ? ['git'] : ['official'],
        status: p.status || 'active',
        moderation_reason: p.status_reason || p.moderation_reason || undefined,
        tags: parseTagsOrDeps(p.tags, [p.type || 'mod']),
        dependencies: parseTagsOrDeps(p.dependencies),
        optional_dependencies: parseTagsOrDeps(p.optional_dependencies)
      };
    });

    const byKey = new Map<string, LuantiPackage>();
    for (const pkg of fromCatalog) {
      byKey.set(pkg.id.toLowerCase(), pkg);
    }
    for (const pkg of fromD1) {
      const key = pkg.id.toLowerCase();
      const existing = byKey.get(key);
      if (existing) {
        const merged = this.packageService.mergeDualSourcePackage(existing, pkg);
        byKey.set(key, {
          ...merged,
          status: pkg.status || merged.status,
          moderation_reason: pkg.moderation_reason || merged.moderation_reason
        });
      } else {
        byKey.set(key, pkg);
      }
    }
    return Array.from(byKey.values());
  });

  // Resolve favorite package IDs to full LuantiPackage items
  readonly favoritePackages = computed<LuantiPackage[]>(() => {
    const favIds = new Set(this.settingsService.favorites().map(id => id.toLowerCase()));
    return this.packageService.packages().filter(p => favIds.has(p.id.toLowerCase()));
  });

  readonly userGameCount = computed(() => this.userPackages().filter(p => p.type === 'game').length);
  readonly userModCount = computed(() => this.userPackages().filter(p => p.type === 'mod').length);
  readonly userTxpCount = computed(() => this.userPackages().filter(p => p.type === 'txp').length);
  readonly userGitCount = computed(() =>
    this.userPackages().filter(p => p.sources?.includes('git') || p.source === 'git').length
  );

  readonly unsyncedEligibleGitPackages = computed<LuantiPackage[]>(() => {
    const statuses = this.authService.packageSyncStatuses();
    return this.userPackages().filter(pkg => {
      if (pkg.sources?.includes('git') || pkg.source === 'git') return false;
      const lowerId = pkg.id.toLowerCase();
      if (statuses[lowerId]?.state === 'failed' || statuses[lowerId]?.state === 'conflict') {
        return false;
      }
      return this.isEligibleGitRepoUrl(pkg.repo_url);
    });
  });

  isEligibleGitRepoUrl(rawUrl?: string): boolean {
    return checkEligibleGitRepoUrl(rawUrl);
  }

  getPackageSyncStatus(packageId: string): PackageGitSyncStatus | null {
    if (!packageId) return null;
    return this.authService.packageSyncStatuses()[packageId.toLowerCase()] || null;
  }

  openMyReportsFromFailedSync(): void {
    this.onSelectAccountTab(true);
    this.myReportsManualOpen.set(true);
  }

  async triggerAutomaticAuthorGitSync(username: string, candidateIds: string[]): Promise<void> {
    const res = await this.authService.syncAuthorGitPackages(username, candidateIds, false);
    if (res.syncedCount > 0) {
      await this.packageService.initCatalog(true);
    }
  }

  readonly filteredUserPackages = computed<LuantiPackage[]>(() =>
    filterAndSortDrawerPackages(this.userPackages(), {
      category: this.selectedPackageCategory(),
      searchTerm: this.packagesSearchTerm(),
      sortBy: this.packagesSortBy()
    })
  );

  readonly packagesTotalPages = computed(() =>
    computeDrawerTotalPages(this.filteredUserPackages().length)
  );

  readonly clampedPackagesPage = computed(() =>
    Math.min(Math.max(1, this.packagesCurrentPage()), this.packagesTotalPages())
  );

  readonly pagedUserPackages = computed<LuantiPackage[]>(() =>
    sliceDrawerPage(this.filteredUserPackages(), this.clampedPackagesPage())
  );

  readonly favoritesTotalPages = computed(() =>
    computeDrawerTotalPages(this.favoritePackages().length)
  );

  readonly clampedFavoritesPage = computed(() =>
    Math.min(Math.max(1, this.favoritesCurrentPage()), this.favoritesTotalPages())
  );

  readonly pagedFavoritePackages = computed<LuantiPackage[]>(() =>
    sliceDrawerPage(this.favoritePackages(), this.clampedFavoritesPage())
  );

  onRemoveFavorite(pkg: LuantiPackage): void {
    if (this.settingsService.isFavorite(pkg.id)) {
      this.packageService.togglePackageFavorite(pkg);
    } else {
      this.settingsService.removeFavorite(pkg.id);
    }
    const maxPage = this.favoritesTotalPages();
    if (this.favoritesCurrentPage() > maxPage) {
      this.favoritesCurrentPage.set(maxPage);
    }
  }

  selectPackageCategory(cat: DrawerPackageCategoryFilter): void {
    this.selectedPackageCategory.set(cat);
    this.packagesCurrentPage.set(1);
  }

  onPackagesSortChange(nextSort: SortOption): void {
    this.packagesSortBy.set(nextSort);
    this.packagesCurrentPage.set(1);
  }

  onPackagesSearchInput(term: string): void {
    this.packagesSearchTerm.set(term);
    this.packagesCurrentPage.set(1);
  }

  setPackagesPage(nextPage: number): void {
    const clamped = Math.min(Math.max(1, nextPage), this.packagesTotalPages());
    this.packagesCurrentPage.set(clamped);
    try {
      this.myPackagesSectionTop()?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch {
      // Ignore scrollIntoView errors in headless tests
    }
  }

  setFavoritesPage(nextPage: number): void {
    const clamped = Math.min(Math.max(1, nextPage), this.favoritesTotalPages());
    this.favoritesCurrentPage.set(clamped);
  }

  ngOnInit(): void {
    const user = this.authService.currentUser();
    if (user) {
      this.editDisplayName = user.display_name || user.username;
      this.editBio = user.bio || '';
    }
  }

  hasProvider(provider: GitProvider): boolean {
    return this.authService.linkedIdentities().some(id => id.provider === provider);
  }

  onSelectPackagesTab(updateUrl = true): void {
    const changed = this.activeTab() !== 'packages';
    this.activeTab.set('packages');
    if (updateUrl && changed) {
      this.authService.selectProfileDrawerTab('packages', true);
    }
  }

  onSelectFavoritesTab(updateUrl = true): void {
    const changed = this.activeTab() !== 'favorites';
    this.activeTab.set('favorites');
    if (updateUrl && changed) {
      this.authService.selectProfileDrawerTab('favorites', true);
    }
  }

  onSelectAccountTab(updateUrl = true): void {
    const changed = this.activeTab() !== 'account';
    this.activeTab.set('account');
    this.myReportsManualOpen.set(null);
    this.isDeleteSectionExpanded.set(false);
    this.isConfirmingAccountDelete.set(false);
    this.deleteAccountError.set(null);
    this.authService.fetchMyReports(false, 1);
    if (updateUrl && changed) {
      this.authService.selectProfileDrawerTab('account', true);
    }
  }

  toggleDeleteSection(): void {
    if (!this.authService.isLoggedIn()) return;
    const next = !this.isDeleteSectionExpanded();
    this.isDeleteSectionExpanded.set(next);
    if (!next) {
      this.isConfirmingAccountDelete.set(false);
      this.deleteAccountError.set(null);
    }
  }

  onOpenDeleteAccountConfirm(): void {
    if (!this.authService.isLoggedIn()) return;
    this.deleteAccountError.set(null);
    this.isDeleteSectionExpanded.set(true);
    this.isConfirmingAccountDelete.set(true);
  }

  onCancelDeleteAccountConfirm(): void {
    this.deleteAccountError.set(null);
    this.isConfirmingAccountDelete.set(false);
  }

  async onConfirmDeleteAccount(): Promise<void> {
    if (!this.authService.isLoggedIn() || this.isDeletingAccount()) return;
    this.isDeletingAccount.set(true);
    this.deleteAccountError.set(null);
    const currentUser = this.authService.currentUser();
    const userId = currentUser?.id || '';
    const handles = [
      currentUser?.username || '',
      ...(currentUser?.identities || []).filter(i => Boolean(i.verified)).map(i => i.username)
    ].filter(Boolean);
    try {
      const includePackages = this.deleteAccountIncludePackages();
      const res = await this.authService.deleteAccount({
        deleteSubmittedPackages: includePackages
      });
      if (!res.success) {
        this.deleteAccountError.set(res.message || 'Could not delete account right now.');
        return;
      }
      this.isConfirmingAccountDelete.set(false);
      this.packageService.removeDeletedUserPackagesFromCatalog(userId, handles, includePackages);
      if (includePackages) {
        this.packageService.initCatalog(true);
      }
    } finally {
      this.isDeletingAccount.set(false);
    }
  }

  toggleMyReports(): void {
    this.myReportsManualOpen.set(!this.isMyReportsOpen());
  }

  onChangeMyReportsPage(nextPage: number): void {
    if (nextPage < 1 || nextPage > this.myReportsTotalPages()) return;
    this.authService.fetchMyReports(true, nextPage);
  }

  onSelectModerationTab(updateUrl = true): void {
    if (!this.authService.isAdmin()) return;
    const changed = this.activeTab() !== 'moderation';
    this.activeTab.set('moderation');
    this.authService.fetchModerationQueue(true);
    if (updateUrl && changed) {
      this.authService.selectProfileDrawerTab('moderation', true);
    }
  }

  onSelectPromotionsTab(updateUrl = true): void {
    if (!this.authService.isAdmin()) return;
    const changed = this.activeTab() !== 'promotions';
    this.activeTab.set('promotions');
    this.promotionsTabRef()?.onActivated();
    this.packageService.fetchAdminPromotions();
    if (updateUrl && changed) {
      this.authService.selectProfileDrawerTab('promotions', true);
    }
  }

  get promoStartsAtLocal(): string {
    return this.promoStartsAtLocalSignal();
  }

  set promoStartsAtLocal(value: string) {
    this.promoStartsAtLocalSignal.set(value);
  }

  get promoExpiresAtLocal(): string {
    return this.promoExpiresAtLocalSignal();
  }

  set promoExpiresAtLocal(value: string) {
    this.promoExpiresAtLocalSignal.set(value);
  }

  setPromoPresetDays(days: number): void {
    const startRaw = this.promoStartsAtLocalSignal();
    const startBase = startRaw ? new Date(startRaw) : new Date();
    const baseMs = Number.isFinite(startBase.getTime()) ? startBase.getTime() : Date.now();
    if (!startRaw) {
      this.promoStartsAtLocalSignal.set(formatLocalDatetimeInput(new Date(baseMs)));
    }
    const target = new Date(baseMs + days * 24 * 60 * 60 * 1000);
    this.promoExpiresAtLocalSignal.set(formatLocalDatetimeInput(target));
  }

  protected closePromoMenus(): void {
    this.promotionsTabRef()?.closeMenus();
  }

  getNoteInput(reportId: string | number): string {
    return this.noteInputs()[String(reportId)] || '';
  }

  setNoteInput(reportId: string | number, val: string): void {
    this.noteInputs.update(curr => ({ ...curr, [String(reportId)]: val }));
  }

  isActingOnReport(reportId: string | number): boolean {
    return Boolean(this.actingReportIds()[String(reportId)]);
  }

  private setActingOnReport(reportId: string | number, active: boolean): void {
    this.actingReportIds.update(curr => ({ ...curr, [String(reportId)]: active }));
  }

  async onToggleMasterNotifications(enabled: boolean): Promise<void> {
    await this.pwaService.setNotificationsEnabled(enabled);
  }

  private canActOnReport(rep: ModerationReport, allowReporter = false): boolean {
    if (!this.authService.isLoggedIn() || !rep) return false;
    if (this.authService.isAdmin()) return true;
    const userId = String(this.authService.currentUser()?.id || '');
    if (allowReporter && userId && String(rep.reporter_user_id || '') === userId) {
      return true;
    }
    const [author, name] = String(rep.package_id || '').split('/');
    if (!author || !name) return false;
    const foundPkg = this.packageService.packages().find(
      p => p.id.toLowerCase() === rep.package_id.toLowerCase()
    );
    return this.authService.canManagePackage(foundPkg || ({ author, name, id: rep.package_id } as any));
  }

  async onReplyToReport(rep: ModerationReport): Promise<void> {
    if (!this.canActOnReport(rep, true)) return;
    const note = this.getNoteInput(rep.id).trim();
    if (!note) return;
    this.setActingOnReport(rep.id, true);
    const res = await this.authService.actOnModerationReport(rep.id, 'reply', note);
    this.setActingOnReport(rep.id, false);
    if (res.success) {
      this.setNoteInput(rep.id, '');
    }
  }

  async onRecheckReport(rep: ModerationReport): Promise<void> {
    if (!this.canActOnReport(rep, true)) return;
    this.setActingOnReport(rep.id, true);
    await this.authService.actOnModerationReport(rep.id, 'recheck', this.getNoteInput(rep.id).trim() || undefined);
    this.setActingOnReport(rep.id, false);
  }

  async onResolveReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() && !(rep?.reason === 'broken' && this.canActOnReport(rep, false))) {
      return;
    }
    this.setActingOnReport(rep.id, true);
    const res = await this.authService.actOnModerationReport(rep.id, 'resolve', this.getNoteInput(rep.id).trim() || undefined);
    this.setActingOnReport(rep.id, false);
    if (res.success) {
      this.setNoteInput(rep.id, '');
    }
  }

  async onDismissReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() && !(rep?.reason === 'broken' && this.canActOnReport(rep, false))) {
      return;
    }
    this.setActingOnReport(rep.id, true);
    const res = await this.authService.actOnModerationReport(rep.id, 'dismiss', this.getNoteInput(rep.id).trim() || undefined);
    this.setActingOnReport(rep.id, false);
    if (res.success) {
      this.setNoteInput(rep.id, '');
    }
  }

  async onReopenReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin()) return;
    this.setActingOnReport(rep.id, true);
    await this.authService.actOnModerationReport(rep.id, 'reopen', this.getNoteInput(rep.id).trim() || undefined);
    this.setActingOnReport(rep.id, false);
  }

  openPackage(pkg: LuantiPackage): void {
    this.authService.closeProfileDrawer(false);
    this.packageService.openPackageModal(pkg);
  }

  openPackageById(packageId: string): void {
    if (!packageId) return;
    this.authService.closeProfileDrawer(false);
    const existing = this.packageService.packages().find(
      p => p.id.toLowerCase() === packageId.toLowerCase()
    );
    if (existing) {
      this.packageService.openPackageModal(existing);
    } else {
      const [author, name] = packageId.split('/');
      if (author && name) {
        this.packageService.openPackageModalById(author, name, true);
      }
    }
  }

  openPackageAndEditTags(pkg: LuantiPackage): void {
    if (!this.authService.canManagePackage(pkg)) return;
    this.authService.closeProfileDrawer(false);
    this.packageService.openPackageModal(pkg, true, true);
  }

  toggleConfirmManagePackage(pkgId: string): void {
    this.confirmingPackageId.update(curr => (curr === pkgId ? null : pkgId));
  }

  async onAuthorManagePackage(pkg: LuantiPackage, action: 'delist' | 'restore' | 'remove'): Promise<void> {
    if (!pkg || !this.authService.canManagePackage(pkg)) return;
    const [author, name] = (pkg.id || `${pkg.author}/${pkg.name}`).split('/');
    if (!author || !name) return;
    this.managingPackageId.set(pkg.id);
    await this.packageService.moderatePackage(
      { author, name, id: pkg.id },
      action,
      `Author ${action} action from Profile Drawer`
    );
    this.managingPackageId.set(null);
    this.confirmingPackageId.set(null);
  }

  async onSaveAccount(): Promise<void> {
    if (!this.authService.isLoggedIn()) return;
    this.isSavingProfile.set(true);
    await this.authService.updateProfile({
      display_name: this.editDisplayName.trim(),
      bio: this.editBio.trim()
    });
    this.isSavingProfile.set(false);
  }

  async onRestorePackage(pkg: LuantiPackage): Promise<void> {
    if (!pkg || (!this.authService.isAdmin() && !this.authService.canManagePackage(pkg))) return;
    const [author, name] = (pkg.id || `${pkg.author}/${pkg.name}`).split('/');
    if (!author || !name) return;
    await this.packageService.moderatePackage(
      { author, name, id: pkg.id },
      'restore',
      'Restored by Admin'
    );
  }

  onOpenSubmitModal(): void {
    this.authService.closeProfileDrawer(false);
    this.packageService.openSubmitModal();
  }

  onOpenLinkAccountModal(): void {
    this.authService.closeProfileDrawer(false);
    this.authService.openAuthModal(false, {
      allowWhenLoggedIn: true,
      expandDirectSignIn: true,
      returnToProfileDrawer: true
    });
  }

  onPreviewPublicProfile(): void {
    const user = this.authService.currentUser();
    if (!user) return;
    this.authService.closeProfileDrawer(false);
    this.packageService.openAuthorDrawer(user.username, true, null);
  }

  onOpenMemberProfile(username: string): void {
    if (!username) return;
    this.authService.closeProfileDrawer(false);
    this.packageService.openAuthorDrawer(username, true, null);
  }

  canOpenAnalyticsDashboard(): boolean {
    if (this.authService.isAdmin()) return true;
    const user = this.authService.currentUser();
    if (!user) return false;
    return (
      this.authService.canViewAuthorAnalytics(user.username) ||
      this.userPackages().some(p => this.authService.canManagePackage(p))
    );
  }

  onOpenAnalyticsDashboard(): void {
    const user = this.authService.currentUser();
    if (!user || !this.canOpenAnalyticsDashboard()) return;
    this.packageService.openAnalyticsPage(user.username);
  }

  onOpenPackageAnalytics(pkg: LuantiPackage): void {
    if (!pkg) return;
    this.packageService.openAnalyticsPage(pkg.author, pkg.name);
  }
}

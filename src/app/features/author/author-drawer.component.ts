import {
  Component,
  ChangeDetectionStrategy,
  inject,
  signal,
  computed,
  effect,
  ElementRef,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PackageService } from '../../core/services/package.service';
import { AuthService } from '../../core/services/auth.service';
import { SettingsService } from '../../core/services/settings.service';
import { PwaService } from '../../core/services/pwa.service';
import {
  LuantiPackage,
  SortOption,
  UserIdentity,
  hasComplementaryContentDbSource,
  reconcilePackageDownloadCounts
} from '../../core/models/package.model';
import { isEligibleGitRepoUrl as checkEligibleGitRepoUrl } from '../../core/config/git-providers.config';
import { CompactNumberPipe } from '../../shared/pipes/compact-number.pipe';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ImgFallbackDirective } from '../../shared/directives/img-fallback.directive';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { PackageBadgesComponent } from '../../shared/components/package-badges.component';
import {
  DrawerPaginationComponent,
  computeDrawerTotalPages,
  filterAndSortDrawerPackages,
  sliceDrawerPage
} from '../../shared/components/drawer-pagination.component';
import {
  LucideX,
  LucideCheck,
  LucideStar,
  LucideDownload,
  LucideHeart,
  LucideGlobe,
  LucideShare2,
  LucideExternalLink,
  LucideUser,
  LucideSearch,
  LucideSlidersHorizontal,
  LucideTag,
  LucideLeaf,
  LucideTrendingUp,
  LucideRefreshCw,
  LucideShieldAlert
} from '@lucide/angular';
import { PackageGitSyncStatus } from '../../core/services/auth.service';

@Component({
  selector: 'app-author-drawer',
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
    LucideX,
    LucideCheck,
    LucideStar,
    LucideDownload,
    LucideHeart,
    LucideGlobe,
    LucideShare2,
    LucideExternalLink,
    LucideUser,
    LucideSearch,
    LucideSlidersHorizontal,
    LucideTag,
    LucideLeaf,
    LucideTrendingUp,
    LucideRefreshCw,
    LucideShieldAlert
  ],
  template: `
    @if (packageService.activeAuthorProfile(); as author) {
      <div
        (click)="packageService.closeAuthorDrawer()"
        role="dialog"
        aria-modal="true"
        aria-labelledby="author-drawer-title"
        class="z-50 flex justify-end luanti-modal-backdrop">

        <div
          appOverlayFocus
          #drawerScrollContainer
          (click)="$event.stopPropagation()"
          class="w-full max-w-2xl h-full glass-drawer flex flex-col p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto luanti-drawer-panel focus:outline-none">

          <!-- Sticky Mobile-First Creator Header -->
          <div class="sticky -top-4 sm:-top-6 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 bg-slate-950/85 backdrop-blur-xl border-b border-white/10 flex items-start justify-between gap-3">
            <div class="flex items-center gap-3 sm:gap-3.5 min-w-0">
              <div class="relative flex-shrink-0">
                @if (author.avatar_url && !avatarFailed()) {
                  <img
                    [src]="author.avatar_url"
                    [alt]="author.username"
                    (error)="avatarFailed.set(true)"
                    class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl border border-white/20 shadow-lg object-cover bg-slate-900"
                  />
                } @else {
                  <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300 font-black text-lg sm:text-xl shadow-lg">
                    {{ author.username.charAt(0).toUpperCase() }}
                  </div>
                }
                @if (author.is_registered) {
                  <span
                    [appTooltip]="'author.verifiedCreator' | translate"
                    class="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center ring-2 ring-slate-950 shadow">
                    <svg lucideCheck class="w-2.5 h-2.5 stroke-[3]"></svg>
                  </span>
                }
              </div>

              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h1 id="author-drawer-title" class="text-base sm:text-lg font-extrabold text-white truncate">
                    {{ author.display_name || author.username }}
                  </h1>
                  @if (author.is_registered) {
                    <span class="glass-badge glass-badge-emerald font-bold text-[10px]">
                      {{ 'author.verifiedCreator' | translate }}
                    </span>
                  }
                  @if (author.rank && author.rank !== 'MEMBER' && author.rank !== 'NEW_MEMBER') {
                    <span class="glass-badge glass-badge-purple font-bold text-[10px]">
                      {{ author.rank.replace('_', ' ') }}
                    </span>
                  }
                </div>
                <span class="text-xs text-sky-400 font-mono block truncate">&#64;{{ author.username }}</span>
              </div>
            </div>

            <div class="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                (click)="shareAuthorProfile()"
                [appTooltip]="copiedShareUrl() ? ('modal.copied' | translate) : ('author.shareProfile' | translate)"
                [attr.aria-label]="'author.shareProfile' | translate"
                class="p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer">
                @if (copiedShareUrl()) {
                  <svg lucideCheck class="w-4 h-4 text-emerald-400"></svg>
                } @else {
                  <svg lucideShare2 class="w-4 h-4 text-sky-400"></svg>
                }
              </button>

              <button
                type="button"
                (click)="packageService.closeAuthorDrawer()"
                aria-label="Close author profile drawer"
                class="p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer">
                <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5"></svg>
              </button>
            </div>
          </div>

          <!-- Creator Bio & Quick Actions Card -->
          <div class="p-4 rounded-2xl glass-panel space-y-3">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <svg lucideUser class="w-3.5 h-3.5 text-sky-400"></svg>
                <span>{{ 'author.aboutCreator' | translate }}</span>
              </span>

              <div class="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  (click)="openAuthorAnalytics()"
                  class="px-2.5 py-1 rounded-lg glass-btn-sky text-white text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer">
                  <svg lucideTrendingUp class="w-3.5 h-3.5"></svg>
                  <span>{{ 'analytics.openDashboardBtn' | translate }}</span>
                </button>
                @if (isOwnProfile()) {
                  <button
                    type="button"
                    (click)="openOwnAccountSettings()"
                    class="px-2.5 py-1 rounded-lg glass-btn text-sky-300 hover:text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer">
                    <span>{{ 'author.editMyBio' | translate }}</span>
                  </button>
                }
                <button
                  type="button"
                  (click)="filterCatalogByAuthor()"
                  class="px-2.5 py-1 rounded-lg glass-btn text-slate-200 hover:text-white text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer">
                  <svg lucideSearch class="w-3 h-3 text-sky-400"></svg>
                  <span>{{ 'author.filterAllCatalog' | translate }}</span>
                </button>
              </div>
            </div>

            <p class="text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-line break-words">
              {{ author.bio || ('author.noBioFallback' | translate) }}
            </p>

            <!-- Verified Forges, ContentDB Link, Website & Support Creator CTA -->
            @if (author.identities.length > 0 || author.contentdb_url || author.website_url || author.donate_url) {
              <div class="pt-2 border-t border-white/10 flex items-center gap-1.5 flex-wrap">
                @for (id of author.identities; track id.provider + ':' + id.username) {
                  <a
                    [href]="getIdentityUrl(id)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="px-2.5 py-1 rounded-xl glass-pill text-slate-200 hover:text-white hover:border-sky-400/50 text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <span class="uppercase text-[9px] font-black text-sky-400">{{ id.provider }}</span>
                    <span class="font-mono">&#64;{{ id.username }}</span>
                    <svg lucideExternalLink class="w-2.5 h-2.5 text-slate-400"></svg>
                  </a>
                }

                @if (author.contentdb_url && !hasContentDbIdentity(author.identities)) {
                  <a
                    [href]="author.contentdb_url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="px-2.5 py-1 rounded-xl glass-pill text-slate-200 hover:text-white hover:border-sky-400/50 text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg lucideGlobe class="w-3 h-3 text-sky-400"></svg>
                    <span>ContentDB</span>
                    <svg lucideExternalLink class="w-2.5 h-2.5 text-slate-400"></svg>
                  </a>
                }

                @if (author.website_url) {
                  <a
                    [href]="author.website_url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="px-2.5 py-1 rounded-xl glass-pill text-slate-200 hover:text-white hover:border-sky-400/50 text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg lucideGlobe class="w-3 h-3 text-emerald-400"></svg>
                    <span>Website</span>
                    <svg lucideExternalLink class="w-2.5 h-2.5 text-slate-400"></svg>
                  </a>
                }

                @if (author.donate_url) {
                  <a
                    [href]="author.donate_url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ml-auto px-3 py-1 rounded-xl glass-btn-rose text-rose-100 text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg lucideHeart class="w-3 h-3 text-rose-300 fill-rose-400" [style.fill]="'#fb7185'"></svg>
                    <span>{{ 'author.supportCreator' | translate }}</span>
                    <svg lucideExternalLink class="w-2.5 h-2.5"></svg>
                  </a>
                }
              </div>
            }
          </div>

          <!-- 4-Card Creator Impact Scorecard (Mobile-First 2x2 Grid -> 4-Col on sm+) -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div class="p-3 rounded-2xl glass-panel flex flex-col justify-between">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {{ 'author.totalPackages' | translate }}
              </span>
              <span class="text-base sm:text-lg font-black text-white mt-1">
                {{ authorPackages().length }}
              </span>
              <span class="text-[10px] text-slate-400 mt-0.5 truncate">
                {{ typeBreakdownSummary() }}
              </span>
            </div>

            <div class="p-3 rounded-2xl glass-panel flex flex-col justify-between">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {{ 'author.totalDownloads' | translate }}
              </span>
              <span class="text-base sm:text-lg font-black text-emerald-400 mt-1">
                {{ totalDownloads() | compactNumber }}
              </span>
              <span data-testid="author-downloads-breakdown" class="text-[10px] text-slate-400 mt-0.5 truncate">
                @if (officialCount() > 0 || totalCdbDownloads() > 0) {
                  Hub {{ totalHubDownloads() | compactNumber }} • CDB {{ totalCdbDownloads() | compactNumber }}
                } @else {
                  Luanti Hub: {{ totalHubDownloads() | compactNumber }}
                }
              </span>
            </div>

            <div class="p-3 rounded-2xl glass-panel flex flex-col justify-between">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {{ 'author.avgRating' | translate }}
              </span>
              <div class="flex items-center gap-1 text-base sm:text-lg font-black text-amber-400 mt-1">
                <svg lucideStar class="w-4 h-4 fill-amber-400 text-amber-400" [style.fill]="'#fbbf24'" [color]="'#fbbf24'"></svg>
                <span>{{ averageRating() > 0 ? averageRating() : '—' }}</span>
              </div>
              <span class="text-[10px] text-slate-400 mt-0.5 truncate">
                {{ ratedCount() }} rated
              </span>
            </div>

            <div class="p-3 rounded-2xl glass-panel flex flex-col justify-between">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {{ 'author.sourcesLabel' | translate }}
              </span>
              <div data-testid="author-sources-badges" class="flex items-center gap-1.5 mt-1 flex-wrap">
                @if (gitCount() > 0) {
                  <span class="glass-badge glass-badge-amber font-bold text-[10px]">
                    {{ gitCount() }} Git
                  </span>
                }
                @if (officialCount() > 0) {
                  <span class="glass-badge glass-badge-emerald font-bold text-[10px]">
                    {{ officialCount() }} CDB
                  </span>
                }
              </div>
              <span class="text-[10px] text-slate-400 mt-0.5 truncate">
                Open-source
              </span>
            </div>
          </div>

          <!-- Top Specialties & Tags (Interactive Filter Pills) -->
          @if (topAuthorTags().length > 0) {
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <svg lucideTag class="w-3 h-3 text-sky-400"></svg>
                  <span>{{ 'author.topTags' | translate }}</span>
                </span>
                @if (selectedTag() !== 'all') {
                  <button
                    type="button"
                    (click)="selectTag('all')"
                    class="text-[10px] font-semibold text-sky-400 hover:text-sky-300 transition cursor-pointer">
                    {{ 'catalog.allTags' | translate }}
                  </button>
                }
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                @for (tag of topAuthorTags(); track tag.name) {
                  <button
                    type="button"
                    (click)="selectTag(selectedTag() === tag.name ? 'all' : tag.name)"
                    [appTooltip]="tag.name === 'organic_code' ? ('card.organicCodeTooltip' | translate) : ('modal.filterByTagTooltip' | translate:{ tag: packageService.getTagDisplayTitle(tag.name) })"
                    [class]="selectedTag() === tag.name ? 'bg-sky-500/25 text-sky-300 border-sky-400/50 shadow-sm' : 'glass-pill text-slate-300 hover:text-white'"
                    class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-medium transition cursor-pointer">
                    @if (tag.name === 'organic_code') {
                      <svg lucideLeaf class="w-3 h-3 text-emerald-400 flex-shrink-0"></svg>
                      <span>#{{ 'card.organicCodeLabel' | translate }}</span>
                    } @else {
                      <span>#{{ packageService.getTagDisplayTitle(tag.name) }}</span>
                    }
                    <span class="text-slate-400 font-mono text-[10px]">({{ tag.count }})</span>
                  </button>
                }
              </div>
            </div>
          }

          <!-- Author's Packages Section (Filterable, Sortable & Paginated 8/page) -->
          <div #packagesSectionTop class="space-y-3 flex-1 flex flex-col">
            @if (authService.isSyncingAuthorGit()) {
              <div
                data-testid="author-drawer-git-sync-progress"
                class="p-2.5 rounded-xl bg-sky-500/10 border border-sky-400/30 flex items-center justify-between gap-2 text-xs text-sky-200 animate-pulse">
                <div class="flex items-center gap-2 min-w-0">
                  <svg lucideRefreshCw class="w-3.5 h-3.5 text-sky-400 animate-spin flex-shrink-0"></svg>
                  <span class="font-semibold truncate">{{ 'profile.verifyingGitReposProgress' | translate }}</span>
                </div>
                @if (authService.syncAuthorGitProgress(); as prog) {
                  <span class="font-mono font-bold text-[11px] text-sky-300 flex-shrink-0">
                    {{ prog.processed }} / {{ prog.total }}
                  </span>
                }
              </div>
            } @else if (author.is_registered && (authService.isAdmin() || isOwnProfile() || (author.git_sync?.pendingQueueCount ?? 0) > 0 || unsyncedEligibleGitPackages().length > 0)) {
              <div
                data-testid="author-drawer-git-sync-diagnostics"
                class="px-3 py-2 rounded-xl glass-panel border border-white/10 flex items-center justify-between gap-2 flex-wrap text-[11px]">
                <div class="flex items-center gap-2 flex-wrap text-slate-300">
                  <span class="font-bold text-sky-300">{{ 'profile.gitSyncLabel' | translate }}</span>
                  <span class="glass-badge glass-badge-emerald font-bold text-[10px]">
                    {{ author.git_sync?.alreadySyncedCount ?? gitCount() }} {{ 'profile.gitSyncedBadge' | translate }}
                  </span>
                  @if ((author.git_sync?.pendingQueueCount ?? unsyncedEligibleGitPackages().length) > 0) {
                    <span class="glass-badge glass-badge-sky font-bold text-[10px]">
                      {{ author.git_sync?.pendingQueueCount ?? unsyncedEligibleGitPackages().length }} {{ 'profile.gitQueuedBadge' | translate }}
                    </span>
                  }
                  @if ((author.git_sync?.brokenReportCount ?? 0) > 0) {
                    <span class="glass-badge glass-badge-amber font-bold text-[10px]">
                      {{ author.git_sync?.brokenReportCount }} {{ 'profile.gitBrokenBadge' | translate }}
                    </span>
                  }
                </div>
                @if (authService.isAdmin() || isOwnProfile() || (author.git_sync?.pendingQueueCount ?? unsyncedEligibleGitPackages().length) > 0) {
                  <button
                    type="button"
                    data-testid="author-drawer-verify-git-btn"
                    (click)="onManualSyncAuthorGit()"
                    class="px-2.5 py-1 rounded-lg glass-btn-sky text-white text-[10px] font-bold inline-flex items-center gap-1 transition cursor-pointer">
                    <svg lucideRefreshCw class="w-3 h-3"></svg>
                    <span>{{ 'profile.verifySyncGitBtn' | translate }}</span>
                  </button>
                }
              </div>
            }

            <!-- Category Filter Pills + Sort Controls -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-white/10">
              <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                <button
                  type="button"
                  (click)="selectCategory('all')"
                  [class]="selectedCategory() === 'all' ? 'bg-sky-500/25 text-sky-300 border-sky-400/50' : 'glass-pill text-slate-400 hover:text-white'"
                  class="px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition cursor-pointer">
                  {{ 'header.filterAll' | translate }} ({{ authorPackages().length }})
                </button>
                @if (gameCount() > 0) {
                  <button
                    type="button"
                    (click)="selectCategory('game')"
                    [class]="selectedCategory() === 'game' ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50' : 'glass-pill text-slate-400 hover:text-white'"
                    class="px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition cursor-pointer">
                    {{ 'header.filterGames' | translate }} ({{ gameCount() }})
                  </button>
                }
                @if (modCount() > 0) {
                  <button
                    type="button"
                    (click)="selectCategory('mod')"
                    [class]="selectedCategory() === 'mod' ? 'bg-sky-500/25 text-sky-300 border-sky-400/50' : 'glass-pill text-slate-400 hover:text-white'"
                    class="px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition cursor-pointer">
                    {{ 'header.filterMods' | translate }} ({{ modCount() }})
                  </button>
                }
                @if (txpCount() > 0) {
                  <button
                    type="button"
                    (click)="selectCategory('txp')"
                    [class]="selectedCategory() === 'txp' ? 'bg-purple-500/25 text-purple-300 border-purple-400/50' : 'glass-pill text-slate-400 hover:text-white'"
                    class="px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition cursor-pointer">
                    {{ 'header.filterTxp' | translate }} ({{ txpCount() }})
                  </button>
                }
                @if (gitCount() > 0) {
                  <button
                    type="button"
                    (click)="selectCategory('git')"
                    [class]="selectedCategory() === 'git' ? 'bg-amber-500/25 text-amber-300 border-amber-400/50' : 'glass-pill text-slate-400 hover:text-white'"
                    class="px-2.5 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition cursor-pointer">
                    {{ 'header.filterGit' | translate }} ({{ gitCount() }})
                  </button>
                }
              </div>

              <div class="flex items-center gap-1.5 glass-panel rounded-xl px-2.5 py-1 text-[11px] self-start sm:self-auto flex-shrink-0">
                <svg lucideSlidersHorizontal class="w-3 h-3 text-sky-400"></svg>
                <select
                  [ngModel]="sortBy()"
                  (ngModelChange)="onSortChange($event)"
                  aria-label="Sort author packages"
                  class="bg-transparent text-white font-bold focus:outline-none cursor-pointer">
                  <option value="downloads" class="bg-slate-900 text-white">{{ 'catalog.sortDownloads' | translate }}</option>
                  <option value="score" class="bg-slate-900 text-white">{{ 'catalog.sortScore' | translate }}</option>
                  <option value="updated" class="bg-slate-900 text-white">{{ 'catalog.sortUpdated' | translate }}</option>
                  <option value="title" class="bg-slate-900 text-white">{{ 'catalog.sortTitle' | translate }}</option>
                </select>
              </div>
            </div>

            <!-- Inline Quick Search when author has > 5 packages -->
            @if (authorPackages().length > 5) {
              <div>
                <input
                  type="text"
                  [ngModel]="searchTerm()"
                  (ngModelChange)="onSearchInput($event)"
                  [placeholder]="'author.searchAuthorPackages' | translate"
                  class="w-full glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
              </div>
            }

            <!-- Paginated Package List -->
            @if (filteredAuthorPackages().length === 0) {
              <div class="p-6 rounded-2xl glass-panel text-center space-y-2">
                <p class="text-xs text-slate-400">{{ 'common.noResults' | translate }}</p>
              </div>
            } @else {
              <div class="space-y-2">
                @for (pkg of pagedAuthorPackages(); track pkg.id) {
                  <div class="p-3 rounded-2xl glass-panel flex items-center justify-between gap-3 text-xs hover:border-sky-400/40 transition">
                    <a
                      [href]="getPackageUrl(pkg)"
                      (click)="onPackageLinkClick($event, pkg)"
                      class="flex items-center gap-3 text-left flex-1 min-w-0 group cursor-pointer no-underline">
                      <img
                        [src]="pkg.banner || pkg.thumbnail || 'logo.svg'"
                        [fallbackThumbnail]="pkg.thumbnail || ''"
                        appImgFallback
                        [alt]="pkg.title"
                        loading="lazy"
                        decoding="async"
                        class="w-11 h-11 rounded-xl object-cover bg-slate-900 flex-shrink-0 border border-white/10"
                      />
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5">
                          <h4 class="font-bold text-white group-hover:text-sky-400 transition truncate">
                            {{ pkg.title }}
                          </h4>
                          @if (pkg.score > 0) {
                            <span class="flex items-center gap-0.5 text-[10px] font-bold text-amber-400 flex-shrink-0">
                              <svg lucideStar class="w-2.5 h-2.5 fill-amber-400 text-amber-400" [style.fill]="'#fbbf24'" [color]="'#fbbf24'"></svg>
                              {{ pkg.score }}
                            </span>
                          }
                        </div>
                        <p class="text-[11px] text-slate-400 truncate mt-0.5">
                          {{ pkg.short_desc || pkg.name }}
                        </p>
                        <div class="flex items-center gap-1.5 text-[10px] text-slate-400 mt-1 flex-wrap">
                          <app-package-badges
                            [package]="pkg"
                            [compact]="true"
                            [showOfficial]="false"
                            [showFeatured]="false">
                          </app-package-badges>
                          <span>•</span>
                          <span class="font-mono">{{ (pkg.downloads || 0) | compactNumber }} dl</span>
                          @if (getPackageSyncStatus(pkg.id); as syncStatus) {
                            @if (syncStatus.state === 'syncing') {
                              <span
                                data-testid="author-pkg-sync-status-syncing"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-300 font-bold text-[9px] animate-pulse">
                                <svg lucideRefreshCw class="w-2.5 h-2.5 animate-spin"></svg>
                                <span>{{ 'profile.pkgSyncingBadge' | translate }}</span>
                              </span>
                            } @else if (syncStatus.state === 'synced') {
                              <span
                                data-testid="author-pkg-sync-status-synced"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-[9px]">
                                <svg lucideCheck class="w-2.5 h-2.5"></svg>
                                <span>{{ 'profile.pkgSyncedBadge' | translate }}</span>
                              </span>
                            } @else if (syncStatus.state === 'failed' || syncStatus.state === 'conflict') {
                              <span
                                data-testid="author-pkg-sync-status-failed"
                                [appTooltip]="syncStatus.message || ('profile.pkgSyncFailedBadge' | translate)"
                                [appTooltipTap]="true"
                                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold text-[9px]">
                                <svg lucideShieldAlert class="w-2.5 h-2.5 text-amber-400 flex-shrink-0"></svg>
                                <span>{{ 'profile.pkgSyncFailedBadge' | translate }}</span>
                              </span>
                            }
                          }
                        </div>
                      </div>
                    </a>

                    <div class="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        (click)="packageService.togglePackageFavorite(pkg)"
                        [attr.aria-label]="settingsService.isFavorite(pkg.id) ? ('card.unfavoriteTooltip' | translate) : ('card.favoriteTooltip' | translate)"
                        class="p-2 rounded-xl glass-icon-btn text-white transition cursor-pointer">
                        <svg
                          lucideHeart
                          [class]="settingsService.isFavorite(pkg.id) ? 'w-3.5 h-3.5 fill-rose-500 text-rose-500' : 'w-3.5 h-3.5'"
                          [style.fill]="settingsService.isFavorite(pkg.id) ? '#f43f5e' : 'none'"
                          [color]="settingsService.isFavorite(pkg.id) ? '#f43f5e' : 'currentColor'">
                        </svg>
                      </button>

                      <button
                        type="button"
                        (click)="packageService.downloadPackage(pkg)"
                        [attr.aria-label]="'card.downloadZip' | translate"
                        class="p-2 rounded-xl glass-btn-primary text-white transition cursor-pointer">
                        <svg lucideDownload class="w-3.5 h-3.5"></svg>
                      </button>
                    </div>
                  </div>
                }
              </div>

              <!-- Pagination Bar (8 per page) -->
              <app-drawer-pagination
                [currentPage]="currentPage()"
                [totalPages]="totalPages()"
                [totalItems]="filteredAuthorPackages().length"
                (pageChange)="setPage($event)">
              </app-drawer-pagination>
            }
          </div>

        </div>
      </div>
    }
  `
})
export class AuthorDrawerComponent {
  readonly packageService = inject(PackageService);
  readonly authService = inject(AuthService);
  readonly settingsService = inject(SettingsService);
  readonly pwaService = inject(PwaService);

  readonly packagesSectionTop = viewChild<ElementRef<HTMLElement>>('packagesSectionTop');

  readonly avatarFailed = signal(false);
  readonly copiedShareUrl = signal(false);
  readonly selectedCategory = signal<'all' | 'game' | 'mod' | 'txp' | 'git'>('all');
  readonly selectedTag = signal<string>('all');
  readonly sortBy = signal<SortOption>('downloads');
  readonly searchTerm = signal<string>('');
  readonly currentPage = signal<number>(1);

  private readonly autoSyncedAuthorsInSession = new Set<string>();

  constructor() {
    effect(() => {
      const username = this.packageService.activeAuthorUsername();
      if (username) {
        this.avatarFailed.set(false);
        this.selectedCategory.set('all');
        this.selectedTag.set('all');
        this.sortBy.set('downloads');
        this.searchTerm.set('');
        this.currentPage.set(1);
      }
    });

    effect(() => {
      const author = this.packageService.activeAuthorProfile();
      const unsynced = this.unsyncedEligibleGitPackages();
      const pendingFromServer = Number(author?.git_sync?.pendingQueueCount || 0);
      if (
        author &&
        author.is_registered &&
        (unsynced.length > 0 || pendingFromServer > 0) &&
        !this.authService.isSyncingAuthorGit()
      ) {
        const key = author.username.trim().toLowerCase();
        if (key && !this.autoSyncedAuthorsInSession.has(key)) {
          this.autoSyncedAuthorsInSession.add(key);
          queueMicrotask(() => {
            this.triggerAuthorGitSync(
              author.username,
              unsynced.map(p => p.id),
              false
            );
          });
        }
      }
    });
  }

  readonly isOwnProfile = computed(() => {
    const user = this.authService.currentUser();
    const author = this.packageService.activeAuthorProfile();
    if (!user || !author) return false;
    const authorLower = author.username.toLowerCase();
    return (
      user.username.toLowerCase() === authorLower ||
      (user.identities || []).some(i => (i.username || '').toLowerCase() === authorLower)
    );
  });

  readonly authorPackages = computed<LuantiPackage[]>(() => {
    const username = this.packageService.activeAuthorUsername();
    if (!username) return [];
    return this.packageService.getAuthorPackages(username);
  });

  readonly gameCount = computed(() => this.authorPackages().filter(p => p.type === 'game').length);
  readonly modCount = computed(() => this.authorPackages().filter(p => p.type === 'mod').length);
  readonly txpCount = computed(() => this.authorPackages().filter(p => p.type === 'txp').length);
  readonly gitCount = computed(() =>
    this.authorPackages().filter(p => p.sources?.includes('git') || p.source === 'git').length
  );
  readonly officialCount = computed(() =>
    this.authorPackages().filter(p => hasComplementaryContentDbSource(p)).length
  );

  readonly unsyncedEligibleGitPackages = computed<LuantiPackage[]>(() => {
    const statuses = this.authService.packageSyncStatuses();
    return this.authorPackages().filter(pkg => {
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

  async onManualSyncAuthorGit(): Promise<void> {
    const author = this.packageService.activeAuthorProfile();
    if (!author) return;
    await this.triggerAuthorGitSync(
      author.username,
      this.unsyncedEligibleGitPackages().map(p => p.id),
      this.authService.isAdmin() || this.isOwnProfile()
    );
  }

  async triggerAuthorGitSync(username: string, candidateIds: string[], force = false): Promise<void> {
    const res = await this.authService.syncAuthorGitPackages(username, candidateIds, force);
    if (res.syncedCount > 0) {
      await this.packageService.initCatalog(true);
    }
    const diag = await this.authService.fetchAuthorGitSyncStatus(username);
    if (diag) {
      this.packageService.updateActiveAuthorGitSync({
        totalContentDbPackages: diag.totalContentDbPackages,
        alreadySyncedCount: diag.alreadySyncedCount,
        pendingQueueCount: diag.pendingQueueCount,
        skippedNoRepoCount: diag.skippedNoRepoCount,
        brokenReportCount: diag.brokenReportCount,
        conflictCount: diag.conflictCount
      });
    }
  }

  readonly typeBreakdownSummary = computed(() => {
    const parts: string[] = [];
    if (this.gameCount() > 0) parts.push(`${this.gameCount()}G`);
    if (this.modCount() > 0) parts.push(`${this.modCount()}M`);
    if (this.txpCount() > 0) parts.push(`${this.txpCount()}T`);
    return parts.join(' • ') || '0';
  });

  private readonly reconciledDownloadSums = computed(() => {
    let total = 0;
    let cdb = 0;
    let hub = 0;
    for (const p of this.authorPackages()) {
      const hasOfficial = hasComplementaryContentDbSource(p);
      const rec = reconcilePackageDownloadCounts({
        contentdbDownloads: p.contentdb_downloads || 0,
        luantihubDownloads: p.luantihub_downloads || 0,
        reportedTotalDownloads: p.downloads || 0,
        hasContentDbSource: hasOfficial,
        isPureGitOnly: !hasOfficial
      });
      total += rec.downloads;
      cdb += rec.contentdbDownloads;
      hub += rec.luantihubDownloads;
    }
    return { total, cdb, hub };
  });

  readonly totalDownloads = computed(() => this.reconciledDownloadSums().total);
  readonly totalCdbDownloads = computed(() => this.reconciledDownloadSums().cdb);
  readonly totalHubDownloads = computed(() => this.reconciledDownloadSums().hub);

  readonly ratedCount = computed(() =>
    this.authorPackages().filter(p => (p.score || 0) > 0).length
  );

  readonly averageRating = computed(() => {
    const rated = this.authorPackages().filter(p => (p.score || 0) > 0);
    if (rated.length === 0) return 0;
    const sum = rated.reduce((acc, p) => acc + (p.score || 0), 0);
    return Math.round((sum / rated.length) * 10) / 10;
  });

  readonly topAuthorTags = computed<Array<{ name: string; count: number }>>(() => {
    const counts = new Map<string, number>();
    const ignored = new Set(['mod', 'game', 'txp', 'modpack', 'texture_pack', 'git', 'github', 'codeberg', 'mesehub', 'gitlab', 'bitbucket', 'contentdb']);
    for (const pkg of this.authorPackages()) {
      const uniquePkgTags = new Set<string>();
      for (const rawTag of [...(pkg.tags || []), ...(pkg.badge_tags || [])]) {
        const clean = String(rawTag || '').trim().toLowerCase();
        if (!clean || ignored.has(clean)) continue;
        uniquePkgTags.add(clean);
      }
      for (const clean of uniquePkgTags) {
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 6);
  });

  readonly filteredAuthorPackages = computed<LuantiPackage[]>(() =>
    filterAndSortDrawerPackages(this.authorPackages(), {
      category: this.selectedCategory(),
      tag: this.selectedTag(),
      searchTerm: this.searchTerm(),
      sortBy: this.sortBy()
    })
  );

  readonly totalPages = computed(() =>
    computeDrawerTotalPages(this.filteredAuthorPackages().length)
  );

  readonly pagedAuthorPackages = computed<LuantiPackage[]>(() =>
    sliceDrawerPage(this.filteredAuthorPackages(), this.currentPage())
  );

  selectCategory(cat: 'all' | 'game' | 'mod' | 'txp' | 'git'): void {
    this.selectedCategory.set(cat);
    this.currentPage.set(1);
  }

  selectTag(tag: string): void {
    this.selectedTag.set(tag);
    this.currentPage.set(1);
  }

  onSortChange(nextSort: SortOption): void {
    this.sortBy.set(nextSort);
    this.currentPage.set(1);
  }

  onSearchInput(term: string): void {
    this.searchTerm.set(term);
    this.currentPage.set(1);
  }

  setPage(nextPage: number): void {
    const clamped = Math.min(Math.max(1, nextPage), this.totalPages());
    this.currentPage.set(clamped);
    try {
      this.packagesSectionTop()?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch {
      // Ignore scrollIntoView errors in headless tests
    }
  }

  openPackage(pkg: LuantiPackage): void {
    this.packageService.openPackageFromAuthorDrawer(pkg, true);
  }

  getPackageUrl(pkg: LuantiPackage): string {
    return `/package/${encodeURIComponent(pkg?.author || '')}/${encodeURIComponent(pkg?.name || '')}`;
  }

  onPackageLinkClick(event: MouseEvent, pkg: LuantiPackage): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.openPackage(pkg);
  }

  filterCatalogByAuthor(): void {
    const author = this.packageService.activeAuthorProfile();
    if (!author) return;
    this.packageService.searchByTermFromModal(author.username);
  }

          openOwnAccountSettings(): void {
    this.packageService.closeAuthorDrawer(false, false);
    this.authService.openProfileDrawer(true);
  }

  openAuthorAnalytics(): void {
    const author = this.packageService.activeAuthorProfile();
    if (!author) return;
    this.packageService.openAnalyticsPage(author.username);
  }

  getIdentityUrl(id: UserIdentity): string {
    if (id.profile_url && id.profile_url.startsWith('http')) return id.profile_url;
    switch (id.provider) {
      case 'codeberg':
        return `https://codeberg.org/${encodeURIComponent(id.username)}`;
      case 'mesehub':
        return `https://git.minetest.land/${encodeURIComponent(id.username)}`;
      case 'gitlab':
        return `https://gitlab.com/${encodeURIComponent(id.username)}`;
      case 'contentdb':
        return `https://content.luanti.org/users/${encodeURIComponent(id.username)}/`;
      case 'forums':
        return `https://forum.luanti.org/memberlist.php?mode=viewprofile&un=${encodeURIComponent(id.username)}`;
      default:
        return `https://github.com/${encodeURIComponent(id.username)}`;
    }
  }

  hasContentDbIdentity(identities: UserIdentity[]): boolean {
    return (identities || []).some(i => i.provider === 'contentdb');
  }

  async shareAuthorProfile(): Promise<void> {
    const author = this.packageService.activeAuthorProfile();
    if (!author || typeof window === 'undefined') return;
    const shareUrl = `${window.location.origin}/author/${encodeURIComponent(author.username)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      }
      this.copiedShareUrl.set(true);
      this.pwaService.showToast('common.copiedToClipboard');
      setTimeout(() => this.copiedShareUrl.set(false), 2000);
      if (typeof navigator.share === 'function') {
        await navigator.share({
          title: `${author.display_name} (@${author.username}) — LuantiHub`,
          url: shareUrl
        });
      }
    } catch {
      // Ignore user cancellation of native share sheet
    }
  }
}

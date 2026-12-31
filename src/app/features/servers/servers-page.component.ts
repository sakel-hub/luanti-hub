import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  computed,
  inject
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import {
  LucideAlertCircle,
  LucideArrowDown,
  LucideArrowUp,
  LucideGlobe,
  LucideLayoutList,
  LucidePause,
  LucidePlay,
  LucideRefreshCw,
  LucideSearch,
  LucideServer,
  LucideSparkles,
  LucideTable,
  LucideUsers,
  LucideX
} from '@lucide/angular';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { LuantiPackage } from '../../core/models/package.model';
import {
  PublicServerEntry,
  ServerRegionCode,
  ServerSortField
} from '../../core/models/server.model';
import { PackageService } from '../../core/services/package.service';
import { ServerListService } from '../../core/services/server-list.service';
import { SettingsService } from '../../core/services/settings.service';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ServerCardRowComponent } from './server-card-row.component';
import { ServerTableComponent } from './server-table.component';

@Component({
  selector: 'app-servers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    TranslatePipe,
    TooltipDirective,
    ServerCardRowComponent,
    ServerTableComponent,
    LucideServer,
    LucideUsers,
    LucideGlobe,
    LucideRefreshCw,
    LucidePlay,
    LucidePause,
    LucideSearch,
    LucideX,
    LucideLayoutList,
    LucideTable,
    LucideSparkles,
    LucideArrowUp,
    LucideArrowDown,
    LucideAlertCircle
  ],
  template: `
    <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-5">
      <!-- Live SR-only Announcements (Copy + Sort) -->
      <div class="sr-only" role="status" aria-live="polite">
        {{ serverListService.sortAnnouncement() }} {{ serverListService.copyAnnouncement() }}
      </div>

      <!-- Telemetry Header -->
      <section class="p-4 sm:p-5 rounded-3xl glass-panel space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="w-2.5 h-2.5 rounded-full flex-shrink-0"
                [class]="serverListService.isStale() ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'"
                aria-hidden="true">
              </span>
              <h1 class="text-lg sm:text-2xl font-black text-white tracking-tight">
                {{ 'servers.pageTitle' | translate }}
              </h1>
              @if (serverListService.isStale()) {
                <span class="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                  {{ 'servers.staleSnapshotBadge' | translate }}
                </span>
              }
            </div>
            <p class="text-xs text-slate-400">
              {{ 'servers.pageSubtitle' | translate }}
            </p>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            @if (serverListService.fetchedAt()) {
              <span class="text-[11px] font-mono text-slate-400 px-2.5 py-1 rounded-lg bg-slate-950/55 border border-white/10">
                {{ 'servers.updatedAgo' | translate:{ seconds: serverListService.lastUpdatedSecondsAgo() } }}
              </span>
            }

            <button
              type="button"
              (click)="toggleAutoRefresh()"
              [attr.aria-pressed]="serverListService.autoRefreshEnabled()"
              [appTooltip]="'servers.autoRefreshTooltip' | translate"
              [class]="serverListService.autoRefreshEnabled() ? 'glass-btn-emerald text-emerald-200' : 'glass-btn text-slate-300'"
              class="h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              @if (serverListService.autoRefreshEnabled()) {
                <svg lucidePause class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.autoRefreshOn' | translate }}</span>
              } @else {
                <svg lucidePlay class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.autoRefreshOff' | translate }}</span>
              }
            </button>

            <button
              type="button"
              (click)="refreshNow()"
              [disabled]="serverListService.isRefreshing() || serverListService.isLoading()"
              [attr.aria-label]="'servers.refreshNow' | translate"
              [appTooltip]="'servers.refreshNow' | translate"
              class="h-8 px-3 rounded-xl glass-btn-sky text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <svg
                lucideRefreshCw
                [class]="(serverListService.isRefreshing() || serverListService.isLoading()) ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'"
                aria-hidden="true">
              </svg>
              <span>{{ 'servers.refreshBtn' | translate }}</span>
            </button>
          </div>
        </div>

        <!-- 4 Compact Live KPI Cards -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div class="p-3 rounded-2xl bg-slate-950/55 border border-white/10">
            <div class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <svg lucideUsers class="w-3.5 h-3.5 text-emerald-400" aria-hidden="true"></svg>
              <span>{{ 'servers.kpiPlayers' | translate }}</span>
            </div>
            <div class="mt-1 text-lg sm:text-xl font-black font-mono text-white">
              {{ serverListService.total().clients }}
              <span class="text-xs font-semibold text-slate-500">/ {{ serverListService.totalMax().clients }}</span>
            </div>
          </div>

          <div class="p-3 rounded-2xl bg-slate-950/55 border border-white/10">
            <div class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <svg lucideServer class="w-3.5 h-3.5 text-cyan-400" aria-hidden="true"></svg>
              <span>{{ 'servers.kpiServers' | translate }}</span>
            </div>
            <div class="mt-1 text-lg sm:text-xl font-black font-mono text-white">
              {{ serverListService.total().servers }}
              <span class="text-xs font-semibold text-slate-500">/ {{ serverListService.totalMax().servers }}</span>
            </div>
          </div>

          <div class="p-3 rounded-2xl bg-slate-950/55 border border-white/10">
            <div class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <svg lucideUsers class="w-3.5 h-3.5 text-sky-400" aria-hidden="true"></svg>
              <span>{{ 'servers.kpiActive' | translate }}</span>
            </div>
            <div class="mt-1 text-lg sm:text-xl font-black font-mono text-emerald-300">
              {{ serverListService.activeServerCount() }}
            </div>
          </div>

          <div class="p-3 rounded-2xl bg-slate-950/55 border border-white/10 space-y-1">
            <div class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <svg lucideGlobe class="w-3.5 h-3.5 text-sky-400" aria-hidden="true"></svg>
              <span>{{ 'servers.kpiRegions' | translate }}</span>
            </div>
            <div class="flex flex-wrap gap-1">
              @for (reg of serverListService.regionCounts(); track reg.region) {
                <button
                  type="button"
                  (click)="selectRegionQuick(reg.region)"
                  [class]="serverListService.selectedRegion() === reg.region ? 'bg-sky-500/30 border-sky-400/60 text-white' : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'"
                  class="px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer">
                  {{ reg.region === 'UNKNOWN' ? '??' : reg.region }} {{ reg.count }}
                </button>
              }
            </div>
          </div>
        </div>
      </section>

      <!-- Fuzzy Search, Filters, Sort & View Mode Toolbar -->
      <section class="p-3.5 sm:p-4 rounded-2xl glass-panel space-y-3">
        <div class="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <!-- Fuzzy Search Input -->
          <div class="md:col-span-5 relative">
            <svg lucideSearch class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" aria-hidden="true"></svg>
            <input
              type="search"
              [value]="serverListService.searchQuery()"
              (input)="serverListService.setSearchQuery($any($event.target).value)"
              [placeholder]="'servers.searchPlaceholder' | translate"
              [attr.aria-label]="'servers.searchPlaceholder' | translate"
              class="w-full glass-input rounded-xl pl-9 pr-8 py-2 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none"
            />
            @if (serverListService.searchQuery()) {
              <button
                type="button"
                (click)="serverListService.setSearchQuery('')"
                [attr.aria-label]="'header.clearSearch' | translate"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 text-slate-400 hover:text-white cursor-pointer">
                <svg lucideX class="w-3.5 h-3.5" aria-hidden="true"></svg>
              </button>
            }
          </div>

          <!-- Game Dropdown -->
          <select
            [value]="serverListService.selectedGame()"
            (change)="serverListService.setGameFilter($any($event.target).value)"
            [attr.aria-label]="'servers.filterGame' | translate"
            class="md:col-span-3 glass-input rounded-xl px-3 py-2 text-xs text-white focus:outline-none">
            <option value="all" class="bg-slate-900 text-white">{{ 'servers.allGames' | translate }}</option>
            @for (g of serverListService.availableGames(); track g.value) {
              <option [value]="g.value" class="bg-slate-900 text-white">{{ g.label }} ({{ g.count }})</option>
            }
          </select>

          <!-- Region Dropdown -->
          <select
            [value]="serverListService.selectedRegion()"
            (change)="serverListService.setRegionFilter($any($event.target).value)"
            [attr.aria-label]="'servers.filterRegion' | translate"
            class="md:col-span-2 glass-input rounded-xl px-3 py-2 text-xs text-white focus:outline-none">
            <option value="all" class="bg-slate-900 text-white">{{ 'servers.allRegions' | translate }}</option>
            @for (reg of serverListService.regionCounts(); track reg.region) {
              <option [value]="reg.region" class="bg-slate-900 text-white">{{ reg.region === 'UNKNOWN' ? '??' : reg.region }} ({{ reg.count }})</option>
            }
          </select>

          <!-- Version Dropdown -->
          <select
            [value]="serverListService.selectedVersion()"
            (change)="serverListService.setVersionFilter($any($event.target).value)"
            [attr.aria-label]="'servers.filterVersion' | translate"
            class="md:col-span-2 glass-input rounded-xl px-3 py-2 text-xs text-white focus:outline-none">
            <option value="all" class="bg-slate-900 text-white">{{ 'servers.allVersions' | translate }}</option>
            @for (v of serverListService.availableVersions(); track v.value) {
              <option [value]="v.value" class="bg-slate-900 text-white">v{{ v.label }}.x ({{ v.count }})</option>
            }
          </select>
        </div>

        <!-- Active Contextual Filter Chips (Similar Server / Mod) -->
        @if (serverListService.similarReferenceServer() || serverListService.selectedModFilter()) {
          <div class="flex items-center gap-2 flex-wrap">
            @if (serverListService.similarReferenceServer(); as refSrv) {
              <span class="px-2.5 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-xs font-semibold inline-flex items-center gap-1.5">
                <svg lucideSparkles class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.similarToLabel' | translate:{ name: refSrv.name } }}</span>
                <button
                  type="button"
                  (click)="serverListService.clearSimilarFilter()"
                  [attr.aria-label]="'servers.clearFilter' | translate"
                  class="hover:text-white cursor-pointer">
                  <svg lucideX class="w-3.5 h-3.5" aria-hidden="true"></svg>
                </button>
              </span>
            }

            @if (serverListService.selectedModFilter(); as activeMod) {
              <span class="px-2.5 py-1 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-200 text-xs font-mono font-semibold inline-flex items-center gap-1.5">
                <span>mod: {{ activeMod }}</span>
                <button
                  type="button"
                  (click)="serverListService.setModFilter('')"
                  [attr.aria-label]="'servers.clearFilter' | translate"
                  class="hover:text-white cursor-pointer">
                  <svg lucideX class="w-3.5 h-3.5" aria-hidden="true"></svg>
                </button>
              </span>
            }
          </div>
        }

        <!-- Quick Boolean Filter Pills -->
        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('players')"
            [attr.aria-pressed]="serverListService.onlyWithPlayers()"
            [class]="serverListService.onlyWithPlayers() ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.pillHasPlayers' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('nopassword')"
            [attr.aria-pressed]="serverListService.onlyNoPassword()"
            [class]="serverListService.onlyNoPassword() ? 'bg-sky-500/25 border-sky-400/50 text-sky-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.pillNoPassword' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('creative')"
            [attr.aria-pressed]="serverListService.onlyCreative()"
            [class]="serverListService.onlyCreative() ? 'bg-purple-500/25 border-purple-400/50 text-purple-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.flagCreative' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('pvp')"
            [attr.aria-pressed]="serverListService.onlyPvp()"
            [class]="serverListService.onlyPvp() ? 'bg-rose-500/25 border-rose-400/50 text-rose-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.flagPvp' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('damage')"
            [attr.aria-pressed]="serverListService.onlyDamage()"
            [class]="serverListService.onlyDamage() ? 'bg-orange-500/25 border-orange-400/50 text-orange-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.flagDamage' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('mods')"
            [attr.aria-pressed]="serverListService.onlyWithMods()"
            [class]="serverListService.onlyWithMods() ? 'bg-sky-500/25 border-sky-400/50 text-sky-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.pillHasMods' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('dedicated')"
            [attr.aria-pressed]="serverListService.onlyDedicated()"
            [class]="serverListService.onlyDedicated() ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.flagDedicated' | translate }}
          </button>
          <button
            type="button"
            (click)="serverListService.toggleFilterFlag('favorites')"
            [attr.aria-pressed]="serverListService.onlyFavorites()"
            [class]="serverListService.onlyFavorites() ? 'bg-rose-500/25 border-rose-400/50 text-rose-100' : 'glass-pill text-slate-300 hover:text-white'"
            class="px-2.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer">
            {{ 'servers.pillFavorites' | translate }} ({{ favCount() }})
          </button>

          @if (serverListService.hasActiveFilters()) {
            <button
              type="button"
              (click)="serverListService.resetFilters()"
              class="ml-auto px-2.5 py-1 rounded-full glass-btn text-slate-200 hover:text-white text-xs font-semibold cursor-pointer">
              {{ 'catalog.clearFilters' | translate }}
            </button>
          }
        </div>

        <!-- Bottom Bar: Result Count + Sort Pills (Cards) + View Toggle -->
        <div class="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/10">
          <div class="text-xs text-slate-300 font-medium">
            {{ 'servers.showingCount' | translate:{ count: serverListService.filteredServers().length } }}
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            @if (serverListService.viewMode() === 'cards') {
              <div class="flex items-center gap-1 flex-wrap" role="group" aria-label="Sort servers">
                @for (opt of sortOptions; track opt.field) {
                  <button
                    type="button"
                    (click)="serverListService.toggleSort(opt.field)"
                    [attr.aria-pressed]="serverListService.sortField() === opt.field"
                    [class]="serverListService.sortField() === opt.field ? 'bg-sky-500/25 border-sky-400/50 text-white' : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'"
                    class="px-2 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer">
                    <span>{{ opt.labelKey | translate }}</span>
                    @if (serverListService.sortField() === opt.field) {
                      @if (serverListService.sortDirection() === 'asc') {
                        <svg lucideArrowUp class="w-3 h-3 text-sky-300" aria-hidden="true"></svg>
                      } @else {
                        <svg lucideArrowDown class="w-3 h-3 text-sky-300" aria-hidden="true"></svg>
                      }
                    }
                  </button>
                }
              </div>
            }

            <!-- View Switcher: Cards (default) | Compact Table -->
            <div class="inline-flex items-center p-0.5 rounded-xl bg-slate-950/70 border border-white/10" role="group" aria-label="View mode">
              <button
                type="button"
                data-testid="servers-view-cards-btn"
                (click)="serverListService.setViewMode('cards')"
                [attr.aria-pressed]="serverListService.viewMode() === 'cards'"
                [class]="serverListService.viewMode() === 'cards' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'"
                class="px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition">
                <svg lucideLayoutList class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.viewCards' | translate }}</span>
              </button>
              <button
                type="button"
                data-testid="servers-view-table-btn"
                (click)="serverListService.setViewMode('table')"
                [attr.aria-pressed]="serverListService.viewMode() === 'table'"
                [class]="serverListService.viewMode() === 'table' ? 'bg-sky-500/25 text-white' : 'text-slate-400 hover:text-white'"
                class="px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition">
                <svg lucideTable class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.viewTable' | translate }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Main Body: Skeleton / Error / Empty / Cards / Table -->
      @if (serverListService.isLoading() && serverListService.servers().length === 0) {
        <div class="space-y-3" aria-busy="true">
          @for (n of [1, 2, 3, 4, 5, 6]; track n) {
            <div class="h-24 rounded-2xl glass-card p-4 flex flex-col justify-between">
              <div class="flex items-center gap-3">
                <div class="w-7 h-7 rounded-lg skeleton-shimmer"></div>
                <div class="h-4 w-56 rounded skeleton-shimmer"></div>
                <div class="h-4 w-28 rounded skeleton-shimmer ml-auto"></div>
              </div>
              <div class="h-3 w-3/4 rounded skeleton-shimmer ml-10"></div>
            </div>
          }
        </div>
      } @else if (serverListService.error() && serverListService.servers().length === 0) {
        <div class="p-8 rounded-3xl glass-panel text-center space-y-3 max-w-lg mx-auto">
          <svg lucideAlertCircle class="w-8 h-8 text-rose-400 mx-auto" aria-hidden="true"></svg>
          <h2 class="text-base font-bold text-white">{{ 'servers.errorTitle' | translate }}</h2>
          <p class="text-xs text-slate-400">{{ serverListService.error() }}</p>
          <button
            type="button"
            (click)="refreshNow()"
            class="px-4 py-2 rounded-xl glass-btn-sky text-white text-xs font-bold cursor-pointer">
            {{ 'servers.retryBtn' | translate }}
          </button>
        </div>
      } @else if (serverListService.filteredServers().length === 0) {
        <div class="p-10 rounded-3xl glass-panel text-center space-y-3 max-w-lg mx-auto">
          <h2 class="text-base font-bold text-white">{{ 'servers.emptyTitle' | translate }}</h2>
          <p class="text-xs text-slate-400">{{ 'servers.emptySubtitle' | translate }}</p>
          <button
            type="button"
            (click)="serverListService.resetFilters()"
            class="px-4 py-2 rounded-xl glass-btn text-white text-xs font-semibold cursor-pointer">
            {{ 'catalog.clearFilters' | translate }}
          </button>
        </div>
      } @else {
        @if (serverListService.viewMode() === 'table') {
          <app-server-table
            [servers]="serverListService.paginatedServers()"
            [sortField]="serverListService.sortField()"
            [sortDirection]="serverListService.sortDirection()"
            [expandedIds]="serverListService.expandedServerIds()"
            (sortChange)="onSort($event)"
            (toggleExpand)="serverListService.toggleExpanded($event)"
            (openDetails)="openDetails($event)"
            (toggleFavorite)="serverListService.toggleFavorite($event)"
            (findSimilar)="serverListService.findSimilarServers($event)"
            (openPackage)="openPackage($event)">
          </app-server-table>
        } @else {
          <div class="flex flex-col gap-3" data-testid="servers-card-list">
            @for (srv of serverListService.paginatedServers(); track srv.id) {
              <app-server-card-row
                [server]="srv"
                [expanded]="serverListService.isExpanded(srv.id)"
                [favorite]="serverListService.isFavorite(srv.id)"
                [similarityScore]="serverListService.getSimilarityScore(srv)"
                (toggleExpand)="serverListService.toggleExpanded($event)"
                (openDetails)="openDetails($event)"
                (toggleFavorite)="serverListService.toggleFavorite($event)"
                (findSimilar)="serverListService.findSimilarServers($event)"
                (openPackage)="openPackage($event)">
              </app-server-card-row>
            }
          </div>
        }

        @if (serverListService.remainingCount() > 0) {
          <div class="flex justify-center pt-2">
            <button
              type="button"
              (click)="serverListService.loadMore()"
              class="px-5 py-2.5 rounded-xl glass-btn-sky text-white text-xs font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              {{ 'servers.loadMore' | translate:{ count: serverListService.remainingCount() } }}
            </button>
          </div>
        }
      }
    </div>
  `
})
export class ServersPageComponent implements OnInit, OnDestroy {
  readonly serverListService = inject(ServerListService);
  private readonly packageService = inject(PackageService);
  private readonly settingsService = inject(SettingsService);
  private readonly router = inject(Router, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  protected readonly favCount = computed(() => this.settingsService.favoriteServers().length);

  protected readonly sortOptions: Array<{ field: ServerSortField; labelKey: string }> = [
    { field: 'rank', labelKey: 'servers.sortRecommended' },
    { field: 'clients', labelKey: 'servers.colPlayers' },
    { field: 'ping', labelKey: 'servers.sortPing' },
    { field: 'mods', labelKey: 'servers.colMods' },
    { field: 'name', labelKey: 'servers.colServer' },
    { field: 'version', labelKey: 'servers.specVersion' }
  ];

  ngOnInit(): void {
    if (typeof window !== 'undefined') {
      this.serverListService.syncFromServersRouteUrl(
        (window.location?.pathname || '/servers') + (window.location?.search || '')
      );
    }
    if (this.router) {
      this.router.events
        .pipe(
          filter((evt): evt is NavigationEnd => evt instanceof NavigationEnd),
          takeUntilDestroyed(this.destroyRef)
        )
        .subscribe(evt => {
          this.serverListService.syncFromServersRouteUrl(evt.urlAfterRedirects || evt.url);
        });
    }
    void this.serverListService.ensureLoaded();
    this.serverListService.startAutoRefreshLoop();
  }

  ngOnDestroy(): void {
    this.serverListService.stopAutoRefreshLoop();
  }

  protected refreshNow(): void {
    void this.serverListService.loadServers(true);
  }

  protected toggleAutoRefresh(): void {
    this.serverListService.setAutoRefreshEnabled(!this.serverListService.autoRefreshEnabled());
  }

  protected selectRegionQuick(region: ServerRegionCode): void {
    const next = this.serverListService.selectedRegion() === region ? 'all' : region;
    this.serverListService.setRegionFilter(next);
  }

  protected onSort(field: ServerSortField): void {
    this.serverListService.toggleSort(field);
  }

  protected openDetails(srv: PublicServerEntry): void {
    this.serverListService.openServerDetail(srv, true);
  }

  protected openPackage(pkg: LuantiPackage): void {
    this.packageService.openPackageModalOverCurrentRoute(pkg);
  }
}

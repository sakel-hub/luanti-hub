import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideArrowUpDown,
  LucideCheck,
  LucideChevronDown,
  LucideCopy,
  LucideExternalLink,
  LucideHeart,
  LucideLock,
  LucideSparkles
} from '@lucide/angular';
import { formatLatencyMs, formatServerDuration } from '../../core/domain/server-text.domain';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TranslationService } from '../../core/i18n/translation.service';
import { LuantiPackage } from '../../core/models/package.model';
import {
  PublicServerEntry,
  ServerSortField,
  SortDirection
} from '../../core/models/server.model';
import { ServerListService } from '../../core/services/server-list.service';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ServerDescriptionComponent } from './server-description.component';
import { ServerRegionBadgeComponent } from './server-region-badge.component';

/**
 * Compact sortable & expandable data table view following Modern Web Guidance
 * (semantic table, button-inside-th, aria-sort on active column only, scroll region).
 */
@Component({
  selector: 'app-server-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    TranslatePipe,
    TooltipDirective,
    ServerRegionBadgeComponent,
    ServerDescriptionComponent,
    LucideChevronDown,
    LucideArrowUp,
    LucideArrowDown,
    LucideArrowUpDown,
    LucideCopy,
    LucideCheck,
    LucideExternalLink,
    LucideLock,
    LucideHeart,
    LucideSparkles
  ],
  styles: [`
    .server-table-wrapper {
      overflow-x: auto;
      max-inline-size: 100%;
    }
    .server-table {
      width: 100%;
      min-inline-size: 920px;
      border-collapse: separate;
      border-spacing: 0;
    }
    .server-table thead th {
      position: sticky;
      inset-block-start: 0;
      z-index: 10;
      background: rgba(2, 6, 23, 0.92);
      backdrop-filter: blur(12px);
    }
    .server-table thead th:has(> button) {
      padding: 0;
    }
    .server-table th > button {
      width: 100%;
      min-block-size: 38px;
      padding: 0.5rem 0.65rem;
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      text-align: left;
    }
    .server-table tbody tr:not(:last-child) > td {
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
  `],
  template: `
    <div
      tabindex="0"
      role="region"
      aria-labelledby="servers-table-caption"
      class="server-table-wrapper rounded-2xl glass-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
      <table class="server-table text-xs">
        <caption id="servers-table-caption" class="sr-only">
          {{ 'servers.tableCaption' | translate }}
        </caption>
        <thead>
          <tr class="border-b border-white/15 text-[11px] font-bold uppercase tracking-wider text-slate-300">
            <th scope="col" class="w-10 px-2 py-2 text-center border-b border-white/15">
              <span class="sr-only">{{ 'servers.colExpand' | translate }}</span>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('name')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('name')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colServer' | translate }}</span>
                @if (isSorted('name')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('address')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('address')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colAddress' | translate }}</span>
                @if (isSorted('address')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('clients')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('clients')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colPlayers' | translate }}</span>
                @if (isSorted('clients')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('version')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('version')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colVersionGame' | translate }}</span>
                @if (isSorted('version')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('mods')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('mods')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colMods' | translate }}</span>
                @if (isSorted('mods')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" class="px-2.5 py-2 text-left border-b border-white/15 whitespace-nowrap">
              {{ 'servers.colFlags' | translate }}
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('uptime')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('uptime')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colUptimeAge' | translate }}</span>
                @if (isSorted('uptime')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
            <th scope="col" [attr.aria-sort]="getAriaSort('ping')" class="border-b border-white/15">
              <button
                type="button"
                aria-description="Sortable"
                (click)="sortChange.emit('ping')"
                class="hover:text-white hover:bg-white/5 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400">
                <span>{{ 'servers.colPingLag' | translate }}</span>
                @if (isSorted('ping')) {
                  @if (sortDirection() === 'asc') {
                    <svg lucideArrowUp class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideArrowDown class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
                  }
                } @else {
                  <svg lucideArrowUpDown class="w-3 h-3 text-slate-500 flex-shrink-0" aria-hidden="true"></svg>
                }
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          @for (srv of servers(); track srv.id) {
            @let rowExpanded = expandedIds().has(srv.id);
            @let isFav = isFavorite(srv.id);
            @let isCopied = copiedId() === srv.id;
            @let gamePkg = findGamePkg(srv.gameid);
            <tr class="hover:bg-white/[0.04] transition-colors">
              <td class="px-2 py-2.5 text-center align-middle">
                <button
                  type="button"
                  (click)="toggleExpand.emit(srv.id)"
                  [attr.aria-expanded]="rowExpanded"
                  [attr.aria-controls]="'table-server-expand-' + safeDomId(srv.id)"
                  [attr.aria-label]="(rowExpanded ? 'servers.collapseRow' : 'servers.expandRow') | translate"
                  [appTooltip]="(rowExpanded ? 'servers.collapseRow' : 'servers.expandRow') | translate"
                  class="w-7 h-7 rounded-lg glass-icon-btn inline-flex items-center justify-center text-slate-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                  <svg
                    lucideChevronDown
                    [class]="rowExpanded ? 'w-3.5 h-3.5 rotate-180 transition-transform' : 'w-3.5 h-3.5 transition-transform'"
                    aria-hidden="true">
                  </svg>
                </button>
              </td>
              <td class="px-2.5 py-2.5 align-middle max-w-[260px]">
                <div class="flex items-center gap-1.5 min-w-0">
                  <app-server-region-badge [region]="srv.geo_continent"></app-server-region-badge>
                  <button
                    type="button"
                    (click)="openDetails.emit(srv)"
                    [appTooltip]="buildDescTooltip(srv)"
                    [appTooltipMultiline]="true"
                    class="font-semibold text-white hover:text-sky-300 truncate text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-sm">
                    {{ srv.name }}
                  </button>
                  @if (srv.password) {
                    <svg lucideLock class="w-3 h-3 text-amber-300 flex-shrink-0" aria-hidden="true"></svg>
                  }
                  @if (srv.url) {
                    <a
                      [href]="srv.url"
                      target="_blank"
                      rel="noopener noreferrer ugc"
                      (click)="$event.stopPropagation()"
                      [appTooltip]="'modal.externalLinkSecurityTooltip' | translate:{ host: getUrlHost(srv.url) }"
                      [attr.aria-label]="'servers.visitWebsite' | translate"
                      class="text-sky-300 hover:text-sky-100 flex-shrink-0">
                      <svg lucideExternalLink class="w-3 h-3" aria-hidden="true"></svg>
                    </a>
                  }
                  <button
                    type="button"
                    (click)="toggleFavorite.emit(srv)"
                    [attr.aria-pressed]="isFav"
                    [appTooltip]="(isFav ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                    [attr.aria-label]="(isFav ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                    class="ml-auto flex-shrink-0 text-slate-400 hover:text-rose-300 cursor-pointer">
                    <svg lucideHeart class="w-3 h-3" [style.fill]="isFav ? '#f43f5e' : 'none'" [class.text-rose-400]="isFav" aria-hidden="true"></svg>
                  </button>
                </div>
              </td>
              <td class="px-2.5 py-2.5 align-middle whitespace-nowrap">
                <button
                  type="button"
                  (click)="onCopy(srv, $event)"
                  [appTooltip]="(isCopied ? 'servers.addressCopied' : 'servers.copyAddressTooltip') | translate"
                  [class]="isCopied ? 'text-emerald-300' : 'text-slate-300 hover:text-sky-300'"
                  class="inline-flex items-center gap-1.5 font-mono text-[11px] max-w-[210px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-sm">
                  <span class="truncate">{{ srv.display_address }}</span>
                  @if (isCopied) {
                    <svg lucideCheck class="w-3 h-3 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideCopy class="w-3 h-3 opacity-70 flex-shrink-0" aria-hidden="true"></svg>
                  }
                </button>
              </td>
              <td
                [appTooltip]="buildPlayersTooltip(srv)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle font-mono whitespace-nowrap cursor-help">
                <span [class]="srv.clients > 0 ? 'text-emerald-300 font-bold' : 'text-slate-400'">
                  {{ srv.clients }}/{{ srv.clients_max }}
                </span>
                <span class="text-slate-500 text-[10px] ml-1">({{ srv.pop_v }}/{{ srv.clients_top }})</span>
              </td>
              <td
                [appTooltip]="buildVersionTooltip(srv)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle max-w-[180px] cursor-help">
                <div class="font-mono text-[11px] text-slate-200 truncate">v{{ srv.version }}</div>
                @if (gamePkg) {
                  <button
                    type="button"
                    (click)="openPackage.emit(gamePkg); $event.stopPropagation()"
                    class="text-[10px] text-cyan-300 hover:text-cyan-100 truncate max-w-full cursor-pointer">
                    {{ srv.gameid }} ↗
                  </button>
                } @else {
                  <div class="text-[10px] text-slate-400 truncate">{{ srv.gameid }}</div>
                }
              </td>
              <td
                [appTooltip]="buildModsTooltip(srv)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle font-mono whitespace-nowrap cursor-help">
                @if (srv.mods !== null) {
                  <span class="text-sky-300 font-semibold">{{ srv.mods.length }}</span>
                } @else {
                  <span class="text-slate-500">—</span>
                }
              </td>
              <td
                [appTooltip]="srv.privs ? ('Privs: ' + srv.privs) : ('servers.privsUnavailable' | translate)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle whitespace-nowrap cursor-help">
                <div class="flex items-center gap-1 text-[10px] font-semibold">
                  @if (srv.creative) { <span class="px-1 rounded bg-purple-500/20 text-purple-200">Cre</span> }
                  @if (srv.pvp) { <span class="px-1 rounded bg-rose-500/20 text-rose-200">PvP</span> }
                  @if (srv.damage) { <span class="px-1 rounded bg-orange-500/20 text-orange-200">Dmg</span> }
                  @if (srv.dedicated === true) { <span class="px-1 rounded bg-sky-500/20 text-sky-200">Ded</span> }
                  @if (srv.rollback === true) { <span class="px-1 rounded bg-emerald-500/20 text-emerald-200">Rb</span> }
                  @if (!srv.creative && !srv.pvp && !srv.damage && srv.dedicated !== true && srv.rollback !== true) {
                    <span class="text-slate-500">—</span>
                  }
                </div>
              </td>
              <td
                [appTooltip]="buildUptimeTooltip(srv)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle font-mono text-[11px] text-slate-300 whitespace-nowrap cursor-help">
                {{ formatDur(srv.uptime) }} / {{ formatDur(srv.game_time) }}
              </td>
              <td
                [appTooltip]="buildHealthTooltip(srv)"
                [appTooltipMultiline]="true"
                class="px-2.5 py-2.5 align-middle font-mono text-[11px] whitespace-nowrap cursor-help">
                <span [class]="getPingClass(srv.ping)">{{ formatMs(srv.ping) }}</span>
                @if (srv.lag !== null) {
                  <span class="text-slate-500"> / {{ formatMs(srv.lag) }}</span>
                }
              </td>
            </tr>

            @if (rowExpanded) {
              <tr [id]="'table-server-expand-' + safeDomId(srv.id)" class="bg-slate-950/65">
                <td colspan="9" class="px-4 py-3.5 space-y-3 border-b border-white/10">
                  <app-server-description [text]="srv.description" [clamp]="false"></app-server-description>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    <div class="space-y-1.5">
                      <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        {{ 'servers.tabPlayers' | translate }} ({{ srv.clients }}/{{ srv.clients_max }})
                      </span>
                      @if (srv.clients_list && srv.clients_list.length > 0) {
                        <div class="flex flex-wrap gap-1">
                          @for (p of srv.clients_list.slice(0, 24); track p) {
                            <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-200 font-mono text-[10px]">{{ p }}</span>
                          }
                        </div>
                      } @else {
                        <span class="text-slate-500 italic">
                          {{ (srv.clients_list === null ? 'servers.playersHidden' : 'servers.noPlayersOnline') | translate }}
                        </span>
                      }
                    </div>
                    <div class="space-y-1.5">
                      <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        {{ 'servers.tabMods' | translate }}
                        @if (srv.mods !== null) { ({{ srv.mods.length }}) }
                      </span>
                      @if (srv.mods && srv.mods.length > 0) {
                        <div class="flex flex-wrap gap-1">
                          @for (modItem of previewModsFor(srv); track modItem.name) {
                            @if (modItem.pkg) {
                              <button
                                type="button"
                                (click)="openPackage.emit(modItem.pkg)"
                                [appTooltip]="'servers.openPackageTooltip' | translate:{ title: modItem.pkg.title }"
                                class="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/35 text-sky-200 hover:text-white font-mono text-[10px] cursor-pointer">
                                {{ modItem.name }} ↗
                              </button>
                            } @else {
                              <span class="px-2 py-0.5 rounded bg-white/5 text-slate-300 font-mono text-[10px]">{{ modItem.name }}</span>
                            }
                          }
                        </div>
                      } @else {
                        <span class="text-slate-500 italic">
                          {{ (srv.mods === null ? 'servers.modsUnavailable' : 'servers.noModsReported') | translate }}
                        </span>
                      }
                    </div>
                  </div>
                  <div class="flex items-center justify-between gap-2 flex-wrap pt-1">
                    <button
                      type="button"
                      (click)="findSimilar.emit(srv)"
                      class="px-3 py-1 rounded-lg glass-btn-cyan text-[11px] font-semibold text-cyan-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer">
                      <svg lucideSparkles class="w-3.5 h-3.5" aria-hidden="true"></svg>
                      <span>{{ 'servers.findSimilar' | translate }}</span>
                    </button>
                    <button
                      type="button"
                      (click)="openDetails.emit(srv)"
                      class="px-3 py-1 rounded-lg glass-btn-sky text-[11px] font-bold text-white cursor-pointer">
                      {{ 'servers.openFullDetails' | translate }}
                    </button>
                  </div>
                </td>
              </tr>
            }
          }
        </tbody>
      </table>
    </div>
  `
})
export class ServerTableComponent {
  private readonly serverListService = inject(ServerListService);
  private readonly i18n = inject(TranslationService, { optional: true });

  readonly servers = input.required<PublicServerEntry[]>();
  readonly sortField = input.required<ServerSortField>();
  readonly sortDirection = input.required<SortDirection>();
  readonly expandedIds = input.required<Set<string>>();

  readonly sortChange = output<ServerSortField>();
  readonly toggleExpand = output<string>();
  readonly openDetails = output<PublicServerEntry>();
  readonly toggleFavorite = output<PublicServerEntry>();
  readonly findSimilar = output<PublicServerEntry>();
  readonly openPackage = output<LuantiPackage>();

  protected readonly copiedId = this.serverListService.copiedServerId;

  protected isSorted(field: ServerSortField): boolean {
    return this.sortField() === field;
  }

  protected getAriaSort(field: ServerSortField): 'ascending' | 'descending' | null {
    if (this.sortField() !== field) return null;
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  protected isFavorite(id: string): boolean {
    return this.serverListService.isFavorite(id);
  }

  protected findGamePkg(gameid: string): LuantiPackage | null {
    return this.serverListService.findCatalogPackageForGame(gameid);
  }

  protected findModPkg(modName: string): LuantiPackage | null {
    return this.serverListService.findCatalogPackageForMod(modName);
  }

  protected safeDomId(id: string): string {
    return id.replace(/[^a-z0-9_-]/gi, '_');
  }

  protected getUrlHost(raw: string): string {
    try {
      return new URL(raw).hostname.replace(/^www\./i, '');
    } catch {
      return raw;
    }
  }

  protected previewModsFor(srv: PublicServerEntry): Array<{ name: string; pkg: LuantiPackage | null }> {
    const mods = srv.mods;
    if (!mods || mods.length === 0) return [];
    const matched: Array<{ name: string; pkg: LuantiPackage | null }> = [];
    const unmatched: Array<{ name: string; pkg: LuantiPackage | null }> = [];
    for (let i = 0; i < mods.length; i++) {
      const name = mods[i];
      const pkg = this.serverListService.findCatalogPackageForMod(name);
      if (pkg) {
        matched.push({ name, pkg });
      } else if (unmatched.length < 18) {
        unmatched.push({ name, pkg: null });
      }
      if (matched.length >= 18) break;
    }
    return [...matched, ...unmatched].slice(0, 18);
  }

  protected formatDur(sec: number | null): string {
    return formatServerDuration(sec);
  }

  protected formatMs(sec: number | null): string {
    return formatLatencyMs(sec);
  }

  protected getPingClass(sec: number | null): string {
    if (sec === null) return 'text-slate-500';
    const ms = sec * 1000;
    if (ms < 120) return 'text-emerald-400';
    if (ms < 280) return 'text-amber-400';
    return 'text-rose-400';
  }

  protected buildDescTooltip(srv: PublicServerEntry): string {
    return srv.description ? `${srv.name}\n${srv.description.slice(0, 220)}` : srv.name;
  }

  protected buildPlayersTooltip(srv: PublicServerEntry): string {
    const base = this.i18n
      ? this.i18n.t('servers.tooltipPlayers' as any, {
          clients: srv.clients,
          max: srv.clients_max,
          avg: srv.pop_v,
          peak: srv.clients_top
        })
      : `Players: ${srv.clients}/${srv.clients_max} (Avg ${srv.pop_v}, Peak ${srv.clients_top})`;
    if (srv.clients_list && srv.clients_list.length > 0) {
      const list = srv.clients_list.slice(0, 15).join(', ');
      const line = this.i18n
        ? this.i18n.t('servers.tooltipOnline' as any, { players: list })
        : `Online: ${list}`;
      return `${base}\n${line}`;
    }
    return base;
  }

  protected buildVersionTooltip(srv: PublicServerEntry): string {
    const proto = srv.proto_min !== null && srv.proto_max !== null ? `p${srv.proto_min}–${srv.proto_max}` : 'p?';
    const mapgen = srv.mapgen || '—';
    return this.i18n
      ? this.i18n.t('servers.tooltipVersion' as any, {
          version: srv.version,
          proto,
          game: srv.gameid,
          mapgen
        })
      : `Luanti ${srv.version} (${proto}) · Game: ${srv.gameid} · Mapgen: ${mapgen}`;
  }

  protected buildModsTooltip(srv: PublicServerEntry): string {
    if (srv.mods === null) {
      return this.i18n ? this.i18n.t('servers.modsUnavailable' as any) : 'Mods not reported by server';
    }
    if (srv.mods.length === 0) {
      return this.i18n ? this.i18n.t('servers.noModsReported' as any) : '0 mods reported';
    }
    const matched = this.serverListService.countMatchedMods(srv);
    const summary = this.i18n
      ? this.i18n.t('servers.tooltipModsSummary' as any, { count: srv.mods.length, matched })
      : `${srv.mods.length} mods (${matched} in LuantiHub)`;
    return `${summary}\n${srv.mods.slice(0, 15).join(', ')}`;
  }

  protected buildUptimeTooltip(srv: PublicServerEntry): string {
    return this.i18n
      ? this.i18n.t('servers.tooltipUptimeAge' as any, {
          uptime: this.formatDur(srv.uptime),
          age: this.formatDur(srv.game_time)
        })
      : `Uptime: ${this.formatDur(srv.uptime)} · World Age: ${this.formatDur(srv.game_time)}`;
  }

  protected buildHealthTooltip(srv: PublicServerEntry): string {
    return this.i18n
      ? this.i18n.t('servers.tooltipHealth' as any, {
          ping: this.formatMs(srv.ping),
          lag: this.formatMs(srv.lag),
          uptime: this.formatDur(srv.uptime),
          age: this.formatDur(srv.game_time)
        })
      : `Ping: ${this.formatMs(srv.ping)} · Lag: ${this.formatMs(srv.lag)} · Uptime: ${this.formatDur(srv.uptime)} · Age: ${this.formatDur(srv.game_time)}`;
  }

  protected onCopy(srv: PublicServerEntry, event: Event): void {
    event.stopPropagation();
    void this.serverListService.copyServerAddress(srv);
  }
}

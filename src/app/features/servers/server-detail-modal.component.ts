import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal
} from '@angular/core';
import {
  LucideCheck,
  LucideClock,
  LucideCopy,
  LucideExternalLink,
  LucideGamepad2,
  LucideHeart,
  LucideLock,
  LucidePackage,
  LucideSearch,
  LucideServer,
  LucideShare2,
  LucideSparkles,
  LucideUsers,
  LucideX,
  LucideZap
} from '@lucide/angular';
import { formatLatencyMs, formatServerDuration } from '../../core/domain/server-text.domain';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TranslationService } from '../../core/i18n/translation.service';
import { LuantiPackage } from '../../core/models/package.model';
import { PublicServerEntry } from '../../core/models/server.model';
import { PackageService } from '../../core/services/package.service';
import { ServerListService } from '../../core/services/server-list.service';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ServerDescriptionComponent } from './server-description.component';
import { ServerRegionBadgeComponent } from './server-region-badge.component';

@Component({
  selector: 'app-server-detail-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe,
    TooltipDirective,
    OverlayFocusDirective,
    ServerRegionBadgeComponent,
    ServerDescriptionComponent,
    LucideX,
    LucideCopy,
    LucideCheck,
    LucideShare2,
    LucideHeart,
    LucideExternalLink,
    LucideLock,
    LucideUsers,
    LucidePackage,
    LucideServer,
    LucideGamepad2,
    LucideSearch,
    LucideSparkles,
    LucideZap,
    LucideClock
  ],
  template: `
    @let srv = server();
    <div
      (click)="close()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="server-detail-modal-title"
      class="z-[45] flex items-center justify-center p-0 sm:p-4 overflow-y-auto luanti-modal-backdrop">
      <div
        appOverlayFocus
        (click)="$event.stopPropagation()"
        class="relative w-full max-w-4xl max-h-screen sm:max-h-[90vh] glass-modal rounded-none sm:rounded-3xl overflow-hidden flex flex-col luanti-dialog-panel my-auto focus:outline-none">

        <!-- Header -->
        <div class="p-4 sm:p-6 border-b border-white/10 space-y-3 flex-shrink-0">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-1.5">
              <div class="flex items-center gap-2 flex-wrap">
                <app-server-region-badge [region]="srv.geo_continent"></app-server-region-badge>
                @if (srv.password) {
                  <span class="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold inline-flex items-center gap-1">
                    <svg lucideLock class="w-3 h-3" aria-hidden="true"></svg>
                    {{ 'servers.flagPassword' | translate }}
                  </span>
                }
                <span class="text-[11px] font-mono text-slate-400">#{{ srv.rank }}</span>
              </div>
              <h2 id="server-detail-modal-title" class="text-lg sm:text-2xl font-black text-white tracking-tight break-words">
                {{ srv.name }}
              </h2>
            </div>

            <div class="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                (click)="toggleFavorite()"
                [attr.aria-pressed]="isFavorite()"
                [attr.aria-label]="(isFavorite() ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                [appTooltip]="(isFavorite() ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                [class]="isFavorite() ? 'glass-icon-btn-rose text-rose-300' : 'glass-icon-btn text-slate-200 hover:text-rose-300'"
                class="w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer">
                <svg lucideHeart class="w-4 h-4" [style.fill]="isFavorite() ? '#f43f5e' : 'none'" aria-hidden="true"></svg>
              </button>

              <button
                type="button"
                (click)="copyShareLink()"
                [attr.aria-label]="'servers.shareServer' | translate"
                [appTooltip]="'servers.shareServer' | translate"
                class="w-9 h-9 rounded-xl glass-icon-btn text-slate-200 hover:text-white flex items-center justify-center cursor-pointer">
                @if (isShareCopied()) {
                  <svg lucideCheck class="w-4 h-4 text-emerald-400" aria-hidden="true"></svg>
                } @else {
                  <svg lucideShare2 class="w-4 h-4" aria-hidden="true"></svg>
                }
              </button>

              <button
                type="button"
                (click)="close()"
                [attr.aria-label]="'modal.close' | translate"
                [appTooltip]="'modal.close' | translate"
                class="w-9 h-9 rounded-xl glass-icon-btn text-slate-200 hover:text-white flex items-center justify-center cursor-pointer">
                <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true"></svg>
              </button>
            </div>
          </div>

          <!-- Connection Action Strip -->
          <div class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              (click)="copyAddress()"
              [class]="isAddressCopied() ? 'glass-btn-emerald text-emerald-100' : 'glass-btn-primary text-white'"
              class="h-9 px-3.5 rounded-xl font-mono text-xs font-bold inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <span>{{ srv.display_address }}</span>
              @if (isAddressCopied()) {
                <svg lucideCheck class="w-3.5 h-3.5 text-emerald-300" aria-hidden="true"></svg>
                <span>{{ 'servers.copiedShort' | translate }}</span>
              } @else {
                <svg lucideCopy class="w-3.5 h-3.5 text-sky-300" aria-hidden="true"></svg>
                <span>{{ 'servers.copyAddressBtn' | translate }}</span>
              }
            </button>

            @if (srv.url) {
              <a
                [href]="srv.url"
                target="_blank"
                rel="noopener noreferrer ugc"
                [appTooltip]="'modal.externalLinkSecurityTooltip' | translate:{ host: urlHost() }"
                class="h-9 px-3.5 rounded-xl glass-btn text-sky-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                <svg lucideExternalLink class="w-3.5 h-3.5" aria-hidden="true"></svg>
                <span>{{ 'servers.visitWebsite' | translate }}</span>
              </a>
            }

            <button
              type="button"
              (click)="findSimilar()"
              class="h-9 px-3.5 rounded-xl glass-btn-cyan text-cyan-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <svg lucideSparkles class="w-3.5 h-3.5" aria-hidden="true"></svg>
              <span>{{ 'servers.findSimilar' | translate }}</span>
            </button>
          </div>
        </div>

        <!-- Scrollable Body -->
        <div class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          <!-- Full Description with Clickable Links -->
          <section class="space-y-1.5">
            <h3 class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {{ 'servers.aboutHeading' | translate }}
            </h3>
            <div class="p-3.5 rounded-2xl bg-slate-950/55 border border-white/10">
              <app-server-description [text]="srv.description" [clamp]="false"></app-server-description>
            </div>
          </section>

          <!-- Accessible Tab Bar -->
          <div class="space-y-4">
            <div
              role="tablist"
              aria-label="Server information tabs"
              (keydown)="onTablistKeyDown($event)"
              class="flex items-center gap-2 border-b border-white/10 pb-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                role="tab"
                id="tab-server-players"
                [attr.aria-selected]="activeTab() === 'players'"
                aria-controls="panel-server-players"
                (click)="activeTab.set('players')"
                [class]="activeTab() === 'players' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300 hover:text-white'"
                class="px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                <svg lucideUsers class="w-3.5 h-3.5 text-emerald-400" aria-hidden="true"></svg>
                <span>{{ 'servers.tabPlayers' | translate }} ({{ srv.clients }}/{{ srv.clients_max }})</span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-server-mods"
                [attr.aria-selected]="activeTab() === 'mods'"
                aria-controls="panel-server-mods"
                (click)="activeTab.set('mods')"
                [class]="activeTab() === 'mods' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300 hover:text-white'"
                class="px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                <svg lucidePackage class="w-3.5 h-3.5 text-sky-400" aria-hidden="true"></svg>
                <span>
                  {{ 'servers.tabMods' | translate }}
                  @if (srv.mods !== null) { ({{ srv.mods.length }}) }
                </span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-server-specs"
                [attr.aria-selected]="activeTab() === 'specs'"
                aria-controls="panel-server-specs"
                (click)="activeTab.set('specs')"
                [class]="activeTab() === 'specs' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300 hover:text-white'"
                class="px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                <svg lucideServer class="w-3.5 h-3.5 text-cyan-400" aria-hidden="true"></svg>
                <span>{{ 'servers.tabSpecs' | translate }}</span>
              </button>
            </div>

            <!-- Tab 1: Online Players -->
            @if (activeTab() === 'players') {
              <div role="tabpanel" id="panel-server-players" aria-labelledby="tab-server-players" class="space-y-3">
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                    <div class="text-lg font-black text-emerald-300 font-mono">{{ srv.clients }}</div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.statOnline' | translate }}</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                    <div class="text-lg font-black text-white font-mono">{{ srv.clients_max }}</div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.statMax' | translate }}</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                    <div class="text-lg font-black text-sky-300 font-mono">{{ srv.pop_v }}</div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.statAvg' | translate }}</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                    <div class="text-lg font-black text-amber-300 font-mono">{{ srv.clients_top }}</div>
                    <div class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.statPeak' | translate }}</div>
                  </div>
                </div>

                @if (srv.clients_list && srv.clients_list.length > 0) {
                  <div class="relative max-w-sm">
                    <svg lucideSearch class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" aria-hidden="true"></svg>
                    <input
                      type="search"
                      [value]="playerFilter()"
                      (input)="playerFilter.set($any($event.target).value)"
                      [placeholder]="'servers.filterPlayersPlaceholder' | translate"
                      class="w-full glass-input rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder-slate-400 focus:outline-none"
                    />
                    @if (playerFilter()) {
                      <button
                        type="button"
                        (click)="playerFilter.set('')"
                        [attr.aria-label]="'header.clearSearch' | translate"
                        class="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 text-slate-400 hover:text-white cursor-pointer">
                        <svg lucideX class="w-3.5 h-3.5" aria-hidden="true"></svg>
                      </button>
                    }
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    @for (player of filteredPlayers(); track player) {
                      <span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 text-xs font-mono">
                        {{ player }}
                      </span>
                    }
                  </div>
                } @else if (srv.clients_list === null) {
                  <p class="text-xs text-slate-400 italic p-4 rounded-xl bg-slate-950/40 border border-white/10">
                    {{ 'servers.playersHidden' | translate }}
                  </p>
                } @else {
                  <p class="text-xs text-slate-400 italic p-4 rounded-xl bg-slate-950/40 border border-white/10">
                    {{ 'servers.noPlayersOnline' | translate }}
                  </p>
                }
              </div>
            }

            <!-- Tab 2: Mods & Packages -->
            @if (activeTab() === 'mods') {
              <div role="tabpanel" id="panel-server-mods" aria-labelledby="tab-server-mods" class="space-y-3">
                @if (matchedGamePackage(); as gamePkg) {
                  <div class="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-400/35 flex items-center justify-between gap-3 flex-wrap">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <svg lucideGamepad2 class="w-5 h-5 text-cyan-300 flex-shrink-0" aria-hidden="true"></svg>
                      <div class="min-w-0">
                        <div class="text-[10px] uppercase tracking-wider text-cyan-300 font-bold">
                          {{ 'servers.runningGameLabel' | translate }}
                        </div>
                        <div class="text-sm font-bold text-white truncate">
                          {{ gamePkg.title }} <span class="text-xs font-mono text-slate-400">({{ srv.gameid }})</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      (click)="openCatalogPackage(gamePkg)"
                      class="px-3 py-1.5 rounded-xl glass-btn-cyan text-xs font-bold text-cyan-100 hover:text-white cursor-pointer whitespace-nowrap">
                      {{ 'servers.openInHub' | translate }} ↗
                    </button>
                  </div>
                }

                @if (srv.mods && srv.mods.length > 0) {
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="relative flex-1 min-w-[180px] max-w-sm">
                      <svg lucideSearch class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" aria-hidden="true"></svg>
                      <input
                        type="search"
                        [value]="modFilter()"
                        (input)="onModFilterInput($any($event.target).value)"
                        [placeholder]="'servers.filterModsPlaceholder' | translate"
                        class="w-full glass-input rounded-xl pl-8 pr-8 py-1.5 text-xs text-white placeholder-slate-400 focus:outline-none"
                      />
                      @if (modFilter()) {
                        <button
                          type="button"
                          (click)="onModFilterInput('')"
                          [attr.aria-label]="'header.clearSearch' | translate"
                          class="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 text-slate-400 hover:text-white cursor-pointer">
                          <svg lucideX class="w-3.5 h-3.5" aria-hidden="true"></svg>
                        </button>
                      }
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        (click)="modScope.set('all'); modPageLimit.set(60)"
                        [class]="modScope() === 'all' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300'"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer">
                        {{ 'servers.modsAll' | translate }} ({{ srv.mods.length }})
                      </button>
                      <button
                        type="button"
                        (click)="modScope.set('in_hub'); modPageLimit.set(60)"
                        [class]="modScope() === 'in_hub' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300'"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer">
                        {{ 'servers.modsInHub' | translate }} ({{ hubMatchedModsCount() }})
                      </button>
                      <button
                        type="button"
                        (click)="modScope.set('custom'); modPageLimit.set(60)"
                        [class]="modScope() === 'custom' ? 'glass-btn-sky text-white' : 'glass-btn text-slate-300'"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer">
                        {{ 'servers.modsCustom' | translate }} ({{ srv.mods.length - hubMatchedModsCount() }})
                      </button>
                    </div>
                  </div>

                  <div class="flex flex-wrap gap-1.5">
                    @for (mod of visibleMods(); track mod.name) {
                      @if (mod.pkg) {
                        <button
                          type="button"
                          (click)="openCatalogPackage(mod.pkg)"
                          [appTooltip]="'servers.openPackageTooltip' | translate:{ title: mod.pkg.title }"
                          class="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 hover:text-white text-[11px] font-mono transition cursor-pointer">
                          {{ mod.name }} ↗
                        </button>
                      } @else {
                        <button
                          type="button"
                          (click)="filterByMod(mod.name)"
                          [appTooltip]="'servers.filterServersByMod' | translate:{ mod: mod.name }"
                          class="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white text-[11px] font-mono transition cursor-pointer">
                          {{ mod.name }}
                        </button>
                      }
                    }
                  </div>

                  @if (filteredMods().length > modPageLimit()) {
                    <div class="pt-1">
                      <button
                        type="button"
                        (click)="modPageLimit.set(modPageLimit() + 60)"
                        class="px-3.5 py-1.5 rounded-xl glass-btn text-xs font-semibold text-sky-300 hover:text-white cursor-pointer">
                        {{ 'servers.showMoreMods' | translate:{ count: filteredMods().length - modPageLimit() } }}
                      </button>
                    </div>
                  }
                } @else {
                  <p class="text-xs text-slate-400 italic p-4 rounded-xl bg-slate-950/40 border border-white/10">
                    {{ (srv.mods === null ? 'servers.modsUnavailable' : 'servers.noModsReported') | translate }}
                  </p>
                }
              </div>
            }

            <!-- Tab 3: Technical & World Details -->
            @if (activeTab() === 'specs') {
              <div role="tabpanel" id="panel-server-specs" aria-labelledby="tab-server-specs" class="space-y-4">
                <dl class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.specVersion' | translate }}</dt>
                    <dd class="font-mono font-bold text-white mt-0.5">{{ srv.version }}</dd>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.specProtocol' | translate }}</dt>
                    <dd class="font-mono font-bold text-white mt-0.5">
                      @if (srv.proto_min !== null && srv.proto_max !== null) {
                        {{ srv.proto_min }}–{{ srv.proto_max }}
                      } @else { — }
                    </dd>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.specGame' | translate }}</dt>
                    <dd class="font-mono font-bold text-cyan-200 mt-0.5">{{ srv.gameid }}</dd>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400">{{ 'servers.specMapgen' | translate }}</dt>
                    <dd class="font-mono font-bold text-white mt-0.5">{{ srv.mapgen || '—' }}</dd>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <svg lucideZap class="w-3 h-3 text-emerald-400" aria-hidden="true"></svg>
                      {{ 'servers.specPingLag' | translate }}
                    </dt>
                    <dd class="font-mono font-bold text-white mt-0.5">{{ pingLabel() }} / {{ lagLabel() }}</dd>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10">
                    <dt class="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <svg lucideClock class="w-3 h-3 text-sky-400" aria-hidden="true"></svg>
                      {{ 'servers.specUptime' | translate }}
                    </dt>
                    <dd class="font-mono font-bold text-white mt-0.5">{{ uptimeLabel() }} / {{ ageLabel() }}</dd>
                  </div>
                </dl>

                <!-- Capability Flags -->
                <div class="space-y-1.5">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    {{ 'servers.colFlags' | translate }}
                  </span>
                  <div class="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    @for (flag of flagChips(); track flag.label) {
                      <span
                        [class]="flag.value === true ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200' : flag.value === false ? 'bg-slate-900/60 border-white/10 text-slate-500' : 'bg-slate-900/40 border-dashed border-white/15 text-slate-500'"
                        class="px-2.5 py-1 rounded-lg border">
                        {{ flag.label }}: {{ flag.value === true ? '✓' : flag.value === false ? '✗' : '?' }}
                      </span>
                    }
                  </div>
                </div>

                <!-- Default Privileges -->
                <div class="space-y-1.5">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    {{ 'servers.specPrivs' | translate }}
                  </span>
                  @if (srv.privs_list.length > 0) {
                    <div class="flex flex-wrap gap-1.5">
                      @for (priv of srv.privs_list; track priv) {
                        <span class="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-mono text-slate-200">
                          {{ priv }}
                        </span>
                      }
                    </div>
                  } @else {
                    <p class="text-xs text-slate-500 italic">{{ 'servers.privsUnavailable' | translate }}</p>
                  }
                </div>

                <!-- Optional Fork Extras -->
                @if (hasForkExtras()) {
                  <div class="p-3 rounded-xl bg-slate-950/55 border border-white/10 space-y-1.5 text-xs">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      {{ 'servers.specExtras' | translate }}
                    </span>
                    <div class="flex flex-wrap gap-3 font-mono text-slate-300">
                      @if (srv.server_id) { <span>server_id: {{ srv.server_id }}</span> }
                      @if (srv.map_size !== undefined && srv.map_size !== null) { <span>map_size: {{ srv.map_size }}</span> }
                      @if (srv.proto) { <span>proto: {{ srv.proto }}</span> }
                      @for (entry of protoMultiEntries(); track entry[0]) {
                        <span>{{ entry[0] }}:{{ entry[1] }}</span>
                      }
                    </div>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `
})
export class ServerDetailModalComponent {
  private readonly serverListService = inject(ServerListService);
  private readonly packageService = inject(PackageService);
  private readonly i18n = inject(TranslationService, { optional: true });

  readonly server = input.required<PublicServerEntry>();
  private readonly serverId = computed(() => this.server().id);

  protected readonly activeTab = linkedSignal<string, 'players' | 'mods' | 'specs'>({
    source: this.serverId,
    computation: () => 'players'
  });
  protected readonly playerFilter = linkedSignal<string, string>({
    source: this.serverId,
    computation: () => ''
  });
  protected readonly modFilter = linkedSignal<string, string>({
    source: this.serverId,
    computation: () => ''
  });
  protected readonly modScope = linkedSignal<string, 'all' | 'in_hub' | 'custom'>({
    source: this.serverId,
    computation: () => 'all'
  });
  protected readonly modPageLimit = linkedSignal<string, number>({
    source: this.serverId,
    computation: () => 60
  });

  protected readonly isFavorite = computed(() =>
    this.serverListService.isFavorite(this.server().id)
  );
  protected readonly isAddressCopied = computed(
    () => this.serverListService.copiedServerId() === this.server().id
  );
  protected readonly isShareCopied = computed(
    () => this.serverListService.copiedServerId() === `share:${this.server().id}`
  );
  protected readonly urlHost = computed(() => {
    const raw = this.server().url;
    if (!raw) return '';
    try {
      return new URL(raw).hostname.replace(/^www\./i, '');
    } catch {
      return raw;
    }
  });
  protected readonly matchedGamePackage = computed(() =>
    this.serverListService.findCatalogPackageForGame(this.server().gameid)
  );

  protected readonly filteredPlayers = computed(() => {
    const list = this.server().clients_list || [];
    const q = this.playerFilter().trim().toLowerCase();
    return q ? list.filter(p => p.toLowerCase().includes(q)) : list;
  });

  protected readonly enrichedMods = computed(() => {
    const list = this.server().mods || [];
    return list.map(name => ({
      name,
      pkg: this.serverListService.findCatalogPackageForMod(name)
    }));
  });

  protected readonly hubMatchedModsCount = computed(() =>
    this.enrichedMods().filter(m => Boolean(m.pkg)).length
  );

  protected readonly filteredMods = computed(() => {
    const scope = this.modScope();
    const q = this.modFilter().trim().toLowerCase();
    return this.enrichedMods().filter(m => {
      if (scope === 'in_hub' && !m.pkg) return false;
      if (scope === 'custom' && m.pkg) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.pkg?.title.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  protected readonly visibleMods = computed(() =>
    this.filteredMods().slice(0, this.modPageLimit())
  );

  protected readonly pingLabel = computed(() => formatLatencyMs(this.server().ping));
  protected readonly lagLabel = computed(() => formatLatencyMs(this.server().lag));
  protected readonly uptimeLabel = computed(() => formatServerDuration(this.server().uptime));
  protected readonly ageLabel = computed(() => formatServerDuration(this.server().game_time));

  protected readonly flagChips = computed(() => {
    const s = this.server();
    const t = (key: string, fallback: string) => (this.i18n ? this.i18n.t(key as any) : fallback);
    return [
      { label: t('servers.flagCreative', 'Creative'), value: s.creative },
      { label: t('servers.flagPvp', 'PvP'), value: s.pvp },
      { label: t('servers.flagDamage', 'Damage'), value: s.damage },
      { label: t('servers.flagPassword', 'Password'), value: s.password },
      { label: t('servers.flagDedicated', 'Dedicated'), value: s.dedicated },
      { label: t('servers.flagRollback', 'Rollback'), value: s.rollback },
      { label: t('servers.flagFarNames', 'Far Names'), value: s.can_see_far_names }
    ];
  });

  protected onTablistKeyDown(event: KeyboardEvent): void {
    const tabs: Array<'players' | 'mods' | 'specs'> = ['players', 'mods', 'specs'];
    const currentIdx = tabs.indexOf(this.activeTab());
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx === -1) return;
    event.preventDefault();
    const nextTab = tabs[nextIdx];
    this.activeTab.set(nextTab);
    if (typeof document !== 'undefined') {
      document.getElementById(`tab-server-${nextTab}`)?.focus();
    }
  }

  protected readonly protoMultiEntries = computed(() =>
    Object.entries(this.server().proto_multi || {})
  );

  protected readonly hasForkExtras = computed(() => {
    const s = this.server();
    return Boolean(
      s.server_id ||
      (s.map_size !== undefined && s.map_size !== null) ||
      s.proto ||
      this.protoMultiEntries().length > 0
    );
  });

  protected onModFilterInput(val: string): void {
    this.modFilter.set(val);
    this.modPageLimit.set(60);
  }

  protected close(): void {
    this.serverListService.closeServerDetail(true);
  }

  protected toggleFavorite(): void {
    this.serverListService.toggleFavorite(this.server());
  }

  protected copyAddress(): void {
    void this.serverListService.copyServerAddress(this.server());
  }

  protected copyShareLink(): void {
    void this.serverListService.copyServerShareLink(this.server());
  }

  protected findSimilar(): void {
    this.serverListService.findSimilarServers(this.server());
  }

  protected openCatalogPackage(pkg: LuantiPackage): void {
    this.packageService.openPackageModalOverCurrentRoute(pkg);
  }

  protected filterByMod(modName: string): void {
    this.serverListService.setModFilter(modName);
    this.serverListService.closeServerDetail(true);
  }
}

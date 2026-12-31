import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import {
  LucideCheck,
  LucideChevronDown,
  LucideClock,
  LucideCopy,
  LucideExternalLink,
  LucideGamepad2,
  LucideHeart,
  LucideLock,
  LucidePackage,
  LucideSparkles,
  LucideUsers,
  LucideZap
} from '@lucide/angular';
import { formatLatencyMs, formatServerDuration } from '../../core/domain/server-text.domain';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TranslationService } from '../../core/i18n/translation.service';
import { LuantiPackage } from '../../core/models/package.model';
import { PublicServerEntry } from '../../core/models/server.model';
import { ServerListService } from '../../core/services/server-list.service';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';
import { ServerDescriptionComponent } from './server-description.component';
import { ServerRegionBadgeComponent } from './server-region-badge.component';

@Component({
  selector: 'app-server-card-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    TranslatePipe,
    TooltipDirective,
    ServerRegionBadgeComponent,
    ServerDescriptionComponent,
    LucideChevronDown,
    LucideCopy,
    LucideCheck,
    LucideExternalLink,
    LucideLock,
    LucideHeart,
    LucideUsers,
    LucideGamepad2,
    LucidePackage,
    LucideZap,
    LucideClock,
    LucideSparkles
  ],
  template: `
    @let srv = server();
    <article
      [attr.data-server-id]="srv.id"
      class="glass-card rounded-2xl transition-colors duration-200 overflow-hidden">
      <!-- Compact Summary Row -->
      <div class="p-3 sm:p-3.5 flex flex-col gap-2.5">
        <div class="flex items-start justify-between gap-2.5 flex-wrap xl:flex-nowrap">
          <!-- Left: Expand Chevron + Region + Identity + Copy Address -->
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <button
              type="button"
              (click)="toggleExpand.emit(srv.id)"
              [attr.aria-expanded]="expanded()"
              [attr.aria-controls]="'server-expand-' + safeDomId()"
              [attr.aria-label]="(expanded() ? 'servers.collapseRow' : 'servers.expandRow') | translate"
              [appTooltip]="(expanded() ? 'servers.collapseRow' : 'servers.expandRow') | translate"
              class="mt-0.5 w-7 h-7 rounded-lg glass-icon-btn flex items-center justify-center text-slate-300 hover:text-white flex-shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <svg
                lucideChevronDown
                [class]="expanded() ? 'w-4 h-4 rotate-180 transition-transform duration-200' : 'w-4 h-4 transition-transform duration-200'"
                aria-hidden="true">
              </svg>
            </button>

            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <app-server-region-badge [region]="srv.geo_continent"></app-server-region-badge>

                <button
                  type="button"
                  (click)="openDetails.emit(srv)"
                  [appTooltip]="descriptionTooltip()"
                  [appTooltipMultiline]="true"
                  class="text-sm sm:text-[15px] font-bold text-white hover:text-sky-300 transition text-left truncate max-w-full sm:max-w-[340px] lg:max-w-[440px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-sm">
                  {{ srv.name }}
                </button>

                @if (srv.password) {
                  <span
                    [appTooltip]="'servers.flagPasswordTooltip' | translate"
                    [appTooltipTap]="true"
                    class="inline-flex items-center text-amber-300 cursor-help"
                    [attr.aria-label]="'servers.flagPassword' | translate">
                    <svg lucideLock class="w-3.5 h-3.5" aria-hidden="true"></svg>
                  </span>
                }

                @if (srv.url) {
                  <a
                    [href]="srv.url"
                    target="_blank"
                    rel="noopener noreferrer ugc"
                    (click)="$event.stopPropagation()"
                    [appTooltip]="'modal.externalLinkSecurityTooltip' | translate:{ host: urlHost() }"
                    [attr.aria-label]="'servers.visitWebsite' | translate"
                    class="inline-flex items-center justify-center w-6 h-6 rounded-md text-sky-300 hover:text-sky-100 hover:bg-sky-500/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                    <svg lucideExternalLink class="w-3.5 h-3.5" aria-hidden="true"></svg>
                  </a>
                }

                @if (similarityScore() > 0) {
                  <span class="px-1.5 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[10px] font-bold font-mono">
                    {{ similarityScore() }}% {{ 'servers.similarMatch' | translate }}
                  </span>
                }
              </div>

              <!-- Address + 1-Click Copy + Flag Badges -->
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  (click)="onCopyAddress($event)"
                  [appTooltip]="(isCopied() ? 'servers.addressCopied' : 'servers.copyAddressTooltip') | translate"
                  [attr.aria-label]="('servers.copyAddressLabel' | translate:{ address: srv.display_address })"
                  [class]="isCopied() ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200' : 'glass-pill text-slate-300 hover:text-white hover:border-sky-400/40'"
                  class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-mono transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                  <span class="truncate max-w-[210px] sm:max-w-[280px]">{{ srv.display_address }}</span>
                  @if (isCopied()) {
                    <svg lucideCheck class="w-3 h-3 text-emerald-300 flex-shrink-0" aria-hidden="true"></svg>
                  } @else {
                    <svg lucideCopy class="w-3 h-3 opacity-75 flex-shrink-0" aria-hidden="true"></svg>
                  }
                </button>

                @if (srv.creative) {
                  <span class="px-1.5 py-0.5 rounded-md bg-purple-500/15 border border-purple-400/30 text-purple-200 text-[10px] font-semibold">
                    {{ 'servers.flagCreative' | translate }}
                  </span>
                }
                @if (srv.pvp) {
                  <span class="px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[10px] font-semibold">
                    {{ 'servers.flagPvp' | translate }}
                  </span>
                }
                @if (srv.damage) {
                  <span class="px-1.5 py-0.5 rounded-md bg-orange-500/15 border border-orange-400/30 text-orange-200 text-[10px] font-semibold">
                    {{ 'servers.flagDamage' | translate }}
                  </span>
                }
                @if (srv.dedicated === true) {
                  <span class="px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-200 text-[10px] font-semibold hidden sm:inline-flex">
                    {{ 'servers.flagDedicated' | translate }}
                  </span>
                }
                @if (srv.rollback === true) {
                  <span class="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[10px] font-semibold hidden sm:inline-flex">
                    {{ 'servers.flagRollback' | translate }}
                  </span>
                }
              </div>
            </div>
          </div>

          <!-- Right: Live Compact Metrics Strip + Actions -->
          <div class="flex items-center gap-2 sm:gap-2.5 flex-wrap xl:flex-nowrap xl:justify-end pl-9 xl:pl-0 flex-shrink-0">
            <!-- Players -->
            <div
              [appTooltip]="playersTooltip()"
              [appTooltipMultiline]="true"
              [appTooltipTap]="true"
              class="min-w-[88px] px-2.5 py-1 rounded-xl bg-slate-950/55 border border-white/10 cursor-help space-y-1">
              <div class="flex items-center justify-between gap-1.5 text-[11px] font-mono">
                <svg lucideUsers class="w-3 h-3 text-emerald-400 flex-shrink-0" aria-hidden="true"></svg>
                <span class="font-bold" [class]="srv.clients > 0 ? 'text-white' : 'text-slate-400'">
                  {{ srv.clients }}/{{ srv.clients_max }}
                </span>
              </div>
              <div class="h-1 w-full rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                <div
                  class="h-full rounded-full transition-all duration-300"
                  [class]="capacityBarClass()"
                  [style.width.%]="capacityPercent()">
                </div>
              </div>
            </div>

            <!-- Version & Game (Cross-linked to LuantiHub!) -->
            <div
              [appTooltip]="versionTooltip()"
              [appTooltipMultiline]="true"
              [appTooltipTap]="true"
              class="flex flex-col items-start gap-0.5 px-2.5 py-1 rounded-xl bg-slate-950/55 border border-white/10 min-w-[110px] max-w-[170px] cursor-help">
              <span class="text-[10px] font-mono text-slate-300 truncate max-w-full">
                v{{ srv.version }}
              </span>
              @if (matchedGamePackage(); as gamePkg) {
                <button
                  type="button"
                  (click)="onOpenPackage(gamePkg, $event)"
                  [appTooltip]="'servers.openPackageTooltip' | translate:{ title: gamePkg.title }"
                  class="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-300 hover:text-cyan-100 truncate max-w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-sm">
                  <svg lucideGamepad2 class="w-3 h-3 flex-shrink-0" aria-hidden="true"></svg>
                  <span class="truncate">{{ srv.gameid }}</span>
                </button>
              } @else {
                <span class="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 truncate max-w-full">
                  <svg lucideGamepad2 class="w-3 h-3 flex-shrink-0" aria-hidden="true"></svg>
                  <span class="truncate">{{ srv.gameid }}</span>
                </span>
              }
            </div>

            <!-- Mods count -->
            <div
              [appTooltip]="modsTooltip()"
              [appTooltipMultiline]="true"
              [appTooltipTap]="true"
              class="px-2 py-1 rounded-xl bg-slate-950/55 border border-white/10 text-[11px] font-mono flex items-center gap-1.5 min-w-[68px] justify-center cursor-help">
              <svg lucidePackage class="w-3 h-3 text-sky-400 flex-shrink-0" aria-hidden="true"></svg>
              @if (srv.mods !== null) {
                <span class="text-slate-200 font-semibold">{{ srv.mods.length }}</span>
              } @else {
                <span class="text-slate-500">—</span>
              }
            </div>

            <!-- Ping & Lag -->
            <div
              [appTooltip]="healthTooltip()"
              [appTooltipMultiline]="true"
              [appTooltipTap]="true"
              class="px-2 py-1 rounded-xl bg-slate-950/55 border border-white/10 text-[11px] font-mono flex items-center gap-1 min-w-[70px] justify-center cursor-help">
              <svg lucideZap class="w-3 h-3 flex-shrink-0" [class]="pingColorClass()" aria-hidden="true"></svg>
              <span [class]="pingColorClass()" class="font-semibold whitespace-nowrap">{{ pingLabel() }}</span>
            </div>

            <!-- Favorite + Details -->
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                (click)="toggleFavorite.emit(srv)"
                [attr.aria-pressed]="favorite()"
                [attr.aria-label]="(favorite() ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                [appTooltip]="(favorite() ? 'servers.unfavoriteServer' : 'servers.favoriteServer') | translate"
                [class]="favorite() ? 'glass-icon-btn-rose text-rose-300' : 'glass-icon-btn text-slate-300 hover:text-rose-300'"
                class="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                <svg lucideHeart class="w-3.5 h-3.5" [style.fill]="favorite() ? '#f43f5e' : 'none'" aria-hidden="true"></svg>
              </button>

              <button
                type="button"
                (click)="openDetails.emit(srv)"
                class="h-8 px-2.5 rounded-lg glass-btn text-[11px] font-semibold text-slate-200 hover:text-white whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
                {{ 'servers.detailsBtn' | translate }}
              </button>
            </div>
          </div>
        </div>

        <!-- Inline Clamped Description Preview when Collapsed -->
        @if (!expanded() && srv.description) {
          <div class="pl-9">
            <app-server-description [text]="srv.description" [clamp]="true"></app-server-description>
          </div>
        }
      </div>

      <!-- Inline Expanded Details Drawer (Independent of Hover!) -->
      @if (expanded()) {
        <div
          [id]="'server-expand-' + safeDomId()"
          class="border-t border-white/10 bg-slate-950/60 px-3.5 sm:px-5 py-4 space-y-4">
          <!-- Full Unclamped Description with Clickable Links -->
          <div class="space-y-1.5">
            <h4 class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {{ 'servers.aboutHeading' | translate }}
            </h4>
            <app-server-description [text]="srv.description" [clamp]="false"></app-server-description>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <!-- Column 1: Online Users -->
            <div class="p-3 rounded-xl bg-slate-900/60 border border-white/10 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {{ 'servers.tabPlayers' | translate }}
                </span>
                <span class="text-[10px] font-mono text-slate-400">
                  {{ 'servers.avgPeakShort' | translate:{ avg: srv.pop_v, peak: srv.clients_top } }}
                </span>
              </div>
              @if (srv.clients_list && srv.clients_list.length > 0) {
                <div class="flex flex-wrap gap-1">
                  @for (player of srv.clients_list.slice(0, 20); track player) {
                    <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 text-[10px] font-mono">
                      {{ player }}
                    </span>
                  }
                  @if (srv.clients_list.length > 20) {
                    <button
                      type="button"
                      (click)="openDetails.emit(srv)"
                      class="px-2 py-0.5 rounded-md glass-pill text-sky-300 hover:text-white text-[10px] font-semibold cursor-pointer">
                      +{{ srv.clients_list.length - 20 }} {{ 'servers.moreItems' | translate }}
                    </button>
                  }
                </div>
              } @else if (srv.clients_list === null) {
                <p class="text-[11px] text-slate-500 italic">{{ 'servers.playersHidden' | translate }}</p>
              } @else {
                <p class="text-[11px] text-slate-500 italic">{{ 'servers.noPlayersOnline' | translate }}</p>
              }
            </div>

            <!-- Column 2: Game & Mods Preview (Cross-Linked!) -->
            <div class="p-3 rounded-xl bg-slate-900/60 border border-white/10 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {{ 'servers.tabMods' | translate }}
                </span>
                @if (srv.mods !== null) {
                  <span class="text-[10px] font-mono text-sky-300">
                    {{ srv.mods.length }}
                    @if (matchedModsCount() > 0) {
                      · {{ matchedModsCount() }} {{ 'servers.inHubBadge' | translate }}
                    }
                  </span>
                }
              </div>

              @if (matchedGamePackage(); as gamePkg) {
                <button
                  type="button"
                  (click)="onOpenPackage(gamePkg, $event)"
                  class="w-full px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 hover:text-white text-[11px] font-semibold flex items-center justify-between gap-2 transition cursor-pointer">
                  <span class="flex items-center gap-1.5 truncate">
                    <svg lucideGamepad2 class="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true"></svg>
                    <span class="truncate">{{ gamePkg.title }}</span>
                  </span>
                  <span class="text-[10px] font-mono opacity-80 flex-shrink-0">LuantiHub ↗</span>
                </button>
              }

              @if (srv.mods && srv.mods.length > 0) {
                <div class="flex flex-wrap gap-1">
                  @for (modItem of previewMods(); track modItem.name) {
                    @if (modItem.pkg) {
                      <button
                        type="button"
                        (click)="onOpenPackage(modItem.pkg, $event)"
                        [appTooltip]="'servers.openPackageTooltip' | translate:{ title: modItem.pkg.title }"
                        class="px-2 py-0.5 rounded-md bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 hover:text-white text-[10px] font-mono transition cursor-pointer">
                        {{ modItem.name }} ↗
                      </button>
                    } @else {
                      <span class="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-slate-300 text-[10px] font-mono">
                        {{ modItem.name }}
                      </span>
                    }
                  }
                  @if (srv.mods.length > 14) {
                    <button
                      type="button"
                      (click)="openDetails.emit(srv)"
                      class="px-2 py-0.5 rounded-md glass-pill text-sky-300 hover:text-white text-[10px] font-semibold cursor-pointer">
                      +{{ srv.mods.length - 14 }} {{ 'servers.moreItems' | translate }}
                    </button>
                  }
                </div>
              } @else if (srv.mods === null) {
                <p class="text-[11px] text-slate-500 italic">{{ 'servers.modsUnavailable' | translate }}</p>
              } @else {
                <p class="text-[11px] text-slate-500 italic">{{ 'servers.noModsReported' | translate }}</p>
              }
            </div>

            <!-- Column 3: Technical Specs -->
            <div class="p-3 rounded-xl bg-slate-900/60 border border-white/10 space-y-2 text-[11px]">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                {{ 'servers.tabSpecs' | translate }}
              </span>
              <dl class="grid grid-cols-2 gap-x-2 gap-y-1">
                <dt class="text-slate-500">{{ 'servers.specVersion' | translate }}</dt>
                <dd class="font-mono text-slate-200 text-right truncate">
                  {{ srv.version }}
                  @if (srv.proto_min !== null && srv.proto_max !== null) {
                    <span class="text-slate-500">(p{{ srv.proto_min }}–{{ srv.proto_max }})</span>
                  }
                </dd>
                <dt class="text-slate-500">{{ 'servers.specMapgen' | translate }}</dt>
                <dd class="font-mono text-slate-200 text-right truncate">{{ srv.mapgen || '—' }}</dd>
                <dt class="text-slate-500">{{ 'servers.specUptime' | translate }}</dt>
                <dd class="font-mono text-slate-200 text-right inline-flex items-center justify-end gap-1">
                  <svg lucideClock class="w-3 h-3 text-slate-400" aria-hidden="true"></svg>
                  {{ uptimeLabel() }} / {{ ageLabel() }}
                </dd>
                <dt class="text-slate-500">{{ 'servers.specLag' | translate }}</dt>
                <dd class="font-mono text-slate-200 text-right">{{ lagLabel() }}</dd>
              </dl>
              @if (srv.privs_list.length > 0) {
                <div class="pt-1 border-t border-white/10 space-y-1">
                  <span class="text-[10px] text-slate-500 block">{{ 'servers.specPrivs' | translate }}</span>
                  <div class="flex flex-wrap gap-1">
                    @for (priv of srv.privs_list; track priv) {
                      <span class="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300">
                        {{ priv }}
                      </span>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Expanded Footer Actions -->
          <div class="flex items-center justify-between gap-2 flex-wrap pt-1">
            <button
              type="button"
              (click)="findSimilar.emit(srv)"
              class="px-3 py-1.5 rounded-xl glass-btn-cyan text-[11px] font-semibold text-cyan-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              <svg lucideSparkles class="w-3.5 h-3.5" aria-hidden="true"></svg>
              <span>{{ 'servers.findSimilar' | translate }}</span>
            </button>

            <button
              type="button"
              (click)="openDetails.emit(srv)"
              class="px-3.5 py-1.5 rounded-xl glass-btn-sky text-[11px] font-bold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
              {{ 'servers.openFullDetails' | translate }}
            </button>
          </div>
        </div>
      }
    </article>
  `
})
export class ServerCardRowComponent {
  private readonly serverListService = inject(ServerListService);
  private readonly i18n = inject(TranslationService, { optional: true });

  readonly server = input.required<PublicServerEntry>();
  readonly expanded = input<boolean>(false);
  readonly favorite = input<boolean>(false);
  readonly similarityScore = input<number>(0);

  readonly toggleExpand = output<string>();
  readonly openDetails = output<PublicServerEntry>();
  readonly toggleFavorite = output<PublicServerEntry>();
  readonly findSimilar = output<PublicServerEntry>();
  readonly openPackage = output<LuantiPackage>();

  protected readonly safeDomId = computed(() =>
    this.server().id.replace(/[^a-z0-9_-]/gi, '_')
  );

  protected readonly isCopied = computed(
    () => this.serverListService.copiedServerId() === this.server().id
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

  protected readonly matchedModsCount = computed(() =>
    this.serverListService.countMatchedMods(this.server())
  );

  protected readonly previewMods = computed(() => {
    if (!this.expanded()) return [];
    const mods = this.server().mods;
    if (!mods || mods.length === 0) return [];
    const matched: Array<{ name: string; pkg: LuantiPackage | null }> = [];
    const unmatched: Array<{ name: string; pkg: LuantiPackage | null }> = [];
    for (let i = 0; i < mods.length; i++) {
      const name = mods[i];
      const pkg = this.serverListService.findCatalogPackageForMod(name);
      if (pkg) {
        matched.push({ name, pkg });
      } else if (unmatched.length < 14) {
        unmatched.push({ name, pkg: null });
      }
      if (matched.length >= 14) break;
    }
    return [...matched, ...unmatched].slice(0, 14);
  });

  protected readonly capacityPercent = computed(() => {
    const s = this.server();
    if (!s.clients_max || s.clients_max <= 0) return 0;
    return Math.min(100, Math.round((s.clients / s.clients_max) * 100));
  });

  protected readonly capacityBarClass = computed(() => {
    const pct = this.capacityPercent();
    if (pct >= 85) return 'bg-rose-400';
    if (pct >= 60) return 'bg-amber-400';
    if (pct > 0) return 'bg-emerald-400';
    return 'bg-slate-600';
  });

  protected readonly pingLabel = computed(() => formatLatencyMs(this.server().ping));
  protected readonly lagLabel = computed(() => formatLatencyMs(this.server().lag));
  protected readonly uptimeLabel = computed(() => formatServerDuration(this.server().uptime));
  protected readonly ageLabel = computed(() => formatServerDuration(this.server().game_time));

  protected readonly pingColorClass = computed(() => {
    const p = this.server().ping;
    if (p === null) return 'text-slate-500';
    const ms = p * 1000;
    if (ms < 120) return 'text-emerald-400';
    if (ms < 280) return 'text-amber-400';
    return 'text-rose-400';
  });

  protected readonly descriptionTooltip = computed(() => {
    const s = this.server();
    const desc = s.description ? s.description.slice(0, 220) : '';
    return desc ? `${s.name}\n${desc}` : s.name;
  });

  protected readonly playersTooltip = computed(() => {
    const s = this.server();
    const summary = this.i18n
      ? this.i18n.t('servers.tooltipPlayers' as any, {
          clients: s.clients,
          max: s.clients_max,
          avg: s.pop_v,
          peak: s.clients_top
        })
      : `Players: ${s.clients}/${s.clients_max} (Avg ${s.pop_v}, Peak ${s.clients_top})`;
    const lines = [summary];
    if (s.clients_list && s.clients_list.length > 0) {
      const sample = s.clients_list.slice(0, 15).join(', ');
      const listText = `${sample}${s.clients_list.length > 15 ? ` +${s.clients_list.length - 15}` : ''}`;
      lines.push(
        this.i18n
          ? this.i18n.t('servers.tooltipOnline' as any, { players: listText })
          : `Online: ${listText}`
      );
    } else if (s.clients_list === null) {
      lines.push(this.i18n ? this.i18n.t('servers.playersHidden' as any) : 'Player list hidden');
    }
    return lines.join('\n');
  });

  protected readonly versionTooltip = computed(() => {
    const s = this.server();
    const proto = s.proto_min !== null && s.proto_max !== null ? `p${s.proto_min}–${s.proto_max}` : 'p?';
    const mapgen = s.mapgen || '—';
    return this.i18n
      ? this.i18n.t('servers.tooltipVersion' as any, {
          version: s.version,
          proto,
          game: s.gameid,
          mapgen
        })
      : `Luanti ${s.version} (${proto}) · Game: ${s.gameid} · Mapgen: ${mapgen}`;
  });

  protected readonly modsTooltip = computed(() => {
    const s = this.server();
    if (s.mods === null) {
      return this.i18n ? this.i18n.t('servers.modsUnavailable' as any) : 'Mods not reported by server';
    }
    if (s.mods.length === 0) {
      return this.i18n ? this.i18n.t('servers.noModsReported' as any) : '0 mods reported';
    }
    const matched = this.matchedModsCount();
    const summary = this.i18n
      ? this.i18n.t('servers.tooltipModsSummary' as any, { count: s.mods.length, matched })
      : `${s.mods.length} mods (${matched} in LuantiHub)`;
    const sample = s.mods.slice(0, 14).join(', ');
    return `${summary}\n${sample}${s.mods.length > 14 ? ` +${s.mods.length - 14}` : ''}`;
  });

  protected readonly healthTooltip = computed(() => {
    const s = this.server();
    const summary = this.i18n
      ? this.i18n.t('servers.tooltipHealth' as any, {
          ping: this.pingLabel(),
          lag: this.lagLabel(),
          uptime: this.uptimeLabel(),
          age: this.ageLabel()
        })
      : `Ping: ${this.pingLabel()} · Lag: ${this.lagLabel()} · Uptime: ${this.uptimeLabel()} · Age: ${this.ageLabel()}`;
    return s.privs ? `${summary}\n${s.privs}` : summary;
  });

  onCopyAddress(event: Event): void {
    event.stopPropagation();
    void this.serverListService.copyServerAddress(this.server());
  }

  onOpenPackage(pkg: LuantiPackage, event: Event): void {
    event.stopPropagation();
    this.openPackage.emit(pkg);
  }
}

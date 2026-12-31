import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal
} from '@angular/core';
import {
  LucideCheck,
  LucideChevronDown,
  LucideCopy,
  LucideServer,
  LucideUsers
} from '@lucide/angular';
import { formatLatencyMs } from '../../../core/domain/server-text.domain';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { LuantiPackage } from '../../../core/models/package.model';
import { PublicServerEntry } from '../../../core/models/server.model';
import { ServerListService } from '../../../core/services/server-list.service';
import { TooltipDirective } from '../../../shared/directives/tooltip.directive';
import { ServerRegionBadgeComponent } from '../../servers/server-region-badge.component';

/**
 * Displays live public Luanti servers running the currently inspected game, mod, or modpack
 * inside PackageDetailModalComponent.
 */
@Component({
  selector: 'app-package-servers-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    TranslatePipe,
    TooltipDirective,
    ServerRegionBadgeComponent,
    LucideServer,
    LucideUsers,
    LucideChevronDown,
    LucideCopy,
    LucideCheck
  ],
  template: `
    @if (pkg().type !== 'txp') {
      <div class="space-y-3 p-4 rounded-2xl glass-panel" data-testid="package-live-servers-section">
        <button
          type="button"
          (click)="isExpanded.set(!isExpanded())"
          [attr.aria-expanded]="isExpanded()"
          class="w-full flex items-center justify-between gap-2 text-left group cursor-pointer">
          <div class="flex items-center gap-2 min-w-0">
            <svg lucideServer class="w-4 h-4 text-cyan-400 flex-shrink-0" aria-hidden="true"></svg>
            <h3 class="text-xs font-bold text-slate-200 group-hover:text-cyan-300 uppercase tracking-wider truncate transition">
              {{ 'modal.liveServersTitle' | translate }}
            </h3>
            @if (!serverListService.isLoading() || matchingServers().length > 0) {
              <span class="px-2 py-0.5 rounded-md glass-pill text-[10px] font-semibold text-cyan-200 flex-shrink-0">
                {{ matchingServers().length }}
              </span>
            }
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            @if (totalPlayers() > 0) {
              <span class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono text-emerald-200">
                <svg lucideUsers class="w-3 h-3" aria-hidden="true"></svg>
                {{ 'modal.liveServersPlayersOnline' | translate:{ count: totalPlayers() } }}
              </span>
            }
            <svg
              lucideChevronDown
              class="w-4 h-4 text-slate-400 group-hover:text-cyan-300 transition-transform duration-200 flex-shrink-0"
              [class.rotate-180]="isExpanded()"
              aria-hidden="true">
            </svg>
          </div>
        </button>

        @if (isExpanded()) {
          <div class="space-y-2.5 pt-2 border-t border-white/10">
            @if (serverListService.isLoading() && serverListService.servers().length === 0) {
              <div class="space-y-2" aria-busy="true">
                <div class="h-10 rounded-xl skeleton-shimmer"></div>
                <div class="h-10 rounded-xl skeleton-shimmer"></div>
              </div>
            } @else if (matchingServers().length > 0) {
              <div class="flex flex-col gap-2.5">
                @for (srv of displayedServers(); track srv.id) {
                  @let isCopied = serverListService.copiedServerId() === srv.id;
                  <div
                    class="px-3 py-2 rounded-xl bg-slate-950/55 border border-white/10 hover:border-cyan-400/40 flex items-center justify-between gap-2 transition">
                    <div class="flex items-center gap-2 min-w-0 flex-1">
                      <app-server-region-badge [region]="srv.geo_continent"></app-server-region-badge>
                      <button
                        type="button"
                        (click)="openServer.emit(srv)"
                        class="text-xs font-semibold text-white hover:text-cyan-300 truncate text-left cursor-pointer">
                        {{ srv.name }}
                      </button>
                    </div>

                    <div class="flex items-center gap-2 flex-shrink-0 text-[11px] font-mono">
                      <span [class]="srv.clients > 0 ? 'text-emerald-300 font-bold' : 'text-slate-400'">
                        {{ srv.clients }}/{{ srv.clients_max }}
                      </span>
                      <span class="hidden sm:inline text-slate-400">{{ formatMs(srv.ping) }}</span>
                      <button
                        type="button"
                        (click)="onCopy(srv, $event)"
                        [appTooltip]="(isCopied ? 'servers.addressCopied' : 'servers.copyAddressTooltip') | translate"
                        [attr.aria-label]="'servers.copyAddressLabel' | translate:{ address: srv.display_address }"
                        class="w-7 h-7 rounded-lg glass-icon-btn inline-flex items-center justify-center text-slate-300 hover:text-white cursor-pointer">
                        @if (isCopied) {
                          <svg lucideCheck class="w-3.5 h-3.5 text-emerald-400" aria-hidden="true"></svg>
                        } @else {
                          <svg lucideCopy class="w-3.5 h-3.5" aria-hidden="true"></svg>
                        }
                      </button>
                    </div>
                  </div>
                }
              </div>

              <div class="flex items-center justify-between gap-2 flex-wrap pt-1">
                @if (matchingServers().length > 6) {
                  <button
                    type="button"
                    (click)="showAll.set(!showAll())"
                    class="text-[11px] font-semibold text-sky-300 hover:text-white cursor-pointer">
                    {{ showAll() ? ('servers.showLess' | translate) : ('servers.showMoreMods' | translate:{ count: matchingServers().length - 6 }) }}
                  </button>
                }
                <button
                  type="button"
                  (click)="exploreAllServers.emit()"
                  class="ml-auto px-3 py-1 rounded-lg glass-btn-cyan text-[11px] font-semibold text-cyan-200 hover:text-white cursor-pointer">
                  {{ 'modal.liveServersBrowseAll' | translate }} →
                </button>
              </div>
            } @else {
              <p class="text-xs text-slate-400 italic">
                {{ 'modal.liveServersEmpty' | translate }}
              </p>
            }
          </div>
        }
      </div>
    }
  `
})
export class PackageServersSectionComponent {
  readonly serverListService = inject(ServerListService);

  readonly pkg = input.required<LuantiPackage>();
  readonly openServer = output<PublicServerEntry>();
  readonly exploreAllServers = output<void>();

  private readonly pkgId = computed(() => this.pkg().id);
  protected readonly isExpanded = signal<boolean>(true);
  protected readonly showAll = linkedSignal<string, boolean>({
    source: this.pkgId,
    computation: () => false
  });

  protected readonly matchingServers = computed(() =>
    this.serverListService.getServersUsingPackage(this.pkg())
  );

  protected readonly totalPlayers = computed(() =>
    this.matchingServers().reduce((sum, s) => sum + s.clients, 0)
  );

  protected readonly displayedServers = computed(() =>
    this.matchingServers().slice(0, this.showAll() ? 20 : 6)
  );

  constructor() {
    effect(() => {
      if (this.pkg().type !== 'txp') {
        void this.serverListService.ensureLoaded();
      }
    });
  }

  protected formatMs(sec: number | null): string {
    return formatLatencyMs(sec);
  }

  protected onCopy(srv: PublicServerEntry, event: Event): void {
    event.stopPropagation();
    void this.serverListService.copyServerAddress(srv);
  }
}

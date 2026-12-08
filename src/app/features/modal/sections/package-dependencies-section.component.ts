import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { LucideChevronDown } from '@lucide/angular';
import { LuantiPackage } from '../../../core/models/package.model';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';

@Component({
  selector: 'app-package-dependencies-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block space-y-6' },
  imports: [TranslatePipe, LucideChevronDown],
  template: `
    <!-- Dependencies & Provided Mods Section (Collapsible, collapsed by default when > 20 items) -->
    <div class="space-y-3 p-4 rounded-2xl glass-panel" data-testid="package-dependencies-section">
      @if (totalDependenciesCount() > 0) {
        <button
          type="button"
          data-testid="toggle-dependencies-btn"
          (click)="toggleDependencies.emit()"
          [attr.aria-expanded]="isDependenciesExpanded()"
          class="w-full flex items-center justify-between gap-2 text-left group cursor-pointer">
          <div class="flex items-center gap-2 min-w-0">
            <h3 class="text-xs font-bold text-slate-200 group-hover:text-sky-300 uppercase tracking-wider truncate transition">
              {{ 'modal.dependencies' | translate }}
            </h3>
            <span class="px-2 py-0.5 rounded-md glass-pill text-[10px] font-semibold text-slate-300 flex-shrink-0">
              {{ totalDependenciesCount() }}
            </span>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            @if (!isDependenciesExpanded()) {
              <div class="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                @if (pkg().dependencies?.length) {
                  <span class="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/20">
                    {{ pkg().dependencies!.length }} req
                  </span>
                }
                @if (pkg().optional_dependencies?.length) {
                  <span class="px-1.5 py-0.5 rounded glass-pill text-slate-300">
                    {{ pkg().optional_dependencies!.length }} opt
                  </span>
                }
                @if (pkg().provides?.length) {
                  <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">
                    {{ pkg().provides!.length }} sub
                  </span>
                }
              </div>
            }
            <svg
              lucideChevronDown
              class="w-4 h-4 text-slate-400 group-hover:text-sky-300 transition-transform duration-200 flex-shrink-0"
              [class.rotate-180]="isDependenciesExpanded()">
            </svg>
          </div>
        </button>

        @if (isDependenciesExpanded()) {
          <div class="space-y-3 pt-2 border-t border-white/10">
            @if (pkg().dependencies && pkg().dependencies!.length > 0) {
              <div>
                <span class="text-slate-400 font-semibold text-[11px] block mb-1.5">{{ 'modal.requiredDeps' | translate }} ({{ pkg().dependencies!.length }})</span>
                <div class="flex flex-wrap gap-1.5">
                  @for (dep of pkg().dependencies!; track dep) {
                    <button
                      type="button"
                      (click)="filterByTerm.emit(dep)"
                      class="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-mono text-[11px] border border-sky-400/30 transition cursor-pointer">
                      {{ dep }}
                    </button>
                  }
                </div>
              </div>
            }

            @if (pkg().optional_dependencies && pkg().optional_dependencies!.length > 0) {
              <div>
                <span class="text-slate-400 font-semibold text-[11px] block mb-1.5">{{ 'modal.optionalDeps' | translate }} ({{ pkg().optional_dependencies!.length }})</span>
                <div class="flex flex-wrap gap-1.5">
                  @for (opt of pkg().optional_dependencies!; track opt) {
                    <button
                      type="button"
                      (click)="filterByTerm.emit(opt)"
                      class="px-2.5 py-1 rounded-lg glass-pill hover:border-white/30 text-slate-300 hover:text-white font-mono text-[11px] transition cursor-pointer">
                      {{ opt }}
                    </button>
                  }
                </div>
              </div>
            }

            @if (pkg().provides && pkg().provides!.length > 0) {
              <div>
                <span class="text-slate-400 font-semibold text-[11px] block mb-1.5">{{ 'modal.providesMods' | translate }} ({{ pkg().provides!.length }})</span>
                <div class="flex flex-wrap gap-1.5">
                  @for (prov of pkg().provides!; track prov) {
                    <button
                      type="button"
                      (click)="filterByTerm.emit(prov)"
                      class="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-mono text-[11px] border border-emerald-400/30 transition cursor-pointer">
                      {{ prov }}
                    </button>
                  }
                </div>
              </div>
            }
          </div>
        }
      } @else if (isHydratingDetails()) {
        <h3 class="text-xs font-bold text-slate-200 uppercase tracking-wider">
          {{ 'modal.dependencies' | translate }}
        </h3>
        <div class="space-y-2 py-0.5" aria-busy="true" aria-label="Loading dependencies">
          <div class="w-28 h-3 rounded skeleton-shimmer"></div>
          <div class="flex flex-wrap gap-1.5">
            <div class="w-20 h-6 rounded-lg skeleton-shimmer"></div>
            <div class="w-24 h-6 rounded-lg skeleton-shimmer"></div>
            <div class="w-16 h-6 rounded-lg skeleton-shimmer"></div>
          </div>
        </div>
      } @else {
        <h3 class="text-xs font-bold text-slate-200 uppercase tracking-wider">
          {{ 'modal.dependencies' | translate }}
        </h3>
        <p class="text-xs text-slate-400">
          {{ 'modal.noDependencies' | translate }}
        </p>
      }
    </div>

    <!-- Source-Agnostic Reverse Dependencies ("Used By / Ecosystem Add-ons") -->
    @if (reverseDependencies().totalCount > 0) {
      <div class="space-y-3 p-4 rounded-2xl glass-panel" data-testid="package-reverse-dependencies-section">
        <button
          type="button"
          (click)="toggleReverseDependencies.emit()"
          [attr.aria-expanded]="isReverseDepsExpanded()"
          class="w-full flex items-center justify-between gap-2 text-left group cursor-pointer">
          <div class="flex items-center gap-2 min-w-0">
            <h3 class="text-xs font-bold text-slate-200 group-hover:text-sky-300 uppercase tracking-wider truncate transition">
              Used By &amp; Ecosystem Add-ons
            </h3>
            <span class="px-2 py-0.5 rounded-md glass-pill text-[10px] font-semibold text-emerald-300 flex-shrink-0">
              {{ reverseDependencies().totalCount }}
            </span>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0">
            @if (!isReverseDepsExpanded()) {
              <div class="hidden sm:flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                @if (reverseDependencies().requiredBy.length > 0) {
                  <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">
                    {{ reverseDependencies().requiredBy.length }} req
                  </span>
                }
                @if (reverseDependencies().optionalFor.length > 0) {
                  <span class="px-1.5 py-0.5 rounded glass-pill text-slate-300">
                    {{ reverseDependencies().optionalFor.length }} opt
                  </span>
                }
              </div>
            }
            <svg
              lucideChevronDown
              class="w-4 h-4 text-slate-400 group-hover:text-sky-300 transition-transform duration-200 flex-shrink-0"
              [class.rotate-180]="isReverseDepsExpanded()">
            </svg>
          </div>
        </button>

        @if (isReverseDepsExpanded()) {
          <div class="space-y-3 pt-2 border-t border-white/10">
            @if (reverseDependencies().requiredBy.length > 0) {
              <div>
                <span class="text-slate-400 font-semibold text-[11px] block mb-1.5">
                  Required By ({{ reverseDependencies().requiredBy.length }})
                </span>
                <div class="flex flex-wrap gap-1.5">
                  @for (depPkg of reverseDependencies().requiredBy; track depPkg.id) {
                    <button
                      type="button"
                      (click)="openRelatedPackage.emit(depPkg)"
                      class="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 hover:text-white text-[11px] font-medium border border-emerald-400/30 flex items-center gap-1.5 transition cursor-pointer">
                      <span class="truncate max-w-[160px]">{{ depPkg.title }}</span>
                      <span class="text-[10px] font-mono text-emerald-300/75">({{ depPkg.name }})</span>
                    </button>
                  }
                </div>
              </div>
            }

            @if (reverseDependencies().optionalFor.length > 0) {
              <div>
                <span class="text-slate-400 font-semibold text-[11px] block mb-1.5">
                  Optional Integration In ({{ reverseDependencies().optionalFor.length }})
                </span>
                <div class="flex flex-wrap gap-1.5">
                  @for (optPkg of reverseDependencies().optionalFor; track optPkg.id) {
                    <button
                      type="button"
                      (click)="openRelatedPackage.emit(optPkg)"
                      class="px-2.5 py-1 rounded-lg glass-pill hover:border-sky-400/40 text-slate-300 hover:text-white text-[11px] font-medium flex items-center gap-1.5 transition cursor-pointer">
                      <span class="truncate max-w-[160px]">{{ optPkg.title }}</span>
                      <span class="text-[10px] font-mono text-slate-400">({{ optPkg.name }})</span>
                    </button>
                  }
                </div>
              </div>
            }
          </div>
        }
      </div>
    }
  `
})
export class PackageDependenciesSectionComponent {
  readonly pkg = input.required<LuantiPackage>();
  readonly isHydratingDetails = input(false);
  readonly totalDependenciesCount = input(0);
  readonly isDependenciesExpanded = input(false);
  readonly reverseDependencies = input.required<{
    totalCount: number;
    requiredBy: LuantiPackage[];
    optionalFor: LuantiPackage[];
  }>();
  readonly isReverseDepsExpanded = input(false);

  readonly toggleDependencies = output<void>();
  readonly toggleReverseDependencies = output<void>();
  readonly filterByTerm = output<string>();
  readonly openRelatedPackage = output<LuantiPackage>();
}

import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DatePipe, SlicePipe } from '@angular/common';
import {
  LucideChevronDown,
  LucideChevronLeft,
  LucideChevronRight,
  LucideDownload,
  LucideExternalLink,
  LucideGitBranch,
  LucideRefreshCw
} from '@lucide/angular';
import { LuantiPackage, PackageRelease, ReleaseNotesPayload } from '../../../core/models/package.model';
import { abbreviateGitRefLabel, sanitizeReleaseNotesText } from '../../../core/domain/semver-release.domain';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { TooltipDirective } from '../../../shared/directives/tooltip.directive';
import { CompactNumberPipe } from '../../../shared/pipes/compact-number.pipe';

@Component({
  selector: 'app-package-releases-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    DatePipe,
    SlicePipe,
    TranslatePipe,
    TooltipDirective,
    CompactNumberPipe,
    LucideGitBranch,
    LucideRefreshCw,
    LucideChevronDown,
    LucideDownload,
    LucideExternalLink,
    LucideChevronLeft,
    LucideChevronRight
  ],
  template: `
    <!-- Releases Content (Sorted Newest-First, Capped at 10, Paginated 5 per Page) -->
    <div class="pt-4 space-y-2.5 luanti-tab-enter">
      @if (hasValidGitRepo()) {
        <div class="flex items-center justify-between gap-2 pb-1">
          <span class="text-[11px] text-slate-400 flex items-center gap-1.5">
            <svg lucideGitBranch class="w-3.5 h-3.5 text-sky-400"></svg>
            <span>Synced with live Git tags &amp; releases</span>
          </span>
          <button
            type="button"
            (click)="syncGitReleases.emit()"
            [disabled]="isSyncingReleases() || isLoadingReleases()"
            class="px-2.5 py-1 rounded-xl glass-pill hover:border-sky-400/50 text-slate-200 hover:text-white disabled:opacity-50 font-semibold text-[11px] flex items-center gap-1.5 transition cursor-pointer">
            <svg
              lucideRefreshCw
              [class]="isSyncingReleases() ? 'w-3 h-3 text-sky-400 animate-spin' : 'w-3 h-3 text-sky-400'">
            </svg>
            <span>{{ isSyncingReleases() ? 'Syncing Git tags...' : 'Sync Git Tags' }}</span>
          </button>
        </div>
      }
      @if (isLoadingReleases() && cappedReleases().length === 0) {
        <div class="space-y-2.5" aria-busy="true" aria-label="Loading releases">
          @for (placeholder of [1, 2, 3]; track placeholder) {
            <div class="p-3.5 rounded-2xl glass-panel flex items-center justify-between gap-3 flex-wrap">
              <div class="space-y-2 min-w-[180px] flex-1">
                <div class="flex items-center gap-2">
                  <div class="w-16 h-4 rounded skeleton-shimmer"></div>
                  <div class="w-14 h-4 rounded-md skeleton-shimmer"></div>
                  <div class="w-20 h-4 rounded skeleton-shimmer"></div>
                </div>
                <div class="w-28 h-3 rounded skeleton-shimmer"></div>
              </div>
              <div class="flex items-center gap-2 ml-auto">
                <div class="w-36 h-7 rounded-xl skeleton-shimmer"></div>
                <div class="w-32 h-7 rounded-xl skeleton-shimmer"></div>
              </div>
            </div>
          }
        </div>
      } @else if (cappedReleases().length === 0) {
        <div data-release-idx="branch-fallback" class="p-4 rounded-2xl glass-panel flex flex-col gap-2.5 text-xs">
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <span class="font-bold text-white">Latest Archive ({{ pkg().default_branch || 'main' }})</span>
              <span class="block text-[11px] text-slate-400">Ready-to-drop Luanti .zip archive</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              @if (hasValidGitRepo()) {
                <button
                  type="button"
                  (click)="toggleBranchFallbackNotes.emit()"
                  [attr.aria-expanded]="isNotesExpanded('branch-fallback')"
                  class="px-3 py-1.5 rounded-xl glass-pill hover:border-sky-400/50 text-slate-200 hover:text-white font-semibold text-[11px] flex items-center gap-1.5 transition cursor-pointer">
                  <svg
                    lucideChevronDown
                    [class]="isNotesExpanded('branch-fallback') ? 'w-3.5 h-3.5 text-sky-400 rotate-180 transition-transform' : 'w-3.5 h-3.5 text-slate-400 transition-transform'">
                  </svg>
                  <span>{{ (isNotesExpanded('branch-fallback') ? 'modal.hideReleaseNotes' : 'modal.viewReleaseNotes') | translate }}</span>
                </button>
              }
              <button
                type="button"
                (click)="downloadDefaultArchive.emit()"
                class="px-3.5 py-1.5 rounded-xl glass-btn-primary text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer">
                <svg lucideDownload class="w-3.5 h-3.5 text-sky-300"></svg>
                <span>.zip @if (pkg().file_size) { ({{ pkg().file_size }}) }</span>
              </button>
            </div>
          </div>

          @if (hasValidGitRepo() && isNotesExpanded('branch-fallback')) {
            <div class="border-t border-white/10 pt-3 mt-1 space-y-2.5">
              @if (loadingReleaseNotesKey() === 'branch-fallback') {
                <div class="flex items-center gap-2 text-[11px] text-slate-400 py-1">
                  <span class="w-3.5 h-3.5 rounded-full border-2 border-sky-400 border-t-transparent animate-spin"></span>
                  <span>{{ 'modal.loadingReleaseNotes' | translate }}</span>
                </div>
              } @else if (getNotesPayload('branch-fallback'); as payload) {
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                    <svg lucideGitBranch class="w-3 h-3 text-sky-400"></svg>
                    <span>{{ 'modal.recentBranchCommits' | translate:{ branch: formatRefLabel(payload.head_ref || pkg().default_branch || 'main') } }}</span>
                  </span>
                  @if (payload.compare_url) {
                    <a
                      [href]="payload.compare_url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-[10px] font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1 transition">
                      <span>{{ 'modal.viewFullDiffOnGit' | translate }}</span>
                      <svg lucideExternalLink class="w-2.5 h-2.5"></svg>
                    </a>
                  }
                </div>
                @if (payload.commits && payload.commits.length > 0) {
                  <ul class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    @for (commit of payload.commits; track commit.sha) {
                      <li class="p-2 rounded-xl bg-slate-950/60 border border-white/5 flex items-start justify-between gap-2 text-[11px]">
                        <div class="min-w-0 space-y-0.5">
                          <p class="text-slate-200 font-medium break-words">{{ commit.title }}</p>
                          <div class="flex items-center gap-2 text-[10px] text-slate-500 flex-wrap">
                            @if (commit.author_name) {
                              <span>{{ commit.author_name }}</span>
                            }
                            @if (commit.committed_at) {
                              <span>• {{ commit.committed_at | date:'mediumDate' }}</span>
                            }
                          </div>
                        </div>
                        @if (commit.url) {
                          <a
                            [href]="commit.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-[10px] text-sky-400 hover:text-sky-300 flex-shrink-0 transition">
                            {{ commit.short_sha }}
                          </a>
                        } @else {
                          <code class="px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-[10px] text-sky-400 flex-shrink-0">
                            {{ commit.short_sha }}
                          </code>
                        }
                      </li>
                    }
                  </ul>
                } @else if (payload.markdown_body) {
                  <p class="text-[11px] text-slate-300 leading-relaxed whitespace-pre-line">
                    {{ payload.markdown_body }}
                  </p>
                } @else {
                  <p class="text-[11px] text-slate-500 italic">{{ 'modal.noReleaseNotesFallback' | translate }}</p>
                }
              } @else {
                <p class="text-[11px] text-slate-500 italic">{{ 'modal.noReleaseNotesFallback' | translate }}</p>
              }
            </div>
          }
        </div>
      } @else {
        @for (rel of paginatedReleases(); track rel.id; let idx = $index) {
          <div [attr.data-release-idx]="idx" class="p-3.5 rounded-2xl glass-panel flex flex-col gap-2 text-xs">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <div class="space-y-0.5 min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-white">{{ rel.version }}</span>
                  @if (releasesPage() === 1 && idx === 0 && rel.commit_sha !== 'HEAD') {
                    <span class="px-1.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-[10px] uppercase tracking-wider">
                      {{ 'modal.latestRelease' | translate }}
                    </span>
                  }
                  @if (rel.commit_sha) {
                    <code
                      [appTooltip]="'Git Commit: ' + rel.commit_sha"
                      class="text-[10px] text-sky-400 bg-slate-950/80 px-1.5 py-0.5 rounded font-mono border border-white/10">
                      {{ rel.commit_sha | slice:0:8 }}
                    </code>
                  }
                  @if (rel.sha256) {
                    <code
                      [appTooltip]="'SHA-256: ' + rel.sha256"
                      class="text-[10px] text-emerald-300 bg-emerald-950/50 px-1.5 py-0.5 rounded font-mono border border-emerald-400/25">
                      sha256:{{ rel.sha256 | slice:0:8 }}
                    </code>
                  }
                  @if (rel.min_minetest_version || rel.max_minetest_version) {
                    <span class="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] text-slate-300">
                      @if (rel.min_minetest_version && rel.max_minetest_version && rel.min_minetest_version !== rel.max_minetest_version) {
                        Engine {{ rel.min_minetest_version }}–{{ rel.max_minetest_version }}
                      } @else {
                        Engine {{ rel.min_minetest_version || rel.max_minetest_version }}+
                      }
                    </span>
                  }
                </div>
                <div class="flex items-center gap-2 text-[10px] text-slate-500 flex-wrap">
                  @if (rel.released_at) {
                    <span>{{ rel.released_at | date }}</span>
                  }
                  @if (rel.downloads !== undefined && rel.downloads > 0) {
                    <span>• {{ rel.downloads | compactNumber }} downloads</span>
                  }
                </div>
              </div>

              <div class="flex items-center gap-2 flex-wrap ml-auto">
                @if (hasValidGitRepo() || getCleanReleaseNotes(rel)) {
                  <button
                    type="button"
                    (click)="toggleReleaseNotes.emit({ rel, pageIdx: idx })"
                    [attr.aria-expanded]="isNotesExpanded(getNotesKey(rel, idx))"
                    class="px-2.5 py-1.5 rounded-xl glass-pill hover:border-sky-400/50 text-slate-200 hover:text-white font-semibold text-[11px] flex items-center gap-1.5 flex-shrink-0 transition cursor-pointer">
                    <svg
                      lucideChevronDown
                      [class]="isNotesExpanded(getNotesKey(rel, idx)) ? 'w-3.5 h-3.5 text-sky-400 rotate-180 transition-transform' : 'w-3.5 h-3.5 text-slate-400 transition-transform'">
                    </svg>
                    <span>{{ (isNotesExpanded(getNotesKey(rel, idx)) ? 'modal.hideReleaseNotes' : 'modal.viewReleaseNotes') | translate }}</span>
                  </button>
                }

                <button
                  type="button"
                  (click)="downloadRelease.emit(rel)"
                  class="px-3.5 py-1.5 rounded-xl glass-btn hover:bg-white text-white hover:text-slate-950 font-bold text-xs flex items-center gap-1.5 flex-shrink-0 transition cursor-pointer">
                  <svg lucideDownload class="w-3.5 h-3.5"></svg>
                  <span>
                    {{ 'card.downloadZip' | translate }}
                    @if (rel.file_size || pkg().file_size) {
                      ({{ rel.file_size || pkg().file_size }})
                    }
                  </span>
                </button>
              </div>
            </div>

            @if (getCleanReleaseNotes(rel); as cleanNotes) {
              @if (!isNotesExpanded(getNotesKey(rel, idx))) {
                <p class="text-[11px] text-slate-300 leading-relaxed whitespace-pre-line border-t border-white/10 pt-2 line-clamp-2">
                  {{ cleanNotes }}
                </p>
              }
            }

            @if (isNotesExpanded(getNotesKey(rel, idx))) {
              <div class="border-t border-white/10 pt-3 mt-1 space-y-2.5">
                @if (getCleanReleaseNotes(rel); as cleanNotes) {
                  <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                    <p class="text-[11px] text-slate-200 leading-relaxed whitespace-pre-line">
                      {{ cleanNotes }}
                    </p>
                  </div>
                }

                @if (hasValidGitRepo()) {
                  @if (loadingReleaseNotesKey() === getNotesKey(rel, idx)) {
                    <div class="flex items-center gap-2 text-[11px] text-slate-400 py-1">
                      <span class="w-3.5 h-3.5 rounded-full border-2 border-sky-400 border-t-transparent animate-spin"></span>
                      <span>{{ 'modal.loadingReleaseNotes' | translate }}</span>
                    </div>
                  } @else if (getNotesPayload(getNotesKey(rel, idx)); as payload) {
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                      <span class="text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                        <svg lucideGitBranch class="w-3 h-3 text-sky-400"></svg>
                        @if (payload.source === 'compare' && payload.base_ref) {
                          <span>{{ 'modal.commitsBetween' | translate:{ base: formatRefLabel(payload.base_ref), head: formatRefLabel(payload.head_ref) } }}</span>
                        } @else {
                          <span>{{ 'modal.recentBranchCommits' | translate:{ branch: formatRefLabel(payload.head_ref || pkg().default_branch || 'main') } }}</span>
                        }
                      </span>
                      @if (payload.compare_url) {
                        <a
                          [href]="payload.compare_url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-[10px] font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1 transition">
                          <span>{{ 'modal.viewFullDiffOnGit' | translate }}</span>
                          <svg lucideExternalLink class="w-2.5 h-2.5"></svg>
                        </a>
                      }
                    </div>

                    @if (payload.commits && payload.commits.length > 0) {
                      <ul class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                        @for (commit of payload.commits; track commit.sha) {
                          <li class="p-2 rounded-xl bg-slate-950/60 border border-white/5 flex items-start justify-between gap-2 text-[11px]">
                            <div class="min-w-0 space-y-0.5">
                              <p class="text-slate-200 font-medium break-words">{{ commit.title }}</p>
                              <div class="flex items-center gap-2 text-[10px] text-slate-500 flex-wrap">
                                @if (commit.author_name) {
                                  <span>{{ commit.author_name }}</span>
                                }
                                @if (commit.committed_at) {
                                  <span>• {{ commit.committed_at | date:'mediumDate' }}</span>
                                }
                              </div>
                            </div>
                            @if (commit.url) {
                              <a
                                [href]="commit.url"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-[10px] text-sky-400 hover:text-sky-300 flex-shrink-0 transition">
                                {{ commit.short_sha }}
                              </a>
                            } @else {
                              <code class="px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-[10px] text-sky-400 flex-shrink-0">
                                {{ commit.short_sha }}
                              </code>
                            }
                          </li>
                        }
                      </ul>
                    } @else if (!getCleanReleaseNotes(rel) && payload.markdown_body) {
                      <div class="p-2.5 rounded-xl bg-slate-950/60 border border-white/10">
                        <p class="text-[11px] text-slate-200 leading-relaxed whitespace-pre-line">
                          {{ payload.markdown_body }}
                        </p>
                      </div>
                    } @else if (!getCleanReleaseNotes(rel)) {
                      <p class="text-[11px] text-slate-500 italic">{{ 'modal.noReleaseNotesFallback' | translate }}</p>
                    }
                  } @else if (!getCleanReleaseNotes(rel)) {
                    <p class="text-[11px] text-slate-500 italic">{{ 'modal.noReleaseNotesFallback' | translate }}</p>
                  }
                }
              </div>
            }
          </div>
        }

        @if (totalReleasePages() > 1) {
          <div class="pt-2 flex items-center justify-between gap-3 flex-wrap text-xs">
            <span class="text-[11px] text-slate-400 font-medium">
              {{ 'modal.showingLatestReleases' | translate:{ count: cappedReleases().length } }}
            </span>
            <div class="flex items-center gap-2 ml-auto">
              <button
                type="button"
                (click)="prevReleasesPage.emit()"
                [disabled]="releasesPage() <= 1"
                aria-label="Previous releases page"
                class="px-3 py-1.5 rounded-xl glass-btn text-slate-200 hover:text-white disabled:opacity-40 disabled:pointer-events-none font-bold text-[11px] flex items-center gap-1 transition cursor-pointer">
                <svg lucideChevronLeft class="w-3.5 h-3.5"></svg>
                <span>{{ 'profile.prevPage' | translate }}</span>
              </button>
              <span class="px-2.5 py-1 rounded-lg bg-slate-950/60 border border-white/10 text-[11px] font-mono text-slate-300">
                {{ 'profile.pageLabel' | translate }} {{ releasesPage() }} / {{ totalReleasePages() }}
              </span>
              <button
                type="button"
                (click)="nextReleasesPage.emit()"
                [disabled]="releasesPage() >= totalReleasePages()"
                aria-label="Next releases page"
                class="px-3 py-1.5 rounded-xl glass-btn text-slate-200 hover:text-white disabled:opacity-40 disabled:pointer-events-none font-bold text-[11px] flex items-center gap-1 transition cursor-pointer">
                <span>{{ 'profile.nextPage' | translate }}</span>
                <svg lucideChevronRight class="w-3.5 h-3.5"></svg>
              </button>
            </div>
          </div>
        }
      }
    </div>
  `
})
export class PackageReleasesSectionComponent {
  readonly pkg = input.required<LuantiPackage>();
  readonly hasValidGitRepo = input(false);
  readonly isSyncingReleases = input(false);
  readonly isLoadingReleases = input(false);
  readonly cappedReleases = input.required<PackageRelease[]>();
  readonly paginatedReleases = input.required<PackageRelease[]>();
  readonly releasesPage = input(1);
  readonly totalReleasePages = input(1);
  readonly loadingReleaseNotesKey = input<string | null>(null);
  readonly expandedReleaseKeys = input.required<Set<string>>();
  readonly releaseNotesByKey = input.required<Map<string, ReleaseNotesPayload>>();

  readonly syncGitReleases = output<void>();
  readonly toggleBranchFallbackNotes = output<void>();
  readonly toggleReleaseNotes = output<{ rel: PackageRelease; pageIdx: number }>();
  readonly downloadDefaultArchive = output<void>();
  readonly downloadRelease = output<PackageRelease>();
  readonly prevReleasesPage = output<void>();
  readonly nextReleasesPage = output<void>();

  protected getNotesKey(rel: PackageRelease, pageIdx: number): string {
    return String(rel.id || `${rel.version || 'rel'}-${pageIdx}`);
  }

  protected isNotesExpanded(key: string): boolean {
    return this.expandedReleaseKeys().has(key);
  }

  protected getNotesPayload(key: string): ReleaseNotesPayload | undefined {
    return this.releaseNotesByKey().get(key);
  }

  protected getCleanReleaseNotes(rel?: PackageRelease | null): string | undefined {
    if (!rel) return undefined;
    return sanitizeReleaseNotesText(
      rel.release_notes || rel.changelog,
      rel.version || rel.tag_name
    );
  }

  protected formatRefLabel(ref?: string | null): string {
    return abbreviateGitRefLabel(ref);
  }
}

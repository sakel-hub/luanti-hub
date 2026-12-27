import {
  ChangeDetectionStrategy,
  Component,
  inject,
  output,
  signal
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideRefreshCw, LucideShieldAlert, LucideUsers } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { PackageService } from '../../../core/services/package.service';
import { LuantiPackage, ModerationReport } from '../../../core/models/package.model';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { ImgFallbackDirective } from '../../../shared/directives/img-fallback.directive';
import { DrawerPaginationComponent } from '../../../shared/components/drawer-pagination.component';

@Component({
  selector: 'app-profile-moderation-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    TranslatePipe,
    ImgFallbackDirective,
    DrawerPaginationComponent,
    LucideShieldAlert,
    LucideRefreshCw,
    LucideUsers
  ],
  template: `
    <div class="space-y-4 flex-1 text-xs luanti-tab-enter">
      <!-- Moderation Status Sub-Tabs + Reason Filter + Batch Actions -->
      <div class="p-3 rounded-2xl glass-panel space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              (click)="onFilterModerationStatus('open')"
              [class]="authService.moderationStatusFilter() === 'open' ? 'glass-btn-rose font-black' : 'glass-btn text-slate-300'"
              class="px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-1.5 transition cursor-pointer">
              <span>{{ 'profile.filterOpen' | translate }}</span>
              <span class="glass-badge glass-badge-rose font-mono px-1.5 py-0">{{ authService.openReportsCount() }}</span>
            </button>

            <button
              type="button"
              (click)="onFilterModerationStatus('closed')"
              [class]="authService.moderationStatusFilter() === 'closed' ? 'glass-btn-emerald font-black' : 'glass-btn text-slate-300'"
              class="px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-1.5 transition cursor-pointer">
              <span>{{ 'profile.filterClosed' | translate }}</span>
              <span class="glass-badge glass-badge-emerald font-mono px-1.5 py-0">{{ authService.closedReportsCount() }}</span>
            </button>

            <button
              type="button"
              (click)="onFilterModerationStatus('delisted')"
              [class]="authService.moderationStatusFilter() === 'delisted' ? 'glass-btn-amber font-black' : 'glass-btn text-slate-300'"
              class="px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-1.5 transition cursor-pointer">
              <span>{{ 'profile.filterDelisted' | translate }}</span>
              <span class="glass-badge glass-badge-amber font-mono px-1.5 py-0">{{ authService.delistedPackages().length }}</span>
            </button>

            <button
              type="button"
              data-testid="moderation-filter-members-btn"
              (click)="onFilterModerationStatus('members')"
              [class]="authService.moderationStatusFilter() === 'members' ? 'glass-btn-sky font-black' : 'glass-btn text-slate-300'"
              class="px-3 py-1.5 rounded-xl text-[11px] flex items-center gap-1.5 transition cursor-pointer">
              <svg lucideUsers class="w-3.5 h-3.5"></svg>
              <span>{{ 'profile.filterMembers' | translate }}</span>
              <span class="glass-badge glass-badge-sky font-mono px-1.5 py-0">{{ authService.registeredMembersCount() }}</span>
            </button>
          </div>

          @if (authService.moderationStatusFilter() !== 'delisted' && authService.moderationStatusFilter() !== 'members') {
            <div class="flex items-center gap-2">
              <select
                [ngModel]="authService.moderationReasonFilter()"
                (ngModelChange)="onFilterModerationReason($event)"
                aria-label="Filter moderation reports by reason"
                class="glass-input rounded-xl px-2.5 py-1.5 text-[11px] text-slate-200 focus:outline-none">
                <option value="all" class="bg-slate-900">{{ 'profile.reasonAll' | translate }}</option>
                <option value="broken" class="bg-slate-900">{{ 'profile.reasonBroken' | translate }}</option>
                <option value="dmca" class="bg-slate-900">{{ 'profile.reasonDmca' | translate }}</option>
                <option value="malware" class="bg-slate-900">{{ 'profile.reasonMalware' | translate }}</option>
                <option value="license" class="bg-slate-900">{{ 'profile.reasonLicense' | translate }}</option>
                <option value="inappropriate" class="bg-slate-900">{{ 'profile.reasonInappropriate' | translate }}</option>
              </select>

              @if (authService.moderationStatusFilter() === 'open' && authService.openReportsCount() > 0) {
                <button
                  type="button"
                  (click)="onBulkDismissBroken()"
                  class="px-2.5 py-1.5 rounded-xl glass-btn text-[11px] font-semibold text-amber-300 hover:text-white transition whitespace-nowrap cursor-pointer">
                  {{ 'profile.dismissAllBrokenBtn' | translate }}
                </button>
              }

              @if (authService.moderationStatusFilter() === 'closed' && authService.closedReportsCount() > 0) {
                <button
                  type="button"
                  (click)="onBulkClearClosed()"
                  class="px-2.5 py-1.5 rounded-xl glass-btn text-[11px] font-semibold text-rose-300 hover:text-white transition whitespace-nowrap cursor-pointer">
                  {{ 'profile.clearClosedBtn' | translate }}
                </button>
              }
            </div>
          }
        </div>
      </div>

      <!-- View A: Delisted / Flagged Packages List -->
      @if (authService.moderationStatusFilter() === 'delisted') {
        <div class="space-y-2.5">
          <h4 class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {{ 'profile.moderatedPackagesTitle' | translate }} ({{ authService.delistedPackages().length }})
          </h4>
          @if (authService.delistedPackages().length === 0) {
            <div class="p-6 rounded-2xl glass-panel text-center text-slate-400">
              {{ 'profile.noReports' | translate }}
            </div>
          } @else {
            @for (dPkg of authService.delistedPackages(); track dPkg.id) {
              <div class="p-3.5 rounded-2xl glass-panel flex items-center justify-between gap-3">
                <button
                  type="button"
                  (click)="openPackage.emit(dPkg)"
                  class="text-left min-w-0 flex-1 group cursor-pointer">
                  <span class="font-bold text-white group-hover:text-sky-400 transition block truncate">{{ dPkg.id }}</span>
                  <span class="text-[10px] text-rose-300 uppercase font-mono block truncate">{{ dPkg.status }} — {{ dPkg.moderation_reason }}</span>
                </button>
                <button
                  type="button"
                  (click)="restorePackage.emit(dPkg)"
                  class="px-3.5 py-1.5 rounded-xl glass-btn-emerald font-bold text-[11px] transition flex-shrink-0 cursor-pointer">
                  {{ 'modal.killSwitchRestore' | translate }}
                </button>
              </div>
            }
          }
        </div>
      } @else if (authService.moderationStatusFilter() === 'members') {
        <!-- View C: Registered Community Members List -->
        <div class="space-y-2.5">
          <h4 class="text-[11px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
            <svg lucideUsers class="w-4 h-4 text-sky-400"></svg>
            <span>{{ 'profile.registeredMembersTitle' | translate }} ({{ authService.registeredMembersCount() }})</span>
          </h4>
          @if (authService.registeredMembers().length === 0) {
            <div class="p-6 rounded-2xl glass-panel text-center text-slate-400">
              {{ 'profile.noMembers' | translate }}
            </div>
          } @else {
            <div class="space-y-2">
              @for (member of authService.registeredMembers(); track member.id) {
                <div class="p-3 rounded-2xl glass-panel flex items-center justify-between gap-3">
                  <button
                    type="button"
                    (click)="openAuthor.emit(member.username)"
                    class="flex items-center gap-3 min-w-0 flex-1 text-left group cursor-pointer">
                    <img
                      [src]="member.avatar_url || 'logo.svg'"
                      appImgFallback
                      [alt]="member.display_name || member.username"
                      class="w-9 h-9 rounded-full object-cover border border-white/15 bg-slate-800 flex-shrink-0"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="font-bold text-white group-hover:text-sky-400 transition truncate">
                          {{ member.display_name || member.username }}
                        </span>
                        <span class="text-[10px] font-mono text-slate-400 truncate">&#64;{{ member.username }}</span>
                        @if (member.role === 'admin' || member.role === 'moderator') {
                          <span class="glass-badge glass-badge-amber font-black uppercase text-[9px] px-1.5 py-0">
                            {{ member.role }}
                          </span>
                        }
                      </div>
                      @if (member.identities.length > 0) {
                        <div class="flex items-center gap-1 flex-wrap mt-1">
                          @for (ident of member.identities; track ident.provider + ':' + ident.username) {
                            <span
                              [class]="ident.verified ? 'glass-badge-emerald' : 'glass-badge-sky'"
                              class="glass-badge text-[9px] font-mono px-1.5 py-0">
                              {{ ident.provider }}: {{ ident.username }}
                            </span>
                          }
                        </div>
                      }
                    </div>
                  </button>
                  <span class="text-[10px] text-slate-400 font-mono whitespace-nowrap flex-shrink-0">
                    {{ member.created_at | date:'mediumDate' }}
                  </span>
                </div>
              }
            </div>
          }
        </div>
      } @else {
        <!-- View B: Paginated Open or Closed Moderation Reports (Max 10 in DOM) -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
              <svg lucideShieldAlert class="w-4 h-4 text-rose-400"></svg>
              <span>{{ 'profile.moderationQueueTitle' | translate }} ({{ authService.moderationTotal() }})</span>
            </h3>
          </div>

          @if (authService.moderationReports().length === 0) {
            <div class="p-6 rounded-2xl glass-panel text-center text-slate-400">
              {{ 'profile.noReports' | translate }}
            </div>
          } @else {
            <div class="space-y-2.5">
              @for (rep of authService.moderationReports(); track rep.id) {
                <div class="p-4 rounded-2xl glass-panel border-rose-500/25 space-y-2.5">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      (click)="openPackageById.emit(rep.package_id)"
                      class="font-bold text-white hover:text-sky-400 transition text-left truncate cursor-pointer">
                      {{ rep.package_title || rep.package_id }}
                      <span class="text-[10px] font-mono text-slate-400 ml-1">({{ rep.package_id }})</span>
                    </button>

                    <div class="flex items-center gap-1.5 flex-shrink-0">
                      <span
                        [class]="rep.reason === 'broken' ? 'glass-badge-amber' : 'glass-badge-rose'"
                        class="glass-badge font-black uppercase">
                        {{ rep.reason }}
                      </span>
                      <span
                        [class]="rep.status === 'resolved' ? 'glass-badge-emerald' : rep.status === 'dismissed' ? 'glass-badge-sky' : 'glass-badge-rose'"
                        class="glass-badge font-bold uppercase">
                        {{ rep.status }}
                      </span>
                    </div>
                  </div>

                  @if (rep.details) {
                    <p class="text-slate-300 text-[11px] leading-relaxed">{{ rep.details }}</p>
                  }

                  @if (rep.resolution_note) {
                    <div class="p-2.5 rounded-xl bg-slate-950/75 border border-sky-500/25 text-[11px] text-sky-200 whitespace-pre-line leading-relaxed">
                      {{ rep.resolution_note }}
                    </div>
                  }

                  <!-- Moderator Note Input -->
                  <div class="flex flex-col sm:flex-row gap-2 pt-0.5">
                    <input
                      type="text"
                      [ngModel]="getNoteInput(rep.id)"
                      (ngModelChange)="setNoteInput(rep.id, $event)"
                      [placeholder]="'profile.notePlaceholder' | translate"
                      class="flex-1 glass-input rounded-xl px-3 py-1.5 text-[11px] text-white placeholder-slate-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      [disabled]="isActingOnReport(rep.id) || !getNoteInput(rep.id).trim()"
                      (click)="onReplyToReport(rep)"
                      class="px-3 py-1.5 rounded-xl glass-btn-sky disabled:opacity-50 text-white font-bold text-[11px] whitespace-nowrap transition cursor-pointer">
                      {{ 'profile.sendNoteBtn' | translate }}
                    </button>
                  </div>

                  <!-- Report Footer Metadata & Frosted Action Bar -->
                  <div class="flex flex-wrap items-center justify-between pt-1.5 border-t border-white/10 gap-2">
                    <span class="text-[10px] text-slate-400">
                      By {{ rep.reporter_username || rep.reporter_user_id || 'Anonymous' }} • {{ rep.created_at | date:'short' }}
                      @if (rep.resolved_by) {
                        • Handled by {{ rep.resolved_by }}
                      }
                    </span>

                    <div class="flex flex-wrap items-center gap-1.5">
                      @if (rep.reason === 'broken' && rep.status === 'open') {
                        <button
                          type="button"
                          [disabled]="isActingOnReport(rep.id)"
                          (click)="onRecheckReport(rep)"
                          class="px-2.5 py-1 rounded-lg glass-btn-amber font-bold text-[11px] flex items-center gap-1 transition cursor-pointer">
                          <svg lucideRefreshCw class="w-3 h-3" [class.animate-spin]="isActingOnReport(rep.id)"></svg>
                          <span>{{ 'profile.recheckUrlBtn' | translate }}</span>
                        </button>
                      }

                      @if (rep.status === 'open') {
                        <button
                          type="button"
                          [disabled]="isActingOnReport(rep.id)"
                          (click)="onResolveReport(rep)"
                          class="px-2.5 py-1 rounded-lg glass-btn-emerald font-bold text-[11px] transition cursor-pointer">
                          {{ 'profile.resolveBtn' | translate }}
                        </button>

                        <button
                          type="button"
                          [disabled]="isActingOnReport(rep.id)"
                          (click)="onDismissReport(rep)"
                          class="px-2.5 py-1 rounded-lg glass-btn text-slate-200 hover:text-white font-semibold text-[11px] transition cursor-pointer">
                          {{ 'profile.dismissBtn' | translate }}
                        </button>

                        <button
                          type="button"
                          [disabled]="isActingOnReport(rep.id)"
                          (click)="onAdminKillSwitch(rep)"
                          class="px-2.5 py-1 rounded-lg glass-btn-rose font-black text-[11px] transition cursor-pointer">
                          {{ 'modal.killSwitchDelist' | translate }}
                        </button>
                      } @else {
                        <button
                          type="button"
                          [disabled]="isActingOnReport(rep.id)"
                          (click)="onReopenReport(rep)"
                          class="px-2.5 py-1 rounded-lg glass-btn text-slate-300 hover:text-white font-semibold text-[11px] transition cursor-pointer">
                          {{ 'profile.reopenBtn' | translate }}
                        </button>
                      }
                    </div>
                  </div>
                </div>
              }
            </div>

            <!-- Server-Backed Pagination Controls (10 items/page) -->
            <app-drawer-pagination
              [currentPage]="authService.moderationPage()"
              [totalPages]="authService.moderationTotalPages()"
              (pageChange)="onChangeModerationPage($event)">
            </app-drawer-pagination>
          }
        </div>
      }
    </div>
  `
})
export class ProfileModerationTabComponent {
  readonly authService = inject(AuthService);
  private readonly packageService = inject(PackageService);

  readonly openPackage = output<LuantiPackage>();
  readonly openPackageById = output<string>();
  readonly openAuthor = output<string>();
  readonly restorePackage = output<LuantiPackage>();

  private readonly noteInputs = signal<Record<string, string>>({});
  private readonly actingReportIds = signal<Record<string, boolean>>({});

  protected onFilterModerationStatus(status: 'open' | 'closed' | 'delisted' | 'members'): void {
    if (!this.authService.isAdmin()) return;
    this.authService.fetchModerationQueue(true, 1, status, this.authService.moderationReasonFilter());
  }

  protected onFilterModerationReason(reason: string): void {
    if (!this.authService.isAdmin()) return;
    this.authService.fetchModerationQueue(true, 1, this.authService.moderationStatusFilter(), reason);
  }

  protected onChangeModerationPage(nextPage: number): void {
    if (!this.authService.isAdmin()) return;
    if (nextPage < 1 || nextPage > this.authService.moderationTotalPages()) return;
    this.authService.fetchModerationQueue(true, nextPage);
  }

  protected getNoteInput(reportId: string | number): string {
    return this.noteInputs()[String(reportId)] || '';
  }

  protected setNoteInput(reportId: string | number, val: string): void {
    this.noteInputs.update(curr => ({ ...curr, [String(reportId)]: val }));
  }

  protected isActingOnReport(reportId: string | number): boolean {
    return Boolean(this.actingReportIds()[String(reportId)]);
  }

  private setActingOnReport(reportId: string | number, active: boolean): void {
    this.actingReportIds.update(curr => ({ ...curr, [String(reportId)]: active }));
  }

  protected async onReplyToReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep) return;
    const note = this.getNoteInput(rep.id).trim();
    if (!note) return;
    await this.runReportAction(rep.id, 'reply', note, true);
  }

  protected async onRecheckReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep) return;
    await this.runReportAction(rep.id, 'recheck', this.getNoteInput(rep.id).trim() || undefined, false);
  }

  protected async onResolveReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep) return;
    await this.runReportAction(rep.id, 'resolve', this.getNoteInput(rep.id).trim() || undefined, true);
  }

  protected async onDismissReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep) return;
    await this.runReportAction(rep.id, 'dismiss', this.getNoteInput(rep.id).trim() || undefined, true);
  }

  protected async onReopenReport(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep) return;
    await this.runReportAction(rep.id, 'reopen', this.getNoteInput(rep.id).trim() || undefined, false);
  }

  private async runReportAction(
    reportId: string | number,
    action: 'reply' | 'recheck' | 'resolve' | 'dismiss' | 'reopen',
    note: string | undefined,
    clearNoteOnSuccess: boolean
  ): Promise<void> {
    this.setActingOnReport(reportId, true);
    const res = await this.authService.actOnModerationReport(reportId, action, note);
    this.setActingOnReport(reportId, false);
    if (clearNoteOnSuccess && res.success) {
      this.setNoteInput(reportId, '');
    }
  }

  protected async onBulkDismissBroken(): Promise<void> {
    if (!this.authService.isAdmin()) return;
    await this.authService.bulkModerationAction('dismiss_all_broken');
  }

  protected async onBulkClearClosed(): Promise<void> {
    if (!this.authService.isAdmin()) return;
    await this.authService.bulkModerationAction('clear_closed');
  }

  protected async onAdminKillSwitch(rep: ModerationReport): Promise<void> {
    if (!this.authService.isAdmin() || !rep?.package_id) return;
    const [author, name] = rep.package_id.split('/');
    if (!author || !name) return;
    const note = this.getNoteInput(rep.id).trim();
    this.setActingOnReport(rep.id, true);
    await this.packageService.moderatePackage(
      { author, name, id: rep.package_id },
      'delist',
      note || `Delisted via Admin Report #${rep.id} (${rep.reason})`,
      rep.id
    );
    this.setActingOnReport(rep.id, false);
    this.setNoteInput(rep.id, '');
  }
}

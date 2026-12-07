import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { PackageService } from '../../core/services/package.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { OverlayFocusDirective } from '../../shared/directives/overlay-focus.directive';
import { LucideShieldCheck, LucideTrash, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-legal-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe,
    OverlayFocusDirective,
    LucideShieldCheck,
    LucideTrash,
    LucideX
  ],
  template: `
    <div
      (click)="packageService.closeLegalModal()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      class="z-50 flex items-center justify-center p-4 overflow-y-auto luanti-modal-backdrop">
      <div
        appOverlayFocus
        (click)="$event.stopPropagation()"
        class="w-full max-w-2xl max-h-[92vh] overflow-y-auto luanti-modal-scroll glass-modal rounded-3xl p-6 sm:p-8 space-y-5 luanti-dialog-panel my-auto text-xs text-slate-300 leading-relaxed focus:outline-none">
        <div class="flex items-center justify-between border-b border-white/10 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
              <svg lucideShieldCheck class="w-5 h-5"></svg>
            </div>
            <div>
              <h2 id="legal-modal-title" class="text-lg font-bold text-white">
                {{ 'footer.legalModalTitle' | translate }}
              </h2>
              <p class="text-xs text-slate-400">{{ 'footer.legalModalSubtitle' | translate }}</p>
            </div>
          </div>
          <button
            type="button"
            (click)="packageService.closeLegalModal()"
            [attr.aria-label]="'modal.close' | translate"
            class="p-2 rounded-xl glass-btn text-slate-200 hover:text-white flex items-center justify-center transition hover:scale-105 active:scale-95 cursor-pointer">
            <svg lucideX class="w-4 h-4 sm:w-5 sm:h-5"></svg>
          </button>
        </div>

        <div class="space-y-4">
          <div class="p-4 rounded-2xl glass-panel space-y-1.5">
            <h3 class="font-bold text-white text-sm">{{ 'footer.legalSec1Title' | translate }}</h3>
            <p class="text-slate-300">{{ 'footer.disclaimer' | translate }}</p>
          </div>

          <div class="p-4 rounded-2xl glass-panel space-y-1.5">
            <h3 class="font-bold text-white text-sm">{{ 'footer.legalSec2Title' | translate }}</h3>
            <p class="text-slate-300">{{ 'footer.legalSafeHarbor' | translate }}</p>
            <p class="text-slate-400 text-[11px] pt-1">
              {{ 'footer.legalSafeHarborAction' | translate }}
              <a
                href="https://github.com/sakel-hub/luanti-hub/issues/new/choose"
                target="_blank"
                rel="noopener noreferrer"
                class="text-sky-400 hover:text-sky-300 underline font-semibold ml-1">
                {{ 'footer.legalTakedownLinkLabel' | translate }}
              </a>
            </p>
          </div>

          <div class="p-4 rounded-2xl glass-panel space-y-1.5">
            <h3 class="font-bold text-white text-sm">{{ 'footer.legalSec3Title' | translate }}</h3>
            <p class="text-slate-300">{{ 'footer.legalPrivacyDetail' | translate }}</p>
          </div>

          <div
            data-testid="legal-security-architecture-section"
            class="p-4 rounded-2xl bg-emerald-950/20 border border-emerald-500/30 space-y-1.5">
            <h3 class="font-bold text-emerald-300 text-sm flex items-center gap-1.5">
              <svg lucideShieldCheck class="w-4 h-4 text-emerald-400 shrink-0"></svg>
              <span>{{ 'footer.legalSec4Title' | translate }}</span>
            </h3>
            <p class="text-slate-200 leading-relaxed">{{ 'footer.legalSecurityDetail' | translate }}</p>
          </div>

          <div
            data-testid="legal-account-deletion-section"
            class="p-4 rounded-2xl bg-rose-950/20 border border-rose-500/30 space-y-2.5">
            <h3 class="font-bold text-rose-300 text-sm flex items-center gap-1.5">
              <svg lucideTrash class="w-4 h-4 text-rose-400 shrink-0"></svg>
              <span>{{ 'footer.accountDeletionTitle' | translate }}</span>
            </h3>
            <p class="text-slate-200 leading-relaxed">{{ 'footer.accountDeletionSteps' | translate }}</p>
            <p class="text-slate-400 text-[11px] leading-relaxed">{{ 'footer.accountDeletionDataSpec' | translate }}</p>
            <div class="pt-1">
              <button
                type="button"
                data-testid="legal-delete-account-btn"
                (click)="openAccountDeletion.emit()"
                class="px-3.5 py-2 rounded-xl glass-btn-rose text-white font-bold text-xs transition inline-flex items-center gap-1.5 cursor-pointer">
                <svg lucideTrash class="w-3.5 h-3.5"></svg>
                <span>{{ 'footer.accountDeletionBtn' | translate }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="flex justify-end pt-2">
          <button
            type="button"
            (click)="packageService.closeLegalModal()"
            class="px-5 py-2 rounded-xl glass-btn-sky text-white font-bold text-xs transition cursor-pointer">
            {{ 'common.close' | translate }}
          </button>
        </div>
      </div>
    </div>
  `
})
export class LegalModalComponent {
  readonly packageService = inject(PackageService);
  readonly openAccountDeletion = output<void>();
}

import { Component, ChangeDetectionStrategy, computed, input, output } from '@angular/core';
import { TooltipDirective } from '../directives/tooltip.directive';
import { LucideArrowUp } from '@lucide/angular';

@Component({
  selector: 'app-back-to-top',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TooltipDirective, LucideArrowUp],
  template: `
    <button
      type="button"
      (click)="onClick($event)"
      [appTooltip]="visible() ? label() : ''"
      [attr.aria-label]="label()"
      [inert]="!visible()"
      [attr.data-testid]="testId()"
      [class]="buttonClasses()">
      <svg lucideArrowUp class="w-4 h-4 text-sky-300 transition-transform duration-200 group-hover:-translate-y-0.5"></svg>
    </button>
  `
})
export class BackToTopComponent {
  readonly visible = input(false);
  readonly position = input<'fixed' | 'absolute'>('fixed');
  readonly offsetBottomClass = input('');
  readonly label = input('Back to top');
  readonly testId = input('back-to-top-btn');

  readonly scrollToTop = output<void>();

  protected readonly buttonClasses = computed(() => {
    const pos = this.position();
    const posClass = pos === 'absolute' ? 'absolute right-4 sm:right-5 z-30' : 'fixed right-4 sm:right-5 z-30';
    const bottomClass =
      this.offsetBottomClass() ||
      (pos === 'absolute'
        ? 'bottom-4 sm:bottom-5'
        : 'bottom-[max(1rem,env(safe-area-inset-bottom,1rem))] sm:bottom-5');
    const stateClass = this.visible()
      ? 'opacity-60 hover:opacity-100 focus-visible:opacity-100 translate-y-0 hover:-translate-y-0.5 active:scale-95 pointer-events-auto cursor-pointer'
      : 'opacity-0 translate-y-2 pointer-events-none';

    return `${posClass} ${bottomClass} ${stateClass} group w-9 h-9 sm:w-10 sm:h-10 rounded-full glass-back-to-top text-slate-200 hover:text-white flex items-center justify-center`;
  });

  protected onClick(event: MouseEvent): void {
    event.stopPropagation();
    if (!this.visible()) return;
    (event.currentTarget as HTMLElement | null)?.blur?.();
    this.scrollToTop.emit();
  }
}

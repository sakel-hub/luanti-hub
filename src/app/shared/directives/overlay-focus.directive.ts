import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/**
 * Restores keyboard focus and hardens overlay dismissal when a modal or drawer opens and closes:
 * - Captures `document.activeElement` on creation as the opener element.
 * - Focuses any `[autofocus]` descendant or the panel container (`tabindex="-1"`)
 *   after the first render frame, without stealing focus if an input inside the
 *   panel already claimed focus.
 * - Guards backdrop clicks so dragging a text selection from inside the panel out
 *   onto the backdrop (`pointerdown`/`mousedown` inside -> `click` on backdrop) never
 *   accidentally dismisses the overlay.
 * - Restores focus to the opener element (`focus({ preventScroll: true })`) on destroy.
 */
@Directive({
  selector: '[appOverlayFocus]'
})
export class OverlayFocusDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly openerElement: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  private pointerStartedInside = false;

  constructor() {
    const panel = this.host.nativeElement;
    if (panel && !panel.hasAttribute('tabindex')) {
      panel.setAttribute('tabindex', '-1');
    }

    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null;
      this.pointerStartedInside = Boolean(target && panel.contains(target));
    };

    const onDocumentClickCapture = (event: MouseEvent) => {
      const wasInside = this.pointerStartedInside;
      this.pointerStartedInside = false;
      if (!wasInside) return;
      const target = event.target as HTMLElement | null;
      const backdrop = panel?.closest<HTMLElement>('.luanti-modal-backdrop, [role="dialog"]');
      if (target && backdrop && target === backdrop && !panel.contains(target)) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('mousedown', onPointerDown, true);
      document.addEventListener('click', onDocumentClickCapture, true);
    }

    afterNextRender(() => {
      if (typeof document === 'undefined') return;
      const el = this.host.nativeElement;
      if (!el || !document.contains(el)) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && el.contains(active) && active !== el) {
        return;
      }
      const autoFocusTarget = el.querySelector<HTMLElement>('[autofocus]');
      const target = autoFocusTarget ?? el;
      try {
        target.focus({ preventScroll: true });
      } catch {
        // Ignore focus errors in detached/headless environments
      }
    });

    this.destroyRef.onDestroy(() => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('mousedown', onPointerDown, true);
        document.removeEventListener('click', onDocumentClickCapture, true);
      }
      if (typeof document === 'undefined') return;
      const opener = this.openerElement;
      if (opener && document.contains(opener) && typeof opener.focus === 'function') {
        try {
          opener.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors in detached/headless environments
        }
      }
    });
  }
}

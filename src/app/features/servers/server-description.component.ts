import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { tokenizeTextWithLinks } from '../../core/domain/server-text.domain';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';

/**
 * Declarative XSS-safe description renderer that turns http(s):// URLs into clickable external links
 * without ever using innerHTML or bypassSecurityTrustHtml.
 */
@Component({
  selector: 'app-server-description',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [TranslatePipe, TooltipDirective],
  template: `
    @if (tokens().length > 0) {
      <p [class]="clamp() ? 'line-clamp-2 text-xs text-slate-300 leading-relaxed break-words' : 'text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-line break-words'">
        @for (tok of tokens(); track $index) {
          @if (tok.type === 'link') {
            <a
              [href]="tok.href"
              target="_blank"
              rel="noopener noreferrer ugc"
              (click)="$event.stopPropagation()"
              [appTooltip]="'modal.externalLinkSecurityTooltip' | translate:{ host: tok.host }"
              class="text-sky-300 hover:text-sky-200 underline decoration-sky-400/50 hover:decoration-sky-300 underline-offset-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-sm break-all">
              {{ tok.value }}
            </a>
          } @else {
            <span>{{ tok.value }}</span>
          }
        }
      </p>
    } @else {
      <p class="text-xs italic text-slate-500">
        {{ 'servers.noDescription' | translate }}
      </p>
    }
  `
})
export class ServerDescriptionComponent {
  readonly text = input.required<string>();
  readonly clamp = input<boolean>(false);

  protected readonly tokens = computed(() => tokenizeTextWithLinks(this.text() || ''));
}

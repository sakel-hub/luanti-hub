import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { LucideGlobe } from '@lucide/angular';
import { TranslationService } from '../../core/i18n/translation.service';
import { ServerRegionCode } from '../../core/models/server.model';
import { TooltipDirective } from '../../shared/directives/tooltip.directive';

const REGION_STYLES: Record<ServerRegionCode, string> = {
  EU: 'bg-sky-500/15 text-sky-200 border-sky-400/35',
  NA: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35',
  AS: 'bg-amber-500/15 text-amber-200 border-amber-400/35',
  SA: 'bg-teal-500/15 text-teal-200 border-teal-400/35',
  OC: 'bg-purple-500/15 text-purple-200 border-purple-400/35',
  AF: 'bg-orange-500/15 text-orange-200 border-orange-400/35',
  UNKNOWN: 'bg-slate-500/15 text-slate-300 border-white/15'
};

const REGION_DOT_COLORS: Record<ServerRegionCode, string> = {
  EU: 'text-sky-400',
  NA: 'text-emerald-400',
  AS: 'text-amber-400',
  SA: 'text-teal-400',
  OC: 'text-purple-400',
  AF: 'text-orange-400',
  UNKNOWN: 'text-slate-400'
};

/**
 * Compact GeoIP continent badge using crisp Lucide Globe vector iconography (no emoji flags).
 * Note: servers.luanti.org provides continent-level GeoIP codes (EU/NA/AS/SA/OC/AF), not country ISO codes.
 */
@Component({
  selector: 'app-server-region-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TooltipDirective, LucideGlobe],
  template: `
    <span
      [class]="badgeClasses()"
      [appTooltip]="tooltipText()"
      [appTooltipTap]="true"
      [attr.aria-label]="tooltipText()"
      class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold font-mono tracking-wide whitespace-nowrap flex-shrink-0 cursor-help select-none">
      <svg lucideGlobe class="w-3 h-3 flex-shrink-0" [class]="iconColor()" aria-hidden="true"></svg>
      <span>{{ displayCode() }}</span>
    </span>
  `
})
export class ServerRegionBadgeComponent {
  private readonly i18n = inject(TranslationService, { optional: true });
  readonly region = input.required<ServerRegionCode>();

  protected readonly displayCode = computed(() =>
    this.region() === 'UNKNOWN' ? '??' : this.region()
  );

  protected readonly badgeClasses = computed(() =>
    REGION_STYLES[this.region()] ?? REGION_STYLES.UNKNOWN
  );

  protected readonly iconColor = computed(() =>
    REGION_DOT_COLORS[this.region()] ?? REGION_DOT_COLORS.UNKNOWN
  );

  protected readonly tooltipText = computed(() => {
    const code = this.region();
    const keyMap: Record<ServerRegionCode, string> = {
      EU: 'servers.regionEU',
      NA: 'servers.regionNA',
      AS: 'servers.regionAS',
      SA: 'servers.regionSA',
      OC: 'servers.regionOC',
      AF: 'servers.regionAF',
      UNKNOWN: 'servers.regionUnknown'
    };
    const label = this.i18n ? this.i18n.t(keyMap[code] as any) : code;
    const hint = this.i18n ? this.i18n.t('servers.geoIpTooltip' as any) : 'GeoIP continent estimate';
    return `${label} — ${hint}`;
  });
}

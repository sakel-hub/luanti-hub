import { Component, ChangeDetectionStrategy, computed, input } from '@angular/core';
import { LuantiPackage, hasComplementaryContentDbSource } from '../../core/models/package.model';
import { isGitProviderId } from '../../core/config/git-providers.config';
import { hasOrganicCodeTag } from '../../core/config/package-utils.config';
import { TooltipDirective } from '../directives/tooltip.directive';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { LucideGitBranch, LucideGlobe, LucideLeaf } from '@lucide/angular';

@Component({
  selector: 'app-package-badges',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    TooltipDirective,
    TranslatePipe,
    LucideGitBranch,
    LucideGlobe,
    LucideLeaf
  ],
  template: `
    <div [class]="compact() ? 'inline-flex items-center gap-1 flex-wrap' : 'flex items-center gap-1.5 flex-wrap'">
      <!-- Optional Top 10 Rank Badge -->
      @if (top10Label()) {
        <span
          data-testid="top10-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="'card.top10BadgeTooltip' | translate"
          [appTooltipTap]="true"
          [class]="badgePillClass('glass-badge-rose font-black uppercase tracking-wider')">
          {{ top10Label() }}
        </span>
      }

      <!-- Category Type Badge (MOD / GAME / TXP) -->
      @if (showType()) {
        <span
          data-testid="type-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="typeTooltipKey() | translate"
          [appTooltipTap]="true"
          [class]="badgePillClass(typeBadgeClass() + ' font-black uppercase tracking-wider')">
          {{ package().type }}
        </span>
      }

      <!-- Decentralized Git Source Badge (Primary LuantiHub Source) -->
      @if (showGit() && isGitSource()) {
        <span
          data-testid="git-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="showGitTooltip() ? ('card.gitSourceTooltip' | translate) : ''"
          [appTooltipTap]="true"
          [class]="badgePillClass('glass-badge-amber font-bold')">
          <svg lucideGitBranch [class]="iconClass('text-amber-300')"></svg>
          <span>Git</span>
        </span>
      }

      <!-- Complementary ContentDB Source Badge -->
      @if (showOfficial() && isOfficialSource()) {
        <span
          data-testid="contentdb-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="'card.contentDbSourceTooltip' | translate"
          [appTooltipTap]="true"
          [class]="badgePillClass('glass-badge-emerald font-bold')">
          <svg lucideGlobe [class]="iconClass('text-emerald-300')"></svg>
          <span>ContentDB</span>
        </span>
      }

      <!-- 100% Organic Code Badge (LuantiHub Custom Badge Tag) -->
      @if (isOrganicCode()) {
        <span
          data-testid="organic-code-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="'card.organicCodeTooltip' | translate"
          [appTooltipTap]="true"
          [attr.aria-label]="'card.organicCodeLabel' | translate"
          [class]="badgePillClass('glass-badge-emerald font-bold')">
          <svg lucideLeaf [class]="iconClass('text-emerald-400')"></svg>
        </span>
      }

      <!-- Featured Badge (Detail Modal) -->
      @if (showFeatured() && package().featured) {
        <span
          data-testid="featured-badge"
          (click)="$event.stopPropagation()"
          [appTooltip]="'card.featuredBadgeTooltip' | translate"
          [appTooltipTap]="true"
          [class]="badgePillClass('glass-badge-sky font-bold')">
          Featured
        </span>
      }

      <ng-content></ng-content>
    </div>
  `
})
export class PackageBadgesComponent {
  readonly package = input.required<LuantiPackage>();
  readonly showType = input(true);
  readonly showFeatured = input(false);
  readonly showGitTooltip = input(true);
  readonly showOfficial = input(true);
  readonly showGit = input(true);
  readonly top10Label = input('');
  readonly compact = input(false);

  protected badgePillClass(variantClasses: string): string {
    return `glass-badge ${variantClasses} cursor-default select-none${this.compact() ? ' glass-badge-compact' : ''}`;
  }

  protected iconClass(colorClass: string): string {
    return `${this.compact() ? 'w-2.5 h-2.5' : 'w-3 h-3'} ${colorClass} flex-shrink-0`;
  }

  protected readonly typeBadgeClass = computed(() => {
    const type = this.package()?.type;
    if (type === 'game') return 'glass-badge-emerald';
    if (type === 'txp') return 'glass-badge-purple';
    return 'glass-badge-sky';
  });

  protected readonly typeTooltipKey = computed(() => {
    const type = this.package()?.type;
    if (type === 'game') return 'card.typeGameTooltip';
    if (type === 'txp') return 'card.typeTxpTooltip';
    return 'card.typeModTooltip';
  });

  protected readonly isOfficialSource = computed(() => hasComplementaryContentDbSource(this.package()));

  protected readonly isGitSource = computed(() => {
    const pkg = this.package();
    return Boolean(
      pkg?.sources?.includes('git') ||
      pkg?.source === 'git' ||
      isGitProviderId(pkg?.provider)
    );
  });

  protected readonly isOrganicCode = computed(() => hasOrganicCodeTag(this.package()));
}

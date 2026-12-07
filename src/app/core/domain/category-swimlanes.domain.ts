import {
  LuantiPackage,
  ThemeIconName,
  isRegisteredGitCommunityPackage
} from '../models/package.model';
import { isApiOrLibraryPackage } from '../config/package-utils.config';

export type CategoryHubContext = 'home' | 'game' | 'mod' | 'txp' | 'git';

export const OFFICIAL_GAME_CATEGORY_TAGS: readonly string[] = [
  'category_survival',
  'category_creative',
  'category_adventure',
  'category_puzzle',
  'category_action',
  'category_multiplayer',
  'category_arcade',
  'category_learning',
  'category_strategy',
  'category_dev_tools'
];

export const OFFICIAL_TXP_RESOLUTION_TAGS: readonly string[] = [
  '16px',
  '32px',
  '64px',
  '128px',
  'less_than_px'
];

export const CATEGORY_HUB_SYNC_TAGS: Readonly<Record<'game' | 'txp' | 'mod', readonly string[]>> = {
  game: OFFICIAL_GAME_CATEGORY_TAGS,
  txp: [...OFFICIAL_TXP_RESOLUTION_TAGS, 'gui', 'hud', 'sound_music'],
  mod: [
    'technology',
    'mobs',
    'mapgen',
    'building',
    'building_mechanics',
    'magic',
    'tools',
    'survival',
    'plants_and_farming',
    'gui',
    'hud',
    'inventory',
    'storage',
    'server_tools',
    'world_tools',
    'library',
    'developer_tools'
  ]
};

export function matchesCategoryHub(
  pkg: Partial<LuantiPackage> | null | undefined,
  category: CategoryHubContext
): boolean {
  if (!pkg) return false;
  if (category === 'home') return true;
  if (category === 'git') return isRegisteredGitCommunityPackage(pkg);
  return pkg.type === category;
}

type CategorySwimlaneRuleMatchMode =
  | 'all-in-category'
  | 'tags-keywords'
  | 'automation'
  | 'developer-tools'
  | 'txp-minetest-game'
  | 'txp-voxelibre'
  | 'git-originals';

export interface CategorySwimlaneRowRule {
  readonly id: string;
  readonly category: Exclude<CategoryHubContext, 'home'>;
  readonly icon: ThemeIconName;
  readonly titleKey: string;
  readonly infoTooltipKey: string;
  readonly placement: 'beforeTop10Today' | 'betweenTop10' | 'afterTop10Week';
  readonly tags: readonly string[];
  readonly keywords?: readonly string[];
  readonly ignoreDependencyPenalty?: boolean;
  readonly matchMode: CategorySwimlaneRuleMatchMode;
  readonly viewAllMode: 'row' | 'tag';
  readonly viewAllTag?: string;
}

const wholeWordRegexCache = new Map<string, RegExp>();

function hasWholeWordKeyword(haystack: string, keyword: string): boolean {
  const clean = keyword.trim().toLowerCase();
  if (!clean || !haystack) return false;
  let re = wholeWordRegexCache.get(clean);
  if (!re) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, 'i');
    wholeWordRegexCache.set(clean, re);
  }
  return re.test(haystack);
}

export function countPackageTagMatches(
  pkg: Partial<LuantiPackage>,
  targetTags: readonly string[]
): number {
  if (targetTags.length === 0) return 0;
  const pkgTags = new Set<string>();
  for (const t of pkg.tags || []) {
    const clean = String(t || '').trim().toLowerCase();
    if (clean) pkgTags.add(clean);
  }
  for (const bt of pkg.badge_tags || []) {
    const clean = String(bt || '').trim().toLowerCase();
    if (clean) pkgTags.add(clean);
  }
  let matches = 0;
  for (const target of targetTags) {
    const lower = target.toLowerCase();
    if (pkgTags.has(lower) || pkgTags.has(lower.replace(/_/g, ' '))) {
      matches++;
    }
  }
  return matches;
}

export function hasAnyTagOrWholeWordKeyword(
  pkg: Partial<LuantiPackage>,
  targetTags: readonly string[],
  keywords: readonly string[] = []
): boolean {
  if (countPackageTagMatches(pkg, targetTags) > 0) return true;
  if (keywords.length === 0) return false;
  const haystack = (
    pkg._searchBlob ||
    `${pkg.title || ''} ${pkg.name || ''} ${pkg.short_desc || ''}`
  ).toLowerCase();
  return keywords.some(kw => hasWholeWordKeyword(haystack, kw));
}

export const CATEGORY_SWIMLANE_ROW_RULES: readonly CategorySwimlaneRowRule[] = [
  // Games Hub (aligned 1:1 with official ContentDB `category_*` Game Categories + Game Jams)
  {
    id: 'game-survival',
    category: 'game',
    icon: 'trees',
    titleKey: 'carousel.gamesSurvival',
    infoTooltipKey: 'carousel.infoGamesSurvival',
    placement: 'beforeTop10Today',
    tags: ['category_survival'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_survival'
  },
  {
    id: 'game-creative',
    category: 'game',
    icon: 'boxes',
    titleKey: 'carousel.gamesSandbox',
    infoTooltipKey: 'carousel.infoGamesSandbox',
    placement: 'betweenTop10',
    tags: ['category_creative'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_creative'
  },
  {
    id: 'game-adventure-rpg',
    category: 'game',
    icon: 'compass',
    titleKey: 'carousel.gamesAdventureRpg',
    infoTooltipKey: 'carousel.infoGamesAdventureRpg',
    placement: 'betweenTop10',
    tags: ['category_adventure'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_adventure'
  },
  {
    id: 'game-puzzle',
    category: 'game',
    icon: 'puzzle',
    titleKey: 'carousel.gamesPuzzle',
    infoTooltipKey: 'carousel.infoGamesPuzzle',
    placement: 'betweenTop10',
    tags: ['category_puzzle'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_puzzle'
  },
  {
    id: 'game-action',
    category: 'game',
    icon: 'swords',
    titleKey: 'carousel.gamesCombat',
    infoTooltipKey: 'carousel.infoGamesCombat',
    placement: 'afterTop10Week',
    tags: ['category_action'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_action'
  },
  {
    id: 'game-multiplayer',
    category: 'game',
    icon: 'users',
    titleKey: 'carousel.gamesMultiplayer',
    infoTooltipKey: 'carousel.infoGamesMultiplayer',
    placement: 'afterTop10Week',
    tags: ['category_multiplayer'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_multiplayer'
  },
  {
    id: 'game-arcade-racing',
    category: 'game',
    icon: 'rocket',
    titleKey: 'carousel.gamesArcadeRacing',
    infoTooltipKey: 'carousel.infoGamesArcadeRacing',
    placement: 'afterTop10Week',
    tags: ['category_arcade'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_arcade'
  },
  {
    id: 'game-learning',
    category: 'game',
    icon: 'graduation-cap',
    titleKey: 'carousel.gamesEducation',
    infoTooltipKey: 'carousel.infoGamesEducation',
    placement: 'afterTop10Week',
    tags: ['category_learning'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_learning'
  },
  {
    id: 'game-strategy',
    category: 'game',
    icon: 'shield',
    titleKey: 'carousel.gamesStrategy',
    infoTooltipKey: 'carousel.infoGamesStrategy',
    placement: 'afterTop10Week',
    tags: ['category_strategy'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_strategy'
  },
  {
    id: 'game-dev-tools',
    category: 'game',
    icon: 'wrench',
    titleKey: 'carousel.gamesDevTools',
    infoTooltipKey: 'carousel.infoGamesDevTools',
    placement: 'afterTop10Week',
    tags: ['category_dev_tools'],
    ignoreDependencyPenalty: true,
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: 'category_dev_tools'
  },
  {
    id: 'game-gamejam',
    category: 'game',
    icon: 'trophy',
    titleKey: 'carousel.gamesGameJam',
    infoTooltipKey: 'carousel.infoGamesGameJam',
    placement: 'afterTop10Week',
    tags: [
      'gamejam',
      'jam_game_2026',
      'jam_game_2025',
      'jam_game_2024',
      'jam_game_2023',
      'jam_game_2022',
      'jam_game_2021',
      'jam_combat_mod',
      'jam_combat_2022'
    ],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },

  // Mods Hub
  {
    id: 'mod-trending',
    category: 'mod',
    icon: 'flame',
    titleKey: 'carousel.modsTrending',
    infoTooltipKey: 'carousel.infoModsTrending',
    placement: 'beforeTop10Today',
    tags: [],
    matchMode: 'all-in-category',
    viewAllMode: 'row'
  },
  {
    id: 'mod-automation',
    category: 'mod',
    icon: 'cpu',
    titleKey: 'carousel.automation',
    infoTooltipKey: 'carousel.infoAutomation',
    placement: 'betweenTop10',
    tags: ['technology', 'transport', 'automation', 'circuits', 'mesecons', 'machinery'],
    matchMode: 'automation',
    viewAllMode: 'row'
  },
  {
    id: 'mod-mobs',
    category: 'mod',
    icon: 'shield',
    titleKey: 'carousel.modsMobs',
    infoTooltipKey: 'carousel.infoModsMobs',
    placement: 'betweenTop10',
    tags: ['mobs', 'pve', 'animals'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-worldgen',
    category: 'mod',
    icon: 'trees',
    titleKey: 'carousel.modsWorldgen',
    infoTooltipKey: 'carousel.infoModsWorldgen',
    placement: 'betweenTop10',
    tags: ['mapgen', 'custom_mapgen', 'environment'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-building',
    category: 'mod',
    icon: 'boxes',
    titleKey: 'carousel.modsBuilding',
    infoTooltipKey: 'carousel.infoModsBuilding',
    placement: 'betweenTop10',
    tags: ['building', 'building_mechanics', 'decorative', 'creative'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-combat-magic',
    category: 'mod',
    icon: 'swords',
    titleKey: 'carousel.modsCombatMagic',
    infoTooltipKey: 'carousel.infoModsCombatMagic',
    placement: 'afterTop10Week',
    tags: ['magic', 'tools', 'pvp', 'shooter', 'combat'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-survival-farming',
    category: 'mod',
    icon: 'compass',
    titleKey: 'carousel.modsSurvivalFarming',
    infoTooltipKey: 'carousel.infoModsSurvivalFarming',
    placement: 'afterTop10Week',
    tags: ['survival', 'plants_and_farming', 'food', 'crafting', 'player_effects'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-ui-inventory',
    category: 'mod',
    icon: 'layers',
    titleKey: 'carousel.modsUiInventory',
    infoTooltipKey: 'carousel.infoModsUiInventory',
    placement: 'afterTop10Week',
    tags: ['gui', 'hud', 'inventory', 'storage'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-server-admin',
    category: 'mod',
    icon: 'users',
    titleKey: 'carousel.modsServerAdmin',
    infoTooltipKey: 'carousel.infoModsServerAdmin',
    placement: 'afterTop10Week',
    tags: ['server_tools', 'world_tools', 'multiplayer', 'chat', 'world_maintenance'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'mod-developer-tools',
    category: 'mod',
    icon: 'wrench',
    titleKey: 'carousel.modsDeveloperTools',
    infoTooltipKey: 'carousel.infoModsDeveloperTools',
    placement: 'afterTop10Week',
    tags: ['library', 'developer_tools', 'api'],
    ignoreDependencyPenalty: true,
    matchMode: 'developer-tools',
    viewAllMode: 'row'
  },

  // Texture Packs Hub
  {
    id: 'txp-pixel-art',
    category: 'txp',
    icon: 'palette',
    titleKey: 'carousel.texturesPixelArt',
    infoTooltipKey: 'carousel.infoTexturesPixelArt',
    placement: 'beforeTop10Today',
    tags: ['16px'],
    matchMode: 'tags-keywords',
    viewAllMode: 'tag',
    viewAllTag: '16px'
  },
  {
    id: 'txp-high-def',
    category: 'txp',
    icon: 'sparkles',
    titleKey: 'carousel.texturesHighDef',
    infoTooltipKey: 'carousel.infoTexturesHighDef',
    placement: 'betweenTop10',
    tags: ['32px', '64px', '128px', '256px', '512px', 'hd', 'realistic', 'pbr'],
    keywords: ['32px', '64px', '128px', '256px', '512px', 'hd', 'realistic', 'pbr', 'bump', 'normal'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'txp-stylized',
    category: 'txp',
    icon: 'wand-sparkles',
    titleKey: 'carousel.texturesStylized',
    infoTooltipKey: 'carousel.infoTexturesStylized',
    placement: 'betweenTop10',
    tags: ['cartoon', 'smooth', 'simple', 'stylized', 'minimal', 'fantasy', 'medieval', 'dark', 'sci-fi'],
    keywords: ['cartoon', 'smooth', 'simple', 'stylized', 'minimal', 'clean', 'pastel', 'fantasy', 'medieval', 'dark', 'sci-fi'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },
  {
    id: 'txp-minetest-game',
    category: 'txp',
    icon: 'gamepad',
    titleKey: 'carousel.texturesMinetestGame',
    infoTooltipKey: 'carousel.infoTexturesMinetestGame',
    placement: 'afterTop10Week',
    tags: [],
    matchMode: 'txp-minetest-game',
    viewAllMode: 'row'
  },
  {
    id: 'txp-voxelibre',
    category: 'txp',
    icon: 'boxes',
    titleKey: 'carousel.texturesVoxelibre',
    infoTooltipKey: 'carousel.infoTexturesVoxelibre',
    placement: 'afterTop10Week',
    tags: [],
    matchMode: 'txp-voxelibre',
    viewAllMode: 'row'
  },
  {
    id: 'txp-gui-audio',
    category: 'txp',
    icon: 'layers',
    titleKey: 'carousel.texturesGuiAudio',
    infoTooltipKey: 'carousel.infoTexturesGuiAudio',
    placement: 'afterTop10Week',
    tags: ['gui', 'hud', 'sound_music', 'environment'],
    matchMode: 'tags-keywords',
    viewAllMode: 'row'
  },

  // Git Community Hub
  {
    id: 'git-originals',
    category: 'git',
    icon: 'git',
    titleKey: 'carousel.gitOriginals',
    infoTooltipKey: 'carousel.infoGitOriginals',
    placement: 'afterTop10Week',
    tags: [],
    matchMode: 'git-originals',
    viewAllMode: 'row'
  }
];

const RULES_BY_ID = new Map<string, CategorySwimlaneRowRule>(
  CATEGORY_SWIMLANE_ROW_RULES.map(rule => [rule.id, rule])
);
const RULES_BY_VIEW_ALL_TAG = new Map<string, CategorySwimlaneRowRule>(
  CATEGORY_SWIMLANE_ROW_RULES.filter(rule => rule.viewAllMode === 'tag' && rule.viewAllTag).map(
    rule => [rule.viewAllTag!.trim().toLowerCase(), rule]
  )
);

export const RECOMMENDED_SWIMLANE_ID = 'recommended';

export function isRecommendedSwimlaneId(rowId: string | null | undefined): boolean {
  return String(rowId || '').trim().toLowerCase() === RECOMMENDED_SWIMLANE_ID;
}

export function getRecommendedTitleKeyForCategory(category: CategoryHubContext): string {
  switch (category) {
    case 'game':
      return 'carousel.gamesRecommended';
    case 'mod':
      return 'carousel.modsRecommended';
    case 'txp':
      return 'carousel.texturesRecommended';
    case 'git':
      return 'carousel.gitRecommended';
    default:
      return 'carousel.recommendedFavorites';
  }
}

export function getCategorySwimlaneRuleById(
  rowId: string | null | undefined
): CategorySwimlaneRowRule | undefined {
  if (!rowId) return undefined;
  return RULES_BY_ID.get(rowId.trim());
}

export function getCategorySwimlaneRuleByViewAllTag(
  tag: string | null | undefined
): CategorySwimlaneRowRule | undefined {
  if (!tag) return undefined;
  return RULES_BY_VIEW_ALL_TAG.get(tag.trim().toLowerCase());
}

export function matchesCategorySwimlaneRule(
  pkg: Partial<LuantiPackage>,
  rule: CategorySwimlaneRowRule,
  doesExplicitlyTargetGame: (pkg: Partial<LuantiPackage>, gameSlug: string) => boolean
): boolean {
  switch (rule.matchMode) {
    case 'all-in-category':
      return true;
    case 'automation': {
      const nameLower = String(pkg.name || '').toLowerCase();
      const titleLower = String(pkg.title || '').toLowerCase();
      return (
        hasAnyTagOrWholeWordKeyword(pkg, rule.tags) ||
        nameLower.includes('mesecon') ||
        nameLower.includes('pipe') ||
        nameLower.includes('tech') ||
        nameLower.includes('worldedit') ||
        titleLower.includes('automation') ||
        titleLower.includes('tech')
      );
    }
    case 'developer-tools':
      return hasAnyTagOrWholeWordKeyword(pkg, rule.tags) || isApiOrLibraryPackage(pkg);
    case 'txp-minetest-game':
      return doesExplicitlyTargetGame(pkg, 'minetest_game');
    case 'txp-voxelibre':
      return (
        doesExplicitlyTargetGame(pkg, 'mineclone2') ||
        doesExplicitlyTargetGame(pkg, 'mineclonia')
      );
    case 'git-originals':
      return !pkg.sources?.includes('official');
    default:
      return hasAnyTagOrWholeWordKeyword(pkg, rule.tags, rule.keywords || []);
  }
}

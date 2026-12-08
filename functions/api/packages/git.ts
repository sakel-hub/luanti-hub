// Ingestion & Static Audit Endpoint for Decentralized Git Repositories (Codeberg, GitLab, GitHub, Gitea)
import { detectJam2026RootParticipationTags } from '../lib/jam-2026';
import {
  verifySessionToken,
  parseCookies,
  checkIsAdmin,
  reconcileAndMergeUserAccount,
  createAuditProofToken,
  verifyAuditProofToken,
  verifyStrictPackageAuthorOwnership,
  verifySameOriginMutation
} from '../auth/lib/session';
import {
  fetchUpstreamJsonCached,
  readEdgeCacheJson,
  writeEdgeCacheJson,
  normalizeRepoKey,
  parseJsonArray,
  invalidateEdgeCacheKeys,
  fetchGitRepoReleasesAndTags,
  buildGitReleasesTagsCacheKey,
  buildGitBranchArchiveUrl,
  rewriteRelativeMarkdownUrls,
  autoResolveBrokenRepoReport,
  parseCdbJsonMetadata,
  type CdbJsonMetadata,
  parseLuantiConf,
  computeConfShortDescription,
  normalizeGitRepoInputUrl,
  extractGitBranchHint,
  fetchGitSmartHttpRefs,
  type GitSmartHttpRefs,
  type DiscoveredGitRelease,
  parseGitRepoTarget,
  MAX_PACKAGE_RELEASES,
  buildProviderRawBaseCandidates,
  detectGitProviderFromUrl,
  isUntrustedTunnelOrPrivateHost,
  ensureExtendedPackageColumns,
  extractEmbeddedVideo,
  ensureModerationColumns,
  formatByteSize,
  fetchAccurateGitZipSize,
  sanitizePublicErrorMessage,
  fetchWithAnubisSupport,
  isGitRepositoryAssetUrl,
  toProxiedGitImageIfNeeded,
  mergeScreenshotsPreferringGit,
  upsertCustomAppTags,
  reconcilePackageCategoryTagMemberships,
  upsertMetadataOptions,
  resolveBadgeTagItemsForCatalog,
  LUANTIHUB_BADGE_TAGS,
  ORGANIC_CODE_TAG,
  parseBadgeTagsArray,
  verifyGitOrgOrRepoMembership,
  buildPackageCacheInvalidationKeys
} from '../lib/upstream';
import {
  type GitProviderId,
  LUA_TUNNEL_C2_PATTERN,
  FALLBACK_ROOT_SCREENSHOT_FILENAMES,
  isRootScreenshotFilename,
  findRootScreenshotEntry
} from '../../../src/app/core/config/git-providers.config';
import { detectSpdxFromLicenseText } from '../../../src/app/core/config/package-utils.config';
import {
  evaluateRepositoryContentSafety,
  type ContentSafetyEvaluation,
  type ContentSafetyInput
} from '../lib/content-safety';

interface Env {
  DB?: any;
  AI?: any;
  SESSION_SECRET?: string;
  ADMIN_USERS?: string;
}

interface RepoEntry {
  name: string;
  type: 'file' | 'dir';
}

export const GIT_SMART_REFS_REFRESH_COOLDOWN_MS = 10_000;
export const GIT_PREFLIGHT_SNAPSHOT_TTL_SECONDS = 300;
const GIT_ROOT_ENTRIES_SHA_TTL_SECONDS = 3600;
const MAX_GIT_AUDIT_COOLDOWN_ENTRIES = 1000;

const gitAuditSmartRefsCooldown = new Map<string, number>();
const gitAuditLastTagsDigest = new Map<string, string>();

/**
 * Resets per-isolate Git Pre-Flight Check cooldown and tag-digest maps (used by test suites).
 */
export function resetGitAuditCachesForTests(): void {
  gitAuditSmartRefsCooldown.clear();
  gitAuditLastTagsDigest.clear();
}

function isFullHexSha(value?: string | null): value is string {
  return typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value.trim());
}

function recordBoundedCooldownEntry<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  if (map.size > MAX_GIT_AUDIT_COOLDOWN_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
}

/**
 * Enforces a per-repository 10s cooldown on live `info/refs` bypasses so rapid button-mashing
 * reuses the cached Git refs while normal edit -> push -> re-check cycles pick up new commits immediately.
 */
function shouldForceRefreshGitSmartRefs(repoCooldownKey: string, nowMs = Date.now()): boolean {
  if (gitAuditSmartRefsCooldown.size >= MAX_GIT_AUDIT_COOLDOWN_ENTRIES) {
    for (const [k, ts] of gitAuditSmartRefsCooldown.entries()) {
      if (nowMs - ts >= GIT_SMART_REFS_REFRESH_COOLDOWN_MS) {
        gitAuditSmartRefsCooldown.delete(k);
      }
    }
  }
  const lastRefreshMs = gitAuditSmartRefsCooldown.get(repoCooldownKey) || 0;
  if (lastRefreshMs > 0 && nowMs - lastRefreshMs < GIT_SMART_REFS_REFRESH_COOLDOWN_MS) {
    return false;
  }
  recordBoundedCooldownEntry(gitAuditSmartRefsCooldown, repoCooldownKey, nowMs);
  return true;
}

function buildGitRootEntriesCacheKey(
  provider: GitProviderId,
  host: string,
  owner: string,
  repo: string,
  commitSha: string
): string {
  return `/__git_root_entries_v1/${provider}/${encodeURIComponent(host.toLowerCase())}/${encodeURIComponent(owner.toLowerCase())}/${encodeURIComponent(repo.toLowerCase())}/${commitSha.toLowerCase()}`;
}

function buildGitPreflightSnapshotKey(
  provider: GitProviderId,
  host: string,
  owner: string,
  repo: string,
  branch: string,
  commitSha: string
): string {
  return `/__git_preflight_sha_v2/${provider}/${encodeURIComponent(host.toLowerCase())}/${encodeURIComponent(owner.toLowerCase())}/${encodeURIComponent(repo.toLowerCase())}/${encodeURIComponent(branch)}/${commitSha.toLowerCase()}`;
}

interface CachedGitCommitAuditSnapshot {
  missingConf: boolean;
  branch: string;
  resolvedCustomRawBase: string;
  rawConfig: string;
  confFileName: string;
  packageType: 'mod' | 'game' | 'txp' | 'modpack';
  rawCdbJsonText: string;
  effectiveLicense: string;
  effectiveMediaLicense: string;
  luaSource: string;
  discoveredRootEntries: RepoEntry[] | null;
  readmeMarkdown: string;
  longDesc: string;
  screenshotUrl: string;
  hasScreenshot: boolean;
  verifiedCdbScreenshots: string[];
  safetyEval: ContentSafetyEvaluation;
  baseDiagnostics: GitAuditDiagnostic[];
}

function cloneAuditDiagnostics(diags: GitAuditDiagnostic[]): GitAuditDiagnostic[] {
  return diags.map((d) => ({ ...d }));
}

function cloneSafetyEvaluation(ev: ContentSafetyEvaluation): ContentSafetyEvaluation {
  return {
    ...ev,
    categories: [...ev.categories],
    matches: ev.matches.map((m) => ({ ...m })),
    autoContentWarnings: [...ev.autoContentWarnings]
  };
}

interface ExtractedConfMetadata {
  parsedConf: Record<string, string>;
  rawName: string;
  rawTitle: string;
  rawFullDesc: string;
  rawDesc: string;
  rawLicense: string;
  rawMediaLicense: string;
  rawDepends: string;
  rawOptDepends: string;
  rawConfTags: string;
  rawMinVersion: string;
  rawMaxVersion?: string;
  supportedGames: string[];
  unsupportedGames: string[];
}

function cleanConfDep(s: string): string {
  return s
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\?$/, '')
    .split(/\s+#/)[0]
    .trim();
}

function extractConfMetadata(rawConfig: string): ExtractedConfMetadata {
  const parsedConf = parseLuantiConf(rawConfig);
  const rawFullDesc = parsedConf['description'] || '';
  const rawDesc = computeConfShortDescription(rawFullDesc) || rawFullDesc;
  const rawDepends = parsedConf['depends'] || '';
  const rawOptDepends = parsedConf['optional_depends'] || '';
  return {
    parsedConf,
    rawName: parsedConf['name'] || '',
    rawTitle: parsedConf['title'] || '',
    rawFullDesc,
    rawDesc,
    rawLicense: parsedConf['license'] || '',
    rawMediaLicense: parsedConf['media_license'] || '',
    rawDepends,
    rawOptDepends,
    rawConfTags: parsedConf['tags'] || parsedConf['categories'] || '',
    rawMinVersion: parsedConf['min_minetest_version'] || '5.0.0',
    rawMaxVersion: parsedConf['max_minetest_version'] || undefined,
    supportedGames: parsedConf['supported_games']
      ? parsedConf['supported_games'].split(',').map(cleanConfDep).filter(Boolean)
      : [],
    unsupportedGames: parsedConf['unsupported_games']
      ? parsedConf['unsupported_games'].split(',').map(cleanConfDep).filter(Boolean)
      : []
  };
}

/** Finds the 1-based line number of a `.conf` key, skipping comments and multiline `"""..."""` blocks. */
function findConfKeyLine(rawConfig: string, targetKey: string): number | undefined {
  const normalizedTarget = targetKey.trim().toLowerCase();
  const lines = rawConfig.split(/\r?\n/);
  let inMultiline = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (inMultiline) {
      if (trimmed.endsWith('"""')) {
        inMultiline = false;
      }
      continue;
    }
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim().toLowerCase();
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    if (key === normalizedTarget) {
      return i + 1;
    }
    if (rawVal.startsWith('"""') && !(rawVal.length >= 6 && rawVal.endsWith('"""'))) {
      inMultiline = true;
    }
  }
  return undefined;
}

/** Resolves technical `name` (games ignore deprecated `game.conf` `name`, using `.cdb.json` or repo slug). */
export function resolvePackageTechnicalName(
  packageType: 'mod' | 'game' | 'txp' | 'modpack',
  confRawName: string,
  cdbName: string | undefined,
  sanitizedDefaultName: string
): string {
  const cleanCdbName = (cdbName || '').trim();
  const cleanConfName = confRawName.trim();
  if (packageType === 'game') {
    return cleanCdbName || sanitizedDefaultName;
  }
  return cleanConfName || cleanCdbName || sanitizedDefaultName;
}

/**
 * Resolves repository releases/tags using cached `/__git_releases_tags_v3/...` whenever
 * Git Smart HTTP tag refs still match, avoiding unauthenticated REST API quota drain on
 * untagged repositories and unchanged release sets.
 */
async function resolveAuditGitReleases(
  repoUrl: string,
  owner: string,
  repo: string,
  rawMinVersion: string,
  repoCooldownKey: string,
  smartRefs: GitSmartHttpRefs | null,
  allowLiveTagRefresh: boolean
): Promise<DiscoveredGitRelease[]> {
  const liveTagsDigest = smartRefs
    ? smartRefs.tags.map((t) => `${t.tagName}:${t.commitSha}`).join('\n')
    : '';

  if (
    smartRefs &&
    (smartRefs.headSha || Object.keys(smartRefs.branches).length > 0) &&
    smartRefs.tags.length === 0
  ) {
    recordBoundedCooldownEntry(gitAuditLastTagsDigest, repoCooldownKey, '');
    return [];
  }

  const target = parseGitRepoTarget(repoUrl, owner, repo);
  if (smartRefs && smartRefs.tags.length > 0 && target) {
    const relCacheKey = buildGitReleasesTagsCacheKey(
      target.host,
      target.owner,
      target.repo,
      rawMinVersion
    );
    const cachedReleases = await readEdgeCacheJson<DiscoveredGitRelease[]>(relCacheKey);

    if (Array.isArray(cachedReleases) && cachedReleases.length > 0) {
      const smartTagMap = new Map(smartRefs.tags.map((t) => [t.tagName, t.commitSha]));
      const cachedByTag = new Map(cachedReleases.map((r) => [r.tag_name, r]));
      const shaMatches = (a?: string, b?: string): boolean => {
        if (!a || !b) return true;
        const la = a.toLowerCase();
        const lb = b.toLowerCase();
        return la === lb || la.startsWith(lb) || lb.startsWith(la);
      };

      const allCachedStillPresent = cachedReleases.every((rel) => {
        if (!smartTagMap.has(rel.tag_name)) return false;
        return shaMatches(smartTagMap.get(rel.tag_name), rel.commit_sha);
      });

      const prevDigest = gitAuditLastTagsDigest.get(repoCooldownKey);
      const matchesLiveTags =
        allCachedStillPresent &&
        (smartRefs.tags.length <= MAX_PACKAGE_RELEASES
          ? cachedReleases.length === smartRefs.tags.length &&
            smartRefs.tags.every((st) => {
              const cachedRel = cachedByTag.get(st.tagName);
              return Boolean(cachedRel && shaMatches(st.commitSha, cachedRel.commit_sha));
            })
          : prevDigest !== undefined
            ? prevDigest === liveTagsDigest
            : Boolean(
                cachedByTag.get(smartRefs.tags[0].tagName) &&
                  shaMatches(
                    smartRefs.tags[0].commitSha,
                    cachedByTag.get(smartRefs.tags[0].tagName)?.commit_sha
                  )
              ));

      if (matchesLiveTags) {
        recordBoundedCooldownEntry(gitAuditLastTagsDigest, repoCooldownKey, liveTagsDigest);
        return cachedReleases.map((r) => ({ ...r }));
      }

      const refreshed = await fetchGitRepoReleasesAndTags(
        repoUrl,
        owner,
        repo,
        rawMinVersion,
        allowLiveTagRefresh
      );
      if (allowLiveTagRefresh || refreshed.length > 0) {
        recordBoundedCooldownEntry(gitAuditLastTagsDigest, repoCooldownKey, liveTagsDigest);
      }
      return refreshed.map((r) => ({ ...r }));
    }
  }

  const releases = await fetchGitRepoReleasesAndTags(repoUrl, owner, repo, rawMinVersion, false);
  if (smartRefs) {
    recordBoundedCooldownEntry(gitAuditLastTagsDigest, repoCooldownKey, liveTagsDigest);
  }
  return releases.map((r) => ({ ...r }));
}

async function fetchRepoRootEntries(
  provider: GitProviderId,
  host: string,
  owner: string,
  repo: string,
  ref: string
): Promise<RepoEntry[] | null> {
  const rootCacheKey = isFullHexSha(ref)
    ? buildGitRootEntriesCacheKey(provider, host, owner, repo, ref)
    : '';
  if (rootCacheKey) {
    const cachedEntries = await readEdgeCacheJson<RepoEntry[]>(rootCacheKey);
    if (Array.isArray(cachedEntries)) {
      return cachedEntries.map((entry) => ({
        name: String(entry.name || ''),
        type: entry.type === 'dir' ? 'dir' : 'file'
      }));
    }
  }

  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'User-Agent': 'LuantiHub/1.0 (+https://luantihub.org)'
  };
  const cacheIfPinned = async (entries: RepoEntry[]): Promise<RepoEntry[]> => {
    if (rootCacheKey) {
      await writeEdgeCacheJson(rootCacheKey, entries, GIT_ROOT_ENTRIES_SHA_TTL_SECONDS);
    }
    return entries;
  };
  try {
    if (provider === 'github') {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?ref=${encodeURIComponent(ref)}`,
        { headers }
      );
      if (!res.ok) return null;
      const items = await res.json();
      if (!Array.isArray(items)) return null;
      return cacheIfPinned(
        items.map((it: any) => ({
          name: String(it.name || ''),
          type: it.type === 'dir' ? 'dir' : 'file'
        }))
      );
    }
    if (provider === 'codeberg' || provider === 'mesehub') {
      const res = await fetchWithAnubisSupport(
        `https://${host}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?ref=${encodeURIComponent(ref)}`,
        { headers }
      );
      if (!res.ok) return null;
      const items = await res.json();
      if (!Array.isArray(items)) return null;
      return cacheIfPinned(
        items.map((it: any) => ({
          name: String(it.name || ''),
          type: it.type === 'dir' || it.type === 'submodule' ? 'dir' : 'file'
        }))
      );
    }
    if (provider === 'gitlab') {
      const projectPath = encodeURIComponent(`${owner}/${repo}`);
      const res = await fetch(
        `https://${host}/api/v4/projects/${projectPath}/repository/tree?ref=${encodeURIComponent(ref)}&per_page=100`,
        { headers }
      );
      if (!res.ok) return null;
      const items = await res.json();
      if (!Array.isArray(items)) return null;
      return cacheIfPinned(
        items.map((it: any) => ({
          name: String(it.name || ''),
          type: it.type === 'tree' || it.type === 'commit' ? 'dir' : 'file'
        }))
      );
    }
    if (provider === 'bitbucket') {
      const res = await fetch(
        `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(owner.toLowerCase())}/${encodeURIComponent(repo.toLowerCase())}/src/${encodeURIComponent(ref)}/?pagelen=100`,
        { headers }
      );
      if (!res.ok) return null;
      const data: any = await res.json();
      const items = Array.isArray(data?.values) ? data.values : null;
      if (!items) return null;
      return cacheIfPinned(
        items.map((it: any) => ({
          name: String(it.path || '').split('/').pop() || '',
          type: it.type === 'commit_directory' ? 'dir' : 'file'
        }))
      );
    }
  } catch {
    return null;
  }
  return null;
}

async function verifyOrgOrRepoMembership(
  provider: GitProviderId,
  host: string,
  owner: string,
  repo: string,
  verifiedHandle: string
): Promise<boolean> {
  return verifyGitOrgOrRepoMembership(
    provider as 'github' | 'codeberg' | 'mesehub' | 'gitlab' | 'bitbucket',
    host,
    owner,
    repo,
    verifiedHandle
  );
}

export interface GitAuditDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'pass';
  file: string;
  line?: number;
  title: string;
  message: string;
  howToFix?: string;
  snippet?: string;
}

const APPROVED_FOSS_LICENSES = new Set([
  'MIT', 'LGPL-2.1', 'LGPL-2.1+', 'LGPL-2.1-ONLY', 'LGPL-2.1-OR-LATER',
  'LGPL-3.0', 'LGPL-3.0+', 'LGPL-3.0-ONLY', 'LGPL-3.0-OR-LATER',
  'GPL-2.0', 'GPL-2.0+', 'GPL-2.0-ONLY', 'GPL-2.0-OR-LATER',
  'GPL-3.0', 'GPL-3.0+', 'GPL-3.0-ONLY', 'GPL-3.0-OR-LATER',
  'AGPL-3.0', 'AGPL-3.0+', 'AGPL-3.0-OR-LATER',
  'APACHE-2.0', 'BSD-2-CLAUSE', 'BSD-3-CLAUSE', 'ISC', 'MPL-2.0',
  'ZLIB', 'CC0', 'CC0-1.0', 'CC-BY-3.0', 'CC-BY-4.0',
  'CC-BY-SA-3.0', 'CC-BY-SA-4.0', 'WTFPL', 'UNLICENSE', '0BSD'
]);

function isApprovedLicense(lic: string): boolean {
  if (!lic) return false;
  const normalized = lic.trim().toUpperCase().replace(/\s+/g, '-');
  if (APPROVED_FOSS_LICENSES.has(normalized)) return true;
  return /^(MIT|LGPL|GPL|AGPL|BSD|APACHE|MPL|ZLIB|CC0|CC-BY|UNLICENSE|WTFPL|ISC)/i.test(lic.trim());
}

/**
 * Strips Lua single-line comments (`--...`), long comments (`--[=*[ ... ]=*]`),
 * short string literals (`"..."`, `'...'`), and multiline long strings (`[=*[ ... ]=*]`)
 * while preserving every newline character (`\n`) so line numbers remain 100% accurate.
 */
function stripLuaCommentsAndStringsPreservingLines(source: string): string {
  const out: string[] = [];
  const len = source.length;
  let i = 0;

  const blankSpanPreservingNewlines = (start: number, end: number): void => {
    for (let k = start; k < end; k++) {
      const ch = source[k];
      out.push(ch === '\n' || ch === '\r' ? ch : ' ');
    }
  };

  while (i < len) {
    // 1. Check for comment (`--`)
    if (source[i] === '-' && source[i + 1] === '-') {
      const longCommentMatch = source.slice(i + 2).match(/^\[(=*)\[/);
      if (longCommentMatch) {
        const closing = `]${longCommentMatch[1]}]`;
        const openEnd = i + 2 + longCommentMatch[0].length;
        const closeIdx = source.indexOf(closing, openEnd);
        const spanEnd = closeIdx !== -1 ? closeIdx + closing.length : len;
        blankSpanPreservingNewlines(i, spanEnd);
        i = spanEnd;
        continue;
      }
      // Single-line comment until newline
      while (i < len && source[i] !== '\n') {
        out.push(source[i] === '\r' ? '\r' : ' ');
        i++;
      }
      continue;
    }

    // 2. Check for Lua multiline long string (`[[ ... ]]` or `[=[ ... ]=]`)
    if (source[i] === '[') {
      const longStrMatch = source.slice(i).match(/^\[(=*)\[/);
      if (longStrMatch) {
        const closing = `]${longStrMatch[1]}]`;
        const openEnd = i + longStrMatch[0].length;
        const closeIdx = source.indexOf(closing, openEnd);
        const spanEnd = closeIdx !== -1 ? closeIdx + closing.length : len;
        out.push('""');
        blankSpanPreservingNewlines(i + 2, spanEnd);
        i = spanEnd;
        continue;
      }
    }

    // 3. Check for short quoted string (`"..."` or `'...'`)
    if (source[i] === '"' || source[i] === "'") {
      const quote = source[i];
      out.push(quote);
      i++;
      while (i < len && source[i] !== quote && source[i] !== '\n') {
        if (source[i] === '\\' && i + 1 < len) {
          out.push('  ');
          i += 2;
        } else {
          out.push(source[i] === '\r' ? '\r' : ' ');
          i++;
        }
      }
      if (i < len && source[i] === quote) {
        out.push(quote);
        i++;
      }
      continue;
    }

    out.push(source[i]);
    i++;
  }

  return out.join('');
}

/**
 * Runs a Luacheck-style static analysis pass on Lua source code (`init.lua`)
 */
export function runLuacheckStaticAudit(luaSource: string, modName: string): GitAuditDiagnostic[] {
  const diagnostics: GitAuditDiagnostic[] = [];
  const cleanedLua = stripLuaCommentsAndStringsPreservingLines(luaSource);
  const lines = cleanedLua.split(/\r?\n/);
  const rawLines = luaSource.split(/\r?\n/);

  let openBlocks = 0;
  let lastOpenLine = 1;
  let hasLuantiEngineApi = false;
  const undeclaredGlobals: Array<{ name: string; line: number }> = [];
  const deprecatedCalls: Array<{ call: string; replacement: string; line: number }> = [];
  const sandboxViolations: Array<{ call: string; line: number }> = [];
  const tunnelEndpoints: Array<{ domain: string; line: number }> = [];

  const allowedGlobals = new Set([
    modName, 'minetest', 'core', 'vector', 'VoxelArea', 'VoxelManip',
    'PerlinNoise', 'PerlinNoiseMap', 'PseudoRandom', 'PcgRandom', 'SecureRandom',
    'ItemStack', 'Settings', 'AreaStore', 'Raycast', 'pairs', 'ipairs',
    'next', 'tonumber', 'tostring', 'type', 'unpack', 'table', 'string',
    'math', 'os', 'io', 'debug', 'bit', 'bit32', 'utf8', 'jit', 'coroutine', 'error', 'assert',
    'pcall', 'xpcall', 'select', 'rawget', 'rawset', 'rawequal', 'setmetatable',
    'getmetatable', 'dofile', 'loadfile', 'require', 'collectgarbage', 'print', '_'
  ]);

  const tunnelC2Pattern = LUA_TUNNEL_C2_PATTERN;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const codeOnly = lines[i];
    const rawLineNoComment = (rawLines[i] || '').replace(/--.*$/, '');

    const tunnelMatch = rawLineNoComment.match(tunnelC2Pattern);
    if (tunnelMatch?.[1]) {
      tunnelEndpoints.push({ domain: tunnelMatch[1].toLowerCase(), line: lineNum });
    }

    if (!codeOnly.trim()) continue;

    // 1. Detect positive Luanti Engine API usage (core.*, minetest.*, vector.*, ItemStack, VoxelArea, etc.)
    if (
      /\b(core|minetest|vector|VoxelArea|VoxelManip|PerlinNoise|PerlinNoiseMap|PseudoRandom|PcgRandom|SecureRandom|ItemStack|Settings|AreaStore|Raycast)\b/.test(
        codeOnly
      )
    ) {
      hasLuantiEngineApi = true;
    }

    // 2. Count block openers vs `end` / `until` (ignoring `.` or `:` field/method accesses like `pos.end`)
    const openers = codeOnly.match(/(?<![.:])\b(function|if|do|repeat)\b/g);
    // Avoid double-counting `while ... do` or `for ... do` (where `do` is the opener)
    if (openers) {
      openBlocks += openers.length;
      lastOpenLine = lineNum;
    }
    const closers = codeOnly.match(/(?<![.:])\b(end|until)\b/g);
    if (closers) {
      openBlocks -= closers.length;
    }

    // 2. Check for dangerous sandbox violations (E901)
    const unsafeMatch = codeOnly.match(
      /\b(os\.execute|io\.popen|os\.remove|debug\.setmetatable|loadstring|package\.loadlib|(?:core|minetest)\.request_insecure_environment)\s*\(/
    );
    if (unsafeMatch) {
      sandboxViolations.push({ call: unsafeMatch[1], line: lineNum });
    }

    // 3. Check for deprecated Minetest/Luanti APIs (W143)
    if (/\bminetest\.env\b/.test(codeOnly)) {
      deprecatedCalls.push({ call: 'minetest.env', replacement: 'core.* (direct global API)', line: lineNum });
    } else if (/\b(set_look_pitch|set_look_yaw)\b/.test(codeOnly)) {
      deprecatedCalls.push({ call: 'player:set_look_pitch/yaw()', replacement: 'player:set_look_vertical() / set_look_horizontal()', line: lineNum });
    }

    // 4. Check for top-level undeclared global variable assignments (Luacheck W111)
    const globalAssign = codeOnly.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*[^=]/);
    if (globalAssign) {
      const varName = globalAssign[1];
      if (!allowedGlobals.has(varName) && varName !== modName) {
        undeclaredGlobals.push({ name: varName, line: lineNum });
      }
    }
  }

  // Emit diagnostics
  if (!hasLuantiEngineApi) {
    diagnostics.push({
      code: 'LUA_NO_ENGINE_API',
      severity: 'error',
      file: 'init.lua',
      line: 1,
      title: 'No Luanti Engine API Usage Detected in init.lua',
      message: 'init.lua does not reference any Luanti engine APIs (e.g. core.*, minetest.*, vector.*, ItemStack, VoxelArea). Unrelated repositories or placeholder Lua scripts cannot be indexed.',
      howToFix: 'Ensure init.lua registers nodes, items, callbacks, or loads mod scripts using Luanti engine APIs (such as core.register_node or core.get_modpath):',
      snippet: `local modname = core.get_current_modname()\nlocal modpath = core.get_modpath(modname)\ncore.log("action", "[" .. modname .. "] Loaded")`
    });
  } else {
    diagnostics.push({
      code: 'LUA_ENGINE_API_OK',
      severity: 'pass',
      file: 'init.lua',
      title: 'Luanti Engine API Signatures Verified',
      message: 'Detected valid Luanti (core.* / minetest.*) engine API references in init.lua.'
    });
  }

  if (openBlocks !== 0) {
    diagnostics.push({
      code: 'LUA_SYNTAX_UNBALANCED (E011)',
      severity: 'error',
      file: 'init.lua',
      line: lastOpenLine,
      title: 'Unbalanced Lua Block Structure in init.lua',
      message: openBlocks > 0
        ? `Found ${openBlocks} unclosed block(s) (missing 'end' keyword near line ${lastOpenLine}).`
        : `Found ${Math.abs(openBlocks)} extra 'end' keyword(s) with no matching opener.`,
      howToFix: 'Ensure every `function`, `if ... then`, `for ... do`, and `while ... do` statement has a matching `end` keyword.',
      snippet: `-- Example fix in init.lua:\ncore.register_on_joinplayer(function(player)\n  -- your logic here\nend)`
    });
  } else {
    diagnostics.push({
      code: 'LUA_SYNTAX_OK',
      severity: 'pass',
      file: 'init.lua',
      title: 'Lua Syntax & Block Balance Verified',
      message: `Scanned ${lines.length} lines in init.lua with balanced block delimiters.`
    });
  }

  for (const v of sandboxViolations) {
    diagnostics.push({
      code: 'LUA_SANDBOX_VIOLATION (E901)',
      severity: 'error',
      file: 'init.lua',
      line: v.line,
      title: `Unsafe Sandbox Call: ${v.call}()`,
      message: `Line ${v.line} calls '${v.call}()', which is blocked by the Luanti mod security sandbox and prohibited on LuantiHub.`,
      howToFix: `Remove '${v.call}()' at init.lua:${v.line} and use safe Luanti engine APIs such as 'core.safe_file_write()' or 'core.get_modpath()'.`,
      snippet: `-- Replace unsafe OS/shell calls with Luanti safe storage:\nlocal storage = core.get_mod_storage()\nstorage:set_string("key", "value")`
    });
  }

  for (const t of tunnelEndpoints) {
    diagnostics.push({
      code: 'LUA_SUSPICIOUS_TUNNEL_ENDPOINT (E902)',
      severity: 'error',
      file: 'init.lua',
      line: t.line,
      title: `Prohibited Ephemeral Tunnel / Callback Endpoint: ${t.domain}`,
      message: `Line ${t.line} references an ephemeral reverse tunnel or callback catcher ('${t.domain}'), which is prohibited on LuantiHub to prevent C2 exfiltration and bait-and-switch payloads.`,
      howToFix: `Remove references to '${t.domain}' at init.lua:${t.line} and use a verified permanent domain if your mod legitimately uses HTTP APIs.`
    });
  }

  if (undeclaredGlobals.length > 0) {
    const first = undeclaredGlobals[0];
    const names = [...new Set(undeclaredGlobals.map(g => g.name))].slice(0, 4).join(', ');
    diagnostics.push({
      code: 'LUA_GLOBAL_LEAK (W111)',
      severity: 'warning',
      file: 'init.lua',
      line: first.line,
      title: `Luacheck W111: Setting Non-Standard Global Variable (${names})`,
      message: `Line ${first.line} assigns global variable '${first.name}' without 'local', which can collide with other Luanti mods.`,
      howToFix: `Prefix '${first.name}' with 'local' at init.lua:${first.line}, or namespace it under your mod table '${modName}.${first.name}'.`,
      snippet: `-- Recommended fix at init.lua:${first.line}:\nlocal ${first.name} = ...\n-- Or export inside your mod namespace:\n${modName} = ${modName} or {}\n${modName}.${first.name} = ...`
    });
  } else {
    diagnostics.push({
      code: 'LUA_GLOBALS_CLEAN',
      severity: 'pass',
      file: 'init.lua',
      title: 'Luacheck W111 Namespace Hygiene Passed',
      message: 'No accidental global variable leaks detected in init.lua.'
    });
  }

  if (deprecatedCalls.length > 0) {
    const first = deprecatedCalls[0];
    diagnostics.push({
      code: 'LUA_DEPRECATED_API (W143)',
      severity: 'warning',
      file: 'init.lua',
      line: first.line,
      title: `Deprecated Engine API: ${first.call}`,
      message: `Line ${first.line} uses legacy API '${first.call}'.`,
      howToFix: `Replace '${first.call}' with '${first.replacement}' for Luanti 5.8+ compatibility.`
    });
  }

  return diagnostics;
}

export async function onRequestPost(context: { request: Request; env: Env }) {
  const csrfBlock = verifySameOriginMutation(context.request);
  if (csrfBlock) return csrfBlock;

  try {
    const cookies = parseCookies(context.request);
    const sessionToken = cookies['lh_session'];
    const loggedInUserId = sessionToken
      ? await verifySessionToken(sessionToken, context.env.SESSION_SECRET)
      : null;

    if (!loggedInUserId) {
      return Response.json(
        {
          success: false,
          canPublish: false,
          error: 'Authentication required. Only signed-in users can audit or submit Git packages.'
        },
        { status: 401 }
      );
    }

    const body = await context.request.json() as {
      repoUrl?: string;
      warrantiesAccepted?: boolean;
      dryRun?: boolean;
      auditToken?: string;
      customConf?: string;
      customLua?: string;
      tags?: string[];
      badge_tags?: string[];
      requestAdminClaim?: boolean;
    };

    const { repoUrl, warrantiesAccepted, dryRun, auditToken, customConf, customLua, tags: userSubmittedTags, badge_tags: userSubmittedBadgeTags, requestAdminClaim } = body;

    if (!repoUrl) {
      return Response.json({ error: 'Git repository HTTPS URL is required.' }, { status: 400 });
    }

    let urlObj: URL;
    try {
      urlObj = new URL(repoUrl.trim());
    } catch {
      return Response.json({
        error: 'Invalid URL format. Please enter a full HTTPS Git URL (e.g., https://codeberg.org/user/mod_name).'
      }, { status: 400 });
    }

    if (urlObj.protocol !== 'https:') {
      return Response.json(
        {
          success: false,
          canPublish: false,
          error: 'Invalid URL protocol. Only HTTPS Git repository URLs (https://) are permitted.'
        },
        { status: 400 }
      );
    }

    if (isUntrustedTunnelOrPrivateHost(repoUrl.trim()) || isUntrustedTunnelOrPrivateHost(urlObj.hostname)) {
      console.warn(
        JSON.stringify({
          event: 'SECURITY_ALERT:GIT_SUBMIT_TUNNEL_BLOCKED',
          userId: loggedInUserId,
          repoUrl: repoUrl.trim().slice(0, 200),
          timestamp: new Date().toISOString()
        })
      );
      return Response.json(
        {
          success: false,
          canPublish: false,
          error:
            'Ephemeral reverse tunnels (such as *.trycloudflare.com, *.ngrok.io) and private/local network addresses are not permitted for package repositories.'
        },
        { status: 400 }
      );
    }

    const branchHint = extractGitBranchHint(repoUrl.trim());
    const canonicalRepoUrl = normalizeGitRepoInputUrl(repoUrl.trim()) || repoUrl.trim();
    const rawPathParts = urlObj.pathname.replace(/^\/|\/$/g, '').split('/').filter(Boolean);
    const detected = detectGitProviderFromUrl(canonicalRepoUrl);
    if (!detected || (rawPathParts.length < 2 && detected.provider !== 'custom')) {
      return Response.json({
        error: 'Repository URL must include both owner and repository name (e.g., https://github.com/owner/repo).'
      }, { status: 400 });
    }

    const host = detected.host;
    const owner = detected.owner;
    const repo = detected.repo;

    // 1. Detect Provider & Candidate Branches / Config Files
    let provider: GitProviderId = detected.provider;
    if (provider === 'custom' && (host.includes('gitea') || host.includes('forgejo'))) {
      provider = 'codeberg';
    }

    let resolvedCustomRawBase = '';
    const buildRawUrl = (branchName: string, filePath: string): string => {
      const cleanPath = filePath.replace(/^\/+/, '');
      if (resolvedCustomRawBase) {
        return cleanPath ? `${resolvedCustomRawBase}/${cleanPath}` : resolvedCustomRawBase;
      }
      if (provider === 'codeberg' || provider === 'mesehub') {
        return `https://${host}/${owner}/${repo}/raw/branch/${branchName}/${cleanPath}`;
      } else if (provider === 'gitlab') {
        return `https://${host}/${owner}/${repo}/-/raw/${branchName}/${cleanPath}`;
      } else if (provider === 'bitbucket') {
        return `https://bitbucket.org/${owner}/${repo}/raw/${branchName}/${cleanPath}`;
      } else if (provider === 'custom') {
        return `${canonicalRepoUrl.replace(/\/+$/, '')}/plain/${cleanPath}`;
      }
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branchName}/${cleanPath}`;
    };

    // Only allow customConf / customLua overrides during dryRun preview;
    // when publishing (dryRun: false), always fetch committed files from the live Git repository.
    const hasInlinePreviewOverride = Boolean(dryRun && (customConf || customLua));
    let rawConfig = dryRun ? (customConf || '') : '';
    let confFileName = 'mod.conf';
    let packageType: 'mod' | 'game' | 'txp' | 'modpack' = 'mod';
    let branch = branchHint || 'main';
    let smartHeadSha = '';

    const repoCooldownKey = `${provider}:${host.toLowerCase()}/${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const forceSmartRefsRefresh = !hasInlinePreviewOverride && shouldForceRefreshGitSmartRefs(repoCooldownKey);
    const smartRefs = await fetchGitSmartHttpRefs(
      canonicalRepoUrl,
      owner,
      repo,
      forceSmartRefsRefresh
    ).catch(() => null);
    if (smartRefs?.headSha) {
      smartHeadSha = smartRefs.headSha;
    }
    if (smartRefs?.defaultBranch && !branchHint) {
      branch = smartRefs.defaultBranch;
    }

    const resolveCommitShaForRef = (refName: string): string => {
      const cleanRef = (refName || '').trim();
      if (!cleanRef) return '';
      if (isFullHexSha(cleanRef)) return cleanRef.toLowerCase();
      if (smartRefs) {
        const branchSha = smartRefs.branches[cleanRef];
        if (isFullHexSha(branchSha)) {
          return branchSha.toLowerCase();
        }
        const matchingTag = smartRefs.tags.find((t) => t.tagName === cleanRef);
        if (matchingTag && isFullHexSha(matchingTag.commitSha)) {
          return matchingTag.commitSha.toLowerCase();
        }
        if (isFullHexSha(smartRefs.headSha) && (!smartRefs.defaultBranch || cleanRef === smartRefs.defaultBranch)) {
          return smartRefs.headSha.toLowerCase();
        }
      }
      if (isFullHexSha(smartHeadSha) && (!smartRefs?.defaultBranch || cleanRef === smartRefs.defaultBranch)) {
        return smartHeadSha.toLowerCase();
      }
      return '';
    };

    const buildAuditRawUrl = (
      branchName: string,
      filePath: string,
      baseOverride = ''
    ): { url: string; fallbackUrl?: string; pinned: boolean } => {
      const cleanPath = filePath.replace(/^\/+/, '');
      const commitSha = resolveCommitShaForRef(branchName);
      const effectiveCustomBase = (baseOverride || resolvedCustomRawBase).replace(/\/+$/, '');

      if (!commitSha) {
        return {
          url: effectiveCustomBase
            ? (cleanPath ? `${effectiveCustomBase}/${cleanPath}` : effectiveCustomBase)
            : buildRawUrl(branchName, filePath),
          pinned: false
        };
      }

      if (effectiveCustomBase) {
        const unpinned = cleanPath ? `${effectiveCustomBase}/${cleanPath}` : effectiveCustomBase;
        if (/\/plain$/i.test(effectiveCustomBase)) {
          return {
            url: cleanPath ? `${unpinned}?id=${commitSha}` : effectiveCustomBase,
            fallbackUrl: unpinned,
            pinned: Boolean(cleanPath)
          };
        }
        if (/\/raw\/branch\/[^/]+$/i.test(effectiveCustomBase)) {
          const pinnedBase = effectiveCustomBase.replace(/\/raw\/branch\/[^/]+$/i, `/raw/commit/${commitSha}`);
          return {
            url: cleanPath ? `${pinnedBase}/${cleanPath}` : pinnedBase,
            fallbackUrl: unpinned,
            pinned: true
          };
        }
        if (/\/-\/raw\/[^/]+$/i.test(effectiveCustomBase)) {
          const pinnedBase = effectiveCustomBase.replace(/\/-\/raw\/[^/]+$/i, `/-/raw/${commitSha}`);
          return {
            url: cleanPath ? `${pinnedBase}/${cleanPath}` : pinnedBase,
            fallbackUrl: unpinned,
            pinned: true
          };
        }
        if (/\/raw\/(?:HEAD|master|main)$/i.test(effectiveCustomBase)) {
          const pinnedBase = effectiveCustomBase.replace(/\/raw\/(?:HEAD|master|main)$/i, `/raw/${commitSha}`);
          return {
            url: cleanPath ? `${pinnedBase}/${cleanPath}` : pinnedBase,
            fallbackUrl: unpinned,
            pinned: true
          };
        }
        if (/\/api\/v1\/repos\/.*\/raw$/i.test(effectiveCustomBase)) {
          return {
            url: cleanPath ? `${unpinned}?ref=${commitSha}` : unpinned,
            fallbackUrl: unpinned,
            pinned: Boolean(cleanPath)
          };
        }
        return { url: unpinned, pinned: false };
      }

      if (provider === 'codeberg' || provider === 'mesehub') {
        return {
          url: `https://${host}/${owner}/${repo}/raw/commit/${commitSha}/${cleanPath}`,
          pinned: true
        };
      }
      if (provider === 'gitlab') {
        return {
          url: `https://${host}/${owner}/${repo}/-/raw/${commitSha}/${cleanPath}`,
          pinned: true
        };
      }
      if (provider === 'bitbucket') {
        return {
          url: `https://bitbucket.org/${owner}/${repo}/raw/${commitSha}/${cleanPath}`,
          pinned: true
        };
      }
      if (provider === 'custom') {
        const unpinned = `${canonicalRepoUrl.replace(/\/+$/, '')}/plain/${cleanPath}`;
        return {
          url: `${unpinned}?id=${commitSha}`,
          fallbackUrl: unpinned,
          pinned: true
        };
      }
      return {
        url: `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${cleanPath}`,
        pinned: true
      };
    };

    const fetchAuditFileResponse = async (
      branchName: string,
      filePath: string,
      init: RequestInit = {},
      baseOverride = ''
    ): Promise<Response> => {
      const { url, fallbackUrl, pinned } = buildAuditRawUrl(branchName, filePath, baseOverride);
      if (pinned) {
        const res = await fetchWithAnubisSupport(url, init);
        if (res.ok || !fallbackUrl) {
          return res;
        }
        return fetchWithAnubisSupport(fallbackUrl, init);
      }
      const mergedHeaders = new Headers(init.headers);
      if (!mergedHeaders.has('Cache-Control')) {
        mergedHeaders.set('Cache-Control', 'no-cache');
      }
      return fetchWithAnubisSupport(url, {
        ...init,
        headers: mergedHeaders
      });
    };

    const preliminaryCommitSha = resolveCommitShaForRef(branch);
    const readSnapshotKey =
      !hasInlinePreviewOverride && isFullHexSha(preliminaryCommitSha)
        ? buildGitPreflightSnapshotKey(provider, host, owner, repo, branch, preliminaryCommitSha)
        : '';
    const cachedSnapshot = readSnapshotKey
      ? await readEdgeCacheJson<CachedGitCommitAuditSnapshot>(readSnapshotKey)
      : null;

    const diagnostics: GitAuditDiagnostic[] = [];
    const sanitizedDefaultName = repo.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'my_mod';

    if (cachedSnapshot?.missingConf) {
      const failedAudit = {
        valid: false,
        passed: false,
        configFound: null,
        luacheckPassed: false,
        licenseValid: false,
        errorsCount: 1,
        warningsCount: 0,
        diagnostics: cloneAuditDiagnostics(cachedSnapshot.baseDiagnostics)
      };
      return Response.json({
        success: false,
        canPublish: false,
        error: 'Validation failed: Missing mod.conf or game.conf in repository root.',
        audit: failedAudit,
        auditReport: failedAudit
      }, { status: 422 });
    }

    let rawCdbJsonText = '';
    let effectiveLicense = 'MIT';
    let effectiveMediaLicense = 'CC-BY-SA-4.0';
    let luaSource = '';
    let discoveredRootEntries: RepoEntry[] | null = null;
    let readmeMarkdown = '';
    let longDesc = '';
    let screenshotUrl = '';
    let hasScreenshot = false;
    let verifiedCdbScreenshots: string[] = [];
    let safetyEval: ContentSafetyEvaluation;

    if (cachedSnapshot) {
      resolvedCustomRawBase = cachedSnapshot.resolvedCustomRawBase;
      rawConfig = cachedSnapshot.rawConfig;
      confFileName = cachedSnapshot.confFileName;
      packageType = cachedSnapshot.packageType;
      branch = cachedSnapshot.branch;
      rawCdbJsonText = cachedSnapshot.rawCdbJsonText;
      effectiveLicense = cachedSnapshot.effectiveLicense;
      effectiveMediaLicense = cachedSnapshot.effectiveMediaLicense;
      luaSource = cachedSnapshot.luaSource;
      discoveredRootEntries = cachedSnapshot.discoveredRootEntries
        ? cachedSnapshot.discoveredRootEntries.map((entry) => ({
            name: String(entry.name || ''),
            type: entry.type === 'dir' ? 'dir' : 'file'
          }))
        : null;
      readmeMarkdown = cachedSnapshot.readmeMarkdown;
      longDesc = cachedSnapshot.longDesc;
      screenshotUrl = cachedSnapshot.screenshotUrl;
      hasScreenshot = cachedSnapshot.hasScreenshot;
      verifiedCdbScreenshots = [...cachedSnapshot.verifiedCdbScreenshots];
      safetyEval = cloneSafetyEvaluation(cachedSnapshot.safetyEval);
      diagnostics.push(...cloneAuditDiagnostics(cachedSnapshot.baseDiagnostics));
    } else {
      if (!rawConfig) {
        const confFiles: Array<{ file: string; type: 'mod' | 'game' | 'txp' | 'modpack' }> = [
          { file: 'mod.conf', type: 'mod' },
          { file: 'game.conf', type: 'game' },
          { file: 'modpack.conf', type: 'modpack' },
          { file: 'texture_pack.conf', type: 'txp' }
        ];

        if (provider === 'custom') {
          const rawBaseCandidates = buildProviderRawBaseCandidates(
            canonicalRepoUrl,
            owner,
            repo,
            branchHint || smartRefs?.defaultBranch
          );
          for (const baseCand of rawBaseCandidates) {
            const cleanBase = baseCand.base.replace(/\/+$/, '');
            for (const cf of confFiles) {
              try {
                const r = await fetchAuditFileResponse(branch, cf.file, {}, cleanBase);
                if (r.ok) {
                  const text = await r.text();
                  if (text && text.trim().length > 0 && !text.trim().startsWith('<!DOCTYPE') && !text.trim().startsWith('<html')) {
                    rawConfig = text;
                    confFileName = cf.file;
                    packageType = cf.type;
                    resolvedCustomRawBase = cleanBase;
                    break;
                  }
                }
              } catch {
                // Try next candidate
              }
            }
            if (rawConfig) break;
          }
        } else {
          const knownBranchNames = smartRefs ? Object.keys(smartRefs.branches) : [];
          const branchCandidates = Array.from(
            new Set(
              [
                branchHint,
                smartRefs?.defaultBranch,
                ...(knownBranchNames.length > 0
                  ? ['main', 'master'].filter((b) => smartRefs?.branches[b] !== undefined)
                  : ['main', 'master'])
              ].filter((b): b is string => Boolean(b))
            )
          );
          for (const cf of confFiles) {
            for (const candBranch of branchCandidates) {
              try {
                const r = await fetchAuditFileResponse(candBranch, cf.file);
                if (r.ok) {
                  const text = await r.text();
                  if (text && text.trim().length > 0 && !text.trim().startsWith('<!DOCTYPE') && !text.trim().startsWith('<html')) {
                    rawConfig = text;
                    confFileName = cf.file;
                    packageType = cf.type;
                    branch = candBranch;
                    break;
                  }
                }
              } catch {
                // Try next candidate
              }
            }
            if (rawConfig) break;
          }
        }
      }

      // Check 1: Configuration File Presence
      if (!rawConfig) {
        diagnostics.push({
          code: 'CONF_MISSING',
          severity: 'error',
          file: 'mod.conf / game.conf',
          title: 'Missing Package Configuration File',
          message: `Could not find mod.conf, game.conf, modpack.conf, or texture_pack.conf on branch '${branch}' in ${owner}/${repo}.`,
          howToFix: `Create 'mod.conf', 'modpack.conf', or 'texture_pack.conf' (requiring technical 'name = ...') or 'game.conf' (requiring 'title = ...' and omitting deprecated 'name') in the root directory of your ${provider} repository and push it to your default branch:`,
          snippet: `# mod.conf / modpack.conf / texture_pack.conf:\nname = ${sanitizedDefaultName}\ntitle = ${repo.replace(/[-_]/g, ' ')}\ndescription = Adds new blocks and mechanics to Luanti.\nmin_minetest_version = 5.0.0\n\n# Or for game.conf (omit deprecated name):\ntitle = ${repo.replace(/[-_]/g, ' ')}\ndescription = Describe what your game adds to Luanti.`
        });

        if (readSnapshotKey) {
          await writeEdgeCacheJson(
            readSnapshotKey,
            {
              missingConf: true,
              branch,
              resolvedCustomRawBase,
              rawConfig: '',
              confFileName,
              packageType,
              rawCdbJsonText: '',
              effectiveLicense: 'MIT',
              effectiveMediaLicense: 'CC-BY-SA-4.0',
              luaSource: '',
              discoveredRootEntries: null,
              readmeMarkdown: '',
              longDesc: '',
              screenshotUrl: 'logo.svg',
              hasScreenshot: false,
              verifiedCdbScreenshots: [],
              safetyEval: {
                holdForAdminReview: false,
                categories: [],
                matches: [],
                autoContentWarnings: [],
                aiChecked: false,
                aiFallbackUsed: false,
                summary: ''
              },
              baseDiagnostics: cloneAuditDiagnostics(diagnostics)
            } satisfies CachedGitCommitAuditSnapshot,
            GIT_PREFLIGHT_SNAPSHOT_TTL_SECONDS
          );
        }

        const failedAudit = {
          valid: false,
          passed: false,
          configFound: null,
          luacheckPassed: false,
          licenseValid: false,
          errorsCount: 1,
          warningsCount: 0,
          diagnostics
        };

        return Response.json({
          success: false,
          canPublish: false,
          error: 'Validation failed: Missing mod.conf or game.conf in repository root.',
          audit: failedAudit,
          auditReport: failedAudit
        }, { status: 422 });
      }

      // 2. Parse Key-Value Metadata from *.conf (including multiline """...""" blocks)
      const confMeta = extractConfMetadata(rawConfig);

      // Optional: Probe `.cdb.json` (Luanti ContentDB repository metadata specification)
      let cdbMeta: CdbJsonMetadata | null = null;
      try {
        const cdbRes = await fetchAuditFileResponse(branch, '.cdb.json');
        if (cdbRes.ok) {
          const cdbText = await cdbRes.text();
          rawCdbJsonText = cdbText;
          cdbMeta = parseCdbJsonMetadata(cdbText);
          if (cdbMeta) {
            diagnostics.push({
              code: 'CDB_JSON_DETECTED',
              severity: 'pass',
              file: '.cdb.json',
              title: 'Luanti .cdb.json Metadata Detected',
              message: `Parsed ContentDB schema from .cdb.json (${[
                cdbMeta.license ? `license: ${cdbMeta.license}` : '',
                cdbMeta.tags.length > 0 ? `${cdbMeta.tags.length} tags` : '',
                cdbMeta.dev_state ? `state: ${cdbMeta.dev_state}` : ''
              ].filter(Boolean).join(', ') || 'extended metadata'}).`
            });
          }
        }
      } catch {
        // Optional .cdb.json not present
      }

      const technicalName = resolvePackageTechnicalName(packageType, confMeta.rawName, cdbMeta?.name, sanitizedDefaultName);

      // Validate technical identifier & deprecated keys (in Luanti/ContentDB, `game.conf` omits `name` and requires `title`).
      if (packageType === 'game') {
        const cleanCdbName = (cdbMeta?.name || '').trim();
        if (cleanCdbName) {
          if (!/^[a-z0-9_]+$/.test(cleanCdbName)) {
            const fixedName = cleanCdbName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
            diagnostics.push({
              code: 'CONF_INVALID_NAME',
              severity: 'error',
              file: '.cdb.json',
              line: 1,
              title: `Invalid Technical Name '${cleanCdbName}' in .cdb.json`,
              message: `Luanti requires technical game identifiers to contain only lowercase letters (a-z), digits (0-9), and underscores (_).`,
              howToFix: `Update "name" in .cdb.json to "${fixedName}":`,
              snippet: `"name": "${fixedName}"`
            });
          } else {
            diagnostics.push({
              code: 'CONF_VALID_NAME',
              severity: 'pass',
              file: '.cdb.json',
              title: `Valid Game Identifier (${cleanCdbName})`,
              message: `.cdb.json declares valid snake_case game identifier '${cleanCdbName}'.`
            });
          }
        } else {
          diagnostics.push({
            code: 'CONF_VALID_NAME',
            severity: 'pass',
            file: confFileName,
            title: `Valid Game Identifier (${technicalName})`,
            message: `Game identifier '${technicalName}' resolved from repository slug (${confFileName} omits deprecated 'name').`
          });
        }

        if (confMeta.rawName) {
          const suggestedTitle =
            confMeta.rawTitle ||
            cdbMeta?.title ||
            (/[A-Z\s-]/.test(confMeta.rawName) ? confMeta.rawName : technicalName.replace(/_/g, ' '));
          diagnostics.push({
            code: 'CONF_DEPRECATED_NAME',
            severity: 'warning',
            file: confFileName,
            line: findConfKeyLine(rawConfig, 'name') || 1,
            title: `Deprecated 'name' Key in ${confFileName}`,
            message: `In Luanti & ContentDB, 'name' in ${confFileName} is deprecated (historically a display title, not the gameid) and triggers ContentDB/CI warnings. Game technical IDs come from .cdb.json ("name") or the folder name.`,
            howToFix: `Remove 'name = ...' from ${confFileName} and declare 'title = ...' instead:`,
            snippet: `title = ${suggestedTitle}`
          });
        }
      } else if (!confMeta.rawName) {
        diagnostics.push({
          code: 'CONF_MISSING_NAME',
          severity: 'error',
          file: confFileName,
          line: 1,
          title: `Missing 'name' Field in ${confFileName}`,
          message: `Your ${confFileName} does not declare a technical 'name = ...' identifier.`,
          howToFix: `Add 'name = ${sanitizedDefaultName}' to ${confFileName}. Technical names must use only lowercase letters, numbers, and underscores.`,
          snippet: `name = ${sanitizedDefaultName}`
        });
      } else if (!/^[a-z0-9_]+$/.test(confMeta.rawName)) {
        const fixedName = confMeta.rawName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        diagnostics.push({
          code: 'CONF_INVALID_NAME',
          severity: 'error',
          file: confFileName,
          line: findConfKeyLine(rawConfig, 'name') || 1,
          title: `Invalid Technical Name '${confMeta.rawName}' in ${confFileName}`,
          message: `Luanti requires technical mod/game names to contain only lowercase letters (a-z), digits (0-9), and underscores (_). Hyphens or uppercase letters cause Luanti to reject loading the mod.`,
          howToFix: `Update 'name' in ${confFileName} to '${fixedName}':`,
          snippet: `name = ${fixedName}`
        });
      } else {
        diagnostics.push({
          code: 'CONF_VALID_NAME',
          severity: 'pass',
          file: confFileName,
          title: `Valid Technical Identifier (${confMeta.rawName})`,
          message: `${confFileName} declares valid technical name '${confMeta.rawName}'.`
        });
      }

      // Validate `title` and `description` (required `title` for game.conf; recommended for mods/modpacks/txps)
      const effectiveRawTitle = confMeta.rawTitle || cdbMeta?.title || '';
      const effectiveRawDesc = confMeta.rawDesc || cdbMeta?.short_description || '';
      if (packageType === 'game' && !effectiveRawTitle) {
        diagnostics.push({
          code: 'CONF_MISSING_TITLE',
          severity: 'error',
          file: confFileName,
          line: 1,
          title: `Missing Required 'title' Field in ${confFileName}`,
          message: `Luanti & ContentDB require ${confFileName} (or .cdb.json) to declare a human-readable 'title = ...'. Do not use deprecated 'name' in ${confFileName}.`,
          howToFix: `Add 'title = ...' (and 'description = ...' if missing) to ${confFileName}:`,
          snippet: `title = ${technicalName.replace(/_/g, ' ')}\ndescription = ${effectiveRawDesc || 'Describe what your game adds to Luanti.'}`
        });
      } else if (!effectiveRawTitle || !effectiveRawDesc) {
        const missingFieldLabel = !effectiveRawTitle && !effectiveRawDesc
          ? "'title' or 'description'"
          : !effectiveRawTitle
            ? "'title'"
            : "'description'";
        diagnostics.push({
          code: 'CONF_METADATA_INCOMPLETE',
          severity: 'warning',
          file: confFileName,
          title: `Recommended ${missingFieldLabel} Missing in ${confFileName}`,
          message: `Adding both 'title' and 'description' in ${confFileName} (or .cdb.json) improves search ranking and in-game Content tab display.`,
          howToFix: `Add descriptive ${missingFieldLabel} lines to ${confFileName}:`,
          snippet: !effectiveRawTitle
            ? `title = ${technicalName.replace(/_/g, ' ')}\ndescription = ${effectiveRawDesc || 'Describe what your package adds to Luanti.'}`
            : `description = Describe what your package adds to Luanti.`
        });
      } else {
        diagnostics.push({
          code: 'CONF_METADATA_OK',
          severity: 'pass',
          file: confMeta.rawTitle && confMeta.rawDesc ? confFileName : '.cdb.json',
          title: 'Title & Description Present',
          message: `Title ("${effectiveRawTitle}") and description verified.`
        });
      }

      // Check 3: Detect SPDX Open-Source License from mod.conf, .cdb.json, or LICENSE / COPYING / README.md
      let detectedLicense = confMeta.rawLicense || cdbMeta?.license || '';
      let detectedLicenseFile = confMeta.rawLicense ? confFileName : (cdbMeta?.license ? '.cdb.json' : 'LICENSE');

      if (!detectedLicense) {
        const licenseCandidates = ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'COPYING', 'COPYING.txt'];
        for (const licFile of licenseCandidates) {
          try {
            const licRes = await fetchAuditFileResponse(branch, licFile);
            if (licRes.ok) {
              const licText = await licRes.text();
              if (licText && !licText.trim().startsWith('<!DOCTYPE')) {
                const spdx = detectSpdxFromLicenseText(licText);
                if (spdx) {
                  detectedLicense = spdx;
                  detectedLicenseFile = licFile;
                  break;
                }
              }
            }
          } catch {
            // Try next candidate
          }
        }
      }

      effectiveLicense = detectedLicense || 'MIT';
      effectiveMediaLicense = confMeta.rawMediaLicense || cdbMeta?.media_license || detectedLicense || 'CC-BY-SA-4.0';

      if ((confMeta.rawLicense || cdbMeta?.license) && !isApprovedLicense(confMeta.rawLicense || cdbMeta?.license || '')) {
        diagnostics.push({
          code: 'LICENSE_INVALID',
          severity: 'error',
          file: detectedLicenseFile,
          title: `Unrecognized or Non-FOSS License: '${confMeta.rawLicense || cdbMeta?.license}'`,
          message: `LuantiHub requires an OSI-approved Open Source or Free Culture SPDX license.`,
          howToFix: `Include a standard open-source LICENSE file (e.g., MIT, LGPL-2.1-only, GPL-3.0-only, Apache-2.0, CC-BY-SA-4.0) in the root of your repository.`
        });
      } else {
        diagnostics.push({
          code: 'LICENSE_VERIFIED',
          severity: 'pass',
          file: detectedLicenseFile,
          title: `Open-Source License Verified (${effectiveLicense})`,
          message: detectedLicense
            ? `Detected ${effectiveLicense} license from ${detectedLicenseFile}.`
            : `Verified open-source distribution under submission warranty (${effectiveLicense} / ${effectiveMediaLicense}).`
        });
      }

      // Check 4: Fetch & Audit `init.lua` (for mods) or Directory Structure (for games / modpacks / texture packs)
      luaSource = dryRun ? (customLua || '') : '';
      if (!luaSource && packageType === 'mod') {
        try {
          const luaRes = await fetchAuditFileResponse(branch, 'init.lua');
          if (luaRes.ok) {
            const text = await luaRes.text();
            if (text && !text.trim().startsWith('<!DOCTYPE')) {
              luaSource = text;
            }
          }
        } catch {
          // Ignore network error
        }
      }

      if (packageType === 'mod') {
        if (!luaSource) {
          diagnostics.push({
            code: 'LUA_ENTRYPOINT_MISSING',
            severity: 'error',
            file: 'init.lua',
            title: 'Missing init.lua Entrypoint',
            message: `Every Luanti mod must contain an 'init.lua' script in its root directory, but none was found on branch '${branch}'.`,
            howToFix: `Create an 'init.lua' file in the root of your repository (next to mod.conf) containing your mod's Lua code.`,
            snippet: `-- init.lua\nlocal modname = core.get_current_modname()\ncore.log("action", "[" .. modname .. "] Loaded successfully!")`
          });
        } else {
          const luaDiags = runLuacheckStaticAudit(luaSource, technicalName);
          diagnostics.push(...luaDiags);
        }
      } else {
        // Verify repository directory structure for game.conf, modpack.conf, or texture_pack.conf
        const rootRef = resolveCommitShaForRef(branch) || branch;
        const rootEntries = await fetchRepoRootEntries(provider, host, owner, repo, rootRef);
        discoveredRootEntries = rootEntries;
        if (rootEntries && rootEntries.length > 0) {
          const hasGitmodules = rootEntries.some(e => e.name.toLowerCase() === '.gitmodules');
          if (packageType === 'game') {
            const hasModsDir = rootEntries.some(e => e.type === 'dir' && e.name.toLowerCase() === 'mods');
            if (!hasModsDir && !hasGitmodules) {
              diagnostics.push({
                code: 'GAME_STRUCTURE_INVALID',
                severity: 'error',
                file: 'mods/',
                title: 'Missing mods/ Directory for Luanti Game',
                message: `Repository declares game.conf, but no 'mods/' directory was found in the root of ${owner}/${repo}.`,
                howToFix: `Create a 'mods/' directory in the root of your game repository containing the game's base mods.`
              });
            } else {
              diagnostics.push({
                code: 'GAME_STRUCTURE_OK',
                severity: 'pass',
                file: 'mods/',
                title: 'Luanti Game Directory Structure Verified',
                message: `Found required 'mods/' directory structure for game package.`
              });
            }
          } else if (packageType === 'modpack') {
            const subDirs = rootEntries.filter(e => e.type === 'dir' && !e.name.startsWith('.'));
            if (subDirs.length === 0 && !hasGitmodules) {
              diagnostics.push({
                code: 'MODPACK_STRUCTURE_INVALID',
                severity: 'error',
                file: confFileName,
                title: 'No Sub-Mod Directories Found in Modpack',
                message: `Repository declares modpack.conf, but contains no mod subdirectories in the root of ${owner}/${repo}.`,
                howToFix: `Place at least one mod subfolder (each with its own mod.conf and init.lua) inside the modpack repository.`
              });
            } else {
              diagnostics.push({
                code: 'MODPACK_STRUCTURE_OK',
                severity: 'pass',
                file: confFileName,
                title: 'Modpack Directory Structure Verified',
                message: `Found ${subDirs.length || 1} sub-directory entry(s) in modpack root.`
              });
            }
          } else if (packageType === 'txp') {
            const hasPngFiles = rootEntries.some(
              e => e.type === 'file' && /\.(png|jpg|tga)$/i.test(e.name) && !isRootScreenshotFilename(e.name)
            );
            const hasAssetSubdirs = rootEntries.some(e => e.type === 'dir' && !e.name.startsWith('.'));
            if (!hasPngFiles && !hasAssetSubdirs) {
              diagnostics.push({
                code: 'TXP_STRUCTURE_INVALID',
                severity: 'error',
                file: confFileName,
                title: 'No Texture Files Found in Texture Pack',
                message: `Repository declares texture_pack.conf, but no .png texture files or texture subdirectories were found in ${owner}/${repo}.`,
                howToFix: `Add your .png node/item texture files to the repository root or texture subdirectories.`
              });
            } else {
              diagnostics.push({
                code: 'TXP_STRUCTURE_OK',
                severity: 'pass',
                file: confFileName,
                title: 'Texture Pack Assets Verified',
                message: 'Detected texture files/directories in repository.'
              });
            }
          }
        }
      }

      // Optional Dependency Syntax Check (only if depends / optional_depends are specified; empty is 100% valid)
      const rawDepList = [
        ...(confMeta.rawDepends ? confMeta.rawDepends.split(',').map(cleanConfDep).filter(Boolean) : []),
        ...(confMeta.rawOptDepends ? confMeta.rawOptDepends.split(',').map(cleanConfDep).filter(Boolean) : [])
      ];
      const invalidDeps = rawDepList.filter(d => !/^[a-z0-9_]+$/.test(d));
      if (invalidDeps.length > 0) {
        diagnostics.push({
          code: 'CONF_INVALID_DEPENDS',
          severity: 'error',
          file: confFileName,
          title: `Invalid Dependency Identifier: '${invalidDeps[0]}'`,
          message: `Luanti dependency names in 'depends' / 'optional_depends' must use only lowercase letters, numbers, and underscores (found '${invalidDeps.join(', ')}').`,
          howToFix: `Ensure all comma-separated mod names in 'depends' and 'optional_depends' are valid snake_case technical mod names.`
        });
      }

      // Check 5: Probe README.md & screenshot.png (pinned by commit SHA when available, while D1 URLs stay branch-based)
      const rawAssetBase = buildRawUrl(branch, '').replace(/\/+$/, '');
      try {
        const readmeRes = await fetchAuditFileResponse(branch, 'README.md');
        if (readmeRes.ok) {
          const md = await readmeRes.text();
          if (md && !md.trim().startsWith('<!DOCTYPE')) {
            readmeMarkdown = rewriteRelativeMarkdownUrls(md.slice(0, 64000), rawAssetBase);
          }
        }
      } catch {
        // Keep shortDesc
      }
      longDesc = readmeMarkdown
        ? readmeMarkdown.slice(0, 12000)
        : (confMeta.rawFullDesc || confMeta.rawDesc || 'Decentralized Luanti community package.');

      const isValidAuditShotResponse = (res: Response | null): boolean => {
        if (!res || (!res.ok && res.status !== 206)) return false;
        const ct = (res.headers?.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
          return false;
        }
        const cl = res.headers?.get('content-length');
        if (cl !== null && cl !== '') {
          const len = Number(cl);
          if (Number.isFinite(len) && len >= 0 && len < 32) {
            return false;
          }
        }
        return true;
      };

      const probeAuditScreenshotFile = async (relPath: string): Promise<boolean> => {
        try {
          const targetMeta = buildAuditRawUrl(branch, relPath);
          const isForgejoApi = targetMeta.url.includes('/api/v1/repos/');
          if (!isForgejoApi) {
            const headRes = await fetchAuditFileResponse(branch, relPath, { method: 'HEAD' }).catch(() => null);
            if (isValidAuditShotResponse(headRes)) {
              return true;
            }
            const headCt = (headRes?.headers?.get('content-type') || '').toLowerCase();
            const shouldRetryGet =
              !headRes ||
              headRes.status === 405 ||
              headRes.status === 403 ||
              headRes.status === 501 ||
              (headRes.ok && headCt.includes('text/html'));
            if (!shouldRetryGet) {
              return false;
            }
          }
          const getRes = await fetchAuditFileResponse(branch, relPath, {
            method: 'GET',
            headers: { Range: 'bytes=0-63' }
          }).catch(() => null);
          return isValidAuditShotResponse(getRes);
        } catch {
          return false;
        }
      };

      let foundScreenshotFile: string | undefined;
      const rootShotEntry = findRootScreenshotEntry(discoveredRootEntries);
      if (rootShotEntry?.name) {
        foundScreenshotFile = rootShotEntry.name;
      }

      if (!foundScreenshotFile && (await probeAuditScreenshotFile('screenshot.png'))) {
        foundScreenshotFile = 'screenshot.png';
      }

      if (!foundScreenshotFile) {
        const fallbackResults = await Promise.all(
          FALLBACK_ROOT_SCREENSHOT_FILENAMES.map(async (fileName) =>
            (await probeAuditScreenshotFile(fileName)) ? fileName : undefined
          )
        );
        foundScreenshotFile = fallbackResults.find((f) => Boolean(f));
      }

      hasScreenshot = Boolean(foundScreenshotFile);
      if (!hasScreenshot || !foundScreenshotFile) {
        screenshotUrl = 'logo.svg';
        diagnostics.push({
          code: 'SCREENSHOT_MISSING',
          severity: 'warning',
          file: 'screenshot.png',
          title: 'Optional screenshot.png Not Found',
          message: 'No screenshot.png (or screenshot.jpg / screenshot.jpeg / screenshot.webp) was found in the repository root. A default voxel icon will be used until you add one.',
          howToFix: 'Add a 16:9 PNG or JPEG image named `screenshot.png` (or `screenshot.jpg`, e.g. 1280×720) to the root of your repository.'
        });
      } else {
        screenshotUrl = toProxiedGitImageIfNeeded(buildRawUrl(branch, foundScreenshotFile));
        diagnostics.push({
          code: 'SCREENSHOT_FOUND',
          severity: 'pass',
          file: foundScreenshotFile,
          title: 'Repository Screenshot Verified',
          message: `Found ${foundScreenshotFile} in repository root.`
        });
      }

      const candidateCdbScreenshots: Array<{ storedUrl: string; relPath: string }> = Array.isArray(cdbMeta?.screenshots)
        ? cdbMeta.screenshots
            .map((s: string) => {
              const clean = String(s || '').trim();
              if (!clean) return { storedUrl: '', relPath: '' };
              if (/^https?:\/\//i.test(clean)) return { storedUrl: clean, relPath: '' };
              const relPath = clean.replace(/^(?:\.\/+|\/+)+/, '');
              return { storedUrl: `${rawAssetBase}/${relPath}`, relPath };
            })
            .filter((item) => Boolean(item.storedUrl))
            .slice(0, 6)
        : [];

      verifiedCdbScreenshots = (
        await Promise.all(
          candidateCdbScreenshots.map(async (item) => {
            try {
              if (item.relPath) {
                return (await probeAuditScreenshotFile(item.relPath))
                  ? toProxiedGitImageIfNeeded(item.storedUrl)
                  : '';
              }
              const isApiUrl = item.storedUrl.includes('/api/v1/repos/');
              const r = isApiUrl
                ? await fetchWithAnubisSupport(item.storedUrl, {
                    method: 'GET',
                    headers: { Range: 'bytes=0-63' }
                  })
                : await fetchWithAnubisSupport(item.storedUrl, { method: 'HEAD' });
              if (isValidAuditShotResponse(r)) {
                return toProxiedGitImageIfNeeded(item.storedUrl);
              }
            } catch {
              // Ignore unreachable screenshot candidate
            }
            return '';
          })
        )
      ).filter(Boolean);

      // Check 5B: Automated Content Safety Audit (Static Layers 1-3 first; Workers AI Layer 4 runs only after verified ownership on !dryRun)
      const preliminaryTitle =
        confMeta.rawTitle ||
        cdbMeta?.title ||
        (packageType === 'game' && confMeta.rawName ? confMeta.rawName : '') ||
        technicalName.replace(/_/g, ' ');
      const preliminaryShortDesc = confMeta.rawDesc || cdbMeta?.short_description || 'Community package for Luanti.';
      const staticSafetyInput: ContentSafetyInput = {
        repoOwner: owner,
        repoName: repo,
        confFileName,
        rawConfig,
        title: preliminaryTitle,
        shortDesc: preliminaryShortDesc,
        cdbJsonText: rawCdbJsonText || undefined,
        readmeMarkdown: readmeMarkdown || undefined,
        luaSource: luaSource || undefined,
        rootFileNames: discoveredRootEntries ? discoveredRootEntries.map(e => e.name) : undefined
      };
      safetyEval = await evaluateRepositoryContentSafety(staticSafetyInput, {
        aiBinding: context.env.AI,
        runAiCheck: false
      });

      if (safetyEval.holdForAdminReview) {
        const firstMatch = safetyEval.matches[0];
        diagnostics.push({
          code: 'CONTENT_SAFETY_HOLD',
          severity: 'warning',
          file: firstMatch?.file || confFileName,
          line: firstMatch?.line,
          title: 'Content Safety Review Required (Queued for Admin Approval)',
          message: `${safetyEval.summary}. If published as-is, this package will be held for administrator review before appearing in the public catalog.`,
          howToFix: 'If this match was unintentional, remove the flagged wording from your repository and re-run Pre-Flight Check. If your package is a legitimate horror/mature mod, you may still click Publish and a moderator will review and approve it.',
          snippet: firstMatch?.snippet
        });
      } else if (safetyEval.autoContentWarnings.length > 0) {
        diagnostics.push({
          code: 'CONTENT_WARNING_AUTO_TAGGED',
          severity: 'warning',
          file: confFileName,
          title: `Content Warning Badge Attached (${safetyEval.autoContentWarnings.join(', ')})`,
          message: `Detected mature thematic terms (${safetyEval.autoContentWarnings.join(', ')}). Package can be published immediately with an automatic Content Warning badge.`
        });
      }

      const resolvedCommitSha = resolveCommitShaForRef(branch);
      const writeSnapshotKey =
        !hasInlinePreviewOverride && isFullHexSha(resolvedCommitSha)
          ? buildGitPreflightSnapshotKey(provider, host, owner, repo, branch, resolvedCommitSha)
          : '';
      if (writeSnapshotKey) {
        await writeEdgeCacheJson(
          writeSnapshotKey,
          {
            missingConf: false,
            branch,
            resolvedCustomRawBase,
            rawConfig,
            confFileName,
            packageType,
            rawCdbJsonText,
            effectiveLicense,
            effectiveMediaLicense,
            luaSource,
            discoveredRootEntries: discoveredRootEntries
              ? discoveredRootEntries.map((entry) => ({ name: entry.name, type: entry.type }))
              : null,
            readmeMarkdown,
            longDesc,
            screenshotUrl,
            hasScreenshot,
            verifiedCdbScreenshots: [...verifiedCdbScreenshots],
            safetyEval: cloneSafetyEvaluation(safetyEval),
            baseDiagnostics: cloneAuditDiagnostics(diagnostics)
          } satisfies CachedGitCommitAuditSnapshot,
          GIT_PREFLIGHT_SNAPSHOT_TTL_SECONDS
        );
      }
    }

    const {
      rawName,
      rawTitle,
      rawDesc,
      rawDepends,
      rawOptDepends,
      rawConfTags,
      rawMinVersion,
      rawMaxVersion,
      supportedGames,
      unsupportedGames
    } = extractConfMetadata(rawConfig);
    const cdbMeta = rawCdbJsonText ? parseCdbJsonMetadata(rawCdbJsonText) : null;
    const technicalName = resolvePackageTechnicalName(packageType, rawName, cdbMeta?.name, sanitizedDefaultName);

    const preliminaryTitle =
      rawTitle ||
      cdbMeta?.title ||
      (packageType === 'game' && rawName ? rawName : '') ||
      technicalName.replace(/_/g, ' ');
    const preliminaryShortDesc = rawDesc || cdbMeta?.short_description || 'Community package for Luanti.';
    const safetyInput: ContentSafetyInput = {
      repoOwner: owner,
      repoName: repo,
      confFileName,
      rawConfig,
      title: preliminaryTitle,
      shortDesc: preliminaryShortDesc,
      cdbJsonText: rawCdbJsonText || undefined,
      readmeMarkdown: readmeMarkdown || undefined,
      luaSource: luaSource || undefined,
      rootFileNames: discoveredRootEntries ? discoveredRootEntries.map(e => e.name) : undefined
    };

    const errorsCount = diagnostics.filter(d => d.severity === 'error').length;
    const warningsCount = diagnostics.filter(d => d.severity === 'warning').length;
    const canPublish = errorsCount === 0;

    const dependencies = rawDepends
      ? rawDepends.split(',').map(cleanConfDep).filter(Boolean)
      : [];
    const optionalDependencies = rawOptDepends
      ? rawOptDepends.split(',').map(cleanConfDep).filter(Boolean)
      : [];

    const confTags = rawConfTags
      ? rawConfTags.split(',').map(s => s.trim().toLowerCase().replace(/[^a-z0-9_/-]/g, '')).filter(Boolean)
      : [];
    const cdbTags = cdbMeta?.tags || [];
    const customTags = Array.isArray(userSubmittedTags)
      ? userSubmittedTags.map(t => String(t).trim().toLowerCase().replace(/[^a-z0-9_/-]/g, '')).filter(Boolean).slice(0, 8)
      : [];

    const title =
      rawTitle ||
      cdbMeta?.title ||
      (packageType === 'game' && rawName ? rawName : '') ||
      technicalName.replace(/_/g, ' ');
    const shortDesc = rawDesc || cdbMeta?.short_description || 'Community package for Luanti.';

    // Check 6: Verify Cryptographic Repository Ownership (prevents posting someone else's Git repository)
    let ownershipVerified = false;
    let isCallerAdmin = false;
    let reconciledUser: any = null;
    let callerIdentities: Array<{ provider: string; username: string; verified: boolean }> = [];
    let verifiedProviderUsername: string | null = null;
    let resolvedUserId: string | null = loggedInUserId;

    if (context.env.DB && loggedInUserId) {
      try {
        reconciledUser = await reconcileAndMergeUserAccount(context.env.DB, loggedInUserId);
        if (reconciledUser?.id) {
          resolvedUserId = String(reconciledUser.id);
        }
        const identitiesRes = await context.env.DB.prepare(
          `SELECT provider, provider_username as username, verified
           FROM user_identities WHERE user_id = ?`
        ).bind(resolvedUserId).all();
        callerIdentities = (identitiesRes.results || []).map((id: any) => ({
          provider: String(id.provider || '').toLowerCase(),
          username: String(id.username || ''),
          verified: Boolean(id.verified)
        }));

        if (checkIsAdmin(reconciledUser, callerIdentities, context.env.ADMIN_USERS)) {
          isCallerAdmin = true;
          ownershipVerified = true;
          verifiedProviderUsername = reconciledUser?.username || owner;
        } else {
          const verifiedForProvider = callerIdentities.filter(id => id.provider === provider && id.verified);
          for (const id of verifiedForProvider) {
            if (id.username.trim().toLowerCase() === owner.trim().toLowerCase()) {
              ownershipVerified = true;
              verifiedProviderUsername = id.username;
              break;
            }
            const isOrgOrRepoMember = await verifyOrgOrRepoMembership(provider, host, owner, repo, id.username);
            if (isOrgOrRepoMember) {
              ownershipVerified = true;
              verifiedProviderUsername = id.username;
              break;
            }
          }
        }
      } catch {
        ownershipVerified = false;
      }
    }

    // Check if this package already exists on ContentDB or in Cloudflare D1 to prevent duplicates
    // and link both ContentDB + Git Community badges onto the single canonical package!
    const submittedRepoKey = normalizeRepoKey(canonicalRepoUrl);
    const callerHasVerifiedHandle = (targetHandle: string): boolean => {
      if (isCallerAdmin) return true;
      const clean = String(targetHandle || '').trim().toLowerCase();
      if (!clean) return false;
      return callerIdentities.some(
        id => id.verified && String(id.username || '').trim().toLowerCase() === clean
      );
    };
    let matchedContentDbPkg: any = null;
    try {
      const bulkCatalog = await fetchUpstreamJsonCached<any[]>('/packages/?fmt=vcs', 600);
      if (Array.isArray(bulkCatalog)) {
        const lowerOwner = owner.toLowerCase();
        const lowerName = technicalName.toLowerCase();
        const lowerTitle = title.trim().toLowerCase();
        const lowerType = String(packageType || 'mod').toLowerCase();
        matchedContentDbPkg = bulkCatalog.find((item: any) => {
          if (!item || !item.author || !item.name) return false;
          const itemAuthor = String(item.author).toLowerCase();
          const itemName = String(item.name).toLowerCase();
          if (itemAuthor === lowerOwner && itemName === lowerName) return true;
          const itemRepoKey = normalizeRepoKey(item.repo || item.repo_url);
          if (submittedRepoKey && itemRepoKey && itemRepoKey === submittedRepoKey) return true;
          const itemTitle = String(item.title || '').trim().toLowerCase();
          if (
            itemName === lowerName &&
            itemTitle &&
            itemTitle === lowerTitle &&
            callerHasVerifiedHandle(itemAuthor)
          ) {
            return true;
          }
          return false;
        }) || null;

        if (!matchedContentDbPkg) {
          const sameNameType = bulkCatalog.filter(
            (item: any) =>
              item &&
              String(item.name || '').toLowerCase() === lowerName &&
              String(item.type || 'mod').toLowerCase() === lowerType
          );
          if (sameNameType.length === 1) {
            const cand = sameNameType[0];
            const candRepoKey = normalizeRepoKey(cand.repo || cand.repo_url);
            if (
              (submittedRepoKey && candRepoKey && candRepoKey === submittedRepoKey) ||
              callerHasVerifiedHandle(cand.author)
            ) {
              matchedContentDbPkg = cand;
            }
          }
        }

        if (
          matchedContentDbPkg?.author &&
          matchedContentDbPkg?.name &&
          (!(Number(matchedContentDbPkg.downloads) > 0) || !Array.isArray(matchedContentDbPkg.screenshots))
        ) {
          const cdbDetail = await fetchUpstreamJsonCached<any>(
            `/packages/${encodeURIComponent(matchedContentDbPkg.author)}/${encodeURIComponent(matchedContentDbPkg.name)}/`,
            600
          ).catch(() => null);
          if (cdbDetail) {
            matchedContentDbPkg = { ...matchedContentDbPkg, ...cdbDetail };
          }
        }
      }
    } catch {
      matchedContentDbPkg = null;
    }

    let existingD1Pkg: any = null;
    if (context.env.DB) {
      try {
        const candidateD1Rows = await context.env.DB.prepare(
          `SELECT * FROM packages WHERE (LOWER(author_name) = LOWER(?) AND LOWER(name) = LOWER(?)) OR (LOWER(name) = LOWER(?) AND LOWER(title) = LOWER(?)) LIMIT 5`
        ).bind(matchedContentDbPkg?.author || owner, technicalName, technicalName, title).all();
        for (const row of candidateD1Rows?.results || []) {
          const rowAuthor = String(row.author_name || '').toLowerCase();
          const rowName = String(row.name || '').toLowerCase();
          const rowRepoKey = normalizeRepoKey(row.repo_url);
          const sameAuthorAndName =
            rowAuthor === (matchedContentDbPkg?.author || owner).toLowerCase() &&
            rowName === technicalName.toLowerCase();
          const sameRepo = Boolean(submittedRepoKey && rowRepoKey && rowRepoKey === submittedRepoKey);
          const callerOwnsExisting =
            isCallerAdmin ||
            (reconciledUser &&
              verifyStrictPackageAuthorOwnership(reconciledUser, callerIdentities, row, row.author_name));
          if (sameAuthorAndName || sameRepo || callerOwnsExisting) {
            existingD1Pkg = row;
            break;
          }
        }
      } catch {
        existingD1Pkg = null;
      }
    }

    // Fast-path: If the caller is the verified ContentDB author of a package whose ContentDB `repo` URL matches this repository
    // (or already owns the D1 package), recognize ownership as verified even for custom/self-hosted or Bitbucket repos!
    if (!ownershipVerified) {
      const matchedCdbRepoKey = normalizeRepoKey(matchedContentDbPkg?.repo || matchedContentDbPkg?.repo_url);
      const hasVerifiedCdbAuthorForRepo = Boolean(
        matchedContentDbPkg?.author &&
        submittedRepoKey &&
        matchedCdbRepoKey === submittedRepoKey &&
        callerIdentities.some(
          id =>
            id.verified &&
            id.provider === 'contentdb' &&
            id.username.trim().toLowerCase() === String(matchedContentDbPkg.author).trim().toLowerCase()
        )
      );
      const ownsExistingD1Record = Boolean(
        existingD1Pkg &&
        reconciledUser &&
        verifyStrictPackageAuthorOwnership(reconciledUser, callerIdentities, existingD1Pkg, existingD1Pkg.author_name)
      );
      if (hasVerifiedCdbAuthorForRepo || ownsExistingD1Record) {
        ownershipVerified = true;
        verifiedProviderUsername = matchedContentDbPkg?.author || existingD1Pkg?.author_name || reconciledUser?.username || owner;
      }
    }

    const pendingAdminClaim = !ownershipVerified && Boolean(resolvedUserId && (provider === 'bitbucket' || provider === 'custom' || requestAdminClaim));

    if (ownershipVerified) {
      diagnostics.push({
        code: 'REPO_OWNERSHIP_VERIFIED',
        severity: 'pass',
        file: `${provider}:${owner}/${repo}`,
        title: `Repository Ownership Verified (${verifiedProviderUsername || owner})`,
        message: `Verified that your ${provider} account owns or maintains ${owner}/${repo}.`
      });
    } else if (pendingAdminClaim) {
      diagnostics.push({
        code: 'REPO_OWNERSHIP_PENDING_ADMIN',
        severity: 'warning',
        file: `${provider}:${owner}/${repo}`,
        title: `Ownership Claim Queued for Moderator Approval (${provider})`,
        message: `Your ownership claim for '${owner}/${repo}' will be reviewed and approved by a moderator before author privileges are granted.`
      });
    } else if (!dryRun) {
      diagnostics.push({
        code: 'REPO_OWNERSHIP_REQUIRED',
        severity: 'error',
        file: `${provider}:${owner}/${repo}`,
        title: `Repository Ownership Verification Required (${provider})`,
        message: `To prevent unauthorized third-party submissions, only the verified owner or maintainer of '${owner}/${repo}' on ${provider} can publish this repository.`,
        howToFix: `Verify your '${owner}' account on ${provider} below using 1-Click OAuth or a read-only Personal Access Token.`
      });
    } else {
      diagnostics.push({
        code: 'REPO_OWNERSHIP_REQUIRED',
        severity: 'warning',
        file: `${provider}:${owner}/${repo}`,
        title: `Verify '${owner}' on ${provider} Before Publishing`,
        message: `Pre-flight checks passed, but publishing requires verifying that you own or maintain '${owner}/${repo}' on ${provider}.`,
        howToFix: `Use the inline ${provider} verification box below (OAuth or read-only Personal Access Token) to unlock publishing.`
      });
    }

    const isAlsoOnContentDb = Boolean(
      matchedContentDbPkg ||
      existingD1Pkg?.provider === 'contentdb' ||
      parseJsonArray(existingD1Pkg?.tags).includes('contentdb')
    );

    const canonicalAuthor = matchedContentDbPkg?.author || existingD1Pkg?.author_name || owner;
    const packageId = `${canonicalAuthor}/${technicalName}`;

    const upstreamTags = Array.isArray(matchedContentDbPkg?.tags)
      ? matchedContentDbPkg.tags.map((t: any) => String(typeof t === 'string' ? t : t?.name || '').toLowerCase()).filter(Boolean)
      : (customTags.length > 0 ? [] : parseJsonArray(existingD1Pkg?.tags));

    const mergedTags = Array.from(
      new Set([
        ...customTags,
        ...confTags,
        ...cdbTags,
        ...upstreamTags,
        ...detectJam2026RootParticipationTags(discoveredRootEntries),
        ...(isAlsoOnContentDb ? ['contentdb'] : []),
        'git',
        provider,
        packageType
      ])
    ).slice(0, 14);

    // Discover Git Tags & Releases first, falling back to default branch only when no tags/releases exist
    const discoveredReleases = await resolveAuditGitReleases(
      repoUrl.trim(),
      owner,
      repo,
      rawMinVersion,
      repoCooldownKey,
      smartRefs,
      forceSmartRefsRefresh
    );
    const branchArchiveUrl = buildGitBranchArchiveUrl(repoUrl.trim(), owner, repo, branch);
    const downloadArchiveUrl = discoveredReleases.length > 0
      ? discoveredReleases[0].download_url
      : branchArchiveUrl;

    const resolvedCdbScreenshots = [
      ...(hasScreenshot && screenshotUrl !== 'logo.svg' ? [screenshotUrl] : []),
      ...verifiedCdbScreenshots
    ];

    const primaryGitScreenshot =
      (hasScreenshot && screenshotUrl !== 'logo.svg' ? screenshotUrl : undefined) ||
      resolvedCdbScreenshots[0];
    const nonGitFallbackThumb =
      matchedContentDbPkg?.thumbnail ||
      (!isGitRepositoryAssetUrl(existingD1Pkg?.thumbnail_url) && existingD1Pkg?.thumbnail_url !== 'logo.svg'
        ? existingD1Pkg?.thumbnail_url
        : undefined);
    const mergedScreenshots = mergeScreenshotsPreferringGit(
      [primaryGitScreenshot, nonGitFallbackThumb],
      resolvedCdbScreenshots,
      parseJsonArray(existingD1Pkg?.screenshots).filter((s: string) => !isGitRepositoryAssetUrl(s)),
      matchedContentDbPkg?.screenshots
    );

    const resolvedThumbnail =
      nonGitFallbackThumb || primaryGitScreenshot || existingD1Pkg?.thumbnail_url || screenshotUrl;
    const resolvedBanner = primaryGitScreenshot
      ? primaryGitScreenshot
      : (mergedScreenshots[0] || resolvedThumbnail);
    const resolvedCdbDownloads = Math.max(
      Number(matchedContentDbPkg?.downloads) || 0,
      Number(existingD1Pkg?.contentdb_downloads) || 0
    );
    const resolvedLhDownloads = Number(existingD1Pkg?.luantihub_downloads) || 0;
    const resolvedDownloads = Math.max(
      resolvedCdbDownloads + resolvedLhDownloads,
      Number(existingD1Pkg?.downloads_count) || 0
    );
    const sources: Array<'official' | 'git'> = isAlsoOnContentDb ? ['official', 'git'] : ['git'];

    const resolvedLongDesc = cdbMeta?.long_description || matchedContentDbPkg?.long_description || longDesc || shortDesc;
    const resolvedVideo = extractEmbeddedVideo(
      cdbMeta?.video_url || matchedContentDbPkg?.video_url || existingD1Pkg?.video_url,
      matchedContentDbPkg?.video_thumbnail_url || existingD1Pkg?.video_thumbnail_url,
      resolvedLongDesc,
      readmeMarkdown
    );
    const resolvedDonateUrl = cdbMeta?.donate_url || matchedContentDbPkg?.donate_url || existingD1Pkg?.donate_url || undefined;
    const resolvedIssueTracker = cdbMeta?.issue_tracker || matchedContentDbPkg?.issue_tracker || existingD1Pkg?.issue_tracker || undefined;
    const resolvedForumUrl = cdbMeta?.forum_url || matchedContentDbPkg?.forum_url || existingD1Pkg?.forum_url || undefined;
    const resolvedTranslationUrl = cdbMeta?.translation_url || matchedContentDbPkg?.translation_url || existingD1Pkg?.translation_url || undefined;
    const resolvedWebsite = cdbMeta?.website || matchedContentDbPkg?.website || undefined;
    const resolvedDevState = cdbMeta?.dev_state || matchedContentDbPkg?.dev_state || existingD1Pkg?.dev_state || undefined;
    const baseWarnings = (cdbMeta?.content_warnings && cdbMeta.content_warnings.length > 0)
      ? cdbMeta.content_warnings
      : parseJsonArray(existingD1Pkg?.content_warnings);
    const resolvedWarnings = Array.from(
      new Set([...baseWarnings, ...safetyEval.autoContentWarnings])
    );
    const resolvedAiDisclosures = (cdbMeta?.ai_disclosures && cdbMeta.ai_disclosures.length > 0)
      ? cdbMeta.ai_disclosures
      : parseJsonArray(existingD1Pkg?.ai_disclosures);

    const resolvedMaxVersion =
      rawMaxVersion || matchedContentDbPkg?.max_minetest_version || existingD1Pkg?.max_minetest_version || undefined;
    const resolvedCommitShaForBranch = resolveCommitShaForRef(branch);
    const latestCommitSha =
      discoveredReleases[0]?.commit_sha ||
      resolvedCommitShaForBranch ||
      smartHeadSha ||
      existingD1Pkg?.latest_commit_sha ||
      null;
    const preservedCreatedAt =
      existingD1Pkg?.created_at || matchedContentDbPkg?.created_at || null;

    const resolvedBadgeTags = Array.isArray(userSubmittedBadgeTags)
      ? parseBadgeTagsArray(userSubmittedBadgeTags)
      : parseBadgeTagsArray(existingD1Pkg?.badge_tags);
    if (mergedTags.includes(ORGANIC_CODE_TAG) && !resolvedBadgeTags.includes(ORGANIC_CODE_TAG)) {
      resolvedBadgeTags.push(ORGANIC_CODE_TAG);
    }

    const packagePayload = {
      id: packageId,
      author: canonicalAuthor,
      author_id: ownershipVerified && resolvedUserId ? resolvedUserId : undefined,
      name: technicalName,
      title: matchedContentDbPkg?.title || title,
      type: packageType,
      short_desc: shortDesc,
      desc: resolvedLongDesc,
      readme: readmeMarkdown || undefined,
      thumbnail: resolvedThumbnail,
      banner: resolvedBanner,
      screenshots: mergedScreenshots.length > 0 ? mergedScreenshots : undefined,
      score: Number(existingD1Pkg?.score) || 0,
      contentdb_downloads: resolvedCdbDownloads,
      luantihub_downloads: resolvedLhDownloads,
      downloads: resolvedDownloads,
      license: effectiveLicense,
      media_license: effectiveMediaLicense,
      repo_url: canonicalRepoUrl,
      website: resolvedWebsite,
      issue_tracker: resolvedIssueTracker,
      forum_url: resolvedForumUrl,
      donate_url: resolvedDonateUrl,
      translation_url: resolvedTranslationUrl,
      video_url: resolvedVideo.video_url,
      video_thumbnail_url: resolvedVideo.video_thumbnail_url,
      dev_state: resolvedDevState,
      content_warnings: resolvedWarnings.length > 0 ? resolvedWarnings : undefined,
      provider,
      default_branch: branch,
      min_minetest_version: rawMinVersion,
      max_minetest_version: resolvedMaxVersion,
      supported_games: supportedGames.length > 0 ? supportedGames : undefined,
      unsupported_games: unsupportedGames.length > 0 ? unsupportedGames : undefined,
      dependencies,
      optional_dependencies: optionalDependencies,
      source: 'git' as const,
      sources,
      tags: mergedTags,
      ...(resolvedBadgeTags.length > 0 ? { badge_tags: resolvedBadgeTags } : {}),
      releases_list: discoveredReleases.length > 0 ? discoveredReleases : [
        {
          id: 1,
          version: branch,
          title: branch,
          tag_name: branch,
          commit_sha: resolvedCommitShaForBranch || smartHeadSha || 'HEAD',
          url: branchArchiveUrl,
          download_url: branchArchiveUrl,
          min_minetest_version: rawMinVersion,
          released_at: new Date().toISOString()
        }
      ]
    };

    const licenseValid = !diagnostics.some(d => d.code === 'LICENSE_INVALID');
    const luacheckPassed = !diagnostics.some(d => d.code.startsWith('LUA_') && d.severity === 'error');
    const canonicalRepoKey = `${provider}:${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const issuedAuditToken =
      canPublish && context.env.SESSION_SECRET
        ? await createAuditProofToken(canonicalRepoKey, context.env.SESSION_SECRET)
        : undefined;

    const auditReport = {
      valid: canPublish,
      passed: canPublish,
      auditToken: issuedAuditToken,
      ownershipVerified,
      pendingAdminClaim,
      requiredProvider: provider,
      repoOwner: owner,
      configFound: confFileName,
      confFile: confFileName,
      licenseValid,
      luacheckPassed,
      contentSafetyHold: safetyEval.holdForAdminReview,
      errorsCount,
      warningsCount,
      branch,
      provider,
      diagnostics,
      metadata: packagePayload,
      packageMeta: packagePayload
    };

    // If blocking technical errors exist, return 422 with the full guided audit report
    if (!canPublish) {
      return Response.json({
        success: false,
        canPublish: false,
        ownershipVerified,
        requiredProvider: provider,
        repoOwner: owner,
        error: `Found ${errorsCount} blocking issue(s) that must be fixed before publishing.`,
        audit: auditReport,
        auditReport
      }, { status: 422 });
    }

    // If dryRun (Pre-Flight Check button in UI), return the passing audit report without writing to D1 yet
    if (dryRun) {
      return Response.json({
        success: true,
        canPublish: true,
        auditToken: issuedAuditToken,
        ownershipVerified,
        pendingAdminClaim,
        requiredProvider: provider,
        repoOwner: owner,
        dryRun: true,
        audit: auditReport,
        auditReport,
        package: packagePayload
      });
    }

    // Require cryptographic proof that Pre-Flight Check was actually executed and passed before publishing
    const hasValidAuditProof = await verifyAuditProofToken(
      auditToken,
      canonicalRepoKey,
      context.env.SESSION_SECRET
    );
    if (!hasValidAuditProof) {
      return Response.json({
        success: false,
        canPublish: false,
        error: 'Pre-flight check required: Please run the Pre-Flight & Luacheck Audit and ensure it passes before publishing.',
        audit: auditReport,
        auditReport
      }, { status: 400 });
    }

    // Enforce verified repository ownership on actual publish (dryRun: false), unless queued for Admin/Moderator claim approval
    if (!ownershipVerified && !pendingAdminClaim) {
      return Response.json({
        success: false,
        canPublish: false,
        ownershipVerified: false,
        requiresOwnershipVerification: true,
        requiredProvider: provider,
        repoOwner: owner,
        error: `Ownership verification required: Only the verified owner or maintainer of '${owner}/${repo}' on ${provider} can publish this repository.`,
        audit: auditReport,
        auditReport
      }, { status: 403 });
    }

    // Prevent overwriting or claiming a package that is already owned by another verified Luanti Hub user
    const existingOwnerId = existingD1Pkg?.author_id ? String(existingD1Pkg.author_id) : '';
    const hasExistingVerifiedOwner = Boolean(existingOwnerId && !existingOwnerId.startsWith('ext_'));
    if (
      hasExistingVerifiedOwner &&
      !isCallerAdmin &&
      existingOwnerId !== String(resolvedUserId || '')
    ) {
      return Response.json({
        success: false,
        canPublish: false,
        ownershipVerified: false,
        requiresOwnershipVerification: true,
        requiredProvider: provider,
        repoOwner: owner,
        error: `Ownership conflict: Package '${packageId}' is already owned by a verified creator on Luanti Hub.`,
        audit: auditReport,
        auditReport
      }, { status: 403 });
    }

    if (!warrantiesAccepted) {
      return Response.json({
        success: false,
        canPublish: true,
        error: 'Please accept the open-source legal warranties before publishing.',
        audit: auditReport,
        auditReport
      }, { status: 400 });
    }

    // If this is an unverified claim request (pendingAdminClaim), queue the moderation claim without mutating existing packages/releases
    if (pendingAdminClaim && !ownershipVerified) {
      if (!resolvedUserId) {
        return Response.json({
          success: false,
          canPublish: false,
          error: 'Authentication is required to submit a package ownership claim.',
          audit: auditReport,
          auditReport
        }, { status: 401 });
      }
      if (context.env.DB) {
        await ensureExtendedPackageColumns(context.env.DB);
        await ensureModerationColumns(context.env.DB);
        // Ensure a placeholder package row exists only if not already in D1 AND not a live ContentDB package
        // (never insert `status = 'flagged'` for an active ContentDB package, which would trigger a 451 Kill-Switch takedown).
        if (!existingD1Pkg && !matchedContentDbPkg) {
          const placeholderAuthorId = `ext_${canonicalAuthor}`;
          await context.env.DB.prepare(`
            INSERT OR IGNORE INTO users (id, username, display_name, avatar_url)
            VALUES (?, ?, ?, ?)
          `).bind(placeholderAuthorId, canonicalAuthor, canonicalAuthor, `https://github.com/${owner}.png`).run().catch(() => {});
          await context.env.DB.prepare(`
            INSERT OR IGNORE INTO packages (
              id, author_id, author_name, name, title, type, short_desc, long_desc,
              repo_url, provider, default_branch, thumbnail_url, banner_url,
              license, media_license, score, status, status_reason, flagged_at
            )
            VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'flagged', '[ADMIN] Pending repository ownership claim approval', CURRENT_TIMESTAMP)
          `).bind(
            packageId,
            canonicalAuthor,
            technicalName,
            packagePayload.title,
            packageType,
            shortDesc,
            resolvedLongDesc,
            repoUrl.trim(),
            provider,
            branch,
            resolvedThumbnail,
            resolvedBanner,
            effectiveLicense,
            effectiveMediaLicense
          ).run().catch(() => {});
        }
        const claimTag = `[CLAIM_PACKAGE:${packageId}:${resolvedUserId}]`;
        const claimDetails =
          `${claimTag} Package ownership claim submitted via Git Pre-Flight Audit (${repoUrl.trim()}). ` +
          `Click Resolve to approve and assign verified author ownership of '${packageId}' to user ${resolvedUserId}, or Dismiss to reject.`;
        const existingClaim = await context.env.DB.prepare(`
          SELECT id FROM moderation_reports
          WHERE LOWER(package_id) = LOWER(?) AND reporter_user_id = ? AND status = 'open' AND details LIKE ?
          LIMIT 1
        `).bind(packageId, resolvedUserId, `%[CLAIM_PACKAGE:%`).first().catch(() => null);
        if (!existingClaim?.id) {
          await context.env.DB.prepare(`
            INSERT INTO moderation_reports (package_id, reporter_user_id, reason, details, status)
            VALUES (?, ?, 'other', ?, 'open')
          `).bind(packageId, resolvedUserId, claimDetails.slice(0, 1000)).run();
        }
      }

      return Response.json({
        success: true,
        canPublish: true,
        pendingModeration: true,
        status: matchedContentDbPkg ? 'active' : 'flagged',
        message: `Your ownership claim for '${packageId}' has been submitted to moderators for verification.`,
        audit: auditReport,
        auditReport,
        package: packagePayload
      });
    }

    // Layer 4 Workers AI Content Safety Check: invoked ONLY after authentication, audit proof, and repository ownership succeed on publish (!dryRun)
    if (ownershipVerified && context.env.AI && !safetyEval.holdForAdminReview) {
      safetyEval = await evaluateRepositoryContentSafety(safetyInput, {
        aiBinding: context.env.AI,
        runAiCheck: true
      });
      if (safetyEval.holdForAdminReview) {
        auditReport.contentSafetyHold = true;
        diagnostics.push({
          code: 'CONTENT_SAFETY_HOLD',
          severity: 'warning',
          file: `${provider}:${owner}/${repo}`,
          title: 'Queued for Moderator Content Review',
          message: safetyEval.summary || 'Automated safety check flagged content for moderator review before public listing.'
        });
        auditReport.warningsCount = diagnostics.filter(d => d.severity === 'warning').length;
      }
      if (safetyEval.autoContentWarnings.length > 0) {
        const mergedWarns = Array.from(new Set([...resolvedWarnings, ...safetyEval.autoContentWarnings]));
        resolvedWarnings.splice(0, resolvedWarnings.length, ...mergedWarns);
        packagePayload.content_warnings = resolvedWarnings.length > 0 ? resolvedWarnings : undefined;
      }
    }

    // 6. Save to Cloudflare D1 (merging onto existing ContentDB record if present to prevent duplicates)
    if (context.env.DB) {
      await ensureExtendedPackageColumns(context.env.DB);
      let authorId: string | null = ownershipVerified && resolvedUserId
        ? resolvedUserId
        : (existingD1Pkg?.author_id || null);

      if (ownershipVerified && resolvedUserId) {
        await context.env.DB.prepare(`
          INSERT OR IGNORE INTO users (id, username, display_name, avatar_url)
          VALUES (?, ?, ?, ?)
        `).bind(resolvedUserId, canonicalAuthor, canonicalAuthor, `https://github.com/${owner}.png`).run().catch(() => null);
      } else if (!authorId) {
        const candidateExtId = `ext_${canonicalAuthor}`;
        const existingUserRow = (await context.env.DB.prepare(
          `SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1`
        ).bind(canonicalAuthor).first().catch(() => null)) as { id?: string } | null;

        if (existingUserRow?.id && String(existingUserRow.id) !== candidateExtId) {
          // Username is already owned by another user account; leave unclaimed (`NULL`) to avoid FK failure or false cross-provider ownership
          authorId = null;
        } else {
          authorId = candidateExtId;
          await context.env.DB.prepare(`
            INSERT OR IGNORE INTO users (id, username, display_name, avatar_url)
            VALUES (?, ?, ?, ?)
          `).bind(candidateExtId, canonicalAuthor, canonicalAuthor, `https://github.com/${owner}.png`).run().catch(() => null);
        }
      }

      const existingReviewAvgRow = await context.env.DB.prepare(
        `SELECT ROUND(AVG(rating), 1) as avg_rating, COUNT(*) as cnt FROM reviews WHERE LOWER(package_id) = LOWER(?)`
      ).bind(packageId).first().catch(() => null);
      const actualReviewScore = (existingReviewAvgRow && Number(existingReviewAvgRow.cnt) > 0 && existingReviewAvgRow.avg_rating != null)
        ? Number(existingReviewAvgRow.avg_rating)
        : 0;
      packagePayload.score = actualReviewScore;

      const initialStatus = safetyEval.holdForAdminReview ? 'flagged' : 'active';
      const initialStatusReason = safetyEval.holdForAdminReview
        ? `[ADMIN] Automated Content Safety Hold: ${safetyEval.summary}`.slice(0, 500)
        : null;

      const explicitReleaseAssetSize = Number(discoveredReleases[0]?.size || 0);
      const sizeEstimate = explicitReleaseAssetSize > 0
        ? {
            downloadSize: explicitReleaseAssetSize,
            fileSize: formatByteSize(explicitReleaseAssetSize) || `${Math.max(1, Math.round(explicitReleaseAssetSize / 1024))} KB`
          }
        : (await fetchAccurateGitZipSize(repoUrl.trim(), canonicalAuthor, technicalName, {
            tag: discoveredReleases[0]?.tag_name || discoveredReleases[0]?.version || null,
            defaultBranch: branch,
            packageType
          }));
      const estDownloadSize = sizeEstimate?.downloadSize || null;
      const estFileSize = sizeEstimate?.fileSize || null;
      if (estDownloadSize) {
        (packagePayload as any).download_size = estDownloadSize;
      }
      if (estFileSize) {
        (packagePayload as any).file_size = estFileSize;
      }

      const rawTopRelIso = String(discoveredReleases[0]?.released_at || '').trim();
      const parsedTopRelMs = rawTopRelIso ? Date.parse(rawTopRelIso) : NaN;
      const verifiedReleaseUpdatedIso =
        Number.isFinite(parsedTopRelMs) &&
        parsedTopRelMs > 0 &&
        parsedTopRelMs <= Date.now() + 5 * 60 * 1000
          ? new Date(parsedTopRelMs).toISOString()
          : null;

      const runPackageUpsert = () => context.env.DB.prepare(`
        INSERT INTO packages (
          id, author_id, author_name, name, title, type, short_desc, long_desc,
          repo_url, provider, default_branch, latest_commit_sha, thumbnail_url, banner_url, screenshots,
          downloads_count, contentdb_downloads, score, license, media_license, tags, badge_tags, dependencies, optional_dependencies,
          min_minetest_version, max_minetest_version, donate_url, translation_url, forum_url, issue_tracker,
          video_url, video_thumbnail_url, dev_state, content_warnings, ai_disclosures, download_size, file_size,
          status, status_reason, flagged_at, metadata_synced_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'flagged' THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP, COALESCE(?, CURRENT_TIMESTAMP))
        ON CONFLICT(id) DO UPDATE SET
          author_id = CASE
            WHEN packages.author_id IS NULL OR packages.author_id LIKE 'ext_%' THEN excluded.author_id
            ELSE packages.author_id
          END,
          title = excluded.title,
          short_desc = excluded.short_desc,
          long_desc = excluded.long_desc,
          repo_url = excluded.repo_url,
          provider = excluded.provider,
          default_branch = excluded.default_branch,
          latest_commit_sha = COALESCE(excluded.latest_commit_sha, packages.latest_commit_sha),
          thumbnail_url = excluded.thumbnail_url,
          banner_url = excluded.banner_url,
          screenshots = COALESCE(excluded.screenshots, packages.screenshots),
          contentdb_downloads = MAX(packages.contentdb_downloads, excluded.contentdb_downloads),
          downloads_count = MAX(packages.downloads_count, excluded.downloads_count),
          score = excluded.score,
          license = CASE
            WHEN COALESCE(packages.license_override, 0) = 1 AND COALESCE(packages.license, '') != '' THEN packages.license
            ELSE excluded.license
          END,
          media_license = CASE
            WHEN COALESCE(packages.license_override, 0) = 1 AND COALESCE(packages.media_license, '') != '' THEN packages.media_license
            ELSE excluded.media_license
          END,
          metadata_synced_at = CURRENT_TIMESTAMP,
          tags = excluded.tags,
          badge_tags = excluded.badge_tags,
          dependencies = excluded.dependencies,
          optional_dependencies = excluded.optional_dependencies,
          min_minetest_version = excluded.min_minetest_version,
          max_minetest_version = COALESCE(excluded.max_minetest_version, packages.max_minetest_version),
          donate_url = COALESCE(excluded.donate_url, packages.donate_url),
          translation_url = COALESCE(excluded.translation_url, packages.translation_url),
          forum_url = COALESCE(excluded.forum_url, packages.forum_url),
          issue_tracker = COALESCE(excluded.issue_tracker, packages.issue_tracker),
          video_url = COALESCE(excluded.video_url, packages.video_url),
          video_thumbnail_url = COALESCE(excluded.video_thumbnail_url, packages.video_thumbnail_url),
          dev_state = COALESCE(excluded.dev_state, packages.dev_state),
          content_warnings = COALESCE(excluded.content_warnings, packages.content_warnings),
          ai_disclosures = COALESCE(excluded.ai_disclosures, packages.ai_disclosures),
          download_size = COALESCE(excluded.download_size, packages.download_size),
          file_size = COALESCE(excluded.file_size, packages.file_size),
          status = CASE
            WHEN excluded.status = 'flagged' THEN 'flagged'
            WHEN packages.status_reason LIKE '[ADMIN]%' THEN packages.status
            ELSE 'active'
          END,
          status_reason = CASE
            WHEN excluded.status = 'flagged' THEN excluded.status_reason
            WHEN packages.status_reason LIKE '[ADMIN]%' THEN packages.status_reason
            ELSE NULL
          END,
          flagged_at = CASE
            WHEN excluded.status = 'flagged' THEN CURRENT_TIMESTAMP
            WHEN packages.status_reason LIKE '[ADMIN]%' THEN packages.flagged_at
            ELSE NULL
          END,
          updated_at = CASE
            WHEN ? IS NOT NULL AND (packages.updated_at IS NULL OR datetime(?) > datetime(packages.updated_at)) THEN ?
            ELSE packages.updated_at
          END
      `).bind(
        packageId,
        authorId,
        canonicalAuthor,
        technicalName,
        packagePayload.title,
        packageType,
        shortDesc,
        resolvedLongDesc,
        canonicalRepoUrl,
        provider,
        branch,
        latestCommitSha,
        resolvedThumbnail,
        resolvedBanner,
        mergedScreenshots.length > 0 ? JSON.stringify(mergedScreenshots) : null,
        resolvedDownloads,
        resolvedCdbDownloads,
        actualReviewScore,
        effectiveLicense,
        effectiveMediaLicense,
        JSON.stringify(mergedTags),
        JSON.stringify(resolvedBadgeTags),
        JSON.stringify(dependencies),
        JSON.stringify(optionalDependencies),
        rawMinVersion,
        resolvedMaxVersion || null,
        resolvedDonateUrl || null,
        resolvedTranslationUrl || null,
        resolvedForumUrl || null,
        resolvedIssueTracker || null,
        resolvedVideo.video_url || null,
        resolvedVideo.video_thumbnail_url || null,
        resolvedDevState || null,
        resolvedWarnings.length > 0 ? JSON.stringify(resolvedWarnings) : null,
        resolvedAiDisclosures.length > 0 ? JSON.stringify(resolvedAiDisclosures) : null,
        estDownloadSize,
        estFileSize,
        initialStatus,
        initialStatusReason,
        initialStatus,
        preservedCreatedAt,
        verifiedReleaseUpdatedIso,
        verifiedReleaseUpdatedIso,
        verifiedReleaseUpdatedIso
      ).run();

      let columnsRetried = false;
      let fkRetried = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await runPackageUpsert();
          break;
        } catch (upsertErr: any) {
          const errMsg = String(upsertErr?.message || '');
          if (!columnsRetried && /has no column named|no such column/i.test(errMsg)) {
            columnsRetried = true;
            await ensureExtendedPackageColumns(context.env.DB, true);
            continue;
          }
          if (!fkRetried && /FOREIGN KEY constraint failed/i.test(errMsg) && !(ownershipVerified && resolvedUserId)) {
            fkRetried = true;
            authorId = null;
            continue;
          }
          throw upsertErr;
        }
      }

      if (mergedTags.length > 0) {
        await upsertCustomAppTags(context.env.DB, mergedTags, 'custom');
        await reconcilePackageCategoryTagMemberships(
          context.env.DB,
          packageId,
          packageType,
          mergedTags
        ).catch(() => {});
      }

      if (resolvedBadgeTags.length > 0) {
        const badgeCatalogTagItems = resolveBadgeTagItemsForCatalog(resolvedBadgeTags);
        const knownBadgeByLower = new Map(
          LUANTIHUB_BADGE_TAGS.map((b) => [b.name.toLowerCase(), b])
        );
        await Promise.all([
          upsertMetadataOptions(
            context.env.DB,
            'badge_tags',
            badgeCatalogTagItems.map((item, idx) => {
              const known = knownBadgeByLower.get(item.name.toLowerCase());
              return {
                name: item.name,
                title: known?.title || item.title,
                description: known?.tooltip,
                icon: known?.icon,
                sort_order: idx
              };
            }),
            'luantihub'
          ),
          upsertCustomAppTags(context.env.DB, badgeCatalogTagItems, 'luantihub')
        ]);
      }

      const releaseBatchStmts: any[] = [
        context.env.DB.prepare(`DELETE FROM releases WHERE LOWER(package_id) = LOWER(?)`).bind(packageId)
      ];

      if (discoveredReleases.length > 0) {
        for (const rel of discoveredReleases.slice(0, 10)) {
          releaseBatchStmts.push(
            context.env.DB.prepare(`
              INSERT INTO releases (package_id, version, tag_name, commit_sha, download_url, min_minetest_version, changelog, released_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, NULLIF(?, ''))
            `).bind(
              packageId,
              rel.version,
              rel.tag_name,
              rel.commit_sha || '',
              rel.download_url,
              rawMinVersion,
              rel.changelog || null,
              rel.released_at || ''
            )
          );
        }
      } else {
        releaseBatchStmts.push(
          context.env.DB.prepare(`
            INSERT INTO releases (package_id, version, tag_name, commit_sha, download_url, min_minetest_version)
            VALUES (?, 'latest', ?, 'HEAD', ?, ?)
          `).bind(packageId, branch, downloadArchiveUrl, rawMinVersion)
        );
      }

      if (typeof context.env.DB.batch === 'function') {
        await context.env.DB.batch(releaseBatchStmts);
      } else {
        for (const stmt of releaseBatchStmts) {
          await stmt.run();
        }
      }

      if (pendingAdminClaim && resolvedUserId) {
        await ensureModerationColumns(context.env.DB);
        const claimTag = `[CLAIM_PACKAGE:${packageId}:${resolvedUserId}]`;
        const claimDetails =
          `${claimTag} Package ownership claim submitted via Git Pre-Flight Audit (${repoUrl.trim()}). ` +
          `Click Resolve to approve and assign verified author ownership of '${packageId}' to user ${resolvedUserId}, or Dismiss to reject.`;
        const existingClaim = await context.env.DB.prepare(`
          SELECT id FROM moderation_reports
          WHERE LOWER(package_id) = LOWER(?) AND reporter_user_id = ? AND status = 'open' AND details LIKE ?
          LIMIT 1
        `).bind(packageId, resolvedUserId, `%[CLAIM_PACKAGE:%`).first().catch(() => null);
        if (!existingClaim?.id) {
          await context.env.DB.prepare(`
            INSERT INTO moderation_reports (package_id, reporter_user_id, reason, details, status)
            VALUES (?, ?, 'other', ?, 'open')
          `).bind(packageId, resolvedUserId, claimDetails.slice(0, 1000)).run();
        }
      }

      if (safetyEval.holdForAdminReview) {
        await ensureModerationColumns(context.env.DB);
        const reportDetails =
          `[Automated Content Safety Hold] ${safetyEval.summary}. ` +
          `Submitted by @${canonicalAuthor} (${repoUrl.trim()}). ` +
          `Click Restore (or Dismiss) to approve and publish to the catalog, or Delist to keep blocked.`;
        const existingSafetyReport = await context.env.DB.prepare(`
          SELECT id FROM moderation_reports
          WHERE LOWER(package_id) = LOWER(?) AND reason = 'inappropriate' AND status = 'open'
          LIMIT 1
        `).bind(packageId).first().catch(() => null);

        if (existingSafetyReport?.id) {
          await context.env.DB.prepare(`
            UPDATE moderation_reports
            SET details = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).bind(reportDetails.slice(0, 1000), existingSafetyReport.id).run();
        } else {
          await context.env.DB.prepare(`
            INSERT INTO moderation_reports (package_id, reporter_user_id, reason, details, status)
            VALUES (?, 'system-content-guard', 'inappropriate', ?, 'open')
          `).bind(packageId, reportDetails.slice(0, 1000)).run();
        }
      } else {
        // Auto-resolve any open 'broken' (404) moderation reports for this package now that its Git repo passed audit
        await autoResolveBrokenRepoReport(
          context.env.DB,
          packageId,
          `Repository verified and updated via Git Pre-Flight Audit (${repoUrl.trim()}).`
        );
      }
    }

    await invalidateEdgeCacheKeys(
      buildPackageCacheInvalidationKeys(canonicalAuthor, technicalName, {
        includeBootCatalog: true,
        includeAuthorProfile: true,
        includeGitRepoScan: true,
        repoUrl: canonicalRepoUrl,
        commitSha: latestCommitSha || undefined
      })
    );

    if (safetyEval.holdForAdminReview) {
      return Response.json({
        success: true,
        canPublish: true,
        pendingModeration: true,
        status: 'flagged',
        message:
          `Your package was flagged by automated content safety checks (${safetyEval.summary}) and has been submitted to administrators for review before appearing in the public catalog.`,
        audit: auditReport,
        auditReport,
        package: packagePayload
      });
    }

    return Response.json({
      success: true,
      canPublish: true,
      pendingModeration: false,
      status: 'active',
      audit: auditReport,
      auditReport,
      package: packagePayload
    });

  } catch (err: any) {
    return Response.json(
      {
        error: sanitizePublicErrorMessage(
          err,
          'We encountered a temporary server error while processing your repository. Please try again in a moment.'
        )
      },
      { status: 500 }
    );
  }
}

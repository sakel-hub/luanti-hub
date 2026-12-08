import {
  safeDecodeParam,
  parseJsonArray,
  readEdgeCacheJson,
  writeEdgeCacheJson,
  buildSandboxManifestEdgeCacheKey,
  isDefunctGitHost,
  parseGitRepoTarget,
  buildGitBranchArchiveUrl,
  buildGitTagArchiveUrl
} from '../lib/upstream';
import { mergeLuantiHubAndContentDbGameSupport } from '../../../src/app/core/config/package-utils.config';
import { getSandboxQuotaStatus, SandboxQuotaStatus } from './quota';

interface Env {
  DB?: any;
  SANDBOX_BILLING_RESET_DAY?: string;
  SANDBOX_FORCE_QUOTA_EXHAUSTED?: string;
}

export interface SandboxBundleItem {
  id: string;
  author: string;
  name: string;
  title: string;
  type: 'mod' | 'game' | 'txp' | 'modpack';
  isPrimary: boolean;
  downloadUrl: string;
  gitArchiveUrl?: string;
  mountPath: string;
  estimatedBytes: number;
}

export interface SandboxTargetGame {
  id: string;
  author: string;
  name: string;
  title: string;
}

export interface SandboxManifestResponse {
  packageId: string;
  author: string;
  name: string;
  title: string;
  type: 'mod' | 'game' | 'txp' | 'modpack';
  baseEnvironment: 'devtest' | 'minetest_game_lite' | 'native_game' | 'texture_showcase';
  targetGame?: SandboxTargetGame | null;
  incompatibleReason?: string;
  estimatedTotalBytes: number;
  maxAllowedArchiveBytes: number;
  maxAllowedUncompressedBytes: number;
  compatible: boolean;
  quotaExhausted: boolean;
  quota: SandboxQuotaStatus;
  engineConfig: Record<string, string | number | boolean>;
  bundles: SandboxBundleItem[];
}

const BUILTIN_BASE_MODS = new Set([
  'default',
  'doors',
  'dye',
  'farming',
  'fire',
  'flowers',
  'screwdriver',
  'sfinv',
  'stairs',
  'tnt',
  'vessels',
  'walls',
  'wool',
  'xpanes',
  'beds',
  'boats',
  'bones',
  'bucket',
  'butterflies',
  'carts',
  'creative',
  'dungeon_loot',
  'env_sounds',
  'fireflies',
  'game_commands',
  'give_initial_stuff',
  'keys',
  'map',
  'mtl',
  'player_api',
  'sethome',
  'spawn',
  'weather',
  'basenodes',
  'testnodes',
  'testtools'
]);

const MAX_HARD_DEPENDENCIES = 6;
const MAX_ALLOWED_ARCHIVE_BYTES = 512 * 1024 * 1024; // 512 MB container disk archive ceiling
const MAX_ALLOWED_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB container VFS ceiling

function normalizePackageType(raw?: string): 'mod' | 'game' | 'txp' | 'modpack' {
  const lower = String(raw || 'mod').trim().toLowerCase();
  if (lower === 'game') return 'game';
  if (lower === 'txp' || lower === 'texture_pack') return 'txp';
  if (lower === 'modpack') return 'modpack';
  return 'mod';
}

function resolveDirectGitArchiveUrl(
  repoUrl?: string | null,
  author?: string,
  name?: string,
  defaultBranch?: string | null,
  releaseTag?: string
): string | undefined {
  if (!repoUrl || typeof repoUrl !== 'string' || !repoUrl.trim() || isDefunctGitHost(repoUrl)) {
    return undefined;
  }
  const target = parseGitRepoTarget(repoUrl, author, name);
  if (!target) return undefined;
  const cleanTag = (releaseTag || '').trim();
  if (cleanTag && cleanTag.toLowerCase() !== 'latest' && cleanTag.toUpperCase() !== 'HEAD') {
    return buildGitTagArchiveUrl(target.provider, target.host, target.owner, target.repo, cleanTag);
  }
  const branch = (defaultBranch || '').trim() || 'HEAD';
  return buildGitBranchArchiveUrl(repoUrl, author, name, branch);
}

interface ResolvedDepCandidate {
  author: string;
  name: string;
  title: string;
  estimatedBytes: number;
  gitArchiveUrl?: string;
}

function toResolvedDepCandidate(row: any, fallbackAuthor = '', fallbackName = ''): ResolvedDepCandidate | null {
  if (!row?.type) return null;
  const pkgType = normalizePackageType(row.type);
  if (pkgType !== 'mod' && pkgType !== 'modpack') return null;
  const resolvedAuthor = row.author_name || fallbackAuthor;
  const resolvedName = row.name || fallbackName;
  if (!resolvedAuthor || !resolvedName) return null;
  return {
    author: resolvedAuthor,
    name: resolvedName,
    title: row.title || resolvedName,
    estimatedBytes: Number(row.download_size || 0),
    gitArchiveUrl: resolveDirectGitArchiveUrl(
      row.repo_url,
      resolvedAuthor,
      resolvedName,
      row.default_branch
    )
  };
}

async function resolveStandaloneModCandidatesBatch(
  depNames: string[],
  env?: Env
): Promise<Map<string, ResolvedDepCandidate>> {
  const resolved = new Map<string, ResolvedDepCandidate>();
  if (!env?.DB || depNames.length === 0) return resolved;

  const uniqueDeps = Array.from(new Set(depNames.map(d => String(d || '').trim()).filter(Boolean)));
  const idDeps = uniqueDeps.filter(d => d.includes('/'));
  const plainDeps = uniqueDeps.filter(d => !d.includes('/'));

  if (idDeps.length > 0) {
    const placeholders = idDeps.map(() => '?').join(', ');
    const sql = `SELECT id, author_name, name, title, type, download_size, repo_url, default_branch FROM packages WHERE status = 'active' AND LOWER(id) IN (${placeholders}) LIMIT 20`;
    try {
      const stmt = env.DB.prepare(sql).bind(...idDeps.map(d => d.toLowerCase()));
      const res = typeof stmt.all === 'function' ? await stmt.all() : null;
      if (Array.isArray(res?.results)) {
        for (const row of res.results) {
          const cand = toResolvedDepCandidate(row);
          if (cand && row?.id) {
            resolved.set(String(row.id).toLowerCase(), cand);
          }
        }
      } else if (typeof stmt.first === 'function') {
        for (const dep of idDeps) {
          const single = await env.DB.prepare(
            `SELECT id, author_name, name, title, type, download_size, repo_url, default_branch FROM packages WHERE status = 'active' AND LOWER(id) = LOWER(?) LIMIT 1`
          )
            .bind(dep)
            .first();
          const [ca, cn] = dep.split('/');
          const cand = toResolvedDepCandidate(single, ca, cn);
          if (cand) resolved.set(dep.toLowerCase(), cand);
        }
      }
    } catch {
      // Ignore batched ID lookup failure
    }
  }

  const missingPlainNames = new Set<string>(plainDeps.map(d => d.toLowerCase()));
  for (const idDep of idDeps) {
    if (!resolved.has(idDep.toLowerCase())) {
      const part = idDep.split('/')[1]?.trim().toLowerCase();
      if (part) missingPlainNames.add(part);
    }
  }

  if (missingPlainNames.size > 0) {
    const nameList = Array.from(missingPlainNames);
    const placeholders = nameList.map(() => '?').join(', ');
    const sql = `SELECT author_name, name, title, type, download_size, repo_url, default_branch FROM packages WHERE status = 'active' AND LOWER(type) IN ('mod', 'modpack') AND LOWER(name) IN (${placeholders}) ORDER BY downloads_count DESC LIMIT 40`;
    try {
      const stmt = env.DB.prepare(sql).bind(...nameList);
      const res = typeof stmt.all === 'function' ? await stmt.all() : null;
      if (Array.isArray(res?.results)) {
        for (const row of res.results) {
          const lowerName = String(row?.name || '').trim().toLowerCase();
          if (!lowerName || resolved.has(lowerName)) continue;
          const cand = toResolvedDepCandidate(row);
          if (cand) resolved.set(lowerName, cand);
        }
      } else if (typeof stmt.first === 'function') {
        for (const dep of nameList) {
          const row = await env.DB.prepare(
            `SELECT author_name, name, title, type, download_size, repo_url, default_branch FROM packages WHERE status = 'active' AND LOWER(type) IN ('mod', 'modpack') AND LOWER(name) = LOWER(?) ORDER BY downloads_count DESC LIMIT 1`
          )
            .bind(dep)
            .first();
          const cand = toResolvedDepCandidate(row);
          if (cand) resolved.set(dep, cand);
        }
      }
    } catch {
      // Ignore batched name lookup failure
    }
  }

  return resolved;
}

export type SandboxD1EligibilityResult =
  | { ok: true; d1Pkg: any }
  | {
      ok: false;
      status: 403 | 451;
      code: string;
      error: string;
      statusText?: string;
      reason?: string;
      incompatibleReason?: string;
    };

export async function verifySandboxD1PackageEligibility(
  db: any,
  author: string,
  name: string
): Promise<SandboxD1EligibilityResult> {
  let d1Pkg: any = null;
  let hasVerifiedAuthor = false;
  const pkgId = `${author}/${name}`;

  if (db) {
    try {
      const sanitizedName = name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
      d1Pkg = await db.prepare(
        `SELECT id, author_id, author_name, name, title, type, status, status_reason, provider, repo_url, default_branch, tags, dependencies, optional_dependencies, supports_all_games, game_support, download_size
         FROM packages
         WHERE LOWER(id) = LOWER(?) OR (LOWER(author_name) = LOWER(?) AND (LOWER(name) = LOWER(?) OR LOWER(REPLACE(name, '-', '_')) = ?))
         LIMIT 1`
      ).bind(pkgId, author, name, sanitizedName).first();

      if (d1Pkg) {
        const rawAuthorId = String(d1Pkg.author_id || '').trim();
        if (rawAuthorId && !rawAuthorId.startsWith('ext_')) {
          hasVerifiedAuthor = true;
        } else if (d1Pkg.author_name) {
          const prov = String(d1Pkg.provider || '').trim().toLowerCase();
          const providerFilter = prov && prov !== 'contentdb' ? prov : '';
          const verifiedUser = await db.prepare(
            `SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id NOT LIKE 'ext_%'
             UNION
             SELECT user_id AS id FROM user_identities
             WHERE LOWER(provider_username) = LOWER(?)
               AND verified = 1
               AND user_id NOT LIKE 'ext_%'
               AND (? = '' OR LOWER(provider) = LOWER(?))
             LIMIT 1`
          )
            .bind(d1Pkg.author_name, d1Pkg.author_name, providerFilter, providerFilter)
            .first();
          hasVerifiedAuthor = Boolean(verifiedUser?.id);
        }
      }
    } catch {
      // D1 lookup failed
    }
  }

  if (d1Pkg && (d1Pkg.status === 'flagged' || d1Pkg.status === 'delisted')) {
    return {
      ok: false,
      status: 451,
      code: 'SANDBOX_PACKAGE_DELISTED',
      error: 'Sandbox blocked: This package has been delisted or suspended.',
      statusText: d1Pkg.status,
      reason: d1Pkg.status_reason || 'Policy / DMCA Takedown'
    };
  }

  const d1Tags = parseJsonArray(d1Pkg?.tags).map((t: any) => String(t || '').toLowerCase());
  const hasInvalidRepoUrl = Boolean(d1Pkg?.repo_url && isDefunctGitHost(String(d1Pkg.repo_url)));
  const hasValidRepoUrl = Boolean(d1Pkg?.repo_url && !hasInvalidRepoUrl);
  const isGitPkg =
    !hasInvalidRepoUrl &&
    (Boolean(d1Pkg?.provider && String(d1Pkg.provider).toLowerCase() !== 'contentdb') ||
      d1Tags.includes('git') ||
      hasValidRepoUrl);

  if (!d1Pkg || !hasVerifiedAuthor || !isGitPkg) {
    return {
      ok: false,
      status: 403,
      code: 'UNVERIFIED_PACKAGE',
      error: 'Live preview is restricted to LuantiHub verified Git packages.',
      incompatibleReason: 'UNVERIFIED_PACKAGE'
    };
  }

  return { ok: true, d1Pkg };
}

export async function onRequestGet(context: {
  request: Request;
  env?: Env;
}) {
  const reqUrl = new URL(context.request.url, 'https://luantihub.org');
  const rawAuthor = (reqUrl.searchParams.get('author') || '').trim();
  const rawName = (reqUrl.searchParams.get('name') || '').trim();
  const rawRelease = (reqUrl.searchParams.get('release') || reqUrl.searchParams.get('tag') || '').trim();

  if (!rawAuthor || !rawName) {
    return Response.json(
      { error: 'Missing required query parameters: author and name.' },
      { status: 400, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }

  const author = safeDecodeParam(rawAuthor);
  const name = safeDecodeParam(rawName);
  const edgeCacheKey = buildSandboxManifestEdgeCacheKey(author, name, rawRelease || 'latest');

  const [quota, cachedManifest] = await Promise.all([
    getSandboxQuotaStatus(context.env),
    readEdgeCacheJson<SandboxManifestResponse>(edgeCacheKey)
  ]);

  if (cachedManifest) {
    const hasSupportedGame = cachedManifest.incompatibleReason !== 'NO_SUPPORTED_GAME';
    const compatible =
      hasSupportedGame &&
      !quota.exhausted &&
      (cachedManifest.estimatedTotalBytes === 0 ||
        cachedManifest.estimatedTotalBytes <= MAX_ALLOWED_ARCHIVE_BYTES);
    return Response.json(
      {
        ...cachedManifest,
        compatible,
        quotaExhausted: quota.exhausted,
        quota
      },
      {
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-LuantiHub-Cache': 'HIT-EDGE'
        }
      }
    );
  }

  const eligibility = await verifySandboxD1PackageEligibility(context.env?.DB, author, name);
  if (!eligibility.ok) {
    if (eligibility.status === 451) {
      return Response.json(
        {
          error: eligibility.error,
          status: eligibility.statusText,
          reason: eligibility.reason
        },
        { status: 451, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
      );
    }
    return Response.json(
      {
        error: eligibility.error,
        compatible: false,
        incompatibleReason: eligibility.incompatibleReason || 'UNVERIFIED_PACKAGE',
        quotaExhausted: quota.exhausted,
        quota
      },
      { status: 403, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  }

  const d1Pkg = eligibility.d1Pkg;

  const effectiveAuthor = d1Pkg.author_name || author;
  const effectiveName = d1Pkg.name || name;
  const effectiveTitle = d1Pkg.title || effectiveName;
  const effectiveType = normalizePackageType(d1Pkg.type);
  const primaryBytes = Number(d1Pkg.download_size || 0);

  const safeModDir = effectiveName
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '') || 'mod';

  const releaseQuery = rawRelease ? `&tag=${encodeURIComponent(rawRelease)}` : '';
  const primaryMountPath =
    effectiveType === 'game'
      ? `/games/${safeModDir}`
      : effectiveType === 'txp'
        ? `/textures/${safeModDir}`
        : `/mods/${safeModDir}`;

  const primaryGitArchiveUrl = resolveDirectGitArchiveUrl(
    d1Pkg.repo_url,
    effectiveAuthor,
    effectiveName,
    d1Pkg.default_branch,
    rawRelease
  );

  const bundles: SandboxBundleItem[] = [
    {
      id: `${effectiveAuthor}/${effectiveName}`,
      author: effectiveAuthor,
      name: effectiveName,
      title: effectiveTitle,
      type: effectiveType,
      isPrimary: true,
      downloadUrl: `/api/packages/${encodeURIComponent(effectiveAuthor)}/${encodeURIComponent(effectiveName)}/download?sandbox=1${releaseQuery}`,
      ...(primaryGitArchiveUrl ? { gitArchiveUrl: primaryGitArchiveUrl } : {}),
      mountPath: primaryMountPath,
      estimatedBytes: primaryBytes
    }
  ];

  let needsMtgBase = false;
  let targetGame: SandboxTargetGame | null = null;
  let hasSupportedGame = true;
  let incompatibleReason: string | undefined;

  // Resolve hard dependencies and compatible game for mods/modpacks
  if (effectiveType === 'mod' || effectiveType === 'modpack') {
    const rawHardDeps = new Set<string>();
    for (const dep of parseJsonArray(d1Pkg.dependencies)) {
      if (typeof dep === 'string' && dep.trim()) {
        rawHardDeps.add(dep.trim().toLowerCase());
      }
    }

    // Resolve compatible game ecosystem for this mod/modpack directly from D1
    const supportsAllGames = Boolean(d1Pkg.supports_all_games);
    const mergedGameSupport = mergeLuantiHubAndContentDbGameSupport(
      d1Pkg.game_support,
      undefined,
      Array.from(rawHardDeps),
      parseJsonArray(d1Pkg.optional_dependencies)
    );
    const compatibleGames = mergedGameSupport.filter(gs => gs.supports !== false);

    if (!supportsAllGames && compatibleGames.length === 0) {
      hasSupportedGame = false;
      incompatibleReason = 'NO_SUPPORTED_GAME';
    } else if (
      supportsAllGames ||
      compatibleGames.some(gs => gs.game.name.toLowerCase() === 'minetest_game')
    ) {
      targetGame = {
        id: 'Luanti/minetest_game',
        author: 'Luanti',
        name: 'minetest_game',
        title: 'Minetest Game'
      };
      needsMtgBase = true;
    } else {
      const pickedGame = compatibleGames[0].game;
      targetGame = {
        id: pickedGame.id,
        author: pickedGame.author,
        name: pickedGame.name,
        title: pickedGame.title
      };
      const safeGameDir =
        pickedGame.name
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '') || 'game';
      bundles.unshift({
        id: `${pickedGame.author}/${pickedGame.name}`,
        author: pickedGame.author,
        name: pickedGame.name,
        title: pickedGame.title,
        type: 'game',
        isPrimary: false,
        downloadUrl: `/api/packages/${encodeURIComponent(pickedGame.author)}/${encodeURIComponent(pickedGame.name)}/download?sandbox=1`,
        mountPath: `/games/${safeGameDir}`,
        estimatedBytes: 0
      });
    }

    const nonBuiltinDeps = Array.from(rawHardDeps).filter(dep => {
      if (BUILTIN_BASE_MODS.has(dep)) {
        needsMtgBase = true;
        return false;
      }
      return true;
    });
    const resolvedDepsMap = await resolveStandaloneModCandidatesBatch(nonBuiltinDeps, context.env);

    let addedModDeps = 0;
    for (const depName of nonBuiltinDeps) {
      if (addedModDeps >= MAX_HARD_DEPENDENCIES) break;

      const shortName = depName.includes('/') ? depName.split('/')[1]?.trim().toLowerCase() : depName;
      const candidate = resolvedDepsMap.get(depName) || (shortName ? resolvedDepsMap.get(shortName) : undefined);

      if (!candidate) {
        // Provided by a game (e.g., Mineclonia / VoxeLibre / Repixture) rather than a standalone mod
        needsMtgBase = true;
        continue;
      }

      const depId = `${candidate.author}/${candidate.name}`;
      if (!bundles.some(b => b.id.toLowerCase() === depId.toLowerCase())) {
        const safeDepDir = candidate.name
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/^_+|_+$/g, '') || depName;
        bundles.push({
          id: depId,
          author: candidate.author,
          name: candidate.name,
          title: candidate.title || candidate.name,
          type: 'mod',
          isPrimary: false,
          downloadUrl: `/api/packages/${encodeURIComponent(candidate.author)}/${encodeURIComponent(candidate.name)}/download?sandbox=1`,
          ...(candidate.gitArchiveUrl ? { gitArchiveUrl: candidate.gitArchiveUrl } : {}),
          mountPath: `/mods/${safeDepDir}`,
          estimatedBytes: candidate.estimatedBytes || 0
        });
        addedModDeps++;
      }
    }
  } else if (effectiveType === 'game') {
    targetGame = {
      id: `${effectiveAuthor}/${effectiveName}`,
      author: effectiveAuthor,
      name: effectiveName,
      title: effectiveTitle
    };
  } else if (effectiveType === 'txp') {
    targetGame = {
      id: 'Luanti/minetest_game',
      author: 'Luanti',
      name: 'minetest_game',
      title: 'Minetest Game'
    };
  }

  const baseEnvironment: SandboxManifestResponse['baseEnvironment'] =
    effectiveType === 'game' || (targetGame && targetGame.name.toLowerCase() !== 'minetest_game')
      ? 'native_game'
      : effectiveType === 'txp'
        ? 'texture_showcase'
        : needsMtgBase
          ? 'minetest_game_lite'
          : 'devtest';

  const estimatedTotalBytes = bundles.reduce((sum, b) => sum + (b.estimatedBytes || 0), 0);
  const compatible =
    hasSupportedGame &&
    !quota.exhausted &&
    (estimatedTotalBytes === 0 || estimatedTotalBytes <= MAX_ALLOWED_ARCHIVE_BYTES);

  const manifest: SandboxManifestResponse = {
    packageId: `${effectiveAuthor}/${effectiveName}`,
    author: effectiveAuthor,
    name: effectiveName,
    title: effectiveTitle,
    type: effectiveType,
    baseEnvironment,
    targetGame,
    ...(incompatibleReason ? { incompatibleReason } : {}),
    estimatedTotalBytes,
    maxAllowedArchiveBytes: MAX_ALLOWED_ARCHIVE_BYTES,
    maxAllowedUncompressedBytes: MAX_ALLOWED_UNCOMPRESSED_BYTES,
    compatible,
    quotaExhausted: quota.exhausted,
    quota,
    engineConfig: {
      creative_mode: true,
      enable_damage: false,
      default_privs: 'interact,shout,fly,fast,noclip,teleport,give,creative,bring,settime',
      viewing_range: 60,
      max_block_generate_distance: 4,
      client_unload_unused_data_timeout: 5,
      client_mapblock_limit: 250,
      enable_shaders: false,
      enable_particles: true,
      fps_max: 60
    },
    bundles
  };

  await writeEdgeCacheJson(edgeCacheKey, manifest, 300);

  return Response.json(manifest, {
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

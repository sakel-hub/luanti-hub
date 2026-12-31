import {
  PublicServerEntry,
  ServerFuzzyMatchResult,
  ServerMatchField
} from '../models/server.model';
import { canonicalGameAliases } from './server-text.domain';

const WORD_SPLIT_PATTERN = /[^a-z0-9_.:-]+/i;

/**
 * Early-exit bounded Damerau-Levenshtein edit distance.
 * Returns `maxDist + 1` as soon as distance exceeds `maxDist`.
 */
export function boundedDamerauLevenshtein(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (a === b) return 0;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb <= maxDist ? lb : maxDist + 1;
  if (lb === 0) return la <= maxDist ? la : maxDist + 1;

  const INF = maxDist + 2;
  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(INF));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    let rowMin = INF;
    const chA = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      const chB = b[j - 1];
      const cost = chA === chB ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && chA === b[j - 2] && a[i - 2] === chB) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return dp[la][lb] <= maxDist ? dp[la][lb] : maxDist + 1;
}

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  if (needle.length < 3 || needle.length > haystack.length) return false;
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack[hi] === needle[ni]) ni++;
  }
  return ni === needle.length;
}

/**
 * Scores a single lowercased query token against a lowercased candidate field.
 * Priority: exact > prefix > word-boundary substring > substring > bounded edit distance > ordered subsequence.
 */
export function scoreFuzzyTokenMatch(token: string, candidate: string): number {
  const q = token.trim().toLowerCase();
  const c = candidate.trim().toLowerCase();
  if (!q || !c) return 0;

  if (c === q) return 100;
  if (c.startsWith(q)) return 88;

  const idx = c.indexOf(q);
  if (idx > 0) {
    const prev = c[idx - 1];
    if (prev === ' ' || prev === '-' || prev === '_' || prev === '.' || prev === ':' || prev === '[' || prev === '/') {
      return 74;
    }
    return 58;
  }

  // Fuzzy word-level matching for typo tolerance (e.g. "mnclnia" -> "mineclonia", "yur" -> "your")
  if (q.length >= 4) {
    const maxDist = q.length >= 7 ? 2 : 1;
    const words = c.split(WORD_SPLIT_PATTERN).filter(Boolean);
    let bestEditScore = 0;
    for (const word of words) {
      if (word.length < 3 || Math.abs(word.length - q.length) > maxDist) continue;
      const dist = boundedDamerauLevenshtein(q, word, maxDist);
      if (dist <= maxDist) {
        const s = dist === 1 ? 46 : 34;
        if (s > bestEditScore) bestEditScore = s;
      }
    }
    if (bestEditScore > 0) return bestEditScore;

    // Compact vowel-dropped subsequence match (e.g. "mnclnia" in "mineclonia")
    if (isOrderedSubsequence(q, c) && q.length >= 5 && c.length <= q.length * 2.4) {
      return 28;
    }
    for (const word of words) {
      if (word.length >= q.length && word.length <= q.length + 5 && isOrderedSubsequence(q, word)) {
        return 30;
      }
    }
  } else if (q.length === 3) {
    const words = c.split(WORD_SPLIT_PATTERN).filter(Boolean);
    for (const word of words) {
      if (word.length === 3 || word.length === 4) {
        if (boundedDamerauLevenshtein(q, word, 1) <= 1) {
          return 26;
        }
      }
    }
  }

  return 0;
}

function bestTokenScoreInList(
  token: string,
  items: string[] | null | undefined,
  allowFuzzy: boolean
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let best = 0;
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (lower === token) return 100;
    if (lower.startsWith(token)) {
      if (86 > best) best = 86;
      continue;
    }
    if (lower.includes(token)) {
      if (66 > best) best = 66;
      continue;
    }
    if (allowFuzzy && token.length >= 5 && Math.abs(lower.length - token.length) <= 2) {
      const dist = boundedDamerauLevenshtein(token, lower, token.length >= 7 ? 2 : 1);
      if (dist <= (token.length >= 7 ? 2 : 1)) {
        const s = dist === 1 ? 42 : 30;
        if (s > best) best = s;
      }
    }
  }
  return best;
}

/**
 * Evaluates a multi-token fuzzy query against all searchable server fields.
 * Every token must match at least one field; returns weighted relevance score + matched fields.
 */
export function scoreServerFuzzyQuery(
  server: PublicServerEntry,
  rawQuery: string
): ServerFuzzyMatchResult {
  const clean = String(rawQuery || '').trim().toLowerCase();
  if (!clean) {
    return { matched: true, score: 0, matchedIn: [] };
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { matched: true, score: 0, matchedIn: [] };
  }

  let totalScore = 0;
  const matchedInSet = new Set<ServerMatchField>();
  const allowListFuzzy = tokens.length <= 3;

  for (const token of tokens) {
    let bestTokenWeighted = 0;
    let bestField: ServerMatchField | null = null;

    const consider = (field: ServerMatchField, rawScore: number, weight: number) => {
      if (rawScore <= 0) return;
      const weighted = rawScore * weight;
      if (weighted > bestTokenWeighted) {
        bestTokenWeighted = weighted;
        bestField = field;
      }
    };

    consider('name', scoreFuzzyTokenMatch(token, server.name), 1.6);
    consider('game', scoreFuzzyTokenMatch(token, server.gameid), 1.35);
    if (server.mapgen) {
      consider('game', scoreFuzzyTokenMatch(token, server.mapgen), 1.0);
    }
    consider('address', scoreFuzzyTokenMatch(token, server.display_address), 1.3);
    consider('version', scoreFuzzyTokenMatch(token, server.version), 1.05);
    consider('region', scoreFuzzyTokenMatch(token, server.geo_continent), 0.9);
    consider('player', bestTokenScoreInList(token, server.clients_list, allowListFuzzy), 1.15);
    consider('mod', bestTokenScoreInList(token, server.mods, allowListFuzzy), 1.1);
    if (server.description) {
      consider('desc', scoreFuzzyTokenMatch(token, server.description), 0.85);
    }

    if (bestTokenWeighted <= 0 || !bestField) {
      return { matched: false, score: 0, matchedIn: [] };
    }

    totalScore += bestTokenWeighted;
    matchedInSet.add(bestField);
  }

  // Slight bonus if the entire phrase appears verbatim in the server name
  if (server.name.toLowerCase().includes(clean)) {
    totalScore += 35;
  }

  return {
    matched: true,
    score: Math.round(totalScore),
    matchedIn: Array.from(matchedInSet)
  };
}

/**
 * Computes similarity score (0..100) between a reference server and a candidate server.
 * Weights: gameid (+40), Jaccard mod overlap (+30), gameplay flags (+16), region (+8), mapgen (+6).
 */
export function computeServerSimilarityScore(
  reference: PublicServerEntry,
  candidate: PublicServerEntry
): number {
  if (reference.id === candidate.id) return 0;

  let score = 0;

  // 1. Same normalized game / alias (+40)
  const refAliases = new Set(canonicalGameAliases(reference.gameid));
  const candAliases = canonicalGameAliases(candidate.gameid);
  if (candAliases.some(a => refAliases.has(a))) {
    score += 40;
  }

  // 2. Jaccard overlap on mod lists (up to +30)
  if (reference.mods && reference.mods.length > 0 && candidate.mods && candidate.mods.length > 0) {
    const refModSet = new Set(reference.mods.map(m => m.toLowerCase()));
    let intersection = 0;
    const candModSet = new Set<string>();
    for (const m of candidate.mods) {
      const lower = m.toLowerCase();
      if (candModSet.has(lower)) continue;
      candModSet.add(lower);
      if (refModSet.has(lower)) intersection++;
    }
    const union = refModSet.size + candModSet.size - intersection;
    if (union > 0) {
      score += Math.round((intersection / union) * 30);
    }
  }

  // 3. Shared gameplay flags (+4 each, up to +16)
  if (reference.creative === candidate.creative) score += 4;
  if (reference.pvp === candidate.pvp) score += 4;
  if (reference.damage === candidate.damage) score += 4;
  if (reference.password === candidate.password) score += 4;

  // 4. Same GeoIP continent (+8)
  if (
    reference.geo_continent !== 'UNKNOWN' &&
    reference.geo_continent === candidate.geo_continent
  ) {
    score += 8;
  }

  // 5. Same mapgen (+6)
  if (
    reference.mapgen &&
    candidate.mapgen &&
    reference.mapgen.toLowerCase() === candidate.mapgen.toLowerCase()
  ) {
    score += 6;
  }

  return Math.min(100, score);
}

/**
 * Checks whether a LuantiHub package (game, mod, or modpack) is active on a given server.
 */
export function matchesPackageOnServer(
  server: PublicServerEntry,
  pkgName: string,
  pkgType: string,
  provides?: string[]
): boolean {
  const cleanName = String(pkgName || '').trim().toLowerCase();
  if (!cleanName) return false;
  const normType = String(pkgType || '').trim().toLowerCase();

  if (normType === 'txp') {
    return false;
  }

  if (normType === 'game') {
    const serverAliases = new Set(canonicalGameAliases(server.gameid));
    const pkgAliases = canonicalGameAliases(cleanName);
    return pkgAliases.some(alias => serverAliases.has(alias));
  }

  // For mods / modpacks check server.mods against pkgName (hyphen/underscore normalized) and provides[]
  if (!Array.isArray(server.mods) || server.mods.length === 0) {
    return false;
  }

  const candidateKeys = new Set<string>([cleanName, cleanName.replace(/-/g, '_')]);
  if (Array.isArray(provides)) {
    for (const p of provides) {
      const cleanProv = String(p || '').trim().toLowerCase();
      if (!cleanProv) continue;
      candidateKeys.add(cleanProv);
      candidateKeys.add(cleanProv.replace(/-/g, '_'));
    }
  }

  for (let i = 0; i < server.mods.length; i++) {
    const modLower = server.mods[i].toLowerCase();
    if (candidateKeys.has(modLower) || candidateKeys.has(modLower.replace(/-/g, '_'))) {
      return true;
    }
  }

  return false;
}

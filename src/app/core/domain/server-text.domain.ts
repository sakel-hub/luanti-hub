import {
  PublicServerEntry,
  ServerListSnapshot,
  ServerRegionCode,
  ServerSnapshotSource
} from '../models/server.model';

export type ServerDescriptionToken =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string; host: string };

const VALID_REGION_CODES = new Set<ServerRegionCode>(['EU', 'NA', 'AS', 'SA', 'OC', 'AF']);

const LUANTI_ESCAPE_SEQ_PATTERN =
  /\x1b(?:\([a-zA-Z]@[^)]*\)|\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])?/g;
const CONTROL_CHARS_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

/**
 * Strips Luanti color/translation escape sequences, ANSI CSI codes, and stray control characters.
 */
export function stripLuantiControlCodes(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(LUANTI_ESCAPE_SEQ_PATTERN, '')
    .replace(CONTROL_CHARS_PATTERN, '')
    .trim();
}

/**
 * Strictly validates an external server URL to http:// or https:// without whitespace or control chars.
 */
export function sanitizeServerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\x00-\x1F\x7F]/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Formats a server host and port for display & 1-click copy, bracketing IPv6 literals.
 */
export function formatServerAddressPort(address: string, port: number): string {
  const cleanAddr = String(address || '').trim().replace(/^\[|\]$/g, '');
  const safePort = Number.isFinite(port) && port > 0 ? Math.trunc(port) : 30000;
  if (!cleanAddr) return `:${safePort}`;
  return cleanAddr.includes(':') ? `[${cleanAddr}]:${safePort}` : `${cleanAddr}:${safePort}`;
}

/**
 * Normalizes a GeoIP continent code into a typed ServerRegionCode.
 */
export function normalizeRegionCode(raw: unknown): ServerRegionCode {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const upper = raw.trim().toUpperCase() as ServerRegionCode;
  return VALID_REGION_CODES.has(upper) ? upper : 'UNKNOWN';
}

/**
 * Formats a duration in seconds into a compact human-readable label (e.g. "45s", "12m", "5h", "14d", "2.3y").
 */
export function formatServerDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '?';
  }
  const secs = Math.floor(seconds);
  if (secs >= 31536000) return `${(secs / 31536000).toFixed(1)}y`;
  if (secs >= 86400) return `${Math.floor(secs / 86400)}d`;
  if (secs >= 3600) return `${Math.floor(secs / 3600)}h`;
  if (secs >= 60) return `${Math.floor(secs / 60)}m`;
  return `${secs}s`;
}

/**
 * Converts latency/lag in seconds (upstream format) into rounded milliseconds.
 */
export function formatLatencyMs(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  return `${Math.round(seconds * 1000)} ms`;
}

/**
 * Pure XSS-safe tokenizer that splits plain server description text into plain text & clickable http(s) links.
 * Never produces HTML strings.
 */
export function tokenizeTextWithLinks(text: string): ServerDescriptionToken[] {
  if (!text) return [];
  const tokens: ServerDescriptionToken[] = [];
  const urlPattern = /https?:\/\/[^\s<>"'`]+/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = urlPattern.exec(text)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, start) });
    }

    let rawUrl = match[0];
    let trailing = '';
    while (rawUrl.length > 0 && /[.,;:!?\]\}"')]/.test(rawUrl[rawUrl.length - 1])) {
      const ch = rawUrl[rawUrl.length - 1];
      if (ch === ')') {
        const openCount = (rawUrl.match(/\(/g) || []).length;
        const closeCount = (rawUrl.match(/\)/g) || []).length;
        if (closeCount <= openCount) break;
      }
      trailing = ch + trailing;
      rawUrl = rawUrl.slice(0, -1);
    }

    const safeHref = sanitizeServerUrl(rawUrl);
    if (safeHref) {
      let host = rawUrl;
      try {
        host = new URL(safeHref).hostname.replace(/^www\./i, '');
      } catch {
        host = rawUrl;
      }
      tokens.push({ type: 'link', value: rawUrl, href: safeHref, host });
    } else {
      tokens.push({ type: 'text', value: rawUrl });
    }

    if (trailing) {
      tokens.push({ type: 'text', value: trailing });
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Normalizes a Luanti game ID and yields canonical alias slugs for catalog cross-linking.
 */
export function canonicalGameAliases(gameId: string): string[] {
  const clean = String(gameId || '').trim().toLowerCase();
  if (!clean) return [];
  const underscored = clean.replace(/-/g, '_');
  const aliases = new Set<string>([clean, underscored]);

  if (underscored === 'minetest' || underscored === 'minetest_game') {
    aliases.add('minetest');
    aliases.add('minetest_game');
  }
  if (underscored === 'mineclone2' || underscored === 'voxelibre') {
    aliases.add('mineclone2');
    aliases.add('voxelibre');
  }
  if (underscored === 'mineclone5') {
    aliases.add('mineclone5');
  }
  if (underscored === 'multicraft') {
    aliases.add('multicraft');
  }

  return Array.from(aliases);
}

function toSafeNonNegInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

function toOptionalNonNegNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function toOptionalBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return null;
}

function toCleanStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const clean = stripLuantiControlCodes(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeProtoMulti(value: unknown): Record<string, number> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const key = stripLuantiControlCodes(k).slice(0, 32);
    const port = toSafeNonNegInt(v, 0);
    if (key && port > 0 && port <= 65535) {
      result[key] = port;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Canonical normalizer shared between Cloudflare Edge API and browser direct fallback.
 */
export function normalizeRawServerListSnapshot(
  raw: unknown,
  fetchedAtIso: string,
  source: ServerSnapshotSource,
  stale = false
): ServerListSnapshot {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(root['list']) ? root['list'] : [];
  const list: PublicServerEntry[] = [];
  const seenIds = new Set<string>();

  let totalClientsFallback = 0;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;

    const rawAddress = stripLuantiControlCodes(rec['address']);
    if (!rawAddress) continue;
    const rawPort = toSafeNonNegInt(rec['port'], 30000);
    const port = rawPort > 0 && rawPort <= 65535 ? rawPort : 30000;
    const id = `${rawAddress.toLowerCase()}:${port}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const clients = toSafeNonNegInt(rec['clients'], 0);
    const clientsMax = toSafeNonNegInt(rec['clients_max'], 0);
    const clientsTop = toSafeNonNegInt(rec['clients_top'], clients);
    const popV = toSafeNonNegInt(rec['pop_v'], 0);
    const clientsList = toCleanStringArray(rec['clients_list']);
    const mods = toCleanStringArray(rec['mods']);
    const privsRaw = stripLuantiControlCodes(rec['privs']);
    const privs = privsRaw || null;
    const privsList = privs
      ? Array.from(
          new Set(
            privs
              .split(',')
              .map(p => p.trim())
              .filter(Boolean)
          )
        )
      : [];

    const name = stripLuantiControlCodes(rec['name']) || rawAddress;
    const description = stripLuantiControlCodes(rec['description']);
    const mapgen = stripLuantiControlCodes(rec['mapgen']) || null;
    const version = stripLuantiControlCodes(rec['version']) || 'unknown';
    const gameid = stripLuantiControlCodes(rec['gameid']) || 'unknown';
    const protoMinRaw = toOptionalNonNegNumber(rec['proto_min']);
    const protoMaxRaw = toOptionalNonNegNumber(rec['proto_max']);
    const serverId = stripLuantiControlCodes(rec['server_id']) || null;
    const mapSize = toOptionalNonNegNumber(rec['map_size']);
    const proto = stripLuantiControlCodes(rec['proto']) || null;
    const protoMulti = normalizeProtoMulti(rec['proto_multi']);

    const entry: PublicServerEntry = {
      id,
      rank: list.length + 1,
      address: rawAddress,
      port,
      display_address: formatServerAddressPort(rawAddress, port),
      name,
      description,
      url: sanitizeServerUrl(rec['url']),
      clients,
      clients_max: clientsMax,
      clients_top: clientsTop,
      pop_v: popV,
      clients_list: clientsList,
      version,
      proto_min: protoMinRaw !== null ? Math.trunc(protoMinRaw) : null,
      proto_max: protoMaxRaw !== null ? Math.trunc(protoMaxRaw) : null,
      gameid,
      mapgen,
      privs,
      privs_list: privsList,
      mods,
      creative: toOptionalBoolean(rec['creative']) ?? false,
      damage: toOptionalBoolean(rec['damage']) ?? false,
      pvp: toOptionalBoolean(rec['pvp']) ?? false,
      password: toOptionalBoolean(rec['password']) ?? false,
      dedicated: toOptionalBoolean(rec['dedicated']),
      rollback: toOptionalBoolean(rec['rollback']),
      can_see_far_names: toOptionalBoolean(rec['can_see_far_names']),
      uptime: toOptionalNonNegNumber(rec['uptime']),
      game_time: toOptionalNonNegNumber(rec['game_time']),
      ping: toOptionalNonNegNumber(rec['ping']),
      lag: toOptionalNonNegNumber(rec['lag']),
      geo_continent: normalizeRegionCode(rec['geo_continent']),
      ...(serverId ? { server_id: serverId } : {}),
      ...(mapSize !== null ? { map_size: Math.trunc(mapSize) } : {}),
      ...(proto ? { proto } : {}),
      ...(protoMulti ? { proto_multi: protoMulti } : {})
    };

    totalClientsFallback += clients;
    list.push(entry);
  }

  const rawTotal =
    root['total'] && typeof root['total'] === 'object'
      ? (root['total'] as Record<string, unknown>)
      : {};
  const rawTotalMax =
    root['total_max'] && typeof root['total_max'] === 'object'
      ? (root['total_max'] as Record<string, unknown>)
      : {};

  const totalServers = toSafeNonNegInt(rawTotal['servers'], list.length);
  const totalClients = toSafeNonNegInt(rawTotal['clients'], totalClientsFallback);
  const maxServers = Math.max(totalServers, toSafeNonNegInt(rawTotalMax['servers'], totalServers));
  const maxClients = Math.max(totalClients, toSafeNonNegInt(rawTotalMax['clients'], totalClients));

  return {
    fetched_at: fetchedAtIso,
    source,
    stale,
    total: { servers: totalServers, clients: totalClients },
    total_max: { servers: maxServers, clients: maxClients },
    list
  };
}

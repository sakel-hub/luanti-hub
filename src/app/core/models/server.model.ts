export type ServerRegionCode = 'EU' | 'NA' | 'AS' | 'SA' | 'OC' | 'AF' | 'UNKNOWN';

export type ServerSnapshotSource = 'upstream' | 'edge-cache' | 'd1-snapshot' | 'direct';

export type ServerSortField =
  | 'rank'
  | 'name'
  | 'address'
  | 'clients'
  | 'version'
  | 'mods'
  | 'uptime'
  | 'game_time'
  | 'ping';

export type SortDirection = 'asc' | 'desc';

export type ServerViewMode = 'cards' | 'table';

export type ServerMatchField =
  | 'name'
  | 'address'
  | 'game'
  | 'version'
  | 'desc'
  | 'player'
  | 'mod'
  | 'region';

export interface PublicServerEntry {
  id: string;
  rank: number;
  address: string;
  port: number;
  display_address: string;
  name: string;
  description: string;
  url: string | null;
  clients: number;
  clients_max: number;
  clients_top: number;
  pop_v: number;
  clients_list: string[] | null;
  version: string;
  proto_min: number | null;
  proto_max: number | null;
  gameid: string;
  mapgen: string | null;
  privs: string | null;
  privs_list: string[];
  mods: string[] | null;
  creative: boolean;
  damage: boolean;
  pvp: boolean;
  password: boolean;
  dedicated: boolean | null;
  rollback: boolean | null;
  can_see_far_names: boolean | null;
  uptime: number | null;
  game_time: number | null;
  ping: number | null;
  lag: number | null;
  geo_continent: ServerRegionCode;
  server_id?: string | null;
  map_size?: number | null;
  proto?: string | null;
  proto_multi?: Record<string, number> | null;
}

export interface ServerListTotals {
  servers: number;
  clients: number;
}

export interface ServerListSnapshot {
  fetched_at: string;
  source: ServerSnapshotSource;
  stale: boolean;
  total: ServerListTotals;
  total_max: ServerListTotals;
  list: PublicServerEntry[];
}

export interface ServerPackageUsageResponse {
  package: string;
  type: string;
  fetched_at: string;
  stale: boolean;
  total_servers: number;
  total_players: number;
  servers: PublicServerEntry[];
}

export interface ServerFuzzyMatchResult {
  matched: boolean;
  score: number;
  matchedIn: ServerMatchField[];
}

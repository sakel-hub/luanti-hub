import {
  PublicServerEntry,
  ServerListSnapshot,
  ServerPackageUsageResponse
} from '../../../../src/app/core/models/server.model';

export type ServerCacheStatus = 'HIT-EDGE' | 'STALE-EDGE' | 'UPSTREAM' | 'D1-SNAPSHOT';

export interface ServerListSourceProvider {
  readonly name: string;
  fetchRaw(): Promise<unknown>;
}

export interface ServerListNormalizer {
  normalize(raw: unknown, fetchedAtIso: string, source: ServerListSnapshot['source'], stale?: boolean): ServerListSnapshot;
}

export interface ServerListCacheStore {
  readSwr(
    waitUntil: ((promise: Promise<any>) => void) | undefined,
    refreshFn: () => Promise<ServerListSnapshot | null>
  ): Promise<{ snapshot: ServerListSnapshot; status: 'HIT-EDGE' | 'STALE-EDGE' } | null>;
  write(snapshot: ServerListSnapshot): Promise<void>;
}

export interface ServerListSnapshotRepository {
  readLatest(): Promise<ServerListSnapshot | null>;
  saveLatest(snapshot: ServerListSnapshot): Promise<void>;
}

export interface ServerListQueryOptions {
  forceRefresh?: boolean;
  waitUntil?: (promise: Promise<any>) => void;
}

export interface ServerListServiceResponse {
  snapshot: ServerListSnapshot;
  cacheStatus: ServerCacheStatus;
}

export interface PackageUsageQuery {
  name: string;
  type: string;
  provides?: string[];
  limit?: number;
}

export type ServerPackageUsageResult = ServerPackageUsageResponse;
export type ServerEntry = PublicServerEntry;

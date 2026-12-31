import { matchesPackageOnServer } from '../../../../src/app/core/domain/server-fuzzy-search.domain';
import { ServerListSnapshot, ServerPackageUsageResponse } from '../../../../src/app/core/models/server.model';
import { runSingleflight } from '../edge-cache';
import {
  PackageUsageQuery,
  ServerListCacheStore,
  ServerListNormalizer,
  ServerListQueryOptions,
  ServerListServiceResponse,
  ServerListSnapshotRepository,
  ServerListSourceProvider
} from './types';

const FORCE_REFRESH_COOLDOWN_MS = 10_000;

/**
 * Application service orchestrating Edge SWR cache, singleflight upstream refresh,
 * and Cloudflare D1 snapshot failover following Dependency Inversion (SOLID).
 */
export class ServerListApplicationService {
  constructor(
    private readonly provider: ServerListSourceProvider,
    private readonly normalizer: ServerListNormalizer,
    private readonly cache: ServerListCacheStore,
    private readonly repository: ServerListSnapshotRepository
  ) {}

  private async refreshFromUpstreamAndPersist(
    waitUntil?: (promise: Promise<any>) => void
  ): Promise<ServerListSnapshot> {
    const raw = await this.provider.fetchRaw();
    const fetchedAtIso = new Date().toISOString();
    const snapshot = this.normalizer.normalize(raw, fetchedAtIso, 'upstream', false);

    await this.cache.write(snapshot);

    const persistTask = this.repository.saveLatest(snapshot).catch(() => {});
    if (typeof waitUntil === 'function') {
      waitUntil(persistTask);
    } else {
      await persistTask;
    }

    return snapshot;
  }

  async getSnapshot(options: ServerListQueryOptions = {}): Promise<ServerListServiceResponse> {
    const { forceRefresh = false, waitUntil } = options;

    if (!forceRefresh) {
      const cached = await this.cache.readSwr(waitUntil, () =>
        this.refreshFromUpstreamAndPersist(undefined).catch(() => null)
      );
      if (cached) {
        return {
          snapshot: cached.snapshot,
          cacheStatus: cached.status
        };
      }
    } else {
      const recent = await this.cache.readSwr(undefined, async () => null);
      if (recent && recent.status === 'HIT-EDGE') {
        const fetchedMs = Date.parse(recent.snapshot.fetched_at || '');
        if (Number.isFinite(fetchedMs) && Date.now() - fetchedMs < FORCE_REFRESH_COOLDOWN_MS) {
          return {
            snapshot: recent.snapshot,
            cacheStatus: 'HIT-EDGE'
          };
        }
      }
    }

    try {
      const snapshot = await runSingleflight('public-serverlist-refresh', () =>
        this.refreshFromUpstreamAndPersist(waitUntil)
      );
      return {
        snapshot,
        cacheStatus: 'UPSTREAM'
      };
    } catch (upstreamError) {
      const d1Fallback = await this.repository.readLatest();
      if (d1Fallback) {
        return {
          snapshot: d1Fallback,
          cacheStatus: 'D1-SNAPSHOT'
        };
      }
      throw new Error(
        `Public server list is temporarily unavailable: ${upstreamError instanceof Error ? upstreamError.message : 'upstream error'}`
      );
    }
  }

  getServersUsingPackage(
    snapshot: ServerListSnapshot,
    query: PackageUsageQuery
  ): ServerPackageUsageResponse {
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 30)));
    const matched = snapshot.list
      .filter(server => matchesPackageOnServer(server, query.name, query.type, query.provides))
      .sort((a, b) => b.clients - a.clients || a.rank - b.rank);

    let totalPlayers = 0;
    for (const s of matched) {
      totalPlayers += s.clients;
    }

    return {
      package: query.name,
      type: query.type,
      fetched_at: snapshot.fetched_at,
      stale: snapshot.stale,
      total_servers: matched.length,
      total_players: totalPlayers,
      servers: matched.slice(0, limit)
    };
  }
}

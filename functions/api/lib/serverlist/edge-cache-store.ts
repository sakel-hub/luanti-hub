import { ServerListSnapshot } from '../../../../src/app/core/models/server.model';
import { readEdgeCacheJsonSwr, writeEdgeCacheJson } from '../edge-cache';
import { ServerListCacheStore } from './types';

export const PUBLIC_SERVERS_CACHE_KEY = '/__api_public_servers_v1';
const FRESH_TTL_SECONDS = 20;
const SWR_GRACE_SECONDS = 60;

/**
 * Cloudflare Edge Cache + Isolate LRU SWR store for public server list snapshots.
 */
export class CloudflareEdgeServerCacheStore implements ServerListCacheStore {
  constructor(
    private readonly cacheKey = PUBLIC_SERVERS_CACHE_KEY,
    private readonly freshTtlSeconds = FRESH_TTL_SECONDS,
    private readonly swrGraceSeconds = SWR_GRACE_SECONDS
  ) {}

  async readSwr(
    waitUntil: ((promise: Promise<any>) => void) | undefined,
    refreshFn: () => Promise<ServerListSnapshot | null>
  ): Promise<{ snapshot: ServerListSnapshot; status: 'HIT-EDGE' | 'STALE-EDGE' } | null> {
    const hit = await readEdgeCacheJsonSwr<ServerListSnapshot>(
      this.cacheKey,
      waitUntil,
      refreshFn,
      (data) => Boolean(data && Array.isArray(data.list))
    );
    if (!hit) return null;
    return {
      snapshot: {
        ...hit.data,
        source: 'edge-cache',
        stale: hit.hitType === 'STALE-EDGE'
      },
      status: hit.hitType
    };
  }

  async write(snapshot: ServerListSnapshot): Promise<void> {
    await writeEdgeCacheJson(
      this.cacheKey,
      snapshot,
      this.freshTtlSeconds,
      this.swrGraceSeconds
    );
  }
}

import { ServerListSnapshot } from '../../../../src/app/core/models/server.model';
import { ServerListSnapshotRepository } from './types';

const SNAPSHOT_ROW_ID = 'public_luanti';
const DEFAULT_WRITE_THROTTLE_MS = 60_000;

let schemaInitialized = false;
let lastIsolateWriteAt = 0;

/**
 * Resets isolate-level guards (intended for unit tests).
 */
export function resetD1ServerListRepositoryState(): void {
  schemaInitialized = false;
  lastIsolateWriteAt = 0;
}

/**
 * Cloudflare D1 snapshot persistence for fast degraded fallback and cold-start resilience.
 * Writes are throttled to at most once per minute to conserve D1 write quota.
 */
export class D1ServerListSnapshotRepository implements ServerListSnapshotRepository {
  constructor(
    private readonly db: any,
    private readonly throttleMs = DEFAULT_WRITE_THROTTLE_MS
  ) {}

  private async ensureTable(): Promise<boolean> {
    if (!this.db || typeof this.db.prepare !== 'function') return false;
    if (schemaInitialized) return true;
    try {
      await this.db
        .prepare(
          `CREATE TABLE IF NOT EXISTS server_list_snapshots (
            id TEXT PRIMARY KEY,
            fetched_at DATETIME NOT NULL,
            total_servers INTEGER NOT NULL DEFAULT 0,
            total_clients INTEGER NOT NULL DEFAULT 0,
            snapshot_json TEXT NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`
        )
        .run();
      schemaInitialized = true;
      return true;
    } catch {
      return false;
    }
  }

  async readLatest(): Promise<ServerListSnapshot | null> {
    if (!(await this.ensureTable())) return null;
    try {
      const row = await this.db
        .prepare(
          `SELECT fetched_at, total_servers, total_clients, snapshot_json
           FROM server_list_snapshots
           WHERE id = ?
           LIMIT 1`
        )
        .bind(SNAPSHOT_ROW_ID)
        .first();
      if (!row || typeof row.snapshot_json !== 'string') return null;
      const parsed = JSON.parse(row.snapshot_json) as ServerListSnapshot;
      if (!parsed || !Array.isArray(parsed.list)) return null;
      return {
        ...parsed,
        fetched_at: String(row.fetched_at || parsed.fetched_at || new Date().toISOString()),
        source: 'd1-snapshot',
        stale: true
      };
    } catch {
      return null;
    }
  }

  async saveLatest(snapshot: ServerListSnapshot): Promise<void> {
    if (!snapshot || !Array.isArray(snapshot.list) || snapshot.list.length === 0) return;
    const now = Date.now();
    if (this.throttleMs > 0 && lastIsolateWriteAt > 0 && now - lastIsolateWriteAt < this.throttleMs) {
      return;
    }
    if (!(await this.ensureTable())) return;
    const minAgeSeconds = Math.max(0, Math.floor(this.throttleMs / 1000));
    try {
      const serialized = JSON.stringify({
        ...snapshot,
        source: 'd1-snapshot',
        stale: false
      });
      await this.db
        .prepare(
          `INSERT INTO server_list_snapshots (id, fetched_at, total_servers, total_clients, snapshot_json, updated_at)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(id) DO UPDATE SET
             fetched_at = excluded.fetched_at,
             total_servers = excluded.total_servers,
             total_clients = excluded.total_clients,
             snapshot_json = excluded.snapshot_json,
             updated_at = CURRENT_TIMESTAMP
           WHERE (strftime('%s', 'now') - strftime('%s', server_list_snapshots.updated_at)) >= ?`
        )
        .bind(
          SNAPSHOT_ROW_ID,
          snapshot.fetched_at,
          snapshot.total.servers,
          snapshot.total.clients,
          serialized,
          minAgeSeconds
        )
        .run();
      lastIsolateWriteAt = now;
    } catch {
      // Ignore non-fatal D1 persistence errors
    }
  }
}

import { D1ServerListSnapshotRepository } from './lib/serverlist/d1-repository';
import { CloudflareEdgeServerCacheStore } from './lib/serverlist/edge-cache-store';
import { DefaultServerListNormalizer } from './lib/serverlist/normalizer';
import { ServerListApplicationService } from './lib/serverlist/service';
import { LuantiOrgServerListProvider } from './lib/serverlist/upstream-provider';

interface Env {
  DB?: any;
}

interface ServersContext {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<any>) => void;
}

function createServerListService(env: Env): ServerListApplicationService {
  return new ServerListApplicationService(
    new LuantiOrgServerListProvider(),
    new DefaultServerListNormalizer(),
    new CloudflareEdgeServerCacheStore(),
    new D1ServerListSnapshotRepository(env?.DB)
  );
}

/**
 * GET /api/servers
 * Public read-only Edge-cached & D1-backed proxy for https://servers.luanti.org/list.
 * Optional query parameters:
 *   - ?package=<name>&type=<game|mod|modpack>&provides=<a,b>&limit=<1..100>
 *   - ?refresh=1 (coalesced via singleflight)
 */
export async function onRequestGet(context: ServersContext): Promise<Response> {
  const url = new URL(context.request.url);
  const packageParam = (url.searchParams.get('package') || '').trim();
  const typeParam = (url.searchParams.get('type') || 'mod').trim().toLowerCase();
  const providesParam = (url.searchParams.get('provides') || '')
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);
  const limitRaw = Number(url.searchParams.get('limit') || '30');
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.trunc(limitRaw))) : 30;
  const forceRefresh = url.searchParams.get('refresh') === '1';

  const service = createServerListService(context.env);

  try {
    const { snapshot, cacheStatus } = await service.getSnapshot({
      forceRefresh,
      waitUntil: context.waitUntil
    });

    const payload = packageParam
      ? service.getServersUsingPackage(snapshot, {
          name: packageParam,
          type: typeParam,
          provides: providesParam,
          limit
        })
      : snapshot;

    const cacheControl =
      cacheStatus === 'D1-SNAPSHOT'
        ? 'public, max-age=10, s-maxage=15, stale-while-revalidate=60'
        : 'public, max-age=15, s-maxage=20, stale-while-revalidate=60';

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': cacheControl,
        'X-LuantiHub-ServerList-Source': cacheStatus
      }
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        error: err?.message || 'Public server list is temporarily unavailable.'
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store'
        }
      }
    );
  }
}

export async function onRequestHead(context: ServersContext): Promise<Response> {
  const res = await onRequestGet(context);
  return new Response(null, {
    status: res.status,
    headers: res.headers
  });
}

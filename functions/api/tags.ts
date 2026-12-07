import { getCategoryTagIndex, getUnifiedCatalogTags } from './lib/upstream';

export async function onRequestGet(context?: { request?: Request; env?: { DB?: any } }) {
  const indexParam = context?.request?.url
    ? new URL(context.request.url).searchParams.get('index')?.trim().toLowerCase()
    : undefined;

  if (indexParam === 'game' || indexParam === 'txp' || indexParam === 'mod') {
    const payload = await getCategoryTagIndex(indexParam, context?.env?.DB);
    return new Response(JSON.stringify(payload), {
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400'
      }
    });
  }

  const tags = await getUnifiedCatalogTags(context?.env?.DB);

  return new Response(JSON.stringify(tags), {
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=1800, s-maxage=3600'
    }
  });
}

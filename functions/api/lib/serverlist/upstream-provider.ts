import { ServerListSourceProvider } from './types';

export const DEFAULT_SERVERLIST_UPSTREAM_URL = 'https://servers.luanti.org/list';
const DEFAULT_TIMEOUT_MS = 4500;

/**
 * Fetches the live public server list JSON from servers.luanti.org with strict timeout and shape validation.
 */
export class LuantiOrgServerListProvider implements ServerListSourceProvider {
  readonly name = 'luanti-org';

  constructor(
    private readonly url = DEFAULT_SERVERLIST_UPSTREAM_URL,
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS
  ) {}

  async fetchRaw(): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'LuantiHub-Proxy/1.0 (+https://luantihub.org)'
        },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`Upstream serverlist returned HTTP ${response.status}`);
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('json')) {
        throw new Error(`Unexpected serverlist content-type: ${contentType}`);
      }
      const json = await response.json();
      if (!json || typeof json !== 'object' || !Array.isArray((json as any).list)) {
        throw new Error('Upstream serverlist JSON payload is missing a valid list array');
      }
      return json;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Open/Closed failover provider that tries an ordered list of upstream server list sources.
 */
export class CompositeServerListProvider implements ServerListSourceProvider {
  readonly name: string;

  constructor(private readonly providers: readonly ServerListSourceProvider[]) {
    this.name = providers.map(p => p.name).join('+') || 'empty';
  }

  async fetchRaw(): Promise<unknown> {
    let lastError: unknown = new Error('No serverlist upstream providers configured');
    for (const provider of this.providers) {
      try {
        return await provider.fetchRaw();
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }
}

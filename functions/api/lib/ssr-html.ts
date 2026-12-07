export interface SsrAssetsEnvBinding {
  fetch: (req: Request | URL | string) => Promise<Response>;
}

const DEFAULT_SPA_FALLBACK_HTML =
  '<!doctype html><html lang="en"><head><title>Luanti Hub</title><meta name="description" content="" /><meta name="keywords" content="" /><link rel="canonical" id="canonical-link" href="https://luantihub.org/" /><meta property="og:title" content="" /><meta property="og:description" content="" /><meta property="og:url" content="" /><meta property="og:image" content="" /><meta name="twitter:title" content="" /><meta name="twitter:description" content="" /><meta name="twitter:image" content="" /></head><body><app-root><main class="sr-only"></main></app-root></body></html>';

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function fetchSpaShellHtml(
  assets: SsrAssetsEnvBinding | undefined,
  origin: string
): Promise<string> {
  if (!assets || typeof assets.fetch !== 'function') {
    return DEFAULT_SPA_FALLBACK_HTML;
  }
  const assetUrl = new URL('/', origin);
  let assetRes = await assets.fetch(
    new Request(assetUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    })
  );
  if (assetRes.status >= 300 && assetRes.status < 400) {
    const redirectLoc = assetRes.headers.get('Location') || '/';
    assetRes = await assets.fetch(
      new Request(new URL(redirectLoc, origin).toString(), {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      })
    );
  }
  return await assetRes.text();
}

export function injectSsrSeoIntoHtml(
  html: string,
  opts: {
    fullTitle: string;
    description: string;
    keywordsContent: string;
    canonicalUrl: string;
    imageUrl: string;
    semanticBodyHtml: string;
    scriptBlock: string;
  }
): string {
  const safeTitle = escapeHtml(opts.fullTitle);
  const safeDesc = escapeHtml(opts.description);
  const safeKeywords = escapeHtml(opts.keywordsContent);
  const safeCanonical = escapeHtml(opts.canonicalUrl);
  const safeImage = escapeHtml(opts.imageUrl);

  return html
    .replace(/\s*<link\s+rel="alternate"\s+hreflang="[^"]*"[^>]*?>/gi, '')
    .replace(/\s*<script[^>]*id="home-faq-jsonld"[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="keywords" content="${safeKeywords}" />`
    )
    .replace(
      /<link\s+rel="canonical"[^>]*?>/i,
      () => `<link rel="canonical" id="canonical-link" href="${safeCanonical}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:url" content="${safeCanonical}" />`
    )
    .replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta property="og:image" content="${safeImage}" />`
    )
    .replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="twitter:image" content="${safeImage}" />`
    )
    .replace(
      /<main\s+class="sr-only">[\s\S]*?<\/main>/i,
      () => `<main class="sr-only">${opts.semanticBodyHtml}</main>`
    )
    .replace(/<\/head>/i, () => `${opts.scriptBlock}</head>`);
}

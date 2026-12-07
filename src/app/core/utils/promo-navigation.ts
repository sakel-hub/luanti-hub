import type { Router } from '@angular/router';

/**
 * Validates a promotional CTA URL against unsafe protocols/protocol-relative paths
 * and navigates internally via Angular Router or opens external HTTPS links safely.
 */
export function navigateSafePromoUrl(rawUrl: string, router?: Router | null): void {
  const raw = (rawUrl || '').trim();
  if (!raw) return;

  let targetPath = raw;
  if (raw.startsWith('//') || raw.startsWith('/\\') || /^(?:javascript|data|vbscript):/i.test(raw)) {
    return;
  }
  if (typeof window !== 'undefined' && (raw.startsWith('https://') || raw.startsWith('http://'))) {
    try {
      const parsed = new URL(raw);
      if (parsed.origin === window.location.origin) {
        targetPath = parsed.pathname + parsed.search + parsed.hash;
      } else if (parsed.protocol === 'https:') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
        return;
      } else {
        return;
      }
    } catch {
      return;
    }
  }

  if (!targetPath.startsWith('/')) {
    targetPath = `/${targetPath}`;
  }
  if (targetPath.startsWith('//') || targetPath.startsWith('/\\')) {
    return;
  }

  if (router) {
    router.navigateByUrl(targetPath).catch(() => {});
  } else if (typeof window !== 'undefined') {
    window.location.href = targetPath;
  }
}

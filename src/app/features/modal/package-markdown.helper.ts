import { SecurityContext } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { marked } from 'marked';
import { isUntrustedTunnelOrPrivateHost } from '../../core/config/git-providers.config';

export function getSafeExternalHref(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isUntrustedTunnelOrPrivateHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getExternalHostLabel(rawUrl?: string | null): string {
  const safe = getSafeExternalHref(rawUrl);
  if (!safe) return '';
  try {
    return new URL(safe).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function decodeHtmlAttrEntities(raw: string): string {
  return (raw || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function sanitizeMarkdownImgSrc(rawSrc: string): string | null {
  const trimmed = decodeHtmlAttrEntities(rawSrc)
    .trim()
    .replace(/[\u0000-\u001F\u007F]/g, '');
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  if (trimmed.startsWith('/')) {
    if (/^\/api\/packages\?proxy_image=/i.test(trimmed)) {
      try {
        const proxyCheck = new URL(trimmed, 'https://luantihub.org');
        const proxiedTarget = proxyCheck.searchParams.get('proxy_image') || '';
        const parsedTarget = new URL(proxiedTarget);
        if (
          parsedTarget.protocol === 'https:' &&
          !parsedTarget.username &&
          !parsedTarget.password &&
          !isUntrustedTunnelOrPrivateHost(parsedTarget.hostname)
        ) {
          return `${proxyCheck.pathname}${proxyCheck.search}`;
        }
      } catch {
        return null;
      }
      return null;
    }
    return /^\/api\/git-image\b/i.test(trimmed) || /^\/[a-zA-Z0-9._/-]+$/.test(trimmed)
      ? trimmed
      : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isUntrustedTunnelOrPrivateHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseSafeMarkdownHtml(markdownText: string, sanitizer: DomSanitizer): string {
  try {
    const rawHtml = marked.parse(markdownText, { async: false }) as string;
    const preCleanedHtml = rawHtml
      .replace(
        /<(script|iframe|object|embed|style|form|svg|math|video|audio|source|track|applet|meta|link|base|template|noscript)[\s\S]*?>[\s\S]*?<\/\1>/gi,
        ''
      )
      .replace(
        /<(script|iframe|object|embed|style|form|svg|math|video|audio|source|track|applet|meta|link|base|template|noscript)[^>]*\/?>/gi,
        ''
      )
      .replace(/(?:[\s/"']+)on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
        const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        const candidate = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '') : '';
        const safeSrc = sanitizeMarkdownImgSrc(candidate);
        if (!safeSrc) return '';
        const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const safeAlt = decodeHtmlAttrEntities(altMatch ? (altMatch[1] ?? altMatch[2] ?? '') : '')
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        const encodedSrc = safeSrc.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        return `<img src="${encodedSrc}" alt="${safeAlt}">`;
      })
      .replace(/<a\b([^>]*)>/gi, (_full, attrs: string) => {
        const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        const candidate = decodeHtmlAttrEntities(
          hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : ''
        ).trim();
        if (!candidate) return '<a>';
        if (candidate.startsWith('#')) {
          const safeAnchor = candidate.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
          return `<a href="${safeAnchor}">`;
        }
        const safeExt = getSafeExternalHref(candidate);
        if (!safeExt) return '<a href="#">';
        const encodedHref = safeExt.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        return `<a href="${encodedHref}" rel="noopener noreferrer">`;
      });
    return sanitizer.sanitize(SecurityContext.HTML, preCleanedHtml) ?? '';
  } catch {
    const escaped = (markdownText || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    return `<p>${escaped}</p>`;
  }
}

export function normalizeTextForDedup(text: string): string {
  return (text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`~>-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

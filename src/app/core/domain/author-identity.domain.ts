export interface CanonicalAuthorIdentity {
  canonicalSlug: string;
  displayName: string;
  baseAuthor: string;
  isSakel: boolean;
}

export function normalizeBaseAuthorHandle(rawAuthor: string): string {
  return String(rawAuthor || '')
    .trim()
    .replace(/[-_](?:hub|git|dev|lab|mods?)$/i, '');
}

/**
 * Resolves a creator's canonical LuantiHub identity, consolidating forge mirror handle suffixes
 * (`-hub`, `-git`, `-dev`, `-lab`, `-mod`, `-mods`) and flagship creator canonical casing.
 */
export function resolveCanonicalAuthorIdentity(
  rawAuthor: string,
  explicitDisplayName?: string | null
): CanonicalAuthorIdentity {
  const trimmed = String(rawAuthor || '').trim();
  const baseAuthor = normalizeBaseAuthorHandle(trimmed) || trimmed;
  const isSakel = baseAuthor.toLowerCase() === 'sakel';
  if (isSakel) {
    return {
      canonicalSlug: 'SaKeL',
      displayName: 'SaKeL',
      baseAuthor: 'sakel',
      isSakel: true
    };
  }
  const cleanExplicit = String(explicitDisplayName || '').trim();
  const displayName = cleanExplicit || baseAuthor || trimmed;
  const canonicalSlug = !/\s/.test(displayName) ? displayName : trimmed;
  return {
    canonicalSlug,
    displayName,
    baseAuthor: baseAuthor.toLowerCase(),
    isSakel: false
  };
}

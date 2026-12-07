/**
 * Escapes HTML/script breakout characters and Unicode line separators so JSON-LD and
 * SSR bootstrap payloads can be embedded safely inside `<script>` tags.
 */
export function serializeSafeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

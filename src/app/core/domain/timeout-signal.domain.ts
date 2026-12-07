/**
 * Builds a declarative deadline `AbortSignal` using `AbortSignal.timeout(ms)` and,
 * when an external signal is provided, combines them via `AbortSignal.any(...)`.
 */
export function createTimeoutSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(Math.max(1, Math.trunc(timeoutMs)));
  if (externalSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return timeoutSignal;
}

/**
 * Returns true for expected request/operation cancellation errors (`AbortError` and `TimeoutError`).
 */
export function isAbortOrTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = 'name' in error ? String((error as { name?: unknown }).name || '') : '';
  return name === 'AbortError' || name === 'TimeoutError';
}

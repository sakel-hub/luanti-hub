import { normalizeRawServerListSnapshot } from '../../../../src/app/core/domain/server-text.domain';
import { ServerListSnapshot } from '../../../../src/app/core/models/server.model';
import { ServerListNormalizer } from './types';

/**
 * Default normalizer delegating to the pure shared domain normalizer so Edge & client stay identical.
 */
export class DefaultServerListNormalizer implements ServerListNormalizer {
  normalize(
    raw: unknown,
    fetchedAtIso: string,
    source: ServerListSnapshot['source'],
    stale = false
  ): ServerListSnapshot {
    return normalizeRawServerListSnapshot(raw, fetchedAtIso, source, stale);
  }
}

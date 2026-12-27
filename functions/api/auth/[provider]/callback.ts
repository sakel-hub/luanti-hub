import {
  createSessionToken,
  verifySessionToken,
  SessionTokenClaims,
  parseOAuthStateToken,
  deriveOAuthPkceVerifier,
  sanitizeRelativeReturnPath,
  buildSessionCookie,
  buildClearOAuthStateCookies,
  parseCookies,
  getCookieValues,
  hasMatchingOAuthStateCookie,
  checkIsAdmin,
  resolveUniqueCandidateUsername,
  mergeSecondaryUserIntoPrimary,
  reconcileAndMergeUserAccount,
  invalidateCachedAuthMePayload,
  cleanEnvValue,
  resolveOAuthRedirectUri,
  resolveContentDbOAuthConfig,
  resolveContentDbUserProfile,
  buildProviderFallbackProfileUrls
} from '../lib/session';
import {
  fetchWithAnubisSupport,
  buildAuthorProfileEdgeCacheKey,
  invalidateEdgeCacheKeys
} from '../../lib/upstream';
import { syncVerifiedAuthorGitPackages } from '../../lib/author-git-sync';

interface Env {
  DB?: any;
  CODEBERG_CLIENT_ID?: string;
  CODEBERG_CLIENT_SECRET?: string;
  CODEBERG_REDIRECT_URI?: string;
  MESEHUB_CLIENT_ID?: string;
  MESEHUB_CLIENT_SECRET?: string;
  MESEHUB_REDIRECT_URI?: string;
  GITLAB_CLIENT_ID?: string;
  GITLAB_CLIENT_SECRET?: string;
  GITLAB_REDIRECT_URI?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_REDIRECT_URI?: string;
  CONTENTDB_CLIENT_ID?: string;
  CONTENTDB_CLIENT_SECRET?: string;
  CONTENTDB_REDIRECT_URI?: string;
  SESSION_SECRET?: string;
  ADMIN_USERS?: string;
}

const USER_AGENT = 'LuantiHub/1.0 (+https://luantihub.org)';

// Deduplicate concurrent/retried OAuth callback requests within the same Worker isolate
const inFlightOAuthCodes = new Map<string, Promise<string>>();
const completedOAuthCodes = new Map<string, { userId: string; expiresAt: number }>();
const verifiedOAuthClaimsByUserId = new Map<string, Partial<SessionTokenClaims>>();

function pruneBoundedMap<K, V>(map: Map<K, V>, maxEntries = 500): void {
  if (map.size <= maxEntries) return;
  const excess = map.size - maxEntries;
  let removed = 0;
  for (const k of map.keys()) {
    map.delete(k);
    removed++;
    if (removed >= excess) break;
  }
}

function getOAuthCodeEdgeCacheUrl(provider: string, code: string, stateBinding: string): string {
  return `https://cache.luantihub.internal/__oauth_code/${encodeURIComponent(provider)}/${encodeURIComponent(code)}/${encodeURIComponent(stateBinding)}`;
}

async function readCompletedOAuthCodeFromEdgeCache(
  provider: string,
  code: string,
  stateBinding: string
): Promise<string | null> {
  const cachedCodeKey = `${provider}:${code}:${stateBinding}`;
  const inMemory = completedOAuthCodes.get(cachedCodeKey);
  if (inMemory && Date.now() < inMemory.expiresAt) {
    return inMemory.userId;
  }
  try {
    const cacheStorage = (globalThis as any).caches?.default;
    if (!cacheStorage) return null;
    const cachedRes = await cacheStorage.match(
      new Request(getOAuthCodeEdgeCacheUrl(provider, code, stateBinding))
    );
    if (!cachedRes || !cachedRes.ok) return null;
    const data = await cachedRes.json() as { userId?: string };
    if (data?.userId) {
      pruneBoundedMap(completedOAuthCodes, 500);
      completedOAuthCodes.set(cachedCodeKey, {
        userId: data.userId,
        expiresAt: Date.now() + 90_000
      });
      return data.userId;
    }
  } catch {
    // Ignore Cache API errors in local/non-Worker environments
  }
  return null;
}

async function writeCompletedOAuthCodeToEdgeCache(
  provider: string,
  code: string,
  stateBinding: string,
  userId: string
): Promise<void> {
  const cachedCodeKey = `${provider}:${code}:${stateBinding}`;
  pruneBoundedMap(completedOAuthCodes, 500);
  completedOAuthCodes.set(cachedCodeKey, {
    userId,
    expiresAt: Date.now() + 90_000
  });
  try {
    const cacheStorage = (globalThis as any).caches?.default;
    if (!cacheStorage) return;
    const res = new Response(JSON.stringify({ userId }), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=90'
      }
    });
    await cacheStorage.put(new Request(getOAuthCodeEdgeCacheUrl(provider, code, stateBinding)), res);
  } catch {
    // Ignore Cache API errors in local/non-Worker environments
  }
}

function computeOAuthRetryDelayMs(attempt: number, status: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.max(Math.round(seconds * 1000), 1000), 5500);
    }
    const parsedDate = Date.parse(trimmed);
    if (!Number.isNaN(parsedDate)) {
      const deltaMs = parsedDate - Date.now();
      if (deltaMs > 0) {
        return Math.min(Math.max(deltaMs, 1000), 5500);
      }
    }
  }

  const jitter = Math.floor(Math.random() * 250);
  if (status === 429 || status === 503) {
    // GitHub's web front-end `/login/oauth/access_token` per-IP burst window requires >1s cooldown
    const schedule = [1200, 2300, 3600, 5000];
    const base = schedule[Math.min(attempt, schedule.length - 1)];
    return base + jitter;
  }

  return 300 * (attempt + 1) + jitter;
}

async function exchangeOAuthTokenWithRetry(
  tokenUrl: string,
  params: Record<string, string>,
  providerLabel: string,
  allowJsonRetry = false,
  onBeforeRetry?: () => Promise<string | null>
): Promise<any> {
  const formBody = new URLSearchParams(params).toString();
  let lastStatus = 0;
  const maxAttempts = 5;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0 && onBeforeRetry) {
      const alreadyResolvedUserId = await onBeforeRetry();
      if (alreadyResolvedUserId) {
        return { __resolvedUserId: alreadyResolvedUserId };
      }
    }

    try {
      // Only switch to JSON body if a previous attempt failed with a non-rate-limit format error (e.g. 400/415)
      const useJson = allowJsonRetry && attempt === 1 && lastStatus !== 429 && lastStatus !== 503;
      const res = await fetchWithAnubisSupport(tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': useJson ? 'application/json' : 'application/x-www-form-urlencoded',
          'Accept': 'application/json',
          'User-Agent': USER_AGENT
        },
        body: useJson ? JSON.stringify(params) : formBody
      });

      lastStatus = res.status;
      if (res.ok) {
        const rawText = await res.text();
        const trimmedLower = rawText.trim().toLowerCase();
        if (
          rawText.includes('anubis_challenge') ||
          trimmedLower.startsWith('<!doctype') ||
          trimmedLower.startsWith('<html')
        ) {
          throw new Error(`${providerLabel} returned an anti-bot challenge page instead of OAuth token JSON`);
        }
        try {
          return JSON.parse(rawText);
        } catch {
          const parsedForm = new URLSearchParams(rawText);
          if (parsedForm.has('access_token') || parsedForm.has('error')) {
            return {
              access_token: parsedForm.get('access_token') || undefined,
              error: parsedForm.get('error') || undefined,
              error_description: parsedForm.get('error_description') || undefined
            };
          }
          throw new Error(`${providerLabel} returned invalid token payload`);
        }
      }

      // Fail fast on non-transient client/grant 400/401 responses (unless allowJsonRetry needs 1 JSON fallback)
      if ((lastStatus === 400 || lastStatus === 401) && !(allowJsonRetry && attempt === 0)) {
        const errText = await res.text().catch(() => '');
        try {
          const parsedErr = JSON.parse(errText);
          if (parsedErr && (parsedErr.error || parsedErr.error_description || parsedErr.success === false)) {
            return {
              ...parsedErr,
              error: parsedErr.error || 'invalid_grant',
              error_description: parsedErr.error_description || parsedErr.message || parsedErr.error
            };
          }
        } catch {
          const parsedForm = new URLSearchParams(errText);
          if (parsedForm.has('error')) {
            return {
              error: parsedForm.get('error') || 'invalid_grant',
              error_description: parsedForm.get('error_description') || undefined
            };
          }
        }
        const authClientErr: any = new Error(`${providerLabel} token exchange failed (HTTP ${lastStatus})`);
        authClientErr.httpStatus = lastStatus;
        throw authClientErr;
      }

      // Retry on 429 Too Many Requests, 403/408/5xx, or transient upstream proxy errors
      if (attempt < maxAttempts - 1) {
        const delayMs = computeOAuthRetryDelayMs(attempt, lastStatus, res.headers?.get?.('Retry-After') || null);
        await new Promise(resolve => setTimeout(resolve, delayMs));
        continue;
      }
    } catch (err: any) {
      if (attempt === maxAttempts - 1) {
        throw err;
      }
      const delayMs = computeOAuthRetryDelayMs(attempt, lastStatus, null);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  const rateLimitError: any = new Error(`${providerLabel} token exchange failed (HTTP ${lastStatus || 'network error'})`);
  rateLimitError.httpStatus = lastStatus;
  throw rateLimitError;
}

function buildReturnRedirectUrl(
  returnOrigin: string,
  returnTo: string | undefined,
  extraParams: Record<string, string>
): string {
  const safePath = sanitizeRelativeReturnPath(returnTo) || '/';
  const target = new URL(safePath, returnOrigin);
  for (const [k, v] of Object.entries(extraParams)) {
    target.searchParams.set(k, v);
  }
  return target.toString();
}

async function buildSuccessRedirectResponse(
  returnOrigin: string,
  requestUrl: URL,
  userId: string,
  sessionSecret?: string,
  returnTo?: string
): Promise<Response> {
  const claims = verifiedOAuthClaimsByUserId.get(userId);
  const sessionToken = await createSessionToken(userId, sessionSecret, claims);
  const headers = new Headers();
  const redirectTarget = buildReturnRedirectUrl(returnOrigin, returnTo, { auth_success: '1' });
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  headers.append('Set-Cookie', buildSessionCookie(sessionToken, requestUrl, 86400 * 30));
  for (const clearCookie of buildClearOAuthStateCookies(requestUrl)) {
    headers.append('Set-Cookie', clearCookie);
  }
  headers.set('Location', redirectTarget);
  return new Response(null, { status: 302, headers });
}

function buildErrorRedirectResponse(
  returnOrigin: string,
  requestUrl: URL,
  errorCode: string,
  provider: string,
  returnTo?: string
): Response {
  const errorRedirectUrl = buildReturnRedirectUrl(returnOrigin, returnTo, {
    auth_error: errorCode,
    provider
  });
  const headers = new Headers();
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  for (const clearCookie of buildClearOAuthStateCookies(requestUrl)) {
    headers.append('Set-Cookie', clearCookie);
  }
  headers.set('Location', errorRedirectUrl);
  return new Response(null, { status: 302, headers });
}

export async function onRequestGet(context: {
  params: { provider: string };
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<any>) => void;
}) {
  const { provider } = context.params;
  const url = new URL(context.request.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const cookies = parseCookies(context.request);
  const sessionSecret = cleanEnvValue(context.env.SESSION_SECRET) || undefined;
  const stateMeta = await parseOAuthStateToken(stateParam, provider, sessionSecret);
  const returnOrigin = stateMeta.origin || url.origin;
  const returnTo = stateMeta.valid ? stateMeta.returnTo : undefined;
  const cdbOAuthCfg = resolveContentDbOAuthConfig(context.env, url.origin);
  const defaultRedirectUri = `${url.origin}/api/auth/${provider}/callback`;
  const redirectUriByProvider: Record<string, string | undefined> = {
    codeberg: resolveOAuthRedirectUri(context.env.CODEBERG_REDIRECT_URI, url.origin, 'codeberg'),
    mesehub: resolveOAuthRedirectUri(context.env.MESEHUB_REDIRECT_URI, url.origin, 'mesehub'),
    gitlab: resolveOAuthRedirectUri(context.env.GITLAB_REDIRECT_URI, url.origin, 'gitlab'),
    github: resolveOAuthRedirectUri(context.env.GITHUB_REDIRECT_URI, url.origin, 'github'),
    contentdb: cdbOAuthCfg.redirectUri
  };
  const redirectUri = redirectUriByProvider[provider] || defaultRedirectUri;

  if (!code) {
    let cancelOrigin = returnOrigin;
    let cancelReturnTo = returnTo;
    const upstreamError = (url.searchParams.get('error') || '').trim();
    const upstreamErrorDesc = (url.searchParams.get('error_description') || '').trim();
    // ContentDB redirects to `/callback` with zero query params when the user cancels;
    // recover `returnOrigin` and `returnTo` from any valid signed `lh_oauth_state` cookie.
    if (!stateMeta.valid) {
      for (const candidateState of getCookieValues(context.request, 'lh_oauth_state')) {
        const cookieStateMeta = await parseOAuthStateToken(candidateState, provider, sessionSecret);
        if (cookieStateMeta.valid) {
          cancelOrigin = cookieStateMeta.origin || cancelOrigin;
          cancelReturnTo = cookieStateMeta.returnTo;
          break;
        }
      }
    }
    const lowerErr = upstreamError.toLowerCase();
    const lowerDesc = upstreamErrorDesc.toLowerCase();
    if (
      (provider === 'codeberg' || provider === 'mesehub') &&
      lowerDesc.includes('grant exists with different scope')
    ) {
      const retryHeaders = new Headers();
      retryHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      for (const clearCookie of buildClearOAuthStateCookies(url)) {
        retryHeaders.append('Set-Cookie', clearCookie);
      }
      retryHeaders.set(
        'Location',
        `${cancelOrigin}/api/auth/${provider}/login?legacy_scope=1${
          cancelReturnTo && cancelReturnTo !== '/'
            ? `&return_to=${encodeURIComponent(cancelReturnTo)}`
            : ''
        }`
      );
      return new Response(null, { status: 302, headers: retryHeaders });
    }
    let errorCode = 'auth_cancelled';
    if (
      !upstreamError ||
      lowerErr === 'access_denied' ||
      lowerErr === 'user_cancelled_login' ||
      lowerDesc.includes('cancel') ||
      lowerDesc.includes('denied')
    ) {
      errorCode = 'auth_cancelled';
    } else if (
      lowerErr === 'temporarily_unavailable' ||
      lowerDesc.includes('rate limit') ||
      lowerDesc.includes('429') ||
      lowerDesc.includes('503')
    ) {
      errorCode = 'provider_busy';
      console.error('[OAuth Authorize Busy]', {
        provider,
        error: upstreamError,
        errorDescription: upstreamErrorDesc.slice(0, 240)
      });
    } else {
      errorCode = 'provider_unavailable';
      console.error('[OAuth Authorize Error]', {
        provider,
        error: upstreamError,
        errorDescription: upstreamErrorDesc.slice(0, 240)
      });
    }
    return buildErrorRedirectResponse(cancelOrigin, url, errorCode, provider, cancelReturnTo);
  }

  const isCookieStateValid = hasMatchingOAuthStateCookie(context.request, stateParam);
  const isHmacStateValid = stateMeta.valid;

  if (!isHmacStateValid) {
    return buildErrorRedirectResponse(returnOrigin, url, 'session_expired', provider);
  }

  const existingSessionUserId = cookies['lh_session']
    ? await verifySessionToken(cookies['lh_session'], sessionSecret)
    : null;
  const stateBinding =
    isCookieStateValid && stateParam ? stateParam : cookies['lh_oauth_state'] || stateParam || '';

  // Fast-path: If this exact authorization code + state already completed moments ago (in-memory or Cloudflare Edge Cache).
  // When `lh_oauth_state` was already cleared by the initial callback response, only accept the replay if the browser
  // already holds the matching `lh_session` for `completedUserId` (preventing cross-site Login CSRF).
  const cachedCodeKey = `${provider}:${code}:${stateBinding}`;
  const completedUserId = await readCompletedOAuthCodeFromEdgeCache(provider, code, stateBinding);
  if (completedUserId && (isCookieStateValid || existingSessionUserId === completedUserId)) {
    return buildSuccessRedirectResponse(returnOrigin, url, completedUserId, sessionSecret, returnTo);
  }

  // Require BOTH cryptographically valid HMAC state AND matching browser `lh_oauth_state` cookie
  // to prevent OAuth Login CSRF and cross-site identity-linking account takeover.
  if (!isCookieStateValid) {
    return buildErrorRedirectResponse(returnOrigin, url, 'session_expired', provider);
  }

  // Fast-path: If this exact authorization code + state is currently being processed by a concurrent request
  const existingInFlight = inFlightOAuthCodes.get(cachedCodeKey);
  if (existingInFlight) {
    try {
      const resolvedUserId = await existingInFlight;
      return buildSuccessRedirectResponse(returnOrigin, url, resolvedUserId, sessionSecret, returnTo);
    } catch {
      // Fall through to standard flow if in-flight promise failed
    }
  }

  const checkEdgeCacheBeforeRetry = () => readCompletedOAuthCodeFromEdgeCache(provider, code, stateBinding);

  const pkceCodeVerifier =
    stateMeta.pkce && stateParam && sessionSecret
      ? await deriveOAuthPkceVerifier(stateParam, sessionSecret)
      : undefined;

  const processOAuthCallback = async (): Promise<string> => {
    let providerUserId = '';
    let providerUsername = '';
    let displayName = '';
    let avatarUrl = '';
    let profileUrl = '';

    // 1. Exchange OAuth code for Access Token & Profile
    if (provider === 'codeberg') {
      const tokenData = await exchangeOAuthTokenWithRetry(
        'https://codeberg.org/login/oauth/access_token',
        {
          client_id: cleanEnvValue(context.env.CODEBERG_CLIENT_ID),
          client_secret: cleanEnvValue(context.env.CODEBERG_CLIENT_SECRET),
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          ...(pkceCodeVerifier ? { code_verifier: pkceCodeVerifier } : {})
        },
        'Codeberg',
        true,
        checkEdgeCacheBeforeRetry
      );
      if (tokenData?.__resolvedUserId) return tokenData.__resolvedUserId;
      if (tokenData.error || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Codeberg token exchange failed');
      }
      const userRes = await fetch('https://codeberg.org/api/v1/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json'
        }
      });
      if (!userRes.ok) throw new Error('Codeberg user profile fetch failed');
      const user = await userRes.json() as any;
      providerUserId = String(user.id || user.username || '');
      providerUsername = user.username || user.login || '';
      displayName = user.full_name || providerUsername;
      avatarUrl = user.avatar_url || '';
      profileUrl = `https://codeberg.org/${providerUsername}`;

    } else if (provider === 'mesehub') {
      const tokenData = await exchangeOAuthTokenWithRetry(
        'https://git.minetest.land/login/oauth/access_token',
        {
          client_id: cleanEnvValue(context.env.MESEHUB_CLIENT_ID),
          client_secret: cleanEnvValue(context.env.MESEHUB_CLIENT_SECRET),
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          ...(pkceCodeVerifier ? { code_verifier: pkceCodeVerifier } : {})
        },
        'Mesehub',
        true,
        checkEdgeCacheBeforeRetry
      );
      if (tokenData?.__resolvedUserId) return tokenData.__resolvedUserId;
      if (tokenData.error || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Mesehub token exchange failed');
      }
      const userRes = await fetchWithAnubisSupport('https://git.minetest.land/api/v1/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json'
        }
      });
      if (!userRes.ok) throw new Error('Mesehub user profile fetch failed');
      const user = await userRes.json() as any;
      providerUserId = String(user.id || user.username || user.login || '');
      providerUsername = user.username || user.login || '';
      displayName = user.full_name || providerUsername;
      avatarUrl = user.avatar_url || `https://git.minetest.land/${providerUsername}.png`;
      profileUrl = `https://git.minetest.land/${providerUsername}`;

    } else if (provider === 'gitlab') {
      const tokenData = await exchangeOAuthTokenWithRetry(
        'https://gitlab.com/oauth/token',
        {
          client_id: cleanEnvValue(context.env.GITLAB_CLIENT_ID),
          client_secret: cleanEnvValue(context.env.GITLAB_CLIENT_SECRET),
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          ...(pkceCodeVerifier ? { code_verifier: pkceCodeVerifier } : {})
        },
        'GitLab',
        false,
        checkEdgeCacheBeforeRetry
      );
      if (tokenData?.__resolvedUserId) return tokenData.__resolvedUserId;
      if (tokenData.error || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'GitLab token exchange failed');
      }
      const userRes = await fetch('https://gitlab.com/api/v4/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json'
        }
      });
      if (!userRes.ok) throw new Error('GitLab user profile fetch failed');
      const user = await userRes.json() as any;
      providerUserId = String(user.id || '');
      providerUsername = user.username || '';
      displayName = user.name || providerUsername;
      avatarUrl = user.avatar_url || '';
      profileUrl = user.web_url || `https://gitlab.com/${providerUsername}`;

    } else if (provider === 'github') {
      const tokenData = await exchangeOAuthTokenWithRetry(
        'https://github.com/login/oauth/access_token',
        {
          client_id: cleanEnvValue(context.env.GITHUB_CLIENT_ID),
          client_secret: cleanEnvValue(context.env.GITHUB_CLIENT_SECRET),
          code,
          redirect_uri: redirectUri,
          ...(pkceCodeVerifier ? { code_verifier: pkceCodeVerifier } : {})
        },
        'GitHub',
        true,
        checkEdgeCacheBeforeRetry
      );
      if (tokenData?.__resolvedUserId) return tokenData.__resolvedUserId;
      if (tokenData.error || !tokenData.access_token) {
        // If a duplicate request hit another Worker isolate milliseconds after the code was already consumed,
        // check cross-isolate edge cache first, then fall back to existingSessionUserId if present
        if (tokenData.error === 'bad_verification_code') {
          await new Promise(resolve => setTimeout(resolve, 250));
          const cachedFromOtherIsolate = await readCompletedOAuthCodeFromEdgeCache(provider, code, stateBinding);
          if (cachedFromOtherIsolate) {
            return cachedFromOtherIsolate;
          }
          if (existingSessionUserId) {
            return existingSessionUserId;
          }
        }
        throw new Error(tokenData.error_description || tokenData.error || 'GitHub OAuth token missing');
      }
      const userRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/vnd.github+json'
        }
      });
      if (!userRes.ok) throw new Error('GitHub user profile fetch failed');
      const user = await userRes.json() as any;
      providerUserId = String(user.id || '');
      providerUsername = user.login || '';
      displayName = user.name || providerUsername;
      avatarUrl = user.avatar_url || `https://github.com/${providerUsername}.png`;
      profileUrl = user.html_url || `https://github.com/${providerUsername}`;

    } else if (provider === 'contentdb') {
      if (!cdbOAuthCfg.clientId || !cdbOAuthCfg.clientSecret) {
        throw new Error('ContentDB OAuth client credentials not configured');
      }
      const tokenData = await exchangeOAuthTokenWithRetry(
        'https://content.luanti.org/oauth/token/',
        {
          client_id: cdbOAuthCfg.clientId,
          client_secret: cdbOAuthCfg.clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri
        },
        'ContentDB',
        false,
        checkEdgeCacheBeforeRetry
      );
      if (tokenData?.__resolvedUserId) return tokenData.__resolvedUserId;
      if (tokenData.success === false || tokenData.error || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'ContentDB token exchange failed');
      }
      const whoamiRes = await fetchWithAnubisSupport('https://content.luanti.org/api/whoami/', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': USER_AGENT,
          Accept: 'application/json'
        }
      });
      if (!whoamiRes.ok) throw new Error('ContentDB whoami fetch failed');
      const user = await whoamiRes.json() as any;
      const verifiedCdbHandle = typeof user?.username === 'string' ? user.username.trim() : '';
      if (!user?.is_authenticated || !verifiedCdbHandle) {
        throw new Error('ContentDB whoami unauthenticated');
      }
      const cdbProfile = await resolveContentDbUserProfile(verifiedCdbHandle, user.display_name);
      providerUserId = verifiedCdbHandle;
      providerUsername = verifiedCdbHandle;
      displayName = cdbProfile.displayName;
      avatarUrl = cdbProfile.avatarUrl;
      profileUrl = cdbProfile.profileUrl;
    }

    if (!providerUsername) {
      throw new Error('Authentication failed');
    }

    // 2. Identify or Create User in Cloudflare D1 (with full orphan & duplicate self-healing)
    let userId: string | null = null;

    const isAdmin = checkIsAdmin(
      { username: providerUsername },
      [{ provider, username: providerUsername, verified: 1 }],
      context.env.ADMIN_USERS
    );
    const role = isAdmin ? 'admin' : 'user';

    let dbPendingFallback = false;
    if (context.env.DB) {
      try {
        // Verify whether existingSessionUserId actually resolves to a live row in `users`
        let activeSessionUser: any = null;
        if (existingSessionUserId) {
          activeSessionUser = await reconcileAndMergeUserAccount(context.env.DB, existingSessionUserId);
        }

        // Fetch all existing identity rows matching either canonical provider_user_id or provider_username
        const matchingIdentitiesRes = await context.env.DB.prepare(`
          SELECT id, user_id, provider_user_id, provider_username, verified
          FROM user_identities
          WHERE provider = ? AND (provider_user_id = ? OR LOWER(provider_username) = LOWER(?))
          ORDER BY verified DESC, id ASC
        `).bind(provider, providerUserId, providerUsername).all();
        const matchingIdentities = (matchingIdentitiesRes.results || []) as Array<{
          id: number;
          user_id: string;
          provider_user_id: string;
          provider_username: string;
          verified: number;
        }>;

        // Determine whether this OAuth login should link to activeSessionUser (connecting a new forge)
        // or switch accounts (when activeSessionUser already has a DIFFERENT account on this same provider)
        let shouldLinkToActiveSession = Boolean(activeSessionUser?.id);
        if (activeSessionUser?.id) {
          const existingSameProviderIdentity = await context.env.DB.prepare(`
            SELECT provider_user_id, provider_username
            FROM user_identities
            WHERE user_id = ? AND provider = ?
            LIMIT 1
          `).bind(activeSessionUser.id, provider).first() as {
            provider_user_id?: string;
            provider_username?: string;
          } | null;

          if (
            existingSameProviderIdentity &&
            String(existingSameProviderIdentity.provider_user_id || '') !== providerUserId &&
            String(existingSameProviderIdentity.provider_username || '').toLowerCase() !== providerUsername.toLowerCase()
          ) {
            shouldLinkToActiveSession = false;
          }
        }

        if (shouldLinkToActiveSession && activeSessionUser?.id) {
          userId = String(activeSessionUser.id);
        } else {
          // Check if any matching identity points to a live row in `users` (preferring unsuffixed canonical username).
          // Guard against legacy unverified identity claims attached to an already-verified user on another forge.
          let hasOrphanedIdentityUserId: string | null = null;
          for (const ident of matchingIdentities) {
            const u = await context.env.DB.prepare(
              `SELECT id, username, role FROM users WHERE id = ?`
            ).bind(ident.user_id).first() as { id: string; username: string; role?: string } | null;
            if (!u) {
              if (!hasOrphanedIdentityUserId && ident.user_id) {
                hasOrphanedIdentityUserId = String(ident.user_id);
              }
              continue;
            }
            if (Number(ident.verified) !== 1) {
              const otherVerified = await context.env.DB.prepare(
                `SELECT id FROM user_identities WHERE user_id = ? AND verified = 1 LIMIT 1`
              ).bind(u.id).first();
              if (otherVerified || u.role === 'admin' || u.role === 'moderator') {
                continue;
              }
            }
            userId = u.id;
            if (String(u.username || '').toLowerCase() === providerUsername.toLowerCase()) {
              break;
            }
          }

          // If no trusted matching identity points to a live user row, check if a user with this username already exists
          if (!userId) {
            const existingUserByUsername = await context.env.DB.prepare(
              `SELECT id, role FROM users WHERE LOWER(username) = LOWER(?)`
            ).bind(providerUsername).first() as { id: string; role?: string } | null;

            const existingVerifiedIdentity = existingUserByUsername
              ? await context.env.DB.prepare(
                  `SELECT id FROM user_identities WHERE user_id = ? AND verified = 1 LIMIT 1`
                ).bind(existingUserByUsername.id).first()
              : null;

            const isPrivilegedExisting =
              existingUserByUsername?.role === 'admin' || existingUserByUsername?.role === 'moderator';
            const canClaimUnverifiedExtStub =
              Boolean(existingUserByUsername) &&
              !existingVerifiedIdentity &&
              !isPrivilegedExisting &&
              String(existingUserByUsername!.id).startsWith('ext_');

            if (canClaimUnverifiedExtStub && existingUserByUsername) {
              userId = existingUserByUsername.id;
            } else {
              const candidateUsername = existingUserByUsername
                ? await resolveUniqueCandidateUsername(context.env.DB, providerUsername, provider)
                : providerUsername;

              // Reuse orphaned identity's user_id only when no live user owned it
              userId = hasOrphanedIdentityUserId || crypto.randomUUID();

              await context.env.DB.prepare(`
                INSERT INTO users (id, username, display_name, avatar_url, role)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  display_name = excluded.display_name,
                  avatar_url = excluded.avatar_url,
                  role = CASE WHEN users.role = 'admin' THEN 'admin' ELSE excluded.role END
              `).bind(userId, candidateUsername, displayName || providerUsername, avatarUrl, role).run();
            }
          }
        }

        // Merge any secondary or orphaned user_ids referenced by verified/ext_* matchingIdentities into the resolved primary userId
        if (userId) {
          const mergedSecondaryIds = new Set<string>();
          for (const ident of matchingIdentities) {
            const canMergeSecondary =
              Number(ident.verified) === 1 || String(ident.user_id || '').startsWith('ext_');
            if (canMergeSecondary && ident.user_id && ident.user_id !== userId && !mergedSecondaryIds.has(ident.user_id)) {
              mergedSecondaryIds.add(ident.user_id);
              await mergeSecondaryUserIntoPrimary(context.env.DB, userId, ident.user_id);
            }
          }

          // Clean up duplicate identity rows for this specific (provider, provider_user_id / provider_username)
          // while preserving any OTHER accounts on the same provider linked to this userId!
          const currentIdentitiesRes = await context.env.DB.prepare(`
            SELECT id FROM user_identities
            WHERE provider = ?
              AND (provider_user_id = ? OR LOWER(provider_username) = LOWER(?))
            ORDER BY verified DESC, id ASC
          `).bind(provider, providerUserId, providerUsername).all();
          const currentIds = (currentIdentitiesRes.results || []) as Array<{ id: number }>;

          if (currentIds.length > 0) {
            const keepId = currentIds[0].id;
            for (const extra of currentIds.slice(1)) {
              await context.env.DB.prepare(`DELETE FROM user_identities WHERE id = ?`).bind(extra.id).run();
            }
            await context.env.DB.prepare(`
              UPDATE user_identities
              SET user_id = ?, provider_user_id = ?, provider_username = ?, profile_url = ?, avatar_url = ?, verified = 1
              WHERE id = ?
            `).bind(userId, providerUserId, providerUsername, profileUrl, avatarUrl, keepId).run();
          } else {
            await context.env.DB.prepare(`
              INSERT INTO user_identities (user_id, provider, provider_user_id, provider_username, profile_url, avatar_url, verified)
              VALUES (?, ?, ?, ?, ?, ?, 1)
              ON CONFLICT(provider, provider_user_id) DO UPDATE SET
                user_id = excluded.user_id,
                provider_username = excluded.provider_username,
                profile_url = excluded.profile_url,
                avatar_url = excluded.avatar_url,
                verified = 1
            `).bind(userId, provider, providerUserId, providerUsername, profileUrl, avatarUrl).run();
          }

          // Self-heal empty or legacy broken `/users/<handle>/avatar/` user avatar when a real provider avatar exists
          if (avatarUrl) {
            await context.env.DB.prepare(`
              UPDATE users
              SET avatar_url = ?
              WHERE id = ?
                AND (avatar_url IS NULL OR avatar_url = '' OR avatar_url LIKE '%/users/%/avatar%')
            `).bind(avatarUrl, userId).run();
          }

          // Reconcile & merge any duplicate suffixed accounts
          const reconciledUser = await reconcileAndMergeUserAccount(context.env.DB, userId, true);
          if (reconciledUser?.id) {
            userId = String(reconciledUser.id);
          }

          if (isAdmin && userId) {
            await context.env.DB.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).bind(userId).run();
          }
        }

        // 3. Link unclaimed packages on the exact same Git forge provider and username
        if (provider !== 'contentdb' && userId) {
          await context.env.DB.prepare(`
            UPDATE packages SET author_id = ?
            WHERE (author_id IS NULL OR author_id LIKE 'ext_%')
              AND LOWER(provider) = LOWER(?)
              AND LOWER(author_name) = LOWER(?)
          `).bind(
            userId,
            provider,
            providerUsername
          ).run();
        }
      } catch (dbErr) {
        console.error('[OAuth Callback] D1 error after verified OAuth profile, falling back to signed session claims:', dbErr);
        dbPendingFallback = true;
        if (!userId) {
          userId = existingSessionUserId || `usr_${providerUsername.toLowerCase()}`;
        }
      }
    } else {
      // Fallback userId if D1 binding is not yet initialized locally
      dbPendingFallback = true;
      userId = `usr_${provider}_${providerUsername}`;
    }

    if (!userId) {
      userId = existingSessionUserId || `usr_${providerUsername.toLowerCase()}`;
    }

    const fallbackProfileUrls = buildProviderFallbackProfileUrls(provider, providerUsername);
    invalidateCachedAuthMePayload(userId);
    pruneBoundedMap(verifiedOAuthClaimsByUserId, 500);
    verifiedOAuthClaimsByUserId.set(userId, {
      userId,
      username: providerUsername,
      displayName: displayName || providerUsername,
      avatarUrl: avatarUrl || fallbackProfileUrls.avatarUrl,
      provider,
      role,
      verified: true,
      ...(dbPendingFallback ? { dbPending: true } : {})
    });

    return userId;
  };

  const inFlightPromise = processOAuthCallback();
  pruneBoundedMap(inFlightOAuthCodes, 500);
  inFlightOAuthCodes.set(cachedCodeKey, inFlightPromise);

  try {
    const resolvedUserId = await inFlightPromise;
    const resolvedClaims = verifiedOAuthClaimsByUserId.get(resolvedUserId);
    const verifiedUsername = resolvedClaims?.username;
    await writeCompletedOAuthCodeToEdgeCache(provider, code, stateBinding, resolvedUserId);
    context.waitUntil?.(
      syncVerifiedAuthorGitPackages(context.env, {
        userId: resolvedUserId,
        triggerProvider: provider,
        verifiedUsername
      })
        .then(() => {
          if (verifiedUsername) {
            return invalidateEdgeCacheKeys(
              [buildAuthorProfileEdgeCacheKey(verifiedUsername.toLowerCase())],
              { includeGlobalCatalog: false }
            );
          }
          return null;
        })
        .catch(() => null)
    );
    return await buildSuccessRedirectResponse(returnOrigin, url, resolvedUserId, sessionSecret, returnTo);
  } catch (err: any) {
    // 1. Check if a concurrent Worker isolate completed the token exchange in Edge Cache
    const edgeResolvedUserId = await readCompletedOAuthCodeFromEdgeCache(provider, code, stateBinding);
    if (edgeResolvedUserId) {
      return await buildSuccessRedirectResponse(returnOrigin, url, edgeResolvedUserId, sessionSecret, returnTo);
    }

    // 2. If GitHub's front-end load balancer returned HTTP 429, the authorization code is still unconsumed.
    // Perform up to 2 automatic callback self-retry redirects after a cooldown window so switching accounts succeeds seamlessly.
    const errMsg = String(err?.message || 'Auth failure');
    const isRateLimited429 = err?.httpStatus === 429 || errMsg.includes('HTTP 429');
    const retry429Count = Number(url.searchParams.get('retry_429') || '0');
    if (isRateLimited429 && retry429Count < 2) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const retryUrl = new URL(url.toString());
      retryUrl.searchParams.set('retry_429', String(retry429Count + 1));
      return Response.redirect(retryUrl.toString(), 302);
    }

    // 3. Only treat an already-consumed OAuth code (`bad_verification_code` / `invalid_grant`) as completed
    // when the browser already holds a valid session cookie and matches Edge Cache.
    const isCodeAlreadyConsumed =
      /bad_verification_code|invalid_grant|invalid authorization code|authorization code.*expired/i.test(errMsg);
    if (existingSessionUserId && isCodeAlreadyConsumed && !isRateLimited429) {
      const recheckedEdgeUserId = await readCompletedOAuthCodeFromEdgeCache(provider, code, stateBinding);
      if (recheckedEdgeUserId && recheckedEdgeUserId === existingSessionUserId) {
        return await buildSuccessRedirectResponse(returnOrigin, url, existingSessionUserId, sessionSecret, returnTo);
      }
    }

    console.error('[OAuth Callback Error]:', provider, errMsg);
    const publicErrorCode = isRateLimited429 || err?.httpStatus === 503
      ? 'provider_busy'
      : 'provider_unavailable';

    return buildErrorRedirectResponse(returnOrigin, url, publicErrorCode, provider, returnTo);
  } finally {
    inFlightOAuthCodes.delete(cachedCodeKey);
  }
}

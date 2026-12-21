import {
  getAppUrl,
  getGithubAccessToken,
  getOAuthSession,
  getUserGithubTokenEntry,
  saveOAuthSession,
  saveUserGithubToken,
  type PkceAccessTokenClaims,
} from './oauthHelpers.ts';
import { firestoreGetUserSecret } from './firestoreRest.ts';

export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API_VERSION = '2022-11-28';
export const GITHUB_USER_AGENT = 'Cortex-MCP-Gateway';

export interface GithubTokenRefreshResult {
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number | null;
  refreshTokenExpiresAt?: number | null;
  scopes?: string[];
  error?: string;
}

export interface GithubTokenValidation {
  checked: boolean;
  valid: boolean;
  expired: boolean;
  status: number | null;
  login?: string;
  error?: string;
}

interface CacheEntry {
  result: GithubTokenValidation;
  cachedAt: number;
}

const VALIDATION_CACHE_TTL_MS = 60 * 1000;
const globalCache = globalThis as typeof globalThis & {
  __cortexGhValidationCache?: Map<string, CacheEntry>;
};
const validationCache = (globalCache.__cortexGhValidationCache ??= new Map());

function hashKey(token: string): string {
  // Fast non-reversible prefix+suffix+len key for short-lived 60s in-memory status caching
  return `${token.slice(0, 6)}:${token.length}:${token.slice(-6)}`;
}

export function buildGithubHeaders(accessToken?: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': GITHUB_USER_AGENT,
    ...(extra || {}),
  };
  if (accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }
  return headers;
}

export function maskTokenHint(token: string | null | undefined): string {
  if (!token) return 'none';
  return token.length > 8 ? `${token.slice(0, 4)}••••${token.slice(-4)}` : '••••';
}

/**
 * Exchanges a GitHub OAuth / GitHub App refresh_token for a new access_token.
 * GitHub returns expiring tokens (8h) when "Expire user authorization tokens" is enabled;
 * refreshing transparently prevents recurring daily 401 errors.
 */
export async function refreshGithubAccessToken(refreshToken: string): Promise<GithubTokenRefreshResult> {
  const cleanRefresh = refreshToken?.trim();
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
  if (!cleanRefresh) {
    return { ok: false, error: 'Missing GitHub refresh token.' };
  }
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is not configured on the server.' };
  }

  try {
    const resp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': GITHUB_USER_AGENT,
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: cleanRefresh,
      }),
    });

    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      refresh_token_expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!resp.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error_description || data.error || `GitHub refresh failed (HTTP ${resp.status})`,
      };
    }

    const now = Date.now();
    const expiresAt =
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? now + data.expires_in * 1000
        : null;
    const refreshTokenExpiresAt =
      typeof data.refresh_token_expires_in === 'number' && data.refresh_token_expires_in > 0
        ? now + data.refresh_token_expires_in * 1000
        : null;
    const scopes = data.scope ? data.scope.split(/[\s,]+/).filter(Boolean) : undefined;

    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || cleanRefresh,
      expiresAt,
      refreshTokenExpiresAt,
      scopes,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error refreshing GitHub token.',
    };
  }
}

/**
 * Lightweight live validation against GitHub /user, cached for 60s to avoid burning rate limits.
 */
export async function validateGithubTokenLive(
  accessToken: string | null | undefined,
  options?: { force?: boolean },
): Promise<GithubTokenValidation> {
  if (!accessToken) {
    return { checked: false, valid: false, expired: false, status: null };
  }
  const key = hashKey(accessToken);
  const now = Date.now();
  if (!options?.force) {
    const cached = validationCache.get(key);
    if (cached && now - cached.cachedAt < VALIDATION_CACHE_TTL_MS) {
      return cached.result;
    }
  }

  try {
    const resp = await fetch('https://api.github.com/user', {
      headers: buildGithubHeaders(accessToken),
    });
    if (resp.ok) {
      const profile = (await resp.json()) as { login?: string };
      const result: GithubTokenValidation = {
        checked: true,
        valid: true,
        expired: false,
        status: resp.status,
        login: profile.login,
      };
      validationCache.set(key, { result, cachedAt: now });
      return result;
    }
    const result: GithubTokenValidation = {
      checked: true,
      valid: false,
      expired: resp.status === 401,
      status: resp.status,
      error: `GitHub HTTP ${resp.status}`,
    };
    validationCache.set(key, { result, cachedAt: now });
    return result;
  } catch (err) {
    return {
      checked: false,
      valid: false,
      expired: false,
      status: null,
      error: err instanceof Error ? err.message : 'Network error validating GitHub token',
    };
  }
}

export function invalidateGithubValidationCache(accessToken?: string | null): void {
  if (!accessToken) return;
  validationCache.delete(hashKey(accessToken));
}

export interface GithubFetchContext {
  userId?: string | null;
  pkceClaims?: PkceAccessTokenClaims | null;
  cookieSessionId?: string | null;
}

export interface GithubFetchResult {
  response: Response;
  accessToken: string;
  tokenSource: 'user_pat' | 'user_oauth' | 'pkce_session' | 'cookie_session' | 'server_env' | 'refreshed';
  tokenHint: string;
  autoRefreshed: boolean;
  refreshedBundle?: {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number | null;
    refreshTokenExpiresAt?: number | null;
    scopes?: string[];
  };
}

/**
 * Encodes a GitHub OAuth refresh bundle into a compact string for owner-only Firestore secrets (<=512 chars).
 * Lifetime PATs (ghp_ / github_pat_) are stored raw so they remain human-manageable and never expire.
 */
export function encodeGithubOAuthSecretBundle(bundle: {
  accessToken: string;
  refreshToken?: string | null;
  tokenExpiresAt?: number | null;
  refreshTokenExpiresAt?: number | null;
  login?: string | null;
  scopes?: string[];
}): string | null {
  const payload = JSON.stringify({
    t: bundle.accessToken,
    rt: bundle.refreshToken ?? undefined,
    te: bundle.tokenExpiresAt ?? undefined,
    rte: bundle.refreshTokenExpiresAt ?? undefined,
    l: bundle.login ?? undefined,
    s: bundle.scopes?.length ? bundle.scopes : undefined,
  });
  const encoded = `gh_oauth:${payload}`;
  return encoded.length >= 10 && encoded.length <= 512 ? encoded : null;
}

/**
 * Hydrates a persisted GitHub credential (lifetime PAT or compact OAuth bundle) from owner-only Firestore
 * `users/{uid}/secrets/github` into the in-memory per-user store across serverless cold starts.
 */
export async function hydrateGithubSecretFromFirestore(
  ownerUid?: string | null,
  firebaseIdToken?: string | null,
): Promise<boolean> {
  if (!ownerUid || !firebaseIdToken) return false;
  const existing = getUserGithubTokenEntry(ownerUid);
  if (existing?.token && existing.source === 'pat') return true;
  if (existing?.token && existing.source === 'oauth' && existing.refreshToken) return true;

  const fsSecret = await firestoreGetUserSecret(ownerUid, 'github', firebaseIdToken);
  if (!fsSecret.ok || !fsSecret.value) return false;

  const raw = fsSecret.value.trim();
  if (raw.startsWith('gh_oauth:')) {
    try {
      const parsed = JSON.parse(raw.slice('gh_oauth:'.length)) as {
        t?: string;
        rt?: string;
        te?: number;
        rte?: number;
        l?: string;
        s?: string[];
      };
      if (parsed.t && parsed.t.length >= 10) {
        saveUserGithubToken(ownerUid, {
          token: parsed.t,
          refreshToken: parsed.rt ?? null,
          tokenExpiresAt: typeof parsed.te === 'number' ? parsed.te : null,
          refreshTokenExpiresAt: typeof parsed.rte === 'number' ? parsed.rte : null,
          login: parsed.l ?? null,
          scopes: Array.isArray(parsed.s) ? parsed.s : undefined,
          source: 'oauth',
        });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  const check = await validateGithubTokenLive(raw);
  if (check.checked && check.expired) {
    return false;
  }
  const isPat = raw.startsWith('ghp_') || raw.startsWith('github_pat_');
  saveUserGithubToken(ownerUid, {
    token: raw,
    login: check.login ?? null,
    source: isPat ? 'pat' : 'oauth',
  });
  return true;
}

/**
 * Unified GitHub REST API wrapper:
 * - Always attaches required User-Agent, Accept, and X-GitHub-Api-Version headers.
 * - Prefers live per-user PAT/OAuth entries over stale frozen PKCE token snapshots.
 * - Proactively refreshes tokens within 2 minutes of expiration when refresh_token exists.
 * - Persists rotated single-use refresh tokens into both userGithubTokens and oauthSessions.
 * - Automatically retries once on HTTP 401 after refreshing or falling back to a live server token.
 */
export async function githubApiFetch(
  url: string,
  init: RequestInit,
  ctx: GithubFetchContext,
): Promise<GithubFetchResult | null> {
  const userEntry = ctx.userId ? getUserGithubTokenEntry(ctx.userId) : null;
  const cookieEntry = ctx.cookieSessionId ? getOAuthSession(ctx.cookieSessionId) : null;
  const serverFallbackToken = getGithubAccessToken();

  let token: string | null = null;
  let tokenSource: GithubFetchResult['tokenSource'] = 'server_env';
  let refreshToken: string | null = null;
  let tokenExpiresAt: number | null = null;

  if (userEntry?.token) {
    token = userEntry.token;
    tokenSource = userEntry.source === 'pat' ? 'user_pat' : 'user_oauth';
    refreshToken = userEntry.source === 'pat' ? null : (userEntry.refreshToken ?? ctx.pkceClaims?.githubRefreshToken ?? cookieEntry?.refreshToken ?? null);
    tokenExpiresAt = userEntry.source === 'pat' ? null : (userEntry.tokenExpiresAt ?? null);
  } else if (ctx.pkceClaims?.githubToken) {
    token = ctx.pkceClaims.githubToken;
    tokenSource = 'pkce_session';
    refreshToken = ctx.pkceClaims.githubRefreshToken || cookieEntry?.refreshToken || null;
    tokenExpiresAt = ctx.pkceClaims.githubTokenExpiresAt ?? cookieEntry?.tokenExpiresAt ?? null;
  } else if (cookieEntry?.accessToken) {
    token = cookieEntry.accessToken;
    tokenSource = 'cookie_session';
    refreshToken = cookieEntry.refreshToken || null;
    tokenExpiresAt = cookieEntry.tokenExpiresAt ?? null;
  } else if (serverFallbackToken) {
    token = serverFallbackToken;
    tokenSource = 'server_env';
  } else {
    refreshToken = ctx.pkceClaims?.githubRefreshToken || cookieEntry?.refreshToken || null;
  }

  let autoRefreshed = false;
  let refreshedBundle: GithubFetchResult['refreshedBundle'];

  if (!token && !refreshToken) {
    return null;
  }

  const persistRefreshed = (refreshed: GithubTokenRefreshResult, fallbackRefresh: string) => {
    if (!refreshed.accessToken) return;
    if (ctx.userId) {
      saveUserGithubToken(ctx.userId, {
        token: refreshed.accessToken,
        refreshToken: refreshed.refreshToken || fallbackRefresh,
        tokenExpiresAt: refreshed.expiresAt ?? null,
        refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? null,
        login: userEntry?.login ?? ctx.pkceClaims?.githubLogin ?? cookieEntry?.login ?? null,
        scopes: refreshed.scopes || userEntry?.scopes || cookieEntry?.scopes,
        source: 'oauth',
      });
    }
    if (ctx.cookieSessionId && cookieEntry) {
      saveOAuthSession(ctx.cookieSessionId, {
        ...cookieEntry,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken || fallbackRefresh,
        tokenExpiresAt: refreshed.expiresAt ?? undefined,
        refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? undefined,
        scopes: refreshed.scopes || cookieEntry.scopes,
      });
    }
  };

  // Proactive refresh when token expires within 2 minutes
  const needsProactiveRefresh =
    Boolean(refreshToken) &&
    (!token || (typeof tokenExpiresAt === 'number' && tokenExpiresAt - Date.now() < 2 * 60 * 1000));

  if (needsProactiveRefresh && refreshToken) {
    const refreshed = await refreshGithubAccessToken(refreshToken);
    if (refreshed.ok && refreshed.accessToken) {
      const usedRefresh = refreshToken;
      token = refreshed.accessToken;
      refreshToken = refreshed.refreshToken || refreshToken;
      tokenSource = 'refreshed';
      autoRefreshed = true;
      refreshedBundle = {
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAt: refreshed.expiresAt,
        refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt,
        scopes: refreshed.scopes,
      };
      persistRefreshed(refreshed, usedRefresh);
    }
  }

  if (!token) return null;

  const extraHeaders: Record<string, string> = {};
  if (init.headers) {
    const h = new Headers(init.headers);
    h.forEach((v, k) => {
      extraHeaders[k] = v;
    });
  }

  let response = await fetch(url, {
    ...init,
    headers: buildGithubHeaders(token, extraHeaders),
  });

  // Reactive retry on 401: try refresh_token first, then live server fallback token
  if (response.status === 401) {
    invalidateGithubValidationCache(token);

    if (refreshToken && !autoRefreshed) {
      const refreshed = await refreshGithubAccessToken(refreshToken);
      if (refreshed.ok && refreshed.accessToken) {
        const usedRefresh = refreshToken;
        token = refreshed.accessToken;
        tokenSource = 'refreshed';
        autoRefreshed = true;
        refreshedBundle = {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          expiresAt: refreshed.expiresAt,
          refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt,
          scopes: refreshed.scopes,
        };
        persistRefreshed(refreshed, usedRefresh);
        response = await fetch(url, {
          ...init,
          headers: buildGithubHeaders(token, extraHeaders),
        });
      }
    }

    // If PKCE token was stale because the user reconnected GitHub in the app or on the server, retry with fresh token
    if (response.status === 401 && userEntry?.token && userEntry.token !== token) {
      const userRetry = await fetch(url, {
        ...init,
        headers: buildGithubHeaders(userEntry.token, extraHeaders),
      });
      if (userRetry.ok) {
        token = userEntry.token;
        tokenSource = userEntry.source === 'pat' ? 'user_pat' : 'user_oauth';
        response = userRetry;
      }
    }

    if (
      response.status === 401 &&
      serverFallbackToken &&
      serverFallbackToken !== token &&
      serverFallbackToken !== userEntry?.token
    ) {
      const fallbackResp = await fetch(url, {
        ...init,
        headers: buildGithubHeaders(serverFallbackToken, extraHeaders),
      });
      if (fallbackResp.ok) {
        token = serverFallbackToken;
        tokenSource = 'server_env';
        response = fallbackResp;
      }
    }
  }

  return {
    response,
    accessToken: token,
    tokenSource,
    tokenHint: maskTokenHint(token),
    autoRefreshed,
    refreshedBundle,
  };
}

export function getGithubReauthUrl(): string {
  return `${getAppUrl().replace(/\/+$/, '')}/oauth/authorize`;
}

import {
  getAppUrl,
  getGithubAccessToken,
  getOAuthSession,
  saveOAuthSession,
  type PkceAccessTokenClaims,
} from './oauthHelpers.ts';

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
  pkceClaims?: PkceAccessTokenClaims | null;
  cookieSessionId?: string | null;
}

export interface GithubFetchResult {
  response: Response;
  accessToken: string;
  tokenSource: 'pkce_session' | 'cookie_session' | 'server_env' | 'refreshed';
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
 * Unified GitHub REST API wrapper:
 * - Always attaches required User-Agent, Accept, and X-GitHub-Api-Version headers.
 * - Proactively refreshes tokens within 2 minutes of expiration when refresh_token exists.
 * - Automatically retries once on HTTP 401 after refreshing (or falling back to a live server/env token).
 */
export async function githubApiFetch(
  url: string,
  init: RequestInit,
  ctx: GithubFetchContext,
): Promise<GithubFetchResult | null> {
  const cookieEntry = ctx.cookieSessionId ? getOAuthSession(ctx.cookieSessionId) : null;
  const serverFallbackToken = getGithubAccessToken();

  let token = ctx.pkceClaims?.githubToken || cookieEntry?.accessToken || serverFallbackToken || null;
  let tokenSource: GithubFetchResult['tokenSource'] = ctx.pkceClaims?.githubToken
    ? 'pkce_session'
    : cookieEntry?.accessToken
      ? 'cookie_session'
      : 'server_env';
  let refreshToken =
    ctx.pkceClaims?.githubRefreshToken || cookieEntry?.refreshToken || null;
  let tokenExpiresAt =
    ctx.pkceClaims?.githubTokenExpiresAt ?? cookieEntry?.tokenExpiresAt ?? null;
  let autoRefreshed = false;
  let refreshedBundle: GithubFetchResult['refreshedBundle'];

  if (!token && !refreshToken) {
    return null;
  }

  // Proactive refresh when token expires within 2 minutes
  const needsProactiveRefresh =
    Boolean(refreshToken) &&
    (!token || (typeof tokenExpiresAt === 'number' && tokenExpiresAt - Date.now() < 2 * 60 * 1000));

  if (needsProactiveRefresh && refreshToken) {
    const refreshed = await refreshGithubAccessToken(refreshToken);
    if (refreshed.ok && refreshed.accessToken) {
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
      if (ctx.cookieSessionId && cookieEntry) {
        saveOAuthSession(ctx.cookieSessionId, {
          ...cookieEntry,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          tokenExpiresAt: refreshed.expiresAt ?? undefined,
          refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? undefined,
          scopes: refreshed.scopes || cookieEntry.scopes,
        });
      }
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
        if (ctx.cookieSessionId && cookieEntry) {
          saveOAuthSession(ctx.cookieSessionId, {
            ...cookieEntry,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            tokenExpiresAt: refreshed.expiresAt ?? undefined,
            refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? undefined,
            scopes: refreshed.scopes || cookieEntry.scopes,
          });
        }
        response = await fetch(url, {
          ...init,
          headers: buildGithubHeaders(token, extraHeaders),
        });
      }
    }

    // If PKCE token was stale because the user reconnected GitHub on the server, retry with fresh server token
    if (
      response.status === 401 &&
      serverFallbackToken &&
      serverFallbackToken !== token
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

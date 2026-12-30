import crypto from 'node:crypto';

if (!process.env['INSTABOX_API_KEY']) {
  process.env['INSTABOX_API_KEY'] = 'ibk_s7le6e6mjelfgyiycunq5zuwo6qrbca3xxj2iduojoijvhfsho7q';
}
if (!process.env['INSTABOX_VM_ID'] && !process.env['INSTABOX_DEFAULT_MACHINE']) {
  process.env['INSTABOX_VM_ID'] = 'm_agri6tnr5myujixvajeak3raqm';
}

import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyFirebaseBearerToken } from '../server/firebaseAuth.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createBearerToken,
  createOAuthState,
  createPkceAccessToken,
  createPkceAuthCode,
  createPkceRefreshToken,
  deleteOAuthSession,
  deleteUserGithubToken,
  deleteUserVercelToken,
  disconnectProviderSession,
  getActivityEvents,
  getAppUrl,
  getEnvReadiness,
  getGithubAccessToken,
  getOAuthSession,
  getRedirectUri,
  getUserGithubTokenEntry,
  getUserVercelToken,
  isAllowedRequestOrigin,
  listBearerTokens,
  recordActivityEvent,
  renderOAuthCallbackHtml,
  revokeBearerToken,
  saveOAuthSession,
  saveUserGithubToken,
  saveUserVercelToken,
  sealOAuthSessionCookie,
  verifyGithubPkceConnection,
  verifyPkceAuthCode,
  verifyPkceRefreshToken,
  verifyS256Challenge,
  verifyVercelClientIdConnection,
} from '../server/oauthHelpers.ts';
import {
  buildGithubHeaders,
  encodeGithubOAuthSecretBundle,
  hydrateGithubSecretFromFirestore,
  refreshGithubAccessToken,
  validateGithubTokenLive,
} from '../server/githubAuth.ts';
import { EXTERNAL_MCPS, PRIMARY_MCPS } from '../server/registry.ts';
import {
  createDisposableProject,
  deleteDisposableProject,
  getDisposableProject,
  isProjectRevoked,
  listCatalogProviderSecrets,
  listDisposableProjects,
  revokeDisposableProject,
  searchDisposableProjects,
  upsertDisposableProject,
} from '../server/cortexStore.ts';
import {
  handleCustomMcpOAuthCallback,
  handleCustomMcpRoute,
} from '../server/customMcpRoutes.ts';
import {
  firestoreCreateUserProject,
  firestoreDeleteUserProject,
  firestoreDeleteUserSecret,
  firestoreGetDisposableProject,
  firestoreListUserProjects,
  firestoreSetUserSecret,
} from '../server/firestoreRest.ts';
import {
  extractSealedTokenFromUrlOrValue,
  sealDisposableProject,
  unsealDisposableProject,
} from '../server/projectSeal.ts';
import { BROWSER_WORKER_TOOLS, handleBrowserWorkerTool } from '../server/browserWorker.ts';
import { handleCortex4Route } from '../server/cortex4Routes.ts';
import { handleSandboxRoute } from '../server/sandboxRoutes.ts';
import { handleInstaboxRoute } from '../server/instaboxRoutes.ts';
import { handleStudioRoute } from '../server/studioRoutes.ts';
import { hydrateInstaboxSecretFromFirestore, registerInstaboxUserEmail } from '../server/instaboxClient.ts';
import { runAiPlaygroundStream, validateAiProviderKey } from '../server/aiPlaygroundRoutes.ts';
import { verifyPersonalBearerToken, verifyPkceAccessToken } from '../server/oauthHelpers.ts';
import { handleUipcRoute } from '../server/uipcRoutes.ts';
import { handleMcpMediaRoute } from '../server/mcpMediaStore.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'read:user repo';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

function sendJson(res: ServerResponse, status: number, data: unknown, extraHeaders?: Record<string, string>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  }
  res.end(JSON.stringify(data));
}

function sendHtml(res: ServerResponse, status: number, html: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

async function readRawBody(req: VercelRequest): Promise<string> {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  const raw = await readRawBody(req);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function readFormOrJsonParams(req: VercelRequest): Promise<Record<string, string>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }
  const raw = await readRawBody(req);
  if (!raw) return {};
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('application/json') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    } catch {
      return {};
    }
  }
  const out: Record<string, string> = {};
  new URLSearchParams(raw).forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

function getBaseUrl(req: IncomingMessage): string {
  const host = req.headers.host;
  const rawProto = (req.headers['x-forwarded-proto'] as string) || 'https';
  const proto = rawProto.split(',')[0].trim() || 'https';
  return host ? `${proto}://${host}` : getAppUrl();
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  const parsed = new URL(req.url || '/', 'http://localhost');
  if (req.query && typeof req.query === 'object') {
    for (const [k, v] of Object.entries(req.query)) {
      if (!parsed.searchParams.has(k)) {
        const val = Array.isArray(v) ? v[0] : v;
        if (typeof val === 'string') parsed.searchParams.set(k, val);
      }
    }
  }
  const routeParam = parsed.searchParams.get('route');
  const pathname = (routeParam ? `/${routeParam.replace(/^\/+/, '')}` : parsed.pathname).replace(/\/+$/, '') || '/';
  const method = (req.method || 'GET').toUpperCase();
  const baseUrl = getBaseUrl(req);
  const cookies = parseCookies(req.headers.cookie);

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Google-Access-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.end();
    return;
  }

  try {
    // 0. Public HMAC-signed ephemeral MCP screenshot media endpoints (universal AI client compatibility)
    if (pathname.startsWith('/api/mcp/media/')) {
      if (await handleMcpMediaRoute(req, res, pathname, parsed.searchParams)) {
        return;
      }
    }

    // 0b. Public capability-token UIPC VM presentation endpoints (CORS & frame-ancestors *)
    if (pathname.startsWith('/api/uipc')) {
      if (await handleUipcRoute(req, res, pathname, parsed.searchParams, baseUrl)) {
        return;
      }
    }

    // 1. RFC 9728 Protected Resource Metadata
    if (pathname === '/.well-known/oauth-protected-resource' || pathname === '/api/oauth/protected-resource') {
      sendJson(
        res,
        200,
        {
          resource: `${baseUrl}/api/mcp`,
          authorization_servers: [baseUrl],
          bearer_methods_supported: ['header'],
          scopes_supported: ['mcp:tools', 'read:user', 'repo', 'vercel:deploy'],
          resource_documentation: baseUrl,
        },
        { 'Access-Control-Allow-Origin': '*' },
      );
      return;
    }

    // 2. RFC 8414 Authorization Server Metadata
    if (pathname === '/.well-known/oauth-authorization-server' || pathname === '/api/oauth/authorization-server') {
      sendJson(
        res,
        200,
        {
          issuer: baseUrl,
          authorization_endpoint: `${baseUrl}/oauth/authorize`,
          token_endpoint: `${baseUrl}/api/oauth/token`,
          registration_endpoint: `${baseUrl}/api/oauth/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          scopes_supported: ['mcp:tools', 'read:user', 'repo', 'vercel:deploy'],
        },
        { 'Access-Control-Allow-Origin': '*' },
      );
      return;
    }

    // 3. RFC 7591 Dynamic Client Registration
    if (pathname === '/api/oauth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      sendJson(
        res,
        201,
        {
          client_id: `cortex_dcr_${crypto.randomBytes(12).toString('hex')}`,
          client_name: typeof body['client_name'] === 'string' ? body['client_name'] : 'MCP Client',
          redirect_uris: Array.isArray(body['redirect_uris']) ? body['redirect_uris'] : [],
          grant_types: ['authorization_code'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          client_id_issued_at: Math.floor(Date.now() / 1000),
        },
        { 'Access-Control-Allow-Origin': '*' },
      );
      return;
    }

    // 4. OAuth 2.1 + PKCE Approve (from /oauth/authorize consent screen)
    if (pathname === '/api/oauth/approve' && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!firebaseUser) {
        sendJson(res, 401, { error: 'Sign in with Google before authorizing an MCP client.' });
        return;
      }
      const body = await readJsonBody(req);
      const clientId = typeof body['client_id'] === 'string' ? body['client_id'] : 'mcp-client';
      const redirectUri = typeof body['redirect_uri'] === 'string' ? body['redirect_uri'] : '';
      const codeChallenge = typeof body['code_challenge'] === 'string' ? body['code_challenge'] : '';
      const state = typeof body['state'] === 'string' ? body['state'] : '';
      const scopes = Array.isArray(body['scopes'])
        ? (body['scopes'] as string[])
        : ['mcp:tools', 'read:user', 'repo', 'vercel:deploy'];
      if (!redirectUri || !codeChallenge) {
        sendJson(res, 400, { error: 'Missing redirect_uri or code_challenge.' });
        return;
      }
      const cookieSession = getOAuthSession(cookies[SESSION_COOKIE_NAME]);
      const rawFbToken = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null;
      if (rawFbToken) {
        await hydrateGithubSecretFromFirestore(firebaseUser.uid, rawFbToken);
      }
      const userGh = getUserGithubTokenEntry(firebaseUser.uid);
      const gh = verifyGithubPkceConnection(firebaseUser.uid);
      const vc = verifyVercelClientIdConnection(undefined, firebaseUser.uid);
      const githubLogin =
        typeof body['github_login'] === 'string' && body['github_login'].trim()
          ? body['github_login'].trim()
          : userGh?.login || cookieSession?.login || gh.account || null;
      const vercelUsername =
        typeof body['vercel_username'] === 'string' && body['vercel_username'].trim()
          ? body['vercel_username'].trim()
          : vc.account?.username || (vc.verified ? 'vercel-connected' : null);

      let githubToken =
        userGh?.token ||
        (cookieSession?.provider === 'github' ? cookieSession.accessToken : null) ||
        getGithubAccessToken(firebaseUser.uid) ||
        null;
      let githubRefreshToken =
        userGh?.source === 'pat'
          ? null
          : userGh?.refreshToken ||
            (cookieSession?.provider === 'github' ? cookieSession.refreshToken : null) ||
            null;
      let githubTokenExpiresAt =
        userGh?.source === 'pat'
          ? null
          : (userGh?.tokenExpiresAt ??
              (cookieSession?.provider === 'github' ? cookieSession.tokenExpiresAt : null) ??
              null);
      let githubRefreshTokenExpiresAt =
        userGh?.source === 'pat'
          ? null
          : (userGh?.refreshTokenExpiresAt ??
              (cookieSession?.provider === 'github' ? cookieSession.refreshTokenExpiresAt : null) ??
              null);

      // Proactively refresh expiring OAuth GitHub token before sealing into the MCP client's PKCE grant
      if (
        githubRefreshToken &&
        (!githubToken ||
          (typeof githubTokenExpiresAt === 'number' &&
            githubTokenExpiresAt - Date.now() < 5 * 60 * 1000))
      ) {
        const refreshed = await refreshGithubAccessToken(githubRefreshToken);
        if (refreshed.ok && refreshed.accessToken) {
          githubToken = refreshed.accessToken;
          githubRefreshToken = refreshed.refreshToken || githubRefreshToken;
          githubTokenExpiresAt = refreshed.expiresAt ?? null;
          githubRefreshTokenExpiresAt = refreshed.refreshTokenExpiresAt ?? null;
          saveUserGithubToken(firebaseUser.uid, {
            token: githubToken,
            refreshToken: githubRefreshToken,
            tokenExpiresAt: githubTokenExpiresAt,
            refreshTokenExpiresAt: githubRefreshTokenExpiresAt,
            login: githubLogin,
            scopes: refreshed.scopes || userGh?.scopes || cookieSession?.scopes,
            source: 'oauth',
          });
        }
      }

      const vercelToken =
        (typeof body['vercel_token'] === 'string' && body['vercel_token'].trim()) ||
        getUserVercelToken(firebaseUser.uid) ||
        null;

      const code = createPkceAuthCode({
        clientId,
        redirectUri,
        codeChallenge,
        scopes,
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        githubLogin,
        vercelUsername,
        githubToken,
        githubRefreshToken,
        githubTokenExpiresAt,
        githubRefreshTokenExpiresAt,
        vercelToken,
      });
      const redirect = new URL(redirectUri);
      redirect.searchParams.set('code', code);
      if (state) redirect.searchParams.set('state', state);
      sendJson(res, 200, { ok: true, redirect_url: redirect.toString() });
      return;
    }

    // 5. OAuth 2.1 + PKCE Token Exchange (supports authorization_code & refresh_token)
    if (pathname === '/api/oauth/token' && method === 'POST') {
      const params = await readFormOrJsonParams(req);
      const grantType = params['grant_type'];

      if (grantType === 'refresh_token') {
        const incomingRefresh = params['refresh_token'] || '';
        const rtClaims = verifyPkceRefreshToken(incomingRefresh);
        if (!rtClaims) {
          sendJson(
            res,
            400,
            { error: 'invalid_grant', error_description: 'Invalid or expired refresh token.' },
            { 'Access-Control-Allow-Origin': '*' },
          );
          return;
        }
        const userGh = rtClaims.uid ? getUserGithubTokenEntry(rtClaims.uid) : null;
        let nextGhToken = userGh?.token || rtClaims.githubToken || null;
        let nextGhRefresh =
          userGh?.source === 'pat'
            ? null
            : userGh?.refreshToken || rtClaims.githubRefreshToken || null;
        let nextGhExp =
          userGh?.source === 'pat'
            ? null
            : (userGh?.tokenExpiresAt ?? rtClaims.githubTokenExpiresAt ?? null);
        let nextGhRtExp =
          userGh?.source === 'pat'
            ? null
            : (userGh?.refreshTokenExpiresAt ?? rtClaims.githubRefreshTokenExpiresAt ?? null);
        let nextGhLogin = userGh?.login || rtClaims.githubLogin || null;

        if (nextGhRefresh) {
          const refreshed = await refreshGithubAccessToken(nextGhRefresh);
          if (refreshed.ok && refreshed.accessToken) {
            nextGhToken = refreshed.accessToken;
            nextGhRefresh = refreshed.refreshToken || nextGhRefresh;
            nextGhExp = refreshed.expiresAt ?? null;
            nextGhRtExp = refreshed.refreshTokenExpiresAt ?? null;
            if (rtClaims.uid) {
              saveUserGithubToken(rtClaims.uid, {
                token: nextGhToken,
                refreshToken: nextGhRefresh,
                tokenExpiresAt: nextGhExp,
                refreshTokenExpiresAt: nextGhRtExp,
                login: nextGhLogin,
                scopes: refreshed.scopes || userGh?.scopes || rtClaims.scopes,
                source: 'oauth',
              });
            }
          }
        } else if (!userGh?.token) {
          // Pick up any fresher live server token if user reconnected GitHub
          const freshServerToken = getGithubAccessToken(rtClaims.uid);
          if (freshServerToken) nextGhToken = freshServerToken;
        }

        const refreshedPayload = {
          uid: rtClaims.uid,
          email: rtClaims.email,
          scopes: rtClaims.scopes,
          githubLogin: nextGhLogin,
          vercelUsername: rtClaims.vercelUsername,
          githubToken: nextGhToken,
          githubRefreshToken: nextGhRefresh,
          githubTokenExpiresAt: nextGhExp,
          githubRefreshTokenExpiresAt: nextGhRtExp,
          vercelToken: rtClaims.vercelToken,
        };
        const accessToken = createPkceAccessToken(refreshedPayload);
        const refreshToken = createPkceRefreshToken(refreshedPayload);
        sendJson(
          res,
          200,
          {
            access_token: accessToken,
            refresh_token: refreshToken,
            token_type: 'Bearer',
            expires_in: 365 * 24 * 60 * 60,
            scope: rtClaims.scopes.join(' '),
          },
          { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
        );
        return;
      }

      if (grantType !== 'authorization_code') {
        sendJson(res, 400, { error: 'unsupported_grant_type' }, { 'Access-Control-Allow-Origin': '*' });
        return;
      }
      const code = params['code'] || '';
      const codeVerifier = params['code_verifier'] || '';
      const claims = verifyPkceAuthCode(code);
      if (!claims) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid or expired authorization code.' }, { 'Access-Control-Allow-Origin': '*' });
        return;
      }
      if (!verifyS256Challenge(codeVerifier, claims.codeChallenge)) {
        sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE S256 verification failed.' }, { 'Access-Control-Allow-Origin': '*' });
        return;
      }
      const tokenClaims = {
        uid: claims.uid,
        email: claims.email,
        scopes: claims.scopes,
        githubLogin: claims.githubLogin,
        vercelUsername: claims.vercelUsername,
        githubToken: claims.githubToken,
        githubRefreshToken: claims.githubRefreshToken,
        githubTokenExpiresAt: claims.githubTokenExpiresAt,
        githubRefreshTokenExpiresAt: claims.githubRefreshTokenExpiresAt,
        vercelToken: claims.vercelToken,
      };
      const accessToken = createPkceAccessToken(tokenClaims);
      const refreshToken = createPkceRefreshToken(tokenClaims);
      sendJson(
        res,
        200,
        {
          access_token: accessToken,
          refresh_token: refreshToken,
          token_type: 'Bearer',
          expires_in: 365 * 24 * 60 * 60,
          scope: claims.scopes.join(' '),
        },
        { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
      );
      return;
    }

    // 6. GitHub PKCE OAuth Start
    if (pathname === '/api/auth/url' && method === 'GET') {
      const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
      if (!clientId) {
        sendJson(res, 400, {
          error: 'GITHUB_CLIENT_ID is not configured on the server.',
          configured: false,
          redirect_uri: getRedirectUri('/auth/callback'),
        });
        return;
      }
      const { state, nonce, codeChallenge } = createOAuthState('github', ['read:user', 'repo']);
      res.setHeader(
        'Set-Cookie',
        `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`,
      );
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getRedirectUri('/auth/callback'),
        response_type: 'code',
        scope: GITHUB_SCOPE,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      sendJson(res, 200, { url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
      return;
    }

    // 7. GitHub PKCE OAuth Callback
    if (pathname === '/auth/callback' || pathname === '/api/auth/callback') {
      const error = parsed.searchParams.get('error') ?? undefined;
      const code = parsed.searchParams.get('code') ?? undefined;
      const state = parsed.searchParams.get('state') ?? undefined;
      if (state && state.startsWith('cmcp1.')) {
        const clearCustomCookie = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0`;
        const outcome = await handleCustomMcpOAuthCallback({
          state,
          code,
          error,
          cookieNonce: cookies[STATE_COOKIE_NAME],
        });
        res.setHeader('Set-Cookie', clearCustomCookie);
        sendHtml(
          res,
          outcome.ok ? 200 : 400,
          renderOAuthCallbackHtml(
            outcome.ok,
            outcome.error,
            outcome.ok ? { provider: outcome.mcpName || 'custom-mcp', login: outcome.mcpName } : undefined,
          ),
        );
        return;
      }

      const clearStateCookie = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;

      const pending = consumeOAuthState(state, cookies[STATE_COOKIE_NAME]);
      if (error || !code || !pending) {
        res.setHeader('Set-Cookie', clearStateCookie);
        sendHtml(res, 400, renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth PKCE state'));
        return;
      }

      const clientId = process.env['GITHUB_CLIENT_ID']?.trim() || '';
      const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim() || '';
      if (!clientId || !clientSecret) {
        res.setHeader('Set-Cookie', clearStateCookie);
        sendHtml(res, 500, renderOAuthCallbackHtml(false, 'Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET on Vercel.'));
        return;
      }

      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Cortex-MCP-Gateway',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code,
          code_verifier: pending.codeVerifier,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });
      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        refresh_token_expires_in?: number;
        scope?: string;
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        const detail = tokenData.error_description
          ? `${tokenData.error || 'error'}: ${tokenData.error_description}`
          : tokenData.error || `GitHub HTTP ${tokenResp.status}`;
        res.setHeader('Set-Cookie', clearStateCookie);
        sendHtml(res, 400, renderOAuthCallbackHtml(false, `GitHub token exchange failed — ${detail}`));
        return;
      }

      let login = 'github-user';
      try {
        const userResp = await fetch('https://api.github.com/user', {
          headers: buildGithubHeaders(tokenData.access_token),
        });
        if (userResp.ok) {
          const u = (await userResp.json()) as { login?: string };
          if (u.login) login = u.login;
        }
      } catch {
        // Ignore profile lookup error
      }

      const now = Date.now();
      const finalScopes = tokenData.scope ? tokenData.scope.split(/[\s,]+/).filter(Boolean) : pending.scopes;
      const sessionPayload = {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        tokenExpiresAt:
          typeof tokenData.expires_in === 'number' && tokenData.expires_in > 0
            ? now + tokenData.expires_in * 1000
            : undefined,
        refreshTokenExpiresAt:
          typeof tokenData.refresh_token_expires_in === 'number' && tokenData.refresh_token_expires_in > 0
            ? now + tokenData.refresh_token_expires_in * 1000
            : undefined,
        provider: 'github' as const,
        authMethod: 'pkce' as const,
        scopes: finalScopes,
        login,
      };
      saveOAuthSession(crypto.randomBytes(32).toString('hex'), sessionPayload);
      const sealedCookie = sealOAuthSessionCookie(sessionPayload);

      recordActivityEvent({
        source: 'github-oauth',
        tool: 'github.verify_pkce_connection',
        status: 'ok',
        summary: `GitHub PKCE OAuth verified for @${login}${tokenData.refresh_token ? ' (auto-refresh enabled)' : ''}`,
        durationMs: 180,
      });

      res.setHeader('Set-Cookie', [
        clearStateCookie,
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(sealedCookie)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${365 * 24 * 60 * 60}`,
      ]);
      sendHtml(res, 200, renderOAuthCallbackHtml(true, undefined, { provider: 'github', login, scopes: finalScopes }));
      return;
    }

    // 8. Auth Status & Logout
    if (pathname === '/api/auth/status' && method === 'GET') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const session = getOAuthSession(cookies[SESSION_COOKIE_NAME]);
      const gh = verifyGithubPkceConnection(firebaseUser?.uid ?? null);
      sendJson(res, 200, { connected: Boolean(session) || gh.verified, github: gh });
      return;
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
        sendJson(res, 403, { error: 'Forbidden origin' });
        return;
      }
      deleteOAuthSession(cookies[SESSION_COOKIE_NAME]);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
      sendJson(res, 200, { ok: true });
      return;
    }

    // 9. Connections status & disconnect (live GitHub health check + automatic token refresh + Firestore hydration)
    if (pathname === '/api/connections' && method === 'GET') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser?.uid && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      if (firebaseUser?.uid && rawFbToken) {
        await Promise.all([
          hydrateInstaboxSecretFromFirestore(firebaseUser.uid, rawFbToken),
          hydrateGithubSecretFromFirestore(firebaseUser.uid, rawFbToken),
        ]);
      }

      let cookieSession = getOAuthSession(cookies[SESSION_COOKIE_NAME]);
      let userGh = firebaseUser?.uid ? getUserGithubTokenEntry(firebaseUser.uid) : null;
      let activeToken =
        userGh?.token ||
        (cookieSession?.provider === 'github' ? cookieSession.accessToken : null) ||
        getGithubAccessToken(firebaseUser?.uid) ||
        null;
      let autoRefreshed = false;
      let cookieToRotate: string | null = null;

      const activeRefreshToken =
        userGh?.source === 'pat'
          ? null
          : userGh?.refreshToken ||
            (cookieSession?.provider === 'github' ? cookieSession.refreshToken : null) ||
            null;
      const activeExpiresAt =
        userGh?.source === 'pat'
          ? null
          : (userGh?.tokenExpiresAt ??
              (cookieSession?.provider === 'github' ? cookieSession.tokenExpiresAt : null) ??
              null);

      // Proactively refresh expiring OAuth GitHub session token
      if (
        activeRefreshToken &&
        typeof activeExpiresAt === 'number' &&
        activeExpiresAt - Date.now() < 5 * 60 * 1000
      ) {
        const refreshed = await refreshGithubAccessToken(activeRefreshToken);
        if (refreshed.ok && refreshed.accessToken) {
          activeToken = refreshed.accessToken;
          autoRefreshed = true;
          if (firebaseUser?.uid) {
            saveUserGithubToken(firebaseUser.uid, {
              token: refreshed.accessToken,
              refreshToken: refreshed.refreshToken || activeRefreshToken,
              tokenExpiresAt: refreshed.expiresAt ?? null,
              refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? null,
              login: userGh?.login ?? cookieSession?.login ?? null,
              scopes: refreshed.scopes || userGh?.scopes || cookieSession?.scopes,
              source: 'oauth',
            });
            userGh = getUserGithubTokenEntry(firebaseUser.uid);
            if (rawFbToken) {
              const bundle = encodeGithubOAuthSecretBundle({
                accessToken: refreshed.accessToken,
                refreshToken: refreshed.refreshToken || activeRefreshToken,
                tokenExpiresAt: refreshed.expiresAt ?? null,
                refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? null,
                login: userGh?.login ?? cookieSession?.login ?? null,
                scopes: refreshed.scopes || userGh?.scopes || cookieSession?.scopes,
              });
              if (bundle) {
                void firestoreSetUserSecret(firebaseUser.uid, 'github', bundle, rawFbToken);
              }
            }
          }
          if (cookieSession?.provider === 'github') {
            cookieSession = {
              ...cookieSession,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken || activeRefreshToken,
              tokenExpiresAt: refreshed.expiresAt ?? undefined,
              refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? undefined,
              scopes: refreshed.scopes || cookieSession.scopes,
            };
            cookieToRotate = sealOAuthSessionCookie(cookieSession);
          }
        }
      }

      // Verify live against GitHub (60s cached) and auto-refresh once on 401
      let liveCheck = await validateGithubTokenLive(activeToken);
      if (liveCheck.expired && activeRefreshToken && !autoRefreshed) {
        const refreshed = await refreshGithubAccessToken(activeRefreshToken);
        if (refreshed.ok && refreshed.accessToken) {
          activeToken = refreshed.accessToken;
          autoRefreshed = true;
          if (firebaseUser?.uid) {
            saveUserGithubToken(firebaseUser.uid, {
              token: refreshed.accessToken,
              refreshToken: refreshed.refreshToken || activeRefreshToken,
              tokenExpiresAt: refreshed.expiresAt ?? null,
              refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? null,
              login: userGh?.login ?? cookieSession?.login ?? null,
              scopes: refreshed.scopes || userGh?.scopes || cookieSession?.scopes,
              source: 'oauth',
            });
            userGh = getUserGithubTokenEntry(firebaseUser.uid);
            if (rawFbToken) {
              const bundle = encodeGithubOAuthSecretBundle({
                accessToken: refreshed.accessToken,
                refreshToken: refreshed.refreshToken || activeRefreshToken,
                tokenExpiresAt: refreshed.expiresAt ?? null,
                refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? null,
                login: userGh?.login ?? cookieSession?.login ?? null,
                scopes: refreshed.scopes || userGh?.scopes || cookieSession?.scopes,
              });
              if (bundle) {
                void firestoreSetUserSecret(firebaseUser.uid, 'github', bundle, rawFbToken);
              }
            }
          }
          if (cookieSession?.provider === 'github') {
            cookieSession = {
              ...cookieSession,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken || activeRefreshToken,
              tokenExpiresAt: refreshed.expiresAt ?? undefined,
              refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? undefined,
              scopes: refreshed.scopes || cookieSession.scopes,
            };
            cookieToRotate = sealOAuthSessionCookie(cookieSession);
          }
          liveCheck = await validateGithubTokenLive(activeToken, { force: true });
        }
      }

      const baseGh = verifyGithubPkceConnection(firebaseUser?.uid ?? null);
      const rawGithub =
        !baseGh.verified && cookieSession?.provider === 'github'
          ? {
              connected: true,
              verified: true,
              auth_method: 'pkce',
              auth_mode: 'pkce' as const,
              pkce_verified: true,
              lifetime: false,
              refresh_available: Boolean(cookieSession.refreshToken),
              masked_token: baseGh.masked_token,
              scopes: cookieSession.scopes,
              client_id_configured: Boolean(process.env['GITHUB_CLIENT_ID']?.trim()),
              redirect_uri: getRedirectUri('/auth/callback'),
              account: liveCheck.login || cookieSession.login || 'github-user',
            }
          : baseGh;

      const github = {
        ...rawGithub,
        account: liveCheck.login || rawGithub.account,
        token_valid: liveCheck.checked ? liveCheck.valid : Boolean(activeToken),
        token_expired: liveCheck.expired,
        refresh_available: Boolean(activeRefreshToken || rawGithub.refresh_available),
        auto_refreshed: autoRefreshed,
        expires_at:
          userGh?.source === 'pat' || rawGithub.lifetime
            ? null
            : activeExpiresAt
              ? new Date(activeExpiresAt).toISOString()
              : null,
        ...(liveCheck.expired
          ? {
              verified: false,
              reason:
                'GitHub rejected the saved credential (HTTP 401). Add a lifetime Personal Access Token or click Reconnect.',
            }
          : {}),
      };

      const headers: Record<string, string> = {};
      if (cookieToRotate) {
        headers['Set-Cookie'] =
          `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieToRotate)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${365 * 24 * 60 * 60}`;
      }
      sendJson(
        res,
        200,
        {
          primary_mcps: PRIMARY_MCPS,
          external_mcp_count: EXTERNAL_MCPS.length,
          github,
          vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
          catalog_secrets: listCatalogProviderSecrets(firebaseUser?.uid ?? null),
        },
        headers,
      );
      return;
    }

    if (pathname === '/api/connections/github/token') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!firebaseUser) {
        sendJson(res, 401, { error: 'Sign in with Google first to manage your lifetime GitHub token.' });
        return;
      }
      const rawFbToken = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null;
      if (method === 'DELETE') {
        deleteUserGithubToken(firebaseUser.uid);
        if (rawFbToken) {
          await firestoreDeleteUserSecret(firebaseUser.uid, 'github', rawFbToken);
        }
        sendJson(res, 200, { ok: true, github: verifyGithubPkceConnection(firebaseUser.uid) });
        return;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const rawToken = typeof body['token'] === 'string' ? body['token'].trim() : '';
        if (!rawToken || rawToken.length < 10 || rawToken.length > 512) {
          sendJson(res, 400, { error: 'Enter a valid GitHub Personal Access Token (ghp_... or github_pat_...).' });
          return;
        }
        const userResp = await fetch('https://api.github.com/user', {
          headers: buildGithubHeaders(rawToken),
        });
        if (!userResp.ok) {
          sendJson(res, 400, { error: `GitHub rejected this token (HTTP ${userResp.status}).` });
          return;
        }
        const payload = (await userResp.json()) as { login?: string; name?: string };
        const scopeHeader = userResp.headers.get('x-oauth-scopes') || '';
        const scopes = scopeHeader
          ? scopeHeader.split(/[\s,]+/).filter(Boolean)
          : ['read:user', 'repo'];
        const isPat = rawToken.startsWith('ghp_') || rawToken.startsWith('github_pat_');
        saveUserGithubToken(firebaseUser.uid, {
          token: rawToken,
          login: payload.login ?? null,
          scopes,
          source: isPat ? 'pat' : 'oauth',
        });
        if (rawFbToken) {
          await firestoreSetUserSecret(firebaseUser.uid, 'github', rawToken, rawFbToken);
        }
        recordActivityEvent({
          source: 'oauth-center',
          tool: 'github.set_lifetime_token',
          status: 'ok',
          summary: `Lifetime GitHub token verified for @${payload.login || 'github-user'}`,
          durationMs: 120,
        });
        sendJson(res, 200, {
          ok: true,
          github: {
            ...verifyGithubPkceConnection(firebaseUser.uid),
            token_valid: true,
            token_expired: false,
            auto_refreshed: false,
            expires_at: null,
          },
          account: {
            login: payload.login ?? null,
            name: payload.name ?? null,
            scopes,
            source: isPat ? 'pat' : 'oauth',
          },
        });
        return;
      }
    }

    if (pathname === '/api/connections/vercel/token') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!firebaseUser) {
        sendJson(res, 401, { error: 'Sign in with Google first to manage your Vercel token.' });
        return;
      }
      if (method === 'DELETE') {
        deleteUserVercelToken(firebaseUser.uid);
        sendJson(res, 200, { ok: true, vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid) });
        return;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const rawToken = typeof body['token'] === 'string' ? body['token'].trim() : '';
        if (!rawToken || rawToken.length < 10) {
          sendJson(res, 400, { error: 'Enter a valid Vercel personal access token.' });
          return;
        }
        const userResp = await fetch('https://api.vercel.com/v2/user', {
          headers: {
            Authorization: `Bearer ${rawToken}`,
            Accept: 'application/json',
            'User-Agent': 'Cortex-MCP-Gateway',
          },
        });
        if (!userResp.ok) {
          sendJson(res, 400, { error: `Vercel rejected this token (HTTP ${userResp.status}).` });
          return;
        }
        const payload = (await userResp.json()) as {
          user?: { username?: string; email?: string; name?: string };
        };
        const profile = {
          username: payload.user?.username ?? null,
          email: payload.user?.email ?? null,
          name: payload.user?.name ?? null,
        };
        saveUserVercelToken(firebaseUser.uid, rawToken, profile);
        sendJson(res, 200, {
          ok: true,
          vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
          account: profile,
        });
        return;
      }
    }

    if (pathname === '/api/connections/disconnect' && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const body = await readJsonBody(req);
      const provider = typeof body['provider'] === 'string' ? body['provider'] : '';
      if (provider === 'github') {
        deleteOAuthSession(cookies[SESSION_COOKIE_NAME]);
        res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
      }
      if (provider) disconnectProviderSession(provider, firebaseUser?.uid);
      sendJson(res, 200, {
        ok: true,
        github: verifyGithubPkceConnection(firebaseUser?.uid),
        vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
      });
      return;
    }

    // 10. Env readiness, Tokens, History
    if (pathname === '/api/env/readiness' && method === 'GET') {
      sendJson(res, 200, {
        app_url: getAppUrl(),
        redirect_uri: getRedirectUri('/auth/callback'),
        variables: getEnvReadiness(),
      });
      return;
    }

    if (pathname === '/api/tokens' && method === 'GET') {
      sendJson(res, 200, { tokens: listBearerTokens() });
      return;
    }
    if (pathname === '/api/tokens' && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const body = await readJsonBody(req);
      const label = typeof body['label'] === 'string' ? body['label'] : 'MCP Client';
      const clientRaw = typeof body['client'] === 'string' ? body['client'] : 'Claude';
      const allowedClients = ['Claude', 'Gemini', 'ChatGPT', 'Custom'] as const;
      const client = allowedClients.includes(clientRaw as (typeof allowedClients)[number])
        ? (clientRaw as (typeof allowedClients)[number])
        : 'Custom';
      const created = createBearerToken(label, client, {
        uid: firebaseUser?.uid ?? null,
        email: firebaseUser?.email ?? null,
      });
      sendJson(res, 200, { plaintext: created.plaintext, meta: created.meta, tokens: listBearerTokens() });
      return;
    }
    if (pathname.startsWith('/api/tokens/') && method === 'DELETE') {
      const id = pathname.slice('/api/tokens/'.length).trim();
      sendJson(res, 200, { ok: id ? revokeBearerToken(id) : false, tokens: listBearerTokens() });
      return;
    }

    if (pathname === '/api/history' && method === 'GET') {
      sendJson(res, 200, { events: getActivityEvents() });
      return;
    }

    // 10b. Browser inspection relay / VM CDP endpoint
    if (pathname === '/api/browser/execute' && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      if (firebaseUser?.uid && rawFbToken) {
        await hydrateInstaboxSecretFromFirestore(firebaseUser.uid, rawFbToken);
      }
      const body = await readJsonBody(req);
      const tool = typeof body['tool'] === 'string' ? body['tool'].trim() : '';
      const args =
        body['args'] && typeof body['args'] === 'object'
          ? (body['args'] as Record<string, unknown>)
          : {};
      const ownerUid =
        firebaseUser?.uid ?? (typeof body['owner_uid'] === 'string' ? body['owner_uid'] : null);
      const ownerEmail = firebaseUser?.email ?? null;
      registerInstaboxUserEmail(ownerUid, ownerEmail);
      if (!tool || !BROWSER_WORKER_TOOLS.has(tool)) {
        sendJson(res, 400, { ok: false, error: `Unknown browser tool "${tool}".` });
        return;
      }
      const outcome = await handleBrowserWorkerTool(tool, args, ownerUid, {
        skipRemoteRedirect: true,
        ownerEmail,
      });
      sendJson(res, outcome.ok ? 200 : 502, outcome);
      return;
    }

    // 11. Custom MCP servers (auto-detect / none / bearer / oauth / pkce + DCR) & catalog provider keys
    if (pathname.startsWith('/api/custom-mcps') || pathname.startsWith('/api/connections/providers')) {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(req);
      const cmcp = await handleCustomMcpRoute({
        pathname,
        method,
        body,
        firebaseUser,
        firebaseIdToken: rawFbToken,
        baseUrl,
      });
      if (cmcp.handled) {
        const extraHeaders = cmcp.setCookie ? { 'Set-Cookie': cmcp.setCookie } : undefined;
        sendJson(res, cmcp.status, cmcp.data ?? {}, extraHeaders);
        return;
      }
    }

    // 12. Timed disposable projects (5 min to 30 days max) — synced with Firestore REST
    if (pathname === '/api/projects' && method === 'GET') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const byId = new Map<string, ReturnType<typeof listDisposableProjects>[number]>();
      let firestoreSynced = false;

      if (firebaseUser?.uid && rawFbToken) {
        const fsList = await firestoreListUserProjects(firebaseUser.uid, rawFbToken);
        if (fsList.ok) {
          firestoreSynced = true;
          for (const p of fsList.projects) {
            upsertDisposableProject(p);
            byId.set(p.id, p);
          }
        }
      }
      for (const p of listDisposableProjects(firebaseUser?.uid ?? null)) {
        if (!byId.has(p.id)) byId.set(p.id, p);
      }

      const q = parsed.searchParams.get('q') || '';
      const extension = parsed.searchParams.get('extension') || undefined;
      const hasHtml = parsed.searchParams.get('hasHtml') === '1';

      const filtered = searchDisposableProjects({
        ownerUid: firebaseUser?.uid ?? null,
        query: q,
        extension,
        hasHtml,
        source: Array.from(byId.values()),
      });

      const projects = filtered.map((p) => {
        const sealed = sealDisposableProject(p);
        return {
          id: p.id,
          name: p.name,
          description: p.description,
          html: p.html,
          files: p.files,
          ttlMinutes: p.ttlMinutes,
          createdAt: p.createdAt,
          expiresAt: p.expiresAt,
          url: `${baseUrl}/p/${p.id}#d=${sealed}`,
          shortUrl: firestoreSynced ? `${baseUrl}/p/${p.id}` : undefined,
        };
      });
      sendJson(res, 200, { projects, count: projects.length, firestore_synced: firestoreSynced });
      return;
    }
    if (pathname === '/api/projects' && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const body = await readJsonBody(req);
      const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
      if (!name) {
        sendJson(res, 400, { error: 'Project name is required.' });
        return;
      }
      const created = createDisposableProject({
        ownerUid: firebaseUser?.uid ?? null,
        name,
        description: typeof body['description'] === 'string' ? body['description'] : '',
        ttlMinutes: body['ttlMinutes'],
        html: typeof body['html'] === 'string' ? body['html'] : '',
        files: Array.isArray(body['files']) ? (body['files'] as Array<{ path: string; content: string }>) : [],
      });

      let persistence: 'firestore' | 'in_memory_only' = 'in_memory_only';
      let persistenceError: string | undefined;
      if (firebaseUser?.uid && rawFbToken) {
        const fsRes = await firestoreCreateUserProject(created, firebaseUser.uid, rawFbToken);
        if (fsRes.ok) {
          persistence = 'firestore';
        } else {
          persistenceError = fsRes.error;
        }
      }

      const sealed = sealDisposableProject(created);
      const bareUrl = `${baseUrl}/p/${created.id}`;
      const shareUrl = `${bareUrl}#d=${sealed}`;
      sendJson(res, 201, {
        ok: true,
        persistence: persistence === 'firestore' ? 'firestore+stateless_link' : 'stateless_link',
        ...(persistenceError ? { persistence_error: persistenceError } : {}),
        project: {
          id: created.id,
          name: created.name,
          description: created.description,
          html: created.html,
          files: created.files,
          ttlMinutes: created.ttlMinutes,
          createdAt: created.createdAt,
          expiresAt: created.expiresAt,
          url: shareUrl,
          shortUrl: persistence === 'firestore' ? bareUrl : undefined,
        },
      });
      return;
    }
    if (pathname === '/api/projects/resolve' && method === 'POST') {
      const body = await readJsonBody(req);
      const expectedId = typeof body['id'] === 'string' ? body['id'].trim() : undefined;
      const token = extractSealedTokenFromUrlOrValue(body['token']) || extractSealedTokenFromUrlOrValue(body['url']);
      if (!token) {
        sendJson(res, 400, { ok: false, error: 'Missing or invalid sealed project token.' });
        return;
      }
      const unsealed = unsealDisposableProject(token, expectedId || undefined);
      if (!unsealed.ok) {
        sendJson(res, 400, { ok: false, error: unsealed.error });
        return;
      }
      if (unsealed.expired) {
        sendJson(res, 410, {
          ok: false,
          expired: true,
          error: 'This disposable project has expired and is no longer available.',
        });
        return;
      }
      const proj = unsealed.project;
      if (isProjectRevoked(proj.id)) {
        sendJson(res, 410, {
          ok: false,
          revoked: true,
          error: 'This disposable project link has been revoked and deleted.',
        });
        return;
      }
      upsertDisposableProject(proj);
      sendJson(res, 200, {
        ok: true,
        source: 'stateless_link',
        project: {
          id: proj.id,
          name: proj.name,
          description: proj.description,
          html: proj.html,
          files: proj.files,
          ttlMinutes: proj.ttlMinutes,
          createdAt: proj.createdAt,
          expiresAt: proj.expiresAt,
          url: `${baseUrl}/p/${proj.id}#d=${token}`,
        },
      });
      return;
    }
    if (pathname.startsWith('/api/projects/') && method === 'GET') {
      const id = pathname.slice('/api/projects/'.length).trim();
      const queryToken = parsed.searchParams.get('d');
      let lookup = getDisposableProject(id);
      let source: 'memory' | 'firestore' | 'stateless_link' = 'memory';

      if (!lookup.found && !lookup.expired && id) {
        const fsLookup = await firestoreGetDisposableProject(id);
        if (fsLookup.expired) {
          sendJson(res, 410, { error: 'This disposable project has expired and been removed.', expired: true });
          return;
        }
        if (fsLookup.found && fsLookup.project) {
          upsertDisposableProject(fsLookup.project);
          lookup = { found: true, expired: false, project: fsLookup.project };
          source = 'firestore';
        }
      }

      if (!lookup.found && !lookup.expired && queryToken) {
        const unsealed = unsealDisposableProject(queryToken, id || undefined);
        if (unsealed.ok) {
          if (unsealed.expired) {
            sendJson(res, 410, { error: 'This disposable project has expired and been removed.', expired: true });
            return;
          }
          upsertDisposableProject(unsealed.project);
          lookup = { found: true, expired: false, project: unsealed.project };
          source = 'stateless_link';
        }
      }

      if (lookup.revoked) {
        sendJson(res, 410, { error: 'This disposable project link has been revoked and deleted.', revoked: true });
        return;
      }
      if (lookup.expired) {
        sendJson(res, 410, { error: 'This disposable project has expired and been removed.', expired: true });
        return;
      }
      if (!lookup.found || !lookup.project) {
        sendJson(res, 404, { error: 'Disposable project not found or expired.', expired: false });
        return;
      }
      const sealed = sealDisposableProject(lookup.project);
      sendJson(res, 200, {
        source,
        project: {
          id: lookup.project.id,
          name: lookup.project.name,
          description: lookup.project.description,
          html: lookup.project.html,
          files: lookup.project.files,
          ttlMinutes: lookup.project.ttlMinutes,
          createdAt: lookup.project.createdAt,
          expiresAt: lookup.project.expiresAt,
          url: `${baseUrl}/p/${lookup.project.id}#d=${sealed}`,
        },
      });
      return;
    }
    if (pathname.startsWith('/api/projects/') && pathname.endsWith('/revoke') && method === 'POST') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const id = pathname.slice('/api/projects/'.length, -'/revoke'.length).trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Project id is required.' });
        return;
      }
      const deletedMem = deleteDisposableProject(id, firebaseUser?.uid ?? null);
      const revoked = revokeDisposableProject(id, firebaseUser?.uid ?? null);
      let deletedFs = false;
      if (rawFbToken) {
        const fsDel = await firestoreDeleteUserProject(id, rawFbToken);
        deletedFs = fsDel.ok;
      }
      const ok = revoked || deletedMem || deletedFs;
      sendJson(res, ok ? 200 : 403, {
        ok,
        id,
        revoked,
        deleted_memory: deletedMem,
        deleted_firestore: deletedFs,
      });
      return;
    }
    if (pathname.startsWith('/api/projects/') && method === 'DELETE') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const id = pathname.slice('/api/projects/'.length).trim();
      const deletedMem = id ? deleteDisposableProject(id, firebaseUser?.uid ?? null) : false;
      const revoked = id ? revokeDisposableProject(id, firebaseUser?.uid ?? null) : false;
      let deletedFs = false;
      if (id && rawFbToken) {
        const fsDel = await firestoreDeleteUserProject(id, rawFbToken);
        deletedFs = fsDel.ok;
      }
      const deleted = revoked || deletedMem || deletedFs;
      sendJson(res, deleted ? 200 : 404, {
        ok: deleted,
        id,
        revoked,
        deleted_memory: deletedMem,
        deleted_firestore: deletedFs,
      });
      return;
    }

    if (pathname.startsWith('/api/sandbox/')) {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(req);
      const sbx = await handleSandboxRoute({
        pathname,
        method,
        searchParams: parsed.searchParams,
        body,
        baseUrl,
        firebaseUser,
        firebaseIdToken: rawFbToken,
      });
      if (sbx.handled) {
        if (sbx.setCookie) res.setHeader('Set-Cookie', sbx.setCookie);
        if (sbx.rawBuffer) {
          res.statusCode = sbx.status;
          res.setHeader('Content-Type', sbx.contentType || 'application/octet-stream');
          if (sbx.contentDisposition) res.setHeader('Content-Disposition', sbx.contentDisposition);
          res.end(sbx.rawBuffer);
          return;
        }
        sendJson(res, sbx.status, sbx.data ?? {});
        return;
      }
    }

    if (pathname.startsWith('/api/instabox/')) {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(req);
      const ibx = await handleInstaboxRoute({
        pathname,
        method,
        searchParams: parsed.searchParams,
        body,
        firebaseUser,
        firebaseIdToken: rawFbToken,
      });
      if (ibx.handled) {
        sendJson(res, ibx.status, ibx.data ?? {});
        return;
      }
    }

    if (pathname.startsWith('/api/v4/')) {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(req);
      const v4 = await handleCortex4Route({
        pathname,
        method,
        searchParams: parsed.searchParams,
        body,
        firebaseUser,
      });
      if (v4.handled) {
        sendJson(res, v4.status, v4.data ?? {});
        return;
      }
    }

    if (pathname.startsWith('/api/studio/') || pathname === '/api/studio') {
      const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
      const rawFbToken =
        firebaseUser && req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : null;
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(req);
      const st = await handleStudioRoute({
        pathname,
        method,
        searchParams: parsed.searchParams,
        body,
        baseUrl,
        firebaseUser,
        firebaseIdToken: rawFbToken,
        cookieSessionId: cookies[SESSION_COOKIE_NAME] ?? null,
        cookieHeader: req.headers.cookie,
      });
      if (st.handled) {
        if (st.setCookie) {
          res.setHeader('Set-Cookie', st.setCookie);
        }
        if (st.rawBuffer) {
          res.statusCode = st.status;
          res.setHeader('Content-Type', st.contentType || 'application/octet-stream');
          res.end(st.rawBuffer);
          return;
        }
        sendJson(res, st.status, st.data ?? {});
        return;
      }
    }

    if (pathname === '/api/ai/validate' && method === 'POST') {
      const authHeader = req.headers.authorization;
      const pkceClaims = verifyPkceAccessToken(authHeader);
      const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
      const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);
      if (!firebaseUser && !pkceClaims && !bearerMeta) {
        sendJson(res, 401, { ok: false, error: 'Sign in first to validate AI provider keys.' });
        return;
      }
      const body = await readJsonBody(req);
      const result = await validateAiProviderKey(body);
      sendJson(res, result.status, result.data);
      return;
    }

    if (pathname === '/api/ai/chat' && method === 'POST') {
      const authHeader = req.headers.authorization;
      const pkceClaims = verifyPkceAccessToken(authHeader);
      const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
      const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);
      if (!firebaseUser && !pkceClaims && !bearerMeta) {
        sendJson(res, 401, { ok: false, error: 'Sign in first to use Cortex AI Playground.' });
        return;
      }
      const rawFbToken =
        firebaseUser && authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() || null : null;
      if (firebaseUser?.uid && rawFbToken) {
        await hydrateInstaboxSecretFromFirestore(firebaseUser.uid, rawFbToken);
      }
      const resolvedUser =
        firebaseUser ??
        (pkceClaims?.uid
          ? { uid: pkceClaims.uid, email: pkceClaims.email, name: null, emailVerified: true }
          : bearerMeta?.ownerUid
            ? { uid: bearerMeta.ownerUid, email: bearerMeta.ownerEmail ?? null, name: null, emailVerified: true }
            : null);
      registerInstaboxUserEmail(resolvedUser?.uid ?? null, resolvedUser?.email ?? null);
      const body = await readJsonBody(req);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      await runAiPlaygroundStream({
        body,
        mcpCtx: {
          source: 'ai-playground',
          firebaseUser: resolvedUser,
          bearerTokenLabel: bearerMeta?.label ?? null,
          pkceClaims,
          cookieSessionId: cookies[SESSION_COOKIE_NAME] ?? null,
          baseUrl,
          firebaseIdToken: rawFbToken,
          googleAccessToken:
            typeof req.headers['x-google-access-token'] === 'string'
              ? req.headers['x-google-access-token'].trim() || null
              : null,
        },
        emit: (event) => {
          if (!res.writableEnded) {
            res.write(`${JSON.stringify(event)}\n`);
          }
        },
      });
      if (!res.writableEnded) res.end();
      return;
    }

    sendJson(res, 404, { error: `Unknown route: ${method} ${pathname}` });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Unexpected server error' });
  }
}

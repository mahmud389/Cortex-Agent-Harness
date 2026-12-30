import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createBearerToken,
  createOAuthState,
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
  isAllowedRequestOrigin,
  listBearerTokens,
  recordActivityEvent,
  renderOAuthCallbackHtml,
  revokeBearerToken,
  saveOAuthSession,
  saveUserGithubToken,
  saveUserVercelToken,
  verifyGithubPkceConnection,
  verifyVercelClientIdConnection,
} from './server/oauthHelpers.ts';
import {
  buildGithubHeaders,
  hydrateGithubSecretFromFirestore,
  validateGithubTokenLive,
} from './server/githubAuth.ts';
import { executeMcpToolCall, handleJsonRpcMessage } from './server/mcpRouter.ts';
import { verifyFirebaseBearerToken } from './server/firebaseAuth.ts';
import { verifyPersonalBearerToken, verifyPkceAccessToken } from './server/oauthHelpers.ts';
import { EXTERNAL_MCPS, PRIMARY_MCPS } from './server/registry.ts';
import { handleCortex4Route } from './server/cortex4Routes.ts';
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
} from './server/cortexStore.ts';
import {
  handleCustomMcpOAuthCallback,
  handleCustomMcpRoute,
} from './server/customMcpRoutes.ts';
import {
  firestoreCreateUserProject,
  firestoreDeleteUserProject,
  firestoreDeleteUserSecret,
  firestoreGetDisposableProject,
  firestoreListUserProjects,
  firestoreSetUserSecret,
} from './server/firestoreRest.ts';
import {
  extractSealedTokenFromUrlOrValue,
  sealDisposableProject,
  unsealDisposableProject,
} from './server/projectSeal.ts';
import { handleSandboxRoute } from './server/sandboxRoutes.ts';
import { handleInstaboxRoute } from './server/instaboxRoutes.ts';
import { handleStudioRoute } from './server/studioRoutes.ts';
import { hydrateInstaboxSecretFromFirestore, registerInstaboxUserEmail } from './server/instaboxClient.ts';
import { BROWSER_WORKER_TOOLS, handleBrowserWorkerTool } from './server/browserWorker.ts';
import { runAiPlaygroundStream, validateAiProviderKey } from './server/aiPlaygroundRoutes.ts';
import { handleUipcRoute } from './server/uipcRoutes.ts';
import { handleMcpMediaRoute } from './server/mcpMediaStore.ts';

dotenv.config();

if (!process.env['INSTABOX_API_KEY']) {
  process.env['INSTABOX_API_KEY'] = 'ibk_s7le6e6mjelfgyiycunq5zuwo6qrbca3xxj2iduojoijvhfsho7q';
}
if (!process.env['INSTABOX_VM_ID'] && !process.env['INSTABOX_DEFAULT_MACHINE']) {
  process.env['INSTABOX_VM_ID'] = 'm_agri6tnr5myujixvajeak3raqm';
}

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'read:user repo';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax' as const,
  path: '/',
};

// MCP Gateway Endpoint (/api/mcp)
function getRequestBaseUrl(req: express.Request): string {
  const host = req.get('host');
  return host ? `${req.protocol}://${host}` : getAppUrl();
}

function extractRawBearer(header: string | undefined): string | null {
  return header?.startsWith('Bearer ') ? header.slice(7).trim() || null : null;
}

app.get('/api/mcp', async (req, res) => {
  const authHeader = req.headers.authorization;
  const pkceClaims = verifyPkceAccessToken(authHeader);
  const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
  const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);
  const cookieSessionId = (req.cookies?.[SESSION_COOKIE_NAME] as string | undefined) ?? null;
  const googleAccessToken =
    typeof req.headers['x-google-access-token'] === 'string'
      ? req.headers['x-google-access-token'].trim() || null
      : null;
  const resolvedUser =
    firebaseUser ??
    (pkceClaims?.uid
      ? { uid: pkceClaims.uid, email: pkceClaims.email, name: null, emailVerified: true }
      : bearerMeta?.ownerUid
        ? { uid: bearerMeta.ownerUid, email: bearerMeta.ownerEmail ?? null, name: null, emailVerified: true }
        : null);
  const status = await executeMcpToolCall('cortex.get_platform_status', {}, {
    source: pkceClaims
      ? 'pkce-oauth-client'
      : firebaseUser
        ? 'firebase-auth'
        : bearerMeta
          ? 'bearer-mcp-client'
          : 'http-get',
    firebaseUser: resolvedUser,
    bearerTokenLabel: bearerMeta?.label ?? null,
    pkceClaims,
    cookieSessionId,
    baseUrl: getRequestBaseUrl(req),
    firebaseIdToken: firebaseUser ? extractRawBearer(authHeader) : null,
    googleAccessToken,
  });
  res.json(status.data);
});

app.post('/api/mcp', async (req, res) => {
  const authHeader = req.headers.authorization;
  const pkceClaims = verifyPkceAccessToken(authHeader);
  const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
  const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);
  const cookieSessionId = (req.cookies?.[SESSION_COOKIE_NAME] as string | undefined) ?? null;
  const googleAccessToken =
    typeof req.headers['x-google-access-token'] === 'string'
      ? req.headers['x-google-access-token'].trim() || null
      : null;
  const resolvedUser =
    firebaseUser ??
    (pkceClaims?.uid
      ? { uid: pkceClaims.uid, email: pkceClaims.email, name: null, emailVerified: true }
      : bearerMeta?.ownerUid
        ? { uid: bearerMeta.ownerUid, email: bearerMeta.ownerEmail ?? null, name: null, emailVerified: true }
        : null);
  const result = await handleJsonRpcMessage(req.body || {}, {
    source: pkceClaims
      ? 'pkce-oauth-client'
      : firebaseUser
        ? 'firebase-auth'
        : bearerMeta
          ? 'bearer-mcp-client'
          : 'cortex-ui',
    firebaseUser: resolvedUser,
    bearerTokenLabel: bearerMeta?.label ?? null,
    pkceClaims,
    cookieSessionId,
    baseUrl: getRequestBaseUrl(req),
    firebaseIdToken: firebaseUser ? extractRawBearer(authHeader) : null,
    googleAccessToken,
  });
  res.json(result);
});

// Env readiness (never returns secret values)
app.get('/api/env/readiness', (_req, res) => {
  res.json({
    app_url: getAppUrl(),
    redirect_uri: getRedirectUri('/auth/callback'),
    variables: getEnvReadiness(),
  });
});

// Connection status & verification
app.get('/api/connections', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
  if (firebaseUser?.uid && rawFbToken) {
    await Promise.all([
      hydrateInstaboxSecretFromFirestore(firebaseUser.uid, rawFbToken),
      hydrateGithubSecretFromFirestore(firebaseUser.uid, rawFbToken),
    ]);
  }
  const userGh = firebaseUser?.uid ? getUserGithubTokenEntry(firebaseUser.uid) : null;
  const activeToken = userGh?.token || getGithubAccessToken(firebaseUser?.uid) || null;
  const liveCheck = await validateGithubTokenLive(activeToken);
  const baseGh = verifyGithubPkceConnection(firebaseUser?.uid ?? null);
  const github = {
    ...baseGh,
    account: liveCheck.login || baseGh.account,
    token_valid: liveCheck.checked ? liveCheck.valid : Boolean(activeToken),
    token_expired: liveCheck.expired,
    auto_refreshed: false,
    expires_at:
      userGh?.source === 'pat' || baseGh.lifetime
        ? null
        : userGh?.tokenExpiresAt
          ? new Date(userGh.tokenExpiresAt).toISOString()
          : null,
    ...(liveCheck.expired
      ? {
          verified: false,
          reason:
            'GitHub rejected the saved credential (HTTP 401). Add a lifetime Personal Access Token or click Reconnect.',
        }
      : {}),
  };
  res.json({
    primary_mcps: PRIMARY_MCPS,
    external_mcp_count: EXTERNAL_MCPS.length,
    github,
    vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
    catalog_secrets: listCatalogProviderSecrets(firebaseUser?.uid ?? null),
  });
});

// Per-user lifetime GitHub Personal Access Token management
app.post('/api/connections/github/token', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    res.status(401).json({ error: 'Sign in with Google first to manage your lifetime GitHub token.' });
    return;
  }
  const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!rawToken || rawToken.length < 10 || rawToken.length > 512) {
    res.status(400).json({ error: 'Enter a valid GitHub Personal Access Token (ghp_... or github_pat_...).' });
    return;
  }
  try {
    const userResp = await fetch('https://api.github.com/user', {
      headers: buildGithubHeaders(rawToken),
    });
    if (!userResp.ok) {
      res.status(400).json({ error: `GitHub rejected this token (HTTP ${userResp.status}).` });
      return;
    }
    const payload = (await userResp.json()) as { login?: string; name?: string };
    const scopeHeader = userResp.headers.get('x-oauth-scopes') || '';
    const scopes = scopeHeader ? scopeHeader.split(/[\s,]+/).filter(Boolean) : ['read:user', 'repo'];
    const isPat = rawToken.startsWith('ghp_') || rawToken.startsWith('github_pat_');
    saveUserGithubToken(firebaseUser.uid, {
      token: rawToken,
      login: payload.login ?? null,
      scopes,
      source: isPat ? 'pat' : 'oauth',
    });
    const rawFbToken = extractRawBearer(req.headers.authorization);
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
    res.json({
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
  } catch {
    res.status(502).json({ error: 'Could not reach GitHub API to verify token.' });
  }
});

app.delete('/api/connections/github/token', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  deleteUserGithubToken(firebaseUser.uid);
  const rawFbToken = extractRawBearer(req.headers.authorization);
  if (rawFbToken) {
    await firestoreDeleteUserSecret(firebaseUser.uid, 'github', rawFbToken);
  }
  recordActivityEvent({
    source: 'oauth-center',
    tool: 'github.remove_lifetime_token',
    status: 'warning',
    summary: `Removed GitHub token for ${firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
    durationMs: 1,
  });
  res.json({ ok: true, github: verifyGithubPkceConnection(firebaseUser.uid) });
});

// Per-user Vercel token management (validated live against Vercel API)
app.post('/api/connections/vercel/token', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    res.status(401).json({ error: 'Sign in with Google first to save your Vercel token.' });
    return;
  }

  const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!rawToken || rawToken.length < 10) {
    res.status(400).json({ error: 'Enter a valid Vercel personal access token.' });
    return;
  }

  try {
    const userResp = await fetch('https://api.vercel.com/v2/user', {
      headers: { Authorization: `Bearer ${rawToken}` },
    });
    if (!userResp.ok) {
      res.status(400).json({ error: 'Vercel rejected this token. Check that it is valid and active.' });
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
    recordActivityEvent({
      source: 'oauth-center',
      tool: 'vercel.set_user_token',
      status: 'ok',
      summary: `Vercel token verified for ${profile.username ? `@${profile.username}` : firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
      durationMs: 120,
    });

    res.json({
      ok: true,
      vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
      account: profile,
    });
  } catch {
    res.status(502).json({ error: 'Could not reach Vercel API to verify token.' });
  }
});

app.delete('/api/connections/vercel/token', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  if (!firebaseUser) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  deleteUserVercelToken(firebaseUser.uid);
  recordActivityEvent({
    source: 'oauth-center',
    tool: 'vercel.remove_user_token',
    status: 'warning',
    summary: `Removed Vercel token for ${firebaseUser.email || firebaseUser.uid.slice(0, 8)}`,
    durationMs: 1,
  });
  res.json({
    ok: true,
    vercel: verifyVercelClientIdConnection(undefined, firebaseUser.uid),
  });
});

app.post('/api/connections/disconnect', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const provider = typeof req.body?.provider === 'string' ? req.body.provider : '';
  if (provider === 'github') {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteOAuthSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  }
  if (provider) {
    disconnectProviderSession(provider, firebaseUser?.uid);
    recordActivityEvent({
      source: 'oauth-center',
      tool: 'disconnect_provider',
      status: 'warning',
      summary: `Disconnected "${provider}" session`,
      durationMs: 1,
    });
  }
  res.json({
    ok: true,
    github: verifyGithubPkceConnection(firebaseUser?.uid),
    vercel: verifyVercelClientIdConnection(undefined, firebaseUser?.uid),
  });
});

// OAuth 2.1 + PKCE GitHub Popup Flow
app.get('/api/auth/url', (_req, res) => {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  if (!clientId) {
    res.status(400).json({
      error: 'GITHUB_CLIENT_ID is not configured on the server. Set it in Settings > Secrets or use the PKCE Consent Simulator below.',
      configured: false,
      redirect_uri: getRedirectUri('/auth/callback'),
    });
    return;
  }

  const { state, nonce, codeChallenge } = createOAuthState('github', ['read:user', 'repo']);
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  if (state && state.startsWith('cmcp1.')) {
    res.clearCookie(STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
    });
    const outcome = await handleCustomMcpOAuthCallback({
      state,
      code,
      error,
      cookieNonce: stateNonce,
    });
    res
      .status(outcome.ok ? 200 : 400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          outcome.ok,
          outcome.error,
          outcome.ok ? { provider: outcome.mcpName || 'custom-mcp', login: outcome.mcpName } : undefined,
        ),
      );
    return;
  }

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  const pending = consumeOAuthState(state, stateNonce);
  if (error || !code || !pending) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth PKCE state'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Cortex-MCP-Gateway',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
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
    };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error || 'Token exchange failed');
    }

    let login = 'github-user';
    try {
      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Cortex-MCP-Gateway',
        },
      });
      if (userResp.ok) {
        const userData = (await userResp.json()) as { login?: string };
        if (userData.login) login = userData.login;
      }
    } catch {
      // Non-fatal profile lookup failure
    }

    const now = Date.now();
    const finalScopes = tokenData.scope ? tokenData.scope.split(/[\s,]+/).filter(Boolean) : pending.scopes;
    const sessionId = crypto.randomBytes(32).toString('hex');
    saveOAuthSession(sessionId, {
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
      provider: 'github',
      authMethod: 'pkce',
      scopes: finalScopes,
      login,
    });

    recordActivityEvent({
      source: 'github-oauth',
      tool: 'github.verify_pkce_connection',
      status: 'ok',
      summary: `GitHub PKCE OAuth verified for @${login}${tokenData.refresh_token ? ' (auto-refresh enabled)' : ''}`,
      durationMs: 180,
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true, undefined, { provider: 'github', login, scopes: finalScopes }));
  } catch (err) {
    console.error('OAuth callback error:', err);
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Token exchange failed'));
  }
});

app.get('/api/auth/status', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getOAuthSession(sid);
  const gh = verifyGithubPkceConnection(firebaseUser?.uid ?? null);
  res.json({
    connected: Boolean(session) || gh.verified,
    github: gh,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin) && req.headers.origin) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteOAuthSession(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// Bearer token management
app.get('/api/tokens', (_req, res) => {
  res.json({ tokens: listBearerTokens() });
});

app.post('/api/tokens', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const label = typeof req.body?.label === 'string' ? req.body.label : 'MCP Client';
  const clientRaw = typeof req.body?.client === 'string' ? req.body.client : 'Claude';
  const allowedClients = ['Claude', 'Gemini', 'ChatGPT', 'Custom'] as const;
  const client = allowedClients.includes(clientRaw as (typeof allowedClients)[number])
    ? (clientRaw as (typeof allowedClients)[number])
    : 'Custom';
  const created = createBearerToken(label, client, {
    uid: firebaseUser?.uid ?? null,
    email: firebaseUser?.email ?? null,
  });
  recordActivityEvent({
    source: 'token-vault',
    tool: 'create_mcp_token',
    status: 'ok',
    summary: `Issued Bearer token "${created.meta.label}" for ${created.meta.client}`,
    durationMs: 2,
  });
  res.status(201).json(created);
});

app.delete('/api/tokens/:id', (req, res) => {
  const removed = revokeBearerToken(req.params.id);
  res.json({ ok: removed });
});

// Activity history
app.get('/api/history', (_req, res) => {
  res.json({ events: getActivityEvents() });
});

// Timed disposable projects (5 min to 30 days max) — parity with api/router.ts
app.get('/api/projects', async (req, res) => {
  const baseUrl = getRequestBaseUrl(req);
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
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

  const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
  const extension = typeof req.query['extension'] === 'string' ? req.query['extension'] : undefined;
  const hasHtml = req.query['hasHtml'] === '1';

  const projects = searchDisposableProjects({
    ownerUid: firebaseUser?.uid ?? null,
    query: q,
    extension,
    hasHtml,
    source: Array.from(byId.values()),
  }).map((p) => {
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
  res.json({ projects, count: projects.length, firestore_synced: firestoreSynced });
});

app.post('/api/projects', async (req, res) => {
  const baseUrl = getRequestBaseUrl(req);
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
  const body = (req.body || {}) as Record<string, unknown>;
  const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
  if (!name) {
    res.status(400).json({ error: 'Project name is required.' });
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
  res.status(201).json({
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
      url: `${bareUrl}#d=${sealed}`,
      shortUrl: persistence === 'firestore' ? bareUrl : undefined,
    },
  });
});

app.post('/api/projects/resolve', (req, res) => {
  const baseUrl = getRequestBaseUrl(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const expectedId = typeof body['id'] === 'string' ? body['id'].trim() : undefined;
  const token =
    extractSealedTokenFromUrlOrValue(body['token']) ||
    extractSealedTokenFromUrlOrValue(body['url']);
  if (!token) {
    res.status(400).json({ ok: false, error: 'Missing or invalid sealed project token.' });
    return;
  }
  const unsealed = unsealDisposableProject(token, expectedId || undefined);
  if (!unsealed.ok) {
    res.status(400).json({ ok: false, error: unsealed.error });
    return;
  }
  if (unsealed.expired) {
    res.status(410).json({
      ok: false,
      expired: true,
      error: 'This disposable project has expired and is no longer available.',
    });
    return;
  }
  const proj = unsealed.project;
  if (isProjectRevoked(proj.id)) {
    res.status(410).json({
      ok: false,
      revoked: true,
      error: 'This disposable project link has been revoked and deleted.',
    });
    return;
  }
  upsertDisposableProject(proj);
  res.json({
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
});

app.get('/api/projects/:id', async (req, res) => {
  const baseUrl = getRequestBaseUrl(req);
  const id = req.params.id.trim();
  const queryToken = typeof req.query['d'] === 'string' ? req.query['d'] : null;
  let lookup = getDisposableProject(id);
  let source: 'memory' | 'firestore' | 'stateless_link' = 'memory';

  if (!lookup.found && !lookup.expired && id) {
    const fsLookup = await firestoreGetDisposableProject(id);
    if (fsLookup.expired) {
      res.status(410).json({ error: 'This disposable project has expired and been removed.', expired: true });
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
        res.status(410).json({ error: 'This disposable project has expired and been removed.', expired: true });
        return;
      }
      upsertDisposableProject(unsealed.project);
      lookup = { found: true, expired: false, project: unsealed.project };
      source = 'stateless_link';
    }
  }

  if (lookup.revoked) {
    res.status(410).json({ error: 'This disposable project link has been revoked and deleted.', revoked: true });
    return;
  }
  if (lookup.expired) {
    res.status(410).json({ error: 'This disposable project has expired and been removed.', expired: true });
    return;
  }
  if (!lookup.found || !lookup.project) {
    res.status(404).json({ error: 'Disposable project not found or expired.', expired: false });
    return;
  }
  const sealed = sealDisposableProject(lookup.project);
  res.json({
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
});

app.post('/api/projects/:id/revoke', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
  const id = req.params.id.trim();
  const deletedMem = id ? deleteDisposableProject(id, firebaseUser?.uid ?? null) : false;
  const revoked = id ? revokeDisposableProject(id, firebaseUser?.uid ?? null) : false;
  let deletedFs = false;
  if (id && rawFbToken) {
    const fsDel = await firestoreDeleteUserProject(id, rawFbToken);
    deletedFs = fsDel.ok;
  }
  const ok = revoked || deletedMem || deletedFs;
  res.status(ok ? 200 : 403).json({
    ok,
    id,
    revoked,
    deleted_memory: deletedMem,
    deleted_firestore: deletedFs,
  });
});

app.delete('/api/projects/:id', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
  const id = req.params.id.trim();
  const deletedMem = id ? deleteDisposableProject(id, firebaseUser?.uid ?? null) : false;
  const revoked = id ? revokeDisposableProject(id, firebaseUser?.uid ?? null) : false;
  let deletedFs = false;
  if (id && rawFbToken) {
    const fsDel = await firestoreDeleteUserProject(id, rawFbToken);
    deletedFs = fsDel.ok;
  }
  const deleted = revoked || deletedMem || deletedFs;
  res.status(deleted ? 200 : 404).json({
    ok: deleted,
    id,
    revoked,
    deleted_memory: deletedMem,
    deleted_firestore: deletedFs,
  });
});

// Signed ephemeral MCP screenshot media endpoint (shared handler with api/router.ts)
app.all(/^\/api\/mcp\/media\/.+$/, async (req, res) => {
  try {
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const handled = await handleMcpMediaRoute(
      req,
      res,
      parsed.pathname.replace(/\/+$/, ''),
      parsed.searchParams,
    );
    if (!handled && !res.writableEnded) {
      res.status(404).json({ ok: false, error: 'Unknown MCP media endpoint.' });
    }
  } catch (err) {
    if (!res.writableEnded) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'MCP media error' });
    }
  }
});

// UIPC VM live embed & action mirroring endpoints (shared handler with api/router.ts)
app.all(/^\/api\/uipc(?:\/.*)?$/, async (req, res) => {
  try {
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const baseUrl = getRequestBaseUrl(req);
    const handled = await handleUipcRoute(
      req,
      res,
      parsed.pathname.replace(/\/+$/, ''),
      parsed.searchParams,
      baseUrl,
    );
    if (!handled && !res.writableEnded) {
      res.status(404).json({ ok: false, error: 'Unknown UIPC VM endpoint.' });
    }
  } catch (err) {
    if (!res.writableEnded) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'UIPC VM error' });
    }
  }
});

// Browser Lab & Worker execution route (parity with api/router.ts)
app.post('/api/browser/execute', async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
    if (firebaseUser?.uid && rawFbToken) {
      await hydrateInstaboxSecretFromFirestore(firebaseUser.uid, rawFbToken);
    }
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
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
      res.status(400).json({ ok: false, error: `Unknown browser tool "${tool}".` });
      return;
    }
    const outcome = await handleBrowserWorkerTool(tool, args, ownerUid, {
      skipRemoteRedirect: true,
      ownerEmail,
    });
    res.status(outcome.ok ? 200 : 502).json(outcome);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Browser execution failed' });
  }
});

// Custom MCP & catalog provider key routes (shared handler with api/router.ts)
app.all(/^\/api\/(?:custom-mcps|connections\/providers)(?:\/.*)?$/, async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const cmcp = await handleCustomMcpRoute({
      pathname: parsed.pathname.replace(/\/+$/, ''),
      method: req.method.toUpperCase(),
      body,
      firebaseUser,
      firebaseIdToken: rawFbToken,
      baseUrl: getRequestBaseUrl(req),
    });
    if (cmcp.setCookie) {
      res.setHeader('Set-Cookie', cmcp.setCookie);
    }
    res.status(cmcp.status).json(cmcp.data ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected custom MCP error' });
  }
});

// Cortex Sandbox Studio routes (shared handler with api/router.ts)
app.all(/^\/api\/sandbox\/.+/, async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const sbx = await handleSandboxRoute({
      pathname: parsed.pathname.replace(/\/+$/, ''),
      method: req.method.toUpperCase(),
      searchParams: parsed.searchParams,
      body,
      baseUrl: getRequestBaseUrl(req),
      firebaseUser,
      firebaseIdToken: rawFbToken,
    });
    if (sbx.setCookie) {
      res.setHeader('Set-Cookie', sbx.setCookie);
    }
    if (sbx.rawBuffer) {
      res.status(sbx.status);
      res.setHeader('Content-Type', sbx.contentType || 'application/octet-stream');
      if (sbx.contentDisposition) res.setHeader('Content-Disposition', sbx.contentDisposition);
      res.end(sbx.rawBuffer);
      return;
    }
    res.status(sbx.status).json(sbx.data ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected sandbox error' });
  }
});

// InstaBox Cloud VM & Computer Use routes (shared handler with api/router.ts)
app.all(/^\/api\/instabox\/.+/, async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const ibx = await handleInstaboxRoute({
      pathname: parsed.pathname.replace(/\/+$/, ''),
      method: req.method.toUpperCase(),
      searchParams: parsed.searchParams,
      body,
      firebaseUser,
      firebaseIdToken: rawFbToken,
    });
    res.status(ibx.status).json(ibx.data ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected InstaBox error' });
  }
});

// Cortex 4.0 Engineering Infrastructure routes (shared handler with api/router.ts)
app.all(/^\/api\/v4\/.+/, async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const v4 = await handleCortex4Route({
      pathname: parsed.pathname.replace(/\/+$/, ''),
      method: req.method.toUpperCase(),
      searchParams: parsed.searchParams,
      body,
      firebaseUser,
    });
    res.status(v4.status).json(v4.data ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected Cortex 4.0 error' });
  }
});

// Cortex Studio Cloud IDE & Shared Persistent Workspace routes
app.all(/^\/api\/studio(?:\/.*)?$/, async (req, res) => {
  try {
    const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
    const rawFbToken = firebaseUser ? extractRawBearer(req.headers.authorization) : null;
    const parsed = new URL(req.originalUrl || req.url, 'http://localhost');
    const body =
      req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const st = await handleStudioRoute({
      pathname: parsed.pathname.replace(/\/+$/, '') || '/',
      method: req.method.toUpperCase(),
      searchParams: parsed.searchParams,
      body,
      baseUrl: getRequestBaseUrl(req),
      firebaseUser,
      firebaseIdToken: rawFbToken,
      cookieSessionId: (req.cookies?.[SESSION_COOKIE_NAME] as string | undefined) ?? null,
      cookieHeader: req.headers.cookie,
    });
    if (st.setCookie) {
      res.setHeader('Set-Cookie', st.setCookie);
    }
    if (st.rawBuffer) {
      res.status(st.status);
      res.setHeader('Content-Type', st.contentType || 'application/octet-stream');
      res.end(st.rawBuffer);
      return;
    }
    res.status(st.status).json(st.data ?? {});
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected Cortex Studio error' });
  }
});

// Cortex AI Playground (BYOK multi-provider proxy with full MCP tool parity)
app.post('/api/ai/validate', async (req, res) => {
  const firebaseUser = await verifyFirebaseBearerToken(req.headers.authorization);
  const pkceClaims = firebaseUser ? null : verifyPkceAccessToken(req.headers.authorization);
  const bearerMeta = firebaseUser || pkceClaims ? null : verifyPersonalBearerToken(req.headers.authorization);
  if (!firebaseUser && !pkceClaims && !bearerMeta) {
    res.status(401).json({ ok: false, error: 'Sign in first to validate AI provider keys.' });
    return;
  }
  const body =
    req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const result = await validateAiProviderKey(body);
  res.status(result.status).json(result.data);
});

app.post('/api/ai/chat', async (req, res) => {
  const authHeader = req.headers.authorization;
  const pkceClaims = verifyPkceAccessToken(authHeader);
  const firebaseUser = pkceClaims ? null : await verifyFirebaseBearerToken(authHeader);
  const bearerMeta = pkceClaims || firebaseUser ? null : verifyPersonalBearerToken(authHeader);
  if (!firebaseUser && !pkceClaims && !bearerMeta) {
    res.status(401).json({ ok: false, error: 'Sign in first to use Cortex AI Playground.' });
    return;
  }
  const rawFbToken = firebaseUser ? extractRawBearer(authHeader) : null;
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
  const body =
    req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
      ? (req.body as Record<string, unknown>)
      : {};

  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  req.on('close', () => ac.abort());

  await runAiPlaygroundStream({
    body,
    mcpCtx: {
      source: 'ai-playground',
      firebaseUser: resolvedUser,
      bearerTokenLabel: bearerMeta?.label ?? null,
      pkceClaims,
      cookieSessionId: (req.cookies?.[SESSION_COOKIE_NAME] as string | undefined) ?? null,
      baseUrl: getRequestBaseUrl(req),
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
    signal: ac.signal,
  });

  if (!res.writableEnded) res.end();
});

// Mount Vite in dev or dist/ in production on port 3000
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Cortex server listening on http://0.0.0.0:${port}`);
  });
}

startServer();

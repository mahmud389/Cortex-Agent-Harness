import {
  addCustomMcp,
  deleteCatalogProviderSecret,
  getCustomMcpById,
  listCatalogProviderSecrets,
  listCustomMcps,
  removeCustomMcp,
  sanitizeCustomMcp,
  saveCatalogProviderSecret,
  updateCustomMcp,
  type CustomMcpAuthMode,
} from './cortexStore.ts';
import {
  consumeCustomMcpOAuthState,
  createCustomMcpOAuthFlow,
  exchangeCustomMcpCode,
  guessNameFromUrl,
  normalizeMcpUrl,
  probeCustomMcpAuth,
  registerDynamicOAuthClient,
  syncRemoteMcp,
} from './customMcpClient.ts';
import { getAppUrl, getRedirectUri, STATE_COOKIE_NAME } from './oauthHelpers.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';
import {
  firestoreDeleteUserSecret,
  firestoreSetUserSecret,
} from './firestoreRest.ts';
import {
  hydrateInstaboxSecretFromFirestore,
  verifyInstaboxApiKey,
} from './instaboxClient.ts';

export interface CustomMcpRouteRequest {
  pathname: string;
  method: string;
  body: Record<string, unknown>;
  firebaseUser: VerifiedFirebaseUser | null;
  firebaseIdToken?: string | null;
  baseUrl: string;
}

export interface CustomMcpRouteResponse {
  handled: boolean;
  status: number;
  data?: unknown;
  setCookie?: string;
}

const CATALOG_KEY_PROVIDERS = new Set(['instabox', 'postgres', 'cloudflare', 'linear', 'notion', 'slack']);

function resolveCallbackRedirectUri(baseUrl?: string): string {
  // Prefer APP_URL when set (required in AI Studio iframe); otherwise derive from request base URL (Vercel)
  const appUrl = process.env['APP_URL']?.trim();
  if (appUrl) return `${appUrl.replace(/\/+$/, '')}/auth/callback`;
  if (baseUrl) return `${baseUrl.replace(/\/+$/, '')}/auth/callback`;
  return getRedirectUri('/auth/callback');
}

export async function handleCustomMcpOAuthCallback(input: {
  state?: string;
  code?: string;
  error?: string;
  cookieNonce?: string;
}): Promise<{ handled: boolean; ok: boolean; error?: string; mcpName?: string }> {
  if (!input.state || !input.state.startsWith('cmcp1.')) {
    return { handled: false, ok: false };
  }
  if (input.error) {
    return { handled: true, ok: false, error: input.error };
  }
  if (!input.code) {
    return { handled: true, ok: false, error: 'Missing authorization code from remote MCP server.' };
  }

  const pending = consumeCustomMcpOAuthState(input.state, input.cookieNonce);
  if (!pending) {
    return { handled: true, ok: false, error: 'Invalid or expired custom MCP OAuth state.' };
  }

  const exchanged = await exchangeCustomMcpCode(pending, input.code);
  if (!exchanged.ok || !exchanged.accessToken) {
    updateCustomMcp(pending.mcpId, {
      status: 'error',
      lastError: exchanged.error || 'Token exchange failed.',
      lastCheckedAt: new Date().toISOString(),
    });
    return { handled: true, ok: false, error: exchanged.error || 'Token exchange failed.' };
  }

  let mcp = getCustomMcpById(pending.mcpId);
  if (!mcp) {
    // Handle stateless cold start: recreate entry so the user doesn't lose their sign-in!
    mcp = addCustomMcp({
      ownerUid: pending.ownerUid,
      name: guessNameFromUrl(pending.mcpUrl),
      url: pending.mcpUrl,
      authMode: 'pkce',
      status: 'connected',
      source: 'app',
      oauth: {
        tokenEndpoint: pending.tokenEndpoint,
        clientId: pending.clientId,
        clientSecret: pending.clientSecret,
        scopes: pending.scopes,
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken ?? null,
        expiresAt: exchanged.expiresAt ?? null,
      },
    });
  } else {
    updateCustomMcp(mcp.id, {
      status: 'connected',
      lastError: null,
      lastCheckedAt: new Date().toISOString(),
      oauth: {
        ...(mcp.oauth || {}),
        clientId: pending.clientId,
        ...(pending.clientSecret ? { clientSecret: pending.clientSecret } : {}),
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken ?? mcp.oauth?.refreshToken ?? null,
        expiresAt: exchanged.expiresAt ?? null,
        scopes: exchanged.scope ? exchanged.scope.split(/\s+/).filter(Boolean) : pending.scopes,
      },
    });
  }

  // Immediately discover and cache tools from the newly authorized MCP server
  const sync = await syncRemoteMcp(mcp.url, exchanged.accessToken);
  if (sync.ok) {
    updateCustomMcp(mcp.id, {
      status: 'connected',
      lastError: null,
      tools: sync.tools,
      serverInfo: sync.serverInfo,
      lastSyncedAt: new Date().toISOString(),
    });
  } else {
    updateCustomMcp(mcp.id, {
      status: sync.status === 401 ? 'requires_auth' : 'error',
      lastError: sync.error || 'Connected, but failed to list tools.',
    });
  }

  return { handled: true, ok: true, mcpName: mcp.name };
}

export async function handleCustomMcpRoute(req: CustomMcpRouteRequest): Promise<CustomMcpRouteResponse> {
  const { pathname, method, body, firebaseUser, baseUrl } = req;

  // Per-user catalog API key routes: /api/connections/providers & /api/connections/providers/:id
  if (pathname === '/api/connections/providers' && method === 'GET') {
    await hydrateInstaboxSecretFromFirestore(firebaseUser?.uid ?? null, req.firebaseIdToken ?? null);
    return {
      handled: true,
      status: 200,
      data: { providers: listCatalogProviderSecrets(firebaseUser?.uid ?? null) },
    };
  }
  const provMatch = pathname.match(/^\/api\/connections\/providers\/([a-z0-9_-]+)$/);
  if (provMatch) {
    const providerId = provMatch[1];
    if (!CATALOG_KEY_PROVIDERS.has(providerId)) {
      return { handled: true, status: 400, data: { error: `Unknown provider "${providerId}".` } };
    }
    if (!firebaseUser) {
      return { handled: true, status: 401, data: { error: 'Sign in with Google first to save provider credentials.' } };
    }
    if (method === 'DELETE') {
      deleteCatalogProviderSecret(firebaseUser.uid, providerId);
      if (req.firebaseIdToken) {
        await firestoreDeleteUserSecret(firebaseUser.uid, providerId, req.firebaseIdToken);
      }
      return { handled: true, status: 200, data: { ok: true, providers: listCatalogProviderSecrets(firebaseUser.uid) } };
    }
    if (method === 'POST') {
      const token = typeof body['token'] === 'string' ? body['token'].trim() : '';
      if (!token || token.length < 4) {
        return { handled: true, status: 400, data: { error: 'Enter a valid API key, token, or connection string.' } };
      }
      let extraMachines: unknown[] | undefined;
      if (providerId === 'instabox') {
        const verified = await verifyInstaboxApiKey(token);
        if (!verified.ok) {
          return {
            handled: true,
            status: verified.status === 401 || verified.status === 403 ? 401 : 400,
            data: { ok: false, error: verified.error || 'InstaBox rejected this API key.' },
          };
        }
        extraMachines = verified.machines;
      }
      const saved = saveCatalogProviderSecret(firebaseUser.uid, providerId, token);
      let firestorePersisted = false;
      if (req.firebaseIdToken && token.length >= 10 && token.length <= 512) {
        const fsRes = await firestoreSetUserSecret(firebaseUser.uid, providerId, token, req.firebaseIdToken);
        firestorePersisted = fsRes.ok;
      }
      return {
        handled: true,
        status: 200,
        data: {
          ok: true,
          saved,
          firestorePersisted,
          ...(extraMachines !== undefined ? { machines: extraMachines, source: 'user_secret' } : {}),
          providers: listCatalogProviderSecrets(firebaseUser.uid),
        },
      };
    }
  }

  if (!pathname.startsWith('/api/custom-mcps')) {
    return { handled: false, status: 404 };
  }

  // 1. Auto-detect auth method for any pasted link (no manual https:// required!)
  if (pathname === '/api/custom-mcps/probe' && method === 'POST') {
    const rawUrl = typeof body['url'] === 'string' ? body['url'].trim() : '';
    if (!rawUrl) {
      return { handled: true, status: 400, data: { ok: false, error: 'Paste an MCP URL or domain first.' } };
    }
    const probe = await probeCustomMcpAuth(rawUrl);
    return {
      handled: true,
      status: probe.error && !probe.reachable && !probe.ok ? 400 : 200,
      data: probe,
    };
  }

  // 2. List custom MCPs
  if (pathname === '/api/custom-mcps' && method === 'GET') {
    return {
      handled: true,
      status: 200,
      data: { custom_mcps: listCustomMcps(firebaseUser?.uid ?? null) },
    };
  }

  // 3. Create custom MCP (with auto-URL normalization, auto-auth detection, and immediate sync when possible)
  if (pathname === '/api/custom-mcps' && method === 'POST') {
    const rawUrl = typeof body['url'] === 'string' ? body['url'].trim() : '';
    if (!rawUrl) {
      return { handled: true, status: 400, data: { error: 'Provide an MCP URL or domain.' } };
    }
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeMcpUrl(rawUrl);
    } catch (err) {
      return {
        handled: true,
        status: 400,
        data: { error: err instanceof Error ? err.message : 'Invalid MCP URL.' },
      };
    }

    const rawMode = typeof body['authMode'] === 'string' ? body['authMode'].trim().toLowerCase() : 'auto';
    const allowedModes: CustomMcpAuthMode[] = ['none', 'bearer', 'oauth', 'pkce'];
    const bearerToken = typeof body['bearerToken'] === 'string' ? body['bearerToken'].trim() : '';
    const clientId = typeof body['clientId'] === 'string' ? body['clientId'].trim() : '';
    const clientSecret = typeof body['clientSecret'] === 'string' ? body['clientSecret'].trim() : '';
    const description = typeof body['description'] === 'string' ? body['description'].trim() : '';
    const autoProbe = rawMode === 'auto' || body['autoDetect'] !== false;

    const probe = autoProbe ? await probeCustomMcpAuth(normalizedUrl) : null;
    if (probe && !probe.ok && probe.error && /private or loopback|Only http/i.test(probe.error)) {
      return { handled: true, status: 400, data: { error: probe.error } };
    }

    const resolvedAuthMode: CustomMcpAuthMode = allowedModes.includes(rawMode as CustomMcpAuthMode)
      ? (rawMode as CustomMcpAuthMode)
      : probe?.authMode || (bearerToken ? 'bearer' : 'none');

    const name =
      (typeof body['name'] === 'string' && body['name'].trim()) ||
      probe?.serverInfo?.name ||
      probe?.nameGuess ||
      guessNameFromUrl(normalizedUrl);

    const oauthMeta = probe?.authorizationEndpoint && probe?.tokenEndpoint
      ? {
          authorizationServer: probe.authorizationServer,
          authorizationEndpoint: probe.authorizationEndpoint,
          tokenEndpoint: probe.tokenEndpoint,
          registrationEndpoint: probe.registrationEndpoint,
          supportsDcr: probe.supportsDcr,
          supportsPkceS256: probe.supportsPkceS256,
          scopes: probe.scopesSupported,
          clientId: clientId || null,
          clientSecret: clientSecret || null,
        }
      : clientId
        ? { clientId, clientSecret: clientSecret || null }
        : null;

    let status: 'connected' | 'requires_auth' | 'error' = 'requires_auth';
    let lastError: string | null = null;
    let tools = probe?.initialTools ?? [];
    let serverInfo = probe?.serverInfo ?? null;
    let lastSyncedAt: string | null = tools.length > 0 ? new Date().toISOString() : null;

    if (resolvedAuthMode === 'none' && probe?.reachable) {
      status = 'connected';
    } else if (resolvedAuthMode === 'bearer' && bearerToken) {
      const sync = await syncRemoteMcp(normalizedUrl, bearerToken);
      if (sync.ok) {
        status = 'connected';
        tools = sync.tools;
        serverInfo = sync.serverInfo;
        lastSyncedAt = new Date().toISOString();
      } else {
        status = sync.status === 401 || sync.status === 403 ? 'requires_auth' : 'error';
        lastError = sync.error || 'Could not authenticate with provided Bearer token.';
      }
    } else if (resolvedAuthMode === 'none' && !probe) {
      const sync = await syncRemoteMcp(normalizedUrl);
      if (sync.ok) {
        status = 'connected';
        tools = sync.tools;
        serverInfo = sync.serverInfo;
        lastSyncedAt = new Date().toISOString();
      } else {
        status = sync.status === 401 || sync.status === 403 ? 'requires_auth' : 'error';
        lastError = sync.error || 'Could not reach endpoint.';
      }
    }

    const created = addCustomMcp({
      ownerUid: firebaseUser?.uid ?? null,
      name,
      url: normalizedUrl,
      authMode: resolvedAuthMode,
      bearerToken: bearerToken || undefined,
      description,
      source: 'app',
      status,
      lastError,
      oauth: oauthMeta,
      tools,
      serverInfo,
      lastSyncedAt,
      lastCheckedAt: new Date().toISOString(),
    });

    return {
      handled: true,
      status: 201,
      data: {
        ok: true,
        custom_mcp: sanitizeCustomMcp(created),
        probe,
      },
    };
  }

  // 4. Item routes: /api/custom-mcps/:id[/action]
  const match = pathname.match(/^\/api\/custom-mcps\/([a-zA-Z0-9_-]+)(?:\/(.+))?$/);
  if (!match) {
    return { handled: true, status: 404, data: { error: `Unknown custom MCP route: ${method} ${pathname}` } };
  }
  const id = match[1];
  const sub = match[2] || '';

  if (!sub && method === 'DELETE') {
    const removed = removeCustomMcp(id, firebaseUser?.uid ?? null);
    return { handled: true, status: removed ? 200 : 404, data: { ok: removed, id } };
  }

  const existing = getCustomMcpById(id, firebaseUser?.uid ?? null);
  if (!existing) {
    return { handled: true, status: 404, data: { error: 'Custom MCP server not found.' } };
  }

  // 4a. Start OAuth 2.1 + PKCE S256 sign-in popup (with automatic RFC 7591 Dynamic Client Registration!)
  if (sub === 'auth/url' && method === 'POST') {
    let target = existing;
    if (!target.oauth?.authorizationEndpoint || !target.oauth?.tokenEndpoint) {
      const probe = await probeCustomMcpAuth(target.url);
      if (!probe.authorizationEndpoint || !probe.tokenEndpoint) {
        return {
          handled: true,
          status: 400,
          data: {
            error:
              probe.note ||
              'This MCP server did not expose OAuth discovery metadata. Use Bearer token mode if it accepts an API key.',
            probe,
          },
        };
      }
      target =
        updateCustomMcp(target.id, {
          authMode: probe.authMode,
          oauth: {
            ...(target.oauth || {}),
            authorizationServer: probe.authorizationServer,
            authorizationEndpoint: probe.authorizationEndpoint,
            tokenEndpoint: probe.tokenEndpoint,
            registrationEndpoint: probe.registrationEndpoint,
            supportsDcr: probe.supportsDcr,
            supportsPkceS256: probe.supportsPkceS256,
            scopes: probe.scopesSupported,
          },
        }) || target;
    }

    const redirectUri = resolveCallbackRedirectUri(baseUrl || getAppUrl());
    const userClientId = typeof body['clientId'] === 'string' ? body['clientId'].trim() : '';
    const userClientSecret = typeof body['clientSecret'] === 'string' ? body['clientSecret'].trim() : '';
    let clientId = userClientId || target.oauth?.clientId || '';
    const clientSecret = userClientSecret || target.oauth?.clientSecret || undefined;

    if (!clientId) {
      if (!target.oauth?.registrationEndpoint) {
        return {
          handled: true,
          status: 400,
          data: {
            needsClientId: true,
            redirectUri,
            error:
              'This OAuth server does not support Dynamic Client Registration. Enter your OAuth Client ID (and optional Client Secret) for this MCP server.',
          },
        };
      }
      const dcr = await registerDynamicOAuthClient(target.oauth.registrationEndpoint, redirectUri);
      if (!dcr.ok || !dcr.clientId) {
        return {
          handled: true,
          status: 400,
          data: {
            needsClientId: true,
            redirectUri,
            error: dcr.error || 'Dynamic Client Registration failed.',
          },
        };
      }
      clientId = dcr.clientId;
      target =
        updateCustomMcp(target.id, {
          oauth: {
            ...(target.oauth || {}),
            clientId: dcr.clientId,
            ...(dcr.clientSecret ? { clientSecret: dcr.clientSecret } : {}),
          },
        }) || target;
    } else if (userClientId) {
      target =
        updateCustomMcp(target.id, {
          oauth: {
            ...(target.oauth || {}),
            clientId: userClientId,
            ...(userClientSecret ? { clientSecret: userClientSecret } : {}),
          },
        }) || target;
    }

    const scopes =
      Array.isArray(body['scopes']) && body['scopes'].length > 0
        ? (body['scopes'] as string[]).filter((s) => typeof s === 'string')
        : target.oauth?.scopes || [];

    const flow = createCustomMcpOAuthFlow({
      mcp: target,
      redirectUri,
      clientId,
      clientSecret,
      scopes,
    });

    const cookie = `${STATE_COOKIE_NAME}=${encodeURIComponent(flow.nonce)}; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`;
    return {
      handled: true,
      status: 200,
      setCookie: cookie,
      data: {
        ok: true,
        url: flow.authorizeUrl,
        redirectUri,
        clientIdUsed: clientId,
        scopes,
      },
    };
  }

  // 4b. Save/update Bearer token and immediately verify + sync tools
  if (sub === 'token' && method === 'POST') {
    const token = typeof body['token'] === 'string' ? body['token'].trim() : '';
    if (!token) {
      return { handled: true, status: 400, data: { error: 'Bearer token is required.' } };
    }
    const sync = await syncRemoteMcp(existing.url, token);
    const updated = updateCustomMcp(existing.id, {
      authMode: 'bearer',
      bearerToken: token,
      status: sync.ok ? 'connected' : sync.status === 401 || sync.status === 403 ? 'requires_auth' : 'error',
      lastError: sync.ok ? null : sync.error || 'Token rejected by remote MCP server.',
      tools: sync.ok ? sync.tools : existing.tools,
      serverInfo: sync.serverInfo || existing.serverInfo,
      lastSyncedAt: sync.ok ? new Date().toISOString() : existing.lastSyncedAt,
      lastCheckedAt: new Date().toISOString(),
    });
    return {
      handled: true,
      status: 200,
      data: {
        ok: sync.ok,
        custom_mcp: updated ? sanitizeCustomMcp(updated) : null,
        error: sync.ok ? undefined : sync.error,
      },
    };
  }

  // 4c. Re-sync tools & connection status
  if (sub === 'sync' && method === 'POST') {
    const token =
      existing.authMode === 'bearer' ? existing.bearerToken : existing.oauth?.accessToken || null;
    const sync = await syncRemoteMcp(existing.url, token);
    const updated = updateCustomMcp(existing.id, {
      status: sync.ok
        ? 'connected'
        : sync.status === 401 || sync.status === 403
          ? 'requires_auth'
          : 'error',
      lastError: sync.ok ? null : sync.error || 'Sync failed.',
      tools: sync.ok ? sync.tools : existing.tools,
      serverInfo: sync.serverInfo || existing.serverInfo,
      lastSyncedAt: sync.ok ? new Date().toISOString() : existing.lastSyncedAt,
      lastCheckedAt: new Date().toISOString(),
    });
    return {
      handled: true,
      status: 200,
      data: {
        ok: sync.ok,
        custom_mcp: updated ? sanitizeCustomMcp(updated) : null,
        toolCount: sync.tools.length,
        error: sync.ok ? undefined : sync.error,
      },
    };
  }

  return { handled: true, status: 404, data: { error: `Unknown custom MCP action: ${sub}` } };
}

import crypto from 'node:crypto';
import type { CustomMcpAuthMode, StoredCustomMcp, StoredCustomMcpTool } from './cortexStore.ts';
import {
  base64UrlEncode,
  deriveS256CodeChallenge,
  generateCodeVerifier,
  sha256Hex,
} from './oauthHelpers.ts';

export interface CustomMcpProbeResult {
  ok: boolean;
  inputUrl: string;
  normalizedUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  authMode: CustomMcpAuthMode;
  authConfidence: 'confirmed' | 'inferred';
  nameGuess: string;
  resourceMetadataUrl: string | null;
  authorizationServer: string | null;
  authorizationEndpoint: string | null;
  tokenEndpoint: string | null;
  registrationEndpoint: string | null;
  supportsDcr: boolean;
  supportsPkceS256: boolean;
  scopesSupported: string[];
  serverInfo: { name?: string; version?: string } | null;
  initialTools: StoredCustomMcpTool[];
  note: string;
  error?: string;
}

export interface PendingCustomMcpOAuthState {
  mcpId: string;
  mcpUrl: string;
  ownerUid: string | null;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  codeVerifier: string;
  redirectUri: string;
  scopes: string[];
  nonceHash: string;
  expiresAt: number;
}

const REQUEST_TIMEOUT_MS = 10_000;
const USER_AGENT = 'Cortex-MCP-Gateway/4.0.0';

const globalCustomStore = globalThis as typeof globalThis & {
  __cortexPendingCustomMcpOAuth?: Map<string, PendingCustomMcpOAuthState>;
};
const pendingCustomStates = (globalCustomStore.__cortexPendingCustomMcpOAuth ??= new Map());

function getCustomStateKey(): Buffer {
  const material =
    process.env['PKCE_STATE_SECRET']?.trim() ||
    process.env['MCP_SIGNING_SECRET']?.trim() ||
    process.env['GITHUB_CLIENT_SECRET']?.trim() ||
    process.env['VERCEL_TOKEN']?.trim() ||
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['APP_URL']?.trim() ||
    'cortex-custom-mcp-fallback-key';
  return crypto.createHash('sha256').update(`cortex-cmcp:${material}`, 'utf8').digest();
}

export function normalizeMcpUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  // Remove surrounding quotes or angle brackets pasted from docs
  s = s.replace(/^[<"'`\s]+|[>"'`\s]+$/g, '');
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) {
    s = `https://${s}`;
  }
  const parsed = new URL(s);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// MCP endpoints are supported.');
  }
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, s.endsWith('/') ? '/' : '');
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

export function assertSafeRemoteUrl(rawUrl: string): URL {
  const normalized = normalizeMcpUrl(rawUrl);
  const parsed = new URL(normalized);
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(`Refusing to connect to private or loopback host "${parsed.hostname}".`);
  }
  return parsed;
}

export function guessNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(normalizeMcpUrl(rawUrl));
    const parts = parsed.hostname.replace(/^mcp\./i, '').replace(/^api\./i, '').split('.');
    const base = parts[0] || parsed.hostname;
    return base
      .split(/[-_]+/)
      .filter(Boolean)
      .map((seg) => seg[0].toUpperCase() + seg.slice(1))
      .join(' ');
  } catch {
    return 'Custom MCP';
  }
}

export function slugifyCustomMcpName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'custom'
  );
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  let currentUrl = url;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= 3; hop++) {
      assertSafeRemoteUrl(currentUrl);
      const resp = await fetch(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': USER_AGENT,
          ...(init.headers || {}),
        },
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) return resp;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      return resp;
    }
    throw new Error('Too many redirects contacting remote MCP endpoint.');
  } finally {
    clearTimeout(timer);
  }
}

function parseWwwAuthenticate(header: string | null): {
  scheme: string | null;
  resourceMetadata: string | null;
  scope: string | null;
} {
  if (!header) return { scheme: null, resourceMetadata: null, scope: null };
  const schemeMatch = header.match(/^\s*([A-Za-z]+)/);
  const rmMatch = header.match(/resource_metadata="([^"]+)"/i);
  const scopeMatch = header.match(/scope="([^"]+)"/i);
  return {
    scheme: schemeMatch ? schemeMatch[1].toLowerCase() : null,
    resourceMetadata: rmMatch ? rmMatch[1] : null,
    scope: scopeMatch ? scopeMatch[1] : null,
  };
}

function parseJsonOrSsePayload(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // Parse Streamable HTTP text/event-stream lines (`data: {...}`)
    const lines = trimmed.split(/\r?\n/);
    let lastParsed: Record<string, unknown> | null = null;
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          lastParsed = JSON.parse(data) as Record<string, unknown>;
        } catch {
          // continue
        }
      }
    }
    return lastParsed;
  }
}

async function fetchJsonSafe(url: string): Promise<Record<string, unknown> | null> {
  try {
    const resp = await fetchWithTimeout(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }, 6500);
    if (!resp.ok) return null;
    const text = await resp.text();
    return parseJsonOrSsePayload(text);
  } catch {
    return null;
  }
}

export async function callRemoteMcpRpc(
  rawUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  opts?: { bearerToken?: string | null; sessionId?: string | null; timeoutMs?: number },
): Promise<{
  ok: boolean;
  status: number;
  sessionId: string | null;
  wwwAuthenticate: string | null;
  result?: Record<string, unknown>;
  error?: string;
}> {
  const url = normalizeMcpUrl(rawUrl);
  assertSafeRemoteUrl(url);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (opts?.bearerToken) {
    headers['Authorization'] = `Bearer ${opts.bearerToken}`;
  }
  if (opts?.sessionId) {
    headers['Mcp-Session-Id'] = opts.sessionId;
  }

  try {
    const resp = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now() % 1000000,
          method,
          params,
        }),
      },
      opts?.timeoutMs ?? REQUEST_TIMEOUT_MS,
    );
    const sessionId = resp.headers.get('mcp-session-id') || opts?.sessionId || null;
    const wwwAuthenticate = resp.headers.get('www-authenticate');
    const text = await resp.text();
    const payload = parseJsonOrSsePayload(text);

    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        sessionId,
        wwwAuthenticate,
        error:
          (typeof payload?.['error_description'] === 'string' && payload['error_description']) ||
          (typeof payload?.['error'] === 'string' && payload['error']) ||
          `Remote MCP returned HTTP ${resp.status}`,
      };
    }

    const rpcErr = payload?.['error'] as { message?: string } | undefined;
    if (rpcErr && typeof rpcErr === 'object') {
      return {
        ok: false,
        status: resp.status,
        sessionId,
        wwwAuthenticate,
        error: rpcErr.message || 'Remote MCP returned JSON-RPC error',
      };
    }

    const result = (payload?.['result'] as Record<string, unknown> | undefined) || payload || {};
    return { ok: true, status: resp.status, sessionId, wwwAuthenticate, result };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      sessionId: null,
      wwwAuthenticate: null,
      error: err instanceof Error ? err.message : 'Network error contacting remote MCP',
    };
  }
}

export async function syncRemoteMcp(
  rawUrl: string,
  bearerToken?: string | null,
): Promise<{
  ok: boolean;
  status: number;
  serverInfo: { name?: string; version?: string } | null;
  tools: StoredCustomMcpTool[];
  wwwAuthenticate: string | null;
  error?: string;
}> {
  const initRes = await callRemoteMcpRpc(
    rawUrl,
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'cortex-agent-harness', version: '4.0.0' },
    },
    { bearerToken },
  );
  if (!initRes.ok) {
    return {
      ok: false,
      status: initRes.status,
      serverInfo: null,
      tools: [],
      wwwAuthenticate: initRes.wwwAuthenticate,
      error: initRes.error,
    };
  }

  const infoRaw = initRes.result?.['serverInfo'] as { name?: string; version?: string } | undefined;
  const serverInfo = infoRaw ? { name: infoRaw.name, version: infoRaw.version } : null;

  // Fire-and-forget initialized notification for strict Streamable HTTP servers
  void callRemoteMcpRpc(
    rawUrl,
    'notifications/initialized',
    {},
    { bearerToken, sessionId: initRes.sessionId, timeoutMs: 3500 },
  ).catch(() => null);

  const listRes = await callRemoteMcpRpc(
    rawUrl,
    'tools/list',
    {},
    { bearerToken, sessionId: initRes.sessionId },
  );
  if (!listRes.ok) {
    return {
      ok: false,
      status: listRes.status,
      serverInfo,
      tools: [],
      wwwAuthenticate: listRes.wwwAuthenticate,
      error: listRes.error || 'Failed to list tools from remote MCP.',
    };
  }

  const rawTools = Array.isArray(listRes.result?.['tools'])
    ? (listRes.result?.['tools'] as Array<Record<string, unknown>>)
    : [];
  const tools: StoredCustomMcpTool[] = rawTools
    .filter((t) => typeof t?.['name'] === 'string' && String(t['name']).trim().length > 0)
    .slice(0, 80)
    .map((t) => ({
      name: String(t['name']).trim(),
      description: typeof t['description'] === 'string' ? t['description'].slice(0, 500) : '',
      inputSchema:
        t['inputSchema'] && typeof t['inputSchema'] === 'object'
          ? (t['inputSchema'] as Record<string, unknown>)
          : { type: 'object', properties: {}, additionalProperties: true },
    }));

  return {
    ok: true,
    status: listRes.status,
    serverInfo,
    tools,
    wwwAuthenticate: null,
  };
}

export async function probeCustomMcpAuth(rawInputUrl: string): Promise<CustomMcpProbeResult> {
  let normalizedUrl = '';
  try {
    normalizedUrl = normalizeMcpUrl(rawInputUrl);
    assertSafeRemoteUrl(normalizedUrl);
  } catch (err) {
    return {
      ok: false,
      inputUrl: rawInputUrl,
      normalizedUrl: rawInputUrl,
      reachable: false,
      httpStatus: null,
      authMode: 'bearer',
      authConfidence: 'inferred',
      nameGuess: 'Custom MCP',
      resourceMetadataUrl: null,
      authorizationServer: null,
      authorizationEndpoint: null,
      tokenEndpoint: null,
      registrationEndpoint: null,
      supportsDcr: false,
      supportsPkceS256: false,
      scopesSupported: [],
      serverInfo: null,
      initialTools: [],
      note: 'Invalid URL.',
      error: err instanceof Error ? err.message : 'Invalid MCP URL.',
    };
  }

  const parsed = new URL(normalizedUrl);
  const origin = parsed.origin;
  const pathSuffix = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
  const nameGuess = guessNameFromUrl(normalizedUrl);

  // Step 1: Probe MCP endpoint directly via `initialize`
  const initProbe = await callRemoteMcpRpc(normalizedUrl, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'cortex-auto-probe', version: '4.0.0' },
  }, { timeoutMs: 7000 });

  if (initProbe.ok) {
    const sync = await syncRemoteMcp(normalizedUrl);
    return {
      ok: true,
      inputUrl: rawInputUrl,
      normalizedUrl,
      reachable: true,
      httpStatus: initProbe.status,
      authMode: 'none',
      authConfidence: 'confirmed',
      nameGuess: sync.serverInfo?.name || nameGuess,
      resourceMetadataUrl: null,
      authorizationServer: null,
      authorizationEndpoint: null,
      tokenEndpoint: null,
      registrationEndpoint: null,
      supportsDcr: false,
      supportsPkceS256: false,
      scopesSupported: [],
      serverInfo: sync.serverInfo,
      initialTools: sync.tools,
      note: `Public MCP endpoint detected (no auth required). Discovered ${sync.tools.length} live tool(s).`,
    };
  }

  // Step 2: Check WWW-Authenticate + RFC 9728 Protected Resource Metadata
  const wwwAuth = parseWwwAuthenticate(initProbe.wwwAuthenticate);
  const prmCandidates = Array.from(
    new Set(
      [
        wwwAuth.resourceMetadata,
        pathSuffix ? `${origin}/.well-known/oauth-protected-resource${pathSuffix}` : null,
        `${origin}/.well-known/oauth-protected-resource`,
      ].filter((u): u is string => Boolean(u)),
    ),
  );

  let resourceMetadataUrl: string | null = null;
  let prmData: Record<string, unknown> | null = null;
  for (const cand of prmCandidates) {
    const data = await fetchJsonSafe(cand);
    if (data && (Array.isArray(data['authorization_servers']) || data['resource'])) {
      resourceMetadataUrl = cand;
      prmData = data;
      break;
    }
  }

  const authServers = Array.isArray(prmData?.['authorization_servers'])
    ? (prmData?.['authorization_servers'] as string[]).filter((s) => typeof s === 'string')
    : [];
  const authorizationServer = authServers[0]?.replace(/\/$/, '') || null;

  // Step 3: Fetch RFC 8414 / OIDC Authorization Server Metadata
  const asCandidates = Array.from(
    new Set(
      [
        authorizationServer ? `${authorizationServer}/.well-known/oauth-authorization-server` : null,
        authorizationServer ? `${authorizationServer}/.well-known/openid-configuration` : null,
        `${origin}/.well-known/oauth-authorization-server`,
        `${origin}/.well-known/openid-configuration`,
      ].filter((u): u is string => Boolean(u)),
    ),
  );

  let asData: Record<string, unknown> | null = null;
  for (const cand of asCandidates) {
    const data = await fetchJsonSafe(cand);
    if (data && typeof data['authorization_endpoint'] === 'string' && typeof data['token_endpoint'] === 'string') {
      asData = data;
      break;
    }
  }

  const authorizationEndpoint =
    typeof asData?.['authorization_endpoint'] === 'string' ? asData['authorization_endpoint'] : null;
  const tokenEndpoint =
    typeof asData?.['token_endpoint'] === 'string' ? asData['token_endpoint'] : null;
  const registrationEndpoint =
    typeof asData?.['registration_endpoint'] === 'string' ? asData['registration_endpoint'] : null;
  const ccMethods = Array.isArray(asData?.['code_challenge_methods_supported'])
    ? (asData?.['code_challenge_methods_supported'] as string[]).map((m) => String(m).toUpperCase())
    : [];
  const supportsPkceS256 = ccMethods.includes('S256') || Boolean(authorizationEndpoint && registrationEndpoint);
  const supportsDcr = Boolean(registrationEndpoint);

  const scopesFromPrm = Array.isArray(prmData?.['scopes_supported'])
    ? (prmData?.['scopes_supported'] as string[]).filter((s) => typeof s === 'string')
    : [];
  const scopesFromWww = wwwAuth.scope ? wwwAuth.scope.split(/\s+/).filter(Boolean) : [];
  const scopesFromAs = Array.isArray(asData?.['scopes_supported'])
    ? (asData?.['scopes_supported'] as string[]).filter((s) => typeof s === 'string')
    : [];
  const scopesSupported =
    scopesFromWww.length > 0 ? scopesFromWww : scopesFromPrm.length > 0 ? scopesFromPrm : scopesFromAs.slice(0, 8);

  if (authorizationEndpoint && tokenEndpoint) {
    const detectedMode: CustomMcpAuthMode = supportsPkceS256 ? 'pkce' : 'oauth';
    return {
      ok: true,
      inputUrl: rawInputUrl,
      normalizedUrl,
      reachable: initProbe.status !== 0,
      httpStatus: initProbe.status || null,
      authMode: detectedMode,
      authConfidence: 'confirmed',
      nameGuess,
      resourceMetadataUrl,
      authorizationServer: authorizationServer || (typeof asData?.['issuer'] === 'string' ? asData['issuer'] : origin),
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
      supportsDcr,
      supportsPkceS256,
      scopesSupported,
      serverInfo: null,
      initialTools: [],
      note: supportsDcr
        ? `Auto-detected OAuth 2.1 ${supportsPkceS256 ? '+ PKCE S256 ' : ''}with Dynamic Client Registration. Ready for one-click Sign In.`
        : `Auto-detected OAuth 2.0 ${supportsPkceS256 ? '+ PKCE S256' : ''}. Provide a Client ID if dynamic registration is unavailable.`,
    };
  }

  if (initProbe.status === 401 || initProbe.status === 403 || wwwAuth.scheme === 'bearer') {
    return {
      ok: true,
      inputUrl: rawInputUrl,
      normalizedUrl,
      reachable: true,
      httpStatus: initProbe.status,
      authMode: 'bearer',
      authConfidence: 'confirmed',
      nameGuess,
      resourceMetadataUrl,
      authorizationServer,
      authorizationEndpoint: null,
      tokenEndpoint: null,
      registrationEndpoint: null,
      supportsDcr: false,
      supportsPkceS256: false,
      scopesSupported,
      serverInfo: null,
      initialTools: [],
      note: 'Server requires Bearer Token / API Key authorization (no OAuth discovery metadata found).',
    };
  }

  return {
    ok: false,
    inputUrl: rawInputUrl,
    normalizedUrl,
    reachable: initProbe.status !== 0,
    httpStatus: initProbe.status || null,
    authMode: 'bearer',
    authConfidence: 'inferred',
    nameGuess,
    resourceMetadataUrl,
    authorizationServer,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    registrationEndpoint: null,
    supportsDcr: false,
    supportsPkceS256: false,
    scopesSupported: [],
    serverInfo: null,
    initialTools: [],
    note: 'Could not confirm auth mode automatically. Defaulted to Bearer.',
    error: initProbe.error || 'Endpoint did not respond to MCP initialize probe.',
  };
}

export async function registerDynamicOAuthClient(
  registrationEndpoint: string,
  redirectUri: string,
  clientName = 'Cortex Agent Harness',
): Promise<{ ok: boolean; clientId?: string; clientSecret?: string; error?: string }> {
  try {
    const resp = await fetchWithTimeout(registrationEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    const text = await resp.text();
    const data = parseJsonOrSsePayload(text);
    if (!resp.ok || typeof data?.['client_id'] !== 'string') {
      return {
        ok: false,
        error:
          (typeof data?.['error_description'] === 'string' && data['error_description']) ||
          (typeof data?.['error'] === 'string' && data['error']) ||
          `Dynamic Client Registration failed (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      clientId: data['client_id'],
      ...(typeof data['client_secret'] === 'string' ? { clientSecret: data['client_secret'] } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Dynamic Client Registration request failed.',
    };
  }
}

export function sealCustomMcpOAuthState(payload: PendingCustomMcpOAuthState): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [k, v] of pendingCustomStates.entries()) {
    if (v.expiresAt <= now) pendingCustomStates.delete(k);
  }
  const key = getCustomStateKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const state = `cmcp1.${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
  pendingCustomStates.set(state, payload);
  return {
    state,
    nonce: '',
    codeChallenge: deriveS256CodeChallenge(payload.codeVerifier),
  };
}

export function createCustomMcpOAuthFlow(input: {
  mcp: StoredCustomMcp;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  scopes: string[];
}): { state: string; nonce: string; authorizeUrl: string } {
  if (!input.mcp.oauth?.authorizationEndpoint || !input.mcp.oauth?.tokenEndpoint) {
    throw new Error('Custom MCP is missing OAuth authorization or token endpoints. Run Auto-Detect first.');
  }
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = deriveS256CodeChallenge(codeVerifier);

  const payload: PendingCustomMcpOAuthState = {
    mcpId: input.mcp.id,
    mcpUrl: input.mcp.url,
    ownerUid: input.mcp.ownerUid,
    tokenEndpoint: input.mcp.oauth.tokenEndpoint,
    clientId: input.clientId,
    ...(input.clientSecret ? { clientSecret: input.clientSecret } : {}),
    codeVerifier,
    redirectUri: input.redirectUri,
    scopes: input.scopes,
    nonceHash: sha256Hex(nonce),
    expiresAt: Date.now() + 10 * 60 * 1000,
  };

  const { state } = sealCustomMcpOAuthState(payload);
  const authUrl = new URL(input.mcp.oauth.authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', input.clientId);
  authUrl.searchParams.set('redirect_uri', input.redirectUri);
  authUrl.searchParams.set('state', state);
  if (input.scopes.length > 0) {
    authUrl.searchParams.set('scope', input.scopes.join(' '));
  }
  if (input.mcp.authMode === 'pkce' || input.mcp.oauth.supportsPkceS256 !== false) {
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
  }
  authUrl.searchParams.set('resource', input.mcp.url);

  return { state, nonce, authorizeUrl: authUrl.toString() };
}

export function consumeCustomMcpOAuthState(
  state: string | undefined,
  cookieNonce: string | undefined,
): PendingCustomMcpOAuthState | null {
  if (!state || !state.startsWith('cmcp1.')) return null;

  let payload: PendingCustomMcpOAuthState | null = pendingCustomStates.get(state) || null;
  pendingCustomStates.delete(state);

  if (!payload) {
    const parts = state.split('.');
    if (parts.length !== 4) return null;
    try {
      const key = getCustomStateKey();
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ct = Buffer.from(parts[3], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      payload = JSON.parse(dec) as PendingCustomMcpOAuthState;
    } catch {
      return null;
    }
  }

  if (!payload || payload.expiresAt <= Date.now()) return null;

  if (cookieNonce) {
    const expected = Buffer.from(payload.nonceHash, 'utf8');
    const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
  }
  return payload;
}

export async function exchangeCustomMcpCode(
  pending: PendingCustomMcpOAuthState,
  code: string,
): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  error?: string;
}> {
  try {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      client_id: pending.clientId,
      code_verifier: pending.codeVerifier,
    });
    if (pending.clientSecret) {
      body.set('client_secret', pending.clientSecret);
    }

    const resp = await fetchWithTimeout(pending.tokenEndpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    const text = await resp.text();
    const data = parseJsonOrSsePayload(text);
    if (!resp.ok || typeof data?.['access_token'] !== 'string') {
      return {
        ok: false,
        error:
          (typeof data?.['error_description'] === 'string' && data['error_description']) ||
          (typeof data?.['error'] === 'string' && data['error']) ||
          `Token exchange failed (HTTP ${resp.status}).`,
      };
    }
    const expiresIn = typeof data['expires_in'] === 'number' ? data['expires_in'] : null;
    return {
      ok: true,
      accessToken: data['access_token'],
      ...(typeof data['refresh_token'] === 'string' ? { refreshToken: data['refresh_token'] } : {}),
      ...(expiresIn ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
      ...(typeof data['scope'] === 'string' ? { scope: data['scope'] } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Token exchange request failed.',
    };
  }
}

export async function refreshCustomMcpToken(mcp: StoredCustomMcp): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
}> {
  const rt = mcp.oauth?.refreshToken;
  const tokenEndpoint = mcp.oauth?.tokenEndpoint;
  const clientId = mcp.oauth?.clientId;
  if (!rt || !tokenEndpoint || !clientId) return { ok: false };
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: rt,
      client_id: clientId,
    });
    if (mcp.oauth?.clientSecret) body.set('client_secret', mcp.oauth.clientSecret);
    const resp = await fetchWithTimeout(tokenEndpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    const text = await resp.text();
    const data = parseJsonOrSsePayload(text);
    if (!resp.ok || typeof data?.['access_token'] !== 'string') return { ok: false };
    const expiresIn = typeof data['expires_in'] === 'number' ? data['expires_in'] : null;
    return {
      ok: true,
      accessToken: data['access_token'],
      refreshToken: typeof data['refresh_token'] === 'string' ? data['refresh_token'] : rt,
      ...(expiresIn ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
    };
  } catch {
    return { ok: false };
  }
}

export async function invokeCustomMcpTool(
  mcp: StoredCustomMcp,
  toolName: string,
  args: Record<string, unknown>,
  onTokenRefreshed?: (patch: { accessToken: string; refreshToken?: string; expiresAt?: number }) => void,
): Promise<{
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  error?: string;
}> {
  let token = mcp.authMode === 'bearer' ? mcp.bearerToken : mcp.oauth?.accessToken;
  if (
    (mcp.authMode === 'oauth' || mcp.authMode === 'pkce') &&
    mcp.oauth?.refreshToken &&
    typeof mcp.oauth.expiresAt === 'number' &&
    mcp.oauth.expiresAt - Date.now() < 60_000
  ) {
    const refreshed = await refreshCustomMcpToken(mcp);
    if (refreshed.ok && refreshed.accessToken) {
      token = refreshed.accessToken;
      onTokenRefreshed?.({
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAt: refreshed.expiresAt,
      });
    }
  }

  let res = await callRemoteMcpRpc(
    mcp.url,
    'tools/call',
    { name: toolName, arguments: args },
    { bearerToken: token || null },
  );

  // Retry once on 401 with refresh token
  if (!res.ok && res.status === 401 && mcp.oauth?.refreshToken) {
    const refreshed = await refreshCustomMcpToken(mcp);
    if (refreshed.ok && refreshed.accessToken) {
      token = refreshed.accessToken;
      onTokenRefreshed?.({
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAt: refreshed.expiresAt,
      });
      res = await callRemoteMcpRpc(
        mcp.url,
        'tools/call',
        { name: toolName, arguments: args },
        { bearerToken: token },
      );
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      data: {
        ok: false,
        custom_mcp: mcp.name,
        tool: toolName,
        http_status: res.status,
        error: res.error || 'Remote MCP tool call failed.',
      },
      error: res.error,
    };
  }

  return {
    ok: !Boolean(res.result?.['isError']),
    status: res.status,
    data: {
      ok: !Boolean(res.result?.['isError']),
      custom_mcp: mcp.name,
      tool: toolName,
      ...(res.result || {}),
    },
  };
}

import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;
const MAX_HISTORY_EVENTS = 150;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export interface PkceConsentRequest {
  state: string;
  provider: string;
  scopes: string[];
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  signature: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'denied';
}

export interface VerifiedProviderSession {
  provider: string;
  authMethod: 'pkce' | 'client_id';
  pkceVerified: boolean;
  scopes: string[];
  accountLabel?: string;
  clientIdMatched?: boolean;
  issuedAt: number;
  expiresAt: number;
  sessionTokenId: string;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  source: string;
  tool: string;
  status: 'ok' | 'warning' | 'error';
  summary: string;
  durationMs: number;
}

export interface McpBearerToken {
  id: string;
  label: string;
  client: 'Claude' | 'Gemini' | 'ChatGPT' | 'Custom';
  prefix: string;
  tokenHash: string;
  ownerUid?: string | null;
  ownerEmail?: string | null;
  createdAt: string;
}

interface PendingOAuthState {
  nonceHash: string;
  codeVerifier: string;
  provider: string;
  scopes: string[];
  expiresAt: number;
}

interface SessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  refreshTokenExpiresAt?: number;
  provider: string;
  authMethod: 'pkce';
  scopes: string[];
  login?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __cortexSigningSecret?: string;
  __cortexPkceSecret?: string;
  __cortexPendingOAuth?: Map<string, PendingOAuthState>;
  __cortexPendingConsents?: Map<string, PkceConsentRequest>;
  __cortexVerifiedSessions?: Map<string, VerifiedProviderSession>;
  __cortexOAuthSessions?: Map<string, SessionEntry>;
  __cortexUserGithubTokens?: Map<string, UserGithubTokenEntry>;
  __cortexBearerTokens?: McpBearerToken[];
  __cortexActivityLog?: ActivityEvent[];
};

function getSigningSecret(): string {
  const fromEnv = process.env['MCP_SIGNING_SECRET'];
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv;
  if (!globalStore.__cortexSigningSecret) {
    globalStore.__cortexSigningSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__cortexSigningSecret;
}

function getPkceSecret(): string {
  const fromEnv = process.env['PKCE_STATE_SECRET'];
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv;
  if (!globalStore.__cortexPkceSecret) {
    globalStore.__cortexPkceSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__cortexPkceSecret;
}

const pendingOAuth = (globalStore.__cortexPendingOAuth ??= new Map());
const pendingConsents = (globalStore.__cortexPendingConsents ??= new Map());
const verifiedSessions = (globalStore.__cortexVerifiedSessions ??= new Map());
const oauthSessions = (globalStore.__cortexOAuthSessions ??= new Map());
const userGithubTokens = (globalStore.__cortexUserGithubTokens ??= new Map());
const bearerTokens = (globalStore.__cortexBearerTokens ??= []);
const activityLog = (globalStore.__cortexActivityLog ??= [
  {
    id: 'evt_boot_1',
    timestamp: new Date().toISOString(),
    source: 'cortex-gateway',
    tool: 'cortex.get_platform_status',
    status: 'ok',
    summary: 'Cortex MCP gateway initialized with 16 external MCP integrations',
    durationMs: 4,
  },
  {
    id: 'evt_boot_2',
    timestamp: new Date(Date.now() - 12000).toISOString(),
    source: 'cortex-gateway',
    tool: 'available_connected_mcps',
    status: 'ok',
    summary: 'Primary MCPs registered: cortex, github (16/16 total)',
    durationMs: 2,
  },
]);

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || process.env['NEXT_PUBLIC_APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  const override = process.env['GITHUB_REDIRECT_URI'];
  if (override && override.trim().length > 0) return override.trim();
  return `${getAppUrl()}${callbackPath}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateCodeVerifier(): string {
  return base64UrlEncode(crypto.randomBytes(48));
}

export function deriveS256CodeChallenge(codeVerifier: string): string {
  const digest = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest();
  return base64UrlEncode(digest);
}

export function verifyS256Challenge(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || !expectedChallenge) return false;
  const derived = deriveS256CodeChallenge(codeVerifier);
  const a = Buffer.from(derived, 'utf8');
  const b = Buffer.from(expectedChallenge, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signPayload(payload: string, kind: 'mcp' | 'pkce' = 'pkce'): string {
  const secret = kind === 'mcp' ? getSigningSecret() : getPkceSecret();
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

function pruneMap<T extends { expiresAt: number }>(map: Map<string, T>, max: number): void {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  while (map.size >= max) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

function getDeterministicPkceKey(): Buffer {
  const material =
    process.env['PKCE_STATE_SECRET']?.trim() ||
    process.env['MCP_SIGNING_SECRET']?.trim() ||
    process.env['GITHUB_CLIENT_SECRET']?.trim() ||
    process.env['VERCEL_TOKEN']?.trim() ||
    process.env['GITHUB_CLIENT_ID']?.trim() ||
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['VITE_FIREBASE_PROJECT_ID']?.trim() ||
    process.env['APP_URL']?.trim() ||
    getPkceSecret();
  return crypto.createHash('sha256').update(`cortex-pkce:${material}`, 'utf8').digest();
}

function sealPkceState(payload: PendingOAuthState): string {
  const key = getDeterministicPkceKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2.${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

function unsealPkceState(state: string): PendingOAuthState | null {
  if (!state.startsWith('v2.')) return null;
  const parts = state.split('.');
  if (parts.length !== 4) return null;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as PendingOAuthState;
  } catch {
    return null;
  }
}

export function createOAuthState(
  provider: string,
  scopes: string[],
): { state: string; nonce: string; codeVerifier: string; codeChallenge: string } {
  pruneMap(pendingOAuth, MAX_PENDING_STATES);
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = deriveS256CodeChallenge(codeVerifier);
  const entry: PendingOAuthState = {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    provider,
    scopes,
    expiresAt: Date.now() + STATE_TTL_MS,
  };
  const state = sealPkceState(entry);
  pendingOAuth.set(state, entry);
  return { state, nonce, codeVerifier, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingOAuthState | null {
  if (!incomingState) return null;
  const fromMemory = pendingOAuth.get(incomingState);
  if (fromMemory) pendingOAuth.delete(incomingState);

  const entry = fromMemory ?? unsealPkceState(incomingState);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) return null;

  // Verify browser-bound cookie nonce via timing-safe compare when cookie is present
  if (cookieNonce) {
    const expected = Buffer.from(entry.nonceHash, 'utf8');
    const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
  }
  return entry;
}

export function sealOAuthSessionCookie(entry: Omit<SessionEntry, 'expiresAt'>): string {
  const key = getDeterministicPkceKey();
  const iv = crypto.randomBytes(12);
  const full: SessionEntry = { ...entry, expiresAt: Date.now() + SESSION_TTL_MS };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(full), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `s2.${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

export function unsealOAuthSessionCookie(cookieVal: string | undefined): SessionEntry | null {
  if (!cookieVal || !cookieVal.startsWith('s2.')) return null;
  const parts = cookieVal.split('.');
  if (parts.length !== 4) return null;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as SessionEntry;
    if (!parsed || parsed.expiresAt <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface PkceAccessTokenClaims {
  uid: string | null;
  email: string | null;
  scopes: string[];
  githubLogin?: string | null;
  vercelUsername?: string | null;
  githubToken?: string | null;
  githubRefreshToken?: string | null;
  githubTokenExpiresAt?: number | null;
  githubRefreshTokenExpiresAt?: number | null;
  vercelToken?: string | null;
  exp: number;
}

export function createPkceAccessToken(claims: Omit<PkceAccessTokenClaims, 'exp'>, ttlMs = SESSION_TTL_MS): string {
  const key = getDeterministicPkceKey();
  const iv = crypto.randomBytes(12);
  const payload: PkceAccessTokenClaims = { ...claims, exp: Date.now() + ttlMs };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `ctx_pkce_${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

export function createPkceRefreshToken(claims: Omit<PkceAccessTokenClaims, 'exp'>, ttlMs = REFRESH_TOKEN_TTL_MS): string {
  const key = getDeterministicPkceKey();
  const iv = crypto.randomBytes(12);
  const payload: PkceAccessTokenClaims = { ...claims, exp: Date.now() + ttlMs };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `ctx_rt_${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

export function verifyPkceRefreshToken(rawToken: string | undefined): PkceAccessTokenClaims | null {
  if (!rawToken || !rawToken.startsWith('ctx_rt_')) return null;
  const parts = rawToken.slice('ctx_rt_'.length).split('.');
  if (parts.length !== 3) return null;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as PkceAccessTokenClaims;
    if (!parsed || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function inspectPkceTokenExpired(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const raw = authHeader.slice('Bearer '.length).trim();
  if (!raw.startsWith('ctx_pkce_')) return false;
  const parts = raw.slice('ctx_pkce_'.length).split('.');
  if (parts.length !== 3) return false;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as PkceAccessTokenClaims;
    return Boolean(parsed && parsed.exp <= Date.now());
  } catch {
    return false;
  }
}

export function verifyPkceAccessToken(authHeader: string | undefined): PkceAccessTokenClaims | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const raw = authHeader.slice('Bearer '.length).trim();
  if (!raw.startsWith('ctx_pkce_')) return null;
  const parts = raw.slice('ctx_pkce_'.length).split('.');
  if (parts.length !== 3) return null;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as PkceAccessTokenClaims;
    if (!parsed || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createPkceAuthCode(data: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  uid: string | null;
  email: string | null;
  githubLogin?: string | null;
  vercelUsername?: string | null;
  githubToken?: string | null;
  githubRefreshToken?: string | null;
  githubTokenExpiresAt?: number | null;
  githubRefreshTokenExpiresAt?: number | null;
  vercelToken?: string | null;
}): string {
  const key = getDeterministicPkceKey();
  const iv = crypto.randomBytes(12);
  const payload = { ...data, exp: Date.now() + 5 * 60 * 1000 };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `ctx_code_${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

export function verifyPkceAuthCode(code: string): {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  uid: string | null;
  email: string | null;
  githubLogin?: string | null;
  vercelUsername?: string | null;
  githubToken?: string | null;
  githubRefreshToken?: string | null;
  githubTokenExpiresAt?: number | null;
  githubRefreshTokenExpiresAt?: number | null;
  vercelToken?: string | null;
  exp: number;
} | null {
  if (!code || !code.startsWith('ctx_code_')) return null;
  const parts = code.slice('ctx_code_'.length).split('.');
  if (parts.length !== 3) return null;
  try {
    const key = getDeterministicPkceKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as {
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      scopes: string[];
      uid: string | null;
      email: string | null;
      githubLogin?: string | null;
      vercelUsername?: string | null;
      githubToken?: string | null;
      githubRefreshToken?: string | null;
      githubTokenExpiresAt?: number | null;
      githubRefreshTokenExpiresAt?: number | null;
      vercelToken?: string | null;
      exp: number;
    };
    if (!parsed || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveOAuthSession(
  sessionId: string,
  entry: Omit<SessionEntry, 'expiresAt'>,
): void {
  pruneMap(oauthSessions, MAX_SESSIONS);
  oauthSessions.set(sessionId, {
    ...entry,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  if (entry.provider === 'github') {
    verifiedSessions.set('github', {
      provider: 'github',
      authMethod: 'pkce',
      pkceVerified: true,
      scopes: entry.scopes,
      accountLabel: entry.login || 'github-user',
      issuedAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
      sessionTokenId: sha256Hex(sessionId).slice(0, 16),
    });
  }
}

export function getOAuthSession(sessionId: string | undefined): SessionEntry | null {
  if (!sessionId) return null;
  const entry = oauthSessions.get(sessionId);
  if (entry) {
    if (entry.expiresAt <= Date.now()) {
      oauthSessions.delete(sessionId);
      return null;
    }
    return entry;
  }
  return unsealOAuthSessionCookie(sessionId);
}

export function deleteOAuthSession(sessionId: string | undefined): void {
  if (!sessionId) return;
  const existing = oauthSessions.get(sessionId);
  oauthSessions.delete(sessionId);
  if (existing?.provider === 'github') {
    verifiedSessions.delete('github');
  }
}

export function createPkceConsentRequest(
  provider: string,
  scopes: string[],
  redirectUri?: string,
): { request: PkceConsentRequest; codeVerifier: string } {
  pruneMap(pendingConsents, MAX_PENDING_STATES);
  const normalizedProvider = provider.trim().toLowerCase() || 'cortex';
  const normalizedScopes = Array.isArray(scopes) && scopes.length > 0 ? scopes : ['mcp:read'];
  const resolvedRedirect = redirectUri || getRedirectUri('/auth/callback');
  const state = crypto.randomBytes(24).toString('hex');
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = deriveS256CodeChallenge(codeVerifier);
  const now = Date.now();
  const signature = signPayload(
    `${state}.${normalizedProvider}.${codeChallenge}.${resolvedRedirect}`,
    'pkce',
  );
  const request: PkceConsentRequest = {
    state,
    provider: normalizedProvider,
    scopes: normalizedScopes,
    redirectUri: resolvedRedirect,
    codeChallenge,
    codeChallengeMethod: 'S256',
    signature,
    createdAt: now,
    expiresAt: now + STATE_TTL_MS,
    status: 'pending',
  };
  pendingConsents.set(state, request);
  return { request, codeVerifier };
}

export function completePkceConsent(
  state: string,
  codeVerifier: string,
  approved: boolean,
): { ok: boolean; status: string; message: string; session?: VerifiedProviderSession } {
  const req = pendingConsents.get(state);
  if (!req) {
    return {
      ok: false,
      status: 'invalid_state',
      message: 'PKCE consent state was not found or has already been consumed.',
    };
  }
  if (req.expiresAt <= Date.now()) {
    pendingConsents.delete(state);
    return {
      ok: false,
      status: 'expired',
      message: 'PKCE consent request has expired. Create a new request.',
    };
  }

  pendingConsents.delete(state);

  if (!approved) {
    req.status = 'denied';
    return {
      ok: false,
      status: 'consent_denied',
      message: `User explicitly denied PKCE consent for provider "${req.provider}". No session was issued.`,
    };
  }

  const pkceValid = verifyS256Challenge(codeVerifier, req.codeChallenge);
  if (!pkceValid) {
    return {
      ok: false,
      status: 'pkce_mismatch',
      message:
        'PKCE verification failed: S256(code_verifier) does not match the stored code_challenge.',
    };
  }

  const now = Date.now();
  const tokenSeed = signPayload(`${req.provider}.${state}.${now}`, 'mcp');
  const session: VerifiedProviderSession = {
    provider: req.provider,
    authMethod: 'pkce',
    pkceVerified: true,
    scopes: req.scopes,
    accountLabel: req.provider === 'github' ? 'pkce-verified-github' : `pkce-verified-${req.provider}`,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
    sessionTokenId: tokenSeed.slice(0, 16),
  };
  verifiedSessions.set(req.provider, session);
  return {
    ok: true,
    status: 'authorized',
    message: `PKCE S256 consent approved and verified for "${req.provider}".`,
    session,
  };
}

export function getVerifiedSession(provider: string): VerifiedProviderSession | null {
  const session = verifiedSessions.get(provider.toLowerCase());
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    verifiedSessions.delete(provider.toLowerCase());
    return null;
  }
  return session;
}

export interface UserGithubTokenEntry {
  token: string;
  refreshToken?: string | null;
  tokenExpiresAt?: number | null;
  refreshTokenExpiresAt?: number | null;
  login: string | null;
  scopes: string[];
  masked: string;
  source: 'pat' | 'oauth';
  savedAt: number;
}

export function saveUserGithubToken(
  userKey: string,
  input: {
    token: string;
    refreshToken?: string | null;
    tokenExpiresAt?: number | null;
    refreshTokenExpiresAt?: number | null;
    login?: string | null;
    scopes?: string[];
    source: 'pat' | 'oauth';
  },
): Omit<UserGithubTokenEntry, 'token' | 'refreshToken'> {
  const clean = input.token.trim();
  const prev = userGithubTokens.get(userKey);
  const entry: UserGithubTokenEntry = {
    token: clean,
    refreshToken: input.refreshToken !== undefined ? input.refreshToken : input.source === 'pat' ? null : (prev?.refreshToken ?? null),
    tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : input.source === 'pat' ? null : (prev?.tokenExpiresAt ?? null),
    refreshTokenExpiresAt:
      input.refreshTokenExpiresAt !== undefined
        ? input.refreshTokenExpiresAt
        : input.source === 'pat'
          ? null
          : (prev?.refreshTokenExpiresAt ?? null),
    login: input.login !== undefined ? input.login : (prev?.login ?? null),
    scopes: input.scopes?.length ? input.scopes : (prev?.scopes?.length ? prev.scopes : ['read:user', 'repo']),
    masked: maskSecret(clean),
    source: input.source,
    savedAt: Date.now(),
  };
  userGithubTokens.set(userKey, entry);
  verifiedSessions.set('github', {
    provider: 'github',
    authMethod: entry.source === 'pat' ? 'client_id' : 'pkce',
    pkceVerified: entry.source === 'oauth',
    scopes: entry.scopes,
    accountLabel: entry.login || 'github-user',
    issuedAt: entry.savedAt,
    expiresAt: entry.savedAt + SESSION_TTL_MS,
    sessionTokenId: sha256Hex(`${userKey}:${entry.source}`).slice(0, 16),
  });
  const { token: _t, refreshToken: _rt, ...meta } = entry;
  return meta;
}

export function getUserGithubTokenEntry(userKey?: string | null): UserGithubTokenEntry | null {
  if (!userKey) return null;
  return userGithubTokens.get(userKey) ?? null;
}

export function getUserGithubToken(userKey?: string | null): string | null {
  if (!userKey) return null;
  return userGithubTokens.get(userKey)?.token ?? null;
}

export function getUserGithubProfile(
  userKey?: string | null,
): Omit<UserGithubTokenEntry, 'token' | 'refreshToken'> | null {
  if (!userKey) return null;
  const entry = userGithubTokens.get(userKey);
  if (!entry) return null;
  const { token: _t, refreshToken: _rt, ...meta } = entry;
  return meta;
}

export function deleteUserGithubToken(userKey: string): void {
  userGithubTokens.delete(userKey);
}

export function getGithubAccessToken(userKey?: string | null): string | null {
  if (userKey) {
    const userEntry = userGithubTokens.get(userKey);
    if (userEntry?.token) return userEntry.token;
  }
  const now = Date.now();
  for (const entry of oauthSessions.values()) {
    if (entry.provider === 'github' && entry.expiresAt > now && entry.accessToken) {
      return entry.accessToken;
    }
  }
  const envToken = process.env['GITHUB_TOKEN']?.trim();
  return envToken || null;
}

export function verifyPersonalBearerToken(authHeader: string | undefined): Omit<McpBearerToken, 'tokenHash'> | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const raw = authHeader.slice('Bearer '.length).trim();
  if (!raw.startsWith('ctx_mcp_')) return null;
  const targetHash = sha256Hex(raw);
  const found = bearerTokens.find((t) => t.tokenHash === targetHash);
  if (!found) return null;
  const { tokenHash: _hash, ...meta } = found;
  return meta;
}

export interface UserVercelTokenEntry {
  token: string;
  username: string | null;
  email: string | null;
  name: string | null;
  masked: string;
  savedAt: number;
}

const userVercelTokens = new Map<string, UserVercelTokenEntry>();

function maskSecret(val: string): string {
  return val.length >= 6 ? `${val.slice(0, 4)}••••${val.slice(-2)}` : val.length > 0 ? '••••••' : '';
}

export function saveUserVercelToken(
  userKey: string,
  token: string,
  profile: { username?: string | null; email?: string | null; name?: string | null } = {},
): Omit<UserVercelTokenEntry, 'token'> {
  const clean = token.trim();
  const entry: UserVercelTokenEntry = {
    token: clean,
    username: profile.username ?? null,
    email: profile.email ?? null,
    name: profile.name ?? null,
    masked: maskSecret(clean),
    savedAt: Date.now(),
  };
  userVercelTokens.set(userKey, entry);
  const { token: _t, ...meta } = entry;
  return meta;
}

export function getUserVercelToken(userKey?: string | null): string | null {
  if (userKey) {
    const entry = userVercelTokens.get(userKey);
    if (entry?.token) return entry.token;
  }
  const envToken = process.env['VERCEL_TOKEN']?.trim();
  return envToken || null;
}

export function getUserVercelProfile(userKey?: string | null): Omit<UserVercelTokenEntry, 'token'> | null {
  if (!userKey) return null;
  const entry = userVercelTokens.get(userKey);
  if (!entry) return null;
  const { token: _t, ...meta } = entry;
  return meta;
}

export function deleteUserVercelToken(userKey: string): void {
  userVercelTokens.delete(userKey);
}

export function disconnectProviderSession(provider: string, userKey?: string | null): void {
  const normalized = provider.toLowerCase();
  verifiedSessions.delete(normalized);
  if (normalized === 'vercel' && userKey) {
    userVercelTokens.delete(userKey);
  }
  if (normalized === 'github' && userKey) {
    userGithubTokens.delete(userKey);
  }
}

export function verifyGithubPkceConnection(userKey?: string | null): {
  connected: boolean;
  verified: boolean;
  auth_method: string | null;
  auth_mode: 'pat' | 'pkce' | 'env' | 'none';
  pkce_verified: boolean;
  lifetime: boolean;
  refresh_available: boolean;
  masked_token: string | null;
  scopes: string[];
  client_id_configured: boolean;
  redirect_uri: string;
  account?: string;
  reason?: string;
} {
  const clientIdConfigured = Boolean(process.env['GITHUB_CLIENT_ID']?.trim());
  const redirectUri = getRedirectUri('/auth/callback');

  const userEntry = userKey ? userGithubTokens.get(userKey) : undefined;
  if (userEntry?.token) {
    const isPat = userEntry.source === 'pat';
    return {
      connected: true,
      verified: true,
      auth_method: isPat ? 'token' : 'pkce',
      auth_mode: isPat ? 'pat' : 'pkce',
      pkce_verified: !isPat,
      lifetime: isPat,
      refresh_available: Boolean(userEntry.refreshToken),
      masked_token: userEntry.masked,
      scopes: userEntry.scopes,
      client_id_configured: clientIdConfigured,
      redirect_uri: redirectUri,
      account: userEntry.login || 'github-user',
    };
  }

  const session = getVerifiedSession('github');
  if (session) {
    const now = Date.now();
    let hasRefresh = false;
    let maskedToken: string | null = null;
    for (const entry of oauthSessions.values()) {
      if (entry.provider === 'github' && entry.expiresAt > now) {
        hasRefresh = Boolean(entry.refreshToken);
        maskedToken = maskSecret(entry.accessToken);
        break;
      }
    }
    const isPkce = session.authMethod === 'pkce' && session.pkceVerified;
    return {
      connected: true,
      verified: isPkce,
      auth_method: session.authMethod,
      auth_mode: 'pkce',
      pkce_verified: session.pkceVerified,
      lifetime: false,
      refresh_available: hasRefresh,
      masked_token: maskedToken,
      scopes: session.scopes,
      client_id_configured: clientIdConfigured,
      redirect_uri: redirectUri,
      account: session.accountLabel,
      reason: isPkce ? undefined : 'Session was not authenticated with auth_method: "pkce".',
    };
  }

  const envToken = process.env['GITHUB_TOKEN']?.trim();
  if (envToken) {
    return {
      connected: true,
      verified: true,
      auth_method: 'token',
      auth_mode: 'env',
      pkce_verified: false,
      lifetime: true,
      refresh_available: false,
      masked_token: maskSecret(envToken),
      scopes: ['read:user', 'repo'],
      client_id_configured: clientIdConfigured,
      redirect_uri: redirectUri,
      account: 'github-env-token',
    };
  }

  return {
    connected: false,
    verified: false,
    auth_method: null,
    auth_mode: 'none',
    pkce_verified: false,
    lifetime: false,
    refresh_available: false,
    masked_token: null,
    scopes: [],
    client_id_configured: clientIdConfigured,
    redirect_uri: redirectUri,
    reason: 'GitHub is not connected yet. Add a lifetime Personal Access Token or sign in via GitHub OAuth.',
  };
}

export function verifyVercelClientIdConnection(expectedClientId?: string, userKey?: string | null): {
  connected: boolean;
  verified: boolean;
  client_id_env_var: 'VERCEL_CLIENT_ID';
  client_id_required: boolean;
  client_id_present: boolean;
  client_id_format_valid: boolean;
  client_id_matched: boolean;
  masked_client_id: string | null;
  token_configured: boolean;
  auth_mode: 'user_token' | 'token' | 'client_id' | 'none';
  account?: { username: string | null; email: string | null; name: string | null } | null;
  reason?: string;
} {
  const userEntry = userKey ? userVercelTokens.get(userKey) : undefined;
  const userTokenConfigured = Boolean(userEntry?.token);
  const envToken = process.env['VERCEL_TOKEN']?.trim() || '';
  const envTokenConfigured = envToken.length > 0;
  const rawClientId = process.env['VERCEL_CLIENT_ID']?.trim() || '';
  const tokenConfigured = userTokenConfigured || envTokenConfigured;
  const present = rawClientId.length > 0;
  const formatValid = present && /^[a-zA-Z0-9_-]{6,128}$/.test(rawClientId);
  const matched =
    !expectedClientId || expectedClientId.trim().length === 0 || (present && rawClientId === expectedClientId.trim());

  const masked = userTokenConfigured
    ? `user:${userEntry!.masked}`
    : envTokenConfigured
      ? `token:${maskSecret(envToken)}`
      : present
        ? maskSecret(rawClientId)
        : null;

  const clientIdVerified = present && formatValid && matched;
  const verified = tokenConfigured || clientIdVerified;
  const authMode: 'user_token' | 'token' | 'client_id' | 'none' = userTokenConfigured
    ? 'user_token'
    : envTokenConfigured
      ? 'token'
      : clientIdVerified
        ? 'client_id'
        : 'none';

  let reason: string | undefined;
  if (!verified) {
    if (!tokenConfigured && !present) {
      reason = 'Add your Vercel Token in the app or set VERCEL_TOKEN on the server.';
    } else if (present && !formatValid) {
      reason = 'VERCEL_CLIENT_ID format is invalid.';
    } else if (present && !matched) {
      reason = 'VERCEL_CLIENT_ID does not match expected_client_id.';
    }
  }

  return {
    connected: verified,
    verified,
    client_id_env_var: 'VERCEL_CLIENT_ID',
    client_id_required: !tokenConfigured,
    client_id_present: present,
    client_id_format_valid: tokenConfigured ? true : formatValid,
    client_id_matched: tokenConfigured ? true : matched,
    masked_client_id: masked,
    token_configured: tokenConfigured,
    auth_mode: authMode,
    account: userEntry
      ? { username: userEntry.username, email: userEntry.email, name: userEntry.name }
      : null,
    reason,
  };
}

export function getEnvReadiness(): Array<{
  key: string;
  configured: boolean;
  required: boolean;
  category: string;
  note: string;
}> {
  const check = (key: string) => Boolean(process.env[key]?.trim());
  return [
    { key: 'APP_URL', configured: check('APP_URL'), required: true, category: 'Core', note: 'Base URL for OAuth callbacks & MCP endpoint' },
    { key: 'MCP_SIGNING_SECRET', configured: check('MCP_SIGNING_SECRET'), required: false, category: 'Core', note: 'Runtime fallback active if unset; set in production' },
    { key: 'PKCE_STATE_SECRET', configured: check('PKCE_STATE_SECRET'), required: false, category: 'Core', note: 'Runtime fallback active if unset; set in production' },
    { key: 'GITHUB_CLIENT_ID', configured: check('GITHUB_CLIENT_ID'), required: true, category: 'GitHub PKCE', note: 'GitHub OAuth App Client ID' },
    { key: 'GITHUB_CLIENT_SECRET', configured: check('GITHUB_CLIENT_SECRET'), required: true, category: 'GitHub PKCE', note: 'Server-side token exchange secret' },
    { key: 'GITHUB_REDIRECT_URI', configured: check('GITHUB_REDIRECT_URI'), required: false, category: 'GitHub PKCE', note: 'Defaults to ${APP_URL}/auth/callback' },
    { key: 'VERCEL_TOKEN', configured: check('VERCEL_TOKEN'), required: true, category: 'Vercel', note: 'Auto-configures Vercel deployments with no extra settings' },
    { key: 'VERCEL_CLIENT_ID', configured: check('VERCEL_CLIENT_ID'), required: false, category: 'Vercel', note: 'Optional legacy Client ID verification' },
    { key: 'VERCEL_CLIENT_SECRET', configured: check('VERCEL_CLIENT_SECRET'), required: false, category: 'Vercel', note: 'Optional OAuth exchange secret' },
    { key: 'LINEAR_API_KEY', configured: check('LINEAR_API_KEY'), required: false, category: 'External MCP', note: 'Linear issues MCP integration' },
    { key: 'SLACK_BOT_TOKEN', configured: check('SLACK_BOT_TOKEN'), required: false, category: 'External MCP', note: 'Slack Block Kit alerts MCP integration' },
    { key: 'POSTGRES_URL', configured: check('POSTGRES_URL'), required: false, category: 'External MCP', note: 'PostgreSQL schema & migration MCP' },
    { key: 'CLOUDFLARE_API_TOKEN', configured: check('CLOUDFLARE_API_TOKEN'), required: false, category: 'External MCP', note: 'Cloudflare Workers MCP' },
    { key: 'NOTION_API_KEY', configured: check('NOTION_API_KEY'), required: false, category: 'External MCP', note: 'Notion docs MCP' },
    { key: 'INSTABOX_API_KEY', configured: check('INSTABOX_API_KEY'), required: false, category: 'Cloud VM', note: 'InstaBox API key (ibk_...) enabling full VM terminal, desktop, browser & computer use' },
    { key: 'INSTABOX_DEFAULT_MACHINE', configured: check('INSTABOX_DEFAULT_MACHINE'), required: false, category: 'Cloud VM', note: 'Optional default VM ID (m_...) or sandbox name; auto-selects first VM if unset' },
    { key: 'INSTABOX_API_BASE', configured: check('INSTABOX_API_BASE'), required: false, category: 'Cloud VM', note: 'Optional API base URL (defaults to https://api.instabox.sh)' },
    { key: 'INSTABOX_ALLOWED_EMAILS', configured: check('INSTABOX_ALLOWED_EMAILS'), required: false, category: 'Cloud VM', note: 'Comma-separated emails authorized to use shared server INSTABOX_API_KEY' },
    { key: 'INSTABOX_OWNER_UID', configured: check('INSTABOX_OWNER_UID'), required: false, category: 'Cloud VM', note: 'Optional Firebase UID of primary shared VM owner' },
  ];
}

export function createBearerToken(
  label: string,
  client: 'Claude' | 'Gemini' | 'ChatGPT' | 'Custom',
  owner?: { uid?: string | null; email?: string | null },
): { meta: Omit<McpBearerToken, 'tokenHash'>; plaintext: string } {
  const raw = `ctx_mcp_${crypto.randomBytes(24).toString('base64url')}`;
  const entry: McpBearerToken = {
    id: `tok_${crypto.randomBytes(6).toString('hex')}`,
    label: label.trim() || `${client} Token`,
    client,
    prefix: `${raw.slice(0, 12)}•••`,
    tokenHash: sha256Hex(raw),
    ownerUid: owner?.uid ?? null,
    ownerEmail: owner?.email ?? null,
    createdAt: new Date().toISOString(),
  };
  bearerTokens.unshift(entry);
  return {
    meta: {
      id: entry.id,
      label: entry.label,
      client: entry.client,
      prefix: entry.prefix,
      ownerUid: entry.ownerUid,
      ownerEmail: entry.ownerEmail,
      createdAt: entry.createdAt,
    },
    plaintext: raw,
  };
}

export function listBearerTokens(): Array<Omit<McpBearerToken, 'tokenHash'>> {
  return bearerTokens.map(({ tokenHash: _hash, ...rest }) => rest);
}

export function revokeBearerToken(id: string): boolean {
  const idx = bearerTokens.findIndex((t) => t.id === id);
  if (idx === -1) return false;
  bearerTokens.splice(idx, 1);
  return true;
}

export function recordActivityEvent(event: Omit<ActivityEvent, 'id' | 'timestamp'>): ActivityEvent {
  const entry: ActivityEvent = {
    id: `evt_${crypto.randomBytes(5).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...event,
  };
  activityLog.unshift(entry);
  if (activityLog.length > MAX_HISTORY_EVENTS) {
    activityLog.length = MAX_HISTORY_EVENTS;
  }
  return entry;
}

export function getActivityEvents(): ActivityEvent[] {
  return activityLog;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  meta?: { provider?: string; login?: string; scopes?: string[] },
): string {
  const payload = success
    ? {
        type: 'OAUTH_AUTH_SUCCESS',
        provider: meta?.provider || 'github',
        login: meta?.login || 'github-user',
        scopes: meta?.scopes || [],
      }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Cortex OAuth Callback</title>
    <style>
      @keyframes cortex-pulse { 0% { transform: scale(.92); opacity: .65; } 100% { transform: scale(1.52); opacity: 0; } }
      @keyframes cortex-breathe { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.08); opacity: .85; } }
      @media (prefers-reduced-motion: reduce) { .ring, .glyph { animation: none !important; } }
      body { background:#000; color:#ededed; font-family:'Geist',system-ui,-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; }
      .wrap { display:flex; flex-direction:column; align-items:center; gap:18px; text-align:center; padding:24px; }
      .logo-wrap { position:relative; width:56px; height:56px; display:flex; align-items:center; justify-content:center; }
      .ring { position:absolute; inset:-6px; border-radius:20px; border:1px solid rgba(255,255,255,.24); animation:cortex-pulse 2.4s cubic-bezier(.16,1,.3,1) infinite; }
      .ring.d { animation-delay:1.2s; }
      .mark { position:relative; width:56px; height:56px; border-radius:16px; background:linear-gradient(145deg,#fff 0%,#d4d4d8 100%); color:#000; display:flex; align-items:center; justify-content:center; box-shadow:0 0 24px -6px rgba(255,255,255,.4); }
      .glyph { animation:cortex-breathe 3s ease-in-out infinite; }
      p { margin:0; font-size:13px; color:#a1a1a1; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <div class="wrap">
      <div class="logo-wrap">
        <span class="ring"></span>
        <span class="ring d"></span>
        <div class="mark">
          <svg class="glyph" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="4.5" r="2.5"></circle>
            <path d="m10.2 6.3-3.9 3.9"></path>
            <circle cx="4.5" cy="12" r="2.5"></circle>
            <path d="M7 12h10"></path>
            <circle cx="19.5" cy="12" r="2.5"></circle>
            <path d="m13.8 17.7 3.9-3.9"></path>
            <circle cx="12" cy="19.5" r="2.5"></circle>
          </svg>
        </div>
      </div>
      <p>${statusText}</p>
    </div>
  </body>
</html>`;
}

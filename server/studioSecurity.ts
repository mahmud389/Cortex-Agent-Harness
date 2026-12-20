import crypto from 'node:crypto';
import path from 'node:path';
import { getCatalogProviderSecret } from './cortexStore.ts';
import type { VerifiedFirebaseUser } from './firebaseAuth.ts';
import { recordActivityEvent, signPayload } from './oauthHelpers.ts';

export interface StudioIdentity {
  uid: string;
  email: string | null;
  name: string | null;
  userSlug: string;
  authSource: 'firebase' | 'pkce_mcp' | 'bearer_owner';
}

export interface StudioVmAuthorization {
  authorized: boolean;
  accessScope: 'personal_key' | 'allowlist' | 'owner_claim' | 'none';
  hasPersonalKey: boolean;
  hasSharedEnvKey: boolean;
  claimedOwnerUid: string | null;
  claimedOwnerEmail: string | null;
  reason?: string;
}

export interface StudioSessionRecord {
  id: string;
  token: string;
  uid: string;
  userSlug: string;
  workspaceId: string | null;
  issuedAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface StudioPreviewTokenRecord {
  token: string;
  uid: string;
  userSlug: string;
  workspaceId: string;
  port: number;
  machineId?: string;
  issuedAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface StudioAuditEntry {
  id: string;
  timestamp: string;
  uid: string;
  email: string | null;
  action: string;
  workspaceId?: string;
  ok: boolean;
  detail: string;
}

const STUDIO_SESSION_TTL_MS = 30 * 60 * 1000;
const PREVIEW_TOKEN_TTL_MS = 30 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_AUDIT_ENTRIES = 250;

const globalSec = globalThis as typeof globalThis & {
  __cortexStudioSessions?: Map<string, StudioSessionRecord>;
  __cortexStudioPreviewTokens?: Map<string, StudioPreviewTokenRecord>;
  __cortexStudioRevokedTokens?: Set<string>;
  __cortexStudioRateBuckets?: Map<string, number[]>;
  __cortexStudioVmOwner?: { uid: string; email: string | null; claimedAt: string } | null;
  __cortexStudioAuditLog?: StudioAuditEntry[];
};

const studioSessions = (globalSec.__cortexStudioSessions ??= new Map());
const previewTokens = (globalSec.__cortexStudioPreviewTokens ??= new Map());
const revokedTokens = (globalSec.__cortexStudioRevokedTokens ??= new Set());
const rateBuckets = (globalSec.__cortexStudioRateBuckets ??= new Map());
const studioAuditLog = (globalSec.__cortexStudioAuditLog ??= []);

function getTokenSecret(): Buffer {
  const material =
    process.env['MCP_SIGNING_SECRET']?.trim() ||
    process.env['PKCE_STATE_SECRET']?.trim() ||
    signPayload('cortex-studio-ephemeral-secret', 'mcp');
  return crypto.createHash('sha256').update(`studio:${material}`, 'utf8').digest();
}

export function getUserWorkspaceSlug(uid: string): string {
  const digest = crypto.createHash('sha256').update(uid, 'utf8').digest('hex').slice(0, 16);
  return `u_${digest}`;
}

export function resolveStudioIdentity(
  firebaseUser: VerifiedFirebaseUser | null | undefined,
  authSource: StudioIdentity['authSource'] = 'firebase',
): StudioIdentity | null {
  if (!firebaseUser?.uid) return null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email ?? null,
    name: firebaseUser.name ?? null,
    userSlug: getUserWorkspaceSlug(firebaseUser.uid),
    authSource,
  };
}

/**
 * Per-user VM access control:
 * 1. If the user has saved their own per-user INSTABOX_API_KEY in owner-only storage, they are authorized
 *    to use their own key & isolated workspace.
 * 2. Otherwise, for the server-level INSTABOX_API_KEY env var:
 *    - Checks INSTABOX_OWNER_UID / INSTABOX_ALLOWED_EMAILS if configured.
 *    - If neither allowlist env var is configured, claims ownership atomically for the first verified
 *      signed-in user and rejects any different user with HTTP 403 Forbidden.
 */
export function authorizeVmAccess(identity: StudioIdentity | null): StudioVmAuthorization {
  if (!identity) {
    return {
      authorized: false,
      accessScope: 'none',
      hasPersonalKey: false,
      hasSharedEnvKey: Boolean(process.env['INSTABOX_API_KEY']?.trim()),
      claimedOwnerUid: globalSec.__cortexStudioVmOwner?.uid ?? null,
      claimedOwnerEmail: globalSec.__cortexStudioVmOwner?.email ?? null,
      reason: 'Sign in with your authorized Google / Cortex OAuth account before accessing a VM.',
    };
  }

  const personalKey = getCatalogProviderSecret(identity.uid, 'instabox')?.trim() || '';
  const sharedEnvKey = process.env['INSTABOX_API_KEY']?.trim() || '';

  if (personalKey) {
    return {
      authorized: true,
      accessScope: 'personal_key',
      hasPersonalKey: true,
      hasSharedEnvKey: Boolean(sharedEnvKey),
      claimedOwnerUid: globalSec.__cortexStudioVmOwner?.uid ?? null,
      claimedOwnerEmail: globalSec.__cortexStudioVmOwner?.email ?? null,
    };
  }

  if (!sharedEnvKey) {
    // Allow routes to return honest unconfigured setup state with inline BYOK key prompt
    return {
      authorized: true,
      accessScope: 'none',
      hasPersonalKey: false,
      hasSharedEnvKey: false,
      claimedOwnerUid: globalSec.__cortexStudioVmOwner?.uid ?? null,
      claimedOwnerEmail: globalSec.__cortexStudioVmOwner?.email ?? null,
      reason:
        'Connect your personal InstaBox API key (ibk_...) to launch workspaces, Python Sandbox, Browser Lab, and Cortex Studio on your own VM.',
    };
  }

  const ownerUidEnv = process.env['INSTABOX_OWNER_UID']?.trim() || '';
  const allowedEmailsRaw = process.env['INSTABOX_ALLOWED_EMAILS']?.trim() || '';
  const allowedEmails = allowedEmailsRaw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (ownerUidEnv || allowedEmails.length > 0) {
    const uidOk = Boolean(ownerUidEnv && identity.uid === ownerUidEnv);
    const emailOk = Boolean(identity.email && allowedEmails.includes(identity.email.toLowerCase()));
    if (uidOk || emailOk) {
      return {
        authorized: true,
        accessScope: 'allowlist',
        hasPersonalKey: false,
        hasSharedEnvKey: true,
        claimedOwnerUid: ownerUidEnv || null,
        claimedOwnerEmail: allowedEmails[0] || null,
      };
    }
    return {
      authorized: false,
      accessScope: 'none',
      hasPersonalKey: false,
      hasSharedEnvKey: true,
      claimedOwnerUid: ownerUidEnv || null,
      claimedOwnerEmail: allowedEmails[0] || null,
      reason:
        'Your account is not authorized to use this shared VM. Add your own INSTABOX_API_KEY in MCP Hub or ask the owner to add your email to INSTABOX_ALLOWED_EMAILS.',
    };
  }

  // Atomic single-owner claim when INSTABOX_ALLOWED_EMAILS is unset
  if (!globalSec.__cortexStudioVmOwner) {
    globalSec.__cortexStudioVmOwner = {
      uid: identity.uid,
      email: identity.email,
      claimedAt: new Date().toISOString(),
    };
  }
  if (globalSec.__cortexStudioVmOwner.uid === identity.uid) {
    return {
      authorized: true,
      accessScope: 'owner_claim',
      hasPersonalKey: false,
      hasSharedEnvKey: true,
      claimedOwnerUid: globalSec.__cortexStudioVmOwner.uid,
      claimedOwnerEmail: globalSec.__cortexStudioVmOwner.email,
    };
  }

  return {
    authorized: false,
    accessScope: 'none',
    hasPersonalKey: false,
    hasSharedEnvKey: true,
    claimedOwnerUid: globalSec.__cortexStudioVmOwner.uid,
    claimedOwnerEmail: globalSec.__cortexStudioVmOwner.email,
    reason:
      'This shared VM is bound to its primary owner. Add your own personal INSTABOX_API_KEY in MCP Hub → InstaBox Cloud VM to use your own isolated VM.',
  };
}

export function resetVmOwnerClaimForTests(): void {
  globalSec.__cortexStudioVmOwner = null;
}

export function assertSafeId(value: string, label = 'identifier'): string {
  const clean = value.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(clean) || clean === '.' || clean === '..') {
    throw new Error(`Invalid ${label}: "${value}". Use alphanumeric characters, dots, dashes, or underscores.`);
  }
  return clean;
}

export function getUserWorkspaceRoots(userSlug: string) {
  const cleanSlug = assertSafeId(userSlug, 'userSlug');
  return {
    studioRoot: '/data/cortex-studio',
    workspacesBase: `/data/cortex-workspaces/${cleanSlug}`,
    projectsRoot: `/data/cortex-workspaces/${cleanSlug}/projects`,
    snapshotsRoot: `/data/cortex-workspaces/${cleanSlug}/snapshots`,
    metadataRoot: `/data/cortex-workspaces/${cleanSlug}/metadata`,
    runtimeRoot: `/data/cortex-runtime/${cleanSlug}`,
    sessionsRoot: `/data/cortex-runtime/${cleanSlug}/sessions`,
    previewsRoot: `/data/cortex-runtime/${cleanSlug}/previews`,
    processesRoot: `/data/cortex-runtime/${cleanSlug}/processes`,
  };
}

export function resolveConfinedWorkspaceFile(
  userSlug: string,
  workspaceId: string,
  relativeFilePath: string,
): { projectRoot: string; fullPath: string; relativePath: string } {
  const cleanWs = assertSafeId(workspaceId, 'workspaceId');
  const roots = getUserWorkspaceRoots(userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, cleanWs);
  const raw = (relativeFilePath || '').trim().replace(/\\/g, '/');
  if (!raw || raw.includes('\0') || raw.length > 1024) {
    throw new Error('Invalid file path.');
  }
  const stripped = raw.replace(/^\/+/, '');
  const fullPath = path.posix.resolve(projectRoot, stripped || '.');
  if (fullPath !== projectRoot && !fullPath.startsWith(projectRoot + '/')) {
    throw new Error('Path traversal outside workspace root is forbidden.');
  }
  const rel = path.posix.relative(projectRoot, fullPath);
  return { projectRoot, fullPath, relativePath: rel || '.' };
}

function signHmacToken(prefix: string, payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getTokenSecret()).update(`${prefix}.${encoded}`).digest('base64url');
  return `${prefix}.${encoded}.${sig}`;
}

function verifyHmacToken<T>(token: string, expectedPrefix: string): T | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== expectedPrefix) return null;
  const [, encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(`${expectedPrefix}.${encoded}`)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function issueStudioSessionToken(
  identity: StudioIdentity,
  workspaceId: string | null = null,
): StudioSessionRecord {
  const now = Date.now();
  const id = `ss_${crypto.randomBytes(8).toString('hex')}`;
  const expiresAt = now + STUDIO_SESSION_TTL_MS;
  const token = signHmacToken('std1', {
    id,
    uid: identity.uid,
    userSlug: identity.userSlug,
    workspaceId,
    iat: now,
    exp: expiresAt,
  });
  const record: StudioSessionRecord = {
    id,
    token,
    uid: identity.uid,
    userSlug: identity.userSlug,
    workspaceId,
    issuedAt: now,
    expiresAt,
    revoked: false,
  };
  studioSessions.set(id, record);
  return record;
}

export function verifyStudioSessionToken(
  token: string,
  expectedUid?: string,
): StudioSessionRecord | null {
  const parsed = verifyHmacToken<{
    id: string;
    uid: string;
    userSlug: string;
    workspaceId: string | null;
    iat: number;
    exp: number;
  }>(token, 'std1');
  if (!parsed || parsed.exp <= Date.now()) return null;
  if (expectedUid && parsed.uid !== expectedUid) return null;
  const stored = studioSessions.get(parsed.id);
  if (stored?.revoked) return null;
  return (
    stored || {
      id: parsed.id,
      token,
      uid: parsed.uid,
      userSlug: parsed.userSlug,
      workspaceId: parsed.workspaceId,
      issuedAt: parsed.iat,
      expiresAt: parsed.exp,
      revoked: false,
    }
  );
}

export function revokeStudioSession(idOrToken: string, ownerUid: string): boolean {
  const byId = studioSessions.get(idOrToken);
  if (byId && byId.uid === ownerUid) {
    byId.revoked = true;
    revokedTokens.add(byId.token);
    return true;
  }
  const verified = verifyStudioSessionToken(idOrToken, ownerUid);
  if (verified) {
    revokedTokens.add(idOrToken);
    const existing = studioSessions.get(verified.id);
    if (existing) existing.revoked = true;
    return true;
  }
  return false;
}

export function issuePreviewAccessToken(
  identity: StudioIdentity,
  workspaceId: string,
  port: number,
  machineId?: string,
): StudioPreviewTokenRecord {
  const now = Date.now();
  const expiresAt = now + PREVIEW_TOKEN_TTL_MS;
  const token = signHmacToken('prv1', {
    jti: crypto.randomBytes(6).toString('hex'),
    uid: identity.uid,
    userSlug: identity.userSlug,
    workspaceId,
    port,
    machineId,
    iat: now,
    exp: expiresAt,
  });
  const record: StudioPreviewTokenRecord = {
    token,
    uid: identity.uid,
    userSlug: identity.userSlug,
    workspaceId,
    port,
    machineId,
    issuedAt: now,
    expiresAt,
    revoked: false,
  };
  previewTokens.set(token, record);
  return record;
}

export function verifyPreviewAccessToken(token: string): StudioPreviewTokenRecord | null {
  const parsed = verifyHmacToken<{
    uid: string;
    userSlug: string;
    workspaceId: string;
    port: number;
    machineId?: string;
    iat: number;
    exp: number;
  }>(token, 'prv1');
  if (!parsed || parsed.exp <= Date.now()) return null;
  const stored = previewTokens.get(token);
  if (stored?.revoked) return null;
  return (
    stored || {
      token,
      uid: parsed.uid,
      userSlug: parsed.userSlug,
      workspaceId: parsed.workspaceId,
      port: parsed.port,
      machineId: parsed.machineId,
      issuedAt: parsed.iat,
      expiresAt: parsed.exp,
      revoked: false,
    }
  );
}

export function revokePreviewAccessToken(token: string, ownerUid: string): boolean {
  const verified = verifyPreviewAccessToken(token);
  if (!verified || verified.uid !== ownerUid) return false;
  revokedTokens.add(token);
  const stored = previewTokens.get(token);
  if (stored) stored.revoked = true;
  return true;
}

export const PREVIEW_KEY_COOKIE_NAME = 'cortex_prv_key';

export function buildPreviewKeySetCookie(uid: string, apiKey: string): string {
  const iv = crypto.randomBytes(12);
  const key = getTokenSecret();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = JSON.stringify({ uid, k: apiKey, exp: Date.now() + PREVIEW_TOKEN_TTL_MS });
  const enc = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const sealed = `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
  return `${PREVIEW_KEY_COOKIE_NAME}=${encodeURIComponent(sealed)}; HttpOnly; Secure; SameSite=Lax; Path=/api/studio/preview; Max-Age=1800`;
}

export function unsealPreviewKeyFromCookieHeader(cookieHeader: string | undefined, expectedUid: string): string | null {
  if (!cookieHeader || !expectedUid) return null;
  let rawCookie = '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === PREVIEW_KEY_COOKIE_NAME) {
      rawCookie = decodeURIComponent(part.slice(idx + 1).trim());
      break;
    }
  }
  if (!rawCookie) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getTokenSecret(), iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(json) as { uid?: string; k?: string; exp?: number };
    if (parsed.uid !== expectedUid || !parsed.k || (parsed.exp && parsed.exp <= Date.now())) {
      return null;
    }
    return parsed.k;
  } catch {
    return null;
  }
}

export function checkStudioRateLimit(
  uid: string,
  bucket: 'standard' | 'heavy' = 'standard',
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const limit = bucket === 'heavy' ? 20 : 120;
  const key = `${uid}:${bucket}`;
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((t: number) => now - t < RATE_WINDOW_MS);
  if (list.length >= limit) {
    const oldest = list[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    rateBuckets.set(key, list);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  list.push(now);
  rateBuckets.set(key, list);
  return { allowed: true, remaining: limit - list.length, retryAfterSeconds: 0 };
}

export function redactSecrets(input: string): string {
  if (!input) return input;
  let out = input;
  const rawSecrets = [
    process.env['INSTABOX_API_KEY'],
    process.env['GITHUB_CLIENT_SECRET'],
    process.env['GITHUB_TOKEN'],
    process.env['VERCEL_TOKEN'],
    process.env['VERCEL_CLIENT_SECRET'],
    process.env['MCP_SIGNING_SECRET'],
    process.env['PKCE_STATE_SECRET'],
  ];
  for (const s of rawSecrets) {
    if (s && s.trim().length >= 8) {
      out = out.split(s.trim()).join('[REDACTED]');
    }
  }
  out = out.replace(/\b(ibk_[A-Za-z0-9_-]{8,})\b/g, 'ibk_[REDACTED]');
  out = out.replace(/\b(ctx_mcp_[A-Za-z0-9_-]{8,})\b/g, 'ctx_mcp_[REDACTED]');
  out = out.replace(/\b(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, '[GITHUB_TOKEN_REDACTED]');
  return out;
}

export function recordStudioAudit(input: {
  uid: string;
  email: string | null;
  action: string;
  workspaceId?: string;
  ok: boolean;
  detail: string;
}): StudioAuditEntry {
  const entry: StudioAuditEntry = {
    id: `aud_${crypto.randomBytes(5).toString('hex')}`,
    timestamp: new Date().toISOString(),
    uid: input.uid,
    email: input.email,
    action: input.action,
    workspaceId: input.workspaceId,
    ok: input.ok,
    detail: redactSecrets(input.detail).slice(0, 300),
  };
  studioAuditLog.unshift(entry);
  if (studioAuditLog.length > MAX_AUDIT_ENTRIES) {
    studioAuditLog.length = MAX_AUDIT_ENTRIES;
  }
  recordActivityEvent({
    source: input.email || `uid:${input.uid.slice(0, 8)}`,
    tool: input.action,
    status: input.ok ? 'ok' : 'warning',
    summary: entry.detail,
    durationMs: 1,
  });
  return entry;
}

export function listStudioAuditEntries(uid: string): StudioAuditEntry[] {
  return studioAuditLog.filter((e) => e.uid === uid);
}

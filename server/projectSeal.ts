import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { StoredDisposableProject } from './cortexStore.ts';

const MAX_SEALED_TOKEN_CHARS = 512_000;
const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
const TOKEN_VERSION = 'v1';

interface SealedProjectPayload {
  i: string; // id
  o?: string | null; // ownerUid
  n: string; // name
  d?: string; // description
  h?: string; // html (omitted when identical to index.html in files)
  f?: Array<{ p: string; c: string }>; // files
  t: number; // ttlMinutes
  c: string; // createdAt ISO
  e: string; // expiresAt ISO
}

const globalFallback = globalThis as typeof globalThis & {
  __cortexProjectSealFallback?: string;
};

/**
 * Derives a deterministic AES-256-GCM key across serverless instances using
 * server environment material, domain-separated from the PKCE signing key.
 */
function getProjectSealKey(): Buffer {
  const material =
    process.env['PKCE_STATE_SECRET']?.trim() ||
    process.env['MCP_SIGNING_SECRET']?.trim() ||
    process.env['GITHUB_CLIENT_SECRET']?.trim() ||
    process.env['VERCEL_TOKEN']?.trim() ||
    process.env['GITHUB_CLIENT_ID']?.trim() ||
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['VITE_FIREBASE_PROJECT_ID']?.trim() ||
    process.env['APP_URL']?.trim() ||
    (globalFallback.__cortexProjectSealFallback ??= crypto.randomBytes(32).toString('hex'));

  return crypto
    .createHash('sha256')
    .update(`cortex-disposable-project:${material}`, 'utf8')
    .digest();
}

export function extractSealedTokenFromUrlOrValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(`${TOKEN_VERSION}.`)) return trimmed;

  // Extract ?d=... or #d=... from a full or relative share URL
  try {
    const url = new URL(trimmed, 'https://placeholder.local');
    const q = url.searchParams.get('d');
    if (q && q.startsWith(`${TOKEN_VERSION}.`)) return q;
    const hash = url.hash.replace(/^#/, '');
    if (hash) {
      const hashParams = new URLSearchParams(hash);
      const h = hashParams.get('d');
      if (h && h.startsWith(`${TOKEN_VERSION}.`)) return h;
    }
  } catch {
    // Fallback regex for partial strings
    const match = trimmed.match(/(?:[#?&]d=)(v1\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)/);
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Compresses and AES-256-GCM encrypts a disposable project so its shareable link
 * works across every serverless instance and cold start for its full TTL.
 */
export function sealDisposableProject(project: StoredDisposableProject): string {
  const indexFile = project.files.find((f) => /(^|\/)index\.html$/i.test(f.path));
  const omitHtml = Boolean(indexFile && indexFile.content === project.html);

  const payload: SealedProjectPayload = {
    i: project.id,
    ...(project.ownerUid ? { o: project.ownerUid } : {}),
    n: project.name,
    ...(project.description ? { d: project.description } : {}),
    ...(!omitHtml && project.html ? { h: project.html } : {}),
    ...(project.files.length > 0
      ? { f: project.files.map((f) => ({ p: f.path, c: f.content })) }
      : {}),
    t: project.ttlMinutes,
    c: project.createdAt,
    e: project.expiresAt,
  };

  const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const compressed = zlib.deflateRawSync(jsonBuf, { level: 9 });
  const key = getProjectSealKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${TOKEN_VERSION}.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export type UnsealResult =
  | { ok: true; expired: boolean; project: StoredDisposableProject }
  | { ok: false; error: string };

/**
 * Verifies AES-256-GCM authenticity, decompresses safely with a strict output cap,
 * validates required fields, and enforces expiration server-side.
 */
export function unsealDisposableProject(token: string, expectedId?: string): UnsealResult {
  if (!token || typeof token !== 'string') {
    return { ok: false, error: 'Missing sealed project token.' };
  }
  const clean = token.trim();
  if (clean.length > MAX_SEALED_TOKEN_CHARS) {
    return { ok: false, error: 'Sealed project token exceeds maximum allowed size.' };
  }
  const parts = clean.split('.');
  if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) {
    return { ok: false, error: 'Invalid sealed project token format.' };
  }

  let decrypted: Buffer;
  try {
    const key = getProjectSealKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      return { ok: false, error: 'Malformed sealed project token.' };
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return { ok: false, error: 'Project link signature verification failed.' };
  }

  let parsed: SealedProjectPayload;
  try {
    const inflated = zlib.inflateRawSync(decrypted, {
      maxOutputLength: MAX_DECOMPRESSED_BYTES,
    });
    parsed = JSON.parse(inflated.toString('utf8')) as SealedProjectPayload;
  } catch {
    return { ok: false, error: 'Could not decode sealed project payload.' };
  }

  if (
    !parsed ||
    typeof parsed.i !== 'string' ||
    typeof parsed.n !== 'string' ||
    typeof parsed.c !== 'string' ||
    typeof parsed.e !== 'string'
  ) {
    return { ok: false, error: 'Sealed project payload is incomplete.' };
  }

  if (expectedId && parsed.i !== expectedId) {
    return { ok: false, error: 'Project link ID does not match requested project.' };
  }

  const expiresAtMs = Date.parse(parsed.e);
  if (!Number.isFinite(expiresAtMs)) {
    return { ok: false, error: 'Invalid project expiration timestamp.' };
  }

  const files = Array.isArray(parsed.f)
    ? parsed.f
        .filter((f) => typeof f?.p === 'string' && typeof f?.c === 'string')
        .slice(0, 50)
        .map((f) => ({ path: f.p, content: f.c }))
    : [];
  const indexFile = files.find((f) => /(^|\/)index\.html$/i.test(f.path));
  const html = typeof parsed.h === 'string' && parsed.h.length > 0 ? parsed.h : indexFile?.content || '';

  const project: StoredDisposableProject = {
    id: parsed.i,
    ownerUid: typeof parsed.o === 'string' ? parsed.o : null,
    name: parsed.n,
    description: typeof parsed.d === 'string' ? parsed.d : '',
    html,
    files,
    ttlMinutes: typeof parsed.t === 'number' && Number.isFinite(parsed.t) ? parsed.t : 60,
    createdAt: parsed.c,
    expiresAt: parsed.e,
    expiresAtMs,
  };

  if (expiresAtMs <= Date.now()) {
    return { ok: true, expired: true, project };
  }

  return { ok: true, expired: false, project };
}

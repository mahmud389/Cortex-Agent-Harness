import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { captureInstaboxScreenshot, registerInstaboxUserEmail } from './instaboxClient.ts';

const DEFAULT_TTL_SECONDS = 900; // 15 minutes
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 3600;
const MAX_MEMORY_ENTRIES = 80;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
const SAFE_MEDIA_ID_RE = /^img_[a-f0-9]{16,32}$/;
const FALLBACK_VERSION = 'mf1';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

const DISK_CACHE_DIR = path.join(os.tmpdir(), 'cortex-mcp-media');

export interface MediaVmFallback {
  machineId: string;
  ownerUid?: string | null;
  ownerEmail?: string | null;
  display?: string;
}

interface StoredMediaEntry {
  id: string;
  buffer: Buffer;
  mimeType: string;
  sizeBytes: number;
  createdAtMs: number;
  expiresAtMs: number;
  label?: string;
}

export interface StoredMediaDescriptor {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: string;
  label?: string;
}

export type VerifiedMediaResult =
  | {
      ok: true;
      source: 'cache' | 'disk';
      buffer: Buffer;
      mimeType: string;
      expiresAt: string;
    }
  | {
      ok: true;
      source: 'fallback-pointer';
      fallback: MediaVmFallback;
      mimeType: string;
      expiresAt: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

const globalStore = globalThis as typeof globalThis & {
  __cortexMcpMediaStore?: Map<string, StoredMediaEntry>;
  __cortexMcpMediaSecretFallback?: string;
};

const mediaMap = (globalStore.__cortexMcpMediaStore ??= new Map<string, StoredMediaEntry>());

function readFirebaseProjectIdFallback(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed?.projectId && parsed.projectId !== 'remixed-project-id') {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // Ignore read issues on restricted runtimes
  }
  return '';
}

function getSigningMaterial(): string {
  return (
    process.env['MCP_MEDIA_SECRET']?.trim() ||
    process.env['PKCE_STATE_SECRET']?.trim() ||
    process.env['MCP_SIGNING_SECRET']?.trim() ||
    process.env['GITHUB_CLIENT_SECRET']?.trim() ||
    process.env['VERCEL_TOKEN']?.trim() ||
    process.env['GITHUB_CLIENT_ID']?.trim() ||
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['VITE_FIREBASE_PROJECT_ID']?.trim() ||
    process.env['APP_URL']?.trim() ||
    process.env['VERCEL_PROJECT_PRODUCTION_URL']?.trim() ||
    readFirebaseProjectIdFallback() ||
    (globalStore.__cortexMcpMediaSecretFallback ??= crypto.randomBytes(32).toString('hex'))
  );
}

function getHmacKey(): Buffer {
  return crypto.createHash('sha256').update(`cortex-mcp-media-hmac:${getSigningMaterial()}`, 'utf8').digest();
}

function getSealKey(): Buffer {
  return crypto.createHash('sha256').update(`cortex-mcp-media-seal:${getSigningMaterial()}`, 'utf8').digest();
}

export function normalizeSafeImageMime(rawMime: unknown): string {
  if (typeof rawMime !== 'string') return 'image/png';
  const cleaned = rawMime.trim().toLowerCase().split(';')[0].trim();
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return ALLOWED_IMAGE_MIMES.has(cleaned) ? cleaned : 'image/png';
}

export function isSafeImageMime(mime: string): boolean {
  return ALLOWED_IMAGE_MIMES.has(mime.trim().toLowerCase());
}

function computeSignature(id: string, expSec: number, mimeType: string, fbToken: string): string {
  const payload = `${id}:${expSec}:${mimeType}:${fbToken}`;
  return crypto.createHmac('sha256', getHmacKey()).update(payload, 'utf8').digest('base64url');
}

function verifySignature(id: string, expSec: number, mimeType: string, fbToken: string, sig: string): boolean {
  const expected = computeSignature(id, expSec, mimeType, fbToken);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sealVmFallback(fb: MediaVmFallback, expSec: number): string {
  const compact: Record<string, unknown> = {
    m: fb.machineId,
    ...(fb.ownerUid ? { o: fb.ownerUid } : {}),
    ...(fb.ownerEmail ? { oe: fb.ownerEmail } : {}),
    ...(fb.display ? { d: fb.display } : {}),
    e: expSec,
  };
  const iv = crypto.randomBytes(12);
  const deflated = zlib.deflateRawSync(Buffer.from(JSON.stringify(compact), 'utf8'), { level: 9 });
  const cipher = crypto.createCipheriv('aes-256-gcm', getSealKey(), iv);
  const encrypted = Buffer.concat([cipher.update(deflated), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${FALLBACK_VERSION}.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function unsealVmFallback(rawToken: string): (MediaVmFallback & { expSec: number }) | null {
  if (!rawToken || !rawToken.startsWith(`${FALLBACK_VERSION}.`)) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getSealKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const jsonBuf = zlib.inflateRawSync(decrypted, { maxOutputLength: 16 * 1024 });
    const parsed = JSON.parse(jsonBuf.toString('utf8')) as {
      m?: string;
      o?: string;
      oe?: string;
      d?: string;
      e?: number;
    };
    if (!parsed?.m || typeof parsed.m !== 'string') return null;
    const expSec = typeof parsed.e === 'number' && Number.isFinite(parsed.e) ? parsed.e : 0;
    if (expSec <= Math.floor(Date.now() / 1000)) return null;
    return {
      machineId: parsed.m,
      ownerUid: typeof parsed.o === 'string' ? parsed.o : null,
      ownerEmail: typeof parsed.oe === 'string' ? parsed.oe : null,
      display: typeof parsed.d === 'string' ? parsed.d : undefined,
      expSec,
    };
  } catch {
    return null;
  }
}

function ensureDiskDir(): boolean {
  try {
    if (!fs.existsSync(DISK_CACHE_DIR)) {
      fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
    }
    return true;
  } catch {
    return false;
  }
}

function pruneMediaStore(): void {
  const now = Date.now();
  for (const [id, entry] of mediaMap.entries()) {
    if (entry.expiresAtMs <= now) {
      mediaMap.delete(id);
    }
  }
  while (mediaMap.size >= MAX_MEMORY_ENTRIES) {
    const oldest = mediaMap.keys().next().value;
    if (!oldest) break;
    mediaMap.delete(oldest);
  }
}

function tryWriteToDisk(id: string, mimeType: string, buffer: Buffer, expSec: number): void {
  if (!SAFE_MEDIA_ID_RE.test(id)) return;
  const ext = MIME_TO_EXT[mimeType] || 'png';
  if (!ensureDiskDir()) return;
  try {
    const filePath = path.join(DISK_CACHE_DIR, `${id}.${expSec}.${ext}`);
    fs.writeFileSync(filePath, buffer);
    // Best-effort cleanup of expired spillover files
    const nowSec = Math.floor(Date.now() / 1000);
    const files = fs.readdirSync(DISK_CACHE_DIR);
    for (const name of files) {
      const m = /^img_[a-f0-9]{16,32}\.(\d+)\.(png|jpg|webp)$/.exec(name);
      if (m && Number(m[1]) <= nowSec) {
        try {
          fs.unlinkSync(path.join(DISK_CACHE_DIR, name));
        } catch {
          // Ignore unlink race
        }
      }
    }
  } catch {
    // Disk spillover is optional on read-only runtimes
  }
}

function tryReadFromDisk(id: string, expSec: number, mimeType: string): Buffer | null {
  if (!SAFE_MEDIA_ID_RE.test(id)) return null;
  const ext = MIME_TO_EXT[mimeType] || 'png';
  try {
    const filePath = path.join(DISK_CACHE_DIR, `${id}.${expSec}.${ext}`);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;
    return buf;
  } catch {
    return null;
  }
}

export function storeMcpMediaImage(
  base64: string,
  rawMimeType: unknown,
  options: {
    baseUrl: string;
    label?: string;
    ttlSeconds?: number;
    vmFallback?: MediaVmFallback | null;
  },
): StoredMediaDescriptor | null {
  if (!base64 || typeof base64 !== 'string') return null;
  const mimeType = normalizeSafeImageMime(rawMimeType);
  if (!isSafeImageMime(mimeType)) return null;

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    return null;
  }
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;

  pruneMediaStore();

  const ttlSeconds =
    typeof options.ttlSeconds === 'number' && Number.isFinite(options.ttlSeconds)
      ? Math.max(MIN_TTL_SECONDS, Math.min(MAX_TTL_SECONDS, Math.round(options.ttlSeconds)))
      : DEFAULT_TTL_SECONDS;

  const nowMs = Date.now();
  const expSec = Math.floor(nowMs / 1000) + ttlSeconds;
  const expiresAtMs = expSec * 1000;
  const id = `img_${crypto.randomBytes(10).toString('hex')}`;

  mediaMap.set(id, {
    id,
    buffer,
    mimeType,
    sizeBytes: buffer.length,
    createdAtMs: nowMs,
    expiresAtMs,
    label: options.label,
  });

  tryWriteToDisk(id, mimeType, buffer, expSec);

  const fbToken =
    options.vmFallback && options.vmFallback.machineId
      ? sealVmFallback(options.vmFallback, expSec)
      : '';
  const sig = computeSignature(id, expSec, mimeType, fbToken);

  const ext = MIME_TO_EXT[mimeType] || 'png';
  const cleanBase = options.baseUrl.replace(/\/+$/, '');
  const params = new URLSearchParams({
    exp: String(expSec),
    m: ext,
    sig,
  });
  if (fbToken) {
    params.set('fb', fbToken);
  }

  return {
    id,
    url: `${cleanBase}/api/mcp/media/${id}?${params.toString()}`,
    mimeType,
    sizeBytes: buffer.length,
    expiresAt: new Date(expiresAtMs).toISOString(),
    ...(options.label ? { label: options.label } : {}),
  };
}

export function verifyAndReadMcpMedia(
  id: string,
  expParam: string | null,
  mimeParam: string | null,
  sigParam: string | null,
  fbParam: string | null,
): VerifiedMediaResult {
  if (!id || !SAFE_MEDIA_ID_RE.test(id)) {
    return { ok: false, status: 400, error: 'Invalid media ID.' };
  }
  if (!expParam || !sigParam) {
    return { ok: false, status: 403, error: 'Missing signature or expiration parameter.' };
  }

  const expSec = Number(expParam);
  if (!Number.isInteger(expSec) || expSec <= 0) {
    return { ok: false, status: 400, error: 'Invalid expiration timestamp.' };
  }

  const extKey = (mimeParam || 'png').trim().toLowerCase();
  const mimeType = EXT_TO_MIME[extKey];
  if (!mimeType) {
    return { ok: false, status: 400, error: 'Unsupported media type.' };
  }

  const fbToken = (fbParam || '').trim();
  if (!verifySignature(id, expSec, mimeType, fbToken, sigParam.trim())) {
    return { ok: false, status: 403, error: 'Invalid or tampered media signature.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (expSec <= nowSec) {
    mediaMap.delete(id);
    return { ok: false, status: 410, error: 'This screenshot link has expired. Capture a fresh screenshot.' };
  }

  const expiresAt = new Date(expSec * 1000).toISOString();

  // 1. Hot in-memory cache
  const entry = mediaMap.get(id);
  if (entry && entry.expiresAtMs > Date.now() && entry.mimeType === mimeType) {
    return {
      ok: true,
      source: 'cache',
      buffer: entry.buffer,
      mimeType: entry.mimeType,
      expiresAt,
    };
  }

  // 2. Same-host /tmp spillover cache
  const diskBuf = tryReadFromDisk(id, expSec, mimeType);
  if (diskBuf) {
    return {
      ok: true,
      source: 'disk',
      buffer: diskBuf,
      mimeType,
      expiresAt,
    };
  }

  // 3. Cross-lambda encrypted live-VM fallback pointer (only set for live VM screenshots)
  if (fbToken) {
    const fallback = unsealVmFallback(fbToken);
    if (fallback && fallback.expSec >= nowSec) {
      return {
        ok: true,
        source: 'fallback-pointer',
        fallback: {
          machineId: fallback.machineId,
          ownerUid: fallback.ownerUid,
          ownerEmail: fallback.ownerEmail,
          display: fallback.display,
        },
        mimeType,
        expiresAt,
      };
    }
  }

  return {
    ok: false,
    status: 404,
    error: 'Screenshot is no longer in ephemeral cache. Re-run the tool to capture a fresh frame.',
  };
}

function setMediaCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendMediaJsonError(res: ServerResponse, status: number, error: string): void {
  res.statusCode = status;
  setMediaCorsHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ ok: false, error }));
}

/**
 * Shared HTTP handler for `GET /api/mcp/media/:id?exp=...&m=...&sig=...[&fb=...]`
 * used by both local Express (`server.ts`) and Vercel serverless (`api/router.ts`).
 */
export async function handleMcpMediaRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  searchParams: URLSearchParams,
): Promise<boolean> {
  if (!pathname.startsWith('/api/mcp/media/')) return false;

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    setMediaCorsHeaders(res);
    res.end();
    return true;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    sendMediaJsonError(res, 405, `Method ${method} not allowed.`);
    return true;
  }

  const id = pathname.slice('/api/mcp/media/'.length).replace(/\/+$/, '');
  const verified = verifyAndReadMcpMedia(
    id,
    searchParams.get('exp'),
    searchParams.get('m'),
    searchParams.get('sig'),
    searchParams.get('fb'),
  );

  if (!verified.ok) {
    sendMediaJsonError(res, verified.status, verified.error);
    return true;
  }

  if (verified.source === 'fallback-pointer') {
    const { machineId, ownerUid, ownerEmail, display } = verified.fallback;
    if (ownerUid && ownerEmail) {
      registerInstaboxUserEmail(ownerUid, ownerEmail);
    }
    const shot = await captureInstaboxScreenshot(machineId, ownerUid ?? null, display, ownerEmail ?? null);
    if (!shot.ok || !shot.base64) {
      sendMediaJsonError(res, 404, 'Cached screenshot expired and live VM fallback frame could not be captured.');
      return true;
    }
    const buf = Buffer.from(shot.base64, 'base64');
    res.statusCode = 200;
    setMediaCorsHeaders(res);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Cortex-Media-Source', 'live-fallback');
    res.end(method === 'HEAD' ? undefined : buf);
    return true;
  }

  res.statusCode = 200;
  setMediaCorsHeaders(res);
  res.setHeader('Content-Type', verified.mimeType);
  res.setHeader('Content-Length', String(verified.buffer.length));
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Cortex-Media-Source', verified.source);
  res.end(method === 'HEAD' ? undefined : verified.buffer);
  return true;
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { InstaboxDesktopStreamInfo } from './instaboxClient.ts';
import { VM_EXPOSURE_CLIENT_NOTICE } from './instaboxClient.ts';

const MAX_EVENTS_PER_SESSION = 120;
const MAX_SESSIONS = 200;
const DEFAULT_TTL_SECONDS = 3600;
const SEAL_VERSION = 'uipc2';
const LEGACY_SEAL_VERSION = 'uipc1';

export const UIPC_VM_INSTRUCTIONS = [
  'UIPC VM (User Interface Presentation for Clients of Virtual Machine) gives your user a live, embeddable window into the exact VM desktop you are controlling—compatible with chat UIs like ChatGPT, Claude, or any iframe/browser preview.',
  'Workflow:',
  '1. Call `uipc_vm` with `{ "action": "start", "title": "Working on your task...", "waitSeconds": 6 }` to wake the VM, start X11 if needed, issue an interactive live stream, and receive `embedUrl`, `iframeSnippet`, `markdownSnippet`, `screenshotUrl`, and an initial live PNG screenshot.',
  '2. Present the live UIPC link verbatim in your chat reply WITHOUT shortening or modifying `?t=...` (use `iframeSnippet` if your chat supports HTML embeds, `markdownSnippet` for inline live image + click-to-open, or share `embedUrl` directly) so the user can watch everything live.',
  '3. Continue using unrestricted VM exposure tools (`vm_expose_direct`, `vm_computer_act_and_verify`, `vm_computer_action`, `vm_exec`, `vm_browser_action`, `vm_screenshot`). Every action you execute is automatically mirrored into the live UIPC embed with click ripples, crosshair pins, cursor/window updates, and an action timeline.',
  '4. Optionally call `uipc_vm` with `{ "action": "announce", "sessionId": "...", "summary": "Opening browser settings" }` to narrate your next step directly inside the live viewport.',
  '5. Call `uipc_vm` with `{ "action": "close", "sessionId": "..." }` when finished.',
  VM_EXPOSURE_CLIENT_NOTICE,
].join('\n');

export interface UipcActionEvent {
  seq: number;
  id: string;
  timestamp: string;
  action: string;
  source: 'uipc' | 'vm_exposure' | 'vm_computer' | 'vm_exec' | 'vm_browser' | 'vm_screenshot';
  summary: string;
  status: 'ok' | 'info' | 'warning' | 'error';
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  button?: 'left' | 'middle' | 'right';
  deltaX?: number;
  deltaY?: number;
  text?: string;
  key?: string;
  url?: string;
  activeWindow?: string | null;
  cursor?: { x: number; y: number } | null;
  screenChanged?: boolean;
  windowChanged?: boolean;
  dimensions?: { width: number; height: number } | null;
}

export interface UipcVmSession {
  id: string;
  title: string;
  machineId: string;
  ownerUid: string | null;
  ownerEmail?: string | null;
  display: string;
  viewOnly: boolean;
  createdAt: string;
  expiresAt: string;
  closed: boolean;
  stream: InstaboxDesktopStreamInfo | null;
  dimensions: { width: number; height: number } | null;
  activeWindow: string | null;
  cursor: { x: number; y: number } | null;
  events: UipcActionEvent[];
  nextSeq: number;
  lastScreenshotBase64: string | null;
  lastScreenshotAt: number;
}

interface SealedUipcPayload {
  i: string; // sessionId
  m: string; // machineId
  t: string; // title
  o?: string | null; // ownerUid
  oe?: string | null; // ownerEmail
  d?: string; // display
  v: boolean; // viewOnly
  c: string; // createdAt ISO
  e: string; // expiresAt ISO
  w?: string; // wsUrl
  k?: string; // vncToken
  u?: string; // external stream url
  se?: string; // stream expiresAt
  dw?: number; // width
  dh?: number; // height
}

type UipcListener = (event: UipcActionEvent, session: UipcVmSession) => void;

const globalStore = globalThis as typeof globalThis & {
  __cortexUipcSessions?: Map<string, UipcVmSession>;
  __cortexUipcListeners?: Map<string, Set<UipcListener>>;
  __cortexUipcSealFallback?: string;
};

const sessions = (globalStore.__cortexUipcSessions ??= new Map<string, UipcVmSession>());
const listeners = (globalStore.__cortexUipcListeners ??= new Map<string, Set<UipcListener>>());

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
    // Ignore read issues
  }
  return '';
}

function getUipcSealKey(): Buffer {
  const material =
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
    (globalStore.__cortexUipcSealFallback ??= crypto.randomBytes(32).toString('hex'));

  return crypto.createHash('sha256').update(`cortex-uipc-vm:${material}`, 'utf8').digest();
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sanitizeToken(raw: string): string {
  // Strip accidental trailing punctuation (including periods/parens) ChatGPT may append to URLs
  return raw.trim().replace(/[^A-Za-z0-9_-]+$/, '');
}

function pruneSessions(): void {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    const expMs = Date.parse(sess.expiresAt);
    if (sess.closed || (Number.isFinite(expMs) && expMs <= now)) {
      sessions.delete(id);
      listeners.delete(id);
    }
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
    listeners.delete(oldest);
  }
}

/**
 * Seals a compact, URL-safe capability token (~150-220 chars) so ChatGPT never truncates it.
 * Live VNC stream URLs/tokens are intentionally omitted and minted fresh on load/refresh by
 * `/api/uipc/:id`, which also ensures cross-Lambda reliability on serverless deployments.
 */
export function sealUipcToken(session: UipcVmSession): string {
  const expMs = Date.parse(session.expiresAt);
  const expSec = Number.isFinite(expMs) ? Math.floor(expMs / 1000) : Math.floor(Date.now() / 1000) + DEFAULT_TTL_SECONDS;
  const compact: Record<string, unknown> = {
    i: session.id,
    m: session.machineId,
    t: session.title.slice(0, 64),
    ...(session.ownerUid ? { o: session.ownerUid } : {}),
    ...(session.ownerEmail ? { oe: session.ownerEmail } : {}),
    ...(session.display && session.display !== ':1' ? { d: session.display } : {}),
    ...(session.viewOnly ? { v: 1 } : {}),
    e: expSec,
  };
  const key = getUipcSealKey();
  const iv = crypto.randomBytes(12);
  const deflated = zlib.deflateRawSync(Buffer.from(JSON.stringify(compact), 'utf8'), { level: 9 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(deflated), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SEAL_VERSION}.${base64UrlEncode(iv)}.${base64UrlEncode(tag)}.${base64UrlEncode(encrypted)}`;
}

export function unsealUipcToken(rawToken: string | undefined | null): UipcVmSession | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = sanitizeToken(rawToken);
  const isV2 = trimmed.startsWith(`${SEAL_VERSION}.`);
  const isV1 = trimmed.startsWith(`${LEGACY_SEAL_VERSION}.`);
  if (!isV2 && !isV1) return null;
  const parts = trimmed.split('.');
  if (parts.length !== 4) return null;
  try {
    const key = getUipcSealKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const jsonBuf = isV2
      ? zlib.inflateRawSync(decrypted, { maxOutputLength: 64 * 1024 })
      : decrypted;
    const p = JSON.parse(jsonBuf.toString('utf8')) as SealedUipcPayload & { e: string | number; v?: boolean | number };
    if (!p || !p.i || !p.m) return null;
    const expMs = typeof p.e === 'number' ? p.e * 1000 : Date.parse(p.e);
    if (Number.isFinite(expMs) && expMs <= Date.now()) return null;
    const expIso = Number.isFinite(expMs)
      ? new Date(expMs).toISOString()
      : new Date(Date.now() + DEFAULT_TTL_SECONDS * 1000).toISOString();
    const reconstructed: UipcVmSession = {
      id: p.i,
      title: p.t || 'Live UIPC VM Session',
      machineId: p.m,
      ownerUid: p.o ?? null,
      ownerEmail: p.oe ?? null,
      display: p.d || ':1',
      viewOnly: Boolean(p.v),
      createdAt: p.c || new Date().toISOString(),
      expiresAt: expIso,
      closed: false,
      stream:
        p.w || p.u
          ? {
              wsUrl: p.w,
              token: p.k,
              url: p.u,
              expiresAt: p.se,
              streamState: 'ok',
              viewOnly: Boolean(p.v),
            }
          : null,
      dimensions:
        typeof p.dw === 'number' && typeof p.dh === 'number'
          ? { width: p.dw, height: p.dh }
          : { width: 1280, height: 800 },
      activeWindow: null,
      cursor: null,
      events: [],
      nextSeq: 1,
      lastScreenshotBase64: null,
      lastScreenshotAt: 0,
    };
    return reconstructed;
  } catch {
    return null;
  }
}

export function createUipcSession(input: {
  machineId: string;
  ownerUid?: string | null;
  ownerEmail?: string | null;
  title?: string;
  display?: string;
  viewOnly?: boolean;
  ttlSeconds?: number;
  stream?: InstaboxDesktopStreamInfo | null;
  dimensions?: { width: number; height: number } | null;
  activeWindow?: string | null;
  cursor?: { x: number; y: number } | null;
  initialScreenshotBase64?: string | null;
}): UipcVmSession {
  pruneSessions();
  const id = `uipc_${crypto.randomBytes(6).toString('hex')}`;
  const ttlSec =
    typeof input.ttlSeconds === 'number' && Number.isFinite(input.ttlSeconds)
      ? Math.max(120, Math.min(24 * 3600, Math.round(input.ttlSeconds)))
      : DEFAULT_TTL_SECONDS;
  const now = Date.now();
  const session: UipcVmSession = {
    id,
    title: (input.title || 'Live AI Virtual Machine').trim().slice(0, 120),
    machineId: input.machineId,
    ownerUid: input.ownerUid ?? null,
    ownerEmail: input.ownerEmail ?? null,
    display: input.display || ':1',
    viewOnly: Boolean(input.viewOnly),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlSec * 1000).toISOString(),
    closed: false,
    stream: input.stream ?? null,
    dimensions: input.dimensions ?? { width: 1280, height: 800 },
    activeWindow: input.activeWindow ?? null,
    cursor: input.cursor ?? null,
    events: [],
    nextSeq: 1,
    lastScreenshotBase64: input.initialScreenshotBase64 ?? null,
    lastScreenshotAt: input.initialScreenshotBase64 ? now : 0,
  };
  sessions.set(id, session);
  recordUipcEvent(
    {
      action: 'session_started',
      source: 'uipc',
      summary: `Live UIPC VM session ready (${session.machineId})`,
      status: 'ok',
      activeWindow: session.activeWindow,
      cursor: session.cursor,
      dimensions: session.dimensions,
    },
    { sessionId: id },
  );
  return session;
}

export function getUipcSession(
  id: string,
  token?: string | null,
): { found: boolean; expired: boolean; session: UipcVmSession | null } {
  const existing = sessions.get(id);
  if (existing) {
    const expMs = Date.parse(existing.expiresAt);
    if (existing.closed || (Number.isFinite(expMs) && expMs <= Date.now())) {
      return { found: true, expired: true, session: null };
    }
    return { found: true, expired: false, session: existing };
  }
  if (token) {
    const unsealed = unsealUipcToken(token);
    if (unsealed && unsealed.id === id) {
      sessions.set(id, unsealed);
      return { found: true, expired: false, session: unsealed };
    }
  }
  return { found: false, expired: false, session: null };
}

export function listUipcSessions(ownerUid?: string | null): UipcVmSession[] {
  pruneSessions();
  const out: UipcVmSession[] = [];
  for (const sess of sessions.values()) {
    if (!ownerUid || !sess.ownerUid || sess.ownerUid === ownerUid) {
      out.push(sess);
    }
  }
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function closeUipcSession(id: string): boolean {
  const existing = sessions.get(id);
  if (!existing) return false;
  existing.closed = true;
  listeners.delete(id);
  return true;
}

export function updateUipcSessionStream(id: string, stream: InstaboxDesktopStreamInfo): UipcVmSession | null {
  const existing = sessions.get(id);
  if (!existing || existing.closed) return null;
  existing.stream = stream;
  return existing;
}

export function recordUipcEvent(
  input: Omit<UipcActionEvent, 'seq' | 'id' | 'timestamp'>,
  target: {
    sessionId?: string | null;
    machineId?: string | null;
    ownerUid?: string | null;
    screenshotBase64?: string | null;
  },
): UipcActionEvent[] {
  const targets: UipcVmSession[] = [];
  if (target.sessionId) {
    const direct = sessions.get(target.sessionId);
    if (direct && !direct.closed) targets.push(direct);
  } else {
    const now = Date.now();
    for (const sess of sessions.values()) {
      if (sess.closed) continue;
      const expMs = Date.parse(sess.expiresAt);
      if (Number.isFinite(expMs) && expMs <= now) continue;
      const machineMatch = !target.machineId || sess.machineId === target.machineId;
      const ownerMatch = !target.ownerUid || !sess.ownerUid || sess.ownerUid === target.ownerUid;
      if (machineMatch && ownerMatch) {
        targets.push(sess);
      }
    }
  }

  const emitted: UipcActionEvent[] = [];
  for (const sess of targets) {
    const event: UipcActionEvent = {
      ...input,
      seq: sess.nextSeq++,
      id: `uevt_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
    };
    sess.events.push(event);
    if (sess.events.length > MAX_EVENTS_PER_SESSION) {
      sess.events.splice(0, sess.events.length - MAX_EVENTS_PER_SESSION);
    }
    if (input.activeWindow !== undefined) sess.activeWindow = input.activeWindow;
    if (input.cursor !== undefined) sess.cursor = input.cursor;
    if (input.dimensions) sess.dimensions = input.dimensions;
    if (target.screenshotBase64) {
      sess.lastScreenshotBase64 = target.screenshotBase64;
      sess.lastScreenshotAt = Date.now();
    }
    emitted.push(event);
    const set = listeners.get(sess.id);
    if (set) {
      for (const fn of set) {
        try {
          fn(event, sess);
        } catch {
          // Ignore broken subscriber
        }
      }
    }
  }
  return emitted;
}

export function subscribeUipcSession(id: string, fn: UipcListener): () => void {
  let set = listeners.get(id);
  if (!set) {
    set = new Set<UipcListener>();
    listeners.set(id, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) listeners.delete(id);
  };
}

export function buildUipcLinks(baseUrl: string, session: UipcVmSession) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const token = sealUipcToken(session);
  const embedUrl = `${cleanBase}/uipc/${session.id}?t=${encodeURIComponent(token)}`;
  const screenshotUrl = `${cleanBase}/api/uipc/${session.id}/screenshot?t=${encodeURIComponent(token)}`;
  const eventsStreamUrl = `${cleanBase}/api/uipc/${session.id}/stream?t=${encodeURIComponent(token)}`;
  const safeTitle = session.title.replace(/"/g, '&quot;');
  const iframeSnippet = `<iframe src="${embedUrl}" title="${safeTitle}" width="100%" height="560" style="border:0;border-radius:12px;overflow:hidden;background:#000" allow="fullscreen; clipboard-read; clipboard-write" allowfullscreen></iframe>`;
  const markdownSnippet = `[![${session.title} — Live UIPC VM](${screenshotUrl})](${embedUrl})`;

  return {
    token,
    embedUrl,
    liveViewUrl: embedUrl,
    screenshotUrl,
    eventsStreamUrl,
    iframeSnippet,
    markdownSnippet,
  };
}

export function serializeUipcSessionPublic(session: UipcVmSession, afterSeq = 0) {
  return {
    id: session.id,
    title: session.title,
    machineId: session.machineId,
    display: session.display,
    viewOnly: session.viewOnly,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    closed: session.closed,
    stream: session.stream
      ? {
          wsUrl: session.stream.wsUrl,
          token: session.stream.token,
          url: session.stream.url,
          expiresAt: session.stream.expiresAt,
          streamState: session.stream.streamState || 'ok',
          viewOnly: session.viewOnly,
        }
      : null,
    dimensions: session.dimensions,
    activeWindow: session.activeWindow,
    cursor: session.cursor,
    hasScreenshot: Boolean(session.lastScreenshotBase64),
    lastScreenshotAt: session.lastScreenshotAt ? new Date(session.lastScreenshotAt).toISOString() : null,
    nextSeq: session.nextSeq,
    events: session.events.filter((e) => e.seq > afterSeq),
    clientNotice: VM_EXPOSURE_CLIENT_NOTICE,
  };
}

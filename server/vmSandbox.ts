import crypto from 'node:crypto';
import path from 'node:path';
import type { StoredDisposableProject } from './cortexStore.ts';
import { execInInstabox, resolveInstaboxConfig } from './instaboxClient.ts';
import { BUILTIN_INSPECTOR_FORMATS, computeNodeTextStats, inspectMediaBuffer } from './mediaInspector.ts';
import {
  isValidSessionId,
  type SandboxCapabilities,
  type SandboxExecResult,
  type SandboxFileInfo,
  type SandboxSessionMeta,
} from './sandboxEngine.ts';
import {
  buildPreviewKeySetCookie,
  getUserWorkspaceSlug,
  issuePreviewAccessToken,
  revokePreviewAccessToken,
  type StudioIdentity,
} from './studioSecurity.ts';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_SESSION_BYTES = 64 * 1024 * 1024;
const MAX_FILES_PER_SESSION = 60;
const MAX_OUTPUT_BYTES = 128 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 25_000;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

const ALLOWED_COMMANDS = [
  'ls',
  'dir',
  'pwd',
  'find',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'stat',
  'file',
  'sha256sum',
  'echo',
  'mkdir',
  'cp',
  'mv',
  'rm',
  'touch',
  'date',
  'uname',
  'env',
  'python3',
  'python',
  'node',
  'ffprobe',
  'ffmpeg',
  'tar',
  'sort',
  'uniq',
  'cut',
];

const ALLOWED_SET = new Set(ALLOWED_COMMANDS);
const PATH_CHECKING_SET = new Set([
  'ls',
  'dir',
  'find',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'stat',
  'file',
  'sha256sum',
  'mkdir',
  'cp',
  'mv',
  'rm',
  'touch',
  'ffprobe',
  'ffmpeg',
  'tar',
  'python3',
  'python',
  'node',
]);

export interface VmSandboxCapabilities extends SandboxCapabilities {
  executionTarget: 'instabox_vm';
  machineId?: string;
}

const globalVmSbx = globalThis as typeof globalThis & {
  __cortexVmSandboxCaps?: Map<string, { checkedAt: number; data: VmSandboxCapabilities }>;
};
const vmCapsCache = (globalVmSbx.__cortexVmSandboxCaps ??= new Map());

export function isVmSandboxAvailable(
  ownerUid?: string | null,
  ownerEmail?: string | null,
): boolean {
  return resolveInstaboxConfig(ownerUid, ownerEmail).configured;
}

function getVmUserSandboxRoot(ownerUid?: string | null): string {
  const slug = getUserWorkspaceSlug(ownerUid || 'anonymous-tester');
  return `/data/cortex-workspaces/${slug}/sandbox`;
}

function assertSafeSessionId(raw?: string | null): string {
  const cleaned = (raw || '').trim();
  if (cleaned) {
    if (!isValidSessionId(cleaned)) {
      throw new Error('Invalid sandbox session ID format.');
    }
    return cleaned;
  }
  return `sbx_${crypto.randomBytes(6).toString('hex')}`;
}

function getVmSessionDir(ownerUid: string | null | undefined, sessionId: string): string {
  const safeId = assertSafeSessionId(sessionId);
  return path.posix.join(getVmUserSandboxRoot(ownerUid), safeId);
}

function assertSafeRelativePath(relPath: string): string {
  const normalizedInput = String(relPath || '').replace(/\\/g, '/').trim();
  if (!normalizedInput) {
    throw new Error('File path cannot be empty.');
  }
  if (normalizedInput.startsWith('/') || /^[a-zA-Z]:/.test(normalizedInput)) {
    throw new Error('Absolute paths are blocked inside sandbox.');
  }
  const clean = path.posix.normalize(normalizedInput).replace(/^\/+/, '');
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('../')) {
    throw new Error('Path traversal outside sandbox session directory is blocked.');
  }
  if (clean.includes('\0')) {
    throw new Error('Invalid null byte in path.');
  }
  return clean;
}

function tokenizeCommand(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < raw.length) current += raw[++i];
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) throw new Error('Unclosed quote in command.');
  if (current) tokens.push(current);
  return tokens;
}

function assertSafeArgs(cmd: string, args: string[], sessionDir: string): void {
  if (!PATH_CHECKING_SET.has(cmd)) return;
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    if ((cmd === 'python3' || cmd === 'python' || cmd === 'node') && arg === '-') continue;
    if (arg === '.') continue;
    if (arg.startsWith('/')) {
      throw new Error(`Path "${arg}" escapes sandbox workspace.`);
    }
    if (arg.includes('..')) {
      const resolved = path.posix.resolve(sessionDir, arg);
      if (resolved !== sessionDir && !resolved.startsWith(`${sessionDir}/`)) {
        throw new Error(`Path "${arg}" escapes sandbox workspace.`);
      }
    }
  }
}

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

async function runVmNodeHelper<T = Record<string, unknown>>(
  ownerUid: string | null | undefined,
  script: string,
  payload: Record<string, unknown>,
  timeoutSeconds = 30,
): Promise<{ ok: boolean; data?: T; error?: string; machineId?: string }> {
  const payloadB64 = b64(JSON.stringify(payload));
  const scriptB64 = b64(script);
  const cmd = `export CORTEX_PAYLOAD_B64="${payloadB64}"
node -e '
const payload = JSON.parse(Buffer.from(process.env.CORTEX_PAYLOAD_B64 || "", "base64").toString("utf8"));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("payload", "require", "process", "Buffer", "console", Buffer.from("${scriptB64}", "base64").toString("utf8"));
Promise.resolve(fn(payload, require, process, Buffer, console))
  .then((res) => { if (res !== undefined) console.log("__CORTEX_SBX__:" + JSON.stringify(res)); })
  .catch((err) => { console.log("__CORTEX_SBX__:" + JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) })); process.exitCode = 1; });
'`;

  const res = await execInInstabox(
    {
      cmd,
      timeoutSeconds,
      autoWake: true,
    },
    ownerUid,
  );

  const lines = res.stdout.split('\n');
  let parsed: (T & { ok?: boolean; error?: string }) | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf('__CORTEX_SBX__:');
    if (idx !== -1) {
      try {
        parsed = JSON.parse(lines[i].slice(idx + '__CORTEX_SBX__:'.length)) as T & { ok?: boolean; error?: string };
        break;
      } catch {
        // continue
      }
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      machineId: res.machineId,
      data: parsed,
      error: parsed?.error || res.error || res.stderr.trim() || `VM execution failed (${res.exitCode})`,
    };
  }
  if (parsed && parsed.ok === false) {
    return {
      ok: false,
      machineId: res.machineId,
      data: parsed,
      error: parsed.error || 'VM sandbox operation returned an error.',
    };
  }
  return {
    ok: true,
    machineId: res.machineId,
    data: parsed,
  };
}

const VM_COMMON_HELPERS = `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const MAX_FILE_BYTES = ${MAX_FILE_BYTES};
const MAX_SESSION_BYTES = ${MAX_SESSION_BYTES};
const MAX_FILES = ${MAX_FILES_PER_SESSION};
const SESSION_TTL_MS = ${SESSION_TTL_MS};

function inferMime(p) {
  const ext = path.extname(p).toLowerCase();
  const textMap = {
    ".py": "text/x-python", ".js": "text/javascript", ".mjs": "text/javascript",
    ".ts": "text/typescript", ".tsx": "text/typescript", ".jsx": "text/javascript",
    ".json": "application/json", ".html": "text/html", ".htm": "text/html",
    ".css": "text/css", ".md": "text/markdown", ".txt": "text/plain",
    ".csv": "text/csv", ".svg": "image/svg+xml", ".yaml": "text/yaml",
    ".yml": "text/yaml", ".sh": "text/x-shellscript", ".log": "text/plain",
    ".xml": "application/xml", ".sql": "text/sql",
  };
  if (textMap[ext]) return { mimeType: textMap[ext], kind: "text" };
  const imgMap = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
  if (imgMap[ext]) return { mimeType: imgMap[ext], kind: "image" };
  const vidMap = { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo" };
  if (vidMap[ext]) return { mimeType: vidMap[ext], kind: "video" };
  const audMap = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac" };
  if (audMap[ext]) return { mimeType: audMap[ext], kind: "audio" };
  return { mimeType: "application/octet-stream", kind: "binary" };
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const walk = (d) => {
    for (const item of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.name === ".cortex-meta.json") continue;
      if (item.isSymbolicLink()) continue;
      const full = path.join(d, item.name);
      if (item.isDirectory()) {
        if (item.name === "__pycache__" || item.name === "node_modules" || item.name === ".git") continue;
        walk(full);
      } else if (item.isFile()) {
        const st = fs.statSync(full);
        const rel = path.relative(dir, full).replace(/\\\\/g, "/");
        const { mimeType, kind } = inferMime(rel);
        results.push({ path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() });
      }
    }
  };
  walk(dir);
  return results;
}

function resolveInside(dir, relPath) {
  const clean = String(relPath || "").replace(/\\\\/g, "/").trim();
  if (!clean || clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) throw new Error("Absolute paths are blocked inside sandbox.");
  const full = path.resolve(dir, clean);
  if (full !== dir && !full.startsWith(dir + "/")) throw new Error("Path traversal blocked.");
  return { full, rel: path.relative(dir, full).replace(/\\\\/g, "/") };
}

function ensureMeta(dir, sessionId, opts) {
  fs.mkdirSync(dir, { recursive: true });
  const metaPath = path.join(dir, ".cortex-meta.json");
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  let meta = {
    id: sessionId,
    label: (opts && opts.label) || ("Sandbox " + sessionId.slice(0, 8)),
    projectId: (opts && opts.projectId) || null,
    ownerUid: (opts && opts.ownerUid) || null,
    createdAt: now,
    updatedAt: now,
    expiresAt,
  };
  try {
    const existing = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    meta = {
      ...existing,
      updatedAt: now,
      expiresAt,
      ...(opts && opts.label ? { label: opts.label } : {}),
      ...(opts && opts.projectId ? { projectId: opts.projectId } : {}),
    };
  } catch {}
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
  return meta;
}
`;

export async function vmGetSandboxCapabilities(
  ownerUid?: string | null,
  forceRefresh = false,
): Promise<VmSandboxCapabilities> {
  const key = ownerUid || '__default__';
  const cached = vmCapsCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.checkedAt < 60_000) {
    return cached.data;
  }

  const rootDir = getVmUserSandboxRoot(ownerUid);
  const vmRes = await runVmNodeHelper<VmSandboxCapabilities>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const { spawnSync } = require("child_process");
const os = require("os");
function probe(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 3000 });
    if (r.error || r.status !== 0) return { available: false, version: null };
    const line = ((r.stdout || r.stderr || "").trim().split("\\n")[0] || "").trim();
    return { available: true, version: line || "installed" };
  } catch { return { available: false, version: null }; }
}
const py3 = probe("python3", ["--version"]);
const py = py3.available ? { available: true, version: py3.version, command: "python3" } : (() => {
  const p = probe("python", ["--version"]);
  return { available: p.available, version: p.version, command: p.available ? "python" : null };
})();
const ffm = probe("ffmpeg", ["-version"]);
const ffp = probe("ffprobe", ["-version"]);
let activeSessions = 0;
try {
  if (fs.existsSync(payload.rootDir)) {
    activeSessions = fs.readdirSync(payload.rootDir, { withFileTypes: true }).filter(d => d.isDirectory()).length;
  }
} catch {}
return {
  ok: true,
  available: true,
  executionTarget: "instabox_vm",
  platform: process.platform,
  arch: process.arch,
  python: py,
  node: { available: true, version: process.version },
  ffmpeg: ffm,
  ffprobe: ffp,
  mediaInspector: {
    available: true,
    mode: ffp.available ? "ffprobe" : "builtin_node_header_parser",
    supportedFormats: payload.supportedFormats,
  },
  limits: payload.limits,
  allowedCommands: payload.allowedCommands,
  activeSessions,
  isolationNote: "Executing on your connected InstaBox Cloud VM (" + os.hostname() + ") with strict per-user workspace confinement.",
};
`,
    {
      rootDir,
      supportedFormats: [...BUILTIN_INSPECTOR_FORMATS],
      limits: {
        maxFileBytes: MAX_FILE_BYTES,
        maxSessionBytes: MAX_SESSION_BYTES,
        maxFilesPerSession: MAX_FILES_PER_SESSION,
        defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
        maxTimeoutMs: MAX_TIMEOUT_MS,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      },
      allowedCommands: ALLOWED_COMMANDS,
    },
    15,
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to probe VM sandbox capabilities.');
  }

  const full: VmSandboxCapabilities = {
    ...vmRes.data,
    executionTarget: 'instabox_vm',
    machineId: vmRes.machineId,
  };
  vmCapsCache.set(key, { checkedAt: Date.now(), data: full });
  return full;
}

export async function vmListSandboxSessions(ownerUid?: string | null): Promise<SandboxSessionMeta[]> {
  const rootDir = getVmUserSandboxRoot(ownerUid);
  const vmRes = await runVmNodeHelper<{ sessions: SandboxSessionMeta[] }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
if (!fs.existsSync(payload.rootDir)) return { ok: true, sessions: [] };
const sessions = [];
for (const d of fs.readdirSync(payload.rootDir, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const metaPath = path.join(payload.rootDir, d.name, ".cortex-meta.json");
  try {
    sessions.push(JSON.parse(fs.readFileSync(metaPath, "utf8")));
  } catch {
    const st = fs.statSync(path.join(payload.rootDir, d.name));
    sessions.push({
      id: d.name,
      label: "Sandbox " + d.name.slice(0, 8),
      projectId: null,
      ownerUid: payload.ownerUid || null,
      createdAt: st.ctime.toISOString(),
      updatedAt: st.mtime.toISOString(),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    });
  }
}
sessions.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
return { ok: true, sessions };
`,
    { rootDir, ownerUid: ownerUid ?? null },
  );
  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to list VM sandbox sessions.');
  }
  return vmRes.data.sessions || [];
}

export async function vmEnsureSandboxSession(
  ownerUid: string | null,
  opts: { sessionId?: string; label?: string; projectId?: string | null } = {},
): Promise<SandboxSessionMeta> {
  const sessionId = assertSafeSessionId(opts.sessionId);
  const sessionDir = getVmSessionDir(ownerUid, sessionId);
  const vmRes = await runVmNodeHelper<{ session: SandboxSessionMeta }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const session = ensureMeta(payload.sessionDir, payload.sessionId, payload);
return { ok: true, session };
`,
    {
      sessionDir,
      sessionId,
      label: opts.label || null,
      projectId: opts.projectId ?? null,
      ownerUid: ownerUid ?? null,
    },
  );
  if (!vmRes.ok || !vmRes.data?.session) {
    throw new Error(vmRes.error || 'Failed to create VM sandbox session.');
  }
  return vmRes.data.session;
}

export async function vmDeleteSandboxSession(ownerUid: string | null, sessionId: string): Promise<boolean> {
  const sessionDir = getVmSessionDir(ownerUid, sessionId);
  const vmRes = await runVmNodeHelper<{ removed: boolean }>(
    ownerUid,
    `
const fs = require("fs");
if (!fs.existsSync(payload.sessionDir)) return { ok: true, removed: false };
fs.rmSync(payload.sessionDir, { recursive: true, force: true });
return { ok: true, removed: true };
`,
    { sessionDir },
  );
  if (!vmRes.ok) throw new Error(vmRes.error || 'Failed to delete VM sandbox session.');
  return Boolean(vmRes.data?.removed);
}

export async function vmListSandboxFiles(ownerUid: string | null, sessionId: string): Promise<SandboxFileInfo[]> {
  const sessionDir = getVmSessionDir(ownerUid, sessionId);
  const vmRes = await runVmNodeHelper<{ files: SandboxFileInfo[] }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
return { ok: true, files: listFiles(payload.sessionDir) };
`,
    { sessionDir, sessionId: assertSafeSessionId(sessionId), ownerUid: ownerUid ?? null },
  );
  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to list VM sandbox files.');
  }
  return vmRes.data.files || [];
}

export async function vmWriteSandboxFile(
  ownerUid: string | null,
  sessionId: string,
  relPath: string,
  input: { content?: string; base64?: string },
): Promise<{ file: SandboxFileInfo; files: SandboxFileInfo[] }> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const safeRel = assertSafeRelativePath(relPath);
  const buf =
    typeof input.base64 === 'string'
      ? Buffer.from(input.base64, 'base64')
      : Buffer.from(input.content ?? '', 'utf8');

  if (buf.length > MAX_FILE_BYTES) {
    throw new Error(`File "${relPath}" exceeds ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB limit.`);
  }

  const vmRes = await runVmNodeHelper<{ file: SandboxFileInfo; files: SandboxFileInfo[] }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
const existing = listFiles(payload.sessionDir);
const { full, rel } = resolveInside(payload.sessionDir, payload.safeRel);
const isUpdate = fs.existsSync(full);
if (!isUpdate && existing.length >= MAX_FILES) {
  throw new Error("Sandbox file limit (" + MAX_FILES + ") reached.");
}
const dataBuf = Buffer.from(payload.dataB64, "base64");
let totalBytes = dataBuf.length;
for (const f of existing) {
  if (f.path !== rel) totalBytes += f.size;
}
if (totalBytes > MAX_SESSION_BYTES) {
  throw new Error("Sandbox workspace storage limit (64 MB) exceeded.");
}
fs.mkdirSync(path.dirname(full), { recursive: true });
fs.writeFileSync(full, dataBuf);
const st = fs.statSync(full);
const { mimeType, kind } = inferMime(rel);
const file = { path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() };
return { ok: true, file, files: listFiles(payload.sessionDir) };
`,
    {
      sessionDir,
      sessionId: safeId,
      ownerUid: ownerUid ?? null,
      safeRel,
      dataB64: buf.toString('base64'),
    },
  );
  if (!vmRes.ok || !vmRes.data?.file) {
    throw new Error(vmRes.error || 'Failed to write file to VM sandbox.');
  }
  return vmRes.data;
}

export async function vmReadSandboxFile(
  ownerUid: string | null,
  sessionId: string,
  relPath: string,
  opts?: { asBase64?: boolean; maxBytes?: number },
): Promise<{
  file: SandboxFileInfo;
  encoding: 'utf8' | 'base64';
  content?: string;
  base64?: string;
  truncated: boolean;
}> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const safeRel = assertSafeRelativePath(relPath);
  const maxBytes = Math.min(opts?.maxBytes ?? 1_500_000, MAX_FILE_BYTES);

  const vmRes = await runVmNodeHelper<{
    file: SandboxFileInfo;
    encoding: 'utf8' | 'base64';
    dataB64: string;
    truncated: boolean;
  }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const { full, rel } = resolveInside(payload.sessionDir, payload.safeRel);
if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
  throw new Error("File not found in VM sandbox: " + payload.safeRel);
}
const st = fs.statSync(full);
const { mimeType, kind } = inferMime(rel);
const info = { path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() };
const fullBuf = fs.readFileSync(full);
const truncated = fullBuf.length > payload.maxBytes;
const slice = truncated ? fullBuf.subarray(0, payload.maxBytes) : fullBuf;
const wantBase64 = Boolean(payload.asBase64) || kind !== "text";
return {
  ok: true,
  file: info,
  encoding: wantBase64 ? "base64" : "utf8",
  dataB64: slice.toString("base64"),
  truncated,
};
`,
    { sessionDir, safeRel, asBase64: Boolean(opts?.asBase64), maxBytes },
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || `Failed to read "${relPath}" from VM sandbox.`);
  }
  const buf = Buffer.from(vmRes.data.dataB64 || '', 'base64');
  if (vmRes.data.encoding === 'base64') {
    return {
      file: vmRes.data.file,
      encoding: 'base64',
      base64: buf.toString('base64'),
      truncated: vmRes.data.truncated,
    };
  }
  return {
    file: vmRes.data.file,
    encoding: 'utf8',
    content: buf.toString('utf8'),
    truncated: vmRes.data.truncated,
  };
}

export async function vmReadSandboxFileBuffer(
  ownerUid: string | null,
  sessionId: string,
  relPath: string,
): Promise<{ info: SandboxFileInfo; buffer: Buffer }> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const safeRel = assertSafeRelativePath(relPath);
  const vmRes = await runVmNodeHelper<{ info: SandboxFileInfo; dataB64: string }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const { full, rel } = resolveInside(payload.sessionDir, payload.safeRel);
if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
  throw new Error("File not found in VM sandbox: " + payload.safeRel);
}
const st = fs.statSync(full);
const { mimeType, kind } = inferMime(rel);
const buf = fs.readFileSync(full);
if (buf.length > MAX_FILE_BYTES) throw new Error("File exceeds download size limit.");
return {
  ok: true,
  info: { path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() },
  dataB64: buf.toString("base64"),
};
`,
    { sessionDir, safeRel },
  );
  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to read binary file from VM sandbox.');
  }
  return { info: vmRes.data.info, buffer: Buffer.from(vmRes.data.dataB64 || '', 'base64') };
}

export async function vmDeleteSandboxFile(
  ownerUid: string | null,
  sessionId: string,
  relPath: string,
): Promise<{ removed: boolean; files: SandboxFileInfo[] }> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const safeRel = assertSafeRelativePath(relPath);
  const vmRes = await runVmNodeHelper<{ removed: boolean; files: SandboxFileInfo[] }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const { full } = resolveInside(payload.sessionDir, payload.safeRel);
let removed = false;
if (fs.existsSync(full)) {
  fs.unlinkSync(full);
  removed = true;
}
return { ok: true, removed, files: listFiles(payload.sessionDir) };
`,
    { sessionDir, safeRel },
  );
  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to delete VM sandbox file.');
  }
  return vmRes.data;
}

const VM_SPAWN_RUNNER = `
const { spawn } = require("child_process");
function runSpawned(cmd, args, cwd, displayCmd, timeoutMs) {
  const clamped = Math.max(500, Math.min(${MAX_TIMEOUT_MS}, timeoutMs || ${DEFAULT_TIMEOUT_MS}));
  const started = Date.now();
  return new Promise((resolve) => {
    const cleanEnv = {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      HOME: cwd,
      TMPDIR: cwd,
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONUNBUFFERED: "1",
      NODE_NO_WARNINGS: "1",
      LANG: "C.UTF-8",
    };
    const child = spawn(cmd, args, { cwd, env: cleanEnv, stdio: ["ignore", "pipe", "pipe"] });
    const outChunks = [];
    const errChunks = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;

    const push = (list, chunk) => {
      if (totalBytes >= ${MAX_OUTPUT_BYTES}) { truncated = true; return; }
      const rem = ${MAX_OUTPUT_BYTES} - totalBytes;
      const slice = chunk.length > rem ? chunk.subarray(0, rem) : chunk;
      list.push(slice);
      totalBytes += slice.length;
      if (chunk.length > rem) truncated = true;
    };

    child.stdout.on("data", (c) => push(outChunks, c));
    child.stderr.on("data", (c) => push(errChunks, c));

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch {}
    }, clamped);

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        command: displayCmd,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8") || err.message,
        exitCode: 1,
        timedOut,
        durationMs: Date.now() - started,
        truncated,
        artifacts: listFiles(cwd),
        error: err.message,
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: !timedOut && code === 0,
        command: displayCmd,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
        exitCode: code,
        timedOut,
        durationMs: Date.now() - started,
        truncated,
        artifacts: listFiles(cwd),
        ...(timedOut ? { error: "Execution timed out after " + clamped + "ms." } : {}),
      });
    });
  });
}
`;

export async function vmRunSandboxPython(
  ownerUid: string | null,
  sessionId: string,
  opts: { code?: string; scriptPath?: string; args?: string[]; timeoutMs?: number },
): Promise<SandboxExecResult> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const extraArgs = Array.isArray(opts.args)
    ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
    : [];

  if (!opts.scriptPath?.trim() && (!opts.code || !opts.code.trim())) {
    return {
      ok: false,
      command: 'python3',
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: 'Provide either "code" or "scriptPath".',
    };
  }

  const safeScript = opts.scriptPath?.trim() ? assertSafeRelativePath(opts.scriptPath.trim()) : null;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const vmRes = await runVmNodeHelper<SandboxExecResult>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
${VM_SPAWN_RUNNER}
const { spawnSync } = require("child_process");
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
let pyCmd = "python3";
try {
  const p = spawnSync("python3", ["--version"], { timeout: 2000 });
  if (p.error || p.status !== 0) pyCmd = "python";
} catch { pyCmd = "python"; }

let runArgs = [];
let display = "";
if (payload.safeScript) {
  const { full, rel } = resolveInside(payload.sessionDir, payload.safeScript);
  if (!fs.existsSync(full)) {
    return { ok: true, command: pyCmd + " " + payload.safeScript, stdout: "", stderr: "Script not found: " + payload.safeScript, exitCode: 1, timedOut: false, durationMs: 1, truncated: false, artifacts: listFiles(payload.sessionDir) };
  }
  runArgs = ["-I", rel, ...(payload.extraArgs || [])];
  display = pyCmd + " " + rel + (payload.extraArgs.length ? " " + payload.extraArgs.join(" ") : "");
} else {
  const scriptName = ".cortex_run.py";
  fs.writeFileSync(path.join(payload.sessionDir, scriptName), payload.code, "utf8");
  runArgs = [scriptName, ...(payload.extraArgs || [])];
  display = pyCmd + " (inline script, " + payload.code.split("\\n").length + " lines)";
}
const r = await runSpawned(pyCmd, runArgs, payload.sessionDir, display, payload.timeoutMs);
return { ok: true, result: r };
`,
    {
      sessionDir,
      sessionId: safeId,
      ownerUid: ownerUid ?? null,
      safeScript,
      code: opts.code || '',
      extraArgs,
      timeoutMs,
    },
    35,
  );

  if (!vmRes.ok) {
    throw new Error(vmRes.error || 'VM Python execution failed.');
  }
  const data = vmRes.data as unknown as { result?: SandboxExecResult } & SandboxExecResult;
  return data.result || data;
}

export async function vmRunSandboxNode(
  ownerUid: string | null,
  sessionId: string,
  opts: { code?: string; scriptPath?: string; args?: string[]; timeoutMs?: number },
): Promise<SandboxExecResult> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const extraArgs = Array.isArray(opts.args)
    ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
    : [];

  if (!opts.scriptPath?.trim() && (!opts.code || !opts.code.trim())) {
    return {
      ok: false,
      command: 'node',
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: 'Provide either "code" or "scriptPath".',
    };
  }

  const safeScript = opts.scriptPath?.trim() ? assertSafeRelativePath(opts.scriptPath.trim()) : null;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const vmRes = await runVmNodeHelper<{ result: SandboxExecResult }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
${VM_SPAWN_RUNNER}
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
let runArgs = [];
let display = "";
if (payload.safeScript) {
  const { full, rel } = resolveInside(payload.sessionDir, payload.safeScript);
  if (!fs.existsSync(full)) {
    return { ok: true, result: { ok: false, command: "node " + payload.safeScript, stdout: "", stderr: "Script not found: " + payload.safeScript, exitCode: 1, timedOut: false, durationMs: 1, truncated: false, artifacts: listFiles(payload.sessionDir) } };
  }
  runArgs = [rel, ...(payload.extraArgs || [])];
  display = "node " + rel + (payload.extraArgs.length ? " " + payload.extraArgs.join(" ") : "");
} else {
  const scriptName = ".cortex_run.mjs";
  fs.writeFileSync(path.join(payload.sessionDir, scriptName), payload.code, "utf8");
  runArgs = [scriptName, ...(payload.extraArgs || [])];
  display = "node (inline script, " + payload.code.split("\\n").length + " lines)";
}
const r = await runSpawned(process.execPath, runArgs, payload.sessionDir, display, payload.timeoutMs);
return { ok: true, result: r };
`,
    {
      sessionDir,
      sessionId: safeId,
      ownerUid: ownerUid ?? null,
      safeScript,
      code: opts.code || '',
      extraArgs,
      timeoutMs,
    },
    35,
  );

  if (!vmRes.ok || !vmRes.data?.result) {
    throw new Error(vmRes.error || 'VM Node execution failed.');
  }
  return vmRes.data.result;
}

export async function vmRunSandboxCommand(
  ownerUid: string | null,
  sessionId: string,
  rawCommand: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<SandboxExecResult> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return {
      ok: false,
      command: '',
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: 'Empty command.',
    };
  }
  if (/[;&|`$<>]/.test(trimmed)) {
    return {
      ok: false,
      command: trimmed,
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error:
        'Shell chaining/redirection operators (;, &, |, `, $, <, >) are blocked in the isolated sandbox. Run one command per call or use Python mode for complex pipelines.',
    };
  }

  let tokens: string[];
  try {
    tokens = tokenizeCommand(trimmed);
  } catch (err) {
    return {
      ok: false,
      command: trimmed,
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: err instanceof Error ? err.message : 'Invalid command syntax.',
    };
  }

  const cmd = tokens[0];
  const args = tokens.slice(1);
  if (!ALLOWED_SET.has(cmd)) {
    return {
      ok: false,
      command: trimmed,
      stdout: '',
      stderr: '',
      exitCode: 127,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: `Command "${cmd}" is not allowlisted in the sandbox. Allowed: ${ALLOWED_COMMANDS.slice().sort().join(', ')}`,
    };
  }

  try {
    assertSafeArgs(cmd, args, sessionDir);
  } catch (err) {
    return {
      ok: false,
      command: trimmed,
      stdout: '',
      stderr: '',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error: err instanceof Error ? err.message : 'Unsafe command argument.',
    };
  }

  const vmRes = await runVmNodeHelper<{ result: SandboxExecResult }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
${VM_SPAWN_RUNNER}
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
const bin = payload.cmd === "node" ? process.execPath : payload.cmd;
const r = await runSpawned(bin, payload.args, payload.sessionDir, payload.display, payload.timeoutMs);
return { ok: true, result: r };
`,
    {
      sessionDir,
      sessionId: safeId,
      ownerUid: ownerUid ?? null,
      cmd,
      args,
      display: trimmed,
      timeoutMs,
    },
    35,
  );

  if (!vmRes.ok || !vmRes.data?.result) {
    throw new Error(vmRes.error || 'VM command execution failed.');
  }
  return vmRes.data.result;
}

export async function vmAnalyzeSandboxMedia(
  ownerUid: string | null,
  sessionId: string,
  relPath: string,
  opts?: { extractFrame?: boolean; frameAtSeconds?: number },
): Promise<{
  ok: boolean;
  inspector: 'ffprobe' | 'builtin_node_header_parser' | 'node_text_stats' | 'basic_hash';
  file: SandboxFileInfo;
  metadata?: Record<string, unknown>;
  sha256: string;
  extractedFrame?: { path: string; size: number; dataUrl?: string };
  frameExtraction?: { available: boolean; reason?: string };
  pythonStats?: Record<string, unknown>;
  textStats?: Record<string, unknown>;
  files?: SandboxFileInfo[];
}> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const safeRel = assertSafeRelativePath(relPath);

  const vmRes = await runVmNodeHelper<{
    inspector: 'ffprobe' | 'builtin_node_header_parser' | 'node_text_stats' | 'basic_hash';
    file: SandboxFileInfo;
    sha256: string;
    metadata?: Record<string, unknown>;
    extractedFrame?: { path: string; size: number; dataUrl?: string };
    frameExtraction?: { available: boolean; reason?: string };
    pythonStats?: Record<string, unknown>;
    textPayloadB64?: string;
    headerSampleB64?: string;
    files: SandboxFileInfo[];
  }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
${VM_SPAWN_RUNNER}
const { spawnSync } = require("child_process");
const { full, rel } = resolveInside(payload.sessionDir, payload.safeRel);
if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
  throw new Error("File \\"" + payload.safeRel + "\\" not found in VM sandbox.");
}
const st = fs.statSync(full);
const { mimeType, kind } = inferMime(rel);
const file = { path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() };
const buf = fs.readFileSync(full);
const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

let metadata;
let inspector = "basic_hash";
let extractedFrame;
let frameExtraction;
let pythonStats;
let textPayloadB64;
let headerSampleB64;

const hasCmd = (c) => {
  try { const r = spawnSync(c, ["-version"], { timeout: 2000 }); return !r.error && r.status === 0; } catch { return false; }
};

if ((kind === "video" || kind === "audio" || kind === "image") && hasCmd("ffprobe")) {
  const probe = await runSpawned("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", rel], payload.sessionDir, "ffprobe " + rel, 8000);
  if (probe.ok && probe.stdout.trim()) {
    try { metadata = JSON.parse(probe.stdout); inspector = "ffprobe"; } catch { metadata = { raw: probe.stdout.slice(0, 2000) }; inspector = "ffprobe"; }
  }
}

if (!metadata && (kind === "video" || kind === "audio" || kind === "image" || kind === "binary")) {
  headerSampleB64 = buf.subarray(0, 262144).toString("base64");
}

if (kind === "video" && payload.extractFrame) {
  if (hasCmd("ffmpeg")) {
    const ts = Math.max(0, Number(payload.frameAtSeconds || 0));
    const frameName = path.basename(rel, path.extname(rel)) + "_frame_" + Math.round(ts) + "s.png";
    const ff = await runSpawned("ffmpeg", ["-y", "-ss", String(ts), "-i", rel, "-frames:v", "1", "-vf", "scale=640:-1", frameName], payload.sessionDir, "ffmpeg extract frame", 10000);
    const frameFull = path.join(payload.sessionDir, frameName);
    if (ff.ok && fs.existsSync(frameFull)) {
      const fBuf = fs.readFileSync(frameFull);
      extractedFrame = {
        path: frameName,
        size: fBuf.length,
        ...(fBuf.length <= 400000 ? { dataUrl: "data:image/png;base64," + fBuf.toString("base64") } : {}),
      };
      frameExtraction = { available: true };
    } else {
      frameExtraction = { available: true, reason: ff.error || ff.stderr.slice(0, 200) || "Frame extraction failed." };
    }
  } else {
    frameExtraction = { available: false, reason: "ffmpeg is not installed on the VM. Built-in binary header parser ran instead." };
  }
}

if (kind === "text") {
  textPayloadB64 = buf.subarray(0, 512000).toString("base64");
  if (hasCmd("python3")) {
    const pyCode = [
      "import json",
      "p = " + JSON.stringify(rel),
      "data = open(p, 'r', encoding='utf-8', errors='replace').read()",
      "out = {'lines': len(data.splitlines()), 'chars': len(data), 'words': len(data.split())}",
      "if p.lower().endswith('.json'):",
      "  try:",
      "    parsed = json.loads(data)",
      "    out['json_valid'] = True",
      "    out['json_type'] = type(parsed).__name__",
      "    out['json_keys'] = list(parsed.keys())[:30] if isinstance(parsed, dict) else len(parsed)",
      "  except Exception as e:",
      "    out['json_valid'] = False; out['json_error'] = str(e)",
      "print(json.dumps(out))",
    ].join("\\n");
    const pyScript = ".cortex_inspect.py";
    fs.writeFileSync(path.join(payload.sessionDir, pyScript), pyCode, "utf8");
    const pyRes = await runSpawned("python3", [pyScript], payload.sessionDir, "python3 analyze", 5000);
    if (pyRes.ok && pyRes.stdout.trim()) {
      try { pythonStats = JSON.parse(pyRes.stdout.trim()); } catch {}
    }
  }
}

return {
  ok: true,
  inspector,
  file,
  sha256,
  ...(metadata ? { metadata } : {}),
  ...(extractedFrame ? { extractedFrame } : {}),
  ...(frameExtraction ? { frameExtraction } : {}),
  ...(pythonStats ? { pythonStats } : {}),
  ...(textPayloadB64 ? { textPayloadB64 } : {}),
  ...(headerSampleB64 ? { headerSampleB64 } : {}),
  files: listFiles(payload.sessionDir),
};
`,
    {
      sessionDir,
      safeRel,
      extractFrame: Boolean(opts?.extractFrame),
      frameAtSeconds: opts?.frameAtSeconds ?? 0,
    },
    30,
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to analyze media on VM.');
  }

  let { inspector, metadata } = vmRes.data;
  let textStats: Record<string, unknown> | undefined;
  if (!metadata && vmRes.data.headerSampleB64) {
    const sampleBuf = Buffer.from(vmRes.data.headerSampleB64, 'base64');
    const parsed = inspectMediaBuffer(sampleBuf, vmRes.data.file.path);
    if (parsed) {
      metadata = parsed as unknown as Record<string, unknown>;
      inspector = 'builtin_node_header_parser';
    }
  }
  if (vmRes.data.textPayloadB64) {
    const txt = Buffer.from(vmRes.data.textPayloadB64, 'base64').toString('utf8');
    textStats = computeNodeTextStats(txt, vmRes.data.file.path) as unknown as Record<string, unknown>;
    if (inspector === 'basic_hash') inspector = 'node_text_stats';
  }

  return {
    ok: true,
    inspector,
    file: vmRes.data.file,
    sha256: vmRes.data.sha256,
    ...(metadata ? { metadata } : {}),
    ...(vmRes.data.extractedFrame ? { extractedFrame: vmRes.data.extractedFrame } : {}),
    ...(vmRes.data.frameExtraction ? { frameExtraction: vmRes.data.frameExtraction } : {}),
    ...(vmRes.data.pythonStats ? { pythonStats: vmRes.data.pythonStats } : {}),
    ...(textStats ? { textStats } : {}),
    files: vmRes.data.files,
  };
}

export async function vmAttachProjectToSandbox(
  ownerUid: string | null,
  sessionId: string,
  project: StoredDisposableProject,
): Promise<{ session: SandboxSessionMeta; filesWritten: SandboxFileInfo[] }> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);

  const filesToWrite: Array<{ rel: string; contentB64: string }> = [];
  for (const f of project.files) {
    if (!f.path || typeof f.content !== 'string') continue;
    try {
      const safeRel = assertSafeRelativePath(f.path);
      filesToWrite.push({ rel: safeRel, contentB64: b64(f.content) });
    } catch {
      // Skip unsafe paths
    }
  }
  if (project.html && !project.files.some((f) => /(^|\/)index\.html$/i.test(f.path))) {
    filesToWrite.push({ rel: 'index.html', contentB64: b64(project.html) });
  }

  const vmRes = await runVmNodeHelper<{ session: SandboxSessionMeta; filesWritten: SandboxFileInfo[] }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const session = ensureMeta(payload.sessionDir, payload.sessionId, {
  label: payload.label,
  projectId: payload.projectId,
  ownerUid: payload.ownerUid,
});
const written = [];
for (const entry of payload.filesToWrite) {
  const { full, rel } = resolveInside(payload.sessionDir, entry.rel);
  const buf = Buffer.from(entry.contentB64, "base64");
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
  const st = fs.statSync(full);
  const { mimeType, kind } = inferMime(rel);
  written.push({ path: rel, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() });
}
return { ok: true, session, filesWritten: written };
`,
    {
      sessionDir,
      sessionId: safeId,
      label: project.name,
      projectId: project.id,
      ownerUid: ownerUid ?? project.ownerUid ?? null,
      filesToWrite,
    },
    30,
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to attach project to VM sandbox.');
  }
  return vmRes.data;
}

export async function vmCollectSandboxFilesForProject(
  ownerUid: string | null,
  sessionId: string,
): Promise<{
  html: string;
  files: Array<{ path: string; content: string }>;
  skippedBinaryCount: number;
}> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);

  const vmRes = await runVmNodeHelper<{
    html: string;
    files: Array<{ path: string; content: string }>;
    skippedBinaryCount: number;
  }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const infos = listFiles(payload.sessionDir);
const files = [];
let html = "";
let skippedBinaryCount = 0;
for (const info of infos) {
  if (info.path.startsWith(".cortex_")) continue;
  const full = path.join(payload.sessionDir, info.path);
  if (info.kind === "text" && info.size <= 512000) {
    const content = fs.readFileSync(full, "utf8");
    files.push({ path: info.path, content });
    if (!html && /(^|\\/)index\\.html$/i.test(info.path)) html = content;
  } else if (info.kind === "image" && info.size <= 200000) {
    const b = fs.readFileSync(full).toString("base64");
    files.push({ path: info.path, content: "data:" + info.mimeType + ";base64," + b });
  } else {
    skippedBinaryCount += 1;
  }
}
return { ok: true, html, files, skippedBinaryCount };
`,
    { sessionDir },
    25,
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to collect files from VM sandbox.');
  }
  return vmRes.data;
}

export async function vmStartSandboxPreview(
  ownerUid: string | null,
  sessionId: string,
  opts: { command?: string; port?: number; baseUrl?: string; email?: string | null; name?: string | null } = {},
): Promise<{
  ok: boolean;
  id: string;
  sessionId: string;
  port: number;
  pid?: number;
  listening: boolean;
  status: string;
  command: string;
  token: string;
  previewPath: string;
  previewUrl: string;
  expiresAt: string;
  machineId?: string;
  setCookie?: string;
  error?: string;
}> {
  const safeId = assertSafeSessionId(sessionId);
  const sessionDir = getVmSessionDir(ownerUid, safeId);
  const slug = getUserWorkspaceSlug(ownerUid || 'anonymous-tester');
  const previewsRoot = `/data/cortex-workspaces/${slug}/sandbox-previews`;
  const previewId = `sbp_${crypto.randomBytes(5).toString('hex')}`;
  const requestedPort =
    typeof opts.port === 'number' && opts.port >= 3001 && opts.port <= 65000 && opts.port !== 31337
      ? Math.round(opts.port)
      : null;

  const fallbackStaticCmd = `node -e 'const http=require("http"),fs=require("fs"),path=require("path");const mime={".html":"text/html; charset=utf-8",".htm":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".jsx":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",".ico":"image/x-icon",".txt":"text/plain; charset=utf-8",".md":"text/markdown",".csv":"text/csv"};http.createServer((req,res)=>{let raw=(req.url||"/").split("?")[0].replace(/^\\/+/g,"");let rel=raw||"index.html";let full=path.resolve(process.cwd(),rel);if(!full.startsWith(process.cwd())){res.writeHead(403);return res.end("Forbidden");}if(fs.existsSync(full)&&fs.statSync(full).isDirectory()){full=path.join(full,"index.html");}if(!fs.existsSync(full)||fs.statSync(full).isDirectory()){const list=fs.readdirSync(process.cwd()).filter(n=>!n.startsWith("."));res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});return res.end("<!doctype html><html><body style=font-family:system-ui,sans-serif;padding:24px><h2>Cortex Sandbox Preview</h2><p>Files in sandbox:</p><ul>"+list.map(n=>"<li><a href=\\"/"+encodeURIComponent(n)+"\\">"+n+"</a></li>").join("")+"</ul></body></html>");}const ext=path.extname(full).toLowerCase();res.writeHead(200,{"Content-Type":mime[ext]||"application/octet-stream","Cache-Control":"no-store"});fs.createReadStream(full).pipe(res);}).listen(Number(process.env.PORT),"127.0.0.1")'`;

  const vmRes = await runVmNodeHelper<{
    id: string;
    port: number;
    pid?: number;
    listening: boolean;
    status: string;
    command: string;
  }>(
    ownerUid,
    `
${VM_COMMON_HELPERS}
const net = require("net");
const { spawn } = require("child_process");
ensureMeta(payload.sessionDir, payload.sessionId, { ownerUid: payload.ownerUid });
fs.mkdirSync(payload.previewsRoot, { recursive: true });

// Stop any stale preview for this sandbox session so port switches cleanly
try {
  for (const f of fs.readdirSync(payload.previewsRoot).filter(x => x.endsWith(".json"))) {
    const p = path.join(payload.previewsRoot, f);
    const old = JSON.parse(fs.readFileSync(p, "utf8"));
    if (old.sessionId === payload.sessionId && old.pid && old.status !== "stopped") {
      try { process.kill(-old.pid, "SIGTERM"); } catch {}
      try { process.kill(old.pid, "SIGTERM"); } catch {}
      old.status = "stopped";
      fs.writeFileSync(p, JSON.stringify(old, null, 2), "utf8");
    }
  }
} catch {}

const checkFree = (p) => new Promise((resolve) => {
  const srv = net.createServer();
  srv.once("error", () => resolve(false));
  srv.once("listening", () => srv.close(() => resolve(true)));
  srv.listen(p, "127.0.0.1");
});

let port = payload.requestedPort;
if (!port) {
  for (let cand = 4200; cand <= 4299; cand++) {
    if (await checkFree(cand)) { port = cand; break; }
  }
}
if (!port) throw new Error("No free loopback preview ports (4200-4299).");

let cmdToRun = payload.command;
if (!cmdToRun) {
  const pkgPath = path.join(payload.sessionDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg.scripts && pkg.scripts.dev) cmdToRun = "npm run dev -- --port " + port + " --host 127.0.0.1";
      else if (pkg.scripts && pkg.scripts.start) cmdToRun = "npm run start";
    } catch {}
  }
  if (!cmdToRun) {
    for (const pyEntry of ["app.py", "main.py", "server.py"]) {
      if (fs.existsSync(path.join(payload.sessionDir, pyEntry))) {
        const content = fs.readFileSync(path.join(payload.sessionDir, pyEntry), "utf8");
        if (/(flask|fastapi|uvicorn|http\\.server|aiohttp|tornado|listen|serve|PORT)/i.test(content)) {
          cmdToRun = "python3 " + pyEntry;
          break;
        }
      }
    }
  }
  if (!cmdToRun) {
    cmdToRun = payload.fallbackStaticCmd;
  }
}

const logPath = path.join(payload.previewsRoot, payload.previewId + ".log");
const outFd = fs.openSync(logPath, "a");
const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1" };
delete env.INSTABOX_API_KEY;
delete env.GITHUB_TOKEN;
delete env.VERCEL_TOKEN;

const child = spawn("bash", ["-lc", cmdToRun], {
  cwd: payload.sessionDir,
  env,
  detached: true,
  stdio: ["ignore", outFd, outFd],
});
fs.closeSync(outFd);
child.unref();

// Fast TCP readiness polling (20ms initial + 35ms interval) for instant preview launch
let listening = false;
await new Promise(r => setTimeout(r, 20));
for (let attempt = 0; attempt < 70; attempt++) {
  listening = await new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => { s.end(); resolve(true); });
    s.once("error", () => resolve(false));
  });
  if (listening) break;
  await new Promise(r => setTimeout(r, 35));
}

const meta = {
  id: payload.previewId,
  sessionId: payload.sessionId,
  port,
  pid: child.pid,
  command: cmdToRun.slice(0, 240),
  listening,
  status: listening ? "running" : "starting",
  startedAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(payload.previewsRoot, payload.previewId + ".json"), JSON.stringify(meta, null, 2), "utf8");
return { ok: true, ...meta };
`,
    {
      sessionDir,
      sessionId: safeId,
      ownerUid: ownerUid ?? null,
      previewsRoot,
      previewId,
      requestedPort,
      command: opts.command?.trim() || null,
      fallbackStaticCmd,
    },
    30,
  );

  if (!vmRes.ok || !vmRes.data) {
    throw new Error(vmRes.error || 'Failed to start sandbox preview on VM.');
  }

  const uid = ownerUid || 'anonymous-tester';
  const identity: StudioIdentity = {
    uid,
    email: opts.email ?? null,
    name: opts.name ?? null,
    userSlug: slug,
    authSource: ownerUid ? 'firebase' : 'bearer_owner',
  };
  const port = Number(vmRes.data.port);
  const tokenRec = issuePreviewAccessToken(identity, `sbx_${safeId}`, port, vmRes.machineId);
  const previewPath = `/api/studio/preview/${tokenRec.token}/`;
  const previewUrl = opts.baseUrl ? `${opts.baseUrl.replace(/\/+$/, '')}${previewPath}` : previewPath;
  const cfg = resolveInstaboxConfig(ownerUid);
  const setCookie = cfg.apiKey ? buildPreviewKeySetCookie(uid, cfg.apiKey) : undefined;

  return {
    ok: true,
    id: vmRes.data.id,
    sessionId: safeId,
    port,
    pid: vmRes.data.pid,
    listening: vmRes.data.listening,
    status: vmRes.data.status,
    command: vmRes.data.command,
    token: tokenRec.token,
    previewPath,
    previewUrl,
    expiresAt: new Date(tokenRec.expiresAt).toISOString(),
    machineId: vmRes.machineId,
    ...(setCookie ? { setCookie } : {}),
  };
}

export async function vmStopSandboxPreview(
  ownerUid: string | null,
  opts: { sessionId?: string; previewId?: string; token?: string },
): Promise<{ ok: boolean; stopped: string[]; machineId?: string }> {
  const uid = ownerUid || 'anonymous-tester';
  const slug = getUserWorkspaceSlug(uid);
  const previewsRoot = `/data/cortex-workspaces/${slug}/sandbox-previews`;
  if (opts.token) {
    revokePreviewAccessToken(opts.token, uid);
  }
  const safeSessionId = opts.sessionId ? assertSafeSessionId(opts.sessionId) : null;
  const safePreviewId = opts.previewId ? assertSafeSessionId(opts.previewId) : null;

  const vmRes = await runVmNodeHelper<{ stopped: string[] }>(
    ownerUid,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.previewsRoot)) return { ok: true, stopped: [] };
const stopped = [];
for (const f of fs.readdirSync(payload.previewsRoot).filter(x => x.endsWith(".json"))) {
  const p = path.join(payload.previewsRoot, f);
  try {
    const meta = JSON.parse(fs.readFileSync(p, "utf8"));
    if (payload.previewId && meta.id !== payload.previewId) continue;
    if (payload.sessionId && meta.sessionId !== payload.sessionId) continue;
    if (meta.pid && meta.status !== "stopped") {
      try { process.kill(-meta.pid, "SIGTERM"); } catch {}
      try { process.kill(meta.pid, "SIGTERM"); } catch {}
    }
    meta.status = "stopped";
    meta.stoppedAt = new Date().toISOString();
    fs.writeFileSync(p, JSON.stringify(meta, null, 2), "utf8");
    stopped.push(meta.id);
  } catch {}
}
return { ok: true, stopped };
`,
    { previewsRoot, sessionId: safeSessionId, previewId: safePreviewId },
    20,
  );

  if (!vmRes.ok) {
    throw new Error(vmRes.error || 'Failed to stop sandbox preview on VM.');
  }
  return { ok: true, stopped: vmRes.data?.stopped || [], machineId: vmRes.machineId };
}

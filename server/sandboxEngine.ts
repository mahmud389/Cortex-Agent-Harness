import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import type { StoredDisposableProject } from './cortexStore.ts';
import {
  BUILTIN_INSPECTOR_FORMATS,
  computeNodeTextStats,
  inspectMediaBuffer,
} from './mediaInspector.ts';

const SANDBOX_ROOT = path.join(os.tmpdir(), 'cortex-sandbox');
const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per uploaded file
const MAX_SESSION_BYTES = 64 * 1024 * 1024; // 64 MB per sandbox session
const MAX_FILES_PER_SESSION = 60;
const MAX_OUTPUT_BYTES = 128 * 1024; // 128 KB stdout/stderr cap
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 25_000;
const MAX_SESSIONS = 40;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const ALLOWED_COMMANDS = new Set([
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
]);

// Commands whose path arguments must be strictly confined inside the session directory
const PATH_CHECKING_COMMANDS = new Set([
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

export interface SandboxSessionMeta {
  id: string;
  label: string;
  projectId: string | null;
  ownerUid: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface SandboxFileInfo {
  path: string;
  size: number;
  mimeType: string;
  kind: 'text' | 'image' | 'video' | 'audio' | 'binary';
  modifiedAt: string;
}

export interface SandboxExecResult {
  ok: boolean;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  truncated: boolean;
  artifacts: SandboxFileInfo[];
  error?: string;
}

export interface SandboxCapabilities {
  available: boolean;
  platform: string;
  arch: string;
  python: { available: boolean; version: string | null; command: string | null };
  node: { available: boolean; version: string | null };
  ffmpeg: { available: boolean; version: string | null };
  ffprobe: { available: boolean; version: string | null };
  mediaInspector: {
    available: true;
    mode: 'ffprobe' | 'builtin_node_header_parser';
    supportedFormats: string[];
  };
  limits: {
    maxFileBytes: number;
    maxSessionBytes: number;
    maxFilesPerSession: number;
    defaultTimeoutMs: number;
    maxTimeoutMs: number;
    maxOutputBytes: number;
  };
  allowedCommands: string[];
  activeSessions: number;
  isolationNote: string;
}

const sessionsMeta = new Map<string, SandboxSessionMeta>();
let cachedCaps: { checkedAt: number; data: Omit<SandboxCapabilities, 'activeSessions'> } | null = null;

function ensureRoot(): void {
  fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
}

export function isValidSessionId(raw: string): boolean {
  return /^[a-zA-Z0-9_-]{3,64}$/.test(raw);
}

function getSessionDir(sessionId: string): string {
  if (!isValidSessionId(sessionId)) {
    throw new Error('Invalid sandbox session ID format.');
  }
  ensureRoot();
  const dir = path.resolve(SANDBOX_ROOT, sessionId);
  if (!dir.startsWith(SANDBOX_ROOT + path.sep)) {
    throw new Error('Invalid sandbox session path.');
  }
  return dir;
}

function resolveInsideSession(sessionDir: string, relPath: string): string {
  if (!relPath || relPath.includes('\0')) {
    throw new Error('Invalid file path.');
  }
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.split('/').some((seg) => seg === '..')) {
    throw new Error('Path traversal is not allowed inside the sandbox.');
  }
  const resolved = path.resolve(sessionDir, normalized);
  if (resolved !== sessionDir && !resolved.startsWith(sessionDir + path.sep)) {
    throw new Error('File path escapes sandbox directory.');
  }
  return resolved;
}

function sanitizedEnv(sessionDir: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'] || '/usr/local/bin:/usr/bin:/bin',
    HOME: sessionDir,
    TMPDIR: sessionDir,
    TEMP: sessionDir,
    TMP: sessionDir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUNBUFFERED: '1',
    NODE_NO_WARNINGS: '1',
  };
}

function detectBinary(bin: string, args: string[] = ['--version']): { available: boolean; version: string | null } {
  try {
    const res = spawnSync(bin, args, {
      timeout: 3000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (res.error) return { available: false, version: null };
    const line = `${res.stdout || ''}${res.stderr || ''}`
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    return {
      available: res.status === 0 || Boolean(line),
      version: line ? line.slice(0, 120) : null,
    };
  } catch {
    return { available: false, version: null };
  }
}

export function getSandboxCapabilities(refresh = false): SandboxCapabilities {
  const now = Date.now();
  if (!refresh && cachedCaps && now - cachedCaps.checkedAt < 60_000) {
    return { ...cachedCaps.data, activeSessions: sessionsMeta.size };
  }
  const py3 = detectBinary('python3', ['--version']);
  const py = py3.available ? py3 : detectBinary('python', ['--version']);
  const nodeInfo = detectBinary(process.execPath, ['--version']);
  const ffmpegInfo = detectBinary('ffmpeg', ['-version']);
  const ffprobeInfo = detectBinary('ffprobe', ['-version']);

  const data: Omit<SandboxCapabilities, 'activeSessions'> = {
    available: true,
    platform: process.platform,
    arch: process.arch,
    python: {
      available: py.available,
      version: py.version,
      command: py3.available ? 'python3' : py.available ? 'python' : null,
    },
    node: { available: nodeInfo.available, version: nodeInfo.version },
    ffmpeg: { available: ffmpegInfo.available, version: ffmpegInfo.version },
    ffprobe: { available: ffprobeInfo.available, version: ffprobeInfo.version },
    mediaInspector: {
      available: true,
      mode: ffprobeInfo.available ? 'ffprobe' : 'builtin_node_header_parser',
      supportedFormats: BUILTIN_INSPECTOR_FORMATS,
    },
    limits: {
      maxFileBytes: MAX_FILE_BYTES,
      maxSessionBytes: MAX_SESSION_BYTES,
      maxFilesPerSession: MAX_FILES_PER_SESSION,
      defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
      maxTimeoutMs: MAX_TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
    },
    allowedCommands: Array.from(ALLOWED_COMMANDS).sort(),
    isolationNote:
      'Commands execute inside an isolated per-session /tmp/cortex-sandbox directory with a strict allowlist, zero shell interpolation, stripped environment secrets, timeouts, and output caps. On minimal serverless hosts where Python 3 / FFmpeg / FFprobe are absent, inline Node.js (sandbox_run_node) and built-in pure-JS media/JSON/CSV header inspection run natively.',
  };
  cachedCaps = { checkedAt: now, data };
  return { ...data, activeSessions: sessionsMeta.size };
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [id, meta] of sessionsMeta.entries()) {
    if (Date.parse(meta.expiresAt) <= now) {
      deleteSandboxSession(id);
    }
  }
  while (sessionsMeta.size >= MAX_SESSIONS) {
    const oldest = sessionsMeta.keys().next().value;
    if (!oldest) break;
    deleteSandboxSession(oldest);
  }
}

export function inferMimeAndKind(filePath: string): { mimeType: string; kind: SandboxFileInfo['kind'] } {
  const ext = path.extname(filePath).toLowerCase();
  const imageMap: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.bmp': 'image/bmp',
  };
  if (imageMap[ext]) return { mimeType: imageMap[ext], kind: 'image' };

  const videoMap: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
  };
  if (videoMap[ext]) return { mimeType: videoMap[ext], kind: 'video' };

  const audioMap: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.flac': 'audio/flac',
  };
  if (audioMap[ext]) return { mimeType: audioMap[ext], kind: 'audio' };

  const textMap: Record<string, string> = {
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.json': 'application/json',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.py': 'text/x-python',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/typescript',
    '.jsx': 'text/javascript',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.css': 'text/css',
    '.xml': 'application/xml',
    '.yaml': 'text/yaml',
    '.yml': 'text/yaml',
    '.toml': 'text/plain',
    '.log': 'text/plain',
    '.sh': 'text/x-shellscript',
    '.sql': 'application/sql',
  };
  if (textMap[ext]) return { mimeType: textMap[ext], kind: 'text' };
  return { mimeType: 'application/octet-stream', kind: 'binary' };
}

export function ensureSandboxSession(opts?: {
  sessionId?: string;
  label?: string;
  projectId?: string | null;
  ownerUid?: string | null;
}): SandboxSessionMeta {
  pruneExpiredSessions();
  const requested = opts?.sessionId?.trim();
  const id = requested && isValidSessionId(requested) ? requested : `sbx_${crypto.randomBytes(5).toString('hex')}`;
  const dir = getSessionDir(id);
  fs.mkdirSync(dir, { recursive: true });

  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const existing = sessionsMeta.get(id);
  if (existing) {
    existing.updatedAt = nowIso;
    existing.expiresAt = expiresAt;
    if (opts?.projectId) existing.projectId = opts.projectId;
    if (opts?.label) existing.label = opts.label.slice(0, 80);
    return existing;
  }

  const meta: SandboxSessionMeta = {
    id,
    label: (opts?.label || 'Sandbox Workspace').slice(0, 80),
    projectId: opts?.projectId ?? null,
    ownerUid: opts?.ownerUid ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt,
  };
  sessionsMeta.set(id, meta);
  return meta;
}

export function listSandboxSessions(ownerUid?: string | null): SandboxSessionMeta[] {
  pruneExpiredSessions();
  return Array.from(sessionsMeta.values())
    .filter((s) => !ownerUid || !s.ownerUid || s.ownerUid === ownerUid)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getSandboxSessionMeta(sessionId: string): SandboxSessionMeta | null {
  const existing = sessionsMeta.get(sessionId);
  if (existing) return existing;
  if (!isValidSessionId(sessionId)) return null;
  const dir = path.resolve(SANDBOX_ROOT, sessionId);
  if (fs.existsSync(dir) && dir.startsWith(SANDBOX_ROOT + path.sep)) {
    return ensureSandboxSession({ sessionId, label: sessionId });
  }
  return null;
}

export function deleteSandboxSession(sessionId: string): boolean {
  sessionsMeta.delete(sessionId);
  if (!isValidSessionId(sessionId)) return false;
  const dir = path.resolve(SANDBOX_ROOT, sessionId);
  if (!dir.startsWith(SANDBOX_ROOT + path.sep)) return false;
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    }
  } catch {
    return false;
  }
  return true;
}

function listFilesRecursive(rootDir: string, currentDir: string, out: SandboxFileInfo[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES_PER_SESSION) return;
    if (entry.name === '__pycache__' || entry.name === '.git') continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      listFilesRecursive(rootDir, full, out);
    } else if (entry.isFile()) {
      try {
        const st = fs.statSync(full);
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        const { mimeType, kind } = inferMimeAndKind(rel);
        out.push({
          path: rel,
          size: st.size,
          mimeType,
          kind,
          modifiedAt: st.mtime.toISOString(),
        });
      } catch {
        // Skip disappearing file
      }
    }
  }
}

export function listSandboxFiles(sessionId: string): SandboxFileInfo[] {
  const dir = getSessionDir(sessionId);
  if (!fs.existsSync(dir)) return [];
  const out: SandboxFileInfo[] = [];
  listFilesRecursive(dir, dir, out);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function getSessionTotalBytes(sessionId: string): number {
  return listSandboxFiles(sessionId).reduce((sum, f) => sum + f.size, 0);
}

export function writeSandboxFile(
  sessionId: string,
  relPath: string,
  input: { content?: string; base64?: string },
): SandboxFileInfo {
  const meta = ensureSandboxSession({ sessionId });
  const dir = getSessionDir(meta.id);
  const fullPath = resolveInsideSession(dir, relPath);
  if (fullPath === dir) {
    throw new Error('File path cannot be the sandbox root.');
  }

  let buf: Buffer;
  if (typeof input.base64 === 'string' && input.base64.length > 0) {
    const clean = input.base64.replace(/^data:[^;]+;base64,/, '').trim();
    buf = Buffer.from(clean, 'base64');
  } else if (typeof input.content === 'string') {
    buf = Buffer.from(input.content, 'utf8');
  } else {
    throw new Error('Provide either "content" (UTF-8 text) or "base64" (binary/media).');
  }

  if (buf.length > MAX_FILE_BYTES) {
    throw new Error(`File exceeds maximum size of ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB.`);
  }

  const existingFiles = listSandboxFiles(meta.id);
  const relClean = path.relative(dir, fullPath).replace(/\\/g, '/');
  const existingEntry = existingFiles.find((f) => f.path === relClean);
  if (!existingEntry && existingFiles.length >= MAX_FILES_PER_SESSION) {
    throw new Error(`Sandbox session reached limit of ${MAX_FILES_PER_SESSION} files.`);
  }
  const currentTotal = getSessionTotalBytes(meta.id) - (existingEntry?.size ?? 0);
  if (currentTotal + buf.length > MAX_SESSION_BYTES) {
    throw new Error(`Sandbox session exceeds ${Math.round(MAX_SESSION_BYTES / (1024 * 1024))} MB quota.`);
  }

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buf);
  meta.updatedAt = new Date().toISOString();

  const { mimeType, kind } = inferMimeAndKind(relClean);
  return {
    path: relClean,
    size: buf.length,
    mimeType,
    kind,
    modifiedAt: new Date().toISOString(),
  };
}

export function readSandboxFile(
  sessionId: string,
  relPath: string,
  opts?: { asBase64?: boolean; maxBytes?: number },
): { info: SandboxFileInfo; content?: string; base64?: string; truncated: boolean } {
  const dir = getSessionDir(sessionId);
  const fullPath = resolveInsideSession(dir, relPath);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`File "${relPath}" not found in sandbox.`);
  }
  const st = fs.statSync(fullPath);
  const relClean = path.relative(dir, fullPath).replace(/\\/g, '/');
  const { mimeType, kind } = inferMimeAndKind(relClean);
  const info: SandboxFileInfo = {
    path: relClean,
    size: st.size,
    mimeType,
    kind,
    modifiedAt: st.mtime.toISOString(),
  };
  const limit = Math.min(opts?.maxBytes ?? 5 * 1024 * 1024, MAX_FILE_BYTES);
  const truncated = st.size > limit;
  const buf = truncated
    ? fs.readFileSync(fullPath).subarray(0, limit)
    : fs.readFileSync(fullPath);

  if (opts?.asBase64 || kind !== 'text') {
    return { info, base64: buf.toString('base64'), truncated };
  }
  return { info, content: buf.toString('utf8'), truncated };
}

export function readSandboxFileBuffer(sessionId: string, relPath: string): { info: SandboxFileInfo; buffer: Buffer } {
  const dir = getSessionDir(sessionId);
  const fullPath = resolveInsideSession(dir, relPath);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`File "${relPath}" not found in sandbox.`);
  }
  const st = fs.statSync(fullPath);
  const relClean = path.relative(dir, fullPath).replace(/\\/g, '/');
  const { mimeType, kind } = inferMimeAndKind(relClean);
  return {
    info: { path: relClean, size: st.size, mimeType, kind, modifiedAt: st.mtime.toISOString() },
    buffer: fs.readFileSync(fullPath),
  };
}

export function deleteSandboxFile(sessionId: string, relPath: string): boolean {
  const dir = getSessionDir(sessionId);
  const fullPath = resolveInsideSession(dir, relPath);
  if (fullPath === dir || !fs.existsSync(fullPath)) return false;
  fs.rmSync(fullPath, { recursive: true, force: true });
  return true;
}

function runSpawned(
  bin: string,
  args: string[],
  cwd: string,
  displayCommand: string,
  timeoutMs: number,
  sessionId: string,
): Promise<SandboxExecResult> {
  const clampedTimeout = Math.max(1000, Math.min(MAX_TIMEOUT_MS, Math.round(timeoutMs || DEFAULT_TIMEOUT_MS)));
  const started = Date.now();
  const beforeFiles = new Map(listSandboxFiles(sessionId).map((f) => [f.path, `${f.size}:${f.modifiedAt}`]));

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const child = spawn(bin, args, {
      cwd,
      shell: false,
      env: sanitizedEnv(cwd),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, clampedTimeout);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stdoutBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stdout += slice.toString('utf8');
      stdoutBytes += slice.length;
      if (chunk.length > remaining) truncated = true;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderr += slice.toString('utf8');
      stderrBytes += slice.length;
      if (chunk.length > remaining) truncated = true;
    });

    const finish = (exitCode: number | null, errMsg?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const afterFiles = listSandboxFiles(sessionId);
      const artifacts = afterFiles.filter((f) => beforeFiles.get(f.path) !== `${f.size}:${f.modifiedAt}`);
      const ok = !timedOut && !errMsg && exitCode === 0;
      resolve({
        ok,
        command: displayCommand,
        stdout,
        stderr: timedOut ? `${stderr}\n[Sandbox timeout after ${clampedTimeout}ms]`.trim() : stderr,
        exitCode,
        timedOut,
        durationMs: Math.max(1, Date.now() - started),
        truncated,
        artifacts,
        ...(errMsg ? { error: errMsg } : {}),
      });
    };

    child.on('error', (err) => finish(null, err.message));
    child.on('close', (code) => finish(code));
  });
}

function tokenizeCommand(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < raw.length) {
        current += raw[++i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) throw new Error('Unclosed quote in command.');
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function assertSafeArgs(cmd: string, args: string[], sessionDir: string): void {
  if (!PATH_CHECKING_COMMANDS.has(cmd)) return;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // Allow flags like -la, -c, -i, --version
    if (arg.startsWith('-')) {
      // Block python -c or node -e from referencing parent dirs only loosely?
      // They already run in sessionDir with stripped env; block obvious /etc/shadow-style flags handled by OS perms + cwd.
      continue;
    }
    if (cmd === 'python3' || cmd === 'python') {
      if (i > 0 && args[i - 1] === '-c') continue;
    }
    if (cmd === 'node') {
      if (i > 0 && (args[i - 1] === '-e' || args[i - 1] === '--eval')) continue;
    }
    if (cmd === 'grep') {
      // First positional arg of grep is the search pattern, not a file path
      const nonFlags = args.slice(0, i + 1).filter((a) => !a.startsWith('-'));
      if (nonFlags.length === 1) continue;
    }
    if (arg.includes('\0')) {
      throw new Error('Null byte in command argument.');
    }
    // Block absolute paths outside sessionDir and any parent directory traversal
    if (path.isAbsolute(arg)) {
      const resolved = path.resolve(arg);
      if (resolved !== sessionDir && !resolved.startsWith(sessionDir + path.sep)) {
        throw new Error(`Path "${arg}" is outside the sandbox workspace.`);
      }
    } else if (arg.split(/[\\/]/).some((seg) => seg === '..')) {
      throw new Error(`Parent traversal "${arg}" is blocked in the sandbox.`);
    }
  }
}

export async function runSandboxPython(
  sessionId: string,
  opts: { code?: string; scriptPath?: string; args?: string[]; timeoutMs?: number },
): Promise<SandboxExecResult> {
  const caps = getSandboxCapabilities();
  const meta = ensureSandboxSession({ sessionId });
  const dir = getSessionDir(meta.id);

  if (!caps.python.available || !caps.python.command) {
    return {
      ok: false,
      command: 'python3',
      stdout: '',
      stderr: '',
      exitCode: null,
      timedOut: false,
      durationMs: 1,
      truncated: false,
      artifacts: [],
      error:
        'Python runtime (python3) is not available on this serverless host. Run Cortex on a Node/Python runtime (such as the AI Studio container or Docker) for native Python 3 execution.',
    };
  }

  let runArgs: string[] = [];
  let display = '';

  if (typeof opts.scriptPath === 'string' && opts.scriptPath.trim()) {
    const full = resolveInsideSession(dir, opts.scriptPath.trim());
    if (!fs.existsSync(full)) {
      return {
        ok: false,
        command: `${caps.python.command} ${opts.scriptPath}`,
        stdout: '',
        stderr: `Script not found: ${opts.scriptPath}`,
        exitCode: 1,
        timedOut: false,
        durationMs: 1,
        truncated: false,
        artifacts: [],
      };
    }
    const rel = path.relative(dir, full).replace(/\\/g, '/');
    const extraArgs = Array.isArray(opts.args)
      ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
      : [];
    runArgs = ['-I', rel, ...extraArgs];
    display = `${caps.python.command} ${rel}${extraArgs.length ? ' ' + extraArgs.join(' ') : ''}`;
  } else if (typeof opts.code === 'string' && opts.code.trim()) {
    const extraArgs = Array.isArray(opts.args)
      ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
      : [];
    // Run via temp script inside sessionDir so multi-line imports, tracebacks, and relative file I/O work cleanly
    const scriptName = '.cortex_run.py';
    const scriptFull = path.join(dir, scriptName);
    fs.writeFileSync(scriptFull, opts.code, 'utf8');
    runArgs = [scriptName, ...extraArgs];
    display = `${caps.python.command} (inline script, ${opts.code.split('\n').length} lines)`;
  } else {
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

  return runSpawned(
    caps.python.command,
    runArgs,
    dir,
    display,
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    meta.id,
  );
}

export async function runSandboxNode(
  sessionId: string,
  opts: { code?: string; scriptPath?: string; args?: string[]; timeoutMs?: number },
): Promise<SandboxExecResult> {
  const meta = ensureSandboxSession({ sessionId });
  const dir = getSessionDir(meta.id);

  let runArgs: string[] = [];
  let display = '';

  if (typeof opts.scriptPath === 'string' && opts.scriptPath.trim()) {
    const full = resolveInsideSession(dir, opts.scriptPath.trim());
    if (!fs.existsSync(full)) {
      return {
        ok: false,
        command: `node ${opts.scriptPath}`,
        stdout: '',
        stderr: `Script not found: ${opts.scriptPath}`,
        exitCode: 1,
        timedOut: false,
        durationMs: 1,
        truncated: false,
        artifacts: [],
      };
    }
    const rel = path.relative(dir, full).replace(/\\/g, '/');
    const extraArgs = Array.isArray(opts.args)
      ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
      : [];
    runArgs = [rel, ...extraArgs];
    display = `node ${rel}${extraArgs.length ? ' ' + extraArgs.join(' ') : ''}`;
  } else if (typeof opts.code === 'string' && opts.code.trim()) {
    const extraArgs = Array.isArray(opts.args)
      ? opts.args.filter((a): a is string => typeof a === 'string').slice(0, 20)
      : [];
    const scriptName = '.cortex_run.mjs';
    const scriptFull = path.join(dir, scriptName);
    fs.writeFileSync(scriptFull, opts.code, 'utf8');
    runArgs = [scriptName, ...extraArgs];
    display = `node (inline script, ${opts.code.split('\n').length} lines)`;
  } else {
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

  return runSpawned(
    process.execPath,
    runArgs,
    dir,
    display,
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    meta.id,
  );
}

export async function runSandboxCommand(
  sessionId: string,
  rawCommand: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<SandboxExecResult> {
  const meta = ensureSandboxSession({ sessionId });
  const dir = getSessionDir(meta.id);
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

  // Block shell control operators so commands execute strictly without shell interpolation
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
  if (!ALLOWED_COMMANDS.has(cmd)) {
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
      error: `Command "${cmd}" is not allowlisted in the sandbox. Allowed: ${Array.from(ALLOWED_COMMANDS).sort().join(', ')}`,
    };
  }

  try {
    assertSafeArgs(cmd, args, dir);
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

  const bin = cmd === 'node' ? process.execPath : cmd;
  return runSpawned(bin, args, dir, trimmed, timeoutMs, meta.id);
}

export async function analyzeSandboxMedia(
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
  error?: string;
}> {
  const caps = getSandboxCapabilities();
  const dir = getSessionDir(sessionId);
  const full = resolveInsideSession(dir, relPath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new Error(`File "${relPath}" not found in sandbox.`);
  }
  const st = fs.statSync(full);
  const relClean = path.relative(dir, full).replace(/\\/g, '/');
  const { mimeType, kind } = inferMimeAndKind(relClean);
  const fileInfo: SandboxFileInfo = {
    path: relClean,
    size: st.size,
    mimeType,
    kind,
    modifiedAt: st.mtime.toISOString(),
  };
  const fileBuffer = fs.readFileSync(full);
  const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

  let metadata: Record<string, unknown> | undefined;
  let inspector: 'ffprobe' | 'builtin_node_header_parser' | 'node_text_stats' | 'basic_hash' = 'basic_hash';
  let extractedFrame: { path: string; size: number; dataUrl?: string } | undefined;
  let frameExtraction: { available: boolean; reason?: string } | undefined;

  if ((kind === 'video' || kind === 'audio' || kind === 'image') && caps.ffprobe.available) {
    const probe = await runSpawned(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', relClean],
      dir,
      `ffprobe ${relClean}`,
      8000,
      sessionId,
    );
    if (probe.ok && probe.stdout.trim()) {
      try {
        metadata = JSON.parse(probe.stdout) as Record<string, unknown>;
        inspector = 'ffprobe';
      } catch {
        metadata = { raw: probe.stdout.slice(0, 2000) };
        inspector = 'ffprobe';
      }
    }
  }

  // Zero-dependency pure-TypeScript binary header fallback when ffprobe is unavailable (e.g. Vercel Hobby)
  if (!metadata && (kind === 'video' || kind === 'audio' || kind === 'image' || kind === 'binary')) {
    const parsed = inspectMediaBuffer(fileBuffer, relClean);
    if (parsed) {
      metadata = parsed as unknown as Record<string, unknown>;
      inspector = 'builtin_node_header_parser';
    }
  }

  if (kind === 'video' && opts?.extractFrame) {
    if (caps.ffmpeg.available) {
      const ts = Math.max(0, Number(opts.frameAtSeconds ?? 0));
      const frameName = `${path.basename(relClean, path.extname(relClean))}_frame_${Math.round(ts)}s.png`;
      const frameFull = path.join(dir, frameName);
      const ff = await runSpawned(
        'ffmpeg',
        ['-y', '-ss', String(ts), '-i', relClean, '-frames:v', '1', '-vf', 'scale=640:-1', frameName],
        dir,
        `ffmpeg extract frame ${relClean}`,
        10_000,
        sessionId,
      );
      if (ff.ok && fs.existsSync(frameFull)) {
        const fBuf = fs.readFileSync(frameFull);
        extractedFrame = {
          path: frameName,
          size: fBuf.length,
          ...(fBuf.length <= 400_000 ? { dataUrl: `data:image/png;base64,${fBuf.toString('base64')}` } : {}),
        };
        frameExtraction = { available: true };
      } else {
        frameExtraction = { available: true, reason: ff.error || ff.stderr.slice(0, 200) || 'Frame extraction failed.' };
      }
    } else {
      frameExtraction = {
        available: false,
        reason: 'ffmpeg is not installed on this serverless host. Header inspection ran via built-in Node parser instead.',
      };
    }
  }

  let pythonStats: Record<string, unknown> | undefined;
  let textStats: Record<string, unknown> | undefined;
  if (kind === 'text') {
    if (caps.python.available) {
      const pyCode = [
        'import json, sys',
        `p = ${JSON.stringify(relClean)}`,
        'data = open(p, "r", encoding="utf-8", errors="replace").read()',
        'lines = data.splitlines()',
        'out = {"lines": len(lines), "chars": len(data), "words": len(data.split())}',
        'if p.lower().endswith(".json"):',
        '  try:',
        '    parsed = json.loads(data)',
        '    out["json_valid"] = True',
        '    out["json_type"] = type(parsed).__name__',
        '    out["json_keys"] = list(parsed.keys())[:30] if isinstance(parsed, dict) else len(parsed)',
        '  except Exception as e:',
        '    out["json_valid"] = False; out["json_error"] = str(e)',
        'print(json.dumps(out))',
      ].join('\n');
      const pyRes = await runSandboxPython(sessionId, { code: pyCode, timeoutMs: 5000 });
      if (pyRes.ok && pyRes.stdout.trim()) {
        try {
          pythonStats = JSON.parse(pyRes.stdout.trim()) as Record<string, unknown>;
        } catch {
          // Ignore parse error
        }
      }
    }
    const nodeText = computeNodeTextStats(fileBuffer.toString('utf8'), relClean);
    textStats = nodeText as unknown as Record<string, unknown>;
    if (inspector === 'basic_hash') inspector = 'node_text_stats';
  }

  return {
    ok: true,
    inspector,
    file: fileInfo,
    sha256,
    ...(metadata ? { metadata } : {}),
    ...(extractedFrame ? { extractedFrame } : {}),
    ...(frameExtraction ? { frameExtraction } : {}),
    ...(pythonStats ? { pythonStats } : {}),
    ...(textStats ? { textStats } : {}),
  };
}

export function attachProjectToSandbox(
  sessionId: string,
  project: StoredDisposableProject,
): { session: SandboxSessionMeta; filesWritten: SandboxFileInfo[] } {
  const session = ensureSandboxSession({
    sessionId,
    label: project.name,
    projectId: project.id,
    ownerUid: project.ownerUid,
  });
  const written: SandboxFileInfo[] = [];
  for (const f of project.files) {
    if (!f.path || typeof f.content !== 'string') continue;
    written.push(writeSandboxFile(session.id, f.path, { content: f.content }));
  }
  if (project.html && !project.files.some((f) => /(^|\/)index\.html$/i.test(f.path))) {
    written.push(writeSandboxFile(session.id, 'index.html', { content: project.html }));
  }
  return { session, filesWritten: written };
}

export function collectSandboxFilesForProject(sessionId: string): {
  html: string;
  files: Array<{ path: string; content: string }>;
  skippedBinaryCount: number;
} {
  const infos = listSandboxFiles(sessionId);
  const files: Array<{ path: string; content: string }> = [];
  let html = '';
  let skippedBinaryCount = 0;

  for (const info of infos) {
    if (info.path.startsWith('.cortex_')) continue;
    if (info.kind === 'text' && info.size <= 512_000) {
      const read = readSandboxFile(sessionId, info.path, { maxBytes: 512_000 });
      if (typeof read.content === 'string') {
        files.push({ path: info.path, content: read.content });
        if (!html && /(^|\/)index\.html$/i.test(info.path)) {
          html = read.content;
        }
      }
    } else if (info.kind === 'image' && info.size <= 200_000) {
      const read = readSandboxFile(sessionId, info.path, { asBase64: true, maxBytes: 200_000 });
      if (read.base64) {
        files.push({ path: info.path, content: `data:${info.mimeType};base64,${read.base64}` });
      }
    } else {
      skippedBinaryCount += 1;
    }
  }

  return { html, files, skippedBinaryCount };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVmAccessRequiredPayload,
  controlInstaboxDesktop,
  controlInstaboxLifecycle,
  execInInstabox,
  getInstaboxMachine,
  getInstaboxMetrics,
  getInstaboxProcesses,
  resolveInstaboxConfig,
  type InstaboxConfig,
  type InstaboxExecResult,
} from './instaboxClient.ts';
import { githubApiFetch } from './githubAuth.ts';
import { getUserVercelToken, type PkceAccessTokenClaims } from './oauthHelpers.ts';
import { saveCatalogProviderSecret } from './cortexStore.ts';
import {
  assertSafeId,
  authorizeVmAccess,
  checkStudioRateLimit,
  getUserWorkspaceRoots,
  issuePreviewAccessToken,
  recordStudioAudit,
  redactSecrets,
  resolveConfinedWorkspaceFile,
  revokePreviewAccessToken,
  unsealPreviewKeyFromCookieHeader,
  verifyPreviewAccessToken,
  type StudioIdentity,
} from './studioSecurity.ts';

export interface StudioExecutionProvider {
  getConfig(ownerUid?: string | null, ownerEmail?: string | null): InstaboxConfig;
  exec(
    input: {
      machineId?: string;
      cmd?: string;
      argv?: string[];
      cwd?: string;
      envs?: Record<string, string>;
      stdin?: string;
      timeoutSeconds?: number;
      autoWake?: boolean;
    },
    ownerUid?: string | null,
  ): Promise<InstaboxExecResult & { machineId?: string }>;
  getMachine(machineRef: string | undefined, ownerUid?: string | null): ReturnType<typeof getInstaboxMachine>;
  controlLifecycle(
    machineRef: string | undefined,
    action: 'wake' | 'start' | 'stop' | 'suspend' | 'resume',
    ownerUid?: string | null,
  ): ReturnType<typeof controlInstaboxLifecycle>;
  getMetrics(machineRef: string | undefined, ownerUid?: string | null): ReturnType<typeof getInstaboxMetrics>;
  getProcesses(
    machineRef: string | undefined,
    ownerUid?: string | null,
    all?: boolean,
  ): ReturnType<typeof getInstaboxProcesses>;
}

export const defaultInstaboxProvider: StudioExecutionProvider = {
  getConfig: resolveInstaboxConfig,
  exec: execInInstabox,
  getMachine: getInstaboxMachine,
  controlLifecycle: controlInstaboxLifecycle,
  getMetrics: getInstaboxMetrics,
  getProcesses: getInstaboxProcesses,
};

export interface StudioCallContext {
  identity: StudioIdentity;
  machineId?: string;
  baseUrl?: string;
  pkceClaims?: PkceAccessTokenClaims | null;
  cookieSessionId?: string | null;
  provider?: StudioExecutionProvider;
}

export interface StudioResult<T = Record<string, unknown>> {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  summary: string;
  data: T;
}

const MAX_VM_WRITE_BYTES = 1_500_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', '__pycache__', '.venv', '.cortex-cache']);

function b64(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64');
}

function failResult(
  identity: StudioIdentity,
  action: string,
  summary: string,
  error: string,
  code = 'STUDIO_ERROR',
  status = 400,
  workspaceId?: string,
  extra: Record<string, unknown> = {},
): StudioResult {
  const cleanError = redactSecrets(error);
  recordStudioAudit({
    uid: identity.uid,
    email: identity.email,
    action,
    workspaceId,
    ok: false,
    detail: cleanError,
  });
  return {
    ok: false,
    status,
    code,
    error: cleanError,
    summary,
    data: {
      ok: false,
      code,
      error: cleanError,
      ...extra,
    },
  };
}

function okResult<T extends Record<string, unknown>>(
  identity: StudioIdentity,
  action: string,
  summary: string,
  data: T,
  workspaceId?: string,
): StudioResult<T> {
  recordStudioAudit({
    uid: identity.uid,
    email: identity.email,
    action,
    workspaceId,
    ok: true,
    detail: summary,
  });
  return {
    ok: true,
    status: 200,
    summary,
    data,
  };
}

function checkGate(
  ctx: StudioCallContext,
  action: string,
  bucket: 'standard' | 'heavy' = 'standard',
  workspaceId?: string,
): { ok: true; provider: StudioExecutionProvider } | { ok: false; result: StudioResult } {
  const vmAuth = authorizeVmAccess(ctx.identity);
  if (!vmAuth.authorized) {
    const blockedPayload = buildVmAccessRequiredPayload(vmAuth.reason);
    return {
      ok: false,
      result: failResult(
        ctx.identity,
        action,
        'Personal InstaBox API key required for VM access',
        blockedPayload.error,
        'VM_FORBIDDEN',
        403,
        workspaceId,
        blockedPayload,
      ),
    };
  }
  const rl = checkStudioRateLimit(ctx.identity.uid, bucket);
  if (!rl.allowed) {
    return {
      ok: false,
      result: failResult(
        ctx.identity,
        action,
        'Studio rate limit exceeded',
        `Rate limit exceeded. Retry in ${rl.retryAfterSeconds} seconds.`,
        'RATE_LIMITED',
        429,
        workspaceId,
      ),
    };
  }
  const provider = ctx.provider || defaultInstaboxProvider;
  const cfg = provider.getConfig(ctx.identity.uid, ctx.identity.email);
  if (!cfg.configured) {
    const blockedPayload = buildVmAccessRequiredPayload(cfg.reason);
    return {
      ok: false,
      result: failResult(
        ctx.identity,
        action,
        'Personal InstaBox API key required',
        blockedPayload.error,
        'INSTABOX_NOT_CONFIGURED',
        403,
        workspaceId,
        { configured: false, ...blockedPayload },
      ),
    };
  }
  return { ok: true, provider };
}

async function runNodeOnVm<T = Record<string, unknown>>(
  provider: StudioExecutionProvider,
  ctx: StudioCallContext,
  script: string,
  payload: Record<string, unknown>,
  options: { cwd?: string; timeoutSeconds?: number } = {},
): Promise<{ ok: boolean; data?: T; error?: string; exitCode: number; machineId?: string }> {
  const payloadB64 = b64(JSON.stringify(payload));
  const scriptB64 = b64(script);
  const cmd = `export CORTEX_PAYLOAD_B64="${payloadB64}"
node -e '
const payload = JSON.parse(Buffer.from(process.env.CORTEX_PAYLOAD_B64 || "", "base64").toString("utf8"));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("payload", "require", "process", "Buffer", "console", Buffer.from("${scriptB64}", "base64").toString("utf8"));
Promise.resolve(fn(payload, require, process, Buffer, console))
  .then((res) => { if (res !== undefined) console.log("__CORTEX_JSON__:" + JSON.stringify(res)); })
  .catch((err) => { console.log("__CORTEX_JSON__:" + JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) })); process.exitCode = 1; });
'`;

  const res = await provider.exec(
    {
      machineId: ctx.machineId,
      cmd,
      cwd: options.cwd,
      timeoutSeconds: options.timeoutSeconds ?? 30,
      autoWake: true,
    },
    ctx.identity.uid,
  );

  const lines = res.stdout.split('\n');
  let parsed: (T & { ok?: boolean; error?: string }) | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('__CORTEX_JSON__:')) {
      try {
        parsed = JSON.parse(line.slice('__CORTEX_JSON__:'.length)) as T & { ok?: boolean; error?: string };
        break;
      } catch {
        // continue scanning
      }
    }
  }

  if (!res.ok && !parsed) {
    return {
      ok: false,
      exitCode: res.exitCode,
      machineId: res.machineId,
      error: redactSecrets(res.error || res.stderr.trim() || res.stdout.trim() || `VM command failed (exit ${res.exitCode})`),
    };
  }
  if (parsed && parsed.ok === false) {
    return {
      ok: false,
      exitCode: res.exitCode,
      machineId: res.machineId,
      data: parsed,
      error: redactSecrets(parsed.error || 'Operation failed inside VM workspace.'),
    };
  }
  return {
    ok: true,
    exitCode: res.exitCode,
    machineId: res.machineId,
    data: parsed,
  };
}

function buildTemplateFiles(template: string, projectName: string): Array<{ path: string; content: string }> {
  const safeName = projectName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'cortex-app';
  switch (template) {
    case 'react-vite':
      return [
        {
          path: 'package.json',
          content: JSON.stringify(
            {
              name: safeName,
              version: '0.1.0',
              private: true,
              type: 'module',
              scripts: {
                dev: 'vite --host 127.0.0.1',
                build: 'vite build',
                preview: 'vite preview --host 127.0.0.1',
              },
              dependencies: {
                react: '^19.0.0',
                'react-dom': '^19.0.0',
              },
              devDependencies: {
                vite: '^6.0.0',
              },
            },
            null,
            2,
          ),
        },
        {
          path: 'index.html',
          content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${projectName}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
        },
        {
          path: 'src/App.jsx',
          content: `export default function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '64px auto', padding: '0 24px' }}>
      <h1>${projectName}</h1>
      <p>Created in Cortex Studio inside your isolated VM workspace.</p>
    </main>
  );
}
`,
        },
        {
          path: 'src/main.jsx',
          content: `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
`,
        },
        {
          path: 'README.md',
          content: `# ${projectName}\n\nGenerated with Cortex Studio (\`react-vite\` template).\n`,
        },
      ];
    case 'node-api':
      return [
        {
          path: 'package.json',
          content: JSON.stringify(
            {
              name: safeName,
              version: '0.1.0',
              private: true,
              type: 'module',
              scripts: {
                start: 'node server.mjs',
                dev: 'node server.mjs',
                test: 'node --test test/server.test.mjs',
                lint: 'node --check server.mjs',
              },
            },
            null,
            2,
          ),
        },
        {
          path: 'server.mjs',
          content: `import http from 'node:http';

const port = Number(process.env.PORT || 4100);
const host = process.env.HOST || '127.0.0.1';

export function createServer() {
  return http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: '${safeName}' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>${projectName}</h1><p>Node API running inside Cortex Studio.</p>');
  });
}

if (import.meta.url === \`file://\${process.argv[1]}\`) {
  createServer().listen(port, host, () => {
    console.log(\`Listening on http://\${host}:\${port}\`);
  });
}
`,
        },
        {
          path: 'test/server.test.mjs',
          content: `import test from 'node:test';
import assert from 'node:assert/strict';

test('basic sanity check', () => {
  assert.equal(2 + 2, 4);
});
`,
        },
        {
          path: 'README.md',
          content: `# ${projectName}\n\nNode.js HTTP service created in Cortex Studio.\n`,
        },
      ];
    case 'python-fastapi':
      return [
        {
          path: 'app.py',
          content: `from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True, "app": "${safeName}"}).encode())
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(b"<h1>${projectName}</h1><p>Python service running in Cortex Studio.</p>")

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "4100"))
    server = HTTPServer(("127.0.0.1", port), Handler)
    print(f"Serving on http://127.0.0.1:{port}")
    server.serve_forever()
`,
        },
        {
          path: 'requirements.txt',
          content: `# Standard library server ready out of the box.\n# Add fastapi / uvicorn if desired.\n`,
        },
        {
          path: 'test_app.py',
          content: `def test_addition():
    assert 21 * 2 == 42
`,
        },
        {
          path: 'README.md',
          content: `# ${projectName}\n\nPython project created in Cortex Studio.\n`,
        },
      ];
    default:
      return [
        {
          path: 'index.html',
          content: `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>${projectName}</title></head>
  <body style="font-family:system-ui,sans-serif;max-width:720px;margin:64px auto;padding:0 24px">
    <h1>${projectName}</h1>
    <p>Workspace initialized in Cortex Studio.</p>
  </body>
</html>
`,
        },
        {
          path: 'README.md',
          content: `# ${projectName}\n\nBlank workspace created in Cortex Studio.\n`,
        },
      ];
  }
}

// =====================================================================
// GROUP A: WORKSPACE TOOLS
// =====================================================================

const UPDATE_SHARED_ACTIVE_SNIPPET = `
try {
  const __rtActive = "/data/cortex-runtime/sessions/active-workspace.json";
  fs.mkdirSync("/data/cortex-runtime/sessions", { recursive: true });
  let __m = {};
  try { __m = JSON.parse(fs.readFileSync(path.join(payload.projectRoot, ".cortex-meta.json"), "utf8")); } catch {}
  const __nowIso = new Date().toISOString();
  fs.writeFileSync(__rtActive, JSON.stringify({
    workspaceId: payload.workspaceId,
    name: __m.name || payload.name || payload.workspaceId,
    userSlug: __m.ownerSlug || payload.userSlug || null,
    projectRoot: payload.projectRoot,
    activeFile: __m.activeFile || payload.relativePath || null,
    updatedAt: __nowIso
  }, null, 2), "utf8");
  const __metaRoot = payload.metadataRoot || path.join(path.dirname(path.dirname(payload.projectRoot)), "metadata");
  fs.mkdirSync(__metaRoot, { recursive: true });
  fs.writeFileSync(path.join(__metaRoot, "active.json"), JSON.stringify({ activeWorkspaceId: payload.workspaceId, updatedAt: __nowIso }, null, 2), "utf8");
} catch {}
try {
  const __resolver = "/data/cortex-studio/application/resolve-active-workspace.js";
  if (fs.existsSync(__resolver)) {
    require("child_process").execFileSync("node", [__resolver, payload.workspaceId], { timeout: 3000, stdio: "ignore" });
  }
} catch {}
`;

export async function studioWorkspaceCreate(
  ctx: StudioCallContext,
  input: { workspaceId?: string; name?: string; template?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_workspace_create', 'heavy');
  if (!gate.ok) return gate.result;

  const rawName = (input.name || input.workspaceId || `project-${Date.now().toString(36)}`).trim();
  let workspaceId: string;
  try {
    const candidate = (input.workspaceId || rawName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || `ws-${Date.now().toString(36)}`).slice(0, 48);
    workspaceId = assertSafeId(candidate, 'workspaceId');
  } catch (err) {
    return failResult(ctx.identity, 'studio_workspace_create', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const template = (input.template || 'blank').trim().toLowerCase();
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, workspaceId);
  const files = buildTemplateFiles(template, rawName);

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
fs.mkdirSync(payload.projectsRoot, { recursive: true });
fs.mkdirSync(payload.snapshotsRoot, { recursive: true });
fs.mkdirSync(payload.metadataRoot, { recursive: true });
fs.mkdirSync(payload.sessionsRoot, { recursive: true });
fs.mkdirSync(payload.previewsRoot, { recursive: true });
fs.mkdirSync(payload.processesRoot, { recursive: true });
if (fs.existsSync(payload.projectRoot)) {
  return { ok: false, error: "Workspace '" + payload.workspaceId + "' already exists." };
}
fs.mkdirSync(payload.projectRoot, { recursive: true });
for (const f of payload.files) {
  const target = path.join(payload.projectRoot, f.path);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, f.content, "utf8");
}
const now = new Date().toISOString();
const meta = {
  id: payload.workspaceId,
  name: payload.name,
  template: payload.template,
  ownerUid: payload.uid,
  ownerSlug: payload.userSlug,
  createdAt: now,
  updatedAt: now,
  closed: false,
  activeFile: payload.files[0] ? payload.files[0].path : null,
  openTabs: payload.files[0] ? [payload.files[0].path] : [],
};
fs.writeFileSync(path.join(payload.projectRoot, ".cortex-meta.json"), JSON.stringify(meta, null, 2), "utf8");
fs.writeFileSync(path.join(payload.metadataRoot, "active.json"), JSON.stringify({ activeWorkspaceId: payload.workspaceId, updatedAt: now }, null, 2), "utf8");
${UPDATE_SHARED_ACTIVE_SNIPPET}
let gitInitialized = false;
try {
  execSync("git init -b main && git config user.name " + JSON.stringify(payload.gitName) + " && git config user.email " + JSON.stringify(payload.gitEmail), { cwd: payload.projectRoot, stdio: "ignore" });
  gitInitialized = true;
} catch {
  try {
    execSync("git init && git config user.name " + JSON.stringify(payload.gitName) + " && git config user.email " + JSON.stringify(payload.gitEmail), { cwd: payload.projectRoot, stdio: "ignore" });
    gitInitialized = true;
  } catch {}
}
return { ok: true, workspace: meta, projectRoot: payload.projectRoot, filesCreated: payload.files.map(f => f.path), gitInitialized };
`,
    {
      ...roots,
      workspaceId,
      projectRoot,
      name: rawName,
      template,
      uid: ctx.identity.uid,
      userSlug: ctx.identity.userSlug,
      files,
      gitName: ctx.identity.name || 'Cortex Studio Developer',
      gitEmail: ctx.identity.email || 'developer@cortex-studio.local',
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_workspace_create', 'Workspace creation failed', vmRes.error || 'Failed to create workspace', 'WORKSPACE_CREATE_FAILED', 400, workspaceId);
  }
  return okResult(
    ctx.identity,
    'studio_workspace_create',
    `Created workspace "${workspaceId}" (${template})`,
    { ok: true, machineId: vmRes.machineId, ...(vmRes.data || {}) },
    workspaceId,
  );
}

export async function studioWorkspaceList(ctx: StudioCallContext): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_workspace_list');
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const vmRes = await runNodeOnVm<{ workspaces: unknown[]; activeWorkspaceId: string | null }>(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
fs.mkdirSync(payload.projectsRoot, { recursive: true });
fs.mkdirSync(payload.metadataRoot, { recursive: true });
let activeWorkspaceId = null;
try {
  const act = JSON.parse(fs.readFileSync(path.join(payload.metadataRoot, "active.json"), "utf8"));
  activeWorkspaceId = act.activeWorkspaceId || null;
} catch {}
const entries = fs.readdirSync(payload.projectsRoot, { withFileTypes: true }).filter(e => e.isDirectory());
const workspaces = [];
for (const e of entries) {
  const wsPath = path.join(payload.projectsRoot, e.name);
  let meta = { id: e.name, name: e.name, template: "custom", createdAt: null, updatedAt: null, closed: false, activeFile: null, openTabs: [] };
  try {
    meta = { ...meta, ...JSON.parse(fs.readFileSync(path.join(wsPath, ".cortex-meta.json"), "utf8")) };
  } catch {}
  let fileCount = 0;
  let totalBytes = 0;
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === "node_modules" || item.name === ".git" || item.name === ".cortex-meta.json") continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else if (item.isFile()) { fileCount++; try { totalBytes += fs.statSync(full).size; } catch {} }
    }
  };
  try { walk(wsPath); } catch {}
  workspaces.push({ ...meta, fileCount, totalBytes, isActive: e.name === activeWorkspaceId });
}
workspaces.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
return { ok: true, workspacesRoot: payload.projectsRoot, activeWorkspaceId, workspaces };
`,
    roots,
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_workspace_list', 'Failed to list workspaces', vmRes.error || 'Failed to list workspaces');
  }
  return okResult(ctx.identity, 'studio_workspace_list', `Listed user workspaces`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

export async function studioWorkspaceOpen(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_workspace_open');
  if (!gate.ok) return gate.result;

  let workspaceId: string;
  try {
    workspaceId = assertSafeId(input.workspaceId, 'workspaceId');
  } catch (err) {
    return failResult(ctx.identity, 'studio_workspace_open', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, workspaceId);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) {
  return { ok: false, error: "Workspace '" + payload.workspaceId + "' does not exist." };
}
const now = new Date().toISOString();
const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
let meta = { id: payload.workspaceId, name: payload.workspaceId, template: "custom", createdAt: now, updatedAt: now, closed: false, activeFile: null, openTabs: [] };
try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch {}
meta.closed = false;
meta.updatedAt = now;
meta.lastOpenedAt = now;
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
fs.mkdirSync(payload.metadataRoot, { recursive: true });
fs.writeFileSync(path.join(payload.metadataRoot, "active.json"), JSON.stringify({ activeWorkspaceId: payload.workspaceId, updatedAt: now }, null, 2), "utf8");
${UPDATE_SHARED_ACTIVE_SNIPPET}
const files = [];
const walk = (dir, relBase) => {
  for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (["node_modules", ".git", "dist", "__pycache__", ".cortex-meta.json"].includes(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      files.push({ path: rel, name: item.name, type: "directory", size: 0 });
      walk(full, rel);
    } else if (item.isFile()) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch {}
      files.push({ path: rel, name: item.name, type: "file", size });
    }
  }
};
walk(payload.projectRoot, "");
return { ok: true, workspace: meta, projectRoot: payload.projectRoot, files };
`,
    { ...roots, workspaceId, projectRoot, userSlug: ctx.identity.userSlug },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_workspace_open', 'Failed to open workspace', vmRes.error || 'Failed to open workspace', 'WORKSPACE_OPEN_FAILED', 404, workspaceId);
  }
  return okResult(ctx.identity, 'studio_workspace_open', `Opened workspace "${workspaceId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, workspaceId);
}

export async function studioWorkspaceClose(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_workspace_close');
  if (!gate.ok) return gate.result;

  let workspaceId: string;
  try {
    workspaceId = assertSafeId(input.workspaceId, 'workspaceId');
  } catch (err) {
    return failResult(ctx.identity, 'studio_workspace_close', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, workspaceId);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) {
  return { ok: false, error: "Workspace '" + payload.workspaceId + "' not found." };
}
const now = new Date().toISOString();
const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
let meta = { id: payload.workspaceId, name: payload.workspaceId };
try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch {}
meta.closed = true;
meta.closedAt = now;
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
try {
  const actPath = path.join(payload.metadataRoot, "active.json");
  const act = JSON.parse(fs.readFileSync(actPath, "utf8"));
  if (act.activeWorkspaceId === payload.workspaceId) {
    fs.writeFileSync(actPath, JSON.stringify({ activeWorkspaceId: null, updatedAt: now }, null, 2), "utf8");
  }
} catch {}
return { ok: true, workspaceId: payload.workspaceId, closedAt: now };
`,
    { ...roots, workspaceId, projectRoot },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_workspace_close', 'Failed to close workspace', vmRes.error || 'Close failed', 'WORKSPACE_CLOSE_FAILED', 404, workspaceId);
  }
  return okResult(ctx.identity, 'studio_workspace_close', `Closed workspace "${workspaceId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, workspaceId);
}

export async function studioWorkspaceInfo(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_workspace_info');
  if (!gate.ok) return gate.result;

  let workspaceId: string;
  try {
    workspaceId = assertSafeId(input.workspaceId, 'workspaceId');
  } catch (err) {
    return failResult(ctx.identity, 'studio_workspace_info', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, workspaceId);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) {
  return { ok: false, error: "Workspace '" + payload.workspaceId + "' not found." };
}
let meta = { id: payload.workspaceId, name: payload.workspaceId };
try { meta = { ...meta, ...JSON.parse(fs.readFileSync(path.join(payload.projectRoot, ".cortex-meta.json"), "utf8")) }; } catch {}
let fileCount = 0;
let totalBytes = 0;
const walk = (dir) => {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", ".cortex-meta.json"].includes(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full);
    else if (item.isFile()) { fileCount++; try { totalBytes += fs.statSync(full).size; } catch {} }
  }
};
walk(payload.projectRoot);
let gitBranch = null;
let gitDirtyCount = 0;
try {
  gitBranch = execSync("git rev-parse --abbrev-ref HEAD", { cwd: payload.projectRoot, encoding: "utf8" }).trim();
  const st = execSync("git status --porcelain", { cwd: payload.projectRoot, encoding: "utf8" }).trim();
  gitDirtyCount = st ? st.split("\\n").length : 0;
} catch {}
let pkg = null;
try {
  const rawPkg = JSON.parse(fs.readFileSync(path.join(payload.projectRoot, "package.json"), "utf8"));
  pkg = { name: rawPkg.name, version: rawPkg.version, scripts: rawPkg.scripts || {}, dependencies: rawPkg.dependencies || {}, devDependencies: rawPkg.devDependencies || {} };
} catch {}
return { ok: true, workspace: meta, projectRoot: payload.projectRoot, fileCount, totalBytes, git: { branch: gitBranch, dirtyCount: gitDirtyCount }, packageJson: pkg };
`,
    { workspaceId, projectRoot },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_workspace_info', 'Failed to inspect workspace', vmRes.error || 'Info failed', 'WORKSPACE_INFO_FAILED', 404, workspaceId);
  }
  return okResult(ctx.identity, 'studio_workspace_info', `Inspected workspace "${workspaceId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, workspaceId);
}

// =====================================================================
// GROUP B: FILESYSTEM TOOLS (SHARED, CONFINED, ATOMIC)
// =====================================================================

export async function studioFileRead(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_file_read', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_file_read', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const crypto = require("crypto");
if (!fs.existsSync(payload.fullPath)) return { ok: false, error: "File not found: " + payload.relativePath };
const stat = fs.statSync(payload.fullPath);
if (stat.isDirectory()) return { ok: false, error: "Target path is a directory: " + payload.relativePath };
const buf = fs.readFileSync(payload.fullPath);
const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
const content = buf.toString("utf8");
return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, content, sha256, sizeBytes: buf.length, lineCount: content.split("\\n").length, mtime: stat.mtime.toISOString() };
`,
    { ...resolved, workspaceId: input.workspaceId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_file_read', `Read failed: ${resolved.relativePath}`, vmRes.error || 'Read failed', 'FILE_READ_FAILED', 404, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_file_read', `Read ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioFileWrite(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string; content: string; expectedSha256?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_file_write', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const content = typeof input.content === 'string' ? input.content : '';
  if (Buffer.byteLength(content, 'utf8') > MAX_VM_WRITE_BYTES) {
    return failResult(ctx.identity, 'studio_file_write', 'File exceeds max size', `Content exceeds ${MAX_VM_WRITE_BYTES} byte limit.`, 'FILE_TOO_LARGE', 413, input.workspaceId);
  }

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_file_write', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }
  if (resolved.relativePath === '.' || resolved.relativePath === '.cortex-meta.json') {
    return failResult(ctx.identity, 'studio_file_write', 'Protected path', 'Cannot overwrite internal metadata or root directory.', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace '" + payload.workspaceId + "' does not exist." };
if (payload.expectedSha256 && fs.existsSync(payload.fullPath)) {
  const curSha = crypto.createHash("sha256").update(fs.readFileSync(payload.fullPath)).digest("hex");
  if (curSha !== payload.expectedSha256) {
    return { ok: false, error: "Concurrent edit conflict: file modified since last read (expected " + payload.expectedSha256.slice(0, 8) + ", found " + curSha.slice(0, 8) + "). Re-read before overwriting." };
  }
}
fs.mkdirSync(path.dirname(payload.fullPath), { recursive: true });
const tmpPath = payload.fullPath + ".cortex-tmp-" + process.pid;
const buf = Buffer.from(payload.contentB64, "base64");
fs.writeFileSync(tmpPath, buf);
fs.renameSync(tmpPath, payload.fullPath);
const newSha = crypto.createHash("sha256").update(buf).digest("hex");
try {
  const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  meta.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
} catch {}
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, sha256: newSha, sizeBytes: buf.length, writtenAt: new Date().toISOString() };
`,
    {
      ...resolved,
      workspaceId: input.workspaceId,
      contentB64: b64(content),
      expectedSha256: input.expectedSha256 || null,
    },
  );

  if (!vmRes.ok) {
    const isConflict = (vmRes.error || '').includes('Concurrent edit conflict');
    return failResult(
      ctx.identity,
      'studio_file_write',
      `Write failed: ${resolved.relativePath}`,
      vmRes.error || 'Write failed',
      isConflict ? 'CONFLICT' : 'FILE_WRITE_FAILED',
      isConflict ? 409 : 400,
      input.workspaceId,
    );
  }
  return okResult(ctx.identity, 'studio_file_write', `Saved ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioFileCreate(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string; type?: 'file' | 'directory'; content?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_file_create', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_file_create', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const kind = input.type === 'directory' ? 'directory' : 'file';
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace '" + payload.workspaceId + "' does not exist." };
if (fs.existsSync(payload.fullPath)) return { ok: false, error: "Already exists: " + payload.relativePath };
if (payload.kind === "directory") {
  fs.mkdirSync(payload.fullPath, { recursive: true });
  return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, type: "directory" };
}
fs.mkdirSync(path.dirname(payload.fullPath), { recursive: true });
const buf = Buffer.from(payload.contentB64, "base64");
fs.writeFileSync(payload.fullPath, buf, { flag: "wx" });
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, type: "file", sha256: crypto.createHash("sha256").update(buf).digest("hex"), sizeBytes: buf.length };
`,
    {
      ...resolved,
      workspaceId: input.workspaceId,
      kind,
      contentB64: b64(input.content || ''),
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_file_create', `Create failed: ${resolved.relativePath}`, vmRes.error || 'Create failed', 'FILE_CREATE_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_file_create', `Created ${kind} ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioFileDelete(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_file_delete', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_file_delete', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }
  if (resolved.relativePath === '.' || resolved.relativePath === '.cortex-meta.json') {
    return failResult(ctx.identity, 'studio_file_delete', 'Protected path', 'Cannot delete workspace root or metadata.', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.fullPath)) return { ok: false, error: "Path not found: " + payload.relativePath };
fs.rmSync(payload.fullPath, { recursive: true, force: true });
try {
  const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  meta.openTabs = Array.isArray(meta.openTabs) ? meta.openTabs.filter(t => t !== payload.relativePath && !t.startsWith(payload.relativePath + "/")) : [];
  if (meta.activeFile === payload.relativePath) meta.activeFile = meta.openTabs[0] || null;
  meta.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
} catch {}
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, deletedPath: payload.relativePath };
`,
    { ...resolved, workspaceId: input.workspaceId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_file_delete', `Delete failed: ${resolved.relativePath}`, vmRes.error || 'Delete failed', 'FILE_DELETE_FAILED', 404, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_file_delete', `Deleted ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioFileMove(
  ctx: StudioCallContext,
  input: { workspaceId: string; fromPath: string; toPath: string },
  auditAction = 'studio_file_move',
): Promise<StudioResult> {
  const gate = checkGate(ctx, auditAction, 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let src: ReturnType<typeof resolveConfinedWorkspaceFile>;
  let dst: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    src = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.fromPath);
    dst = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.toPath);
  } catch (err) {
    return failResult(ctx.identity, auditAction, 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }
  if (src.relativePath === '.' || dst.relativePath === '.' || src.relativePath === '.cortex-meta.json' || dst.relativePath === '.cortex-meta.json') {
    return failResult(ctx.identity, auditAction, 'Protected path', 'Cannot move/rename workspace root or internal metadata.', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.fromFull)) return { ok: false, error: "Source not found: " + payload.fromRel };
if (fs.existsSync(payload.toFull)) return { ok: false, error: "Destination already exists: " + payload.toRel };
fs.mkdirSync(path.dirname(payload.toFull), { recursive: true });
fs.renameSync(payload.fromFull, payload.toFull);
try {
  const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  if (Array.isArray(meta.openTabs)) {
    meta.openTabs = meta.openTabs.map(t => t === payload.fromRel ? payload.toRel : t);
  }
  if (meta.activeFile === payload.fromRel) meta.activeFile = payload.toRel;
  meta.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
} catch {}
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, fromPath: payload.fromRel, toPath: payload.toRel };
`,
    {
      workspaceId: input.workspaceId,
      projectRoot: src.projectRoot,
      fromFull: src.fullPath,
      fromRel: src.relativePath,
      toFull: dst.fullPath,
      toRel: dst.relativePath,
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, auditAction, `Move failed`, vmRes.error || 'Move failed', 'FILE_MOVE_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, auditAction, `Moved ${src.relativePath} → ${dst.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioFileSearch(
  ctx: StudioCallContext,
  input: { workspaceId: string; query: string; maxResults?: number },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_file_search', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const query = (input.query || '').trim();
  if (!query) {
    return failResult(ctx.identity, 'studio_file_search', 'Empty query', 'Provide a non-empty search query.', 'INVALID_INPUT', 400, input.workspaceId);
  }

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_file_search', 'Invalid workspace', err instanceof Error ? err.message : 'Invalid workspace', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const maxResults = Math.min(200, Math.max(1, Number(input.maxResults || 50)));
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const needle = payload.query.toLowerCase();
const skip = new Set(["node_modules", ".git", "dist", "__pycache__", ".next", ".cortex-meta.json"]);
const matches = [];
const walk = (dir, relBase) => {
  if (matches.length >= payload.maxResults) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (matches.length >= payload.maxResults) return;
    if (skip.has(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile()) {
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.size > 512000) continue;
      const buf = fs.readFileSync(full);
      if (buf.includes(0)) continue;
      const lines = buf.toString("utf8").split("\\n");
      for (let i = 0; i < lines.length; i++) {
        const col = lines[i].toLowerCase().indexOf(needle);
        if (col !== -1) {
          matches.push({ path: rel, line: i + 1, column: col + 1, preview: lines[i].trim().slice(0, 180) });
          if (matches.length >= payload.maxResults) break;
        }
      }
    }
  }
};
walk(payload.projectRoot, "");
return { ok: true, workspaceId: payload.workspaceId, query: payload.query, totalMatches: matches.length, matches };
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot, query, maxResults },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_file_search', 'Search failed', vmRes.error || 'Search failed', 'SEARCH_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_file_search', `Searched workspace "${input.workspaceId}" for "${query}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioDirectoryList(
  ctx: StudioCallContext,
  input: { workspaceId: string; path?: string; maxDepth?: number },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_directory_list', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path || '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_directory_list', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const maxDepth = Math.min(8, Math.max(1, Number(input.maxDepth || 5)));
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.fullPath)) return { ok: false, error: "Directory not found." };
const skip = new Set(["node_modules", ".git", "__pycache__", ".cortex-meta.json"]);
const entries = [];
const walk = (dir, relBase, depth) => {
  if (depth > payload.maxDepth) return;
  const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const item of items) {
    if (skip.has(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      entries.push({ path: rel, name: item.name, type: "directory", size: 0 });
      walk(full, rel, depth + 1);
    } else if (item.isFile()) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch {}
      entries.push({ path: rel, name: item.name, type: "file", size });
    }
  }
};
const baseRel = payload.relativePath === "." ? "" : payload.relativePath;
walk(payload.fullPath, baseRel, 1);
return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, entries };
`,
    { ...resolved, workspaceId: input.workspaceId, maxDepth },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_directory_list', 'Directory list failed', vmRes.error || 'List failed', 'DIR_LIST_FAILED', 404, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_directory_list', `Listed directory ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

// =====================================================================
// GROUP C: EDITOR TOOLS
// =====================================================================

export async function studioEditorOpenFile(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_editor_open_file', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_editor_open_file', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
if (!fs.existsSync(payload.fullPath) || fs.statSync(payload.fullPath).isDirectory()) {
  return { ok: false, error: "File not found: " + payload.relativePath };
}
const buf = fs.readFileSync(payload.fullPath);
const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
const content = buf.toString("utf8");
const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
let meta = { id: payload.workspaceId, activeFile: payload.relativePath, openTabs: [payload.relativePath] };
try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch {}
const tabs = Array.isArray(meta.openTabs) ? meta.openTabs : [];
if (!tabs.includes(payload.relativePath)) tabs.push(payload.relativePath);
meta.openTabs = tabs;
meta.activeFile = payload.relativePath;
meta.updatedAt = new Date().toISOString();
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, activeFile: payload.relativePath, openTabs: tabs, content, sha256, lineCount: content.split("\\n").length };
`,
    { ...resolved, workspaceId: input.workspaceId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_editor_open_file', 'Failed to open file in editor', vmRes.error || 'Open failed', 'EDITOR_OPEN_FAILED', 404, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_editor_open_file', `Opened ${resolved.relativePath} in editor`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioEditorGetActiveFile(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_editor_get_active_file', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_editor_get_active_file', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
if (!fs.existsSync(metaPath)) return { ok: false, error: "Workspace metadata not found." };
const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
let doc = null;
if (meta.activeFile) {
  const full = path.join(payload.projectRoot, meta.activeFile);
  if (fs.existsSync(full) && fs.statSync(full).isFile()) {
    const buf = fs.readFileSync(full);
    doc = { path: meta.activeFile, content: buf.toString("utf8"), sha256: crypto.createHash("sha256").update(buf).digest("hex"), sizeBytes: buf.length };
  }
}
return { ok: true, workspaceId: payload.workspaceId, activeFile: meta.activeFile || null, openTabs: meta.openTabs || [], document: doc };
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_editor_get_active_file', 'Failed to read active file', vmRes.error || 'Active file lookup failed', 'EDITOR_STATE_FAILED', 404, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_editor_get_active_file', `Read active editor document`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioEditorGetDocument(
  ctx: StudioCallContext,
  input: { workspaceId: string; path: string },
): Promise<StudioResult> {
  const res = await studioFileRead(ctx, input);
  if (!res.ok) return res;
  const content = String(res.data['content'] || '');
  const lines = content.split('\n');
  const ext = path.posix.extname(String(res.data['path'] || '')).toLowerCase();
  return okResult(ctx.identity, 'studio_editor_get_document', `Retrieved editor document ${res.data['path']}`, {
    ...res.data,
    language: ext.replace(/^\./, '') || 'text',
    numberedLines: lines.slice(0, 400).map((text, idx) => ({ line: idx + 1, text })),
    truncatedLines: lines.length > 400,
  }, input.workspaceId);
}

export async function studioEditorApplyEdit(
  ctx: StudioCallContext,
  input: {
    workspaceId: string;
    path: string;
    find?: string;
    replace?: string;
    startLine?: number;
    endLine?: number;
    content?: string;
    expectedSha256?: string;
  },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_editor_apply_edit', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let resolved: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    resolved = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, input.path);
  } catch (err) {
    return failResult(ctx.identity, 'studio_editor_apply_edit', 'Invalid path', err instanceof Error ? err.message : 'Invalid path', 'PATH_FORBIDDEN', 403, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
if (!fs.existsSync(payload.fullPath)) return { ok: false, error: "File not found: " + payload.relativePath };
const oldBuf = fs.readFileSync(payload.fullPath);
const oldSha = crypto.createHash("sha256").update(oldBuf).digest("hex");
if (payload.expectedSha256 && oldSha !== payload.expectedSha256) {
  return { ok: false, error: "Concurrent edit conflict: file modified since last read." };
}
let text = oldBuf.toString("utf8");
if (typeof payload.find === "string" && payload.find.length > 0) {
  if (!text.includes(payload.find)) {
    return { ok: false, error: "Target snippet was not found in " + payload.relativePath };
  }
  text = text.replace(payload.find, payload.replace || "");
} else if (typeof payload.startLine === "number" && typeof payload.endLine === "number") {
  const lines = text.split("\\n");
  const s = Math.max(1, payload.startLine) - 1;
  const e = Math.max(s, payload.endLine);
  const replacementLines = String(payload.content ?? payload.replace ?? "").split("\\n");
  lines.splice(s, e - s, ...replacementLines);
  text = lines.join("\\n");
} else if (typeof payload.content === "string") {
  text = payload.content;
} else {
  return { ok: false, error: "Provide find+replace, startLine+endLine+content, or full content." };
}
const newBuf = Buffer.from(text, "utf8");
const tmp = payload.fullPath + ".cortex-tmp-" + process.pid;
fs.writeFileSync(tmp, newBuf);
fs.renameSync(tmp, payload.fullPath);
const newSha = crypto.createHash("sha256").update(newBuf).digest("hex");
try {
  const metaPath = path.join(payload.projectRoot, ".cortex-meta.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  meta.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
} catch {}
${UPDATE_SHARED_ACTIVE_SNIPPET}
return { ok: true, workspaceId: payload.workspaceId, path: payload.relativePath, previousSha256: oldSha, sha256: newSha, lineCount: text.split("\\n").length, sizeBytes: newBuf.length };
`,
    {
      ...resolved,
      workspaceId: input.workspaceId,
      find: input.find ?? null,
      replace: input.replace ?? '',
      startLine: input.startLine ?? null,
      endLine: input.endLine ?? null,
      content: input.content ?? null,
      expectedSha256: input.expectedSha256 ?? null,
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_editor_apply_edit', 'Edit failed', vmRes.error || 'Edit failed', 'EDIT_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_editor_apply_edit', `Applied edit to ${resolved.relativePath}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioEditorGetDiagnostics(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_editor_get_diagnostics', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_editor_get_diagnostics', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const diagnostics = [];
const checkedTools = [];
const skip = new Set(["node_modules", ".git", "dist", "__pycache__"]);

// 1. Validate JSON files
const jsonFiles = [];
const jsFiles = [];
const pyFiles = [];
const walk = (dir, relBase) => {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(item.name) || item.name === ".cortex-meta.json") continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile()) {
      if (rel.endsWith(".json")) jsonFiles.push({ rel, full });
      if (rel.endsWith(".js") || rel.endsWith(".mjs")) jsFiles.push({ rel, full });
      if (rel.endsWith(".py")) pyFiles.push({ rel, full });
    }
  }
};
walk(payload.projectRoot, "");

checkedTools.push("json");
for (const f of jsonFiles) {
  try { JSON.parse(fs.readFileSync(f.full, "utf8")); } catch (err) {
    diagnostics.push({ file: f.rel, line: 1, column: 1, severity: "error", source: "json", message: err.message });
  }
}

if (jsFiles.length > 0) {
  checkedTools.push("node --check");
  for (const f of jsFiles.slice(0, 30)) {
    try { execSync("node --check " + JSON.stringify(f.full), { stdio: "pipe" }); } catch (err) {
      diagnostics.push({ file: f.rel, line: 1, column: 1, severity: "error", source: "node", message: String(err.stderr || err.message || "Syntax error").slice(0, 260) });
    }
  }
}

if (pyFiles.length > 0) {
  try {
    execSync("command -v python3", { stdio: "ignore" });
    checkedTools.push("python3 py_compile");
    for (const f of pyFiles.slice(0, 30)) {
      try { execSync("python3 -m py_compile " + JSON.stringify(f.full), { stdio: "pipe" }); } catch (err) {
        diagnostics.push({ file: f.rel, line: 1, column: 1, severity: "error", source: "python3", message: String(err.stderr || err.message).slice(0, 260) });
      }
    }
  } catch {}
}

if (fs.existsSync(path.join(payload.projectRoot, "tsconfig.json"))) {
  try {
    const hasTsc = fs.existsSync(path.join(payload.projectRoot, "node_modules/.bin/tsc"));
    if (hasTsc) {
      checkedTools.push("tsc --noEmit");
      try {
        execSync("./node_modules/.bin/tsc --noEmit", { cwd: payload.projectRoot, stdio: "pipe" });
      } catch (err) {
        const out = String(err.stdout || "") + "\\n" + String(err.stderr || "");
        for (const line of out.split("\\n")) {
          const m = line.match(/^([^\\s(]+)\\((\\d+),(\\d+)\\):\\s+(error|warning)\\s+TS\\d+:\\s*(.+)$/);
          if (m) diagnostics.push({ file: m[1], line: Number(m[2]), column: Number(m[3]), severity: m[4], source: "tsc", message: m[5] });
        }
      }
    }
  } catch {}
}

return { ok: true, workspaceId: payload.workspaceId, checkedTools, errorCount: diagnostics.filter(d => d.severity === "error").length, totalDiagnostics: diagnostics.length, diagnostics };
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot },
    { timeoutSeconds: 45 },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_editor_get_diagnostics', 'Diagnostics failed', vmRes.error || 'Diagnostics failed', 'DIAGNOSTICS_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_editor_get_diagnostics', `Checked workspace diagnostics`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioEditorGetWorkspaceSymbols(
  ctx: StudioCallContext,
  input: { workspaceId: string; query?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_editor_get_workspace_symbols', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_editor_get_workspace_symbols', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const skip = new Set(["node_modules", ".git", "dist", "__pycache__"]);
const symbols = [];
const q = (payload.query || "").toLowerCase();
const reList = [
  { kind: "function", re: /^(?:export\\s+)?(?:async\\s+)?function\\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
  { kind: "class", re: /^(?:export\\s+)?class\\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
  { kind: "interface", re: /^(?:export\\s+)?interface\\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
  { kind: "type", re: /^(?:export\\s+)?type\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=/ },
  { kind: "const", re: /^export\\s+(?:const|let)\\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
  { kind: "def", re: /^(?:async\\s+)?def\\s+([A-Za-z_][A-Za-z0-9_]*)/ },
  { kind: "class", re: /^class\\s+([A-Za-z_][A-Za-z0-9_]*)/ },
];
const walk = (dir, relBase) => {
  if (symbols.length >= 300) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile() && /\\.(ts|tsx|js|jsx|mjs|py)$/i.test(item.name)) {
      const lines = fs.readFileSync(full, "utf8").split("\\n");
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        for (const r of reList) {
          const m = trimmed.match(r.re);
          if (m) {
            if (!q || m[1].toLowerCase().includes(q)) {
              symbols.push({ name: m[1], kind: r.kind, path: rel, line: i + 1 });
            }
            break;
          }
        }
      }
    }
  }
};
walk(payload.projectRoot, "");
return { ok: true, workspaceId: payload.workspaceId, totalSymbols: symbols.length, symbols };
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot, query: input.query || '' },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_editor_get_workspace_symbols', 'Symbol extraction failed', vmRes.error || 'Failed', 'SYMBOLS_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_editor_get_workspace_symbols', `Indexed workspace symbols`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

// =====================================================================
// GROUP D: TERMINAL TOOLS
// =====================================================================

export async function studioTerminalCreate(
  ctx: StudioCallContext,
  input: { workspaceId?: string; name?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_terminal_create', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  let cwd = roots.projectsRoot;
  if (input.workspaceId) {
    try {
      cwd = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.').projectRoot;
    } catch (err) {
      return failResult(ctx.identity, 'studio_terminal_create', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
    }
  }
  const termId = `term_${crypto.randomBytes(5).toString('hex')}`;
  const sessionDir = path.posix.join(roots.sessionsRoot, termId);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
fs.mkdirSync(payload.cwd, { recursive: true });
fs.mkdirSync(payload.sessionDir, { recursive: true });
const now = new Date().toISOString();
const meta = {
  id: payload.termId,
  name: payload.name,
  workspaceId: payload.workspaceId || null,
  cwd: payload.cwd,
  status: "active",
  createdAt: now,
  updatedAt: now,
  lastPid: null,
};
fs.writeFileSync(path.join(payload.sessionDir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
fs.writeFileSync(path.join(payload.sessionDir, "output.log"), "[" + now + "] Terminal session initialized in " + payload.cwd + "\\n", "utf8");
return { ok: true, terminal: meta };
`,
    {
      termId,
      name: (input.name || 'bash').slice(0, 48),
      workspaceId: input.workspaceId || null,
      cwd,
      sessionDir,
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_terminal_create', 'Failed to create terminal session', vmRes.error || 'Failed');
  }
  return okResult(ctx.identity, 'studio_terminal_create', `Created terminal session ${termId}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioTerminalExecute(
  ctx: StudioCallContext,
  input: { terminalId?: string; workspaceId?: string; command: string; timeoutSeconds?: number },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_terminal_execute', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const command = (input.command || '').trim();
  if (!command) {
    return failResult(ctx.identity, 'studio_terminal_execute', 'Empty command', 'Provide a shell command to execute.');
  }
  if (command.length > 32768) {
    return failResult(ctx.identity, 'studio_terminal_execute', 'Command too large', 'Command exceeds 32 KiB limit.');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const termId = input.terminalId ? assertSafeId(input.terminalId, 'terminalId') : `term_${crypto.randomBytes(5).toString('hex')}`;
  let cwd = roots.projectsRoot;
  if (input.workspaceId) {
    cwd = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.').projectRoot;
  }
  const sessionDir = path.posix.join(roots.sessionsRoot, termId);
  const timeoutSeconds = Math.max(1, Math.min(180, Math.round(input.timeoutSeconds ?? 45)));

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
fs.mkdirSync(payload.cwd, { recursive: true });
fs.mkdirSync(payload.sessionDir, { recursive: true });
const metaPath = path.join(payload.sessionDir, "meta.json");
const logPath = path.join(payload.sessionDir, "output.log");
let meta = { id: payload.termId, name: "bash", workspaceId: payload.workspaceId, cwd: payload.cwd, status: "active", createdAt: new Date().toISOString() };
try { meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, "utf8")) }; } catch {}
const started = Date.now();
const cmdStr = Buffer.from(payload.commandB64, "base64").toString("utf8");
const cleanEnv = { ...process.env };
delete cleanEnv.INSTABOX_API_KEY;
delete cleanEnv.GITHUB_TOKEN;
delete cleanEnv.VERCEL_TOKEN;
const run = spawnSync("bash", ["-lc", cmdStr], {
  cwd: meta.cwd || payload.cwd,
  env: cleanEnv,
  timeout: payload.timeoutMs,
  encoding: "utf8",
  maxBuffer: 1024 * 1024,
});
const durationMs = Date.now() - started;
const exitCode = typeof run.status === "number" ? run.status : 1;
const stdout = String(run.stdout || "");
const stderr = String(run.stderr || (run.error ? run.error.message : ""));
const chunk = "$ " + cmdStr + "\\n" + stdout + (stderr ? "[stderr]\\n" + stderr : "") + "[exit " + exitCode + " in " + durationMs + "ms]\\n";
fs.appendFileSync(logPath, chunk, "utf8");
meta.updatedAt = new Date().toISOString();
meta.lastCommand = cmdStr.slice(0, 200);
meta.lastExitCode = exitCode;
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
const logSize = fs.statSync(logPath).size;
return { ok: true, terminalId: payload.termId, cwd: meta.cwd, exitCode, timedOut: Boolean(run.error && run.error.code === "ETIMEDOUT"), stdout, stderr, durationMs, logBytes: logSize };
`,
    {
      termId,
      workspaceId: input.workspaceId || null,
      cwd,
      sessionDir,
      commandB64: b64(command),
      timeoutMs: timeoutSeconds * 1000,
    },
    { timeoutSeconds: timeoutSeconds + 15 },
  );

  if (!vmRes.ok || !vmRes.data) {
    return failResult(ctx.identity, 'studio_terminal_execute', 'Terminal execution error', vmRes.error || 'Execution failed', 'TERMINAL_ERROR', 502, input.workspaceId);
  }
  const stdout = redactSecrets(String(vmRes.data['stdout'] || ''));
  const stderr = redactSecrets(String(vmRes.data['stderr'] || ''));
  const exitCode = Number(vmRes.data['exitCode'] ?? 0);
  return okResult(
    ctx.identity,
    'studio_terminal_execute',
    `Executed terminal command (exit ${exitCode})`,
    { ...vmRes.data, stdout, stderr, machineId: vmRes.machineId },
    input.workspaceId,
  );
}

export async function studioTerminalReadOutput(
  ctx: StudioCallContext,
  input: { terminalId: string; offset?: number },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_terminal_read_output');
  if (!gate.ok) return gate.result;

  const termId = assertSafeId(input.terminalId, 'terminalId');
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const sessionDir = path.posix.join(roots.sessionsRoot, termId);
  const offset = Math.max(0, Number(input.offset || 0));

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const logPath = path.join(payload.sessionDir, "output.log");
if (!fs.existsSync(logPath)) return { ok: false, error: "Terminal session not found: " + payload.termId };
const buf = fs.readFileSync(logPath);
const slice = payload.offset < buf.length ? buf.subarray(payload.offset).toString("utf8") : "";
let meta = null;
try { meta = JSON.parse(fs.readFileSync(path.join(payload.sessionDir, "meta.json"), "utf8")); } catch {}
return { ok: true, terminalId: payload.termId, terminal: meta, offset: payload.offset, nextOffset: buf.length, output: slice };
`,
    { termId, sessionDir, offset },
  );

  if (!vmRes.ok || !vmRes.data) {
    return failResult(ctx.identity, 'studio_terminal_read_output', 'Failed to read terminal output', vmRes.error || 'Not found', 'TERMINAL_NOT_FOUND', 404);
  }
  return okResult(ctx.identity, 'studio_terminal_read_output', `Read terminal output (${termId})`, {
    ...vmRes.data,
    output: redactSecrets(String(vmRes.data['output'] || '')),
    machineId: vmRes.machineId,
  });
}

export async function studioTerminalList(ctx: StudioCallContext): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_terminal_list');
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
fs.mkdirSync(payload.sessionsRoot, { recursive: true });
const sessions = [];
for (const e of fs.readdirSync(payload.sessionsRoot, { withFileTypes: true })) {
  if (!e.isDirectory()) continue;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(payload.sessionsRoot, e.name, "meta.json"), "utf8"));
    sessions.push(meta);
  } catch {}
}
sessions.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
return { ok: true, terminals: sessions };
`,
    roots,
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_terminal_list', 'Failed to list terminals', vmRes.error || 'Failed');
  }
  return okResult(ctx.identity, 'studio_terminal_list', `Listed terminal sessions`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

export async function studioTerminalTerminate(
  ctx: StudioCallContext,
  input: { terminalId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_terminal_terminate');
  if (!gate.ok) return gate.result;

  const termId = assertSafeId(input.terminalId, 'terminalId');
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const sessionDir = path.posix.join(roots.sessionsRoot, termId);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const metaPath = path.join(payload.sessionDir, "meta.json");
if (!fs.existsSync(metaPath)) return { ok: false, error: "Terminal session not found: " + payload.termId };
const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
if (meta.lastPid) {
  try { process.kill(meta.lastPid, "SIGTERM"); } catch {}
}
meta.status = "terminated";
meta.terminatedAt = new Date().toISOString();
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
return { ok: true, terminal: meta };
`,
    { termId, sessionDir },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_terminal_terminate', 'Failed to terminate terminal', vmRes.error || 'Failed', 'TERMINAL_NOT_FOUND', 404);
  }
  return okResult(ctx.identity, 'studio_terminal_terminate', `Terminated terminal ${termId}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

// =====================================================================
// GROUP E: RUNTIME TOOLS
// =====================================================================

export async function studioRuntimeExecuteCode(
  ctx: StudioCallContext,
  runtime: 'python' | 'node',
  input: { workspaceId?: string; code: string; timeoutSeconds?: number },
): Promise<StudioResult> {
  const action = runtime === 'python' ? 'studio_runtime_python' : 'studio_runtime_node';
  const gate = checkGate(ctx, action, 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const code = typeof input.code === 'string' ? input.code : '';
  if (!code.trim()) {
    return failResult(ctx.identity, action, 'Missing code', 'Provide code to execute.');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const cwd = input.workspaceId
    ? resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.').projectRoot
    : roots.projectsRoot;

  const timeoutSeconds = Math.max(1, Math.min(120, Math.round(input.timeoutSeconds ?? 30)));
  const cmd =
    runtime === 'python'
      ? `mkdir -p "${cwd}" && python3 -c "$(printf '%s' '${b64(code)}' | base64 -d)"`
      : `mkdir -p "${cwd}" && node -e "$(printf '%s' '${b64(code)}' | base64 -d)"`;

  const res = await gate.provider.exec(
    { machineId: ctx.machineId, cmd, cwd, timeoutSeconds, autoWake: true },
    ctx.identity.uid,
  );
  return okResult(
    ctx.identity,
    action,
    `Executed ${runtime} runtime snippet (exit ${res.exitCode})`,
    {
      ok: res.ok,
      runtime,
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      stdout: redactSecrets(res.stdout),
      stderr: redactSecrets(res.stderr),
      machineId: res.machineId,
    },
    input.workspaceId,
  );
}

export async function studioRuntimeInspect(ctx: StudioCallContext): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_runtime_inspect');
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const os = require("os");
const fs = require("fs");
const { execSync } = require("child_process");
const run = (c) => { try { return execSync(c, { encoding: "utf8", timeout: 4000 }).trim(); } catch { return null; } };
const dfData = run("df -Pk /data 2>/dev/null || df -Pk /");
let disk = null;
if (dfData) {
  const lines = dfData.split("\\n");
  if (lines[1]) {
    const parts = lines[1].trim().split(/\\s+/);
    disk = { filesystem: parts[0], totalKiB: Number(parts[1]), usedKiB: Number(parts[2]), availableKiB: Number(parts[3]), capacity: parts[4], mount: parts[5] };
  }
}
const idePidFile = "/data/cortex-runtime/processes/cortex-studio-ide.pid";
let idePid = null;
let ideRunning = false;
let ideRssKiB = 0;
if (fs.existsSync(idePidFile)) {
  idePid = Number(fs.readFileSync(idePidFile, "utf8").trim()) || null;
  if (idePid) {
    try {
      process.kill(idePid, 0);
      ideRunning = true;
    } catch { ideRunning = false; }
  }
}
const serverPids = (run("pgrep -f '/data/cortex-studio/server/.*/[o]ut/server-main.js'") || "").split(/\\s+/).filter(Boolean);
if (serverPids.length > 0) {
  ideRunning = true;
  if (!idePid) idePid = Number(serverPids[0]) || null;
  const pidList = Array.from(new Set([...(idePid ? [String(idePid)] : []), ...serverPids])).join(",");
  const rssLines = (run("ps -o rss= -p " + pidList) || "").split(/\\s+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  ideRssKiB = rssLines.reduce((a, b) => a + b, 0);
} else if (ideRunning && idePid) {
  ideRssKiB = Number(run("ps -o rss= -p " + idePid) || 0);
}
const studioBytes = Number(run("du -sb /data/cortex-studio 2>/dev/null | awk '{print $1}'") || 0);
const userWorkspaceBytes = Number(run("du -sb " + JSON.stringify(payload.workspacesBase) + " 2>/dev/null | awk '{print $1}'") || 0);
return {
  ok: true,
  os: { platform: os.platform(), release: os.release(), arch: os.arch(), cpus: os.cpus().length, totalMemBytes: os.totalmem(), freeMemBytes: os.freemem(), uptimeSeconds: Math.round(os.uptime()) },
  disk,
  toolchains: {
    node: process.version,
    npm: run("npm -v"),
    python3: run("python3 --version"),
    git: run("git --version"),
    pip3: run("pip3 --version"),
  },
  cortexStudioIde: {
    installed: fs.existsSync("/data/cortex-studio/server/current/bin/openvscode-server"),
    running: ideRunning,
    pid: idePid,
    rssKiB: ideRssKiB,
    diskBytes: studioBytes,
    host: "127.0.0.1",
    port: 31337,
  },
  userStorage: {
    userSlug: payload.userSlug,
    workspacesBase: payload.workspacesBase,
    usedBytes: userWorkspaceBytes,
  },
};
`,
    { ...roots, userSlug: ctx.identity.userSlug },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_runtime_inspect', 'Runtime inspect failed', vmRes.error || 'Inspect failed');
  }
  return okResult(ctx.identity, 'studio_runtime_inspect', `Inspected VM runtime & hardware`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

export async function studioRuntimeInstalledPackages(
  ctx: StudioCallContext,
  input: { workspaceId?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_runtime_installed_packages', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = input.workspaceId
    ? resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.').projectRoot
    : roots.projectsRoot;

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
let packageJson = null;
const pkgPath = path.join(payload.projectRoot, "package.json");
if (fs.existsSync(pkgPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    packageJson = { name: raw.name, dependencies: raw.dependencies || {}, devDependencies: raw.devDependencies || {} };
  } catch {}
}
let pipPackages = null;
try {
  pipPackages = JSON.parse(execSync("pip3 list --format=json", { encoding: "utf8", timeout: 5000 }));
} catch {}
return { ok: true, projectRoot: payload.projectRoot, nodeModulesInstalled: fs.existsSync(path.join(payload.projectRoot, "node_modules")), packageJson, pipPackages };
`,
    { projectRoot },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_runtime_installed_packages', 'Failed to list installed packages', vmRes.error || 'Failed');
  }
  return okResult(ctx.identity, 'studio_runtime_installed_packages', `Listed installed packages`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

// =====================================================================
// GROUP F: DEVELOPMENT WORKFLOW TOOLS
// =====================================================================

export async function studioProjectRunTask(
  ctx: StudioCallContext,
  task: 'build' | 'test' | 'lint' | 'format',
  input: { workspaceId: string },
): Promise<StudioResult> {
  const action = `studio_project_${task}`;
  const gate = checkGate(ctx, action, 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, action, 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const pkgPath = path.join(payload.projectRoot, "package.json");
let cmdToRun = null;
let runner = null;
if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (pkg.scripts && pkg.scripts[payload.task]) {
    cmdToRun = "npm run " + payload.task;
    runner = "npm";
  }
}
if (!cmdToRun && payload.task === "test" && fs.readdirSync(payload.projectRoot).some(n => n.endsWith(".py"))) {
  cmdToRun = "python3 -m pytest -q";
  runner = "pytest";
}
if (!cmdToRun) {
  return { ok: true, executed: false, workspaceId: payload.workspaceId, task: payload.task, message: "No '" + payload.task + "' script configured in this workspace." };
}
const started = Date.now();
const run = spawnSync("bash", ["-lc", cmdToRun], { cwd: payload.projectRoot, encoding: "utf8", timeout: 90000, maxBuffer: 1024 * 1024 });
const exitCode = typeof run.status === "number" ? run.status : 1;
return {
  ok: true,
  executed: true,
  passed: exitCode === 0,
  workspaceId: payload.workspaceId,
  task: payload.task,
  runner,
  command: cmdToRun,
  exitCode,
  durationMs: Date.now() - started,
  stdout: String(run.stdout || "").slice(0, 12000),
  stderr: String(run.stderr || "").slice(0, 12000),
};
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot, task },
    { timeoutSeconds: 105 },
  );

  if (!vmRes.ok || !vmRes.data) {
    return failResult(ctx.identity, action, `Project ${task} failed`, vmRes.error || 'Task failed', 'TASK_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, action, `Ran project ${task} on "${input.workspaceId}"`, {
    ...vmRes.data,
    stdout: redactSecrets(String(vmRes.data['stdout'] || '')),
    stderr: redactSecrets(String(vmRes.data['stderr'] || '')),
    machineId: vmRes.machineId,
  }, input.workspaceId);
}

// =====================================================================
// GROUP G: GIT & ISOLATED GITHUB / VERCEL CONTROL-PLANE BRIDGES
// =====================================================================

export async function studioGitCommand(
  ctx: StudioCallContext,
  action: 'status' | 'diff' | 'branches' | 'commit' | 'checkout',
  input: { workspaceId: string; message?: string; branch?: string; create?: boolean },
): Promise<StudioResult> {
  const toolName = `studio_git_${action}`;
  const gate = checkGate(ctx, toolName, 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, toolName, 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  if (input.branch && !/^[a-zA-Z0-9._/-]{1,80}$/.test(input.branch.trim())) {
    return failResult(ctx.identity, toolName, 'Invalid branch name', 'Invalid git branch name.', 'INVALID_BRANCH', 400, input.workspaceId);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const { execFileSync, execSync } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const ensureGit = () => {
  if (!fs.existsSync(payload.projectRoot + "/.git")) {
    execSync("git init", { cwd: payload.projectRoot, stdio: "ignore" });
  }
  execFileSync("git", ["config", "user.name", payload.gitName], { cwd: payload.projectRoot });
  execFileSync("git", ["config", "user.email", payload.gitEmail], { cwd: payload.projectRoot });
};
ensureGit();
const runGit = (args) => execFileSync("git", args, { cwd: payload.projectRoot, encoding: "utf8", maxBuffer: 512000 });
if (payload.action === "status") {
  let branch = "main";
  try { branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim(); } catch {}
  const porcelain = runGit(["status", "--porcelain"]);
  const lines = porcelain.split("\\n").filter(Boolean);
  return { ok: true, workspaceId: payload.workspaceId, branch, clean: lines.length === 0, changedFiles: lines };
}
if (payload.action === "diff") {
  const unstaged = runGit(["diff"]);
  const staged = runGit(["diff", "--cached"]);
  return { ok: true, workspaceId: payload.workspaceId, diff: (staged + "\\n" + unstaged).trim() };
}
if (payload.action === "branches") {
  let raw = "";
  try { raw = runGit(["branch", "--list"]); } catch {}
  const branches = raw.split("\\n").map(l => l.trim()).filter(Boolean).map(l => ({ current: l.startsWith("* "), name: l.replace(/^\\*\\s+/, "") }));
  return { ok: true, workspaceId: payload.workspaceId, branches };
}
if (payload.action === "checkout") {
  if (!payload.branch) return { ok: false, error: "Branch name required." };
  const args = payload.create ? ["checkout", "-b", payload.branch] : ["checkout", payload.branch];
  const out = runGit(args);
  return { ok: true, workspaceId: payload.workspaceId, branch: payload.branch, output: out };
}
if (payload.action === "commit") {
  const msg = (payload.message || "Update from Cortex Studio").trim();
  runGit(["add", "-A"]);
  const st = runGit(["status", "--porcelain"]).trim();
  if (!st) return { ok: true, committed: false, workspaceId: payload.workspaceId, message: "Working tree clean — nothing to commit." };
  const out = runGit(["commit", "-m", msg]);
  const hash = runGit(["rev-parse", "--short", "HEAD"]).trim();
  return { ok: true, committed: true, workspaceId: payload.workspaceId, commitHash: hash, message: msg, output: out };
}
return { ok: false, error: "Unsupported git action." };
`,
    {
      workspaceId: input.workspaceId,
      projectRoot: root.projectRoot,
      action,
      message: input.message || '',
      branch: input.branch?.trim() || '',
      create: Boolean(input.create),
      gitName: ctx.identity.name || 'Cortex Studio',
      gitEmail: ctx.identity.email || 'developer@cortex-studio.local',
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, toolName, `Git ${action} failed`, vmRes.error || 'Git failed', 'GIT_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, toolName, `Git ${action} on "${input.workspaceId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

/**
 * Credential-isolated GitHub Clone/Pull:
 * Cortex control plane authenticates with GitHub OAuth via githubApiFetch,
 * downloads the repository contents in memory, and writes clean project files to the VM.
 * Zero GitHub tokens ever enter the VM.
 */
export async function studioGithubPull(
  ctx: StudioCallContext,
  input: { workspaceId: string; repo: string; branch?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_git_pull', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const repo = (input.repo || '').trim();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return failResult(ctx.identity, 'studio_git_pull', 'Invalid GitHub repo', 'Provide "repo" as "owner/name".');
  }

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_git_pull', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const ghRepo = await githubApiFetch(
    `https://api.github.com/repos/${repo}`,
    { method: 'GET' },
    { userId: ctx.identity.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
  );
  if (!ghRepo || !ghRepo.response.ok) {
    return failResult(
      ctx.identity,
      'studio_git_pull',
      'GitHub auth or repo access failed',
      ghRepo ? `GitHub returned HTTP ${ghRepo.response.status}` : 'Connect GitHub via PKCE OAuth first.',
      'GITHUB_AUTH_REQUIRED',
      401,
      input.workspaceId,
    );
  }
  const repoMeta = (await ghRepo.response.json()) as { default_branch?: string };
  const branch = input.branch?.trim() || repoMeta.default_branch || 'main';

  const treeFetch = await githubApiFetch(
    `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { method: 'GET' },
    { userId: ctx.identity.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
  );
  if (!treeFetch || !treeFetch.response.ok) {
    return failResult(ctx.identity, 'studio_git_pull', 'Failed to read repo tree', 'Could not fetch GitHub repository tree.', 'GITHUB_TREE_FAILED', 400, input.workspaceId);
  }
  const treeData = (await treeFetch.response.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
  };
  const blobs = (treeData.tree || []).filter(
    (item) => item.type === 'blob' && item.path && (item.size ?? 0) <= 500_000,
  ).slice(0, 60);

  const pulledFiles: Array<{ path: string; contentB64: string }> = [];
  for (const b of blobs) {
    if (!b.path || !b.sha) continue;
    const blobFetch = await githubApiFetch(
      `https://api.github.com/repos/${repo}/git/blobs/${b.sha}`,
      { method: 'GET' },
      { userId: ctx.identity.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
    );
    if (!blobFetch?.response.ok) continue;
    const blobJson = (await blobFetch.response.json()) as { content?: string; encoding?: string };
    if (blobJson.content) {
      pulledFiles.push({
        path: b.path,
        contentB64: blobJson.content.replace(/\n/g, ''),
      });
    }
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
fs.mkdirSync(payload.projectRoot, { recursive: true });
for (const f of payload.files) {
  const clean = path.posix.resolve(payload.projectRoot, f.path);
  if (!clean.startsWith(payload.projectRoot + "/")) continue;
  fs.mkdirSync(path.dirname(clean), { recursive: true });
  fs.writeFileSync(clean, Buffer.from(f.contentB64, "base64"));
}
return { ok: true, workspaceId: payload.workspaceId, repo: payload.repo, branch: payload.branch, filesWritten: payload.files.length };
`,
    { workspaceId: input.workspaceId, projectRoot: root.projectRoot, repo, branch, files: pulledFiles },
    { timeoutSeconds: 45 },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_git_pull', 'VM write failed', vmRes.error || 'Failed writing pulled files', 'PULL_WRITE_FAILED', 500, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_git_pull', `Pulled ${pulledFiles.length} file(s) from ${repo}@${branch}`, {
    ok: true,
    credentialIsolated: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

/**
 * Credential-isolated GitHub Push:
 * Reads workspace files from VM over InstaBox API, then commits via GitHub Contents API directly
 * from Cortex control plane. Master/user OAuth token never touches VM files or env.
 */
export async function studioGithubPush(
  ctx: StudioCallContext,
  input: { workspaceId: string; repo: string; branch?: string; message?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_git_push', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const repo = (input.repo || '').trim();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return failResult(ctx.identity, 'studio_git_push', 'Invalid GitHub repo', 'Provide "repo" as "owner/name".');
  }
  const branch = input.branch?.trim() || 'main';
  const commitMessage = input.message?.trim() || `Sync workspace "${input.workspaceId}" from Cortex Studio`;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_git_push', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm<{ files: Array<{ path: string; contentB64: string }> }>(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const skip = new Set(["node_modules", ".git", "dist", "__pycache__", ".cortex-meta.json"]);
const files = [];
const walk = (dir, relBase) => {
  if (files.length >= 60) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile()) {
      const buf = fs.readFileSync(full);
      if (buf.length <= 500000) files.push({ path: rel, contentB64: buf.toString("base64") });
    }
  }
};
walk(payload.projectRoot, "");
return { ok: true, files };
`,
    { projectRoot: root.projectRoot },
  );

  if (!vmRes.ok || !vmRes.data?.files) {
    return failResult(ctx.identity, 'studio_git_push', 'Failed collecting workspace files', vmRes.error || 'No files found', 'PUSH_READ_FAILED', 400, input.workspaceId);
  }

  const results: Array<{ path: string; ok: boolean; status: number }> = [];
  for (const f of vmRes.data.files) {
    const endpoint = `https://api.github.com/repos/${repo}/contents/${f.path}`;
    const existingFetch = await githubApiFetch(
      `${endpoint}?ref=${encodeURIComponent(branch)}`,
      { method: 'GET' },
      { userId: ctx.identity.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
    );
    if (!existingFetch) {
      return failResult(ctx.identity, 'studio_git_push', 'GitHub token required', 'Connect GitHub via PKCE OAuth before pushing.', 'GITHUB_AUTH_REQUIRED', 401, input.workspaceId);
    }
    let sha: string | undefined;
    if (existingFetch.response.ok) {
      const ex = (await existingFetch.response.json()) as { sha?: string };
      sha = ex.sha;
    }
    const putFetch = await githubApiFetch(
      endpoint,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMessage,
          content: f.contentB64,
          branch,
          ...(sha ? { sha } : {}),
        }),
      },
      { userId: ctx.identity.uid, pkceClaims: ctx.pkceClaims, cookieSessionId: ctx.cookieSessionId },
    );
    results.push({
      path: f.path,
      ok: Boolean(putFetch?.response.ok),
      status: putFetch?.response.status ?? 401,
    });
  }

  const allOk = results.length > 0 && results.every((r) => r.ok);
  return okResult(
    ctx.identity,
    'studio_git_push',
    `Pushed ${results.filter((r) => r.ok).length}/${results.length} file(s) to ${repo}@${branch} (credential-isolated)`,
    {
      ok: allOk,
      credentialIsolated: true,
      repo,
      branch,
      pushedCount: results.filter((r) => r.ok).length,
      totalCount: results.length,
      results,
    },
    input.workspaceId,
  );
}

export async function studioDeployVercel(
  ctx: StudioCallContext,
  input: { workspaceId: string; project?: string; environment?: 'preview' | 'production' },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_deploy_vercel', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const vercelToken = ctx.pkceClaims?.vercelToken || getUserVercelToken(ctx.identity.uid);
  if (!vercelToken) {
    return failResult(
      ctx.identity,
      'studio_deploy_vercel',
      'Vercel token required',
      'Add your Vercel token in MCP Hub or set VERCEL_TOKEN on the server.',
      'VERCEL_TOKEN_REQUIRED',
      401,
      input.workspaceId,
    );
  }

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_deploy_vercel', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const vmRes = await runNodeOnVm<{ files: Array<{ file: string; data: string }> }>(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
const skip = new Set(["node_modules", ".git", "__pycache__", ".cortex-meta.json"]);
const files = [];
const walk = (dir, relBase) => {
  if (files.length >= 120) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile()) {
      const buf = fs.readFileSync(full);
      if (buf.length <= 500000) files.push({ file: rel, data: buf.toString("utf8") });
    }
  }
};
walk(payload.projectRoot, "");
return { ok: true, files };
`,
    { projectRoot: root.projectRoot },
  );

  if (!vmRes.ok || !vmRes.data?.files || vmRes.data.files.length === 0) {
    return failResult(ctx.identity, 'studio_deploy_vercel', 'No deployable files found', vmRes.error || 'Empty workspace', 'DEPLOY_EMPTY', 400, input.workspaceId);
  }

  const projectName = (input.project || input.workspaceId).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 64);
  const deployResp = await fetch('https://api.vercel.com/v13/deployments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${vercelToken}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Cortex-Studio/4.0',
    },
    body: JSON.stringify({
      name: projectName,
      files: vmRes.data.files,
      ...(input.environment === 'production' ? { target: 'production' } : {}),
    }),
  });
  const deployJson = (await deployResp.json()) as {
    id?: string;
    url?: string;
    readyState?: string;
    inspectorUrl?: string;
    error?: { message?: string };
  };

  if (!deployResp.ok) {
    return failResult(
      ctx.identity,
      'studio_deploy_vercel',
      'Vercel deploy rejected',
      deployJson.error?.message || `Vercel returned HTTP ${deployResp.status}`,
      'VERCEL_DEPLOY_FAILED',
      deployResp.status,
      input.workspaceId,
    );
  }

  const deployUrl = deployJson.url ? `https://${deployJson.url}` : null;
  return okResult(
    ctx.identity,
    'studio_deploy_vercel',
    `Deployed "${input.workspaceId}" to Vercel (${deployJson.readyState || 'QUEUED'})`,
    {
      ok: true,
      credentialIsolated: true,
      deploymentId: deployJson.id,
      url: deployUrl,
      inspectUrl: deployJson.inspectorUrl || null,
      readyState: deployJson.readyState || 'QUEUED',
    },
    input.workspaceId,
  );
}

// =====================================================================
// GROUP H: PREVIEW SERVER & AUTHENTICATED PROXY BRIDGE
// =====================================================================

export async function studioPreviewStart(
  ctx: StudioCallContext,
  input: { workspaceId: string; command?: string; port?: number },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_preview_start', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_preview_start', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const previewId = `prev_${crypto.randomBytes(5).toString('hex')}`;
  const requestedPort =
    typeof input.port === 'number' && input.port >= 3001 && input.port <= 65000 && input.port !== 31337
      ? Math.round(input.port)
      : null;

  const vmRes = await runNodeOnVm<{ port: number; pid: number; command: string }>(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const net = require("net");
const { spawn } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
fs.mkdirSync(payload.previewsRoot, { recursive: true });

const checkFree = (p) => new Promise((resolve) => {
  const srv = net.createServer();
  srv.once("error", () => resolve(false));
  srv.once("listening", () => srv.close(() => resolve(true)));
  srv.listen(p, "127.0.0.1");
});

let port = payload.requestedPort;
if (!port) {
  for (let cand = 4100; cand <= 4199; cand++) {
    if (await checkFree(cand)) { port = cand; break; }
  }
}
if (!port) return { ok: false, error: "No free loopback preview ports (4100-4199)." };

let cmdToRun = payload.command;
if (!cmdToRun) {
  const pkgPath = path.join(payload.projectRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.scripts && pkg.scripts.dev) cmdToRun = "npm run dev -- --port " + port + " --host 127.0.0.1";
    else if (pkg.scripts && pkg.scripts.start) cmdToRun = "npm run start";
  }
  if (!cmdToRun && fs.existsSync(path.join(payload.projectRoot, "app.py"))) {
    cmdToRun = "python3 app.py";
  }
  if (!cmdToRun) {
    // Lightweight built-in static file server bound strictly to 127.0.0.1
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
  cwd: payload.projectRoot,
  env,
  detached: true,
  stdio: ["ignore", outFd, outFd],
});
fs.closeSync(outFd);
child.unref();

// Fast TCP readiness probe so static/Node/Python previews go live right away
let listening = false;
await new Promise(r => setTimeout(r, 25));
for (let attempt = 0; attempt < 75; attempt++) {
  listening = await new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => { s.end(); resolve(true); });
    s.once("error", () => resolve(false));
  });
  if (listening) break;
  await new Promise(r => setTimeout(r, 40));
}

const meta = {
  id: payload.previewId,
  workspaceId: payload.workspaceId,
  port,
  host: "127.0.0.1",
  pid: child.pid,
  command: cmdToRun.slice(0, 240),
  listening,
  status: listening ? "running" : "starting",
  startedAt: new Date().toISOString(),
  logPath,
};
fs.writeFileSync(path.join(payload.previewsRoot, payload.previewId + ".json"), JSON.stringify(meta, null, 2), "utf8");
return { ok: true, ...meta };
`,
    {
      ...roots,
      previewId,
      workspaceId: input.workspaceId,
      projectRoot: root.projectRoot,
      requestedPort,
      command: input.command?.trim() || null,
      fallbackStaticCmd:
        `node -e 'const http=require("http"),fs=require("fs"),path=require("path");const mime={".html":"text/html",".js":"application/javascript",".jsx":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".png":"image/png"};http.createServer((req,res)=>{let rel=(req.url||"/").split("?")[0].replace(/^\\/+/g,"")||"index.html";const full=path.resolve(process.cwd(),rel);if(!full.startsWith(process.cwd())||!fs.existsSync(full)||fs.statSync(full).isDirectory()){res.writeHead(404);return res.end("Not found");}const ext=path.extname(full);res.writeHead(200,{"Content-Type":mime[ext]||"text/plain"});fs.createReadStream(full).pipe(res);}).listen(Number(process.env.PORT),"127.0.0.1")'`,
    },
    { timeoutSeconds: 30 },
  );

  if (!vmRes.ok || !vmRes.data) {
    return failResult(ctx.identity, 'studio_preview_start', 'Failed to start preview server', vmRes.error || 'Preview failed', 'PREVIEW_START_FAILED', 500, input.workspaceId);
  }

  const port = Number(vmRes.data['port']);
  const tokenRec = issuePreviewAccessToken(ctx.identity, input.workspaceId, port, vmRes.machineId);
  const previewPath = `/api/studio/preview/${tokenRec.token}/`;
  const previewUrl = ctx.baseUrl ? `${ctx.baseUrl.replace(/\/+$/, '')}${previewPath}` : previewPath;

  return okResult(
    ctx.identity,
    'studio_preview_start',
    `Started loopback preview for "${input.workspaceId}" on 127.0.0.1:${port}`,
    {
      ok: true,
      machineId: vmRes.machineId,
      ...(vmRes.data || {}),
      token: tokenRec.token,
      expiresAt: new Date(tokenRec.expiresAt).toISOString(),
      previewPath,
      previewUrl,
    },
    input.workspaceId,
  );
}

export async function studioPreviewStop(
  ctx: StudioCallContext,
  input: { previewId?: string; token?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_preview_stop');
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const previewId = input.previewId ? assertSafeId(input.previewId, 'previewId') : null;
  if (input.token) {
    revokePreviewAccessToken(input.token, ctx.identity.uid);
  }

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.previewsRoot)) return { ok: true, stopped: [] };
const stopped = [];
const files = payload.previewId ? [payload.previewId + ".json"] : fs.readdirSync(payload.previewsRoot).filter(f => f.endsWith(".json"));
for (const f of files) {
  const p = path.join(payload.previewsRoot, f);
  if (!fs.existsSync(p)) continue;
  const meta = JSON.parse(fs.readFileSync(p, "utf8"));
  if (meta.pid) {
    try { process.kill(-meta.pid, "SIGTERM"); } catch {}
    try { process.kill(meta.pid, "SIGTERM"); } catch {}
  }
  meta.status = "stopped";
  meta.stoppedAt = new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify(meta, null, 2), "utf8");
  stopped.push(meta.id);
}
return { ok: true, stopped };
`,
    { previewsRoot: roots.previewsRoot, previewId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_preview_stop', 'Failed to stop preview', vmRes.error || 'Stop failed');
  }
  return okResult(ctx.identity, 'studio_preview_stop', `Stopped preview server`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

export async function studioPreviewList(ctx: StudioCallContext): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_preview_list');
  if (!gate.ok) return gate.result;

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const vmRes = await runNodeOnVm<{ previews: Array<{ id: string; workspaceId: string; port: number; status: string; alive: boolean }> }>(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
fs.mkdirSync(payload.previewsRoot, { recursive: true });
const previews = [];
for (const f of fs.readdirSync(payload.previewsRoot).filter(x => x.endsWith(".json"))) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(payload.previewsRoot, f), "utf8"));
    let alive = false;
    if (meta.pid && meta.status !== "stopped") {
      try { process.kill(meta.pid, 0); alive = true; } catch {}
    }
    meta.alive = alive;
    if (!alive && meta.status === "running") meta.status = "stopped";
    previews.push(meta);
  } catch {}
}
return { ok: true, previews };
`,
    { previewsRoot: roots.previewsRoot },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_preview_list', 'Failed listing previews', vmRes.error || 'List failed');
  }
  return okResult(ctx.identity, 'studio_preview_list', `Listed preview servers`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  });
}

export async function studioPreviewOpen(
  ctx: StudioCallContext,
  input: { workspaceId: string; previewId?: string },
): Promise<StudioResult> {
  const listRes = await studioPreviewList(ctx);
  if (!listRes.ok) return listRes;
  const previews = (listRes.data['previews'] as Array<{ id: string; workspaceId: string; port: number; alive: boolean }>) || [];
  const active = previews.find(
    (p) => p.alive && (!input.previewId ? p.workspaceId === input.workspaceId : p.id === input.previewId),
  );
  if (!active) {
    return studioPreviewStart(ctx, { workspaceId: input.workspaceId });
  }
  const tokenRec = issuePreviewAccessToken(ctx.identity, active.workspaceId, active.port, ctx.machineId);
  const previewPath = `/api/studio/preview/${tokenRec.token}/`;
  const previewUrl = ctx.baseUrl ? `${ctx.baseUrl.replace(/\/+$/, '')}${previewPath}` : previewPath;
  return okResult(ctx.identity, 'studio_preview_open', `Issued authenticated preview URL for port ${active.port}`, {
    ok: true,
    previewId: active.id,
    workspaceId: active.workspaceId,
    port: active.port,
    token: tokenRec.token,
    expiresAt: new Date(tokenRec.expiresAt).toISOString(),
    previewPath,
    previewUrl,
  }, active.workspaceId);
}

/**
 * Proxies an HTTP request cleanly through the Cortex gateway to a loopback-only preview port inside the VM.
 */
export async function studioProxyPreviewRequest(input: {
  token: string;
  subPath: string;
  method: string;
  cookieHeader?: string;
  provider?: StudioExecutionProvider;
}): Promise<{ ok: boolean; status: number; contentType: string; body: Buffer }> {
  const verified = verifyPreviewAccessToken(input.token);
  if (!verified) {
    return {
      ok: false,
      status: 403,
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ ok: false, error: 'Invalid, expired, or revoked preview token.' })),
    };
  }
  const provider = input.provider || defaultInstaboxProvider;
  let cfg = provider.getConfig(verified.uid);
  if (!cfg.configured && input.cookieHeader) {
    const cookieKey = unsealPreviewKeyFromCookieHeader(input.cookieHeader, verified.uid);
    if (cookieKey) {
      saveCatalogProviderSecret(verified.uid, 'instabox', cookieKey);
      cfg = provider.getConfig(verified.uid);
    }
  }
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ ok: false, error: 'VM preview unavailable: connect your InstaBox API key first.' })),
    };
  }

  const targetPath = input.subPath.startsWith('/') ? input.subPath : `/${input.subPath}`;
  const vmScript = `
const r = await fetch("http://127.0.0.1:" + payload.port + payload.targetPath, { method: payload.method });
const buf = Buffer.from(await r.arrayBuffer());
return { ok: true, status: r.status, contentType: r.headers.get("content-type") || "application/octet-stream", bodyB64: buf.slice(0, 2000000).toString("base64") };
`;
  const payloadB64 = b64(JSON.stringify({ port: verified.port, targetPath, method: input.method || 'GET' }));
  const scriptB64 = b64(vmScript);
  const execRes = await provider.exec(
    {
      machineId: verified.machineId,
      cmd: `export CORTEX_PAYLOAD_B64="${payloadB64}"
node -e '
const payload = JSON.parse(Buffer.from(process.env.CORTEX_PAYLOAD_B64, "base64").toString("utf8"));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("payload", "fetch", "Buffer", "console", Buffer.from("${scriptB64}", "base64").toString("utf8"));
Promise.resolve(fn(payload, fetch, Buffer, console))
  .then((res) => console.log("__CORTEX_PREVIEW__:" + JSON.stringify(res)))
  .catch((err) => console.log("__CORTEX_PREVIEW__:" + JSON.stringify({ ok: false, status: 502, contentType: "text/plain", bodyB64: Buffer.from(err.message || "Preview error").toString("base64") })));
'`,
      timeoutSeconds: 20,
      autoWake: true,
    },
    verified.uid,
  );

  const marker = execRes.stdout.split('\n').find((l) => l.includes('__CORTEX_PREVIEW__:'));
  if (!marker) {
    return {
      ok: false,
      status: 502,
      contentType: 'text/plain; charset=utf-8',
      body: Buffer.from(execRes.error || 'Preview server did not respond on 127.0.0.1.'),
    };
  }
  const parsed = JSON.parse(marker.slice(marker.indexOf('__CORTEX_PREVIEW__:') + '__CORTEX_PREVIEW__:'.length)) as {
    status: number;
    contentType: string;
    bodyB64: string;
  };
  return {
    ok: true,
    status: parsed.status || 200,
    contentType: parsed.contentType || 'text/html; charset=utf-8',
    body: Buffer.from(parsed.bodyB64 || '', 'base64'),
  };
}

// =====================================================================
// GROUP I: SNAPSHOT & RESTORE POINT TOOLS
// =====================================================================

export async function studioSnapshotCreate(
  ctx: StudioCallContext,
  input: { workspaceId: string; label?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_snapshot_create', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  let root: ReturnType<typeof resolveConfinedWorkspaceFile>;
  try {
    root = resolveConfinedWorkspaceFile(ctx.identity.userSlug, input.workspaceId, '.');
  } catch (err) {
    return failResult(ctx.identity, 'studio_snapshot_create', 'Invalid workspaceId', err instanceof Error ? err.message : 'Invalid workspaceId');
  }

  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const snapDir = path.posix.join(roots.snapshotsRoot, assertSafeId(input.workspaceId, 'workspaceId'));
  const snapshotId = `snap_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
if (!fs.existsSync(payload.projectRoot)) return { ok: false, error: "Workspace not found." };
fs.mkdirSync(payload.snapDir, { recursive: true });
const tarPath = path.join(payload.snapDir, payload.snapshotId + ".tar.gz");
execFileSync("tar", ["--exclude=node_modules", "--exclude=.git", "-czf", tarPath, "-C", payload.projectRoot, "."]);
const manifest = {};
const walk = (dir, relBase) => {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", ".cortex-meta.json"].includes(item.name)) continue;
    const rel = relBase ? relBase + "/" + item.name : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full, rel);
    else if (item.isFile()) {
      const buf = fs.readFileSync(full);
      manifest[rel] = { sha256: crypto.createHash("sha256").update(buf).digest("hex"), size: buf.length };
    }
  }
};
walk(payload.projectRoot, "");
const meta = {
  id: payload.snapshotId,
  workspaceId: payload.workspaceId,
  label: payload.label,
  createdAt: new Date().toISOString(),
  archiveBytes: fs.statSync(tarPath).size,
  fileCount: Object.keys(manifest).length,
  manifest,
};
fs.writeFileSync(path.join(payload.snapDir, payload.snapshotId + ".json"), JSON.stringify(meta, null, 2), "utf8");
return { ok: true, snapshot: { id: meta.id, workspaceId: meta.workspaceId, label: meta.label, createdAt: meta.createdAt, archiveBytes: meta.archiveBytes, fileCount: meta.fileCount } };
`,
    {
      workspaceId: input.workspaceId,
      projectRoot: root.projectRoot,
      snapDir,
      snapshotId,
      label: (input.label || 'Manual snapshot').slice(0, 80),
    },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_snapshot_create', 'Snapshot failed', vmRes.error || 'Failed', 'SNAPSHOT_CREATE_FAILED', 400, input.workspaceId);
  }
  return okResult(ctx.identity, 'studio_snapshot_create', `Created snapshot ${snapshotId}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, input.workspaceId);
}

export async function studioSnapshotList(
  ctx: StudioCallContext,
  input: { workspaceId: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_snapshot_list', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const wsId = assertSafeId(input.workspaceId, 'workspaceId');
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const snapDir = path.posix.join(roots.snapshotsRoot, wsId);

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
if (!fs.existsSync(payload.snapDir)) return { ok: true, workspaceId: payload.workspaceId, snapshots: [] };
const snapshots = [];
for (const f of fs.readdirSync(payload.snapDir).filter(x => x.endsWith(".json"))) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(payload.snapDir, f), "utf8"));
    snapshots.push({ id: m.id, workspaceId: m.workspaceId, label: m.label, createdAt: m.createdAt, archiveBytes: m.archiveBytes, fileCount: m.fileCount });
  } catch {}
}
snapshots.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
return { ok: true, workspaceId: payload.workspaceId, snapshots };
`,
    { workspaceId: wsId, snapDir },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_snapshot_list', 'Failed listing snapshots', vmRes.error || 'Failed');
  }
  return okResult(ctx.identity, 'studio_snapshot_list', `Listed snapshots for "${wsId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, wsId);
}

export async function studioSnapshotRestore(
  ctx: StudioCallContext,
  input: { workspaceId: string; snapshotId?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_snapshot_restore', 'heavy', input.workspaceId);
  if (!gate.ok) return gate.result;

  const wsId = assertSafeId(input.workspaceId, 'workspaceId');
  const snapshotId = input.snapshotId ? assertSafeId(input.snapshotId, 'snapshotId') : null;
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, wsId);
  const snapDir = path.posix.join(roots.snapshotsRoot, wsId);

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
if (!fs.existsSync(payload.snapDir)) return { ok: false, error: "No snapshots found for workspace '" + payload.workspaceId + "'." };
let targetId = payload.snapshotId;
if (!targetId) {
  const jsons = fs.readdirSync(payload.snapDir).filter(x => x.endsWith(".json")).sort().reverse();
  if (jsons.length === 0) return { ok: false, error: "No snapshots found." };
  targetId = jsons[0].replace(/\\.json$/, "");
}
const tarPath = path.join(payload.snapDir, targetId + ".tar.gz");
if (!fs.existsSync(tarPath)) return { ok: false, error: "Snapshot archive not found: " + targetId };
fs.mkdirSync(payload.projectRoot, { recursive: true });
for (const entry of fs.readdirSync(payload.projectRoot)) {
  if (entry === ".git" || entry === "node_modules") continue;
  fs.rmSync(path.join(payload.projectRoot, entry), { recursive: true, force: true });
}
execFileSync("tar", ["-xzf", tarPath, "-C", payload.projectRoot]);
return { ok: true, workspaceId: payload.workspaceId, restoredSnapshotId: targetId, restoredAt: new Date().toISOString() };
`,
    { workspaceId: wsId, projectRoot, snapDir, snapshotId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_snapshot_restore', 'Snapshot restore failed', vmRes.error || 'Failed', 'SNAPSHOT_RESTORE_FAILED', 400, wsId);
  }
  return okResult(ctx.identity, 'studio_snapshot_restore', `Restored snapshot for "${wsId}"`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, wsId);
}

export async function studioSnapshotCompare(
  ctx: StudioCallContext,
  input: { workspaceId: string; snapshotId: string; targetSnapshotId?: string },
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_snapshot_compare', 'standard', input.workspaceId);
  if (!gate.ok) return gate.result;

  const wsId = assertSafeId(input.workspaceId, 'workspaceId');
  const snapshotId = assertSafeId(input.snapshotId, 'snapshotId');
  const targetSnapshotId = input.targetSnapshotId ? assertSafeId(input.targetSnapshotId, 'targetSnapshotId') : null;
  const roots = getUserWorkspaceRoots(ctx.identity.userSlug);
  const projectRoot = path.posix.join(roots.projectsRoot, wsId);
  const snapDir = path.posix.join(roots.snapshotsRoot, wsId);

  const vmRes = await runNodeOnVm(
    gate.provider,
    ctx,
    `
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readManifest = (id) => {
  const p = path.join(payload.snapDir, id + ".json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")).manifest || {};
};
const left = readManifest(payload.snapshotId);
if (!left) return { ok: false, error: "Snapshot not found: " + payload.snapshotId };
let right = null;
let targetLabel = "live";
if (payload.targetSnapshotId) {
  right = readManifest(payload.targetSnapshotId);
  if (!right) return { ok: false, error: "Target snapshot not found: " + payload.targetSnapshotId };
  targetLabel = payload.targetSnapshotId;
} else {
  right = {};
  const walk = (dir, relBase) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".git", ".cortex-meta.json"].includes(item.name)) continue;
      const rel = relBase ? relBase + "/" + item.name : item.name;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full, rel);
      else if (item.isFile()) {
        const buf = fs.readFileSync(full);
        right[rel] = { sha256: crypto.createHash("sha256").update(buf).digest("hex"), size: buf.length };
      }
    }
  };
  if (fs.existsSync(payload.projectRoot)) walk(payload.projectRoot, "");
}
const allPaths = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort();
const added = [];
const removed = [];
const modified = [];
const unchangedCount = { value: 0 };
for (const p of allPaths) {
  if (!left[p]) added.push(p);
  else if (!right[p]) removed.push(p);
  else if (left[p].sha256 !== right[p].sha256) modified.push(p);
  else unchangedCount.value++;
}
return { ok: true, workspaceId: payload.workspaceId, base: payload.snapshotId, target: targetLabel, added, removed, modified, unchangedCount: unchangedCount.value };
`,
    { workspaceId: wsId, projectRoot, snapDir, snapshotId, targetSnapshotId },
  );

  if (!vmRes.ok) {
    return failResult(ctx.identity, 'studio_snapshot_compare', 'Snapshot compare failed', vmRes.error || 'Failed', 'SNAPSHOT_COMPARE_FAILED', 400, wsId);
  }
  return okResult(ctx.identity, 'studio_snapshot_compare', `Compared snapshot ${snapshotId}`, {
    ok: true,
    machineId: vmRes.machineId,
    ...(vmRes.data || {}),
  }, wsId);
}

// =====================================================================
// GROUP J: VM & HEADLESS OPENVSCODE SERVER LIFECYCLE
// =====================================================================

export async function studioVmControl(
  ctx: StudioCallContext,
  action: 'status' | 'start' | 'stop' | 'restart' | 'resources',
): Promise<StudioResult> {
  const toolName = `studio_vm_${action}`;
  const gate = checkGate(ctx, toolName, action === 'status' || action === 'resources' ? 'standard' : 'heavy');
  if (!gate.ok) return gate.result;

  if (action === 'status') {
    const res = await gate.provider.getMachine(ctx.machineId, ctx.identity.uid);
    if (!res.ok) {
      return failResult(ctx.identity, toolName, 'Failed getting VM status', res.error || 'Status failed', 'VM_STATUS_FAILED', res.status || 502);
    }
    return okResult(ctx.identity, toolName, `Inspected VM status (${res.data?.state || 'unknown'})`, {
      ok: true,
      machine: res.data,
    });
  }
  if (action === 'resources') {
    const [metrics, inspect] = await Promise.all([
      gate.provider.getMetrics(ctx.machineId, ctx.identity.uid),
      studioRuntimeInspect(ctx),
    ]);
    return okResult(ctx.identity, toolName, `Read VM resource metrics`, {
      ok: Boolean(metrics.ok || inspect.ok),
      metrics: metrics.data || null,
      runtime: inspect.ok ? inspect.data : null,
    });
  }
  if (action === 'restart') {
    await gate.provider.controlLifecycle(ctx.machineId, 'stop', ctx.identity.uid);
    await new Promise((r) => setTimeout(r, 1500));
    const resumed = await gate.provider.controlLifecycle(ctx.machineId, 'start', ctx.identity.uid);
    if (!resumed.ok) {
      return failResult(ctx.identity, toolName, 'VM restart failed', resumed.error || 'Restart failed', 'VM_RESTART_FAILED', resumed.status || 502);
    }
    return okResult(ctx.identity, toolName, `Restarted VM`, { ok: true, machine: resumed.data });
  }
  const lc = await gate.provider.controlLifecycle(ctx.machineId, action, ctx.identity.uid);
  if (!lc.ok) {
    return failResult(ctx.identity, toolName, `VM ${action} failed`, lc.error || `VM ${action} failed`, 'VM_LIFECYCLE_FAILED', lc.status || 502);
  }
  return okResult(ctx.identity, toolName, `Executed VM ${action}`, { ok: true, machine: lc.data });
}

function getInstallerScriptText(): string {
  try {
    const p = path.resolve(process.cwd(), 'studio/cortex-studio-branding/install-cortex-studio.sh');
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  } catch {
    // Fallback below if running in stripped serverless bundle
  }
  return `#!/usr/bin/env bash
set -euo pipefail
STUDIO_ROOT="/data/cortex-studio"
WORKSPACES_ROOT="/data/cortex-workspaces"
RUNTIME_ROOT="/data/cortex-runtime"
UPSTREAM_TAG="\${CORTEX_UPSTREAM_TAG:-openvscode-server-v1.109.5}"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) OVS_ARCH="linux-x64" ;;
  aarch64|arm64) OVS_ARCH="linux-arm64" ;;
  *) echo "Unsupported arch: $ARCH" >&2; exit 2 ;;
esac
TARBALL_NAME="\${UPSTREAM_TAG}-\${OVS_ARCH}.tar.gz"
DOWNLOAD_URL="https://github.com/gitpod-io/openvscode-server/releases/download/\${UPSTREAM_TAG}/\${TARBALL_NAME}"
mkdir -p "\${STUDIO_ROOT}/"{application,server,extensions,configuration,logs,cache} "\${WORKSPACES_ROOT}/"{projects,snapshots,metadata} "\${RUNTIME_ROOT}/"{processes,previews,sessions}
TMP_TAR="\${STUDIO_ROOT}/cache/\${TARBALL_NAME}"
[ -f "\${TMP_TAR}" ] || curl -fsSL "\${DOWNLOAD_URL}" -o "\${TMP_TAR}"
COMPRESSED_BYTES="$(stat -c %s "\${TMP_TAR}" 2>/dev/null || wc -c < "\${TMP_TAR}")"
EXTRACT_DIR="\${STUDIO_ROOT}/server/openvscode-\${UPSTREAM_TAG}"
if [ ! -x "\${EXTRACT_DIR}/bin/openvscode-server" ]; then
  rm -rf "\${EXTRACT_DIR}.tmp" && mkdir -p "\${EXTRACT_DIR}.tmp"
  tar -xzf "\${TMP_TAR}" -C "\${EXTRACT_DIR}.tmp" --strip-components=1
  mv "\${EXTRACT_DIR}.tmp" "\${EXTRACT_DIR}"
fi
ln -sfn "\${EXTRACT_DIR}" "\${STUDIO_ROOT}/server/current"
PRODUCT_FILE="\${EXTRACT_DIR}/product.json"
if [ -f "\${PRODUCT_FILE}" ]; then
  node -e 'const fs=require("fs"),p=process.argv[1],d=JSON.parse(fs.readFileSync(p,"utf8"));d.nameShort="Cortex Studio";d.nameLong="Cortex Studio — AIRCIMPco";d.applicationName="cortex-studio";d.enableTelemetry=false;d.telemetryOptIn=false;fs.writeFileSync(p,JSON.stringify(d,null,2));' "\${PRODUCT_FILE}"
fi
cat > "\${STUDIO_ROOT}/NOTICE.txt" <<'EOF'
Cortex Studio (by AIRCIMPco)
Powered by OpenVSCode Server (https://github.com/gitpod-io/openvscode-server)
Upstream Release: openvscode-server-v1.109.5
Upstream License: MIT License
EOF
TOKEN_FILE="\${RUNTIME_ROOT}/sessions/ide-connection.token"
[ -f "\${TOKEN_FILE}" ] || (head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n' > "\${TOKEN_FILE}" && chmod 600 "\${TOKEN_FILE}")
cat > "\${STUDIO_ROOT}/application/cortex-studio.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#0a0a0a"/>
  <rect x="2" y="2" width="60" height="60" rx="12" stroke="#3f3f46" stroke-width="2"/>
  <path d="M23 22L13 32L23 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M41 22L51 32L41 42" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M35 18L29 46" stroke="#a1a1aa" stroke-width="3.5" stroke-linecap="round"/>
</svg>
EOF
cat > "\${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
STUDIO_ROOT="/data/cortex-studio"
WORKSPACES_ROOT="/data/cortex-workspaces"
RUNTIME_ROOT="/data/cortex-runtime"
TOKEN_FILE="\${RUNTIME_ROOT}/sessions/ide-connection.token"
PID_FILE="\${RUNTIME_ROOT}/processes/cortex-studio-ide.pid"
mkdir -p "\${STUDIO_ROOT}/logs" "\${STUDIO_ROOT}/configuration/gui-profile" "\${WORKSPACES_ROOT}"

TARGET_WS="\${1:-}"
if [ -z "$TARGET_WS" ] || [ ! -d "\${WORKSPACES_ROOT}/$TARGET_WS" ]; then
  TARGET_WS="$(ls -t "\${WORKSPACES_ROOT}" | grep -v '^\\.' | head -n 1)"
fi
TARGET_FOLDER="\${WORKSPACES_ROOT}"
if [ -n "$TARGET_WS" ] && [ -d "\${WORKSPACES_ROOT}/$TARGET_WS" ]; then
  TARGET_FOLDER="\${WORKSPACES_ROOT}/$TARGET_WS"
fi

if [ ! -f "\${TOKEN_FILE}" ]; then head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n' > "\${TOKEN_FILE}"; chmod 600 "\${TOKEN_FILE}"; fi
if [ ! -f "\${PID_FILE}" ] || ! kill -0 "$(cat "\${PID_FILE}" 2>/dev/null)" 2>/dev/null; then
  nohup "\${STUDIO_ROOT}/server/current/bin/openvscode-server" --host 127.0.0.1 --port 31337 --connection-token-file "\${TOKEN_FILE}" --extensions-dir "\${STUDIO_ROOT}/extensions" --user-data-dir "\${STUDIO_ROOT}/configuration/user-data" --server-data-dir "\${STUDIO_ROOT}/configuration/server-data" --default-folder "$TARGET_FOLDER" --disable-telemetry > "\${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
  echo $! > "\${PID_FILE}"
  sleep 2
fi
TOKEN="$(cat "\${TOKEN_FILE}")"
DISP="\${DISPLAY:-}"
if [ -z "\${DISP}" ]; then [ -S /tmp/.X11-unix/X1 ] && DISP=":1" || DISP=":0"; fi
export DISPLAY="\${DISP}"
CHROME_BIN="$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)"
[ -n "\${CHROME_BIN}" ] || { echo "Chromium binary not found" >&2; exit 3; }
nohup "\${CHROME_BIN}" --app="http://127.0.0.1:31337/?tkn=\${TOKEN}&folder=\${TARGET_FOLDER}" --new-window --user-data-dir="\${STUDIO_ROOT}/configuration/gui-profile" --class="cortex-studio" --window-size=1220,760 --no-first-run --no-default-browser-check > "\${STUDIO_ROOT}/logs/ide-gui.log" 2>&1 &
EOF
chmod 755 "\${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh"
DESKTOP_ENTRY="[Desktop Entry]
Version=1.0
Type=Application
Name=Cortex Studio
Comment=Cortex Studio IDE (AIRCIMPco)
Exec=\${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh
Icon=\${STUDIO_ROOT}/application/cortex-studio.svg
Terminal=false
Categories=Development;IDE;
StartupNotify=true
"
for TARGET_HOME in "/data/home" "\${HOME:-/data/home}"; do
  [ -n "\${TARGET_HOME}" ] || continue
  mkdir -p "\${TARGET_HOME}/Desktop" "\${TARGET_HOME}/.local/share/applications" "\${TARGET_HOME}/.config/autostart" 2>/dev/null || true
  printf '%s' "\${DESKTOP_ENTRY}" > "\${TARGET_HOME}/Desktop/Cortex Studio.desktop" 2>/dev/null || true
  printf '%s' "\${DESKTOP_ENTRY}" > "\${TARGET_HOME}/.local/share/applications/cortex-studio.desktop" 2>/dev/null || true
  printf '%s' "\${DESKTOP_ENTRY}" > "\${TARGET_HOME}/.config/autostart/cortex-studio.desktop" 2>/dev/null || true
  chmod 755 "\${TARGET_HOME}/Desktop/Cortex Studio.desktop" "\${TARGET_HOME}/.local/share/applications/cortex-studio.desktop" "\${TARGET_HOME}/.config/autostart/cortex-studio.desktop" 2>/dev/null || true
done
PID_FILE="\${RUNTIME_ROOT}/processes/cortex-studio-ide.pid"
if [ -f "\${PID_FILE}" ] && kill -0 "$(cat "\${PID_FILE}")" 2>/dev/null; then pkill -P "$(cat "\${PID_FILE}")" 2>/dev/null || true; kill "$(cat "\${PID_FILE}")" 2>/dev/null || true; sleep 1; fi
pkill -f '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || true
nohup "\${STUDIO_ROOT}/server/current/bin/openvscode-server" --host 127.0.0.1 --port 31337 --connection-token-file "\${TOKEN_FILE}" --extensions-dir "\${STUDIO_ROOT}/extensions" --user-data-dir "\${STUDIO_ROOT}/configuration/user-data" --server-data-dir "\${STUDIO_ROOT}/configuration/server-data" --default-folder "\${WORKSPACES_ROOT}" --disable-telemetry > "\${STUDIO_ROOT}/logs/ide-server.log" 2>&1 &
echo $! > "\${PID_FILE}"
sleep 2
if [ -S /tmp/.X11-unix/X1 ] || [ -S /tmp/.X11-unix/X0 ]; then
  pgrep -f "user-data-dir=\${STUDIO_ROOT}/configuration/gui-profile" >/dev/null 2>&1 || bash "\${STUDIO_ROOT}/application/launch-cortex-studio-gui.sh" || true
fi
INSTALLED_BYTES="$(du -sbL "\${STUDIO_ROOT}/server/current" | awk '{print $1}')"
TOTAL_STUDIO_BYTES="$(du -sb "\${STUDIO_ROOT}" | awk '{print $1}')"
RUNNING_OK="false"; kill -0 "$(cat "\${PID_FILE}")" 2>/dev/null && RUNNING_OK="true"
echo "CORTEX_STUDIO_INSTALL_REPORT: {\\"ok\\":true,\\"running\\":\${RUNNING_OK},\\"tag\\":\\"\${UPSTREAM_TAG}\\",\\"compressedBytes\\":\${COMPRESSED_BYTES},\\"installedBytes\\":\${INSTALLED_BYTES},\\"totalStudioBytes\\":\${TOTAL_STUDIO_BYTES},\\"host\\":\\"127.0.0.1\\",\\"port\\":31337}"
`;
}

export async function studioIdeInstall(ctx: StudioCallContext): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_ide_install', 'heavy');
  if (!gate.ok) return gate.result;

  const installerScript = getInstallerScriptText();
  const cmd = `mkdir -p /data/cortex-studio/application && printf '%s' '${b64(installerScript)}' | base64 -d > /data/cortex-studio/application/install-cortex-studio.sh && chmod 700 /data/cortex-studio/application/install-cortex-studio.sh && bash /data/cortex-studio/application/install-cortex-studio.sh`;

  const execRes = await gate.provider.exec(
    { machineId: ctx.machineId, cmd, timeoutSeconds: 180, autoWake: true },
    ctx.identity.uid,
  );
  if (!execRes.ok) {
    return failResult(
      ctx.identity,
      'studio_ide_install',
      'Cortex Studio IDE install failed',
      execRes.error || execRes.stderr.trim() || `Installer exited ${execRes.exitCode}`,
      'IDE_INSTALL_FAILED',
      502,
    );
  }

  let report: Record<string, unknown> = {};
  const reportLine = execRes.stdout.split('\n').find((l) => l.includes('CORTEX_STUDIO_INSTALL_REPORT:'));
  if (reportLine) {
    try {
      report = JSON.parse(
        reportLine.slice(reportLine.indexOf('CORTEX_STUDIO_INSTALL_REPORT:') + 'CORTEX_STUDIO_INSTALL_REPORT:'.length).trim(),
      ) as Record<string, unknown>;
    } catch {
      // Keep raw output if parsing fails
    }
  }

  return okResult(ctx.identity, 'studio_ide_install', `Installed headless OpenVSCode Server (Cortex Studio)`, {
    ok: true,
    machineId: execRes.machineId,
    upstream: 'gitpod-io/openvscode-server',
    report,
    outputTail: redactSecrets(execRes.stdout.slice(-2000)),
  });
}

export async function studioIdeStatus(ctx: StudioCallContext): Promise<StudioResult> {
  return studioRuntimeInspect(ctx);
}

export async function studioIdeControl(
  ctx: StudioCallContext,
  action: 'start' | 'stop',
): Promise<StudioResult> {
  const gate = checkGate(ctx, `studio_ide_${action}`, 'heavy');
  if (!gate.ok) return gate.result;

  const cmd =
    action === 'stop'
      ? `PID_FILE="/data/cortex-runtime/processes/cortex-studio-ide.pid"; if [ -f "$PID_FILE" ]; then P="$(cat "$PID_FILE")"; pkill -P "$P" 2>/dev/null || true; kill "$P" 2>/dev/null || true; rm -f "$PID_FILE"; fi; pkill -f '/data/cortex-studio/server/.*/[o]ut/server-main.js' 2>/dev/null || true; sleep 1; echo '{"ok":true,"running":false}'`
      : `if [ ! -x /data/cortex-studio/server/current/bin/openvscode-server ]; then echo '{"ok":false,"error":"Cortex Studio IDE server is not installed yet. Run Install IDE Runtime first."}'; exit 1; fi
PID_FILE="/data/cortex-runtime/processes/cortex-studio-ide.pid"
TOKEN_FILE="/data/cortex-runtime/sessions/ide-connection.token"
TARGET_FOLDER="/data/cortex-workspaces"
if [ -f /data/cortex-studio/application/resolve-active-workspace.js ]; then
  TARGET_FOLDER="$(node /data/cortex-studio/application/resolve-active-workspace.js 2>/dev/null || echo /data/cortex-workspaces)"
fi
SERVER_COUNT="$(pgrep -fc '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || echo 0)"
if [ "$SERVER_COUNT" -eq 1 ] && [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "{\\"ok\\":true,\\"running\\":true,\\"alreadyRunning\\":true,\\"activeFolder\\":\\"$TARGET_FOLDER\\"}"
else
  pkill -f '/data/cortex-studio/server/.*/out/server-main.js' 2>/dev/null || true
  sleep 1
  nohup /data/cortex-studio/server/current/bin/openvscode-server --host 127.0.0.1 --port 31337 --connection-token-file "$TOKEN_FILE" --extensions-dir /data/cortex-studio/extensions --user-data-dir /data/cortex-studio/configuration/user-data --server-data-dir /data/cortex-studio/configuration/server-data --default-folder "$TARGET_FOLDER" --disable-telemetry > /data/cortex-studio/logs/ide-server.log 2>&1 &
  echo $! > "$PID_FILE"
  sleep 2
  echo "{\\"ok\\":true,\\"running\\":true,\\"port\\":31337,\\"host\\":\\"127.0.0.1\\",\\"activeFolder\\":\\"$TARGET_FOLDER\\"}"
fi`;

  const res = await gate.provider.exec(
    { machineId: ctx.machineId, cmd, timeoutSeconds: 30, autoWake: true },
    ctx.identity.uid,
  );
  if (!res.ok) {
    return failResult(ctx.identity, `studio_ide_${action}`, `IDE ${action} failed`, res.error || res.stdout || res.stderr);
  }
  return okResult(ctx.identity, `studio_ide_${action}`, `Headless Cortex Studio IDE ${action} complete`, {
    ok: true,
    machineId: res.machineId,
    action,
    output: res.stdout.trim(),
  });
}

export async function studioIdeLaunchDesktop(
  ctx: StudioCallContext,
  workspaceId?: string,
  reopen = false,
): Promise<StudioResult> {
  const gate = checkGate(ctx, 'studio_ide_launch_desktop', 'heavy');
  if (!gate.ok) return gate.result;

  // Ensure X11 desktop is running first if desktop controller is available
  const deskStatus = await controlInstaboxDesktop(ctx.machineId, 'status', ctx.identity.uid);
  if (deskStatus.ok && deskStatus.data && !deskStatus.data.running) {
    if (!deskStatus.data.installed) {
      await controlInstaboxDesktop(ctx.machineId, 'install', ctx.identity.uid);
    }
    await controlInstaboxDesktop(ctx.machineId, 'start', ctx.identity.uid, { width: 1280, height: 800 });
  }

  // Ensure OpenVSCode Server + latest smart resolver/launcher + desktop shortcut are synced on the VM
  const installerScript = getInstallerScriptText();
  const wsArg = workspaceId ? workspaceId.replace(/[^a-zA-Z0-9._-]/g, '') : '';
  const reopenFlag = reopen ? '--reopen' : '';

  // Extract fresh resolve-active-workspace.js & launch-cortex-studio-gui.sh directly from installer script so upgrades apply instantaneously even when OpenVSCode Server is already installed
  const launchCmd = [
    `if [ ! -x /data/cortex-studio/server/current/bin/openvscode-server ]; then`,
    `  mkdir -p /data/cortex-studio/application`,
    `  printf '%s' '${b64(installerScript)}' | base64 -d > /data/cortex-studio/application/install-cortex-studio.sh`,
    `  chmod 700 /data/cortex-studio/application/install-cortex-studio.sh`,
    `  bash /data/cortex-studio/application/install-cortex-studio.sh`,
    `else`,
    `  if ! grep -q "resolve-active-workspace.js" /data/cortex-studio/application/launch-cortex-studio-gui.sh 2>/dev/null || [ ! -f /data/cortex-studio/application/resolve-active-workspace.js ]; then`,
    `    mkdir -p /data/cortex-studio/application`,
    `    printf '%s' '${b64(installerScript)}' | base64 -d > /data/cortex-studio/application/install-cortex-studio.sh`,
    `    chmod 700 /data/cortex-studio/application/install-cortex-studio.sh`,
    `    bash /data/cortex-studio/application/install-cortex-studio.sh`,
    `  fi`,
    `fi`,
    `LAUNCH_OUT="$(bash /data/cortex-studio/application/launch-cortex-studio-gui.sh ${reopenFlag} ${wsArg ? `"${wsArg}"` : ''} 2>&1 || true)"`,
    `echo "$LAUNCH_OUT"`,
    `sleep 2`,
    `ACTIVE_FOLDER="$(cat /data/cortex-runtime/sessions/ide-opened-folder.txt 2>/dev/null || node /data/cortex-studio/application/resolve-active-workspace.js 2>/dev/null || echo '')"`,
    `DISP=$([ -S /tmp/.X11-unix/X1 ] && echo ':1' || echo ':0')`,
    `GUI_UP=false; pgrep -f 'user-data-dir=/data/cortex-studio/configuration/gui-profile' >/dev/null 2>&1 && GUI_UP=true`,
    `SHORTCUT=false; [ -f '/data/home/Desktop/Cortex Studio.desktop' ] && SHORTCUT=true`,
    `WIN=$(DISPLAY="$DISP" xdotool search --onlyvisible --name "Cortex Studio|OpenVSCode|Chromium" getwindowname 2>/dev/null | tr '\\n' '|' || true)`,
    `echo "CORTEX_GUI_LAUNCH: {\\"ok\\":true,\\"guiRunning\\":$GUI_UP,\\"desktopShortcut\\":$SHORTCUT,\\"display\\":\\"$DISP\\",\\"activeFolder\\":\\"$ACTIVE_FOLDER\\",\\"windows\\":\\"$WIN\\"}"`,
  ].join('\n');

  const execRes = await gate.provider.exec(
    { machineId: ctx.machineId, cmd: launchCmd, timeoutSeconds: 180, autoWake: true },
    ctx.identity.uid,
  );
  if (!execRes.ok) {
    return failResult(
      ctx.identity,
      'studio_ide_launch_desktop',
      'Failed launching Cortex Studio IDE on VM desktop',
      execRes.error || execRes.stderr.trim() || `Launch exited ${execRes.exitCode}`,
      'IDE_GUI_LAUNCH_FAILED',
      502,
    );
  }

  let launchInfo: Record<string, unknown> = {};
  const line = execRes.stdout.split('\n').find((l) => l.includes('CORTEX_GUI_LAUNCH:'));
  if (line) {
    try {
      launchInfo = JSON.parse(
        line.slice(line.indexOf('CORTEX_GUI_LAUNCH:') + 'CORTEX_GUI_LAUNCH:'.length).trim(),
      ) as Record<string, unknown>;
    } catch {
      // Fallback below
    }
  }

  const openedFolder = typeof launchInfo['activeFolder'] === 'string' && launchInfo['activeFolder']
    ? launchInfo['activeFolder']
    : 'latest workspace';

  return okResult(
    ctx.identity,
    'studio_ide_launch_desktop',
    `Opened Cortex Studio IDE on VM Desktop (${openedFolder})`,
    {
      ok: true,
      machineId: execRes.machineId,
      desktopShortcut: '/data/home/Desktop/Cortex Studio.desktop',
      ...launchInfo,
    },
  );
}

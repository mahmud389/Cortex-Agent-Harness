import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Film,
  Folder,
  Image as ImageIcon,
  KeyRound,
  Music,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Share2,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DisposableProject, WorkspaceFile } from '../types/cortex';
import { callMcpTool } from '../lib/mcpClient';
import { useFirebaseAuth } from '../context/FirebaseContext';
import { saveDisposableProjectDoc, saveUserSecret } from '../lib/firestoreSync';

interface TerminalViewProps {
  files: WorkspaceFile[];
  disposableProjects?: DisposableProject[];
  initialProject?: DisposableProject | null;
  onClearInitialProject?: () => void;
  onRefresh: () => void;
}

interface SandboxCapabilities {
  available: boolean;
  executionTarget?: 'instabox_vm' | 'local_container';
  machineId?: string;
  platform: string;
  arch: string;
  python: { available: boolean; version: string | null; command: string | null };
  node: { available: boolean; version: string | null };
  ffmpeg: { available: boolean; version: string | null };
  ffprobe: { available: boolean; version: string | null };
  mediaInspector?: {
    available: boolean;
    mode: 'ffprobe' | 'builtin_node_header_parser';
    supportedFormats: string[];
  };
  limits: {
    maxFileBytes: number;
    maxSessionBytes: number;
    maxFilesPerSession: number;
    defaultTimeoutMs: number;
    maxTimeoutMs: number;
  };
  allowedCommands: string[];
  activeSessions: number;
  isolationNote: string;
}

interface SandboxFileInfo {
  path: string;
  size: number;
  mimeType: string;
  kind: 'text' | 'image' | 'video' | 'audio' | 'binary';
  modifiedAt: string;
}

interface ExecEntry {
  id: string;
  mode: 'shell' | 'node' | 'python' | 'media';
  title: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  ok: boolean;
  artifacts?: SandboxFileInfo[];
  frameDataUrl?: string;
}

const PYTHON_TEMPLATES: Array<{ label: string; code: string }> = [
  {
    label: 'Inspect workspace',
    code: `import os, hashlib, json
items = []
for root, _, files in os.walk('.'):
    for f in sorted(files):
        if f.startswith('.cortex_'): continue
        p = os.path.relpath(os.path.join(root, f), '.')
        data = open(p, 'rb').read()
        items.append({"path": p, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()[:12]})
print(json.dumps({"count": len(items), "files": items}, indent=2))`,
  },
  {
    label: 'Debug HTML/JS/JSON',
    code: `import os, json, re
for f in sorted(os.listdir('.')):
    if f.endswith('.json'):
        try:
            obj = json.load(open(f, encoding='utf-8'))
            print(f"[JSON OK] {f} -> {type(obj).__name__}")
        except Exception as e:
            print(f"[JSON ERR] {f} -> {e}")
    elif f.endswith('.html'):
        txt = open(f, encoding='utf-8', errors='replace').read()
        scripts = re.findall(r'<script[^>]*>', txt, re.I)
        print(f"[HTML] {f}: {len(txt)} chars, {len(scripts)} script tag(s), has title={bool(re.search('<title>', txt, re.I))}")`,
  },
  {
    label: 'Build summary report',
    code: `import os, datetime
lines = [f"# Sandbox Report ({datetime.datetime.utcnow().isoformat()}Z)", ""]
for f in sorted(os.listdir('.')):
    if f.startswith('.cortex_') or not os.path.isfile(f): continue
    lines.append(f"- {f} ({os.path.getsize(f)} bytes)")
report = "\\n".join(lines)
open("report.md", "w", encoding="utf-8").write(report)
print(report)`,
  },
  {
    label: 'Create demo HTML',
    code: `html = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Cortex Sandbox Demo</title>
<style>body{background:#000;color:#fff;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0}
.card{border:1px solid #333;padding:28px;border-radius:12px;text-align:center}</style></head>
<body><div class="card"><h1>Built in Cortex Python Sandbox</h1><p>Shareable across cold starts.</p></div></body>
</html>"""
open("index.html", "w", encoding="utf-8").write(html)
print("Wrote index.html (" + str(len(html)) + " bytes)")`,
  },
];

const NODE_TEMPLATES: Array<{ label: string; code: string }> = [
  {
    label: 'Inspect workspace',
    code: `import fs from 'node:fs';
import crypto from 'node:crypto';
const files = fs.readdirSync('.').filter((f) => !f.startsWith('.cortex_') && fs.statSync(f).isFile());
const summary = files.map((f) => {
  const buf = fs.readFileSync(f);
  return { path: f, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12) };
});
console.log(JSON.stringify({ runtime: process.version, count: summary.length, files: summary }, null, 2));`,
  },
  {
    label: 'Validate JSON & HTML',
    code: `import fs from 'node:fs';
for (const f of fs.readdirSync('.').sort()) {
  if (f.endsWith('.json')) {
    try { JSON.parse(fs.readFileSync(f, 'utf8')); console.log('[JSON OK]', f); }
    catch (e) { console.log('[JSON ERR]', f, e.message); }
  } else if (f.endsWith('.html')) {
    const html = fs.readFileSync(f, 'utf8');
    console.log('[HTML]', f, html.length + ' chars, scripts=' + (html.match(/<script/gi) || []).length);
  }
}`,
  },
  {
    label: 'Create demo HTML',
    code: `import fs from 'node:fs';
const html = \`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Cortex Node Sandbox Demo</title>
<style>body{background:#000;color:#fff;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0}
.card{border:1px solid #333;padding:28px;border-radius:12px;text-align:center}</style></head>
<body><div class="card"><h1>Built in Cortex Node Sandbox</h1><p>Works natively on Vercel & containers.</p></div></body></html>\`;
fs.writeFileSync('index.html', html, 'utf8');
console.log('Wrote index.html (' + html.length + ' bytes)');`,
  },
];

const QUICK_SHELL = ['ls -la', 'find .', 'node --version', 'capabilities', 'mcp status', 'verify', 'help'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export function TerminalView({
  files,
  disposableProjects = [],
  initialProject = null,
  onClearInitialProject,
  onRefresh,
}: TerminalViewProps) {
  const { user, getFreshIdToken } = useFirebaseAuth();
  const [tab, setTab] = useState<'exec' | 'files' | 'projects'>('exec');
  const [execMode, setExecMode] = useState<'node' | 'python' | 'shell'>('node');
  const [caps, setCaps] = useState<SandboxCapabilities | null>(null);
  const [sessionId, setSessionId] = useState<string>('');
  const [sessionLabel, setSessionLabel] = useState<string>('Sandbox Workspace');
  const [sessionFiles, setSessionFiles] = useState<SandboxFileInfo[]>([]);
  const [command, setCommand] = useState('');
  const [pyCode, setPyCode] = useState(PYTHON_TEMPLATES[0].code);
  const [nodeCode, setNodeCode] = useState(NODE_TEMPLATES[0].code);
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<ExecEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<SandboxFileInfo | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [projSearch, setProjSearch] = useState('');
  const [exportName, setExportName] = useState('sandbox-export');
  const [exportTtl, setExportTtl] = useState(60);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [previewPort, setPreviewPort] = useState<number | null>(null);
  const [previewNonce, setPreviewNonce] = useState(1);
  const [localSrcDoc, setLocalSrcDoc] = useState<string | null>(null);
  const [showVmConnect, setShowVmConnect] = useState(false);
  const [vmKeyInput, setVmKeyInput] = useState('');
  const [vmKeySaving, setVmKeySaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const authHeaders = useCallback(async (json = false) => {
    const fbToken = await getFreshIdToken();
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    if (fbToken) h['Authorization'] = `Bearer ${fbToken}`;
    return h;
  }, [getFreshIdToken]);

  const loadCapabilities = useCallback(async (refresh = false) => {
    try {
      const headers = await authHeaders(false);
      const r = await fetch(`/api/sandbox/capabilities${refresh ? '?refresh=1' : ''}`, { headers });
      const d = (await r.json()) as SandboxCapabilities;
      setCaps(d);
      if (d.python?.available) setExecMode((prev) => (prev === 'shell' ? prev : 'python'));
      else if (d.node?.available) setExecMode((prev) => (prev === 'shell' ? prev : 'node'));
      return d;
    } catch {
      return null;
    }
  }, [authHeaders]);

  const initSession = useCallback(
    async (opts?: { project?: DisposableProject | null; fresh?: boolean }) => {
      try {
        const headers = await authHeaders(true);
        const targetProj = opts?.project ?? null;
        const resp = await fetch('/api/sandbox/sessions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...(opts?.fresh ? {} : sessionId ? { sessionId } : {}),
            label: targetProj?.name || 'Sandbox Workspace',
            ...(targetProj ? { projectId: targetProj.id, projectUrl: targetProj.url } : {}),
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          session?: { id: string; label: string };
          files?: SandboxFileInfo[];
          attachedFilesCount?: number;
        };
        if (data.session) {
          setSessionId(data.session.id);
          setSessionLabel(data.session.label);
          setSessionFiles(data.files || []);
          if (targetProj) {
            setExportName(`${targetProj.name}-debugged`);
            setNotice(`Loaded "${targetProj.name}" (${data.attachedFilesCount ?? 0} files) into sandbox ${data.session.id}.`);
          }
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'Failed to initialize sandbox.');
      }
    },
    [authHeaders, sessionId],
  );

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  useEffect(() => {
    if (initialProject) {
      void initSession({ project: initialProject, fresh: true });
      setTab('files');
      onClearInitialProject?.();
    } else if (!sessionId) {
      void initSession();
    }
  }, [initialProject, initSession, onClearInitialProject, sessionId]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const appendLog = (entry: Omit<ExecEntry, 'id'>) => {
    setLogs((prev) => [...prev, { ...entry, id: `log_${Date.now()}_${prev.length}` }]);
  };

  const runShell = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    setCommand('');
    if (cmd === 'clear') {
      setLogs([]);
      return;
    }
    if (cmd === 'help') {
      appendLog({
        mode: 'shell',
        title: cmd,
        ok: true,
        exitCode: 0,
        durationMs: 1,
        stderr: '',
        stdout: [
          'Cortex Sandbox Built-ins:',
          '  capabilities   Show live runtimes (Python 3, Node, ffmpeg, ffprobe)',
          '  projects       List active disposable projects',
          '  mcp status     Query /api/mcp platform status',
          '  git status     Verify GitHub PKCE connection',
          '  verify         Verify GitHub + Vercel connections',
          '  clear          Clear output history',
          '',
          `Allowlisted isolated commands (${caps?.allowedCommands.length ?? 0}):`,
          (caps?.allowedCommands || ['ls', 'cat', 'find', 'grep', 'python3', 'node', 'ffprobe', 'ffmpeg']).join(', '),
        ].join('\n'),
      });
      return;
    }
    if (cmd === 'capabilities') {
      const res = await loadCapabilities(true);
      appendLog({ mode: 'shell', title: cmd, ok: Boolean(res), exitCode: res ? 0 : 1, durationMs: 5, stderr: '', stdout: JSON.stringify(res, null, 2) });
      return;
    }
    if (cmd === 'git status') {
      const res = await callMcpTool('github.verify_pkce_connection');
      const ok = !res.isError;
      appendLog({ mode: 'shell', title: cmd, ok, exitCode: ok ? 0 : 1, durationMs: 12, stderr: '', stdout: JSON.stringify(res.data, null, 2) });
      return;
    }
    if (cmd === 'mcp status') {
      const res = await callMcpTool('cortex.get_platform_status');
      const ok = !res.isError;
      appendLog({ mode: 'shell', title: cmd, ok, exitCode: ok ? 0 : 1, durationMs: 12, stderr: '', stdout: JSON.stringify(res.data, null, 2) });
      return;
    }
    if (cmd === 'verify') {
      const res = await callMcpTool('cortex.verify_connections', { verify_github_pkce: true, verify_vercel_client_id: true });
      const ok = !res.isError;
      appendLog({ mode: 'shell', title: cmd, ok, exitCode: ok ? 0 : 1, durationMs: 15, stderr: '', stdout: JSON.stringify(res.data, null, 2) });
      return;
    }
    if (cmd === 'projects') {
      const res = await callMcpTool('cortex.list_projects');
      const ok = !res.isError;
      appendLog({ mode: 'shell', title: cmd, ok, exitCode: ok ? 0 : 1, durationMs: 15, stderr: '', stdout: JSON.stringify(res.data, null, 2) });
      return;
    }

    if (!sessionId) return;
    setRunning(true);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/exec`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: cmd }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        stdout: string;
        stderr: string;
        exitCode: number | null;
        durationMs: number;
        error?: string;
        artifacts?: SandboxFileInfo[];
        files?: SandboxFileInfo[];
      };
      if (Array.isArray(data.files)) setSessionFiles(data.files);
      appendLog({
        mode: 'shell',
        title: cmd,
        ok: Boolean(data.ok),
        exitCode: data.exitCode ?? null,
        durationMs: data.durationMs || 1,
        stdout: data.stdout || '',
        stderr: data.error || data.stderr || '',
        artifacts: data.artifacts,
      });
    } catch (err) {
      appendLog({
        mode: 'shell',
        title: cmd,
        ok: false,
        exitCode: 1,
        durationMs: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Execution failed',
      });
    } finally {
      setRunning(false);
    }
  };

  const runPython = async () => {
    if (!sessionId || !pyCode.trim()) return;
    setRunning(true);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/python`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: pyCode }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        command: string;
        stdout: string;
        stderr: string;
        exitCode: number | null;
        durationMs: number;
        error?: string;
        artifacts?: SandboxFileInfo[];
        files?: SandboxFileInfo[];
      };
      if (Array.isArray(data.files)) setSessionFiles(data.files);
      appendLog({
        mode: 'python',
        title: data.command || 'python3',
        ok: Boolean(data.ok),
        exitCode: data.exitCode ?? null,
        durationMs: data.durationMs || 1,
        stdout: data.stdout || '',
        stderr: data.error || data.stderr || '',
        artifacts: data.artifacts,
      });
      if (previewOpen) {
        if (previewUrl) setPreviewNonce((n) => n + 1);
        else void loadLocalPreviewHtml();
      }
    } catch (err) {
      appendLog({
        mode: 'python',
        title: 'python3',
        ok: false,
        exitCode: 1,
        durationMs: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Python execution failed',
      });
    } finally {
      setRunning(false);
    }
  };

  const loadLocalPreviewHtml = useCallback(async () => {
    if (!sessionId) return;
    const headers = await authHeaders(false);
    const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/file?path=index.html`, { headers });
    if (resp.ok) {
      const d = (await resp.json()) as { content?: string };
      if (typeof d.content === 'string') {
        setLocalSrcDoc(d.content);
        return;
      }
    }
    setLocalSrcDoc(
      `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#0a0a0a;color:#e5e5e5;padding:24px"><h3>Sandbox Workspace</h3><p>Create or generate an <code>index.html</code> file (or connect your personal InstaBox VM key for live Python/Node server previews).</p></body></html>`,
    );
  }, [authHeaders, sessionId]);

  const handleStartPreview = async () => {
    if (!sessionId) return;
    setPreviewBusy(true);
    setNotice(null);
    try {
      if (caps?.executionTarget === 'instabox_vm') {
        const headers = await authHeaders(true);
        const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/preview/start`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          id?: string;
          token?: string;
          port?: number;
          previewPath?: string;
          error?: string;
        };
        if (resp.ok && data.ok && data.previewPath) {
          setPreviewUrl(data.previewPath);
          setPreviewId(data.id || null);
          setPreviewToken(data.token || null);
          setPreviewPort(data.port ?? null);
          setLocalSrcDoc(null);
          setPreviewNonce((n) => n + 1);
          setPreviewOpen(true);
          return;
        }
        setNotice(data.error || 'Could not start VM live preview.');
        return;
      }
      await loadLocalPreviewHtml();
      setPreviewUrl(null);
      setPreviewOpen(true);
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleStopPreview = async () => {
    setPreviewOpen(false);
    if (sessionId && previewId && caps?.executionTarget === 'instabox_vm') {
      const headers = await authHeaders(true);
      await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/preview/stop`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ previewId, token: previewToken }),
      }).catch(() => null);
    }
    setPreviewUrl(null);
    setPreviewId(null);
    setPreviewToken(null);
    setPreviewPort(null);
  };

  const handleConnectVmKey = async () => {
    const clean = vmKeyInput.trim();
    if (!clean) return;
    setVmKeySaving(true);
    setNotice(null);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch('/api/connections/providers/instabox', {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: clean }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; machines?: unknown[] };
      if (!resp.ok || !data.ok) {
        setNotice(data.error || 'Could not validate InstaBox API key.');
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, 'instabox', clean);
      }
      setVmKeyInput('');
      setShowVmConnect(false);
      await loadCapabilities(true);
      await initSession({ fresh: true });
      setNotice('Connected personal InstaBox VM. Python 3, Node.js, and Live Preview now execute on your VM.');
    } finally {
      setVmKeySaving(false);
    }
  };

  const runNode = async () => {
    if (!sessionId || !nodeCode.trim()) return;
    setRunning(true);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/node`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: nodeCode }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        command?: string;
        stdout?: string;
        stderr?: string;
        error?: string;
        exitCode?: number | null;
        durationMs?: number;
        artifacts?: SandboxFileInfo[];
        files?: SandboxFileInfo[];
      };
      if (Array.isArray(data.files)) setSessionFiles(data.files);
      appendLog({
        mode: 'node',
        title: data.command || 'node',
        ok: Boolean(data.ok),
        exitCode: data.exitCode ?? null,
        durationMs: data.durationMs || 1,
        stdout: data.stdout || '',
        stderr: data.error || data.stderr || '',
        artifacts: data.artifacts,
      });
      if (previewOpen) {
        if (previewUrl) setPreviewNonce((n) => n + 1);
        else void loadLocalPreviewHtml();
      }
    } catch (err) {
      appendLog({
        mode: 'node',
        title: 'node',
        ok: false,
        exitCode: 1,
        durationMs: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Node.js execution failed',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !sessionId) return;
    setUploading(true);
    setNotice(null);
    const headers = await authHeaders(true);
    let uploaded = 0;
    try {
      for (const file of Array.from(fileList)) {
        if (file.size > 15 * 1024 * 1024) {
          setNotice(`Skipped "${file.name}" — exceeds 15 MB sandbox upload cap.`);
          continue;
        }
        const base64 = await readFileAsBase64(file);
        const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/files`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: file.name, base64 }),
        });
        const data = (await resp.json()) as { ok?: boolean; error?: string; files?: SandboxFileInfo[] };
        if (!resp.ok) {
          setNotice(data.error || `Could not upload "${file.name}".`);
        } else {
          uploaded += 1;
          if (Array.isArray(data.files)) setSessionFiles(data.files);
        }
      }
      if (uploaded > 0) setNotice(`Uploaded ${uploaded} file(s) to sandbox ${sessionId}.`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const syncWorkspaceFiles = async () => {
    if (!sessionId || files.length === 0) return;
    const headers = await authHeaders(true);
    for (const f of files) {
      await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/files`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: f.path, content: f.content }),
      });
    }
    const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/files`, { headers });
    const data = (await resp.json()) as { files?: SandboxFileInfo[] };
    if (Array.isArray(data.files)) setSessionFiles(data.files);
    setNotice(`Imported ${files.length} workspace file(s) into sandbox.`);
  };

  const inspectFile = async (file: SandboxFileInfo, extractFrame = false) => {
    if (!sessionId) return;
    setRunning(true);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/analyze`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: file.path, extractFrame, frameAtSeconds: 0 }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        inspector?: string;
        error?: string;
        metadata?: unknown;
        sha256?: string;
        pythonStats?: unknown;
        textStats?: unknown;
        frameExtraction?: { available: boolean; reason?: string };
        extractedFrame?: { path: string; size: number; dataUrl?: string };
        files?: SandboxFileInfo[];
      };
      if (Array.isArray(data.files)) setSessionFiles(data.files);
      appendLog({
        mode: 'media',
        title: `${extractFrame ? 'extract frame' : 'inspect'} ${file.path} (${data.inspector || 'auto'})`,
        ok: Boolean(data.ok),
        exitCode: data.ok ? 0 : 1,
        durationMs: 25,
        stdout: JSON.stringify(
          {
            file: file.path,
            kind: file.kind,
            size: file.size,
            inspector: data.inspector,
            sha256: data.sha256,
            ...(data.textStats ? { textStats: data.textStats } : {}),
            ...(data.pythonStats ? { pythonStats: data.pythonStats } : {}),
            ...(data.frameExtraction ? { frameExtraction: data.frameExtraction } : {}),
            ...(data.extractedFrame ? { extractedFrame: { path: data.extractedFrame.path, size: data.extractedFrame.size } } : {}),
            ...(data.metadata ? { metadata: data.metadata } : {}),
          },
          null,
          2,
        ),
        stderr: data.error || '',
        frameDataUrl: data.extractedFrame?.dataUrl,
      });
      setTab('exec');
    } finally {
      setRunning(false);
    }
  };

  const selectFileForPreview = async (file: SandboxFileInfo) => {
    setSelectedFile(file);
    setPreviewText(null);
    if (file.kind === 'text' && sessionId) {
      const resp = await fetch(
        `/api/sandbox/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(file.path)}`,
      );
      const data = (await resp.json()) as { content?: string };
      if (typeof data.content === 'string') setPreviewText(data.content);
    }
  };

  const deleteFile = async (relPath: string) => {
    if (!sessionId) return;
    const headers = await authHeaders();
    const resp = await fetch(
      `/api/sandbox/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(relPath)}`,
      { method: 'DELETE', headers },
    );
    const data = (await resp.json()) as { files?: SandboxFileInfo[] };
    if (Array.isArray(data.files)) setSessionFiles(data.files);
    if (selectedFile?.path === relPath) {
      setSelectedFile(null);
      setPreviewText(null);
    }
  };

  const handleExportProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) return;
    setRunning(true);
    setExportedUrl(null);
    try {
      const headers = await authHeaders(true);
      const resp = await fetch(`/api/sandbox/sessions/${encodeURIComponent(sessionId)}/share-project`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: exportName.trim() || `sandbox-${sessionId}`,
          ttlMinutes: exportTtl,
          description: `Exported from Cortex Sandbox Studio (${sessionFiles.length} files)`,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        persistence?: string;
        skippedBinaryCount?: number;
        project?: DisposableProject;
        error?: string;
      };
      if (!resp.ok || !data.project) {
        setNotice(data.error || 'Could not export sandbox.');
        return;
      }
      if (user && data.persistence !== 'firestore+stateless_link') {
        try {
          await saveDisposableProjectDoc(user.uid, data.project);
        } catch {
          // Non-fatal; sealed link still works
        }
      }
      setExportedUrl(data.project.url || `${window.location.origin}/p/${data.project.id}`);
      setNotice(
        `Shared "${data.project.name}" (${data.project.files.length} files${data.skippedBinaryCount ? `, ${data.skippedBinaryCount} large binary skipped` : ''}).`,
      );
      onRefresh();
    } finally {
      setRunning(false);
    }
  };

  const filteredProjects = disposableProjects.filter((p) => {
    const q = projSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.files.some((f) => f.path.toLowerCase().includes(q))
    );
  });

  const fileIcon = (kind: SandboxFileInfo['kind']) => {
    if (kind === 'image') return <ImageIcon size={13} className="shrink-0" />;
    if (kind === 'video') return <Film size={13} className="shrink-0" />;
    if (kind === 'audio') return <Music size={13} className="shrink-0" />;
    return <FileCode2 size={13} className="shrink-0" />;
  };

  const rawFileUrl = (relPath: string) =>
    `/api/sandbox/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(relPath)}&raw=1`;

  return (
    <div className="flex-1 flex flex-col h-screen bg-white dark:bg-black px-5 sm:px-8 py-6 overflow-hidden">
      <div className="max-w-6xl w-full mx-auto flex flex-col flex-1 min-h-0 space-y-4">
        {/* Header */}
        <div className="pb-3 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-white">
              Sandbox Studio
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Isolated Node.js, Python 3, safe shell, and universal media/file inspection shared with your projects and AI clients.
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-3 text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-black dark:text-neutral-200">
                <Folder size={12} />
                {sessionId || 'initializing...'}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-black dark:text-neutral-200">
                <Server size={11} />
                {caps?.executionTarget === 'instabox_vm'
                  ? `Connected VM (${caps.machineId ? caps.machineId.slice(0, 10) : 'InstaBox'})`
                  : 'Local Container'}
              </span>
              <span className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-black dark:text-neutral-200">
                {caps?.node.available ? `Node ${caps.node.version || 'ready'}` : 'Node unavailable'}
              </span>
              <span className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-500">
                {caps?.python.available ? caps.python.version || 'Python ready' : 'Python unavailable'}
              </span>
              <span className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-500 tabular-nums">
                {sessionFiles.length} files
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {caps?.executionTarget !== 'instabox_vm' && (
              <button
                type="button"
                onClick={() => setShowVmConnect((v) => !v)}
                className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound size={12} />
                Connect VM Key
              </button>
            )}
            <button
              type="button"
              disabled={previewBusy || !sessionId}
              onClick={() => (previewOpen ? void handleStopPreview() : void handleStartPreview())}
              className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                previewOpen
                  ? 'bg-black dark:bg-white text-white dark:text-black'
                  : 'border border-neutral-200 dark:border-neutral-800 text-black dark:text-white hover:border-black dark:hover:border-neutral-500'
              }`}
            >
              {previewBusy ? <RefreshCw size={12} className="animate-spin" /> : previewOpen ? <Square size={11} /> : <Eye size={12} />}
              {previewBusy ? 'Starting Preview...' : previewOpen ? 'Stop Preview' : 'Live Preview'}
            </button>
            <button
              type="button"
              onClick={() => void initSession({ fresh: true })}
              className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={12} />
              New Session
            </button>
            <button
              type="button"
              onClick={() => setLogs([])}
              className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={12} />
              Clear Log
            </button>
          </div>
        </div>

        {showVmConnect && caps?.executionTarget !== 'instabox_vm' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConnectVmKey();
            }}
            className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col sm:flex-row gap-2"
          >
            <input
              type="password"
              value={vmKeyInput}
              onChange={(e) => setVmKeyInput(e.target.value)}
              placeholder="Paste personal ibk_... InstaBox key to run Python 3.13 & live server previews on your VM..."
              autoComplete="off"
              className="flex-1 h-8 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 font-mono text-xs text-black dark:text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={vmKeySaving || !vmKeyInput.trim()}
              className="h-8 px-3.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium disabled:opacity-50 cursor-pointer shrink-0"
            >
              {vmKeySaving ? 'Verifying...' : 'Connect VM'}
            </button>
          </form>
        )}

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 border-b border-neutral-200 dark:border-neutral-800">
          {[
            { id: 'exec' as const, label: 'Runtime & Shell', icon: TerminalIcon },
            { id: 'files' as const, label: `Files & Media (${sessionFiles.length})`, icon: Upload },
            { id: 'projects' as const, label: `Project Bridge (${disposableProjects.length})`, icon: Share2 },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 -mb-px cursor-pointer transition-colors ${
                  active
                    ? 'border-black dark:border-white text-black dark:text-white'
                    : 'border-transparent text-neutral-500 hover:text-black dark:hover:text-white'
                }`}
              >
                <Icon size={13} />
                {t.label}
              </button>
            );
          })}
        </div>

        {notice && (
          <div className="rounded-md bg-neutral-100 dark:bg-[#0f0f0f] border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs text-black dark:text-white flex items-center justify-between gap-2">
            <span className="truncate">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: PYTHON & SHELL + LIVE PREVIEW */}
        {tab === 'exec' && (
          <div className={`flex-1 min-h-0 grid gap-3 ${previewOpen ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
            <div className="min-h-0 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-md border border-neutral-200 dark:border-neutral-800 p-0.5 bg-[#fafafa] dark:bg-[#0a0a0a]">
                <button
                  type="button"
                  onClick={() => setExecMode('node')}
                  className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    execMode === 'node'
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-neutral-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <Code2 size={12} />
                  Node.js
                </button>
                <button
                  type="button"
                  onClick={() => setExecMode('python')}
                  className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    execMode === 'python'
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-neutral-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <Code2 size={12} />
                  Python 3
                </button>
                <button
                  type="button"
                  onClick={() => setExecMode('shell')}
                  className={`px-3 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    execMode === 'shell'
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-neutral-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <TerminalIcon size={12} />
                  Safe Shell
                </button>
              </div>

              {execMode === 'node' ? (
                <div className="flex flex-wrap gap-1.5">
                  {NODE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => setNodeCode(tpl.code)}
                      className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              ) : execMode === 'python' ? (
                <div className="flex flex-wrap gap-1.5">
                  {PYTHON_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => setPyCode(tpl.code)}
                      className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_SHELL.map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => void runShell(cmd)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-600 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                    >
                      <Play size={9} />
                      {cmd}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {execMode === 'node' && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#050505] overflow-hidden shrink-0">
                <textarea
                  value={nodeCode}
                  onChange={(e) => setNodeCode(e.target.value)}
                  rows={7}
                  spellCheck={false}
                  className="w-full p-3.5 bg-transparent font-mono text-xs text-white focus:outline-none resize-y leading-relaxed"
                  placeholder="Write Node.js (ESM) code to inspect files, validate JSON/HTML, or generate artifacts..."
                />
                <div className="px-3.5 py-2 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-neutral-500 truncate">
                    cwd: {caps?.executionTarget === 'instabox_vm' ? `VM /sandbox/${sessionId}` : `/tmp/cortex-sandbox/${sessionId}`} · Node.js · max 25s
                  </span>
                  <button
                    type="button"
                    disabled={running || !sessionId}
                    onClick={() => void runNode()}
                    className="h-7 px-3.5 rounded bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-xs font-mono font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {running ? <RefreshCw size={11} className="animate-spin" /> : <Play size={11} />}
                    Run Node.js
                  </button>
                </div>
              </div>
            )}

            {execMode === 'python' && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#050505] overflow-hidden shrink-0">
                <textarea
                  value={pyCode}
                  onChange={(e) => setPyCode(e.target.value)}
                  rows={7}
                  spellCheck={false}
                  className="w-full p-3.5 bg-transparent font-mono text-xs text-white focus:outline-none resize-y leading-relaxed"
                  placeholder="Write Python 3 code to inspect files, media, JSON/CSV, debug code, or generate outputs..."
                />
                <div className="px-3.5 py-2 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-neutral-500 truncate">
                    cwd: {caps?.executionTarget === 'instabox_vm' ? `VM /sandbox/${sessionId}` : `/tmp/cortex-sandbox/${sessionId}`} · max 25s
                    {caps && !caps.python.available ? ' · Python unavailable on local container (connect VM key or use Node.js)' : ''}
                  </span>
                  <button
                    type="button"
                    disabled={running || !sessionId}
                    onClick={() => void runPython()}
                    className="h-7 px-3.5 rounded bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-xs font-mono font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {running ? <RefreshCw size={11} className="animate-spin" /> : <Play size={11} />}
                    Run Python
                  </button>
                </div>
              </div>
            )}

            {/* Output Console */}
            <div className="flex-1 min-h-0 flex flex-col rounded-lg bg-[#050505] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
              <div className="px-4 py-2 border-b border-neutral-800 flex items-center justify-between text-[11px] font-mono text-neutral-500">
                <span className="text-neutral-200 truncate">{sessionLabel} · Output</span>
                <span className="tabular-nums">{logs.length} runs</span>
              </div>

              <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-4">
                {logs.length === 0 && (
                  <div className="text-neutral-500">
                    Run Node.js or Python code, execute an allowlisted command, or inspect uploaded images/video/audio/code from the Files &amp; Media tab.
                  </div>
                )}

                {logs.map((entry) => (
                  <div key={entry.id} className="space-y-1.5 border-b border-neutral-900 pb-3 last:border-b-0">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-white truncate">
                        [{entry.mode}] $ {entry.title}
                      </span>
                      <span className="text-neutral-500 shrink-0 tabular-nums">
                        exit={entry.exitCode ?? 'err'} · {entry.durationMs}ms
                      </span>
                    </div>
                    {entry.stdout && (
                      <pre className="text-neutral-200 whitespace-pre-wrap break-words leading-relaxed pl-2">
                        {entry.stdout}
                      </pre>
                    )}
                    {entry.stderr && (
                      <pre className="text-neutral-400 whitespace-pre-wrap break-words leading-relaxed pl-2 border-l border-neutral-700">
                        {entry.stderr}
                      </pre>
                    )}
                    {entry.frameDataUrl && (
                      <div className="pl-2 pt-1">
                        <img
                          src={entry.frameDataUrl}
                          alt="Extracted video frame"
                          className="max-h-48 rounded border border-neutral-800"
                        />
                      </div>
                    )}
                    {entry.artifacts && entry.artifacts.length > 0 && (
                      <div className="pl-2 flex flex-wrap gap-1.5 pt-1">
                        {entry.artifacts.map((a) => (
                          <button
                            key={a.path}
                            type="button"
                            onClick={() => {
                              setTab('files');
                              void selectFileForPreview(a);
                            }}
                            className="px-2 py-0.5 rounded border border-neutral-700 text-[10.5px] text-neutral-200 hover:bg-neutral-900 cursor-pointer"
                          >
                            + {a.path} ({formatBytes(a.size)})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>

              {execMode === 'shell' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runShell(command);
                  }}
                  className="px-3 py-2.5 border-t border-neutral-800 flex items-center gap-2"
                >
                  <span className="font-mono text-xs text-neutral-500 shrink-0">sandbox:$</span>
                  <input
                    type="text"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="ls -la, find ., ffprobe clip.mp4, node script.js, help..."
                    className="flex-1 bg-transparent font-mono text-xs text-white placeholder:text-neutral-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={running || !sessionId}
                    className="px-3 py-1 rounded bg-white hover:bg-neutral-200 disabled:opacity-50 text-black text-[11px] font-mono font-medium cursor-pointer"
                  >
                    Run ↵
                  </button>
                </form>
              )}
            </div>
            </div>

            {previewOpen && (
              <div className="min-h-0 flex flex-col rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#050505] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 bg-[#fafafa] dark:bg-[#0a0a0a]">
                  <span className="text-[11px] font-mono text-black dark:text-neutral-200 truncate">
                    {previewUrl ? `VM Live Preview · 127.0.0.1:${previewPort}` : 'Sandbox HTML Preview'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => (previewUrl ? setPreviewNonce((n) => n + 1) : void loadLocalPreviewHtml())}
                      className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw size={10} /> Reload
                    </button>
                    {previewUrl && (
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white inline-flex items-center gap-1"
                      >
                        <ExternalLink size={10} /> Open
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleStopPreview()}
                      className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
                {previewUrl ? (
                  <iframe
                    key={`${previewUrl}-${previewNonce}`}
                    src={`${previewUrl}${previewUrl.includes('?') ? '&' : '?'}_r=${previewNonce}`}
                    title="Sandbox Live Server Preview"
                    className="flex-1 w-full bg-white border-0"
                  />
                ) : (
                  <iframe
                    srcDoc={localSrcDoc || ''}
                    title="Sandbox Local HTML Preview"
                    className="flex-1 w-full bg-white border-0"
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: FILES & MEDIA */}
        {tab === 'files' && (
          <div className="flex-1 min-h-0 flex flex-col gap-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleUploadFiles(e.dataTransfer.files);
              }}
              className={`rounded-lg border border-dashed p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                dragActive
                  ? 'border-black dark:border-white bg-neutral-100 dark:bg-neutral-900'
                  : 'border-neutral-300 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a]'
              }`}
            >
              <div>
                <div className="text-xs font-medium text-black dark:text-white">
                  Drop any input file — video, image, audio, code, JSON, CSV, or logs
                </div>
                <div className="text-[11px] text-neutral-500 mt-0.5">
                  Max 15 MB per file · 64 MB per session · Inspect with Python, ffprobe, and ffmpeg
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {files.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void syncWorkspaceFiles()}
                    className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    Import Workspace ({files.length})
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
                <button
                  type="button"
                  disabled={uploading || !sessionId}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload size={12} />
                  {uploading ? 'Uploading...' : 'Upload Files'}
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] overflow-y-auto p-2 space-y-1">
                {sessionFiles.length === 0 && (
                  <div className="p-4 text-center text-xs text-neutral-500">
                    No files in this sandbox yet. Upload media, logs, or load a project.
                  </div>
                )}
                {sessionFiles.map((f) => (
                  <div
                    key={f.path}
                    className={`rounded-md px-2.5 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                      selectedFile?.path === f.path
                        ? 'bg-neutral-200/80 dark:bg-neutral-900 text-black dark:text-white'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900/50'
                    }`}
                    onClick={() => void selectFileForPreview(f)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {fileIcon(f.kind)}
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] truncate">{f.path}</div>
                        <div className="text-[10px] font-mono text-neutral-500 tabular-nums">
                          {f.kind} · {formatBytes(f.size)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteFile(f.path);
                      }}
                      className="p-1 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                      title="Delete file"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="md:col-span-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#050505] p-4 overflow-y-auto flex flex-col gap-3">
                {!selectedFile ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-neutral-500">
                    Select a file to preview, inspect with ffprobe/Python, extract video frames, or download.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 pb-3">
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-white truncate">{selectedFile.path}</div>
                        <div className="text-[10.5px] font-mono text-neutral-500">
                          {selectedFile.mimeType} · {formatBytes(selectedFile.size)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => void inspectFile(selectedFile, false)}
                          className="h-7 px-2.5 rounded bg-white text-black text-[11px] font-medium cursor-pointer"
                        >
                          Inspect
                        </button>
                        {selectedFile.kind === 'video' && (
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => void inspectFile(selectedFile, true)}
                            className="h-7 px-2.5 rounded border border-neutral-700 text-neutral-200 text-[11px] cursor-pointer"
                          >
                            Extract Frame
                          </button>
                        )}
                        <a
                          href={rawFileUrl(selectedFile.path)}
                          download={selectedFile.path.split('/').pop()}
                          className="h-7 px-2.5 rounded border border-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                        >
                          <Download size={11} />
                          Download
                        </a>
                      </div>
                    </div>

                    {selectedFile.kind === 'image' && (
                      <img
                        src={rawFileUrl(selectedFile.path)}
                        alt={selectedFile.path}
                        className="max-h-96 object-contain rounded border border-neutral-800 bg-black"
                      />
                    )}
                    {selectedFile.kind === 'video' && (
                      <video
                        src={rawFileUrl(selectedFile.path)}
                        controls
                        className="max-h-96 rounded border border-neutral-800 bg-black"
                      />
                    )}
                    {selectedFile.kind === 'audio' && (
                      <audio src={rawFileUrl(selectedFile.path)} controls className="w-full" />
                    )}
                    {selectedFile.kind === 'text' && (
                      <pre className="text-xs font-mono text-neutral-200 whitespace-pre-wrap break-words leading-relaxed">
                        {previewText ?? 'Loading...'}
                      </pre>
                    )}
                    {selectedFile.kind === 'binary' && (
                      <div className="text-xs text-neutral-400">
                        Binary file stored safely in sandbox. Click <span className="text-white font-mono">Inspect</span> for SHA-256 hash or process it with Python 3.
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PROJECT BRIDGE */}
        {tab === 'projects' && (
          <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Export Sandbox to Disposable Project */}
            <section className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-5 space-y-4 h-fit">
              <div>
                <h2 className="text-sm font-semibold text-black dark:text-white">
                  Share Sandbox as Disposable Project
                </h2>
                <p className="text-xs text-neutral-500 mt-1">
                  Bundles text/code files and small generated images from <span className="font-mono">{sessionId}</span> into a signed, cold-start-safe share link.
                </p>
              </div>
              <form onSubmit={handleExportProject} className="space-y-3">
                <input
                  type="text"
                  value={exportName}
                  onChange={(e) => setExportName(e.target.value)}
                  placeholder="Project name"
                  className="w-full h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
                />
                <select
                  value={exportTtl}
                  onChange={(e) => setExportTtl(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
                >
                  <option value={5}>5 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>1 hour</option>
                  <option value={1440}>1 day</option>
                  <option value={10080}>7 days</option>
                  <option value={43200}>1 month (30d max)</option>
                </select>
                <button
                  type="submit"
                  disabled={running || !sessionId || sessionFiles.length === 0}
                  className="w-full h-9 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Share2 size={12} />
                  Export &amp; Create Share Link
                </button>
              </form>

              {exportedUrl && (
                <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 flex items-center justify-between gap-2">
                  <a
                    href={exportedUrl}
                    className="text-xs font-mono text-black dark:text-white underline underline-offset-4 truncate"
                  >
                    {exportedUrl}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(exportedUrl);
                      setCopiedUrl(true);
                      window.setTimeout(() => setCopiedUrl(false), 1500);
                    }}
                    className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
                  >
                    {copiedUrl ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              )}
            </section>

            {/* Load Existing Project into Sandbox */}
            <section className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-5 space-y-3 h-fit">
              <div>
                <h2 className="text-sm font-semibold text-black dark:text-white">
                  Load Existing Project into Sandbox
                </h2>
                <p className="text-xs text-neutral-500 mt-1">
                  Pull any project&apos;s files into this isolated session to debug or transform with Python and shell commands.
                </p>
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500" />
                <input
                  type="text"
                  value={projSearch}
                  onChange={(e) => setProjSearch(e.target.value)}
                  placeholder="Search projects by name, ID, or file..."
                  className="w-full h-9 pl-8 pr-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
                />
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {filteredProjects.length === 0 && (
                  <div className="text-xs text-neutral-500 py-4 text-center">
                    No matching disposable projects found.
                  </div>
                )}
                {filteredProjects.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-black p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-black dark:text-white truncate">{p.name}</div>
                      <div className="text-[10.5px] font-mono text-neutral-500 truncate">
                        {p.id} · {p.files.length} files
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={p.url || `/p/${p.id}`}
                        className="h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 inline-flex items-center gap-1"
                        title="Open project"
                      >
                        <ExternalLink size={11} />
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          void initSession({ project: p, fresh: false });
                          setTab('files');
                        }}
                        className="h-7 px-2.5 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium cursor-pointer"
                      >
                        Attach
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CloudUpload,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  History,
  Info,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AppView } from '../types/cortex';
import { useFirebaseAuth } from '../context/FirebaseContext';
import { saveUserSecret } from '../lib/firestoreSync';
import { IdePanelSkeleton } from './SkeletonShell';
import { CortexLogo } from './CortexLogo';

interface CortexStudioViewProps {
  getFreshIdToken: () => Promise<string | null>;
  onNavigate: (view: AppView) => void;
  userEmail: string;
}

interface StudioHealthData {
  ok: boolean;
  product: string;
  organization: string;
  upstream: { project: string; tag: string; license: string };
  identity: { uid: string; email: string | null; userSlug: string };
  authorization: {
    authorized: boolean;
    accessScope: string;
    hasPersonalKey: boolean;
    hasSharedEnvKey: boolean;
    reason?: string;
  };
  vmConfigured: boolean;
}

interface WorkspaceMeta {
  id: string;
  name: string;
  template: string;
  createdAt: string | null;
  updatedAt: string | null;
  closed?: boolean;
  activeFile?: string | null;
  openTabs?: string[];
  fileCount?: number;
  totalBytes?: number;
  isActive?: boolean;
}

interface FileTreeEntry {
  path: string;
  name: string;
  type: 'file' | 'directory';
  size: number;
}

interface OpenTabDoc {
  path: string;
  content: string;
  savedContent: string;
  sha256: string;
  saving: boolean;
  lineCount: number;
}

interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

interface DiagnosticItem {
  file: string;
  line: number;
  column: number;
  severity: string;
  source: string;
  message: string;
}

interface TerminalSessionMeta {
  id: string;
  name: string;
  workspaceId: string | null;
  cwd: string;
  status: string;
  updatedAt: string;
  lastCommand?: string;
}

interface SnapshotMeta {
  id: string;
  workspaceId: string;
  label: string;
  createdAt: string;
  archiveBytes: number;
  fileCount: number;
}

interface PreviewEntry {
  id: string;
  workspaceId: string;
  port: number;
  status: string;
  alive: boolean;
  command?: string;
}

interface RuntimeInspectData {
  os?: { platform: string; release: string; arch: string; cpus: number; totalMemBytes: number; freeMemBytes: number };
  disk?: { totalKiB: number; usedKiB: number; availableKiB: number; capacity: string; mount: string } | null;
  toolchains?: { node: string; npm: string | null; python3: string | null; git: string | null };
  cortexStudioIde?: { installed: boolean; running: boolean; pid: number | null; rssKiB: number; diskBytes: number; host: string; port: number };
  userStorage?: { userSlug: string; workspacesBase: string; usedBytes: number };
}

interface AuditEntry {
  id: string;
  timestamp: string;
  action: string;
  workspaceId?: string;
  ok: boolean;
  detail: string;
}

type LeftPanel = 'explorer' | 'search' | 'git' | 'snapshots' | 'runtime';
type BottomTab = 'terminal' | 'problems' | 'output' | 'previews' | 'audit';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function getFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return <Globe size={13} className="shrink-0 text-amber-500" />;
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return <FileCode2 size={13} className="shrink-0 text-blue-500" />;
  if (lower.endsWith('.js') || lower.endsWith('.jsx')) return <FileCode2 size={13} className="shrink-0 text-yellow-500" />;
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return <FileCode2 size={13} className="shrink-0 text-cyan-500" />;
  if (lower.endsWith('.py')) return <FileCode2 size={13} className="shrink-0 text-emerald-500" />;
  if (lower.endsWith('.json')) return <FileCode2 size={13} className="shrink-0 text-purple-500" />;
  if (lower.endsWith('.md')) return <FileCode2 size={13} className="shrink-0 text-teal-500" />;
  return <FileCode2 size={13} className="shrink-0 text-neutral-500" />;
}

function tokenizeLine(line: string, lowerPath: string): Array<{ text: string; cls: string }> {
  const baseCls = 'text-neutral-900 dark:text-neutral-100';
  if (!line) return [{ text: ' ', cls: baseCls }];

  // HTML / XML / SVG
  if (lowerPath.endsWith('.html') || lowerPath.endsWith('.htm') || lowerPath.endsWith('.svg')) {
    const out: Array<{ text: string; cls: string }> = [];
    const regex = /(<!--[\s\S]*?-->|<\/?[a-zA-Z0-9-]+|\/?>|[a-zA-Z-:]+(?==)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) out.push({ text: line.slice(last, m.index), cls: baseCls });
      const tok = m[0];
      let cls = baseCls;
      if (tok.startsWith('<!--')) cls = 'text-neutral-400 dark:text-neutral-500 italic';
      else if (tok.startsWith('<') || tok === '>' || tok === '/>') cls = 'text-sky-600 dark:text-sky-400';
      else if (tok.startsWith('"') || tok.startsWith("'")) cls = 'text-emerald-600 dark:text-emerald-400';
      else cls = 'text-amber-600 dark:text-amber-300';
      out.push({ text: tok, cls });
      last = regex.lastIndex;
    }
    if (last < line.length) out.push({ text: line.slice(last), cls: baseCls });
    return out;
  }

  // CSS / SCSS
  if (lowerPath.endsWith('.css') || lowerPath.endsWith('.scss')) {
    const out: Array<{ text: string; cls: string }> = [];
    const regex = /(\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-fA-F]{3,8}\b|--[a-zA-Z0-9-]+|[a-zA-Z-]+(?=\s*:)|@[a-zA-Z-]+|-?\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms|deg)?\b)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) out.push({ text: line.slice(last, m.index), cls: baseCls });
      const tok = m[0];
      let cls = baseCls;
      if (tok.startsWith('/*')) cls = 'text-neutral-400 dark:text-neutral-500 italic';
      else if (tok.startsWith('"') || tok.startsWith("'")) cls = 'text-emerald-600 dark:text-emerald-400';
      else if (tok.startsWith('@')) cls = 'text-purple-600 dark:text-purple-400';
      else if (tok.startsWith('#') || /^-?\d/.test(tok)) cls = 'text-amber-600 dark:text-amber-300';
      else if (tok.startsWith('--')) cls = 'text-cyan-600 dark:text-cyan-300';
      else cls = 'text-sky-600 dark:text-sky-400';
      out.push({ text: tok, cls });
      last = regex.lastIndex;
    }
    if (last < line.length) out.push({ text: line.slice(last), cls: baseCls });
    return out;
  }

  // JSON
  if (lowerPath.endsWith('.json')) {
    const out: Array<{ text: string; cls: string }> = [];
    const regex = /("(?:[^"\\]|\\.)*"\s*(?=:)|"(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) out.push({ text: line.slice(last, m.index), cls: baseCls });
      const tok = m[0];
      let cls = baseCls;
      if (tok.startsWith('"') && regex.lastIndex < line.length && line[regex.lastIndex] === ':') cls = 'text-sky-600 dark:text-sky-400';
      else if (tok.startsWith('"')) cls = 'text-emerald-600 dark:text-emerald-400';
      else if (tok === 'true' || tok === 'false' || tok === 'null') cls = 'text-purple-600 dark:text-purple-400';
      else cls = 'text-amber-600 dark:text-amber-300';
      out.push({ text: tok, cls });
      last = regex.lastIndex;
    }
    if (last < line.length) out.push({ text: line.slice(last), cls: baseCls });
    return out;
  }

  // Markdown
  if (lowerPath.endsWith('.md')) {
    const trimmed = line.trimStart();
    if (/^#{1,6}\s/.test(trimmed)) return [{ text: line, cls: 'text-sky-600 dark:text-sky-400 font-semibold' }];
    const out: Array<{ text: string; cls: string }> = [];
    const regex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) out.push({ text: line.slice(last, m.index), cls: baseCls });
      const tok = m[0];
      const cls = tok.startsWith('`')
        ? 'text-amber-600 dark:text-amber-300'
        : tok.startsWith('**')
          ? 'text-purple-600 dark:text-purple-400 font-semibold'
          : 'text-emerald-600 dark:text-emerald-400';
      out.push({ text: tok, cls });
      last = regex.lastIndex;
    }
    if (last < line.length) out.push({ text: line.slice(last), cls: baseCls });
    return out;
  }

  // JS / TS / JSX / TSX / Python / Shell default
  const isPyOrSh = lowerPath.endsWith('.py') || lowerPath.endsWith('.sh');
  const commentRegex = isPyOrSh ? /(#.*)$/ : /(\/\/.*|\/\*[\s\S]*?\*\/)$/;
  const commentMatch = commentRegex.exec(line);
  const codePart = commentMatch ? line.slice(0, commentMatch.index) : line;
  const commentPart = commentMatch ? commentMatch[0] : '';

  const kw = isPyOrSh
    ? /\b(def|class|import|from|as|return|if|elif|else|for|while|in|not|and|or|try|except|finally|with|async|await|lambda|pass|break|continue|True|False|None|echo|export|fi|done|then|do|local|set)\b/
    : /\b(import|export|default|from|const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|class|extends|new|try|catch|finally|throw|async|await|typeof|instanceof|in|of|interface|type|enum|true|false|null|undefined|this|super|void)\b/;

  const out: Array<{ text: string; cls: string }> = [];
  const regex = new RegExp(`("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`|${kw.source}|\\b\\d+(?:\\.\\d+)?\\b)`, 'g');
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(codePart)) !== null) {
    if (m.index > last) out.push({ text: codePart.slice(last, m.index), cls: baseCls });
    const tok = m[0];
    let cls = baseCls;
    if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) cls = 'text-emerald-600 dark:text-emerald-400';
    else if (/^\d/.test(tok)) cls = 'text-amber-600 dark:text-amber-300';
    else cls = 'text-purple-600 dark:text-purple-400';
    out.push({ text: tok, cls });
    last = regex.lastIndex;
  }
  if (last < codePart.length) out.push({ text: codePart.slice(last), cls: baseCls });
  if (commentPart) out.push({ text: commentPart, cls: 'text-neutral-400 dark:text-neutral-500 italic' });
  return out;
}

function renderSyntaxHighlightedCode(code: string, filePath: string) {
  const lines = code.split('\n');
  const lowerPath = filePath.toLowerCase();
  return lines.map((line, idx) => {
    const tokens = tokenizeLine(line, lowerPath);
    return (
      <div key={idx} className="flex font-mono text-[13px] leading-6 min-h-[24px] whitespace-pre">
        <span className="w-12 shrink-0 text-right pr-4 select-none text-neutral-400 dark:text-neutral-600">{idx + 1}</span>
        <span className="whitespace-pre">
          {tokens.map((t, ti) => (
            <span key={ti} className={t.cls}>{t.text}</span>
          ))}
        </span>
      </div>
    );
  });
}

export function CortexStudioView({
  getFreshIdToken,
  onNavigate,
  userEmail,
}: CortexStudioViewProps) {
  const { user } = useFirebaseAuth();
  const [health, setHealth] = useState<StudioHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [byokKey, setByokKey] = useState('');
  const [byokSaving, setByokSaving] = useState(false);
  const [byokError, setByokError] = useState<string | null>(null);

  const [workspaces, setWorkspaces] = useState<WorkspaceMeta[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [files, setFiles] = useState<FileTreeEntry[]>([]);
  const [openTabs, setOpenTabs] = useState<OpenTabDoc[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [autosave, setAutosave] = useState(true);

  const [leftPanel, setLeftPanel] = useState<LeftPanel>('explorer');
  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [bottomDockExpanded, setBottomDockExpanded] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 768,
  );
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });

  // Modals & inline creation states
  const [showNewWsModal, setShowNewWsModal] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsTemplate, setNewWsTemplate] = useState<'blank' | 'react-vite' | 'node-api' | 'python-fastapi'>('react-vite');
  const [creatingWs, setCreatingWs] = useState(false);

  const [newItemKind, setNewItemKind] = useState<'file' | 'directory' | null>(null);
  const [newItemPath, setNewItemPath] = useState('');
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Search
  const [wsSearchQuery, setWsSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [searching, setSearching] = useState(false);

  // Git & Cloud Sync
  const [gitBranch, setGitBranch] = useState<string>('main');
  const [gitChanges, setGitChanges] = useState<string[]>([]);
  const [gitDiff, setGitDiff] = useState<string>('');
  const [commitMsg, setCommitMsg] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [githubRepo, setGithubRepo] = useState('');
  const [githubBranch, setGithubBranch] = useState('main');
  const [vercelProject, setVercelProject] = useState('');
  const [cloudActionBusy, setCloudActionBusy] = useState(false);

  // Snapshots
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [snapLabel, setSnapLabel] = useState('');
  const [compareResult, setCompareResult] = useState<{
    base: string;
    target: string;
    added: string[];
    removed: string[];
    modified: string[];
    unchangedCount: number;
  } | null>(null);

  // Runtime & IDE Server
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInspectData | null>(null);
  const [ideBusy, setIdeBusy] = useState(false);

  // Terminal & Bottom Panels
  const [terminals, setTerminals] = useState<TerminalSessionMeta[]>([]);
  const [activeTermId, setActiveTermId] = useState<string | null>(null);
  const [termOutput, setTermOutput] = useState<string>('');
  const [termCommand, setTermCommand] = useState('');
  const [runningCmd, setRunningCmd] = useState(false);

  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [taskOutput, setTaskOutput] = useState<string>('');
  const [runningTask, setRunningTask] = useState<string | null>(null);

  // Previews & Audit
  const [previews, setPreviews] = useState<PreviewEntry[]>([]);
  const [activePreviewUrl, setActivePreviewUrl] = useState<string | null>(null);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [showPreviewSplit, setShowPreviewSplit] = useState(false);
  const [previewKey, setPreviewKey] = useState(1);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const editorBackdropRef = useRef<HTMLDivElement | null>(null);

  const apiFetch = useCallback(
    async <T = Record<string, unknown>>(
      path: string,
      options: RequestInit = {},
    ): Promise<{ ok: boolean; status: number; data: T }> => {
      const token = await getFreshIdToken();
      const headers: Record<string, string> = {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...((options.headers as Record<string, string>) || {}),
      };
      const resp = await fetch(path, { ...options, headers, credentials: 'include' });
      const data = (await resp.json().catch(() => ({}))) as T;
      return { ok: resp.ok, status: resp.status, data };
    },
    [getFreshIdToken],
  );

  const activeDoc = useMemo(
    () => openTabs.find((t) => t.path === activePath) || null,
    [openTabs, activePath],
  );

  const loadWorkspaceDetails = useCallback(
    async (wsId: string) => {
      const [openRes, diagRes, gitRes, snapRes] = await Promise.all([
        apiFetch<{ ok: boolean; workspace?: WorkspaceMeta; files?: FileTreeEntry[]; error?: string }>(
          `/api/studio/workspaces/${encodeURIComponent(wsId)}/open`,
          { method: 'POST', body: JSON.stringify({}) },
        ),
        apiFetch<{ ok: boolean; diagnostics?: DiagnosticItem[] }>(
          `/api/studio/workspaces/${encodeURIComponent(wsId)}/editor/diagnostics`,
        ),
        apiFetch<{ ok: boolean; branch?: string; changedFiles?: string[] }>(
          `/api/studio/workspaces/${encodeURIComponent(wsId)}/git/status`,
        ),
        apiFetch<{ ok: boolean; snapshots?: SnapshotMeta[] }>(
          `/api/studio/workspaces/${encodeURIComponent(wsId)}/snapshots`,
        ),
      ]);

      if (openRes.ok && openRes.data.files) {
        setFiles(openRes.data.files);
      } else if (openRes.data.error) {
        setErrorBanner(openRes.data.error);
      }
      if (diagRes.ok && Array.isArray(diagRes.data.diagnostics)) {
        setDiagnostics(diagRes.data.diagnostics);
      }
      if (gitRes.ok) {
        if (gitRes.data.branch) setGitBranch(gitRes.data.branch);
        if (Array.isArray(gitRes.data.changedFiles)) setGitChanges(gitRes.data.changedFiles);
      }
      if (snapRes.ok && Array.isArray(snapRes.data.snapshots)) {
        setSnapshots(snapRes.data.snapshots);
      }
    },
    [apiFetch],
  );

  const openFileInEditor = useCallback(
    async (wsId: string, filePath: string) => {
      const existing = openTabs.find((t) => t.path === filePath);
      if (existing) {
        setActivePath(filePath);
        return;
      }
      const res = await apiFetch<{
        ok: boolean;
        content?: string;
        sha256?: string;
        lineCount?: number;
        error?: string;
      }>(`/api/studio/workspaces/${encodeURIComponent(wsId)}/editor/open`, {
        method: 'POST',
        body: JSON.stringify({ path: filePath }),
      });
      if (!res.ok) {
        setErrorBanner(res.data.error || `Failed to open ${filePath}`);
        return;
      }
      const content = res.data.content ?? '';
      const doc: OpenTabDoc = {
        path: filePath,
        content,
        savedContent: content,
        sha256: res.data.sha256 || '',
        saving: false,
        lineCount: res.data.lineCount ?? content.split('\n').length,
      };
      setOpenTabs((prev) => (prev.some((t) => t.path === filePath) ? prev : [...prev, doc]));
      setActivePath(filePath);
      setErrorBanner(null);
    },
    [apiFetch, openTabs],
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const hRes = await apiFetch<StudioHealthData>('/api/studio/health');
      if (hRes.ok) {
        setHealth(hRes.data);
      } else {
        setErrorBanner((hRes.data as unknown as { error?: string }).error || 'Failed to inspect Cortex Studio status.');
      }

      const auditRes = await apiFetch<{ ok: boolean; entries?: AuditEntry[] }>('/api/studio/audit');
      if (auditRes.ok && Array.isArray(auditRes.data.entries)) {
        setAuditEntries(auditRes.data.entries);
      }

      if (!hRes.data?.vmConfigured || !hRes.data?.authorization?.authorized) {
        setLoading(false);
        return;
      }

      const [wsRes, rtRes, termRes, prevRes] = await Promise.all([
        apiFetch<{ ok: boolean; workspaces?: WorkspaceMeta[]; activeWorkspaceId?: string | null }>(
          '/api/studio/workspaces',
        ),
        apiFetch<RuntimeInspectData & { ok: boolean }>('/api/studio/runtime/inspect'),
        apiFetch<{ ok: boolean; terminals?: TerminalSessionMeta[] }>('/api/studio/terminals'),
        apiFetch<{ ok: boolean; previews?: PreviewEntry[] }>('/api/studio/previews'),
      ]);

      if (rtRes.ok) setRuntimeInfo(rtRes.data);
      if (termRes.ok && Array.isArray(termRes.data.terminals)) {
        setTerminals(termRes.data.terminals);
        if (!activeTermId && termRes.data.terminals[0]) {
          setActiveTermId(termRes.data.terminals[0].id);
        }
      }
      if (prevRes.ok && Array.isArray(prevRes.data.previews)) {
        setPreviews(prevRes.data.previews);
      }

      if (wsRes.ok && Array.isArray(wsRes.data.workspaces)) {
        setWorkspaces(wsRes.data.workspaces);
        const chosen =
          (activeWsId && wsRes.data.workspaces.some((w) => w.id === activeWsId) ? activeWsId : null) ||
          wsRes.data.activeWorkspaceId ||
          wsRes.data.workspaces[0]?.id ||
          null;
        setActiveWsId(chosen);
        if (chosen) {
          await loadWorkspaceDetails(chosen);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeTermId, activeWsId, apiFetch, loadWorkspaceDetails]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveDocument = useCallback(
    async (docToSave: OpenTabDoc) => {
      if (!activeWsId) return;
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === docToSave.path ? { ...t, saving: true } : t)),
      );
      const res = await apiFetch<{ ok: boolean; sha256?: string; error?: string }>(
        `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files`,
        {
          method: 'PUT',
          body: JSON.stringify({
            path: docToSave.path,
            content: docToSave.content,
            expectedSha256: docToSave.sha256 || undefined,
          }),
        },
      );
      if (res.ok) {
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.path === docToSave.path
              ? {
                  ...t,
                  savedContent: docToSave.content,
                  sha256: res.data.sha256 || t.sha256,
                  saving: false,
                }
              : t,
          ),
        );
        setStatusMessage(`Saved ${docToSave.path}`);
        void apiFetch<{ ok: boolean; diagnostics?: DiagnosticItem[] }>(
          `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/editor/diagnostics`,
        ).then((d) => {
          if (d.ok && Array.isArray(d.data.diagnostics)) setDiagnostics(d.data.diagnostics);
        });
      } else {
        setOpenTabs((prev) =>
          prev.map((t) => (t.path === docToSave.path ? { ...t, saving: false } : t)),
        );
        setErrorBanner(res.data.error || `Failed to save ${docToSave.path}`);
      }
    },
    [activeWsId, apiFetch],
  );

  // Autosave debounce
  useEffect(() => {
    if (!autosave || !activeDoc) return;
    if (activeDoc.content === activeDoc.savedContent || activeDoc.saving) return;
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      void saveDocument(activeDoc);
    }, 1200);
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, [activeDoc, autosave, saveDocument]);

  // Global keyboard shortcuts inside editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (activeDoc) {
          e.preventDefault();
          void saveDocument(activeDoc);
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (activeDoc) {
          e.preventDefault();
          setShowFindBar((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDoc, saveDocument]);

  const handleCreateWorkspace = async () => {
    const name = newWsName.trim();
    if (!name) return;
    setCreatingWs(true);
    setErrorBanner(null);
    const res = await apiFetch<{ ok: boolean; workspace?: WorkspaceMeta; error?: string }>(
      '/api/studio/workspaces',
      {
        method: 'POST',
        body: JSON.stringify({ name, template: newWsTemplate }),
      },
    );
    setCreatingWs(false);
    if (!res.ok || !res.data.workspace) {
      setErrorBanner(res.data.error || 'Could not create workspace.');
      return;
    }
    const createdId = res.data.workspace.id;
    setShowNewWsModal(false);
    setNewWsName('');
    setOpenTabs([]);
    setActivePath(null);
    setActiveWsId(createdId);
    setStatusMessage(`Created workspace "${createdId}"`);
    await refreshAll();
    await loadWorkspaceDetails(createdId);
  };

  const handleCreateEntry = async () => {
    if (!activeWsId || !newItemKind || !newItemPath.trim()) return;
    const targetPath = newItemPath.trim();
    const res = await apiFetch<{ ok: boolean; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files`,
      {
        method: 'POST',
        body: JSON.stringify({ path: targetPath, type: newItemKind, content: '' }),
      },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Could not create entry.');
      return;
    }
    setNewItemKind(null);
    setNewItemPath('');
    await loadWorkspaceDetails(activeWsId);
    if (newItemKind === 'file') {
      await openFileInEditor(activeWsId, targetPath);
    }
  };

  const handleRenameEntry = async (oldPath: string) => {
    if (!activeWsId || !renameValue.trim() || renameValue.trim() === oldPath) {
      setRenameTarget(null);
      return;
    }
    const toPath = renameValue.trim();
    const res = await apiFetch<{ ok: boolean; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files/move`,
      {
        method: 'POST',
        body: JSON.stringify({ fromPath: oldPath, toPath }),
      },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Rename failed.');
      return;
    }
    setOpenTabs((prev) => prev.map((t) => (t.path === oldPath ? { ...t, path: toPath } : t)));
    if (activePath === oldPath) setActivePath(toPath);
    setRenameTarget(null);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleDeleteEntry = async (targetPath: string) => {
    if (!activeWsId) return;
    const res = await apiFetch<{ ok: boolean; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files?path=${encodeURIComponent(targetPath)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Delete failed.');
      return;
    }
    setOpenTabs((prev) => prev.filter((t) => t.path !== targetPath));
    if (activePath === targetPath) setActivePath(null);
    setStatusMessage(`Deleted ${targetPath}`);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleImportLocalFiles = async (fileList: FileList | null) => {
    if (!activeWsId || !fileList || fileList.length === 0) return;
    let count = 0;
    for (const file of Array.from(fileList)) {
      const content = await file.text();
      const relPath = (file.webkitRelativePath || file.name).replace(/^\/+/, '');
      const res = await apiFetch<{ ok: boolean }>(
        `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files`,
        {
          method: 'PUT',
          body: JSON.stringify({ path: relPath, content }),
        },
      );
      if (res.ok) count++;
    }
    setStatusMessage(`Imported ${count} file(s) into ${activeWsId}`);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleWorkspaceSearch = async () => {
    if (!activeWsId || !wsSearchQuery.trim()) return;
    setSearching(true);
    const res = await apiFetch<{ ok: boolean; matches?: SearchMatch[]; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/files/search?q=${encodeURIComponent(wsSearchQuery.trim())}`,
    );
    setSearching(false);
    if (res.ok && Array.isArray(res.data.matches)) {
      setSearchMatches(res.data.matches);
    } else if (res.data.error) {
      setErrorBanner(res.data.error);
    }
  };

  const handleRunTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termCommand.trim() || runningCmd) return;
    const cmdText = termCommand.trim();
    setTermCommand('');
    setRunningCmd(true);
    setBottomTab('terminal');

    const res = await apiFetch<{
      ok: boolean;
      terminalId?: string;
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      error?: string;
    }>('/api/studio/terminals/exec', {
      method: 'POST',
      body: JSON.stringify({
        terminalId: activeTermId || undefined,
        workspaceId: activeWsId || undefined,
        command: cmdText,
      }),
    });
    setRunningCmd(false);

    if (res.ok) {
      if (res.data.terminalId) setActiveTermId(res.data.terminalId);
      const block = `$ ${cmdText}\n${res.data.stdout || ''}${res.data.stderr ? `[stderr]\n${res.data.stderr}` : ''}[exit ${res.data.exitCode ?? 0}]\n`;
      setTermOutput((prev) => `${prev}${prev ? '\n' : ''}${block}`);
    } else {
      setTermOutput((prev) => `${prev}\n$ ${cmdText}\n[error] ${res.data.error || 'Execution failed'}\n`);
    }
    if (activeWsId) void loadWorkspaceDetails(activeWsId);
  };

  const handleNewTerminal = async () => {
    const res = await apiFetch<{ ok: boolean; terminal?: TerminalSessionMeta }>('/api/studio/terminals', {
      method: 'POST',
      body: JSON.stringify({ workspaceId: activeWsId || undefined, name: `bash-${terminals.length + 1}` }),
    });
    if (res.ok && res.data.terminal) {
      setTerminals((prev) => [res.data.terminal!, ...prev]);
      setActiveTermId(res.data.terminal.id);
      setTermOutput('');
    }
  };

  const handleRunProjectTask = async (task: 'build' | 'test' | 'lint' | 'format') => {
    if (!activeWsId) return;
    setRunningTask(task);
    setBottomTab('output');
    const res = await apiFetch<{
      ok: boolean;
      executed?: boolean;
      command?: string;
      exitCode?: number;
      stdout?: string;
      stderr?: string;
      message?: string;
      error?: string;
    }>(`/api/studio/workspaces/${encodeURIComponent(activeWsId)}/tasks/${task}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setRunningTask(null);
    if (!res.ok) {
      setTaskOutput(`[${task}] Error: ${res.data.error || 'Failed'}\n`);
      return;
    }
    if (!res.data.executed) {
      setTaskOutput(`[${task}] ${res.data.message || 'Not configured in this workspace.'}\n`);
      return;
    }
    setTaskOutput(
      `[${task}] $ ${res.data.command} (exit ${res.data.exitCode})\n${res.data.stdout || ''}${res.data.stderr ? `\n[stderr]\n${res.data.stderr}` : ''}`,
    );
  };

  const handleStartPreview = async () => {
    if (!activeWsId) return;
    setStatusMessage('Starting loopback preview server...');
    const res = await apiFetch<{
      ok: boolean;
      id?: string;
      port?: number;
      previewPath?: string;
      error?: string;
    }>('/api/studio/previews/start', {
      method: 'POST',
      body: JSON.stringify({ workspaceId: activeWsId }),
    });
    if (!res.ok || !res.data.previewPath) {
      setErrorBanner(res.data.error || 'Failed starting preview server.');
      return;
    }
    setActivePreviewId(res.data.id || null);
    setActivePreviewUrl(res.data.previewPath);
    setShowPreviewSplit(true);
    setPreviewKey((k) => k + 1);
    setStatusMessage(`Preview active on 127.0.0.1:${res.data.port}`);
    const pList = await apiFetch<{ ok: boolean; previews?: PreviewEntry[] }>('/api/studio/previews');
    if (pList.ok && Array.isArray(pList.data.previews)) setPreviews(pList.data.previews);
  };

  const handleStopPreview = async (previewId?: string) => {
    await apiFetch('/api/studio/previews/stop', {
      method: 'POST',
      body: JSON.stringify({ previewId }),
    });
    if (!previewId || previewId === activePreviewId) {
      setActivePreviewUrl(null);
      setActivePreviewId(null);
      setShowPreviewSplit(false);
    }
    const pList = await apiFetch<{ ok: boolean; previews?: PreviewEntry[] }>('/api/studio/previews');
    if (pList.ok && Array.isArray(pList.data.previews)) setPreviews(pList.data.previews);
    setStatusMessage('Stopped preview server and revoked access token.');
  };

  const handleInstallIde = async () => {
    setIdeBusy(true);
    setBottomTab('output');
    setTaskOutput('Installing headless OpenVSCode Server (v1.109.5, MIT) into /data/cortex-studio...\n');
    const res = await apiFetch<{
      ok: boolean;
      report?: Record<string, unknown>;
      outputTail?: string;
      error?: string;
    }>('/api/studio/ide/install', { method: 'POST', body: JSON.stringify({}) });
    setIdeBusy(false);
    if (!res.ok) {
      setTaskOutput((p) => `${p}\n[error] ${res.data.error || 'Install failed'}`);
      setErrorBanner(res.data.error || 'Cortex Studio IDE install failed.');
      return;
    }
    setTaskOutput(`${res.data.outputTail || ''}\n\nReport: ${JSON.stringify(res.data.report || {}, null, 2)}`);
    setStatusMessage('Headless Cortex Studio IDE installed on VM.');
    const rtRes = await apiFetch<RuntimeInspectData & { ok: boolean }>('/api/studio/runtime/inspect');
    if (rtRes.ok) setRuntimeInfo(rtRes.data);
  };

  const handleIdeControl = async (action: 'start' | 'stop') => {
    setIdeBusy(true);
    const res = await apiFetch<{ ok: boolean; error?: string }>(`/api/studio/ide/${action}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setIdeBusy(false);
    if (!res.ok) {
      setErrorBanner(res.data.error || `Failed to ${action} IDE server.`);
      return;
    }
    const rtRes = await apiFetch<RuntimeInspectData & { ok: boolean }>('/api/studio/runtime/inspect');
    if (rtRes.ok) setRuntimeInfo(rtRes.data);
    setStatusMessage(`IDE server ${action === 'start' ? 'started on 127.0.0.1:31337' : 'stopped'}.`);
  };

  const handleLaunchIdeOnDesktop = async (forceReopen = true) => {
    setIdeBusy(true);
    const res = await apiFetch<{ ok: boolean; desktopShortcut?: string; activeFolder?: string; error?: string }>(
      '/api/studio/ide/launch-desktop',
      {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: activeWsId || undefined,
          reopen: forceReopen,
        }),
      },
    );
    setIdeBusy(false);
    if (!res.ok || !res.data.ok) {
      setErrorBanner(res.data.error || 'Failed launching Cortex Studio IDE on VM desktop.');
      return;
    }
    const rtRes = await apiFetch<RuntimeInspectData & { ok: boolean }>('/api/studio/runtime/inspect');
    if (rtRes.ok) setRuntimeInfo(rtRes.data);
    setStatusMessage(
      res.data.activeFolder
        ? `Opened ${res.data.activeFolder.split('/').pop()} in VM IDE.`
        : 'Cortex Studio IDE opened on VM Desktop.',
    );
  };

  const handleGitCommit = async () => {
    if (!activeWsId || !commitMsg.trim()) return;
    const res = await apiFetch<{ ok: boolean; committed?: boolean; commitHash?: string; message?: string; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/git/commit`,
      { method: 'POST', body: JSON.stringify({ message: commitMsg.trim() }) },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Commit failed.');
      return;
    }
    setCommitMsg('');
    setStatusMessage(
      res.data.committed ? `Committed ${res.data.commitHash}` : res.data.message || 'Working tree clean.',
    );
    await loadWorkspaceDetails(activeWsId);
  };

  const handleInspectDiff = async () => {
    if (!activeWsId) return;
    const res = await apiFetch<{ ok: boolean; diff?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/git/diff`,
    );
    if (res.ok) {
      setGitDiff(res.data.diff || '(No uncommitted diff)');
    }
  };

  const handleGitCheckout = async () => {
    if (!activeWsId || !newBranchName.trim()) return;
    const res = await apiFetch<{ ok: boolean; branch?: string; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/git/checkout`,
      { method: 'POST', body: JSON.stringify({ branch: newBranchName.trim(), create: true }) },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Branch checkout failed.');
      return;
    }
    setNewBranchName('');
    setStatusMessage(`Switched to branch ${res.data.branch}`);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleGithubSync = async (mode: 'pull' | 'push') => {
    if (!activeWsId || !githubRepo.trim()) return;
    setCloudActionBusy(true);
    const res = await apiFetch<{ ok: boolean; filesWritten?: number; pushedCount?: number; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/git/${mode}`,
      {
        method: 'POST',
        body: JSON.stringify({
          repo: githubRepo.trim(),
          branch: githubBranch.trim() || 'main',
          message: `Sync ${activeWsId} from Cortex Studio`,
        }),
      },
    );
    setCloudActionBusy(false);
    if (!res.ok) {
      setErrorBanner(res.data.error || `GitHub ${mode} failed.`);
      return;
    }
    setStatusMessage(
      mode === 'pull'
        ? `Pulled ${res.data.filesWritten ?? 0} files via credential-isolated gateway`
        : `Pushed ${res.data.pushedCount ?? 0} files via credential-isolated gateway`,
    );
    await loadWorkspaceDetails(activeWsId);
  };

  const handleDeployVercel = async () => {
    if (!activeWsId) return;
    setCloudActionBusy(true);
    setBottomTab('output');
    const res = await apiFetch<{ ok: boolean; url?: string; readyState?: string; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/deploy/vercel`,
      {
        method: 'POST',
        body: JSON.stringify({ project: vercelProject.trim() || activeWsId, environment: 'preview' }),
      },
    );
    setCloudActionBusy(false);
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Vercel deployment failed.');
      return;
    }
    setTaskOutput(`Vercel Deployment (${res.data.readyState}): ${res.data.url || 'created'}`);
    setStatusMessage(`Deployed to Vercel: ${res.data.url || 'queued'}`);
  };

  const handleCreateSnapshot = async () => {
    if (!activeWsId) return;
    const res = await apiFetch<{ ok: boolean; snapshot?: SnapshotMeta; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/snapshots`,
      { method: 'POST', body: JSON.stringify({ label: snapLabel.trim() || 'Checkpoint' }) },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Snapshot creation failed.');
      return;
    }
    setSnapLabel('');
    setStatusMessage(`Snapshot ${res.data.snapshot?.id} created`);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleRestoreSnapshot = async (snapshotId: string) => {
    if (!activeWsId) return;
    const res = await apiFetch<{ ok: boolean; error?: string }>(
      `/api/studio/workspaces/${encodeURIComponent(activeWsId)}/snapshots/restore`,
      { method: 'POST', body: JSON.stringify({ snapshotId }) },
    );
    if (!res.ok) {
      setErrorBanner(res.data.error || 'Restore failed.');
      return;
    }
    setOpenTabs([]);
    setActivePath(null);
    setStatusMessage(`Restored snapshot ${snapshotId}`);
    await loadWorkspaceDetails(activeWsId);
  };

  const handleCompareSnapshot = async (snapshotId: string) => {
    if (!activeWsId) return;
    const res = await apiFetch<{
      ok: boolean;
      base: string;
      target: string;
      added: string[];
      removed: string[];
      modified: string[];
      unchangedCount: number;
      error?: string;
    }>(`/api/studio/workspaces/${encodeURIComponent(activeWsId)}/snapshots/compare`, {
      method: 'POST',
      body: JSON.stringify({ snapshotId }),
    });
    if (res.ok) {
      setCompareResult(res.data);
    } else {
      setErrorBanner(res.data.error || 'Compare failed.');
    }
  };

  const handleReplaceInActive = () => {
    if (!activeDoc || !findQuery) return;
    const updated = activeDoc.content.split(findQuery).join(replaceQuery);
    setOpenTabs((prev) =>
      prev.map((t) => (t.path === activeDoc.path ? { ...t, content: updated, lineCount: updated.split('\n').length } : t)),
    );
  };

  if (loading && !health) {
    return <IdePanelSkeleton />;
  }

  // Unconfigured or unauthorized state: honest setup guidance without fake data
  if (!loading && health && (!health.vmConfigured || !health.authorization.authorized)) {
    return (
      <div className="flex-1 overflow-y-auto p-6 md:p-10 bg-white dark:bg-black">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="flex items-start justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.08em] text-neutral-500">
                <CortexLogo size="xs" variant="symbol" />
                <span>AIRCIMPco · Cortex Studio</span>
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-black dark:text-white">
                Cortex Studio Workbench
              </h1>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                AI-native browser IDE backed by headless OpenVSCode Server (MIT) and per-user isolated VM workspaces.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} />
              Recheck
            </button>
          </div>

          {!health.authorization.authorized ? (
            <div className="p-5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-black dark:text-white">
                <ShieldCheck size={16} />
                <span>Per-User VM Authorization Required</span>
              </div>
              <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                {health.authorization.reason}
              </p>
              <p className="text-xs font-mono text-neutral-500">
                Signed in as: {userEmail || health.identity.uid} ({health.identity.userSlug})
              </p>
              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('hub')}
                  className="h-8 px-3.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                >
                  Open MCP Hub (Add Personal Key)
                </button>
              </div>
            </div>
          ) : (
            <div className="p-5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-4">
              <div className="flex items-center gap-2 text-sm font-medium text-black dark:text-white">
                <Server size={16} />
                <span>Connect Your Personal Linux VM (BYOK)</span>
              </div>
              <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                Cortex Studio executes workspaces, editors, bash terminals, language diagnostics, snapshots, and headless OpenVSCode Server inside your own InstaBox Linux VM. Paste your personal <code className="font-mono">ibk_...</code> API key below — no server environment variable required.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = byokKey.trim();
                  if (!clean) return;
                  setByokSaving(true);
                  setByokError(null);
                  void apiFetch<{ ok?: boolean; error?: string }>('/api/connections/providers/instabox', {
                    method: 'POST',
                    body: JSON.stringify({ token: clean }),
                  }).then((res) => {
                    if (!res.ok || !res.data.ok) {
                      setByokError(res.data.error || 'Could not validate InstaBox API key.');
                      setByokSaving(false);
                      return;
                    }
                    if (user) {
                      void saveUserSecret(user.uid, 'instabox', clean);
                    }
                    setByokKey('');
                    setByokSaving(false);
                    void refreshAll();
                  });
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="password"
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder="ibk_... (paste your InstaBox API key)"
                  autoComplete="off"
                  className="flex-1 h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 font-mono text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
                <button
                  type="submit"
                  disabled={byokSaving || !byokKey.trim()}
                  className="h-9 px-4 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {byokSaving ? 'Connecting VM...' : 'Connect & Launch Studio'}
                </button>
              </form>
              {byokError && (
                <div className="text-xs text-red-600 dark:text-red-400">{byokError}</div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('vm')}
                  className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                >
                  Open VM Studio
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('hub')}
                  className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                >
                  Manage in MCP Catalog
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-white dark:bg-black text-black dark:text-[#ededed]">
      {/* Top IDE Toolbar */}
      <header className="h-10 sm:h-12 px-2 sm:px-3 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
          <div className="flex items-center gap-1.5 pr-1.5 sm:pr-2 border-r border-neutral-200 dark:border-neutral-800 shrink-0">
            <CortexLogo size="xs" variant="symbol" />
            <span className="hidden sm:inline text-xs font-semibold tracking-tight whitespace-nowrap">Cortex Studio</span>
            <span className="sm:hidden text-[11px] font-semibold tracking-tight whitespace-nowrap">Studio</span>
          </div>

          {/* Workspace Switcher */}
          <select
            value={activeWsId || ''}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) return;
              setActiveWsId(id);
              setOpenTabs([]);
              setActivePath(null);
              void loadWorkspaceDetails(id);
            }}
            className="h-7 px-1.5 sm:px-2 max-w-[140px] sm:max-w-[240px] truncate rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11px] sm:text-xs font-mono text-black dark:text-white focus:outline-none"
          >
            {workspaces.length === 0 ? (
              <option value="">No workspaces yet</option>
            ) : (
              workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name && w.name !== w.id ? `${w.name} (${w.id})` : w.id} ({w.fileCount ?? 0} files)
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            onClick={() => setShowNewWsModal(true)}
            className="h-7 px-2 sm:px-2.5 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={12} />
            <span>New</span>
            <span className="hidden sm:inline"> Workspace</span>
          </button>

          {activeWsId && (
            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-neutral-500 pl-1">
              <GitBranch size={12} />
              {gitBranch}
              {gitChanges.length > 0 ? ` (${gitChanges.length} modified)` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {statusMessage && (
            <span className="hidden xl:inline text-[11px] font-mono text-neutral-500 truncate max-w-[220px]">
              {statusMessage}
            </span>
          )}

          {activeDoc && (
            <button
              type="button"
              onClick={() => void saveDocument(activeDoc)}
              disabled={activeDoc.saving}
              className="h-7 px-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium flex items-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap"
            >
              <Save size={12} />
              {activeDoc.saving
                ? 'Saving...'
                : activeDoc.content !== activeDoc.savedContent
                  ? 'Save*'
                  : 'Saved'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setAutosave((a) => !a)}
            className={`h-7 px-2 rounded-md border text-[11px] font-mono cursor-pointer whitespace-nowrap ${
              autosave
                ? 'border-neutral-400 dark:border-neutral-600 text-black dark:text-white'
                : 'border-neutral-200 dark:border-neutral-800 text-neutral-500'
            }`}
            title="Toggle editor autosave"
          >
            Auto:{autosave ? 'ON' : 'OFF'}
          </button>

          {activeWsId && (
            <>
              <button
                type="button"
                onClick={() => void handleRunProjectTask('build')}
                disabled={Boolean(runningTask)}
                className="h-7 px-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap"
              >
                {runningTask === 'build' ? 'Building...' : 'Build'}
              </button>
              <button
                type="button"
                onClick={() => void handleRunProjectTask('test')}
                disabled={Boolean(runningTask)}
                className="h-7 px-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap"
              >
                {runningTask === 'test' ? 'Testing...' : 'Test'}
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchIdeOnDesktop(true)}
                disabled={ideBusy}
                className="h-7 px-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap disabled:opacity-40"
                title="Open this exact workspace inside the VM Desktop OpenVSCode IDE"
              >
                {ideBusy ? 'Opening...' : 'Open in VM IDE'}
              </button>
              <button
                type="button"
                onClick={() =>
                  activePreviewUrl
                    ? setShowPreviewSplit((v) => !v)
                    : void handleStartPreview()
                }
                className="h-7 px-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium flex items-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer whitespace-nowrap"
              >
                <Globe size={12} />
                {activePreviewUrl ? (showPreviewSplit ? 'Hide Preview' : 'Show Preview') : 'Preview'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void refreshAll()}
            className="h-7 w-7 rounded-md border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            title="Refresh workspace"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      {errorBanner && (
        <div className="px-3 py-1.5 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-red-600 dark:text-red-400">
          <span className="truncate">{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="ml-2 cursor-pointer">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Split Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Narrow Left Icon Bar */}
        <div className="w-10 border-r border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col items-center py-2 gap-1 shrink-0">
          {(
            [
              { id: 'explorer', label: 'Explorer', icon: FolderOpen },
              { id: 'search', label: 'Search', icon: Search },
              { id: 'git', label: 'Source Control & Deploy', icon: GitBranch },
              { id: 'snapshots', label: 'Snapshots', icon: Archive },
              { id: 'runtime', label: 'Runtime & OpenVSCode IDE', icon: Cpu },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = leftPanel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    if (leftPanel === item.id && mobilePanelOpen) {
                      setMobilePanelOpen(false);
                    } else {
                      setLeftPanel(item.id);
                      setMobilePanelOpen(true);
                    }
                  } else {
                    setLeftPanel(item.id);
                  }
                }}
                title={item.label}
                className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-neutral-200/80 dark:bg-neutral-800 text-black dark:text-white'
                    : 'text-neutral-500 hover:text-black dark:hover:text-white'
                }`}
              >
                <Icon size={15} />
              </button>
            );
          })}
        </div>

        {/* Left Sidebar Panel (Desktop persistent, Mobile slide-over drawer) */}
        {mobilePanelOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs md:hidden"
            onClick={() => setMobilePanelOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside
          className={`${
            mobilePanelOpen
              ? 'fixed inset-y-0 left-10 z-50 flex w-[min(78vw,280px)] shadow-2xl md:static md:w-64 md:shadow-none md:z-auto'
              : 'hidden md:flex md:w-64'
          } border-r border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex-col min-h-0 shrink-0`}
        >
          {mobilePanelOpen && (
            <div className="md:hidden h-9 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-[11px] font-medium text-neutral-500 shrink-0">
              <span className="uppercase tracking-[0.06em]">{leftPanel}</span>
              <button
                type="button"
                onClick={() => setMobilePanelOpen(false)}
                className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                aria-label="Close panel"
              >
                <X size={14} />
              </button>
            </div>
          )}
          {leftPanel === 'explorer' && (
            <>
              <div className="h-9 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  Explorer
                </span>
                {activeWsId && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setNewItemKind('file');
                        setNewItemPath('');
                      }}
                      title="New File"
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      <FilePlus2 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewItemKind('directory');
                        setNewItemPath('');
                      }}
                      title="New Folder"
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      <FolderPlus size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Import Local Files"
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      <Upload size={13} />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => void handleImportLocalFiles(e.target.files)}
                    />
                  </div>
                )}
              </div>

              {newItemKind && (
                <div className="p-2 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-1">
                  <input
                    type="text"
                    value={newItemPath}
                    onChange={(e) => setNewItemPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreateEntry();
                      if (e.key === 'Escape') setNewItemKind(null);
                    }}
                    placeholder={newItemKind === 'file' ? 'src/index.ts' : 'src/utils'}
                    autoFocus
                    className="flex-1 h-7 px-2 rounded bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 text-xs font-mono focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateEntry()}
                    className="h-7 px-2 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] cursor-pointer"
                  >
                    <Check size={12} />
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto py-1">
                {!activeWsId ? (
                  <div className="p-4 text-xs text-neutral-500 space-y-2">
                    <p>No workspace opened yet.</p>
                    <button
                      type="button"
                      onClick={() => setShowNewWsModal(true)}
                      className="underline underline-offset-4 text-black dark:text-white cursor-pointer"
                    >
                      Create your first project workspace
                    </button>
                  </div>
                ) : files.length === 0 ? (
                  <div className="p-4 text-xs text-neutral-500">Empty workspace.</div>
                ) : (
                  files.map((entry) => {
                    const depth = entry.path.split('/').length - 1;
                    const isSelected = activePath === entry.path;
                    return (
                      <div
                        key={entry.path}
                        className={`group flex items-center justify-between pr-2 py-1 text-xs cursor-pointer ${
                          isSelected
                            ? 'bg-neutral-200/80 dark:bg-neutral-900 text-black dark:text-white'
                            : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900/60'
                        }`}
                        style={{ paddingLeft: `${10 + depth * 12}px` }}
                        onClick={() => {
                          if (entry.type === 'file' && activeWsId) {
                            void openFileInEditor(activeWsId, entry.path);
                          }
                        }}
                      >
                        {renameTarget === entry.path ? (
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRenameEntry(entry.path);
                              if (e.key === 'Escape') setRenameTarget(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            autoFocus
                            className="flex-1 h-6 px-1.5 rounded bg-white dark:bg-black border border-neutral-400 text-[11px] font-mono"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5 min-w-0">
                            {entry.type === 'directory' ? (
                              <FolderOpen size={13} className="shrink-0 text-neutral-500" />
                            ) : (
                              getFileIcon(entry.name || entry.path)
                            )}
                            <span className="truncate font-mono text-[11.5px]">{entry.name && entry.name.trim() ? entry.name : entry.path.split('/').pop() || entry.path}</span>
                          </div>
                        )}
                        <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenameTarget(entry.path);
                              setRenameValue(entry.path);
                            }}
                            title="Rename / Move"
                            className="text-[10px] text-neutral-500 hover:text-black dark:hover:text-white px-1 cursor-pointer"
                          >
                            mv
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteEntry(entry.path);
                            }}
                            title="Delete"
                            className="text-neutral-500 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {leftPanel === 'search' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="h-9 px-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                Search Workspace
              </div>
              <div className="p-2.5 border-b border-neutral-200 dark:border-neutral-800 flex gap-1.5">
                <input
                  type="text"
                  value={wsSearchQuery}
                  onChange={(e) => setWsSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleWorkspaceSearch();
                  }}
                  placeholder="Search text..."
                  className="flex-1 h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleWorkspaceSearch()}
                  disabled={searching || !activeWsId}
                  className="h-7 px-2.5 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] cursor-pointer"
                >
                  {searching ? '...' : 'Go'}
                </button>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-900">
                {searchMatches.map((m, i) => (
                  <button
                    key={`${m.path}:${m.line}:${i}`}
                    type="button"
                    onClick={() => activeWsId && void openFileInEditor(activeWsId, m.path)}
                    className="w-full text-left px-3 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer space-y-0.5"
                  >
                    <div className="text-[11px] font-mono text-black dark:text-white truncate">
                      {m.path}:{m.line}
                    </div>
                    <div className="text-[11px] font-mono text-neutral-500 truncate">{m.preview}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {leftPanel === 'git' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  <span>Source Control ({gitBranch})</span>
                  <button type="button" onClick={() => void handleInspectDiff()} className="underline cursor-pointer">
                    Diff
                  </button>
                </div>
                <input
                  type="text"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder="Commit message"
                  className="w-full h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleGitCommit()}
                  disabled={!activeWsId || !commitMsg.trim()}
                  className="w-full h-7 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <GitCommitHorizontal size={12} />
                  Commit Changes ({gitChanges.length})
                </button>
                <div className="flex gap-1 pt-1">
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="New branch"
                    className="flex-1 h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleGitCheckout()}
                    disabled={!activeWsId || !newBranchName.trim()}
                    className="h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] cursor-pointer"
                  >
                    Switch
                  </button>
                </div>
                {gitDiff && (
                  <pre className="p-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[10.5px] font-mono overflow-x-auto max-h-36">
                    {gitDiff}
                  </pre>
                )}
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  Credential-Isolated GitHub Sync
                </div>
                <p className="text-[11px] text-neutral-500">
                  Tokens stay on Cortex servers and never enter the VM.
                </p>
                <input
                  type="text"
                  value={githubRepo}
                  onChange={(e) => setGithubRepo(e.target.value)}
                  placeholder="owner/repo"
                  className="w-full h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                />
                <input
                  type="text"
                  value={githubBranch}
                  onChange={(e) => setGithubBranch(e.target.value)}
                  placeholder="main"
                  className="w-full h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={cloudActionBusy || !activeWsId || !githubRepo.trim()}
                    onClick={() => void handleGithubSync('pull')}
                    className="h-7 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] flex items-center justify-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-40"
                  >
                    <Download size={11} />
                    Pull
                  </button>
                  <button
                    type="button"
                    disabled={cloudActionBusy || !activeWsId || !githubRepo.trim()}
                    onClick={() => void handleGithubSync('push')}
                    className="h-7 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] flex items-center justify-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-40"
                  >
                    <Upload size={11} />
                    Push
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  Vercel Deploy
                </div>
                <input
                  type="text"
                  value={vercelProject}
                  onChange={(e) => setVercelProject(e.target.value)}
                  placeholder={activeWsId || 'project-name'}
                  className="w-full h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={cloudActionBusy || !activeWsId}
                  onClick={() => void handleDeployVercel()}
                  className="w-full h-7 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <CloudUpload size={12} />
                  Deploy Preview
                </button>
              </div>
            </div>
          )}

          {leftPanel === 'snapshots' && (
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3 overflow-y-auto">
              <div className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                Restore Points
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={snapLabel}
                  onChange={(e) => setSnapLabel(e.target.value)}
                  placeholder="Checkpoint label"
                  className="flex-1 h-7 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs"
                />
                <button
                  type="button"
                  disabled={!activeWsId}
                  onClick={() => void handleCreateSnapshot()}
                  className="h-7 px-2.5 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] cursor-pointer"
                >
                  Save
                </button>
              </div>
              <div className="space-y-2">
                {snapshots.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black space-y-1.5"
                  >
                    <div className="text-xs font-medium text-black dark:text-white truncate">{s.label}</div>
                    <div className="text-[10.5px] font-mono text-neutral-500">
                      {s.fileCount} files · {formatBytes(s.archiveBytes)}
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCompareSnapshot(s.id)}
                        className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[10.5px] cursor-pointer"
                      >
                        Diff
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRestoreSnapshot(s.id)}
                        className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[10.5px] flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw size={10} />
                        Restore
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {compareResult && (
                <div className="p-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono space-y-1">
                  <div>vs live: +{compareResult.added.length} / ~{compareResult.modified.length} / -{compareResult.removed.length}</div>
                </div>
              )}
            </div>
          )}

          {leftPanel === 'runtime' && (
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-4 overflow-y-auto text-xs">
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  Headless OpenVSCode Server
                </div>
                <div className="p-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black space-y-1 font-mono text-[11px]">
                  <div>
                    Installed: {runtimeInfo?.cortexStudioIde?.installed ? 'Yes' : 'Not yet'}
                  </div>
                  <div>
                    Status: {runtimeInfo?.cortexStudioIde?.running ? `Running (127.0.0.1:${runtimeInfo.cortexStudioIde.port})` : 'Stopped'}
                  </div>
                  {runtimeInfo?.cortexStudioIde?.diskBytes ? (
                    <div>Footprint: {formatBytes(runtimeInfo.cortexStudioIde.diskBytes)}</div>
                  ) : null}
                  {runtimeInfo?.cortexStudioIde?.rssKiB ? (
                    <div>RSS RAM: {formatBytes(runtimeInfo.cortexStudioIde.rssKiB * 1024)}</div>
                  ) : null}
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={ideBusy}
                    onClick={() => void handleInstallIde()}
                    className="flex-1 h-7 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] font-medium cursor-pointer disabled:opacity-40"
                  >
                    {ideBusy ? 'Working...' : runtimeInfo?.cortexStudioIde?.installed ? 'Reinstall IDE' : 'Install IDE'}
                  </button>
                  {runtimeInfo?.cortexStudioIde?.installed && (
                    <button
                      type="button"
                      disabled={ideBusy}
                      onClick={() =>
                        void handleIdeControl(runtimeInfo.cortexStudioIde?.running ? 'stop' : 'start')
                      }
                      className="h-7 px-2.5 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] cursor-pointer"
                    >
                      {runtimeInfo.cortexStudioIde?.running ? 'Stop' : 'Start'}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={ideBusy}
                  onClick={() => void handleLaunchIdeOnDesktop()}
                  className="w-full h-7 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-40"
                >
                  Open IDE on VM Desktop
                </button>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                <div className="text-[11px] font-mono uppercase tracking-[0.08em] text-neutral-500">
                  VM Resources
                </div>
                <div className="space-y-1 font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                  {runtimeInfo?.os && (
                    <div>
                      {runtimeInfo.os.cpus} vCPU · {formatBytes(runtimeInfo.os.totalMemBytes)} RAM
                    </div>
                  )}
                  {runtimeInfo?.disk && (
                    <div className="flex items-center gap-1">
                      <HardDrive size={11} />
                      <span>
                        {runtimeInfo.disk.mount}: {formatBytes(runtimeInfo.disk.availableKiB * 1024)} free ({runtimeInfo.disk.capacity})
                      </span>
                    </div>
                  )}
                  {runtimeInfo?.toolchains && (
                    <div className="space-y-0.5 pt-1">
                      <div>Node: {runtimeInfo.toolchains.node}</div>
                      <div>Python: {runtimeInfo.toolchains.python3 || 'unavailable'}</div>
                      <div>Git: {runtimeInfo.toolchains.git || 'unavailable'}</div>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-[11px] text-neutral-500">
                <CortexLogo size="xs" variant="lockup" />
                <div className="flex items-center gap-1 font-medium text-black dark:text-white">
                  <Info size={12} />
                  <span>About Cortex Studio</span>
                </div>
                <p>Built by AIRCIMPco as part of the Cortex Agent Harness ecosystem on top of gitpod-io/openvscode-server (v1.109.5, MIT License). Not affiliated with Microsoft, VSCodium, Codeium, or Windsurf.</p>
              </div>
            </div>
          )}
        </aside>

        {/* Center Editor + Bottom Dock + Optional Preview Split */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Code Editor Column */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
              {/* Tabs */}
              <div className="h-9 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center overflow-x-auto shrink-0">
                {openTabs.length === 0 ? (
                  <span className="px-3 text-xs font-mono text-neutral-500">
                    {activeWsId ? 'Select a file from Explorer to begin editing' : 'Create or open a workspace'}
                  </span>
                ) : (
                  openTabs.map((tab) => {
                    const active = tab.path === activePath;
                    const dirty = tab.content !== tab.savedContent;
                    return (
                      <div
                        key={tab.path}
                        className={`h-full px-3 border-r border-neutral-200 dark:border-neutral-800 flex items-center gap-2 text-xs font-mono shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white dark:bg-black text-black dark:text-white'
                            : 'text-neutral-500 hover:text-black dark:hover:text-white'
                        }`}
                        onClick={() => setActivePath(tab.path)}
                      >
                        <span className="truncate max-w-[160px]">
                          {tab.path.split('/').pop()}
                          {dirty ? ' •' : ''}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenTabs((prev) => prev.filter((t) => t.path !== tab.path));
                            if (activePath === tab.path) {
                              const remaining = openTabs.filter((t) => t.path !== tab.path);
                              setActivePath(remaining[0]?.path || null);
                            }
                          }}
                          className="text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Optional Find/Replace Bar */}
              {showFindBar && activeDoc && (
                <div className="px-3 py-1.5 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Find..."
                    className="h-6 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    placeholder="Replace..."
                    className="h-6 px-2 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleReplaceInActive}
                    className="h-6 px-2 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] cursor-pointer"
                  >
                    Replace All
                  </button>
                  <button type="button" onClick={() => setShowFindBar(false)} className="ml-auto cursor-pointer">
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Textarea / Welcome Canvas */}
              {activeDoc ? (
                <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-white dark:bg-black">
                  <div className="flex-1 relative min-h-0 overflow-hidden">
                    <div
                      ref={editorBackdropRef}
                      aria-hidden="true"
                      className="absolute inset-0 overflow-hidden p-4 pointer-events-none z-0"
                    >
                      {renderSyntaxHighlightedCode(activeDoc.content, activeDoc.path)}
                    </div>
                    <textarea
                      value={activeDoc.content}
                      spellCheck={false}
                      wrap="off"
                      onScroll={(e) => {
                        if (editorBackdropRef.current) {
                          editorBackdropRef.current.scrollTop = e.currentTarget.scrollTop;
                          editorBackdropRef.current.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOpenTabs((prev) =>
                          prev.map((t) =>
                            t.path === activeDoc.path
                              ? { ...t, content: val, lineCount: val.split('\n').length }
                              : t,
                          ),
                        );
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Tab') {
                          e.preventDefault();
                          const el = e.currentTarget;
                          const start = el.selectionStart;
                          const end = el.selectionEnd;
                          const next = `${activeDoc.content.slice(0, start)}  ${activeDoc.content.slice(end)}`;
                          setOpenTabs((prev) =>
                            prev.map((t) => (t.path === activeDoc.path ? { ...t, content: next } : t)),
                          );
                          requestAnimationFrame(() => {
                            el.selectionStart = el.selectionEnd = start + 2;
                          });
                        }
                      }}
                      onSelect={(e) => {
                        const el = e.currentTarget;
                        const upto = el.value.slice(0, el.selectionStart).split('\n');
                        setCursorPos({ line: upto.length, col: (upto[upto.length - 1]?.length || 0) + 1 });
                      }}
                      className="absolute inset-0 w-full h-full p-4 pl-16 bg-transparent text-transparent caret-black dark:caret-white resize-none font-mono text-[13px] leading-6 whitespace-pre overflow-auto z-10 outline-none"
                    />
                  </div>
                  <div className="h-6 px-3 border-t border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center justify-between text-[11px] font-mono text-neutral-500">
                    <span>{activeDoc.path}</span>
                    <span>
                      Ln {cursorPos.line}, Col {cursorPos.col} · {activeDoc.lineCount} lines · SHA {activeDoc.sha256.slice(0, 8)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center p-4 sm:p-8 text-center overflow-y-auto">
                  <div className="max-w-md space-y-2 sm:space-y-3">
                    <Code2 size={24} className="mx-auto text-neutral-400" />
                    <h2 className="text-sm sm:text-base font-medium text-black dark:text-white">
                      Cortex Studio · Shared VM Workspace
                    </h2>
                    <p className="text-[11.5px] sm:text-xs leading-relaxed text-neutral-500">
                      Every file created, edited, compiled, or previewed here lives on your VM under per-user isolation and stays immediately synchronized with all `studio_*` MCP tools.
                    </p>
                    <div className="pt-1.5 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => setShowNewWsModal(true)}
                        className="h-8 px-2.5 sm:px-3 rounded-md bg-black dark:bg-white text-white dark:text-black text-[11.5px] sm:text-xs font-medium cursor-pointer"
                      >
                        New Workspace
                      </button>
                      <button
                        type="button"
                        disabled={ideBusy}
                        onClick={() => void handleLaunchIdeOnDesktop()}
                        className="h-8 px-2.5 sm:px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11.5px] sm:text-xs font-medium cursor-pointer disabled:opacity-40"
                      >
                        {ideBusy ? 'Launching...' : 'Launch IDE on VM Desktop'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLeftPanel('runtime')}
                        className="h-8 px-2.5 sm:px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-[11.5px] sm:text-xs font-medium cursor-pointer"
                      >
                        OpenVSCode Runtime
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Optional Authenticated Loopback Preview Split */}
            {showPreviewSplit && activePreviewUrl && (
              <div className="w-[42%] border-l border-neutral-200 dark:border-neutral-800 flex flex-col min-w-[280px] bg-white dark:bg-black">
                <div className="h-9 px-3 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-mono truncate">
                    <Globe size={12} />
                    <span className="truncate">Loopback Proxy Preview</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewKey((k) => k + 1)}
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                      title="Reload preview"
                    >
                      <RefreshCw size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => window.open(activePreviewUrl, '_blank', 'noopener,noreferrer')}
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                      title="Open in new tab"
                    >
                      <ExternalLink size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStopPreview(activePreviewId || undefined)}
                      className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-red-500 cursor-pointer"
                      title="Stop preview server"
                    >
                      <Square size={12} />
                    </button>
                  </div>
                </div>
                <iframe
                  key={previewKey}
                  src={activePreviewUrl}
                  title="Cortex Studio App Preview"
                  sandbox="allow-scripts allow-forms allow-same-origin"
                  className="flex-1 w-full bg-white border-0"
                />
              </div>
            )}
          </div>

          {/* Collapsible Bottom Dock (Terminal / Problems / Output / Previews / Audit) */}
          <div
            className={`${
              bottomDockExpanded ? 'h-36 sm:h-52' : 'h-9'
            } border-t border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col shrink-0 transition-[height] duration-150`}
          >
            <div className="h-9 px-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 overflow-x-auto">
              <div className="flex items-center gap-1 shrink-0">
                {(
                  [
                    { id: 'terminal', label: 'Terminal', icon: TerminalIcon },
                    { id: 'problems', label: `Problems (${diagnostics.length})`, icon: AlertTriangle },
                    { id: 'output', label: 'Output', icon: Play },
                    { id: 'previews', label: `Previews (${previews.filter((p) => p.alive).length})`, icon: Globe },
                    { id: 'audit', label: 'Audit', icon: History },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setBottomTab(t.id);
                        if (!bottomDockExpanded) setBottomDockExpanded(true);
                      }}
                      className={`h-7 px-2 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                        bottomTab === t.id && bottomDockExpanded
                          ? 'bg-neutral-200/80 dark:bg-neutral-800 text-black dark:text-white'
                          : 'text-neutral-500 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      <Icon size={11} />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {bottomDockExpanded && bottomTab === 'terminal' && (
                  <>
                    <select
                      value={activeTermId || ''}
                      onChange={(e) => setActiveTermId(e.target.value || null)}
                      className="h-6 px-1.5 rounded bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono max-w-[130px]"
                    >
                      <option value="">Default Session</option>
                      {terminals.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.id})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleNewTerminal()}
                      className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] cursor-pointer whitespace-nowrap"
                    >
                      + Shell
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setBottomDockExpanded((v) => !v)}
                  className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer whitespace-nowrap"
                >
                  {bottomDockExpanded ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {bottomDockExpanded && (
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              {bottomTab === 'terminal' && (
                <>
                  <pre className="flex-1 p-2.5 overflow-y-auto font-mono text-[11.5px] leading-relaxed text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                    {termOutput || 'VM bash terminal ready. Output runs directly inside your isolated workspace.'}
                  </pre>
                  <form
                    onSubmit={handleRunTerminal}
                    className="h-8 px-2.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center gap-2 bg-white dark:bg-black"
                  >
                    <span className="text-xs font-mono text-neutral-500">$</span>
                    <input
                      type="text"
                      value={termCommand}
                      onChange={(e) => setTermCommand(e.target.value)}
                      placeholder={activeWsId ? `Run command in ${activeWsId}...` : 'Run VM command...'}
                      className="flex-1 bg-transparent text-xs font-mono focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={runningCmd || !termCommand.trim()}
                      className="h-6 px-2.5 rounded bg-black dark:bg-white text-white dark:text-black text-[11px] cursor-pointer disabled:opacity-40"
                    >
                      {runningCmd ? 'Running' : 'Run'}
                    </button>
                  </form>
                </>
              )}

              {bottomTab === 'problems' && (
                <div className="flex-1 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-900">
                  {diagnostics.length === 0 ? (
                    <div className="p-3 text-xs font-mono text-neutral-500">
                      Zero syntax or type problems reported in this workspace.
                    </div>
                  ) : (
                    diagnostics.map((d, idx) => (
                      <button
                        key={`${d.file}:${d.line}:${idx}`}
                        type="button"
                        onClick={() => activeWsId && void openFileInEditor(activeWsId, d.file)}
                        className="w-full px-3 py-1.5 text-left text-xs font-mono hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3 cursor-pointer"
                      >
                        <span className="text-red-500 uppercase">{d.severity}</span>
                        <span className="text-black dark:text-white">
                          {d.file}:{d.line}:{d.column}
                        </span>
                        <span className="text-neutral-500 truncate">{d.message}</span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {bottomTab === 'output' && (
                <pre className="flex-1 p-3 overflow-y-auto font-mono text-[11.5px] whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
                  {taskOutput || 'Build, test, lint, and runtime installer output appears here.'}
                </pre>
              )}

              {bottomTab === 'previews' && (
                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {previews.length === 0 ? (
                    <div className="text-xs font-mono text-neutral-500">
                      No preview servers launched yet.
                    </div>
                  ) : (
                    previews.map((p) => (
                      <div
                        key={p.id}
                        className="px-3 py-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black flex items-center justify-between text-xs font-mono"
                      >
                        <div>
                          <span className="text-black dark:text-white">{p.workspaceId}</span>
                          <span className="text-neutral-500 ml-2">
                            127.0.0.1:{p.port} ({p.alive ? 'running' : 'stopped'})
                          </span>
                        </div>
                        {p.alive && (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleStopPreview(p.id)}
                              className="h-6 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] text-red-500 cursor-pointer"
                            >
                              Stop
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {bottomTab === 'audit' && (
                <div className="flex-1 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-900">
                  {auditEntries.length === 0 ? (
                    <div className="p-3 text-xs font-mono text-neutral-500">No audit entries yet.</div>
                  ) : (
                    auditEntries.map((a) => (
                      <div key={a.id} className="px-3 py-1.5 text-[11px] font-mono flex items-center justify-between gap-4">
                        <span className="text-black dark:text-white truncate">
                          {a.action} — {a.detail}
                        </span>
                        <span className="text-neutral-500 shrink-0">{a.timestamp.slice(11, 19)}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      {/* New Workspace Modal */}
      {showNewWsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-black dark:text-white">Create Studio Workspace</h3>
              <button type="button" onClick={() => setShowNewWsModal(false)} className="cursor-pointer">
                <X size={15} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Workspace Name
                </label>
                <input
                  type="text"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="my-cortex-app"
                  className="w-full h-9 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  Starter Template
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'react-vite', label: 'React + Vite' },
                      { id: 'node-api', label: 'Node HTTP API' },
                      { id: 'python-fastapi', label: 'Python Service' },
                      { id: 'blank', label: 'Blank HTML' },
                    ] as const
                  ).map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setNewWsTemplate(tpl.id)}
                      className={`h-9 px-3 rounded-md border text-xs font-medium text-left cursor-pointer ${
                        newWsTemplate === tpl.id
                          ? 'border-black dark:border-white bg-neutral-100 dark:bg-neutral-900 text-black dark:text-white'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewWsModal(false)}
                className="h-8 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingWs || !newWsName.trim()}
                onClick={() => void handleCreateWorkspace()}
                className="h-8 px-4 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                {creatingWs ? 'Creating...' : 'Create Workspace'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

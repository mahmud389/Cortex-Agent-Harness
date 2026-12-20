import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Copy,
  ExternalLink,
  Folder,
  Globe,
  HardDrive,
  Monitor,
  MousePointerClick,
  Play,
  RefreshCw,
  Save,
  Square,
  Terminal,
  Pause,
  Zap,
  FileText,
  ArrowUp,
  ArrowDown,
  KeyRound,
  Code2,
} from 'lucide-react';
import type { AppView } from '../types/cortex';
import { useFirebaseAuth } from '../context/FirebaseContext';
import { deleteUserSecret, saveUserSecret } from '../lib/firestoreSync';
import { VmLiveStreamCanvas } from './VmLiveStreamCanvas';

interface InstaboxVmViewProps {
  getFreshIdToken: () => Promise<string | null>;
  onNavigate: (view: AppView) => void;
}

interface MachineSummary {
  id: string;
  name: string;
  state: string;
  spec?: { vcpus?: number; memMiB?: number; diskGiB?: number } | null;
  guestUser?: string;
  runtime?: { ready?: boolean } | null;
}

interface DesktopState {
  installed?: boolean;
  installing?: boolean;
  running?: boolean;
  failed?: boolean;
  kind?: string;
  os?: string;
  hint?: string;
  log?: string;
}

interface TerminalEntry {
  id: string;
  cmd: string;
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
  timedOut?: boolean;
  at: string;
}

type VmTab = 'desktop' | 'terminal' | 'browser' | 'files' | 'system';

const INPUT_CLS =
  'h-9 px-3 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[13px] text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-neutral-500';
const BTN_PRIMARY =
  'h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-[11.5px] sm:text-[12px] font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap';
const BTN_SECONDARY =
  'h-8 sm:h-9 px-2.5 sm:px-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] text-black dark:text-white text-[11.5px] sm:text-[12px] font-medium hover:border-black dark:hover:border-neutral-500 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap';

function formatMemGiB(memMiB?: number): string {
  if (!memMiB || memMiB <= 0) return '—';
  return `${Math.round((memMiB / 1024) * 10) / 10} GiB`;
}

export function InstaboxVmView({ getFreshIdToken, onNavigate }: InstaboxVmViewProps) {
  const { user } = useFirebaseAuth();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [configSource, setConfigSource] = useState<'env' | 'user_secret' | 'none'>('none');
  const [machines, setMachines] = useState<MachineSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('default');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<VmTab>('desktop');
  const [byokKeyInput, setByokKeyInput] = useState('');
  const [byokSaving, setByokSaving] = useState(false);
  const [showKeyManager, setShowKeyManager] = useState(false);

  // Desktop & Computer Use state
  const [desktop, setDesktop] = useState<DesktopState | null>(null);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [streamWsUrl, setStreamWsUrl] = useState<string | null>(null);
  const [streamToken, setStreamToken] = useState<string | null>(null);
  const [streamExpiresAt, setStreamExpiresAt] = useState<string | null>(null);
  const [embedStream, setEmbedStream] = useState(true);
  const [launchingIde, setLaunchingIde] = useState(false);
  const [shotBase64, setShotBase64] = useState<string | null>(null);
  const [shotSize, setShotSize] = useState<{ width: number | null; height: number | null }>({
    width: null,
    height: null,
  });
  const [clickMode, setClickMode] = useState<'click' | 'double_click' | 'right_click'>('click');
  const [typeText, setTypeText] = useState('');
  const [openUrlInput, setOpenUrlInput] = useState('https://example.com');
  const [lastClickCoords, setLastClickCoords] = useState<{ x: number; y: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Terminal state
  const [termCwd, setTermCwd] = useState('/data/home');
  const [termCmd, setTermCmd] = useState('uname -a && python3 --version && node -v');
  const [termHistory, setTermHistory] = useState<TerminalEntry[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Browser state
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [browserSelector, setBrowserSelector] = useState('');
  const [browserValue, setBrowserValue] = useState('');
  const [browserEval, setBrowserEval] = useState('document.title');
  const [browserResult, setBrowserResult] = useState<Record<string, unknown> | null>(null);
  const [browserShot, setBrowserShot] = useState<string | null>(null);

  // Files state
  const [filePath, setFilePath] = useState('/data/home');
  const [fileEntries, setFileEntries] = useState<Array<{ name: string; path?: string; isDir?: boolean; type?: string; size?: number }>>([]);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState('');

  // System & Ports state
  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null);
  const [processes, setProcesses] = useState<Array<Record<string, unknown>>>([]);
  const [ports, setPorts] = useState<Array<Record<string, unknown>>>([]);
  const [newPort, setNewPort] = useState('3000');
  const [newPortName, setNewPortName] = useState('app');
  const [newPortAccess, setNewPortAccess] = useState<'public' | 'private'>('private');

  const authHeaders = useCallback(
    async (withJson = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = {};
      if (withJson) headers['Content-Type'] = 'application/json';
      const token = await getFreshIdToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
      return headers;
    },
    [getFreshIdToken],
  );

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      const resp = await fetch('/api/instabox/status', { headers: await authHeaders() });
      const data = (await resp.json()) as {
        ok?: boolean;
        configured?: boolean;
        source?: 'env' | 'user_secret' | 'none';
        defaultMachine?: string | null;
        machines?: MachineSummary[];
        error?: string;
      };
      setConfigured(Boolean(data.configured));
      setConfigSource(data.source || 'none');
      const list = Array.isArray(data.machines) ? data.machines : [];
      setMachines(list);
      if (data.error) setStatusError(data.error);
      if (list.length > 0) {
        setSelectedId((prev) => {
          if (prev !== 'default' && list.some((m) => m.id === prev || m.name === prev)) return prev;
          if (data.defaultMachine && list.some((m) => m.id === data.defaultMachine || m.name === data.defaultMachine)) {
            return data.defaultMachine;
          }
          return list.find((m) => m.state === 'running')?.id || list[0].id;
        });
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to reach InstaBox status endpoint.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const activeMachine =
    machines.find((m) => m.id === selectedId || m.name === selectedId) || machines[0] || null;

  const machinePath = `/api/instabox/machines/${encodeURIComponent(selectedId || 'default')}`;

  const copyText = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(key);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSaveByokKey = async () => {
    const clean = byokKeyInput.trim();
    if (!clean) return;
    setByokSaving(true);
    setStatusError(null);
    setNotice(null);
    try {
      const resp = await fetch('/api/connections/providers/instabox', {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ token: clean }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        machines?: MachineSummary[];
      };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Could not validate InstaBox API key.');
        return;
      }
      if (user) {
        void saveUserSecret(user.uid, 'instabox', clean);
      }
      setByokKeyInput('');
      setShowKeyManager(false);
      const count = Array.isArray(data.machines) ? data.machines.length : 0;
      setNotice(`Connected personal InstaBox key (${count} VM${count === 1 ? '' : 's'} detected).`);
      await loadStatus();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to connect InstaBox key.');
    } finally {
      setByokSaving(false);
    }
  };

  const handleDisconnectByokKey = async () => {
    setByokSaving(true);
    setStatusError(null);
    setNotice(null);
    try {
      await fetch('/api/connections/providers/instabox', {
        method: 'DELETE',
        headers: await authHeaders(false),
      });
      if (user) {
        void deleteUserSecret(user.uid, 'instabox');
      }
      setShowKeyManager(false);
      setNotice('Personal InstaBox API key disconnected.');
      await loadStatus();
    } finally {
      setByokSaving(false);
    }
  };

  const handleLifecycle = async (action: 'wake' | 'start' | 'stop' | 'suspend' | 'resume') => {
    setBusy(`life:${action}`);
    setNotice(null);
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/lifecycle`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ action }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || `Lifecycle "${action}" failed.`);
      } else {
        setNotice(`VM "${action}" command sent.`);
        await loadStatus();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleDesktopControl = async (action: 'status' | 'install' | 'start' | 'stop') => {
    setBusy(`desk:${action}`);
    setNotice(null);
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/desktop`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ action, ...(action === 'start' ? { width: 1280, height: 800 } : {}) }),
      });
      const data = (await resp.json()) as { ok?: boolean; desktop?: DesktopState; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || `Desktop "${action}" failed.`);
      } else {
        setDesktop(data.desktop || null);
        setNotice(`Desktop "${action}" updated.`);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleCreateStream = async () => {
    setBusy('stream');
    setStatusError(null);
    try {
      const headers = await authHeaders(true);
      // Ensure X11 desktop is running before connecting the live stream
      const stResp = await fetch(`${machinePath}/desktop`, { headers: await authHeaders() });
      const stData = (await stResp.json().catch(() => ({}))) as { ok?: boolean; desktop?: DesktopState };
      if (stData.desktop) setDesktop(stData.desktop);
      if (stData.desktop && !stData.desktop.running) {
        if (!stData.desktop.installed) {
          await fetch(`${machinePath}/desktop`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ action: 'install' }),
          });
        }
        const startResp = await fetch(`${machinePath}/desktop`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'start', width: 1280, height: 800 }),
        });
        const startData = (await startResp.json().catch(() => ({}))) as { desktop?: DesktopState };
        if (startData.desktop) setDesktop(startData.desktop);
      }

      const resp = await fetch(`${machinePath}/desktop/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ttlSeconds: 900, viewOnly: false }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        stream?: { url?: string; wsUrl?: string; token?: string; expiresAt?: string };
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.stream?.url) {
        setStatusError(data.error || 'Could not create live desktop stream URL.');
      } else {
        setStreamUrl(data.stream.url);
        setStreamWsUrl(data.stream.wsUrl || null);
        setStreamToken(data.stream.token || null);
        setStreamExpiresAt(data.stream.expiresAt || null);
        setEmbedStream(true);
        setNotice('Connected live interactive VM desktop stream inside Cortex.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleLaunchStudioIdeOnDesktop = async () => {
    setLaunchingIde(true);
    setStatusError(null);
    try {
      const resp = await fetch('/api/studio/ide/launch-desktop', {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ machineId: activeMachine?.id || (selectedId !== 'default' ? selectedId : undefined) }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; desktopShortcut?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Could not launch Cortex Studio IDE inside VM desktop.');
      } else {
        setNotice(
          `Cortex Studio IDE launched on VM desktop (shortcut created at ${data.desktopShortcut || '/data/home/Desktop/Cortex Studio.desktop'}).`,
        );
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed launching Cortex Studio IDE.');
    } finally {
      setLaunchingIde(false);
    }
  };

  const handleCaptureScreenshot = async () => {
    setBusy('shot');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/computer/screenshot`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({}),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        base64?: string;
        width?: number | null;
        height?: number | null;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.base64) {
        setStatusError(data.error || 'Failed to capture desktop screenshot.');
      } else {
        setShotBase64(data.base64);
        setShotSize({ width: data.width ?? null, height: data.height ?? null });
      }
    } finally {
      setBusy(null);
    }
  };

  const sendComputerAction = async (payload: Record<string, unknown>, refreshAfter = false) => {
    setBusy('action');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/computer/action`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Computer action failed.');
      } else {
        setNotice(`Sent ${String(payload['action'])} to VM desktop.`);
        if (refreshAfter) {
          await new Promise((r) => setTimeout(r, 450));
          await handleCaptureScreenshot();
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const handleScreenshotClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const natW = shotSize.width || img.naturalWidth || rect.width;
    const natH = shotSize.height || img.naturalHeight || rect.height;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * natW);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * natH);
    setLastClickCoords({ x, y });
    void sendComputerAction({ action: clickMode, x, y }, true);
  };

  const handleRunCommand = async (overrideCmd?: string) => {
    const cmd = (overrideCmd ?? termCmd).trim();
    if (!cmd) return;
    setBusy('exec');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/exec`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({ cmd, cwd: termCwd || '/data/home', timeoutSeconds: 60 }),
      });
      const data = (await resp.json()) as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        timedOut?: boolean;
        error?: string;
      };
      setTermHistory((prev) => [
        {
          id: `cmd_${Date.now()}`,
          cmd,
          cwd: termCwd || '/data/home',
          exitCode: typeof data.exitCode === 'number' ? data.exitCode : -1,
          stdout: data.stdout || '',
          stderr: data.stderr || '',
          error: data.error,
          timedOut: data.timedOut,
          at: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
    } finally {
      setBusy(null);
    }
  };

  const handleBrowserAction = async (
    action: 'navigate' | 'dom' | 'screenshot' | 'click' | 'fill' | 'eval',
  ) => {
    setBusy(`br:${action}`);
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/browser/action`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          action,
          url: browserUrl.trim(),
          selector: browserSelector.trim() || undefined,
          value: browserValue,
          script: browserEval,
        }),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      if (typeof data['base64'] === 'string' && data['base64']) {
        setBrowserShot(data['base64']);
        const { base64: _b, ...rest } = data;
        setBrowserResult(rest);
      } else {
        setBrowserResult(data);
      }
      if (!data['ok']) {
        setStatusError(String(data['error'] || `Browser ${action} failed.`));
      }
    } finally {
      setBusy(null);
    }
  };

  const handleLoadFiles = async (targetPath?: string) => {
    const p = (targetPath ?? filePath).trim() || '/data/home';
    setBusy('files');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/files?path=${encodeURIComponent(p)}`, {
        headers: await authHeaders(),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        entry?: {
          type?: string;
          content?: string;
          entries?: Array<{ name: string; path?: string; isDir?: boolean; type?: string; size?: number }>;
          children?: Array<{ name: string; path?: string; isDir?: boolean; type?: string; size?: number }>;
        };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Could not read VM path.');
        return;
      }
      const entry = data.entry || {};
      const list = entry.entries || entry.children;
      if (Array.isArray(list)) {
        setFilePath(p);
        setFileEntries(list);
        setEditingPath(null);
      } else if (typeof entry.content === 'string') {
        setEditingPath(p);
        setEditingContent(entry.content);
      } else {
        setFilePath(p);
        setFileEntries([]);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSaveFile = async () => {
    if (!editingPath) return;
    setBusy('savefile');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/files`, {
        method: 'PUT',
        headers: await authHeaders(true),
        body: JSON.stringify({ path: editingPath, content: editingContent, encoding: 'utf8' }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Failed to save file on VM.');
      } else {
        setNotice(`Saved ${editingPath} to VM.`);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleLoadSystem = async () => {
    setBusy('sys');
    setStatusError(null);
    try {
      const headers = await authHeaders();
      const [mRes, pRes, ptRes] = await Promise.all([
        fetch(`${machinePath}/metrics`, { headers }),
        fetch(`${machinePath}/processes`, { headers }),
        fetch(`${machinePath}/ports`, { headers }),
      ]);
      const mData = (await mRes.json()) as { ok?: boolean; metrics?: Record<string, unknown> };
      const pData = (await pRes.json()) as { ok?: boolean; processes?: Array<Record<string, unknown>> };
      const ptData = (await ptRes.json()) as { ok?: boolean; ports?: Array<Record<string, unknown>> };
      if (mData.metrics) setMetrics(mData.metrics);
      if (Array.isArray(pData.processes)) setProcesses(pData.processes);
      if (Array.isArray(ptData.ports)) setPorts(ptData.ports);
    } finally {
      setBusy(null);
    }
  };

  const handlePublishPort = async (e: React.FormEvent) => {
    e.preventDefault();
    const portNum = Number(newPort);
    setBusy('port');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/ports`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          port: portNum,
          name: newPortName.trim() || undefined,
          access: newPortAccess,
          protocol: 'http',
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Failed to publish port.');
      } else {
        setNotice(`Published port ${portNum}.`);
        await handleLoadSystem();
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-black overflow-y-auto">
      <div className="max-w-6xl w-full mx-auto px-3.5 sm:px-5 py-4 sm:py-6 pb-8 space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-4 sm:pb-5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-black dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
                <Monitor size={15} />
              </div>
              <h1 className="text-[17px] sm:text-[20px] font-semibold tracking-tight text-black dark:text-white">
                VM Studio · InstaBox
              </h1>
              <span className="text-[10.5px] font-mono text-neutral-500 border border-neutral-200 dark:border-neutral-800 rounded px-1.5 py-0.5 whitespace-nowrap">
                MCP vm.*
              </span>
            </div>
            <p className="text-[12px] sm:text-[13px] text-neutral-500 leading-relaxed">
              Direct Linux cloud VM control — bash terminal, X11 desktop, live stream, Playwright browser automation, and vision computer use exposed through <code className="font-mono text-black dark:text-white">/api/mcp</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {machines.length > 0 && (
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className={`${INPUT_CLS} font-mono`}
                aria-label="Select InstaBox VM"
              >
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name || m.id} ({m.state})
                  </option>
                ))}
              </select>
            )}
            <button type="button" onClick={() => void loadStatus()} disabled={loading} className={BTN_SECONDARY}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
            {configured && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleLifecycle('wake')}
                  className={BTN_PRIMARY}
                >
                  <Zap size={13} /> Wake
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleLifecycle('start')}
                  className={BTN_SECONDARY}
                >
                  <Play size={13} /> Start
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleLifecycle('suspend')}
                  className={BTN_SECONDARY}
                >
                  <Pause size={13} /> Suspend
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleLifecycle('stop')}
                  className={BTN_SECONDARY}
                >
                  <Square size={12} /> Stop
                </button>
              </>
            )}
          </div>
        </div>

        {/* Active machine summary strip */}
        {activeMachine && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            <div className="p-2.5 sm:p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] min-w-0">
              <div className="text-[10.5px] font-mono text-neutral-500">STATE</div>
              <div className="text-[13px] sm:text-[14px] font-medium text-black dark:text-white mt-0.5 capitalize truncate">
                {activeMachine.state || 'unknown'}
              </div>
            </div>
            <div className="p-2.5 sm:p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] min-w-0">
              <div className="text-[10.5px] font-mono text-neutral-500">COMPUTE</div>
              <div className="text-[13px] sm:text-[14px] font-medium text-black dark:text-white mt-0.5 font-mono truncate">
                {activeMachine.spec?.vcpus ?? 4} vCPU · {formatMemGiB(activeMachine.spec?.memMiB)}
              </div>
            </div>
            <div className="p-2.5 sm:p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] min-w-0">
              <div className="text-[10.5px] font-mono text-neutral-500">DISK</div>
              <div className="text-[13px] sm:text-[14px] font-medium text-black dark:text-white mt-0.5 font-mono truncate">
                {activeMachine.spec?.diskGiB ?? 20} GiB
              </div>
            </div>
            <div className="p-2.5 sm:p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <div className="text-[10.5px] font-mono text-neutral-500">KEY SOURCE</div>
                <div className="text-[12.5px] sm:text-[14px] font-medium text-black dark:text-white mt-0.5 font-mono truncate">
                  {configSource === 'user_secret' ? 'Personal (BYOK)' : configSource === 'env' ? 'Server Env' : 'Unset'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowKeyManager((v) => !v)}
                className="h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap self-start sm:self-center"
              >
                <KeyRound size={11} />
                Manage Key
              </button>
            </div>
          </div>
        )}

        {configured && showKeyManager && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveByokKey();
            }}
            className="p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="password"
              value={byokKeyInput}
              onChange={(e) => setByokKeyInput(e.target.value)}
              placeholder="Paste new personal ibk_... API key to switch VMs..."
              autoComplete="off"
              className={`flex-1 font-mono ${INPUT_CLS}`}
            />
            <button type="submit" disabled={byokSaving || !byokKeyInput.trim()} className={BTN_PRIMARY}>
              {byokSaving ? 'Verifying...' : 'Update Key'}
            </button>
            {configSource === 'user_secret' && (
              <button type="button" disabled={byokSaving} onClick={() => void handleDisconnectByokKey()} className={BTN_SECONDARY}>
                Disconnect
              </button>
            )}
          </form>
        )}

        {/* Inline alerts */}
        {statusError && (
          <div className="px-3.5 py-2.5 rounded-md border border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-[12.5px] text-red-700 dark:text-red-300">
            {statusError}
          </div>
        )}
        {notice && (
          <div className="px-3.5 py-2.5 rounded-md border border-neutral-300 dark:border-neutral-700 bg-[#fafafa] dark:bg-[#0a0a0a] text-[12.5px] text-black dark:text-white">
            {notice}
          </div>
        )}

        {/* Setup panel when unconfigured */}
        {!loading && !configured && (
          <div className="p-6 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-black dark:text-white">
                Connect your personal InstaBox Cloud VM (BYOK)
              </h2>
              <p className="text-[13px] text-neutral-500 mt-1">
                Paste your own InstaBox API key (<code className="font-mono">ibk_...</code>) below. It is verified live, stored privately under your signed-in account, and powers Terminal, Python Sandbox, Browser Lab, and Cortex Studio with zero shared Vercel env vars.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveByokKey();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="password"
                value={byokKeyInput}
                onChange={(e) => setByokKeyInput(e.target.value)}
                placeholder="ibk_... (paste your InstaBox API key)"
                autoComplete="off"
                className={`flex-1 font-mono ${INPUT_CLS}`}
              />
              <button type="submit" disabled={byokSaving || !byokKeyInput.trim()} className={BTN_PRIMARY}>
                <KeyRound size={13} />
                {byokSaving ? 'Verifying VM...' : 'Connect Personal VM'}
              </button>
            </form>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
              <span>{user ? `Account-scoped storage active (${user.email || user.uid}).` : 'Sign in for encrypted cross-session key persistence.'}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => onNavigate('hub')} className="underline hover:text-black dark:hover:text-white cursor-pointer">
                  Open MCP Catalog
                </button>
                <button type="button" onClick={() => void loadStatus()} className="underline hover:text-black dark:hover:text-white cursor-pointer">
                  Recheck
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        {configured && (
          <>
            <div className="flex flex-nowrap overflow-x-auto items-center gap-1 border-b border-neutral-200 dark:border-neutral-800">
              {(
                [
                  { id: 'desktop', label: 'Desktop & Computer Use', icon: MousePointerClick },
                  { id: 'terminal', label: 'Linux Terminal', icon: Terminal },
                  { id: 'browser', label: 'Browser Control', icon: Globe },
                  { id: 'files', label: 'Files', icon: HardDrive },
                  { id: 'system', label: 'System & Ports', icon: Activity },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      if (tab.id === 'files') void handleLoadFiles();
                      if (tab.id === 'system') void handleLoadSystem();
                    }}
                    className={`px-3 py-2 text-[12px] sm:text-[12.5px] font-medium flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-black dark:border-white text-black dark:text-white'
                        : 'border-transparent text-neutral-500 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <Icon size={13} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: Desktop & Computer Use */}
            {activeTab === 'desktop' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy !== null} onClick={() => void handleCreateStream()} className={BTN_PRIMARY}>
                    <Monitor size={13} /> {busy === 'stream' ? 'Connecting Stream...' : 'Stream Live Desktop'}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || launchingIde}
                    onClick={() => void handleLaunchStudioIdeOnDesktop()}
                    className={BTN_SECONDARY}
                  >
                    <Code2 size={13} /> {launchingIde ? 'Launching IDE...' : 'Launch Cortex Studio IDE'}
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleDesktopControl('status')} className={BTN_SECONDARY}>
                    Check Desktop
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleDesktopControl('install')} className={BTN_SECONDARY}>
                    Install Desktop
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleDesktopControl('start')} className={BTN_SECONDARY}>
                    <Play size={13} /> Start Desktop
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleDesktopControl('stop')} className={BTN_SECONDARY}>
                    <Square size={12} /> Stop Desktop
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleCaptureScreenshot()} className={BTN_SECONDARY}>
                    <Camera size={13} /> Capture Screenshot
                  </button>
                </div>

                {desktop && (
                  <div className="px-3.5 py-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-[12px] font-mono text-neutral-600 dark:text-neutral-300">
                    installed={String(Boolean(desktop.installed))} · running={String(Boolean(desktop.running))} · installing={String(Boolean(desktop.installing))}
                    {desktop.kind ? ` · kind=${desktop.kind}` : ''}
                    {desktop.os ? ` · os=${desktop.os}` : ''}
                    {desktop.hint ? <div className="mt-1 font-sans text-neutral-500">{desktop.hint}</div> : null}
                  </div>
                )}

                {streamUrl && (
                  <div className="space-y-2">
                    {embedStream && streamWsUrl && streamToken ? (
                      <VmLiveStreamCanvas
                        wsUrl={streamWsUrl}
                        token={streamToken}
                        externalUrl={streamUrl}
                        expiresAt={streamExpiresAt}
                        onRefreshStream={() => void handleCreateStream()}
                        onCloseStream={() => setEmbedStream(false)}
                        onLaunchStudioIde={() => void handleLaunchStudioIdeOnDesktop()}
                        launchingIde={launchingIde}
                      />
                    ) : (
                      <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-mono text-neutral-500">
                          Signed stream ready {streamExpiresAt ? `(expires ${new Date(streamExpiresAt).toLocaleTimeString()})` : ''}
                        </div>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => setEmbedStream(true)} className={BTN_PRIMARY}>
                            <Monitor size={13} /> Resume Inline Stream
                          </button>
                          <a
                            href={streamUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={BTN_SECONDARY}
                          >
                            <ExternalLink size={13} /> Open Live Desktop
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Computer Use Controls */}
                <div className="grid lg:grid-cols-3 gap-4">
                  <div className="lg:col-span-2 space-y-2">
                    <div className="flex items-center justify-between text-[12px] text-neutral-500">
                      <span>
                        Click anywhere on the screenshot to send a direct mouse action
                        {lastClickCoords ? ` (last: ${lastClickCoords.x}, ${lastClickCoords.y})` : ''}.
                      </span>
                      <select
                        value={clickMode}
                        onChange={(e) => setClickMode(e.target.value as 'click' | 'double_click' | 'right_click')}
                        className="h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] text-[12px] text-black dark:text-white"
                      >
                        <option value="click">Left Click</option>
                        <option value="double_click">Double Click</option>
                        <option value="right_click">Right Click</option>
                      </select>
                    </div>
                    <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] min-h-[360px] flex items-center justify-center overflow-hidden">
                      {shotBase64 ? (
                        <img
                          ref={imgRef}
                          src={`data:image/png;base64,${shotBase64}`}
                          alt="InstaBox VM Desktop Screenshot"
                          onClick={handleScreenshotClick}
                          className="w-full h-auto cursor-crosshair block"
                        />
                      ) : (
                        <div className="text-[13px] text-neutral-400 p-8 text-center space-y-3">
                          <div>
                            Stream the live interactive VM desktop right above, or capture a PNG frame to click and type via Computer Use.
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {!streamUrl && (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => void handleCreateStream()}
                                className="h-8 px-3 rounded-md bg-white text-black text-[12px] font-medium hover:bg-neutral-200 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                              >
                                <Monitor size={13} /> {busy === 'stream' ? 'Connecting...' : 'Stream Live Desktop'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy !== null || launchingIde}
                              onClick={() => void handleLaunchStudioIdeOnDesktop()}
                              className="h-8 px-3 rounded-md border border-neutral-700 text-neutral-200 text-[12px] font-medium hover:border-neutral-500 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                            >
                              <Code2 size={13} /> {launchingIde ? 'Launching IDE...' : 'Launch Cortex Studio IDE'}
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => void handleCaptureScreenshot()}
                              className="h-8 px-3 rounded-md border border-neutral-700 text-neutral-200 text-[12px] font-medium hover:border-neutral-500 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                            >
                              <Camera size={13} /> Capture Screenshot
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-2">
                      <div className="text-[12px] font-medium text-black dark:text-white">Type Text</div>
                      <input
                        type="text"
                        value={typeText}
                        onChange={(e) => setTypeText(e.target.value)}
                        placeholder="Text to type on desktop..."
                        className={`${INPUT_CLS} w-full`}
                      />
                      <button
                        type="button"
                        disabled={busy !== null || !typeText.trim()}
                        onClick={() => void sendComputerAction({ action: 'type', text: typeText }, true)}
                        className={`${BTN_PRIMARY} w-full justify-center`}
                      >
                        Send Text
                      </button>
                    </div>

                    <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-2">
                      <div className="text-[12px] font-medium text-black dark:text-white">Quick Keys & Scroll</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {['Return', 'Tab', 'Escape', 'BackSpace', 'ctrl+l', 'ctrl+c'].map((k) => (
                          <button
                            key={k}
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void sendComputerAction({ action: 'key', key: k }, true)}
                            className="h-8 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-black dark:text-white hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void sendComputerAction({ action: 'scroll', x: 640, y: 400, deltaY: -4 }, true)}
                          className={`${BTN_SECONDARY} justify-center h-8`}
                        >
                          <ArrowUp size={12} /> Scroll Up
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void sendComputerAction({ action: 'scroll', x: 640, y: 400, deltaY: 4 }, true)}
                          className={`${BTN_SECONDARY} justify-center h-8`}
                        >
                          <ArrowDown size={12} /> Scroll Down
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-2">
                      <div className="text-[12px] font-medium text-black dark:text-white">Open URL in VM Browser</div>
                      <input
                        type="url"
                        value={openUrlInput}
                        onChange={(e) => setOpenUrlInput(e.target.value)}
                        placeholder="https://..."
                        className={`${INPUT_CLS} w-full font-mono`}
                      />
                      <button
                        type="button"
                        disabled={busy !== null || !openUrlInput.trim()}
                        onClick={() => void sendComputerAction({ action: 'open_url', url: openUrlInput.trim() }, true)}
                        className={`${BTN_SECONDARY} w-full justify-center`}
                      >
                        <Globe size={13} /> Open URL on Desktop
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: Linux Terminal */}
            {activeTab === 'terminal' && (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRunCommand();
                  }}
                  className="grid sm:grid-cols-6 gap-2"
                >
                  <input
                    type="text"
                    value={termCwd}
                    onChange={(e) => setTermCwd(e.target.value)}
                    placeholder="/data/home"
                    className={`${INPUT_CLS} sm:col-span-1 font-mono`}
                  />
                  <input
                    type="text"
                    value={termCmd}
                    onChange={(e) => setTermCmd(e.target.value)}
                    placeholder="Enter Linux command..."
                    className={`${INPUT_CLS} sm:col-span-4 font-mono`}
                  />
                  <button type="submit" disabled={busy !== null || !termCmd.trim()} className={`${BTN_PRIMARY} justify-center`}>
                    <Terminal size={13} /> {busy === 'exec' ? 'Running...' : 'Run'}
                  </button>
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    'ls -la',
                    'python3 --version',
                    'node -v',
                    'ffmpeg -version | head -n 1',
                    'free -h',
                    'df -h',
                    'npm list -g --depth=0',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setTermCmd(preset);
                        void handleRunCommand(preset);
                      }}
                      className="h-7 px-2.5 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-600 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="space-y-3">
                  {termHistory.length === 0 ? (
                    <div className="p-8 rounded-md border border-neutral-200 dark:border-neutral-800 text-[13px] text-neutral-500 text-center">
                      No commands run yet. Commands execute directly inside your InstaBox Linux VM (auto-wakes paused VMs).
                    </div>
                  ) : (
                    termHistory.map((item) => (
                      <div key={item.id} className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-100 overflow-hidden">
                        <div className="px-3 py-2 border-b border-neutral-800 flex items-center justify-between gap-2 text-[11.5px] font-mono">
                          <span className="truncate">
                            <span className="text-neutral-500">{item.cwd} $</span> {item.cmd}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={item.exitCode === 0 ? 'text-emerald-400' : 'text-red-400'}>
                              exit {item.exitCode}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`${item.stdout}${item.stderr}`, item.id)}
                              className="text-neutral-400 hover:text-white cursor-pointer"
                              title="Copy output"
                            >
                              {copiedId === item.id ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          </div>
                        </div>
                        <pre className="p-3 text-[12px] font-mono whitespace-pre-wrap break-words max-h-[320px] overflow-y-auto">
                          {item.stdout || ''}
                          {item.stderr ? `\n${item.stderr}` : ''}
                          {!item.stdout && !item.stderr && item.error ? item.error : ''}
                          {!item.stdout && !item.stderr && !item.error ? '(no output)' : ''}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: Browser Control */}
            {activeTab === 'browser' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={browserUrl}
                    onChange={(e) => setBrowserUrl(e.target.value)}
                    placeholder="https://example.com"
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <button type="button" disabled={busy !== null} onClick={() => void handleBrowserAction('navigate')} className={BTN_PRIMARY}>
                    Navigate
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleBrowserAction('dom')} className={BTN_SECONDARY}>
                    Snapshot DOM
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => void handleBrowserAction('screenshot')} className={BTN_SECONDARY}>
                    <Camera size={13} /> Screenshot
                  </button>
                </div>

                <div className="grid sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={browserSelector}
                    onChange={(e) => setBrowserSelector(e.target.value)}
                    placeholder="CSS selector (e.g. input[name=q])"
                    className={`${INPUT_CLS} sm:col-span-2 font-mono`}
                  />
                  <input
                    type="text"
                    value={browserValue}
                    onChange={(e) => setBrowserValue(e.target.value)}
                    placeholder="Value for fill"
                    className={INPUT_CLS}
                  />
                  <div className="flex gap-2">
                    <button type="button" disabled={busy !== null || !browserSelector.trim()} onClick={() => void handleBrowserAction('click')} className={`${BTN_SECONDARY} flex-1 justify-center`}>
                      Click
                    </button>
                    <button type="button" disabled={busy !== null || !browserSelector.trim()} onClick={() => void handleBrowserAction('fill')} className={`${BTN_SECONDARY} flex-1 justify-center`}>
                      Fill
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={browserEval}
                    onChange={(e) => setBrowserEval(e.target.value)}
                    placeholder="JavaScript expression to evaluate"
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <button type="button" disabled={busy !== null} onClick={() => void handleBrowserAction('eval')} className={BTN_SECONDARY}>
                    Eval JS
                  </button>
                </div>

                {browserShot && (
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-[#0a0a0a]">
                    <img src={`data:image/png;base64,${browserShot}`} alt="VM Browser Screenshot" className="w-full h-auto block" />
                  </div>
                )}

                {browserResult && (
                  <pre className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-200 text-[12px] font-mono overflow-x-auto max-h-[360px]">
                    {JSON.stringify(browserResult, null, 2)}
                  </pre>
                )}
              </div>
            )}

            {/* TAB 4: Files */}
            {activeTab === 'files' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder="/data/home"
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <button type="button" disabled={busy !== null} onClick={() => void handleLoadFiles()} className={BTN_PRIMARY}>
                    Open Path
                  </button>
                </div>

                {editingPath ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-mono text-neutral-500">{editingPath}</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditingPath(null)} className={BTN_SECONDARY}>
                          Back to Directory
                        </button>
                        <button type="button" disabled={busy !== null} onClick={() => void handleSaveFile()} className={BTN_PRIMARY}>
                          <Save size={13} /> Save File
                        </button>
                      </div>
                    </div>
                    <textarea
                      value={editingContent}
                      onChange={(e) => setEditingContent(e.target.value)}
                      rows={16}
                      className="w-full p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-100 text-[12px] font-mono focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
                    {fileEntries.length === 0 ? (
                      <div className="p-6 text-[13px] text-neutral-500 text-center">No entries found at {filePath}.</div>
                    ) : (
                      fileEntries.map((entry) => {
                        const isDir = entry.isDir || entry.type === 'dir' || entry.type === 'directory';
                        const nextPath =
                          entry.path || `${filePath.replace(/\/+$/, '')}/${entry.name}`;
                        return (
                          <button
                            key={nextPath}
                            type="button"
                            onClick={() => void handleLoadFiles(nextPath)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-neutral-50 dark:hover:bg-[#111] transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2 text-[13px] font-mono text-black dark:text-white">
                              {isDir ? <Folder size={14} className="text-neutral-500" /> : <FileText size={14} className="text-neutral-500" />}
                              {entry.name}
                            </span>
                            <span className="text-[11px] font-mono text-neutral-500">
                              {isDir ? 'dir' : typeof entry.size === 'number' ? `${entry.size} B` : 'file'}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: System & Ports */}
            {activeTab === 'system' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-black dark:text-white">Metrics, Processes & Published Ports</h2>
                  <button type="button" disabled={busy !== null} onClick={() => void handleLoadSystem()} className={BTN_SECONDARY}>
                    <RefreshCw size={13} className={busy === 'sys' ? 'animate-spin' : ''} /> Refresh
                  </button>
                </div>

                {metrics && (
                  <pre className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-200 text-[12px] font-mono overflow-x-auto">
                    {JSON.stringify(metrics, null, 2)}
                  </pre>
                )}

                <form onSubmit={handlePublishPort} className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-3">
                  <div className="text-[13px] font-medium text-black dark:text-white">Publish VM Port</div>
                  <div className="grid sm:grid-cols-4 gap-2">
                    <input
                      type="number"
                      value={newPort}
                      onChange={(e) => setNewPort(e.target.value)}
                      placeholder="Port (e.g. 3000)"
                      className={`${INPUT_CLS} font-mono`}
                    />
                    <input
                      type="text"
                      value={newPortName}
                      onChange={(e) => setNewPortName(e.target.value)}
                      placeholder="Label"
                      className={INPUT_CLS}
                    />
                    <select
                      value={newPortAccess}
                      onChange={(e) => setNewPortAccess(e.target.value as 'public' | 'private')}
                      className={INPUT_CLS}
                    >
                      <option value="private">Private</option>
                      <option value="public">Public</option>
                    </select>
                    <button type="submit" disabled={busy !== null} className={`${BTN_PRIMARY} justify-center`}>
                      Publish Port
                    </button>
                  </div>
                  {ports.length > 0 && (
                    <pre className="p-2.5 rounded bg-[#0a0a0a] text-neutral-200 text-[11.5px] font-mono overflow-x-auto">
                      {JSON.stringify(ports, null, 2)}
                    </pre>
                  )}
                </form>

                {processes.length > 0 && (
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                    <pre className="p-3 bg-[#0a0a0a] text-neutral-200 text-[11.5px] font-mono overflow-x-auto max-h-[320px]">
                      {JSON.stringify(processes, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

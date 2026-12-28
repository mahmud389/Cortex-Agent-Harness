import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Folder,
  Globe,
  HardDrive,
  KeyRound,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  ShieldAlert,
  Square,
  Terminal,
  Zap,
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
  executionStatus?: string;
  elapsedMs?: number;
  stdout: string;
  stderr: string;
  error?: string;
  timedOut?: boolean;
  at: string;
}

interface ExecutedCommandStep {
  cmd?: string;
  command?: string;
  status?: string;
  exitCode?: number | null;
  durationMs?: number;
}

interface TerminalJobSnapshot {
  jobId: string;
  status: string;
  alive: boolean;
  pid?: number | null;
  cwd?: string;
  currentCommand?: string | null;
  executedCommands?: Array<string | ExecutedCommandStep>;
  upcomingCommands?: string[];
  exitCode?: number | null;
  elapsedMs?: number;
  stdout?: string;
  stderr?: string;
  stdoutTotalBytes?: number;
  stderrTotalBytes?: number;
  stdoutOffset?: number;
  stderrOffset?: number;
  activeProcesses?: Array<Record<string, unknown>>;
  startedAt?: string;
  finishedAt?: string | null;
}

interface BrowserSearchResult {
  title?: string;
  url?: string;
  snippet?: string;
}

interface BrowserFrameCapture {
  frameIndex?: number;
  step?: string;
  label?: string;
  action?: string;
  url?: string;
  title?: string;
  base64?: string;
  capturedAt?: string;
  timestamp?: string;
}

type VmTab = 'desktop' | 'terminal' | 'browser' | 'files' | 'system';

const INPUT_CLS =
  'h-11 md:h-9 px-3 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[16px] md:text-[13px] text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-neutral-500';
const BTN_PRIMARY =
  'min-h-[44px] md:min-h-0 h-11 md:h-9 px-3.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-[13px] md:text-[12px] font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap';
const BTN_SECONDARY =
  'min-h-[44px] md:min-h-0 h-11 md:h-9 px-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] text-black dark:text-white text-[13px] md:text-[12px] font-medium hover:border-black dark:hover:border-neutral-500 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap';

function formatMemGiB(memMiB?: number): string {
  if (!memMiB || memMiB <= 0) return '—';
  return `${Math.round((memMiB / 1024) * 10) / 10} GiB`;
}

function formatExecutedStep(step: string | ExecutedCommandStep): {
  label: string;
  meta: string;
} {
  if (typeof step === 'string') {
    return { label: step, meta: 'done' };
  }
  const label = step.cmd || step.command || 'command';
  const parts: string[] = [];
  if (typeof step.exitCode === 'number') parts.push(`exit ${step.exitCode}`);
  if (typeof step.durationMs === 'number') parts.push(`${step.durationMs}ms`);
  if (step.status && parts.length === 0) parts.push(step.status);
  return { label, meta: parts.join(' · ') || 'recorded' };
}

export function InstaboxVmView({ getFreshIdToken, onNavigate }: InstaboxVmViewProps) {
  const { user } = useFirebaseAuth();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [configSource, setConfigSource] = useState<'env' | 'user_secret' | 'none'>('none');
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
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
  const [clickMode, setClickMode] = useState<'click' | 'double_click' | 'right_click' | 'drag'>('click');
  const [dragStartCoords, setDragStartCoords] = useState<{ x: number; y: number } | null>(null);
  const [typeText, setTypeText] = useState('');
  const [openUrlInput, setOpenUrlInput] = useState('https://example.com');
  const [lastClickCoords, setLastClickCoords] = useState<{ x: number; y: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Terminal + Live Tracked Job state
  const [termCwd, setTermCwd] = useState('/data/home');
  const [termCmd, setTermCmd] = useState('uname -a && python3 --version && node -v');
  const [termMode, setTermMode] = useState<'live' | 'sync'>('live');
  const [termQueueText, setTermQueueText] = useState('');
  const [termHistory, setTermHistory] = useState<TerminalEntry[]>([]);
  const [activeJob, setActiveJob] = useState<TerminalJobSnapshot | null>(null);
  const [recentJobs, setRecentJobs] = useState<TerminalJobSnapshot[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const activeJobOffsetRef = useRef<{ stdout: number; stderr: number }>({ stdout: 0, stderr: 0 });
  const recordedJobFinishRef = useRef<Set<string>>(new Set());

  // VM Chromium Browser + Search + Per-Frame Filmstrip state
  const [browserSessionId, setBrowserSessionId] = useState('vm-studio');
  const [searchQuery, setSearchQuery] = useState('OpenAI MCP tools overview');
  const [searchEngine, setSearchEngine] = useState<'duckduckgo' | 'bing' | 'google'>('duckduckgo');
  const [captureEveryFrame, setCaptureEveryFrame] = useState(true);
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [browserSelector, setBrowserSelector] = useState('');
  const [browserValue, setBrowserValue] = useState('');
  const [browserKey, setBrowserKey] = useState('Enter');
  const [browserEval, setBrowserEval] = useState('document.title');
  const [browserResult, setBrowserResult] = useState<Record<string, unknown> | null>(null);
  const [browserResults, setBrowserResults] = useState<BrowserSearchResult[]>([]);
  const [browserFrames, setBrowserFrames] = useState<BrowserFrameCapture[]>([]);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);
  const [browserShot, setBrowserShot] = useState<string | null>(null);

  // Files state
  const [filePath, setFilePath] = useState('/data/home');
  const [fileEntries, setFileEntries] = useState<
    Array<{ name: string; path?: string; isDir?: boolean; type?: string; size?: number }>
  >([]);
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
        blockedSharedVm?: boolean;
        notice?: string;
        error?: string;
      };
      setConfigured(Boolean(data.configured));
      setConfigSource(data.source || 'none');
      setBlockedNotice(!data.configured ? data.notice || null : null);
      const list = Array.isArray(data.machines) ? data.machines : [];
      setMachines(list);
      if (data.error) setStatusError(data.error);
      if (list.length > 0) {
        setSelectedId((prev) => {
          if (prev !== 'default' && list.some((m) => m.id === prev || m.name === prev)) return prev;
          if (
            data.defaultMachine &&
            list.some((m) => m.id === data.defaultMachine || m.name === data.defaultMachine)
          ) {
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
      setBlockedNotice(null);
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
        body: JSON.stringify({
          action,
          ...(action === 'start' ? { width: 1280, height: 800 } : {}),
        }),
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
      const stResp = await fetch(`${machinePath}/desktop`, { headers: await authHeaders() });
      const stData = (await stResp.json().catch(() => ({}))) as {
        ok?: boolean;
        desktop?: DesktopState;
      };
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
        setNotice('Connected live interactive VM desktop stream.');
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
        body: JSON.stringify({
          machineId: activeMachine?.id || (selectedId !== 'default' ? selectedId : undefined),
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; desktopShortcut?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Could not launch Cortex Studio IDE inside VM desktop.');
      } else {
        setNotice(
          `Cortex Studio IDE launched on VM desktop (${data.desktopShortcut || '/data/home/Desktop/Cortex Studio.desktop'}).`,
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

  const getImgCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    const natW = shotSize.width || img.naturalWidth || rect.width;
    const natH = shotSize.height || img.naturalHeight || rect.height;
    return {
      x: Math.max(0, Math.round(((clientX - rect.left) / rect.width) * natW)),
      y: Math.max(0, Math.round(((clientY - rect.top) / rect.height) * natH)),
    };
  };

  const handleScreenshotPointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (clickMode !== 'drag') return;
    const pt = getImgCoords(e.clientX, e.clientY);
    if (!pt) return;
    setDragStartCoords(pt);
    setLastClickCoords(pt);
  };

  const handleScreenshotPointerUp = (e: React.PointerEvent<HTMLImageElement>) => {
    if (clickMode !== 'drag' || !dragStartCoords) return;
    const end = getImgCoords(e.clientX, e.clientY);
    const start = dragStartCoords;
    if (!end) return;
    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    if (dist >= 6) {
      setDragStartCoords(null);
      setLastClickCoords(end);
      void sendComputerAction(
        { action: 'drag', x: start.x, y: start.y, toX: end.x, toY: end.y, steps: 12 },
        true,
      );
    }
  };

  const handleScreenshotClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const pt = getImgCoords(e.clientX, e.clientY);
    if (!pt) return;
    if (clickMode === 'drag') {
      if (!dragStartCoords) {
        setDragStartCoords(pt);
        setLastClickCoords(pt);
        setNotice(`Drag start set at (${pt.x}, ${pt.y}). Tap destination to click & move.`);
        return;
      }
      const start = dragStartCoords;
      setDragStartCoords(null);
      setLastClickCoords(pt);
      void sendComputerAction(
        { action: 'drag', x: start.x, y: start.y, toX: pt.x, toY: pt.y, steps: 12 },
        true,
      );
      return;
    }
    setLastClickCoords(pt);
    void sendComputerAction({ action: clickMode, x: pt.x, y: pt.y }, true);
  };

  // --- Terminal Live Tracked Job Polling + Direct Sync ---
  const loadRecentTerminalJobs = useCallback(async () => {
    try {
      const resp = await fetch(`${machinePath}/terminal/jobs`, { headers: await authHeaders() });
      const data = (await resp.json()) as { ok?: boolean; jobs?: TerminalJobSnapshot[] };
      if (data.ok && Array.isArray(data.jobs)) {
        setRecentJobs(data.jobs.slice(0, 8));
      }
    } catch {
      // Non-fatal
    }
  }, [authHeaders, machinePath]);

  useEffect(() => {
    const jobId = activeJob?.jobId;
    const shouldPoll = Boolean(jobId && (activeJob?.alive || activeJob?.status === 'running'));
    if (!jobId || !shouldPoll) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const qs = new URLSearchParams({
          stdoutOffset: String(activeJobOffsetRef.current.stdout),
          stderrOffset: String(activeJobOffsetRef.current.stderr),
        });
        const resp = await fetch(`${machinePath}/terminal/jobs/${encodeURIComponent(jobId)}?${qs.toString()}`, {
          headers: await authHeaders(),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          status?: string;
          alive?: boolean;
          pid?: number | null;
          cwd?: string;
          currentCommand?: string | null;
          executedCommands?: Array<string | ExecutedCommandStep>;
          upcomingCommands?: string[];
          exitCode?: number | null;
          elapsedMs?: number;
          stdoutDelta?: string;
          stderrDelta?: string;
          stdout?: string;
          stderr?: string;
          stdoutTotalBytes?: number;
          stderrTotalBytes?: number;
          activeProcesses?: Array<Record<string, unknown>>;
          startedAt?: string;
          finishedAt?: string | null;
        };
        if (cancelled || !data.ok) return;

        if (typeof data.stdoutTotalBytes === 'number') {
          activeJobOffsetRef.current.stdout = data.stdoutTotalBytes;
        }
        if (typeof data.stderrTotalBytes === 'number') {
          activeJobOffsetRef.current.stderr = data.stderrTotalBytes;
        }

        let mergedStdout = '';
        let mergedStderr = '';
        setActiveJob((prev) => {
          if (!prev || prev.jobId !== jobId) return prev;
          mergedStdout =
            typeof data.stdout === 'string' && !data.stdoutDelta
              ? data.stdout
              : `${prev.stdout || ''}${data.stdoutDelta || ''}`;
          mergedStderr =
            typeof data.stderr === 'string' && !data.stderrDelta
              ? data.stderr
              : `${prev.stderr || ''}${data.stderrDelta || ''}`;
          return {
            ...prev,
            status: data.status || prev.status,
            alive: Boolean(data.alive),
            pid: data.pid ?? prev.pid,
            cwd: data.cwd || prev.cwd,
            currentCommand:
              data.currentCommand !== undefined ? data.currentCommand : prev.currentCommand,
            executedCommands: data.executedCommands ?? prev.executedCommands,
            upcomingCommands: data.upcomingCommands ?? prev.upcomingCommands,
            exitCode: data.exitCode !== undefined ? data.exitCode : prev.exitCode,
            elapsedMs: data.elapsedMs ?? prev.elapsedMs,
            stdout: mergedStdout,
            stderr: mergedStderr,
            activeProcesses: data.activeProcesses ?? prev.activeProcesses,
            finishedAt: data.finishedAt ?? prev.finishedAt,
          };
        });

        if (!data.alive && data.status !== 'running' && !recordedJobFinishRef.current.has(jobId)) {
          recordedJobFinishRef.current.add(jobId);
          setTermHistory((prev) => [
            {
              id: jobId,
              cmd: data.currentCommand || termCmd,
              cwd: data.cwd || termCwd || '/data/home',
              exitCode: typeof data.exitCode === 'number' ? data.exitCode : 0,
              executionStatus: data.status || 'completed',
              elapsedMs: data.elapsedMs,
              stdout: mergedStdout,
              stderr: mergedStderr,
              at: new Date().toLocaleTimeString(),
            },
            ...prev.filter((item) => item.id !== jobId),
          ]);
          void loadRecentTerminalJobs();
        }
      } catch {
        // Retry next tick
      }
    };

    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    activeJob?.alive,
    activeJob?.jobId,
    activeJob?.status,
    authHeaders,
    loadRecentTerminalJobs,
    machinePath,
    termCmd,
    termCwd,
  ]);

  const handleRunCommand = async (overrideCmd?: string) => {
    const cmd = (overrideCmd ?? termCmd).trim();
    if (!cmd) return;
    const queuedList = termQueueText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    setBusy('exec');
    setStatusError(null);
    try {
      if (termMode === 'live' && !overrideCmd) {
        const resp = await fetch(`${machinePath}/terminal/start`, {
          method: 'POST',
          headers: await authHeaders(true),
          body: JSON.stringify({
            cmd,
            nextCommands: queuedList.length > 0 ? queuedList : undefined,
            cwd: termCwd || '/data/home',
            waitMs: 1800,
          }),
        });
        const data = (await resp.json()) as TerminalJobSnapshot & { ok?: boolean; error?: string };
        if (!resp.ok || !data.ok) {
          setStatusError(data.error || 'Could not start live VM terminal job.');
          return;
        }
        activeJobOffsetRef.current = {
          stdout: data.stdoutTotalBytes || (data.stdout ? data.stdout.length : 0),
          stderr: data.stderrTotalBytes || (data.stderr ? data.stderr.length : 0),
        };
        setActiveJob(data);
        if (!data.alive && data.status !== 'running' && !recordedJobFinishRef.current.has(data.jobId)) {
          recordedJobFinishRef.current.add(data.jobId);
          setTermHistory((prev) => [
            {
              id: data.jobId,
              cmd,
              cwd: data.cwd || termCwd || '/data/home',
              exitCode: typeof data.exitCode === 'number' ? data.exitCode : 0,
              executionStatus: data.status || 'completed',
              elapsedMs: data.elapsedMs,
              stdout: data.stdout || '',
              stderr: data.stderr || '',
              at: new Date().toLocaleTimeString(),
            },
            ...prev,
          ]);
        }
        void loadRecentTerminalJobs();
        return;
      }

      const resp = await fetch(`${machinePath}/exec`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          cmd,
          nextCommands: queuedList.length > 0 ? queuedList : undefined,
          cwd: termCwd || '/data/home',
          timeoutSeconds: 60,
        }),
      });
      const data = (await resp.json()) as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        executionStatus?: string;
        elapsedMs?: number;
        timedOut?: boolean;
        error?: string;
        jobId?: string;
      };
      setTermHistory((prev) => [
        {
          id: data.jobId || `cmd_${Date.now()}`,
          cmd,
          cwd: termCwd || '/data/home',
          exitCode: typeof data.exitCode === 'number' ? data.exitCode : -1,
          executionStatus: data.executionStatus,
          elapsedMs: data.elapsedMs,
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

  const handleStopActiveJob = async () => {
    if (!activeJob?.jobId) return;
    setBusy('stopjob');
    try {
      const resp = await fetch(
        `${machinePath}/terminal/jobs/${encodeURIComponent(activeJob.jobId)}/stop`,
        {
          method: 'POST',
          headers: await authHeaders(true),
          body: JSON.stringify({}),
        },
      );
      const data = (await resp.json()) as TerminalJobSnapshot & { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setStatusError(data.error || 'Could not stop terminal job.');
      } else {
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                ...data,
                alive: false,
                status: data.status || 'stopped',
              }
            : null,
        );
        setNotice(`Stopped terminal job ${activeJob.jobId}.`);
      }
    } finally {
      setBusy(null);
    }
  };

  // --- Full VM Chromium Search + Frame-by-Frame Capture ---
  const applyBrowserPayload = (data: Record<string, unknown>) => {
    const frames = Array.isArray(data['frames'])
      ? (data['frames'] as BrowserFrameCapture[])
      : [];
    const results = Array.isArray(data['results'])
      ? (data['results'] as BrowserSearchResult[])
      : [];

    if (frames.length > 0) {
      setBrowserFrames(frames);
      const last = frames[frames.length - 1];
      setSelectedFrameIdx(frames.length - 1);
      if (last?.base64) {
        setBrowserShot(last.base64);
      } else if (typeof data['base64'] === 'string' && data['base64']) {
        setBrowserShot(data['base64']);
      }
    } else if (typeof data['base64'] === 'string' && data['base64']) {
      setBrowserShot(data['base64']);
    }

    if (results.length > 0) {
      setBrowserResults(results);
    }
    if (typeof data['url'] === 'string' && data['url']) {
      setBrowserUrl(data['url']);
    }

    // Strip heavy base64 images from JSON readout so inspect pane stays fast and readable
    const clean: Record<string, unknown> = { ...data };
    delete clean['base64'];
    if (Array.isArray(clean['frames'])) {
      clean['frames'] = (clean['frames'] as BrowserFrameCapture[]).map((f) => ({
        frameIndex: f.frameIndex,
        step: f.step || f.label || f.action,
        url: f.url,
        title: f.title,
        capturedAt: f.capturedAt || f.timestamp,
      }));
    }
    setBrowserResult(clean);
  };

  const handleBrowserSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setBusy('br:search');
    setStatusError(null);
    try {
      const resp = await fetch(`${machinePath}/browser/search`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          query: q,
          engine: searchEngine,
          maxResults: 10,
          session_id: browserSessionId.trim() || 'vm-studio',
          captureEveryFrame,
        }),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      applyBrowserPayload(data);
      if (!data['ok']) {
        setStatusError(String(data['error'] || 'VM Chromium search failed.'));
      }
    } finally {
      setBusy(null);
    }
  };

  const handleBrowserAction = async (
    action:
      | 'navigate'
      | 'dom'
      | 'screenshot'
      | 'click'
      | 'fill'
      | 'eval'
      | 'back'
      | 'forward'
      | 'reload'
      | 'scroll'
      | 'press'
      | 'tabs'
      | 'frames',
    overrideUrl?: string,
  ) => {
    setBusy(`br:${action}`);
    setStatusError(null);
    try {
      const targetUrl = (overrideUrl ?? browserUrl).trim();
      const resp = await fetch(`${machinePath}/browser/action`, {
        method: 'POST',
        headers: await authHeaders(true),
        body: JSON.stringify({
          action,
          session_id: browserSessionId.trim() || 'vm-studio',
          url: targetUrl,
          selector: browserSelector.trim() || undefined,
          value: browserValue,
          text: browserValue,
          key: browserKey || 'Enter',
          script: browserEval,
          deltaY: 420,
          captureEveryFrame,
          ...(action === 'frames' ? { framesCount: 4, frameIntervalMs: 420, scrollStepY: 360 } : {}),
        }),
      });
      const data = (await resp.json()) as Record<string, unknown>;
      applyBrowserPayload(data);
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

  const navTabs: ReadonlyArray<{ id: VmTab; label: string; shortLabel: string; icon: typeof Monitor }> = [
    { id: 'desktop', label: 'Desktop & Computer Use', shortLabel: 'Desktop', icon: MousePointerClick },
    { id: 'terminal', label: 'Linux Terminal', shortLabel: 'Terminal', icon: Terminal },
    { id: 'browser', label: 'VM Chromium & Search', shortLabel: 'Browser', icon: Globe },
    { id: 'files', label: 'Files', shortLabel: 'Files', icon: HardDrive },
    { id: 'system', label: 'System & Ports', shortLabel: 'System', icon: Activity },
  ];

  const selectTab = (tabId: VmTab) => {
    setActiveTab(tabId);
    if (tabId === 'terminal') void loadRecentTerminalJobs();
    if (tabId === 'files') void handleLoadFiles();
    if (tabId === 'system') void handleLoadSystem();
  };

  const activeFrame = browserFrames[selectedFrameIdx] || null;

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-black overflow-y-auto">
      {/* MOBILE COMPACT TOP BAR (< 768px) */}
      <div className="flex md:hidden sticky top-0 z-20 px-3 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#050505]/95 backdrop-blur-sm items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-md bg-black dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
            <Monitor size={15} />
          </div>
          {machines.length > 0 ? (
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="h-9 max-w-[165px] px-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] font-mono text-[13px] text-black dark:text-white truncate"
              aria-label="Select InstaBox VM"
            >
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name || m.id} ({m.state})
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[14px] font-semibold tracking-tight text-black dark:text-white truncate">
              VM Studio
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {configured && (
            <>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleLifecycle('wake')}
                className="h-10 px-2.5 rounded-md bg-black dark:bg-white text-white dark:text-black text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                title="Wake VM"
              >
                <Zap size={13} />
                <span>Wake</span>
              </button>
              <button
                type="button"
                onClick={() => setShowKeyManager((v) => !v)}
                className="h-10 w-10 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 inline-flex items-center justify-center cursor-pointer"
                title="Manage API Key"
              >
                <KeyRound size={15} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="h-10 w-10 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 inline-flex items-center justify-center cursor-pointer"
            title="Refresh VM Status"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="max-w-6xl w-full mx-auto px-3 sm:px-5 py-3.5 sm:py-6 pb-24 md:pb-8 space-y-4 sm:space-y-5">
        {/* COMPUTER & TABLET HEADER (>= 768px) */}
        <div className="hidden md:flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-md bg-black dark:bg-white text-white dark:text-black flex items-center justify-center shrink-0">
                <Monitor size={15} />
              </div>
              <h1 className="text-[20px] font-semibold tracking-tight text-black dark:text-white">
                VM Studio · InstaBox
              </h1>
              <span className="text-[11px] font-mono text-neutral-500 border-l border-neutral-200 dark:border-neutral-800 pl-2.5">
                MCP vm_* + Chromium + Live Terminal
              </span>
            </div>
            <p className="text-[13px] text-neutral-500 leading-relaxed">
              Dedicated cloud Linux workstation — live interactive stream, Chromium web search &amp; per-frame screenshots, and live-streaming terminal telemetry exposed through <code className="font-mono text-black dark:text-white">/api/mcp</code>.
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

        {/* HARDWARE SUMMARY STRIP (Computer & Tablet) */}
        {activeMachine && (
          <div className="hidden md:flex items-center justify-between gap-4 px-4 py-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-[12px] tabular-nums">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-neutral-600 dark:text-neutral-300">
              <span>
                <span className="font-mono text-[10.5px] uppercase text-neutral-400 mr-1.5">State</span>
                <strong className="font-medium text-black dark:text-white capitalize">
                  {activeMachine.state || 'unknown'}
                </strong>
              </span>
              <span className="text-neutral-300 dark:text-neutral-700">·</span>
              <span>
                <span className="font-mono text-[10.5px] uppercase text-neutral-400 mr-1.5">Compute</span>
                <strong className="font-mono font-medium text-black dark:text-white">
                  {activeMachine.spec?.vcpus ?? 4} vCPU / {formatMemGiB(activeMachine.spec?.memMiB)}
                </strong>
              </span>
              <span className="text-neutral-300 dark:text-neutral-700">·</span>
              <span>
                <span className="font-mono text-[10.5px] uppercase text-neutral-400 mr-1.5">Disk</span>
                <strong className="font-mono font-medium text-black dark:text-white">
                  {activeMachine.spec?.diskGiB ?? 20} GiB
                </strong>
              </span>
              <span className="text-neutral-300 dark:text-neutral-700">·</span>
              <span>
                <span className="font-mono text-[10.5px] uppercase text-neutral-400 mr-1.5">Key</span>
                <strong className="font-mono font-medium text-black dark:text-white">
                  {configSource === 'user_secret'
                    ? 'Personal (BYOK)'
                    : configSource === 'env'
                      ? 'Owner Authorized'
                      : 'Unset'}
                </strong>
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowKeyManager((v) => !v)}
              className="h-7 px-2.5 rounded border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer inline-flex items-center gap-1 shrink-0"
            >
              <KeyRound size={11} />
              Manage Key
            </button>
          </div>
        )}

        {/* MOBILE HARDWARE SUMMARY (< 768px) */}
        {activeMachine && (
          <div className="flex md:hidden items-center justify-between gap-2 px-3 py-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-[11.5px] font-mono text-neutral-600 dark:text-neutral-300 tabular-nums">
            <span className="truncate">
              <span className="capitalize text-black dark:text-white font-semibold">
                {activeMachine.state || 'unknown'}
              </span>{' '}
              · {activeMachine.spec?.vcpus ?? 4}C · {formatMemGiB(activeMachine.spec?.memMiB)} ·{' '}
              {activeMachine.spec?.diskGiB ?? 20}G
            </span>
            <span className="text-[10.5px] text-neutral-400 shrink-0">
              {configSource === 'user_secret' ? 'BYOK' : 'Owner'}
            </span>
          </div>
        )}

        {configured && showKeyManager && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveByokKey();
            }}
            className="p-3.5 sm:p-4 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="password"
              value={byokKeyInput}
              onChange={(e) => setByokKeyInput(e.target.value)}
              placeholder="Paste personal ibk_... API key to switch VMs..."
              autoComplete="off"
              className={`flex-1 font-mono ${INPUT_CLS}`}
            />
            <button type="submit" disabled={byokSaving || !byokKeyInput.trim()} className={BTN_PRIMARY}>
              {byokSaving ? 'Verifying...' : 'Update Key'}
            </button>
            {configSource === 'user_secret' && (
              <button
                type="button"
                disabled={byokSaving}
                onClick={() => void handleDisconnectByokKey()}
                className={BTN_SECONDARY}
              >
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

        {/* Setup panel when unconfigured or blocked from shared owner VM */}
        {!loading && !configured && (
          <div className="p-4 sm:p-6 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-4">
            {blockedNotice && (
              <div className="p-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-[12.5px] text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <ShieldAlert size={16} className="shrink-0 mt-0.5" />
                <div>{blockedNotice}</div>
              </div>
            )}
            <div>
              <h2 className="text-[15px] font-semibold text-black dark:text-white">
                Connect your personal InstaBox Cloud VM (BYOK)
              </h2>
              <p className="text-[13px] text-neutral-500 mt-1">
                Paste your own InstaBox API key (<code className="font-mono">ibk_...</code>) below to provision and connect your own dedicated VM for Terminal, Chromium Browser Automation, Python Sandbox, UIPC VM, and MCP tools.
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
              <button
                type="submit"
                disabled={byokSaving || !byokKeyInput.trim()}
                className={BTN_PRIMARY}
              >
                <KeyRound size={13} />
                {byokSaving ? 'Verifying VM...' : 'Connect Personal VM'}
              </button>
            </form>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-neutral-500">
              <span>
                {user
                  ? `Account-scoped storage active (${user.email || user.uid}).`
                  : 'Sign in for encrypted cross-session key persistence.'}
              </span>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('hub')}
                  className="underline hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Open MCP Catalog
                </button>
                <button
                  type="button"
                  onClick={() => void loadStatus()}
                  className="underline hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Recheck
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DESKTOP & TABLET TOP NAVIGATION TABS (>= 768px) */}
        {configured && (
          <>
            <div className="hidden md:flex flex-nowrap overflow-x-auto items-center gap-1 border-b border-neutral-200 dark:border-neutral-800">
              {navTabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectTab(tab.id)}
                    className={`px-3 py-2 text-[12.5px] font-medium flex items-center gap-1.5 border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleCreateStream()}
                    className={`${BTN_PRIMARY} col-span-2 sm:col-span-1`}
                  >
                    <Monitor size={13} />{' '}
                    {busy === 'stream' ? 'Connecting Stream...' : 'Stream Live Desktop'}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || launchingIde}
                    onClick={() => void handleLaunchStudioIdeOnDesktop()}
                    className={BTN_SECONDARY}
                  >
                    <Code2 size={13} /> {launchingIde ? 'Launching...' : 'Studio IDE'}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleCaptureScreenshot()}
                    className={BTN_SECONDARY}
                  >
                    <Camera size={13} /> Screenshot
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDesktopControl('status')}
                    className={`${BTN_SECONDARY} hidden sm:inline-flex`}
                  >
                    Check Desktop
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDesktopControl('install')}
                    className={`${BTN_SECONDARY} hidden sm:inline-flex`}
                  >
                    Install Desktop
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDesktopControl('start')}
                    className={BTN_SECONDARY}
                  >
                    <Play size={13} /> Start X11
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDesktopControl('stop')}
                    className={BTN_SECONDARY}
                  >
                    <Square size={12} /> Stop X11
                  </button>
                </div>

                {desktop && (
                  <div className="px-3.5 py-2.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-[12px] font-mono text-neutral-600 dark:text-neutral-300">
                    installed={String(Boolean(desktop.installed))} · running=
                    {String(Boolean(desktop.running))} · installing=
                    {String(Boolean(desktop.installing))}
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
                          Signed stream ready{' '}
                          {streamExpiresAt
                            ? `(expires ${new Date(streamExpiresAt).toLocaleTimeString()})`
                            : ''}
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

                {/* Screenshot Fallback + Desktop Computer Actions */}
                <div className="grid lg:grid-cols-3 gap-4">
                  <div className="lg:col-span-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-neutral-500">
                      <span>
                        {clickMode === 'drag'
                          ? dragStartCoords
                            ? `Drag start (${dragStartCoords.x}, ${dragStartCoords.y}) — tap drop target`
                            : 'Drag across frame (or tap start then end) to move/select'
                          : 'Tap anywhere on the frame to send a mouse action'}
                        {lastClickCoords && !dragStartCoords
                          ? ` (${lastClickCoords.x}, ${lastClickCoords.y})`
                          : ''}
                        .
                      </span>
                      <select
                        value={clickMode}
                        onChange={(e) => {
                          setDragStartCoords(null);
                          setClickMode(
                            e.target.value as 'click' | 'double_click' | 'right_click' | 'drag',
                          );
                        }}
                        className="h-9 md:h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] text-[13px] md:text-[12px] text-black dark:text-white"
                      >
                        <option value="click">Left Click</option>
                        <option value="drag">Click &amp; Move (Drag)</option>
                        <option value="double_click">Double Click</option>
                        <option value="right_click">Right Click</option>
                      </select>
                    </div>
                    <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] min-h-[240px] md:min-h-[360px] flex items-center justify-center overflow-hidden">
                      {shotBase64 ? (
                        <img
                          ref={imgRef}
                          src={`data:image/png;base64,${shotBase64}`}
                          alt="InstaBox VM Desktop Screenshot"
                          draggable={false}
                          onPointerDown={handleScreenshotPointerDown}
                          onPointerUp={handleScreenshotPointerUp}
                          onClick={handleScreenshotClick}
                          className="w-full h-auto cursor-crosshair block select-none"
                        />
                      ) : (
                        <div className="text-[13px] text-neutral-400 p-6 md:p-8 text-center space-y-3">
                          <div>
                            Stream the live interactive VM desktop above (with the phone TrackPad · Keyboard · VM Use cockpit), or capture a PNG snapshot here.
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {!streamUrl && (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => void handleCreateStream()}
                                className="h-10 md:h-8 px-3.5 rounded-md bg-white text-black text-[12px] font-medium hover:bg-neutral-200 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                              >
                                <Monitor size={13} />{' '}
                                {busy === 'stream' ? 'Connecting...' : 'Stream Live Desktop'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => void handleCaptureScreenshot()}
                              className="h-10 md:h-8 px-3.5 rounded-md border border-neutral-700 text-neutral-200 text-[12px] font-medium hover:border-neutral-500 cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5"
                            >
                              <Camera size={13} /> Capture Screenshot
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3">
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
                        onClick={() =>
                          void sendComputerAction({ action: 'type', text: typeText }, true)
                        }
                        className={`${BTN_PRIMARY} w-full`}
                      >
                        Send Text
                      </button>
                    </div>

                    <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-2">
                      <div className="text-[12px] font-medium text-black dark:text-white">
                        Quick Keys &amp; Scroll
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {['Return', 'Tab', 'Escape', 'BackSpace', 'ctrl+l', 'ctrl+c'].map((k) => (
                          <button
                            key={k}
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void sendComputerAction({ action: 'key', key: k }, true)}
                            className="h-10 md:h-8 px-2 rounded border border-neutral-200 dark:border-neutral-800 text-[11.5px] font-mono text-black dark:text-white hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() =>
                            void sendComputerAction({ action: 'scroll', x: 640, y: 400, deltaY: -4 }, true)
                          }
                          className={BTN_SECONDARY}
                        >
                          <ArrowUp size={12} /> Scroll Up
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() =>
                            void sendComputerAction({ action: 'scroll', x: 640, y: 400, deltaY: 4 }, true)
                          }
                          className={BTN_SECONDARY}
                        >
                          <ArrowDown size={12} /> Scroll Down
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-2">
                      <div className="text-[12px] font-medium text-black dark:text-white">
                        Open URL in Desktop
                      </div>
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
                        onClick={() =>
                          void sendComputerAction({ action: 'open_url', url: openUrlInput.trim() }, true)
                        }
                        className={`${BTN_SECONDARY} w-full`}
                      >
                        <Globe size={13} /> Open URL on Desktop
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: Live VM Linux Terminal */}
            {activeTab === 'terminal' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-md border border-neutral-200 dark:border-neutral-800 p-0.5 bg-[#fafafa] dark:bg-[#0a0a0a]">
                    <button
                      type="button"
                      onClick={() => setTermMode('live')}
                      className={`h-8 px-3 rounded text-[12px] font-medium cursor-pointer transition-colors ${
                        termMode === 'live'
                          ? 'bg-black dark:bg-white text-white dark:text-black'
                          : 'text-neutral-500 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      Live Tracked Job (Streaming)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTermMode('sync')}
                      className={`h-8 px-3 rounded text-[12px] font-medium cursor-pointer transition-colors ${
                        termMode === 'sync'
                          ? 'bg-black dark:bg-white text-white dark:text-black'
                          : 'text-neutral-500 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      Direct Sync
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadRecentTerminalJobs()}
                    className={BTN_SECONDARY}
                  >
                    <RefreshCw size={12} /> Refresh Jobs
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRunCommand();
                  }}
                  className="space-y-2"
                >
                  <div className="grid sm:grid-cols-6 gap-2">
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
                    <button
                      type="submit"
                      disabled={busy !== null || !termCmd.trim()}
                      className={BTN_PRIMARY}
                    >
                      <Terminal size={13} />{' '}
                      {busy === 'exec'
                        ? 'Starting...'
                        : termMode === 'live'
                          ? 'Run Live'
                          : 'Run Sync'}
                    </button>
                  </div>

                  {termMode === 'live' && (
                    <textarea
                      rows={2}
                      value={termQueueText}
                      onChange={(e) => setTermQueueText(e.target.value)}
                      placeholder="Optional queued next commands (one per line) to track what executes after..."
                      className="w-full p-2.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[16px] md:text-[12px] font-mono text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-neutral-500"
                    />
                  )}
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    'ls -la',
                    'python3 --version',
                    'node -v',
                    'for i in 1 2 3; do echo "step $i"; sleep 1; done',
                    'free -h',
                    'df -h',
                    'ps aux | head -n 12',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setTermCmd(preset);
                        void handleRunCommand(preset);
                      }}
                      className="h-9 md:h-7 px-2.5 rounded border border-neutral-200 dark:border-neutral-800 text-[11.5px] md:text-[11px] font-mono text-neutral-600 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {/* Live Streaming Telemetry Monitor */}
                {activeJob && (
                  <div className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-[#0a0a0a] text-neutral-100 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            activeJob.alive || activeJob.status === 'running'
                              ? 'bg-emerald-400 animate-pulse'
                              : activeJob.exitCode === 0
                                ? 'bg-emerald-400'
                                : 'bg-red-400'
                          }`}
                        />
                        <span className="font-semibold text-white truncate">{activeJob.jobId}</span>
                        <span className="text-neutral-400">
                          {activeJob.alive || activeJob.status === 'running'
                            ? `RUNNING${activeJob.pid ? ` · pid ${activeJob.pid}` : ''}`
                            : `${activeJob.status.toUpperCase()} · exit ${activeJob.exitCode ?? 0}`}
                          {typeof activeJob.elapsedMs === 'number'
                            ? ` · ${activeJob.elapsedMs}ms`
                            : ''}
                        </span>
                      </div>

                      {(activeJob.alive || activeJob.status === 'running') && (
                        <button
                          type="button"
                          disabled={busy === 'stopjob'}
                          onClick={() => void handleStopActiveJob()}
                          className="h-8 px-2.5 rounded border border-red-500/60 bg-red-500/15 text-red-300 text-[11px] font-medium hover:bg-red-500/25 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Square size={11} /> Stop Job
                        </button>
                      )}
                    </div>

                    {/* Execution Pipeline: Running Now / Executed / Up Next */}
                    <div className="grid md:grid-cols-3 border-b border-neutral-800 divide-y md:divide-y-0 md:divide-x divide-neutral-800 text-[11.5px] font-mono">
                      <div className="p-3 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-emerald-400">
                          Running Now
                        </div>
                        <div className="text-white break-all">
                          {activeJob.currentCommand || (activeJob.alive ? 'executing...' : 'idle')}
                        </div>
                      </div>

                      <div className="p-3 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-neutral-400">
                          Executed ({activeJob.executedCommands?.length || 0})
                        </div>
                        {activeJob.executedCommands && activeJob.executedCommands.length > 0 ? (
                          <div className="space-y-0.5 max-h-20 overflow-y-auto">
                            {activeJob.executedCommands.map((step, i) => {
                              const parsed = formatExecutedStep(step);
                              return (
                                <div key={i} className="text-neutral-300 truncate" title={parsed.label}>
                                  · {parsed.label}{' '}
                                  <span className="text-neutral-500">({parsed.meta})</span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-neutral-500">Waiting for first step...</div>
                        )}
                      </div>

                      <div className="p-3 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-sky-400">
                          Up Next ({activeJob.upcomingCommands?.length || 0})
                        </div>
                        {activeJob.upcomingCommands && activeJob.upcomingCommands.length > 0 ? (
                          <div className="space-y-0.5 max-h-20 overflow-y-auto">
                            {activeJob.upcomingCommands.map((nextCmd, i) => (
                              <div key={i} className="text-neutral-300 truncate" title={nextCmd}>
                                {i + 1}. {nextCmd}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-neutral-500">No queued follow-up commands</div>
                        )}
                      </div>
                    </div>

                    <pre className="p-3.5 text-[12px] font-mono whitespace-pre-wrap break-words max-h-[300px] overflow-y-auto">
                      {activeJob.stdout || ''}
                      {activeJob.stderr ? `\n[stderr]\n${activeJob.stderr}` : ''}
                      {!activeJob.stdout && !activeJob.stderr
                        ? activeJob.alive
                          ? '(waiting for stdout/stderr bytes from VM...)'
                          : '(command produced no stdout/stderr)'
                        : ''}
                    </pre>
                  </div>
                )}

                {recentJobs.length > 0 && (
                  <div className="p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-2">
                    <div className="text-[11px] font-mono uppercase text-neutral-500">
                      Recent Tracked Jobs
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {recentJobs.map((j) => (
                        <button
                          key={j.jobId}
                          type="button"
                          onClick={() => {
                            activeJobOffsetRef.current = {
                              stdout: j.stdoutTotalBytes || (j.stdout ? j.stdout.length : 0),
                              stderr: j.stderrTotalBytes || (j.stderr ? j.stderr.length : 0),
                            };
                            setActiveJob(j);
                          }}
                          className="p-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111] text-left hover:border-black dark:hover:border-neutral-500 cursor-pointer font-mono text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-1 text-black dark:text-white font-medium">
                            <span className="truncate">{j.jobId}</span>
                            <span className={j.alive ? 'text-emerald-500' : 'text-neutral-500'}>
                              {j.alive ? 'LIVE' : j.status}
                            </span>
                          </div>
                          <div className="text-neutral-500 truncate mt-0.5">
                            {j.currentCommand || j.cwd || 'job'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  {termHistory.length === 0 && !activeJob ? (
                    <div className="p-8 rounded-md border border-neutral-200 dark:border-neutral-800 text-[13px] text-neutral-500 text-center">
                      No commands run yet. Live jobs stream real stdout/stderr bytes, PID status, and executed/queued steps directly from your VM.
                    </div>
                  ) : (
                    termHistory.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-100 overflow-hidden"
                      >
                        <div className="px-3 py-2 border-b border-neutral-800 flex items-center justify-between gap-2 text-[11.5px] font-mono">
                          <span className="truncate">
                            <span className="text-neutral-500">{item.cwd} $</span> {item.cmd}
                          </span>
                          <div className="flex items-center gap-2 shrink-0 tabular-nums">
                            {typeof item.elapsedMs === 'number' && (
                              <span className="text-neutral-500">{item.elapsedMs}ms</span>
                            )}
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

            {/* TAB 3: Full VM Chromium Search & Per-Frame Capture */}
            {activeTab === 'browser' && (
              <div className="space-y-4">
                {/* Search Bar + Session Config */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleBrowserSearch();
                  }}
                  className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono text-neutral-500">
                    <div className="flex items-center gap-2">
                      <span>SESSION:</span>
                      <input
                        type="text"
                        value={browserSessionId}
                        onChange={(e) => setBrowserSessionId(e.target.value)}
                        className="h-7 px-2 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111] text-[12px] text-black dark:text-white w-36"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none text-black dark:text-white">
                      <input
                        type="checkbox"
                        checked={captureEveryFrame}
                        onChange={(e) => setCaptureEveryFrame(e.target.checked)}
                        className="rounded border-neutral-400"
                      />
                      <span>Capture PNG screenshot on every frame</span>
                    </label>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search the web inside VM Chromium..."
                      className={`${INPUT_CLS} flex-1`}
                    />
                    <select
                      value={searchEngine}
                      onChange={(e) =>
                        setSearchEngine(e.target.value as 'duckduckgo' | 'bing' | 'google')
                      }
                      className={`${INPUT_CLS} sm:w-36 font-mono`}
                      aria-label="Search Engine"
                    >
                      <option value="duckduckgo">DuckDuckGo</option>
                      <option value="bing">Bing</option>
                      <option value="google">Google</option>
                    </select>
                    <button
                      type="submit"
                      disabled={busy !== null || !searchQuery.trim()}
                      className={BTN_PRIMARY}
                    >
                      <Search size={13} />{' '}
                      {busy === 'br:search' ? 'Searching...' : 'Search Web'}
                    </button>
                  </div>
                </form>

                {/* URL Navigate & Browser Controls */}
                <div className="flex flex-col md:flex-row gap-2">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('back')}
                      className={BTN_SECONDARY}
                      title="Back"
                    >
                      <ArrowLeft size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('forward')}
                      className={BTN_SECONDARY}
                      title="Forward"
                    >
                      <ArrowRight size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('reload')}
                      className={BTN_SECONDARY}
                      title="Reload"
                    >
                      <RotateCw size={13} />
                    </button>
                  </div>
                  <input
                    type="url"
                    value={browserUrl}
                    onChange={(e) => setBrowserUrl(e.target.value)}
                    placeholder="https://example.com"
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('navigate')}
                      className={BTN_PRIMARY}
                    >
                      Navigate
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('frames')}
                      className={BTN_SECONDARY}
                    >
                      <Film size={13} /> Capture 4 Frames
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('screenshot')}
                      className={BTN_SECONDARY}
                    >
                      <Camera size={13} /> Frame
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('dom')}
                      className={BTN_SECONDARY}
                    >
                      DOM
                    </button>
                  </div>
                </div>

                {/* Element Interaction & JS Eval */}
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={browserSelector}
                    onChange={(e) => setBrowserSelector(e.target.value)}
                    placeholder="CSS selector (e.g. input[name=q])"
                    className={`${INPUT_CLS} font-mono`}
                  />
                  <input
                    type="text"
                    value={browserValue}
                    onChange={(e) => setBrowserValue(e.target.value)}
                    placeholder="Text to fill / type"
                    className={INPUT_CLS}
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy !== null || !browserSelector.trim()}
                      onClick={() => void handleBrowserAction('click')}
                      className={`${BTN_SECONDARY} flex-1`}
                    >
                      Click
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null || !browserSelector.trim()}
                      onClick={() => void handleBrowserAction('fill')}
                      className={`${BTN_SECONDARY} flex-1`}
                    >
                      Fill
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('scroll')}
                      className={`${BTN_SECONDARY} flex-1`}
                    >
                      Scroll
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={browserKey}
                      onChange={(e) => setBrowserKey(e.target.value)}
                      placeholder="Key (Enter)"
                      className={`${INPUT_CLS} w-24 font-mono`}
                    />
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('press')}
                      className={BTN_SECONDARY}
                    >
                      Press
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleBrowserAction('tabs')}
                      className={BTN_SECONDARY}
                    >
                      Tabs
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={browserEval}
                    onChange={(e) => setBrowserEval(e.target.value)}
                    placeholder="JavaScript expression to evaluate in VM Chromium..."
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleBrowserAction('eval')}
                    className={BTN_SECONDARY}
                  >
                    Eval JS
                  </button>
                </div>

                {/* Live / Frame Preview + Per-Frame Filmstrip */}
                {browserShot && (
                  <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-[#0a0a0a]">
                    <div className="px-3 py-2 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono text-neutral-300">
                      <span className="truncate">
                        {activeFrame
                          ? `Frame ${(activeFrame.frameIndex ?? selectedFrameIdx) + 1}/${browserFrames.length} · ${activeFrame.step || activeFrame.label || activeFrame.action || 'capture'}`
                          : 'Latest VM Chromium Frame'}
                      </span>
                      {activeFrame?.url && (
                        <span className="text-neutral-500 truncate max-w-[320px]">
                          {activeFrame.url}
                        </span>
                      )}
                    </div>
                    <img
                      src={`data:image/png;base64,${browserShot}`}
                      alt="VM Chromium Screenshot"
                      className="w-full h-auto block"
                    />
                    {browserFrames.length > 1 && (
                      <div className="p-2.5 border-t border-neutral-800 bg-[#0d0d0d] flex gap-2 overflow-x-auto">
                        {browserFrames.map((frame, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setSelectedFrameIdx(idx);
                              if (frame.base64) setBrowserShot(frame.base64);
                            }}
                            className={`shrink-0 rounded border overflow-hidden text-left cursor-pointer transition-colors ${
                              idx === selectedFrameIdx
                                ? 'border-white ring-1 ring-white/40'
                                : 'border-neutral-800 opacity-75 hover:opacity-100'
                            }`}
                          >
                            {frame.base64 ? (
                              <img
                                src={`data:image/png;base64,${frame.base64}`}
                                alt={`Frame ${idx + 1}`}
                                className="w-28 h-16 object-cover block"
                              />
                            ) : (
                              <div className="w-28 h-16 bg-neutral-900 flex items-center justify-center text-[10px] font-mono text-neutral-500">
                                No image
                              </div>
                            )}
                            <div className="px-1.5 py-1 bg-black text-[10px] font-mono text-neutral-300 truncate max-w-[112px]">
                              #{idx + 1} {frame.step || frame.label || frame.action || ''}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Structured Search Results */}
                {browserResults.length > 0 && (
                  <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
                    <div className="px-3.5 py-2 bg-[#fafafa] dark:bg-[#0a0a0a] text-[11px] font-mono uppercase text-neutral-500">
                      VM Chromium Search Results ({browserResults.length})
                    </div>
                    {browserResults.map((res, idx) => (
                      <div
                        key={`${res.url || idx}-${idx}`}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[13px] font-medium text-black dark:text-white truncate">
                            {res.title || res.url || `Result ${idx + 1}`}
                          </div>
                          {res.url && (
                            <div className="text-[11px] font-mono text-neutral-500 truncate">
                              {res.url}
                            </div>
                          )}
                          {res.snippet && (
                            <p className="text-[12px] text-neutral-600 dark:text-neutral-400 line-clamp-2">
                              {res.snippet}
                            </p>
                          )}
                        </div>
                        {res.url && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => {
                              setBrowserUrl(res.url!);
                              void handleBrowserAction('navigate', res.url!);
                            }}
                            className={`${BTN_SECONDARY} shrink-0`}
                          >
                            Open in Chromium
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {browserResult && (
                  <pre className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-200 text-[12px] font-mono overflow-x-auto max-h-[320px]">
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
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleLoadFiles()}
                    className={BTN_PRIMARY}
                  >
                    Open Path
                  </button>
                </div>

                {editingPath ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-mono text-neutral-500 truncate">
                        {editingPath}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPath(null)}
                          className={BTN_SECONDARY}
                        >
                          Back
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleSaveFile()}
                          className={BTN_PRIMARY}
                        >
                          <Save size={13} /> Save File
                        </button>
                      </div>
                    </div>
                    <textarea
                      value={editingContent}
                      onChange={(e) => setEditingContent(e.target.value)}
                      rows={16}
                      className="w-full p-3 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-100 text-[16px] md:text-[12px] font-mono focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
                    {fileEntries.length === 0 ? (
                      <div className="p-6 text-[13px] text-neutral-500 text-center">
                        No entries found at {filePath}.
                      </div>
                    ) : (
                      fileEntries.map((entry) => {
                        const isDir =
                          entry.isDir || entry.type === 'dir' || entry.type === 'directory';
                        const nextPath =
                          entry.path || `${filePath.replace(/\/+$/, '')}/${entry.name}`;
                        return (
                          <button
                            key={nextPath}
                            type="button"
                            onClick={() => void handleLoadFiles(nextPath)}
                            className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-neutral-50 dark:hover:bg-[#111] transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2 text-[13px] font-mono text-black dark:text-white min-w-0 truncate">
                              {isDir ? (
                                <Folder size={14} className="text-neutral-500 shrink-0" />
                              ) : (
                                <FileText size={14} className="text-neutral-500 shrink-0" />
                              )}
                              <span className="truncate">{entry.name}</span>
                            </span>
                            <span className="text-[11px] font-mono text-neutral-500 shrink-0 ml-2 tabular-nums">
                              {isDir
                                ? 'dir'
                                : typeof entry.size === 'number'
                                  ? `${entry.size} B`
                                  : 'file'}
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
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14px] font-semibold text-black dark:text-white">
                    Metrics, Processes &amp; Published Ports
                  </h2>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleLoadSystem()}
                    className={BTN_SECONDARY}
                  >
                    <RefreshCw size={13} className={busy === 'sys' ? 'animate-spin' : ''} /> Refresh
                  </button>
                </div>

                {metrics && (
                  <pre className="p-3.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-[#0a0a0a] text-neutral-200 text-[12px] font-mono overflow-x-auto tabular-nums">
                    {JSON.stringify(metrics, null, 2)}
                  </pre>
                )}

                <form
                  onSubmit={handlePublishPort}
                  className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 space-y-3"
                >
                  <div className="text-[13px] font-medium text-black dark:text-white">
                    Publish VM Port
                  </div>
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
                    <button type="submit" disabled={busy !== null} className={BTN_PRIMARY}>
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

      {/* MOBILE PHONE FIXED BOTTOM TAB DOCK (< 768px) */}
      {configured && (
        <nav
          aria-label="VM Studio Mobile Navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#050505]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-5">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`min-h-[52px] flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'text-black dark:text-white border-t-2 border-black dark:border-white -mt-px'
                      : 'text-neutral-500'
                  }`}
                >
                  <Icon size={16} />
                  <span>{tab.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}

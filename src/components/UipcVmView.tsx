import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Copy,
  Eye,
  Globe,
  Hand,
  Home,
  Keyboard,
  Maximize2,
  Minimize2,
  MonitorPlay,
  MousePointerClick,
  RefreshCw,
  ScrollText,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { VmLiveStreamCanvas } from './VmLiveStreamCanvas';

interface UipcActionEvent {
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

interface UipcStreamInfo {
  wsUrl: string;
  token: string;
  url?: string;
  expiresAt?: string;
  streamState?: string;
  viewOnly: boolean;
}

interface UipcSessionPublic {
  id: string;
  title: string;
  machineId: string;
  display: string;
  viewOnly: boolean;
  createdAt: string;
  expiresAt: string;
  closed: boolean;
  stream: UipcStreamInfo | null;
  dimensions: { width: number; height: number } | null;
  activeWindow: string | null;
  cursor: { x: number; y: number } | null;
  hasScreenshot: boolean;
  lastScreenshotAt: string | null;
  nextSeq: number;
  events: UipcActionEvent[];
  clientNotice?: string;
}

interface UipcLinks {
  embedUrl: string;
  screenshotUrl: string;
  eventsStreamUrl: string;
  iframeSnippet: string;
  markdownSnippet: string;
}

interface ActiveRipple {
  id: string;
  xPct: number;
  yPct: number;
  toXPct?: number;
  toYPct?: number;
  label: string;
  kind: 'click' | 'drag' | 'scroll' | 'move' | 'note';
}

function readTokenFromLocation(): string {
  try {
    const clean = (val: string) => val.trim().replace(/[^A-Za-z0-9_-]+$/, '');
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('t') || params.get('token');
    if (fromQuery) return clean(fromQuery);
    const hash = window.location.hash.replace(/^#/, '');
    if (hash) {
      const hashParams = new URLSearchParams(hash);
      const fromHash = hashParams.get('t') || hashParams.get('token');
      if (fromHash) return clean(fromHash);
    }
  } catch {
    // Ignore URL parse issues
  }
  return '';
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function ActionIcon({ event }: { event: UipcActionEvent }) {
  const act = event.action.toLowerCase();
  if (act.includes('click') || act.includes('press') || act.includes('drag')) {
    return <MousePointerClick size={12} className="text-white shrink-0" />;
  }
  if (act.includes('scroll')) {
    return <ScrollText size={12} className="text-sky-400 shrink-0" />;
  }
  if (act.includes('type') || act.includes('key')) {
    return <Keyboard size={12} className="text-amber-400 shrink-0" />;
  }
  if (event.source === 'vm_exec' || act.includes('exec')) {
    return <Terminal size={12} className="text-emerald-400 shrink-0" />;
  }
  if (event.source === 'vm_browser' || act.includes('browser') || act.includes('navigate')) {
    return <Globe size={12} className="text-violet-400 shrink-0" />;
  }
  if (event.source === 'vm_screenshot' || act.includes('screenshot')) {
    return <Camera size={12} className="text-neutral-300 shrink-0" />;
  }
  return <Sparkles size={12} className="text-emerald-400 shrink-0" />;
}

export function UipcVmView({
  sessionId,
  onGoHome,
}: {
  sessionId: string;
  onGoHome?: () => void;
}) {
  const token = useMemo(() => readTokenFromLocation(), []);
  const isEmbedded = useMemo(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastSeqRef = useRef<number>(0);
  const rippleTimerRef = useRef<number | null>(null);
  const captionTimerRef = useRef<number | null>(null);

  const [session, setSession] = useState<UipcSessionPublic | null>(null);
  const [links, setLinks] = useState<UipcLinks | null>(null);
  const [events, setEvents] = useState<UipcActionEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const [mode, setMode] = useState<'stream' | 'snapshot'>('stream');
  const [showTimeline, setShowTimeline] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [refreshingStream, setRefreshingStream] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);
  const [snapshotError, setSnapshotError] = useState(false);
  const [ripple, setRipple] = useState<ActiveRipple | null>(null);
  const [latestCaption, setLatestCaption] = useState<UipcActionEvent | null>(null);

  const encodeToken = useMemo(() => encodeURIComponent(token), [token]);

  const showLiveOverlay = useCallback(
    (evt: UipcActionEvent, dims: { width: number; height: number } | null) => {
      setLatestCaption(evt);
      if (captionTimerRef.current) window.clearTimeout(captionTimerRef.current);
      captionTimerRef.current = window.setTimeout(() => {
        setLatestCaption((prev) => (prev?.id === evt.id ? null : prev));
      }, 4200);

      const width = evt.dimensions?.width || dims?.width || 1280;
      const height = evt.dimensions?.height || dims?.height || 720;
      const px = typeof evt.x === 'number' ? evt.x : evt.cursor?.x;
      const py = typeof evt.y === 'number' ? evt.y : evt.cursor?.y;

      if (typeof px === 'number' && typeof py === 'number' && width > 0 && height > 0) {
        const xPct = Math.max(2, Math.min(98, (px / width) * 100));
        const yPct = Math.max(2, Math.min(98, (py / height) * 100));
        const hasTarget = typeof evt.toX === 'number' && typeof evt.toY === 'number';
        const toXPct = hasTarget ? Math.max(2, Math.min(98, ((evt.toX as number) / width) * 100)) : undefined;
        const toYPct = hasTarget ? Math.max(2, Math.min(98, ((evt.toY as number) / height) * 100)) : undefined;
        const act = evt.action.toLowerCase();
        const kind: ActiveRipple['kind'] = act.includes('scroll')
          ? 'scroll'
          : act.includes('drag') || act.includes('click_and_move')
            ? 'drag'
            : act.includes('click')
              ? 'click'
              : act.includes('move')
                ? 'move'
                : 'note';
        setRipple({
          id: evt.id,
          xPct,
          yPct,
          toXPct,
          toYPct,
          label: evt.summary,
          kind,
        });
        if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
        rippleTimerRef.current = window.setTimeout(() => {
          setRipple((prev) => (prev?.id === evt.id ? null : prev));
        }, 2200);
      }
    },
    [],
  );

  const mergeEvents = useCallback(
    (incoming: UipcActionEvent[], dims: { width: number; height: number } | null, notify: boolean) => {
      if (!incoming.length) return;
      const fresh = incoming.filter((e) => e.seq > lastSeqRef.current);
      if (!fresh.length) return;
      fresh.sort((a, b) => a.seq - b.seq);
      lastSeqRef.current = fresh[fresh.length - 1].seq;
      setEvents((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const next = [...prev];
        for (const item of fresh) {
          if (!seen.has(item.id)) next.push(item);
        }
        return next.slice(-120);
      });
      if (notify) {
        showLiveOverlay(fresh[fresh.length - 1], dims);
      }
    },
    [showLiveOverlay],
  );

  const fetchSession = useCallback(
    async (incremental = false) => {
      try {
        const afterParam = incremental && lastSeqRef.current > 0 ? `&after=${lastSeqRef.current}` : '';
        const resp = await fetch(
          `/api/uipc/${encodeURIComponent(sessionId)}?t=${encodeToken}${afterParam}`,
          { cache: 'no-store' },
        );
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          expired?: boolean;
          error?: string;
          session?: UipcSessionPublic;
          links?: UipcLinks;
        };
        if (resp.status === 410 || data.expired) {
          setExpired(true);
          setError(data.error || 'This UIPC VM session has closed or expired.');
          setLoading(false);
          return;
        }
        if (!resp.ok || !data.ok || !data.session) {
          if (!incremental) {
            setError(data.error || 'Could not load UIPC VM session.');
            setLoading(false);
          }
          return;
        }
        setSession(data.session);
        if (data.links) setLinks(data.links);
        if (!data.session.stream?.wsUrl || !data.session.stream?.token) {
          setMode((curr) => (curr === 'stream' && !incremental ? 'snapshot' : curr));
        }
        mergeEvents(data.session.events || [], data.session.dimensions, incremental);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (!incremental) {
          setError(err instanceof Error ? err.message : 'Network error loading UIPC VM session.');
          setLoading(false);
        }
      }
    },
    [encodeToken, mergeEvents, sessionId],
  );

  useEffect(() => {
    void fetchSession(false);
  }, [fetchSession]);

  // Real-time SSE stream for live click ripples & action timeline
  useEffect(() => {
    if (!sessionId || !token || expired) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/uipc/${encodeURIComponent(sessionId)}/stream?t=${encodeToken}`);
      es.addEventListener('open', () => setSseConnected(true));
      es.addEventListener('snapshot', (raw) => {
        try {
          const snap = JSON.parse((raw as MessageEvent).data) as UipcSessionPublic;
          setSession((prev) => (prev ? { ...prev, ...snap } : snap));
          mergeEvents(snap.events || [], snap.dimensions, false);
        } catch {
          // Ignore malformed snapshot
        }
      });
      es.addEventListener('action', (raw) => {
        try {
          const payload = JSON.parse((raw as MessageEvent).data) as {
            event: UipcActionEvent;
            activeWindow?: string | null;
            cursor?: { x: number; y: number } | null;
            dimensions?: { width: number; height: number } | null;
            hasScreenshot?: boolean;
            lastScreenshotAt?: string | null;
          };
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  activeWindow:
                    payload.activeWindow !== undefined ? payload.activeWindow : prev.activeWindow,
                  cursor: payload.cursor !== undefined ? payload.cursor : prev.cursor,
                  dimensions: payload.dimensions || prev.dimensions,
                  hasScreenshot: payload.hasScreenshot ?? prev.hasScreenshot,
                  lastScreenshotAt: payload.lastScreenshotAt ?? prev.lastScreenshotAt,
                }
              : prev,
          );
          if (payload.event) {
            mergeEvents([payload.event], payload.dimensions || null, true);
          }
        } catch {
          // Ignore malformed action event
        }
      });
      es.addEventListener('error', () => {
        setSseConnected(false);
      });
    } catch {
      setSseConnected(false);
    }

    return () => {
      es?.close();
      setSseConnected(false);
    };
  }, [encodeToken, expired, mergeEvents, sessionId, token]);

  // Fallback polling for serverless environments where SSE may time out
  useEffect(() => {
    if (expired || !session) return;
    const interval = window.setInterval(() => {
      if (!sseConnected) {
        void fetchSession(true);
      }
    }, 3000);
    return () => window.clearInterval(interval);
  }, [expired, fetchSession, session, sseConnected]);

  // Snapshot auto-refresh when in snapshot mode or stream unavailable
  const usingStream =
    mode === 'stream' && Boolean(session?.stream?.wsUrl && session?.stream?.token);
  useEffect(() => {
    if (usingStream || expired || !session) return;
    const timer = window.setInterval(() => {
      setSnapshotTick((n) => n + 1);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [expired, session, usingStream]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
      if (captionTimerRef.current) window.clearTimeout(captionTimerRef.current);
    };
  }, []);

  const handleRefreshStream = useCallback(
    async (targetViewOnly?: boolean) => {
      if (refreshingStream) return;
      setRefreshingStream(true);
      try {
        const resp = await fetch(
          `/api/uipc/${encodeURIComponent(sessionId)}/refresh-stream?t=${encodeToken}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              typeof targetViewOnly === 'boolean' ? { viewOnly: targetViewOnly } : {},
            ),
          },
        );
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          stream?: UipcStreamInfo;
          session?: UipcSessionPublic;
        };
        if (resp.ok && data.ok && data.stream) {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  viewOnly: data.stream?.viewOnly ?? prev.viewOnly,
                  stream: data.stream ?? prev.stream,
                }
              : prev,
          );
          setMode('stream');
        }
      } finally {
        setRefreshingStream(false);
      }
    },
    [encodeToken, refreshingStream, sessionId],
  );

  const handleCopyEmbed = useCallback(async () => {
    const text = links?.iframeSnippet || window.location.href;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedEmbed(true);
      window.setTimeout(() => setCopiedEmbed(false), 1800);
    } catch {
      setCopiedEmbed(false);
    }
  }, [links]);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  }, []);

  const reversedEvents = useMemo(() => [...events].reverse(), [events]);
  const screenshotSrc = `/api/uipc/${encodeURIComponent(sessionId)}/screenshot?t=${encodeToken}&fresh=1&ts=${snapshotTick}`;

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[#050505] text-white flex flex-col items-center justify-center gap-3 p-6">
        <div className="w-9 h-9 rounded-xl border border-neutral-800 bg-neutral-950 flex items-center justify-center">
          <MonitorPlay size={18} className="text-white animate-pulse" />
        </div>
        <div className="text-sm font-medium">Connecting to live UIPC VM...</div>
        <div className="text-xs text-neutral-500">Syncing viewport stream and AI action feed</div>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="h-screen w-screen bg-[#050505] text-white flex flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="w-10 h-10 rounded-xl border border-neutral-800 bg-neutral-950 flex items-center justify-center">
          <MonitorPlay size={18} className="text-neutral-400" />
        </div>
        <div className="space-y-1 max-w-sm">
          <h1 className="text-sm font-semibold">
            {expired ? 'UIPC VM Session Closed' : 'Live View Unavailable'}
          </h1>
          <p className="text-xs text-neutral-400">{error || 'Invalid or missing capability link.'}</p>
        </div>
        <div className="flex items-center gap-2">
          {!expired && (
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                void fetchSession(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-700 bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 transition-colors"
            >
              <RefreshCw size={13} />
              Retry
            </button>
          )}
          {!isEmbedded && onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-black text-xs font-medium hover:bg-neutral-200 transition-colors"
            >
              <Home size={13} />
              Open Cortex
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="h-screen w-screen bg-[#050505] text-white flex flex-col overflow-hidden select-none"
    >
      {/* Compact Monochrome Header */}
      <header className="h-11 shrink-0 px-2.5 sm:px-3 border-b border-neutral-800/90 bg-[#0a0a0a] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-white text-black flex items-center justify-center shrink-0">
            <MonitorPlay size={13} strokeWidth={2.2} />
          </div>
          <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold tracking-wide text-emerald-400 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            {sseConnected ? 'LIVE' : 'SYNC'}
          </span>
          <span className="text-xs font-semibold truncate">{session.title}</span>
          {session.activeWindow && (
            <span className="hidden lg:inline-block text-[10px] text-neutral-400 truncate max-w-[200px] border-l border-neutral-800 pl-2">
              {session.activeWindow}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Stream / Snapshot Switch */}
          <div className="flex items-center rounded-md border border-neutral-800 bg-black p-0.5">
            <button
              type="button"
              onClick={() => setMode('stream')}
              disabled={!session.stream?.wsUrl}
              className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                usingStream
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white disabled:opacity-40'
              }`}
              title="Live interactive VNC stream"
            >
              Stream
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('snapshot');
                setSnapshotTick((n) => n + 1);
              }}
              className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                !usingStream ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
              }`}
              title="Lightweight auto-refreshing PNG snapshot"
            >
              Snapshot
            </button>
          </div>

          {/* View Only / Interactive Toggle */}
          <button
            type="button"
            onClick={() => void handleRefreshStream(!session.viewOnly)}
            disabled={refreshingStream}
            className="hidden sm:inline-flex items-center gap-1 h-7 px-2 rounded-md border border-neutral-800 bg-black hover:bg-neutral-900 text-[10px] font-medium text-neutral-300 transition-colors disabled:opacity-50"
            title={session.viewOnly ? 'Switch to interactive control' : 'Switch to view-only'}
          >
            {session.viewOnly ? <Eye size={11} /> : <Hand size={11} />}
            <span>{session.viewOnly ? 'View' : 'Control'}</span>
          </button>

          {/* Activity Timeline Toggle */}
          <button
            type="button"
            onClick={() => setShowTimeline((v) => !v)}
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[10px] font-medium transition-colors ${
              showTimeline
                ? 'border-white bg-white text-black'
                : 'border-neutral-800 bg-black text-neutral-300 hover:bg-neutral-900'
            }`}
            title="Toggle AI action timeline"
          >
            <Activity size={11} />
            <span className="hidden sm:inline">Activity</span>
            {events.length > 0 && (
              <span
                className={`text-[9px] px-1 rounded ${
                  showTimeline ? 'bg-black/15 text-black' : 'bg-neutral-800 text-neutral-300'
                }`}
              >
                {events.length}
              </span>
            )}
          </button>

          {/* Copy Embed Snippet */}
          <button
            type="button"
            onClick={() => void handleCopyEmbed()}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-neutral-800 bg-black hover:bg-neutral-900 text-[10px] font-medium text-neutral-300 transition-colors"
            title="Copy iframe embed snippet"
          >
            {copiedEmbed ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
            <span className="hidden md:inline">{copiedEmbed ? 'Copied' : 'Embed'}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-neutral-800 bg-black hover:bg-neutral-900 text-neutral-300 transition-colors"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>

          {!isEmbedded && onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-neutral-800 bg-black hover:bg-neutral-900 text-neutral-300 transition-colors"
              title="Open Cortex"
            >
              <Home size={12} />
            </button>
          )}
        </div>
      </header>

      {/* Main Content: Live Viewport + Toggleable Action Timeline */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Live VM Viewport */}
        <div className="flex-1 min-w-0 min-h-0 relative bg-black flex items-center justify-center overflow-hidden">
          {usingStream && session.stream ? (
            <div className="w-full h-full">
              <VmLiveStreamCanvas
                wsUrl={session.stream.wsUrl}
                token={session.stream.token}
                externalUrl={session.stream.url}
                expiresAt={session.stream.expiresAt}
                viewOnly={session.viewOnly}
                onRefreshStream={() => void handleRefreshStream()}
              />
            </div>
          ) : (
            <div className="relative w-full h-full flex items-center justify-center bg-[#050505] overflow-hidden">
              {snapshotError ? (
                <div className="flex flex-col items-center gap-2 text-center px-6">
                  <MonitorPlay size={20} className="text-neutral-500 animate-pulse" />
                  <p className="text-xs text-neutral-300">Waiting for VM desktop frame...</p>
                  <p className="text-[10px] text-neutral-500">
                    The VM display is warming up. Auto-retrying every 2.5s.
                  </p>
                </div>
              ) : null}
              <img
                key={snapshotTick}
                src={screenshotSrc}
                alt={`${session.title} live VM screen`}
                onLoad={() => setSnapshotError(false)}
                onError={() => setSnapshotError(true)}
                className={`max-w-full max-h-full object-contain ${snapshotError ? 'hidden' : ''}`}
              />
              <button
                type="button"
                onClick={() => {
                  setSnapshotError(false);
                  setSnapshotTick((n) => n + 1);
                }}
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-black/75 border border-neutral-700 text-[10px] text-neutral-200 hover:bg-black backdrop-blur-sm"
              >
                <RefreshCw size={10} />
                Refresh frame
              </button>
            </div>
          )}

          {/* Live AI Action Overlay (Click Ripple, Drag Trail, Crosshair, Fading Caption) */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
            {ripple && typeof ripple.toXPct === 'number' && typeof ripple.toYPct === 'number' && (
              <svg
                key={`${ripple.id}-trail`}
                className="absolute inset-0 w-full h-full"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <line
                  x1={ripple.xPct}
                  y1={ripple.yPct}
                  x2={ripple.toXPct}
                  y2={ripple.toYPct}
                  stroke="#34D399"
                  strokeWidth="0.6"
                  strokeDasharray="1.5 1"
                />
              </svg>
            )}
            {ripple && (
              <div
                key={ripple.id}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${ripple.xPct}%`, top: `${ripple.yPct}%` }}
              >
                <div
                  className={`w-10 h-10 rounded-full border-2 animate-ping opacity-80 ${
                    ripple.kind === 'scroll'
                      ? 'border-sky-400'
                      : ripple.kind === 'drag'
                        ? 'border-emerald-400'
                        : 'border-white'
                  }`}
                />
                <div
                  className={`absolute inset-0 m-auto w-3 h-3 rounded-full border border-black shadow-lg ${
                    ripple.kind === 'scroll'
                      ? 'bg-sky-400'
                      : ripple.kind === 'drag'
                        ? 'bg-emerald-400'
                        : 'bg-white'
                  }`}
                />
              </div>
            )}
            {ripple && typeof ripple.toXPct === 'number' && typeof ripple.toYPct === 'number' && (
              <div
                key={`${ripple.id}-end`}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${ripple.toXPct}%`, top: `${ripple.toYPct}%` }}
              >
                <div className="w-8 h-8 rounded-full border-2 border-emerald-400 animate-ping opacity-80" />
                <div className="absolute inset-0 m-auto w-3 h-3 rounded-full border border-black bg-emerald-400 shadow-lg" />
              </div>
            )}

            {latestCaption && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[90%] px-3 py-1.5 rounded-full bg-black/80 border border-white/15 backdrop-blur-md shadow-2xl flex items-center gap-2 text-[11px] text-white">
                <ActionIcon event={latestCaption} />
                <span className="truncate font-medium">{latestCaption.summary}</span>
                {latestCaption.screenChanged && (
                  <span className="shrink-0 text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    Changed
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Toggleable Live Action Timeline */}
        {showTimeline && (
          <aside className="absolute inset-y-0 right-0 z-30 w-72 max-w-[85vw] md:static md:w-72 md:shrink-0 border-l border-neutral-800/90 bg-[#090909]/95 md:bg-[#090909] backdrop-blur-xl flex flex-col min-h-0">
            <div className="h-9 shrink-0 px-3 border-b border-neutral-800/80 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-neutral-200">
                <Activity size={12} className="text-emerald-400" />
                Live AI Actions
              </div>
              <button
                type="button"
                onClick={() => setShowTimeline(false)}
                className="p-1 rounded hover:bg-neutral-800 text-neutral-400 hover:text-white md:hidden"
                aria-label="Close timeline"
              >
                <X size={13} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
              {reversedEvents.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 gap-2">
                  <Sparkles size={16} className="text-neutral-600" />
                  <p className="text-[11px] text-neutral-400">
                    Waiting for AI actions on this VM...
                  </p>
                  <p className="text-[10px] text-neutral-600">
                    Every click, scroll, command, and verification automatically streams here.
                  </p>
                </div>
              ) : (
                reversedEvents.map((evt) => (
                  <div
                    key={evt.id}
                    className="p-2 rounded-lg border border-neutral-800/80 bg-[#0f0f0f] hover:border-neutral-700 transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ActionIcon event={evt} />
                        <span className="text-[10px] font-semibold text-neutral-200 truncate">
                          {evt.action}
                        </span>
                      </div>
                      <span className="text-[9px] text-neutral-500 shrink-0 tabular-nums">
                        {formatTime(evt.timestamp)}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-300 leading-snug break-words">
                      {evt.summary}
                    </p>
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {typeof evt.x === 'number' && typeof evt.y === 'number' && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400 font-mono">
                          ({evt.x}, {evt.y})
                        </span>
                      )}
                      {evt.screenChanged && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                          Changed
                        </span>
                      )}
                      {evt.windowChanged && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300">
                          Window
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {session.clientNotice && (
              <div className="shrink-0 px-3 py-2 border-t border-neutral-800/80 bg-black/50 text-[10px] text-neutral-500 leading-relaxed">
                {session.clientNotice}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

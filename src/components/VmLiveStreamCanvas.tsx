import { useCallback, useEffect, useRef, useState } from 'react';
import RFB from '@novnc/novnc';
import { ExternalLink, Maximize2, Minimize2, MousePointer2, RefreshCw, Terminal } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { VirtualTrackpadOverlay } from './VirtualTrackpadOverlay';

interface VmLiveStreamCanvasProps {
  wsUrl: string;
  token: string;
  externalUrl?: string | null;
  expiresAt?: string | null;
  viewOnly?: boolean;
  onRefreshStream?: () => void;
  onCloseStream?: () => void;
  onLaunchStudioIde?: () => void;
  launchingIde?: boolean;
}

type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export function VmLiveStreamCanvas({
  wsUrl,
  token,
  externalUrl,
  expiresAt,
  viewOnly = false,
  onRefreshStream,
  onCloseStream,
  onLaunchStudioIde,
  launchingIde = false,
}: VmLiveStreamCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RFB | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const { t } = useI18n();
  const [desktopTitle, setDesktopTitle] = useState<string>('Linux VM Desktop');
  const [attempt, setAttempt] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTrackpad, setShowTrackpad] = useState(false);
  const [vmCursor, setVmCursor] = useState<{
    fbX: number;
    fbY: number;
    screenX: number;
    screenY: number;
    active: boolean;
  }>({
    fbX: 640,
    fbY: 400,
    screenX: 0,
    screenY: 0,
    active: false,
  });
  const [fbSize, setFbSize] = useState<{ w: number; h: number }>({ w: 1280, h: 800 });
  const vmCursorRef = useRef(vmCursor);
  vmCursorRef.current = vmCursor;

  type RfbInternal = {
    _rfbConnectionState?: string;
    _canvas?: HTMLCanvasElement;
    _display?: {
      _fbWidth?: number;
      _fbHeight?: number;
      _scale?: number;
      _viewportLoc?: { x: number; y: number; w: number; h: number };
    };
    _sock?: {
      sQpush8?: (val: number) => void;
      sQpush16?: (val: number) => void;
      flush?: () => void;
    };
    _sendMouse?: (x: number, y: number, mask: number) => void;
    sendKey?: (keysym: number, code: string, down?: boolean) => void;
  };

  const getRfbWire = useCallback(
    () => rfbRef.current as unknown as RfbInternal | null,
    [],
  );

  const getCanvas = useCallback((): HTMLCanvasElement | null => {
    const rfb = getRfbWire();
    if (rfb?._canvas) return rfb._canvas;
    return containerRef.current?.querySelector('canvas') ?? null;
  }, [getRfbWire]);

  const getViewportMetrics = useCallback(() => {
    const rfb = getRfbWire();
    const canvas = getCanvas();
    const stage = stageRef.current;
    if (!canvas || !stage) return null;

    const canvasRect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    if (canvasRect.width <= 0 || canvasRect.height <= 0) return null;

    const display = rfb?._display;
    const fbW = display?._fbWidth || canvas.width || 1280;
    const fbH = display?._fbHeight || canvas.height || 800;
    const vpX = display?._viewportLoc?.x ?? 0;
    const vpY = display?._viewportLoc?.y ?? 0;
    const vpW = display?._viewportLoc?.w || fbW;
    const vpH = display?._viewportLoc?.h || fbH;
    const scale = display?._scale || canvasRect.width / vpW;

    return { canvasRect, stageRect, fbW, fbH, vpX, vpY, vpW, vpH, scale };
  }, [getCanvas, getRfbWire]);

  const fbToScreen = useCallback(
    (fbX: number, fbY: number) => {
      const m = getViewportMetrics();
      if (!m) return null;
      const clampedX = Math.max(0, Math.min(m.fbW - 1, Math.round(fbX)));
      const clampedY = Math.max(0, Math.min(m.fbH - 1, Math.round(fbY)));
      const relCanvasX = ((clampedX - m.vpX) / m.vpW) * m.canvasRect.width;
      const relCanvasY = ((clampedY - m.vpY) / m.vpH) * m.canvasRect.height;
      const screenX = m.canvasRect.left - m.stageRect.left + relCanvasX;
      const screenY = m.canvasRect.top - m.stageRect.top + relCanvasY;
      return {
        fbX: clampedX,
        fbY: clampedY,
        screenX,
        screenY,
        fbW: m.fbW,
        fbH: m.fbH,
      };
    },
    [getViewportMetrics],
  );

  const syncCursorOverlay = useCallback(
    (fbX: number, fbY: number, active = true) => {
      const mapped = fbToScreen(fbX, fbY);
      if (!mapped) return;
      setFbSize((prev) =>
        prev.w === mapped.fbW && prev.h === mapped.fbH ? prev : { w: mapped.fbW, h: mapped.fbH },
      );
      setVmCursor({
        fbX: mapped.fbX,
        fbY: mapped.fbY,
        screenX: mapped.screenX,
        screenY: mapped.screenY,
        active,
      });
    },
    [fbToScreen],
  );

  // Re-project white cursor whenever stage/canvas resizes, fullscreen toggles, or trackpad opens/closes
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const refresh = () => {
      const cur = vmCursorRef.current;
      const m = getViewportMetrics();
      if (!m) return;
      setFbSize((prev) =>
        prev.w === m.fbW && prev.h === m.fbH ? prev : { w: m.fbW, h: m.fbH },
      );
      const clampedX = Math.max(0, Math.min(m.fbW - 1, cur.fbX));
      const clampedY = Math.max(0, Math.min(m.fbH - 1, cur.fbY));
      const screenX =
        m.canvasRect.left - m.stageRect.left + ((clampedX - m.vpX) / m.vpW) * m.canvasRect.width;
      const screenY =
        m.canvasRect.top - m.stageRect.top + ((clampedY - m.vpY) / m.vpH) * m.canvasRect.height;
      setVmCursor((prev) => ({ ...prev, fbX: clampedX, fbY: clampedY, screenX, screenY }));
    };

    const ro = new ResizeObserver(refresh);
    ro.observe(stage);
    window.addEventListener('resize', refresh);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', refresh);
    };
  }, [getViewportMetrics, isFullscreen, showTrackpad, status]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const target = containerRef.current;
    if (!target || !wsUrl || !token) return;

    let cancelled = false;
    let reconnectTimer: number | null = null;
    target.innerHTML = '';
    setStatus(attempt > 0 ? 'reconnecting' : 'connecting');
    setErrorDetail(null);

    let rfb: RFB | null = null;
    try {
      // Patch noVNC screen resize & cursor RGBA byte swap to match InstaBox Xvnc output
      class CortexRFB extends RFB {
        constructor(el: HTMLElement, url: string, opts?: ConstructorParameters<typeof RFB>[2]) {
          super(el, url, opts);
          const self = this as unknown as {
            _screen?: HTMLElement;
            _screenSize?: () => { w: number; h: number };
          };
          if (self._screen && typeof self._screenSize === 'function') {
            const screenEl = self._screen;
            self._screenSize = () => {
              const rect = screenEl.getBoundingClientRect();
              return { w: Math.floor(rect.width), h: Math.floor(rect.height) };
            };
          }
        }
      }

      const proto = CortexRFB.prototype as unknown as {
        _handleCursor?: () => unknown;
        _updateCursor?: (pixels: Uint8ClampedArray, ...rest: unknown[]) => unknown;
      };
      if (typeof proto._handleCursor === 'function') {
        const origHandleCursor = proto._handleCursor;
        proto._handleCursor = function patchedHandleCursor(
          this: { _updateCursor?: (pixels: Uint8ClampedArray, ...rest: unknown[]) => unknown },
        ) {
          const origUpdate = this._updateCursor;
          if (typeof origUpdate === 'function') {
            this._updateCursor = (pixels: Uint8ClampedArray, ...rest: unknown[]) => {
              for (let i = 0; i < pixels.length; i += 4) {
                const tmp = pixels[i];
                pixels[i] = pixels[i + 2];
                pixels[i + 2] = tmp;
              }
              return origUpdate.call(this, pixels, ...rest);
            };
          }
          try {
            return origHandleCursor.call(this);
          } finally {
            if (origUpdate) this._updateCursor = origUpdate;
          }
        };
      }

      rfb = new CortexRFB(target, wsUrl, {
        wsProtocols: ['instabox-desktop.v1', `instabox-token.${token}`],
      });
      rfb.viewOnly = viewOnly;
      rfb.focusOnClick = true;
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.showDotCursor = false;
      rfb.background = '#050505';
      rfbRef.current = rfb;

      const onConnect = () => {
        if (cancelled) return;
        setStatus('connected');
        setErrorDetail(null);
        // Seed framebuffer size and center cursor on the actual rendered canvas
        window.requestAnimationFrame(() => {
          if (cancelled) return;
          const m = getViewportMetrics();
          if (m) {
            setFbSize({ w: m.fbW, h: m.fbH });
            syncCursorOverlay(Math.round(m.fbW / 2), Math.round(m.fbH / 2), false);
          }
        });
      };

      const onDisconnect = (ev: Event) => {
        if (cancelled) return;
        const detail = (ev as CustomEvent<{ clean?: boolean }>).detail;
        if (detail?.clean) {
          setStatus('disconnected');
        } else if (attempt < 4) {
          setStatus('reconnecting');
          reconnectTimer = window.setTimeout(() => {
            if (!cancelled) setAttempt((a) => a + 1);
          }, 1500);
        } else {
          setStatus('error');
          setErrorDetail('Live desktop WebSocket disconnected. Click Reconnect or refresh stream token.');
        }
      };

      const onDesktopName = (ev: Event) => {
        const detail = (ev as CustomEvent<{ name?: string }>).detail;
        if (detail?.name) setDesktopTitle(detail.name);
      };

      rfb.addEventListener('connect', onConnect);
      rfb.addEventListener('disconnect', onDisconnect);
      rfb.addEventListener('desktopname', onDesktopName);

      // Fallback timer: if still connecting after 5 seconds, attempt soft reconnect or refresh stream
      const connTimer = window.setTimeout(() => {
        if (!cancelled && rfbRef.current === rfb && status === 'connecting') {
          setAttempt((a) => a + 1);
        }
      }, 5000);

      return () => {
        window.clearTimeout(connTimer);
        cancelled = true;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        try {
          rfb?.disconnect();
        } catch {
          // Ignore
        }
        if (rfbRef.current === rfb) rfbRef.current = null;
      };
    } catch (err) {
      setStatus('error');
      setErrorDetail(err instanceof Error ? err.message : 'Failed to initialize live VM viewer.');
    }
  }, [wsUrl, token, viewOnly, attempt]);

  const toggleFullscreen = () => {
    const el = wrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  };

  const sendFbPointer = useCallback(
    (fbX: number, fbY: number, mask: number) => {
      const rfb = getRfbWire();
      if (!rfb || rfb._rfbConnectionState !== 'connected' || viewOnly) return;
      const m = getViewportMetrics();
      const maxW = m ? m.fbW : fbSize.w;
      const maxH = m ? m.fbH : fbSize.h;
      const clampedX = Math.max(0, Math.min(maxW - 1, Math.round(fbX)));
      const clampedY = Math.max(0, Math.min(maxH - 1, Math.round(fbY)));

      // Send exact RFB PointerEvent (msg type 5) in raw framebuffer pixels so
      // zero scale/letterbox/rounding error can ever occur.
      const sock = rfb._sock;
      if (
        sock &&
        typeof sock.sQpush8 === 'function' &&
        typeof sock.sQpush16 === 'function' &&
        typeof sock.flush === 'function'
      ) {
        sock.sQpush8(5);
        sock.sQpush8(mask & 0x7f);
        sock.sQpush16(clampedX);
        sock.sQpush16(clampedY);
        sock.flush();
        return;
      }

      // Fallback: invert noVNC's display.absX(cssX) = cssX / scale + vpX
      if (m) {
        const cssX = (clampedX - m.vpX) * m.scale;
        const cssY = (clampedY - m.vpY) * m.scale;
        rfb._sendMouse?.(cssX, cssY, mask);
      } else {
        rfb._sendMouse?.(clampedX, clampedY, mask);
      }
    },
    [fbSize.h, fbSize.w, getRfbWire, getViewportMetrics, viewOnly],
  );

  const updateCursorFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const m = getViewportMetrics();
      if (!m) return;
      // Map pointer strictly against the REAL rendered <canvas> rect (excluding letterbox bars)
      const relX = clientX - m.canvasRect.left;
      const relY = clientY - m.canvasRect.top;
      const fbX = Math.max(
        0,
        Math.min(m.fbW - 1, Math.round(m.vpX + (relX / m.canvasRect.width) * m.vpW)),
      );
      const fbY = Math.max(
        0,
        Math.min(m.fbH - 1, Math.round(m.vpY + (relY / m.canvasRect.height) * m.vpH)),
      );
      syncCursorOverlay(fbX, fbY, true);
    },
    [getViewportMetrics, syncCursorOverlay],
  );

  const handlePadMove = (x: number, y: number) => {
    syncCursorOverlay(x, y, true);
    sendFbPointer(x, y, 0);
  };

  const handlePadClick = (x: number, y: number, button: 1 | 2 | 4, doubleClick = false) => {
    syncCursorOverlay(x, y, true);
    sendFbPointer(x, y, button);
    window.setTimeout(() => sendFbPointer(x, y, 0), 40);
    if (doubleClick) {
      window.setTimeout(() => {
        sendFbPointer(x, y, button);
        window.setTimeout(() => sendFbPointer(x, y, 0), 40);
      }, 110);
    }
  };

  const handlePadScroll = (x: number, y: number, deltaY: number) => {
    syncCursorOverlay(x, y, true);
    // RFB button mask: 8 = wheel up, 16 = wheel down
    const mask = deltaY < 0 ? 8 : 16;
    sendFbPointer(x, y, mask);
    window.setTimeout(() => sendFbPointer(x, y, 0), 30);
  };

  const handlePadKey = (
    keysym: number,
    code: string,
    mods?: { ctrl?: boolean; alt?: boolean; shift?: boolean },
  ) => {
    const rfb = getRfbWire();
    if (!rfb?.sendKey) return;
    if (mods?.ctrl) rfb.sendKey(0xffe3, 'ControlLeft', true);
    if (mods?.alt) rfb.sendKey(0xffe9, 'AltLeft', true);
    if (mods?.shift) rfb.sendKey(0xffe1, 'ShiftLeft', true);
    rfb.sendKey(keysym, code, true);
    rfb.sendKey(keysym, code, false);
    if (mods?.shift) rfb.sendKey(0xffe1, 'ShiftLeft', false);
    if (mods?.alt) rfb.sendKey(0xffe9, 'AltLeft', false);
    if (mods?.ctrl) rfb.sendKey(0xffe3, 'ControlLeft', false);
  };

  return (
    <div
      ref={wrapperRef}
      className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#050505] overflow-hidden flex flex-col"
    >
      {/* Live Stream Header Bar */}
      <div className="px-3 py-2 border-b border-neutral-800 bg-[#0d0d0d] flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2 text-neutral-200 font-mono">
          <span
            className={`w-2 h-2 rounded-full ${
              status === 'connected'
                ? 'bg-emerald-400'
                : status === 'connecting' || status === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-red-400'
            }`}
          />
          <span className="font-medium text-white">{desktopTitle}</span>
          <span className="text-neutral-500">
            {status === 'connected'
              ? 'LIVE STREAM'
              : status === 'connecting'
                ? 'Connecting...'
                : status === 'reconnecting'
                  ? 'Reconnecting...'
                  : 'Disconnected'}
          </span>
          {expiresAt && (
            <span className="hidden md:inline text-[11px] text-neutral-500">
              · expires {new Date(expiresAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onLaunchStudioIde && (
            <button
              type="button"
              disabled={launchingIde}
              onClick={onLaunchStudioIde}
              className="h-7 px-2.5 rounded bg-white text-black text-[11px] font-medium hover:bg-neutral-200 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
            >
              <Terminal size={12} />
              {launchingIde ? 'Launching IDE...' : 'Open Cortex Studio IDE'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowTrackpad((v) => !v)}
            className={`h-7 px-2 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
              showTrackpad
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-neutral-700 text-neutral-200 hover:border-neutral-500'
            }`}
          >
            <MousePointer2 size={11} />
            {showTrackpad ? t('trackpad.hide') : t('trackpad.show')}
          </button>
          <button
            type="button"
            onClick={() => rfbRef.current?.sendCtrlAltDel()}
            disabled={status !== 'connected'}
            className="h-7 px-2 rounded border border-neutral-700 text-neutral-200 hover:border-neutral-500 disabled:opacity-40 text-[11px] font-mono cursor-pointer"
          >
            Ctrl+Alt+Del
          </button>
          <button
            type="button"
            onClick={() => {
              if (onRefreshStream && (status === 'error' || status === 'disconnected')) {
                onRefreshStream();
              } else {
                setAttempt((a) => a + 1);
              }
            }}
            className="h-7 px-2 rounded border border-neutral-700 text-neutral-200 hover:border-neutral-500 text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw size={11} />
            Reconnect
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="h-7 px-2 rounded border border-neutral-700 text-neutral-200 hover:border-neutral-500 text-[11px] flex items-center gap-1 cursor-pointer"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          {externalUrl && (
            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-7 px-2 rounded border border-neutral-700 text-neutral-200 hover:border-neutral-500 text-[11px] flex items-center gap-1"
            >
              <ExternalLink size={11} />
              Pop Out
            </a>
          )}
          {onCloseStream && (
            <button
              type="button"
              onClick={onCloseStream}
              className="h-7 px-2 rounded border border-neutral-700 text-neutral-400 hover:text-white text-[11px] cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Interactive noVNC Canvas Stage */}
      <div
        ref={stageRef}
        className={`relative w-full bg-[#050505] overflow-hidden ${
          status === 'connected' ? 'vm-stage-cursor-none' : ''
        } ${isFullscreen ? 'flex-1 h-full' : 'h-[360px] sm:h-[540px]'}`}
        onPointerEnter={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
        }}
        onPointerDown={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && !showTrackpad) {
            setVmCursor((prev) => ({ ...prev, active: false }));
          }
        }}
        onClick={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
          rfbRef.current?.focus();
        }}
      >
        <div ref={containerRef} className="w-full h-full" />

        {/* Strictly clamped pure-white VM pointer with tip anchored at exact (0,0) framebuffer pixel */}
        {status === 'connected' && (vmCursor.active || showTrackpad) && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-20 will-change-transform"
            style={{
              left: `${vmCursor.screenX}px`,
              top: `${vmCursor.screenY}px`,
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              style={{
                display: 'block',
                overflow: 'visible',
                filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.9))',
              }}
            >
              <path
                d="M0 0L14.5 7.6L7.6 9.3L5.1 16L0 0Z"
                fill="#FFFFFF"
                stroke="#0A0A0A"
                strokeWidth="1.3"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}

        {status !== 'connected' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-center px-6">
            <div className="text-[13px] font-medium text-white">
              {status === 'connecting' && 'Connecting live VM desktop stream...'}
              {status === 'reconnecting' && 'Reconnecting to VM desktop display...'}
              {(status === 'disconnected' || status === 'error') &&
                (errorDetail || 'Desktop stream disconnected.')}
            </div>
            {(status === 'disconnected' || status === 'error') && onRefreshStream && (
              <button
                type="button"
                onClick={onRefreshStream}
                className="pointer-events-auto mt-1 h-8 px-3 rounded-md bg-white text-black text-[12px] font-medium hover:bg-neutral-200 cursor-pointer"
              >
                Refresh Live Stream
              </button>
            )}
          </div>
        )}
      </div>

      <VirtualTrackpadOverlay
        visible={showTrackpad}
        onClose={() => setShowTrackpad(false)}
        width={fbSize.w}
        height={fbSize.h}
        cursor={{ x: vmCursor.fbX, y: vmCursor.fbY }}
        onMove={handlePadMove}
        onClick={handlePadClick}
        onScroll={handlePadScroll}
        onKey={handlePadKey}
      />
    </div>
  );
}

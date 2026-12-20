import { useEffect, useRef, useState } from 'react';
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
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const rfbRef = useRef<RFB | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const { t } = useI18n();
  const [desktopTitle, setDesktopTitle] = useState<string>('Linux VM Desktop');
  const [attempt, setAttempt] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTrackpad, setShowTrackpad] = useState(false);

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
      rfb.showDotCursor = true;
      rfb.background = '#050505';
      rfbRef.current = rfb;

      const onConnect = () => {
        if (cancelled) return;
        setStatus('connected');
        setErrorDetail(null);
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

  const getRfbWire = () =>
    rfbRef.current as unknown as {
      _rfbConnectionState?: string;
      _sock?: { send?: (data: number[]) => void };
      _sendMouse?: (x: number, y: number, mask: number) => void;
      sendKey?: (keysym: number, code: string, down?: boolean) => void;
    } | null;

  const handlePadMove = (x: number, y: number) => {
    const rfb = getRfbWire();
    rfb?._sendMouse?.(x, y, 0);
  };

  const handlePadClick = (x: number, y: number, button: 1 | 2 | 4, doubleClick = false) => {
    const rfb = getRfbWire();
    if (!rfb?._sendMouse) return;
    rfb._sendMouse(x, y, button);
    window.setTimeout(() => rfb._sendMouse?.(x, y, 0), 40);
    if (doubleClick) {
      window.setTimeout(() => {
        rfb._sendMouse?.(x, y, button);
        window.setTimeout(() => rfb._sendMouse?.(x, y, 0), 40);
      }, 110);
    }
  };

  const handlePadScroll = (x: number, y: number, deltaY: number) => {
    const rfb = getRfbWire();
    if (!rfb?._sendMouse) return;
    // RFB button mask: 8 = wheel up, 16 = wheel down
    const mask = deltaY < 0 ? 8 : 16;
    rfb._sendMouse(x, y, mask);
    window.setTimeout(() => rfb._sendMouse?.(x, y, 0), 30);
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
        className={`relative w-full bg-[#050505] ${
          isFullscreen ? 'flex-1 h-full' : 'h-[420px] sm:h-[540px]'
        }`}
        onClick={() => rfbRef.current?.focus()}
      >
        <div ref={containerRef} className="w-full h-full" />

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
        onMove={handlePadMove}
        onClick={handlePadClick}
        onScroll={handlePadScroll}
        onKey={handlePadKey}
      />
    </div>
  );
}

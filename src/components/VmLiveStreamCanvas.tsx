import { useCallback, useEffect, useRef, useState } from 'react';
import RFB from '@novnc/novnc';
import {
  ExternalLink,
  Keyboard,
  Maximize2,
  Minimize2,
  MousePointer2,
  RefreshCw,
  Terminal,
} from 'lucide-react';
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
  const [showTrackpad, setShowTrackpad] = useState(() =>
    typeof window !== 'undefined' ? Boolean(window.matchMedia?.('(pointer: coarse)').matches) : false,
  );
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [isTextCursor, setIsTextCursor] = useState(false);
  const mobileInputRef = useRef<HTMLTextAreaElement | null>(null);
  const isTextCursorRef = useRef(false);
  const composingRef = useRef(false);
  const pendingKeyboardOpenRef = useRef(0);
  const SENTINEL = '\u200B';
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
  const [dragHolding, setDragHolding] = useState(false);
  const dragHoldRef = useRef(false);
  const vmCursorRef = useRef(vmCursor);
  vmCursorRef.current = vmCursor;
  const clickTimersRef = useRef<number[]>([]);
  const directTouchRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    fbX: number;
    fbY: number;
    time: number;
    moved: boolean;
    longPressed: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastDirectTouchAtRef = useRef<number>(0);

  type RfbInternal = {
    _rfbConnectionState?: string;
    _mouseButtonMask?: number;
    _mousePos?: { x: number; y: number };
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
        _updateCursor?: (
          pixels: Uint8ClampedArray | Uint8Array,
          hotx: number,
          hoty: number,
          w: number,
          h: number,
        ) => unknown;
      };
      if (typeof proto._handleCursor === 'function') {
        const origHandleCursor = proto._handleCursor;
        proto._handleCursor = function patchedHandleCursor(
          this: {
            _updateCursor?: (
              pixels: Uint8ClampedArray | Uint8Array,
              hotx: number,
              hoty: number,
              w: number,
              h: number,
            ) => unknown;
          },
        ) {
          const origUpdate = this._updateCursor;
          if (typeof origUpdate === 'function') {
            this._updateCursor = (
              pixels: Uint8ClampedArray | Uint8Array,
              hotx: number,
              hoty: number,
              w: number,
              h: number,
            ) => {
              for (let i = 0; i < pixels.length; i += 4) {
                const tmp = pixels[i];
                pixels[i] = pixels[i + 2];
                pixels[i + 2] = tmp;
              }
              // Detect X11 I-beam ("xterm") text cursor shape by scanning visible alpha bounds
              if (w > 0 && h > 0 && pixels.length >= w * h * 4) {
                let minX = w;
                let maxX = -1;
                let minY = h;
                let maxY = -1;
                for (let py = 0; py < h; py++) {
                  for (let px = 0; px < w; px++) {
                    const alpha = pixels[(py * w + px) * 4 + 3];
                    if (alpha > 96) {
                      if (px < minX) minX = px;
                      if (px > maxX) maxX = px;
                      if (py < minY) minY = py;
                      if (py > maxY) maxY = py;
                    }
                  }
                }
                const bw = maxX >= minX ? maxX - minX + 1 : 0;
                const bh = maxY >= minY ? maxY - minY + 1 : 0;
                const relHotY = bh > 0 ? (hoty - minY) / bh : 0;
                const looksLikeIBeam =
                  bh >= 10 && bw >= 2 && bw <= 16 && bw <= bh * 0.72 && relHotY >= 0.15 && relHotY <= 0.85;
                isTextCursorRef.current = looksLikeIBeam;
                setIsTextCursor(looksLikeIBeam);
                // If user just tapped a text field and X11 updated the cursor shape right after, pop keyboard
                if (looksLikeIBeam && Date.now() < pendingKeyboardOpenRef.current) {
                  pendingKeyboardOpenRef.current = 0;
                  mobileInputRef.current?.focus({ preventScroll: true });
                }
              }
              return origUpdate.call(this, pixels, hotx, hoty, w, h);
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
        // Clear any previously stuck X11 mouse button or modifier keys upon joining the stream
        window.requestAnimationFrame(() => {
          if (cancelled) return;
          const wire = getRfbWire();
          const m = getViewportMetrics();
          const initX = m ? Math.round(m.fbW / 2) : 640;
          const initY = m ? Math.round(m.fbH / 2) : 400;
          if (wire) {
            wire._mouseButtonMask = 0;
            if (wire._sock?.sQpush8 && wire._sock?.sQpush16 && wire._sock?.flush) {
              wire._sock.sQpush8(5);
              wire._sock.sQpush8(0);
              wire._sock.sQpush16(initX);
              wire._sock.sQpush16(initY);
              wire._sock.flush();
            }
            if (wire.sendKey) {
              wire.sendKey(0xffe3, 'ControlLeft', false);
              wire.sendKey(0xffe4, 'ControlRight', false);
              wire.sendKey(0xffe9, 'AltLeft', false);
              wire.sendKey(0xffea, 'AltRight', false);
              wire.sendKey(0xffe1, 'ShiftLeft', false);
              wire.sendKey(0xffe2, 'ShiftRight', false);
              wire.sendKey(0xffeb, 'MetaLeft', false);
            }
          }
          if (m) {
            setFbSize({ w: m.fbW, h: m.fbH });
            syncCursorOverlay(initX, initY, false);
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
      const cleanMask = mask & 0x7f;

      // Keep noVNC's internal button/position state strictly synced so mouse moves
      // never re-send a stale/stuck button-down mask to X11.
      rfb._mouseButtonMask = cleanMask;
      if (m) {
        rfb._mousePos = {
          x: (clampedX - m.vpX) * m.scale,
          y: (clampedY - m.vpY) * m.scale,
        };
      }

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
        sock.sQpush8(cleanMask);
        sock.sQpush16(clampedX);
        sock.sQpush16(clampedY);
        sock.flush();
        return;
      }

      // Fallback: invert noVNC's display.absX(cssX) = cssX / scale + vpX
      if (m) {
        const cssX = (clampedX - m.vpX) * m.scale;
        const cssY = (clampedY - m.vpY) * m.scale;
        rfb._sendMouse?.(cssX, cssY, cleanMask);
      } else {
        rfb._sendMouse?.(clampedX, clampedY, cleanMask);
      }
    },
    [fbSize.h, fbSize.w, getRfbWire, getViewportMetrics, viewOnly],
  );

  const clientToFb = useCallback(
    (clientX: number, clientY: number) => {
      const m = getViewportMetrics();
      if (!m) return null;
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
      return { fbX, fbY };
    },
    [getViewportMetrics],
  );

  const releaseAllPointerAndMods = useCallback(() => {
    for (const id of clickTimersRef.current) window.clearTimeout(id);
    clickTimersRef.current = [];
    if (dragHoldRef.current) {
      dragHoldRef.current = false;
      setDragHolding(false);
    }
    const cur = vmCursorRef.current;
    sendFbPointer(cur.fbX, cur.fbY, 0);
    const rfb = getRfbWire();
    if (rfb?.sendKey) {
      rfb.sendKey(0xffe3, 'ControlLeft', false);
      rfb.sendKey(0xffe4, 'ControlRight', false);
      rfb.sendKey(0xffe9, 'AltLeft', false);
      rfb.sendKey(0xffea, 'AltRight', false);
      rfb.sendKey(0xffe1, 'ShiftLeft', false);
      rfb.sendKey(0xffe2, 'ShiftRight', false);
      rfb.sendKey(0xffeb, 'MetaLeft', false);
    }
  }, [getRfbWire, sendFbPointer]);

  useEffect(() => {
    const onBlur = () => {
      if (status === 'connected') releaseAllPointerAndMods();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden' && status === 'connected') {
        releaseAllPointerAndMods();
      }
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      for (const id of clickTimersRef.current) window.clearTimeout(id);
      clickTimersRef.current = [];
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };
  }, [releaseAllPointerAndMods, status]);

  const updateCursorFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const pt = clientToFb(clientX, clientY);
      if (!pt) return;
      syncCursorOverlay(pt.fbX, pt.fbY, true);
    },
    [clientToFb, syncCursorOverlay],
  );

  const handlePadMove = (x: number, y: number) => {
    syncCursorOverlay(x, y, true);
    sendFbPointer(x, y, dragHoldRef.current ? 1 : 0);
  };

  const handleDragChange = (active: boolean, x: number, y: number) => {
    dragHoldRef.current = active;
    setDragHolding(active);
    syncCursorOverlay(x, y, true);
    if (active) {
      sendFbPointer(x, y, 0);
      const t = window.setTimeout(() => sendFbPointer(x, y, 1), 16);
      clickTimersRef.current.push(t);
    } else {
      sendFbPointer(x, y, 0);
    }
  };

  const handlePadClick = useCallback(
    (x: number, y: number, button: 1 | 2 | 4, doubleClick = false) => {
      if (dragHoldRef.current) {
        dragHoldRef.current = false;
        setDragHolding(false);
      }
      syncCursorOverlay(x, y, true);
      // Always emit a clean hover/move (mask=0) before pressing down so X11/Chromium
      // fires pointerover/mouseenter/mousedown on the exact target (e.g. Google Next / account rows).
      sendFbPointer(x, y, 0);
      const tDown = window.setTimeout(() => sendFbPointer(x, y, button), 16);
      const tUp = window.setTimeout(() => sendFbPointer(x, y, 0), 92);
      clickTimersRef.current.push(tDown, tUp);
      if (doubleClick) {
        const tDown2 = window.setTimeout(() => sendFbPointer(x, y, button), 165);
        const tUp2 = window.setTimeout(() => sendFbPointer(x, y, 0), 235);
        clickTimersRef.current.push(tDown2, tUp2);
      }
    },
    [sendFbPointer, syncCursorOverlay],
  );

  const handlePadScroll = (x: number, y: number, deltaY: number, deltaX = 0) => {
    syncCursorOverlay(x, y, true);
    // RFB button masks: 8 = wheel up, 16 = wheel down, 32 = wheel left, 64 = wheel right
    // Send synchronous press+release pairs (identical to noVNC _handleWheel) so rapid swipes never drop or stick
    const vSteps = Math.min(4, Math.max(0, Math.round(Math.abs(deltaY))));
    if (vSteps > 0) {
      const vMask = deltaY < 0 ? 8 : 16;
      for (let i = 0; i < vSteps; i++) {
        sendFbPointer(x, y, vMask);
        sendFbPointer(x, y, 0);
      }
    }
    const hSteps = Math.min(3, Math.max(0, Math.round(Math.abs(deltaX))));
    if (hSteps > 0) {
      const hMask = deltaX < 0 ? 32 : 64;
      for (let i = 0; i < hSteps; i++) {
        sendFbPointer(x, y, hMask);
        sendFbPointer(x, y, 0);
      }
    }
  };

  const focusMobileKeyboard = useCallback(() => {
    const input = mobileInputRef.current;
    if (!input) return;
    input.value = SENTINEL;
    input.setSelectionRange(SENTINEL.length, SENTINEL.length);
    input.focus({ preventScroll: true });
    setKeyboardOpen(true);
  }, []);

  const toggleMobileKeyboard = useCallback(() => {
    const input = mobileInputRef.current;
    if (!input) return;
    if (keyboardOpen) {
      input.blur();
      setKeyboardOpen(false);
    } else {
      focusMobileKeyboard();
    }
  }, [focusMobileKeyboard, keyboardOpen]);

  const sendUnicodeChar = useCallback(
    (ch: string) => {
      const rfb = getRfbWire();
      if (!rfb?.sendKey) return;
      if (ch === '\n' || ch === '\r') {
        rfb.sendKey(0xff0d, 'Enter');
        return;
      }
      if (ch === '\t') {
        rfb.sendKey(0xff09, 'Tab');
        return;
      }
      const codePoint = ch.codePointAt(0);
      if (codePoint === undefined) return;
      const keysym =
        codePoint >= 0x20 && codePoint <= 0xff ? codePoint : 0x01000000 + codePoint;
      const code = ch === ' ' ? 'Space' : '';
      rfb.sendKey(keysym, code);
    },
    [getRfbWire],
  );

  const flushMobileInput = useCallback(() => {
    const input = mobileInputRef.current;
    if (!input || composingRef.current) return;
    const val = input.value;
    if (val === SENTINEL) return;

    if (!val.startsWith(SENTINEL)) {
      // Backspace deleted the sentinel (or select-all replaced text)
      const rfb = getRfbWire();
      rfb?.sendKey?.(0xff08, 'Backspace');
      for (const ch of val) {
        sendUnicodeChar(ch);
      }
    } else {
      const added = val.slice(SENTINEL.length);
      for (const ch of added) {
        sendUnicodeChar(ch);
      }
    }

    input.value = SENTINEL;
    try {
      input.setSelectionRange(SENTINEL.length, SENTINEL.length);
    } catch {
      // Ignore if blurred
    }
  }, [getRfbWire, sendUnicodeChar]);

  const handleMobileKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const rfb = getRfbWire();
    if (!rfb?.sendKey) return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      rfb.sendKey(0xff08, 'Backspace');
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      rfb.sendKey(0xff0d, 'Enter');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      rfb.sendKey(0xff09, 'Tab');
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      rfb.sendKey(0xff1b, 'Escape');
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      rfb.sendKey(0xff52, 'ArrowUp');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      rfb.sendKey(0xff54, 'ArrowDown');
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      rfb.sendKey(0xff51, 'ArrowLeft');
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      rfb.sendKey(0xff53, 'ArrowRight');
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      rfb.sendKey(0xffff, 'Delete');
    }
  };

  const maybeOpenMobileKeyboard = useCallback(() => {
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
    if (!isCoarsePointer) return false;
    if (isTextCursorRef.current || keyboardOpen) {
      focusMobileKeyboard();
      return true;
    }
    // Arm fallback: if X11 replies with an I-beam cursor right after the tap, open immediately
    pendingKeyboardOpenRef.current = Date.now() + 500;
    return false;
  }, [focusMobileKeyboard, keyboardOpen]);

  const handleSendText = useCallback(
    (text: string) => {
      if (!text) return;
      for (const ch of Array.from(text)) {
        sendUnicodeChar(ch);
      }
    },
    [sendUnicodeChar],
  );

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
      {/* Mobile Phone Header Bar (< 768px): sleek 46px strip + 44px thumb actions */}
      <div className="flex md:hidden px-2.5 py-1.5 border-b border-neutral-800 bg-[#0d0d0d] items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 font-mono text-[11.5px] text-neutral-200">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              status === 'connected'
                ? 'bg-emerald-400'
                : status === 'connecting' || status === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-red-400'
            }`}
          />
          <span className="font-medium text-white truncate">{desktopTitle}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleMobileKeyboard}
            className={`h-9 min-w-[40px] px-2 rounded border text-[11px] flex items-center justify-center gap-1 cursor-pointer ${
              keyboardOpen
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                : isTextCursor
                  ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                  : 'border-neutral-700 text-neutral-200'
            }`}
            title="Toggle Phone Keyboard"
          >
            <Keyboard size={14} />
          </button>
          <button
            type="button"
            onClick={() => setShowTrackpad((v) => !v)}
            className={`h-9 px-2.5 rounded border text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
              showTrackpad
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-neutral-700 text-neutral-200'
            }`}
          >
            <MousePointer2 size={13} />
            <span>{showTrackpad ? 'Hide' : 'Cockpit'}</span>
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
            className="h-9 min-w-[36px] px-2 rounded border border-neutral-700 text-neutral-200 flex items-center justify-center cursor-pointer"
            title="Reconnect Stream"
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="h-9 min-w-[36px] px-2 rounded border border-neutral-700 text-neutral-200 flex items-center justify-center cursor-pointer"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {/* Computer & Tablet Header Bar (>= 768px) */}
      <div className="hidden md:flex px-3 py-2 border-b border-neutral-800 bg-[#0d0d0d] flex-wrap items-center justify-between gap-2 text-[12px]">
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
            <span className="hidden lg:inline text-[11px] text-neutral-500">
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
            onClick={toggleMobileKeyboard}
            className={`h-7 px-2 rounded border text-[11px] flex items-center gap-1 cursor-pointer ${
              keyboardOpen
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                : isTextCursor
                  ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                  : 'border-neutral-700 text-neutral-200 hover:border-neutral-500'
            }`}
            title="Toggle soft keyboard bridge for VM typing"
          >
            <Keyboard size={12} />
            <span>{keyboardOpen ? 'Hide KB' : 'Keyboard'}</span>
          </button>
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
            onClick={releaseAllPointerAndMods}
            disabled={status !== 'connected'}
            className="h-7 px-2 rounded border border-neutral-700 text-neutral-200 hover:border-neutral-500 disabled:opacity-40 text-[11px] font-mono cursor-pointer"
            title="Release any stuck mouse buttons or Ctrl/Alt/Shift keys in the VM"
          >
            Reset Mouse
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
        className={`relative w-full bg-[#050505] overflow-hidden touch-none ${
          status === 'connected' ? 'vm-stage-cursor-none' : ''
        } ${isFullscreen ? 'flex-1 h-full' : 'h-[42vh] min-h-[240px] max-h-[400px] md:h-[560px] md:max-h-none'}`}
        onContextMenu={(e) => {
          // Keep right-clicks strictly inside the VM (prevent host browser context menu overlay)
          e.preventDefault();
        }}
        onMouseDownCapture={(e) => {
          // Prevent synthesized browser mousedown right after a direct touch tap/long-press
          // from firing a duplicate click or clobbering _mouseButtonMask.
          if (Date.now() - lastDirectTouchAtRef.current < 600) {
            e.stopPropagation();
          }
        }}
        onMouseUpCapture={(e) => {
          if (Date.now() - lastDirectTouchAtRef.current < 600) {
            e.stopPropagation();
          }
        }}
        onPointerEnter={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (status !== 'connected') return;
          updateCursorFromClient(e.clientX, e.clientY);
          const dt = directTouchRef.current;
          if (dt && e.pointerType === 'touch' && e.pointerId === dt.id) {
            if (Math.hypot(e.clientX - dt.startX, e.clientY - dt.startY) > 10) {
              dt.moved = true;
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }
          }
        }}
        onPointerDown={(e) => {
          if (status !== 'connected') return;
          const pt = clientToFb(e.clientX, e.clientY);
          if (!pt) return;
          syncCursorOverlay(pt.fbX, pt.fbY, true);
          if (e.pointerType === 'touch') {
            lastDirectTouchAtRef.current = Date.now();
            if (longPressTimerRef.current !== null) {
              window.clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
            const touchInfo = {
              id: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              fbX: pt.fbX,
              fbY: pt.fbY,
              time: Date.now(),
              moved: false,
              longPressed: false,
            };
            directTouchRef.current = touchInfo;
            // Long-press on touch canvas sends an exact X11 right-click (button mask 4)
            longPressTimerRef.current = window.setTimeout(() => {
              const cur = directTouchRef.current;
              if (cur && cur.id === touchInfo.id && !cur.moved && !cur.longPressed) {
                cur.longPressed = true;
                handlePadClick(cur.fbX, cur.fbY, 4, false);
              }
            }, 480);
          }
        }}
        onPointerUp={(e) => {
          if (status !== 'connected') return;
          if (e.pointerType === 'touch') {
            lastDirectTouchAtRef.current = Date.now();
            if (longPressTimerRef.current !== null) {
              window.clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
            const dt = directTouchRef.current;
            directTouchRef.current = null;
            if (dt && e.pointerId === dt.id && !dt.moved && !dt.longPressed && Date.now() - dt.time < 460) {
              const pt = clientToFb(e.clientX, e.clientY) ?? { fbX: dt.fbX, fbY: dt.fbY };
              // Directly send RFB left click on touch tap because noVNC ignores touch clicks
              // and mobile synthesized mousedown often carries buttons=0.
              handlePadClick(pt.fbX, pt.fbY, 1, false);
              maybeOpenMobileKeyboard();
            }
            return;
          }
          // Desktop mouse fallback release ensures no button stays latched down
          if (e.pointerType === 'mouse' && e.buttons === 0 && !dragHoldRef.current) {
            const wire = getRfbWire();
            if (wire && wire._mouseButtonMask && wire._mouseButtonMask !== 0) {
              const pt = clientToFb(e.clientX, e.clientY);
              if (pt) sendFbPointer(pt.fbX, pt.fbY, 0);
            }
          }
        }}
        onPointerCancel={() => {
          if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          directTouchRef.current = null;
          if (status === 'connected') releaseAllPointerAndMods();
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && !showTrackpad) {
            setVmCursor((prev) => ({ ...prev, active: false }));
          }
        }}
        onClick={(e) => {
          if (status === 'connected') updateCursorFromClient(e.clientX, e.clientY);
          if (Date.now() - lastDirectTouchAtRef.current < 500) {
            return;
          }
          if (!maybeOpenMobileKeyboard()) {
            rfbRef.current?.focus();
          }
        }}
      >
        <div ref={containerRef} className="w-full h-full" />

        {/* Real focusable hidden textarea so mobile soft keyboards open instantly & forward Gboard/IME text */}
        <textarea
          ref={mobileInputRef}
          aria-label="VM keyboard input"
          defaultValue={SENTINEL}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="enter"
          onFocus={() => setKeyboardOpen(true)}
          onBlur={() => setKeyboardOpen(false)}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            flushMobileInput();
          }}
          onInput={() => {
            flushMobileInput();
          }}
          onKeyDown={handleMobileKeyDown}
          className="fixed bottom-0 left-0 w-px h-px opacity-0 pointer-events-none resize-none border-0 p-0 m-0"
          style={{ fontSize: '16px' }}
        />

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
              {dragHolding && (
                <circle
                  cx="0"
                  cy="0"
                  r="6"
                  fill="rgba(52, 211, 153, 0.25)"
                  stroke="#34D399"
                  strokeWidth="1.5"
                />
              )}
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
        onClose={() => {
          if (dragHoldRef.current) {
            handleDragChange(false, vmCursorRef.current.fbX, vmCursorRef.current.fbY);
          }
          setShowTrackpad(false);
        }}
        width={fbSize.w}
        height={fbSize.h}
        cursor={{ x: vmCursor.fbX, y: vmCursor.fbY }}
        keyboardOpen={keyboardOpen}
        isTextCursor={isTextCursor}
        onToggleKeyboard={toggleMobileKeyboard}
        onSendText={handleSendText}
        onCtrlAltDel={() => rfbRef.current?.sendCtrlAltDel()}
        dragging={dragHolding}
        onDragChange={handleDragChange}
        onMove={handlePadMove}
        onClick={(x, y, button, doubleClick) => {
          handlePadClick(x, y, button, doubleClick);
          if (button === 1) {
            maybeOpenMobileKeyboard();
          }
        }}
        onScroll={handlePadScroll}
        onKey={handlePadKey}
      />
    </div>
  );
}

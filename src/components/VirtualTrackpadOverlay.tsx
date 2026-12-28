import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Hand,
  Keyboard,
  Monitor,
  MousePointer2,
  Send,
  X,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';

export interface VirtualTrackpadOverlayProps {
  visible: boolean;
  onClose: () => void;
  /** Target desktop logical framebuffer dimensions (read live from noVNC). */
  width?: number;
  height?: number;
  /** Authoritative framebuffer cursor synced from the VM canvas. */
  cursor?: { x: number; y: number };
  keyboardOpen?: boolean;
  isTextCursor?: boolean;
  onToggleKeyboard?: () => void;
  onSendText?: (text: string) => void;
  onCtrlAltDel?: () => void;
  onMove: (x: number, y: number) => void;
  onClick: (x: number, y: number, button: 1 | 2 | 4, doubleClick?: boolean) => void;
  onDragChange?: (active: boolean, x: number, y: number) => void;
  dragging?: boolean;
  onScroll: (x: number, y: number, deltaY: number, deltaX?: number) => void;
  onKey: (keysym: number, code: string, mods?: { ctrl?: boolean; alt?: boolean; shift?: boolean }) => void;
}

type MobileCockpitPane = 'trackpad' | 'keyboard' | 'vm_use';

const KEYSYMS = {
  Escape: { sym: 0xff1b, code: 'Escape', label: 'Esc' },
  Tab: { sym: 0xff09, code: 'Tab', label: 'Tab' },
  Return: { sym: 0xff0d, code: 'Enter', label: 'Enter' },
  BackSpace: { sym: 0xff08, code: 'Backspace', label: '⌫' },
  Delete: { sym: 0xffff, code: 'Delete', label: 'Del' },
  PageUp: { sym: 0xff55, code: 'PageUp', label: 'PgUp' },
  PageDown: { sym: 0xff56, code: 'PgDn', label: 'PgDn' },
  Home: { sym: 0xff50, code: 'Home', label: 'Home' },
  End: { sym: 0xff57, code: 'End', label: 'End' },
  Super: { sym: 0xffeb, code: 'MetaLeft', label: 'Super' },
  ArrowUp: { sym: 0xff52, code: 'ArrowUp', label: '↑' },
  ArrowDown: { sym: 0xff54, code: 'ArrowDown', label: '↓' },
  ArrowLeft: { sym: 0xff51, code: 'ArrowLeft', label: '←' },
  ArrowRight: { sym: 0xff53, code: 'ArrowRight', label: '→' },
};

export function VirtualTrackpadOverlay({
  visible,
  onClose,
  width = 1280,
  height = 800,
  cursor: controlledCursor,
  keyboardOpen = false,
  isTextCursor = false,
  onToggleKeyboard,
  onSendText,
  onCtrlAltDel,
  onMove,
  onClick,
  onDragChange,
  dragging = false,
  onScroll,
  onKey,
}: VirtualTrackpadOverlayProps) {
  const { t } = useI18n();
  const [mobilePane, setMobilePane] = useState<MobileCockpitPane>('trackpad');
  const [composeText, setComposeText] = useState('');
  const [internalCursor, setInternalCursor] = useState({
    x: Math.round(width / 2),
    y: Math.round(height / 2),
  });
  const cursor = controlledCursor ?? internalCursor;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const floatPosRef = useRef<{ x: number; y: number }>({ x: cursor.x, y: cursor.y });
  const [ctrlOn, setCtrlOn] = useState(false);
  const [altOn, setAltOn] = useState(false);
  const [shiftOn, setShiftOn] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [sensitivity, setSensitivity] = useState(1.6);
  const [internalDragging, setInternalDragging] = useState(false);
  const isDragActive = onDragChange ? dragging : internalDragging;
  const isDragActiveRef = useRef(isDragActive);
  isDragActiveRef.current = isDragActive;

  const lastTouchRef = useRef<{
    x: number;
    y: number;
    time: number;
    moved: boolean;
    canTapDrag: boolean;
    tapDragEngaged: boolean;
  } | null>(null);
  const lastTapTimeRef = useRef<number>(0);
  const tapDragHoldTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const scrollTouchYRef = useRef<number | null>(null);
  const scrollAccumRef = useRef<number>(0);
  const twoFingerRef = useRef<{ x: number; y: number } | null>(null);
  const twoFingerAccumRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const padRef = useRef<HTMLDivElement | null>(null);
  const scrollStripRef = useRef<HTMLDivElement | null>(null);

  const setDragActive = (next: boolean) => {
    if (onDragChange) {
      onDragChange(next, cursorRef.current.x, cursorRef.current.y);
    } else {
      setInternalDragging(next);
    }
  };

  const callbacksRef = useRef({
    onMove,
    onClick,
    onDragChange,
    onScroll,
    sensitivity,
    width,
    height,
    controlledCursor,
  });
  callbacksRef.current = {
    onMove,
    onClick,
    onDragChange,
    onScroll,
    sensitivity,
    width,
    height,
    controlledCursor,
  };

  // Attach native { passive: false } touch listeners so mobile browsers NEVER hijack trackpad drags or scrolls
  useEffect(() => {
    if (!visible || minimized || mobilePane !== 'trackpad') return;
    const padEl = padRef.current;
    const stripEl = scrollStripRef.current;

    const clamp = (x: number, y: number) => ({
      x: Math.max(0, Math.min(callbacksRef.current.width - 1, Math.round(x))),
      y: Math.max(0, Math.min(callbacksRef.current.height - 1, Math.round(y))),
    });

    const clearTapDragTimer = () => {
      if (tapDragHoldTimerRef.current !== null) {
        window.clearTimeout(tapDragHoldTimerRef.current);
        tapDragHoldTimerRef.current = null;
      }
    };

    const fireDragState = (active: boolean) => {
      if (callbacksRef.current.onDragChange) {
        callbacksRef.current.onDragChange(active, cursorRef.current.x, cursorRef.current.y);
      } else {
        setInternalDragging(active);
      }
    };

    const onPadStart = (e: TouchEvent) => {
      e.preventDefault();
      clearTapDragTimer();
      if (e.touches.length === 2) {
        twoFingerRef.current = {
          x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
          y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
        };
        twoFingerAccumRef.current = { x: 0, y: 0 };
        lastTouchRef.current = null;
        return;
      }
      if (e.touches.length === 1) {
        const touch = e.touches[0];
        const canTapDrag = Date.now() - lastTapTimeRef.current < 340 && !isDragActiveRef.current;
        floatPosRef.current = { x: cursorRef.current.x, y: cursorRef.current.y };
        lastTouchRef.current = {
          x: touch.clientX,
          y: touch.clientY,
          time: Date.now(),
          moved: false,
          canTapDrag,
          tapDragEngaged: false,
        };
        if (canTapDrag) {
          tapDragHoldTimerRef.current = window.setTimeout(() => {
            if (lastTouchRef.current && lastTouchRef.current.canTapDrag && !lastTouchRef.current.tapDragEngaged) {
              lastTouchRef.current.tapDragEngaged = true;
              fireDragState(true);
            }
          }, 160);
        }
      }
    };

    const onPadMove = (e: TouchEvent) => {
      e.preventDefault();
      const cb = callbacksRef.current;
      if (e.touches.length === 2) {
        const avgX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const avgY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (twoFingerRef.current) {
          twoFingerAccumRef.current.y += twoFingerRef.current.y - avgY;
          twoFingerAccumRef.current.x += twoFingerRef.current.x - avgX;
          const STEP = 10;
          const vTicks = Math.trunc(twoFingerAccumRef.current.y / STEP);
          const hTicks = Math.trunc(twoFingerAccumRef.current.x / STEP);
          if (vTicks !== 0 || hTicks !== 0) {
            cb.onScroll(cursorRef.current.x, cursorRef.current.y, vTicks, hTicks);
            twoFingerAccumRef.current.y -= vTicks * STEP;
            twoFingerAccumRef.current.x -= hTicks * STEP;
          }
        }
        twoFingerRef.current = { x: avgX, y: avgY };
        return;
      }
      if (e.touches.length === 1 && lastTouchRef.current) {
        const touch = e.touches[0];
        const dx = (touch.clientX - lastTouchRef.current.x) * cb.sensitivity;
        const dy = (touch.clientY - lastTouchRef.current.y) * cb.sensitivity;
        if (Math.abs(dx) > 1.2 || Math.abs(dy) > 1.2) {
          lastTouchRef.current.moved = true;
          if (lastTouchRef.current.canTapDrag && !lastTouchRef.current.tapDragEngaged) {
            clearTapDragTimer();
            lastTouchRef.current.tapDragEngaged = true;
            fireDragState(true);
          }
        }
        lastTouchRef.current.x = touch.clientX;
        lastTouchRef.current.y = touch.clientY;
        const rawX = Math.max(0, Math.min(cb.width - 1, floatPosRef.current.x + dx));
        const rawY = Math.max(0, Math.min(cb.height - 1, floatPosRef.current.y + dy));
        floatPosRef.current = { x: rawX, y: rawY };
        const next = clamp(rawX, rawY);
        cursorRef.current = next;
        if (!cb.controlledCursor) setInternalCursor(next);
        cb.onMove(next.x, next.y);
      }
    };

    const onPadEnd = (e: TouchEvent) => {
      clearTapDragTimer();
      if (e.touches.length < 2) {
        twoFingerRef.current = null;
        twoFingerAccumRef.current = { x: 0, y: 0 };
      }
      const start = lastTouchRef.current;
      lastTouchRef.current = null;
      suppressClickUntilRef.current = Date.now() + 450;
      if (start?.tapDragEngaged) {
        fireDragState(false);
        lastTapTimeRef.current = 0;
        return;
      }
      if (start && !start.moved && Date.now() - start.time < 260) {
        const now = Date.now();
        const isDouble = now - lastTapTimeRef.current < 320;
        lastTapTimeRef.current = now;
        if (isDragActiveRef.current) {
          fireDragState(false);
        } else {
          callbacksRef.current.onClick(cursorRef.current.x, cursorRef.current.y, 1, isDouble);
        }
      }
    };

    const onStripStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      e.preventDefault();
      scrollTouchYRef.current = e.touches[0]?.clientY ?? null;
      scrollAccumRef.current = 0;
    };

    const onStripMove = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      e.preventDefault();
      const y = e.touches[0]?.clientY;
      if (typeof y !== 'number') return;
      if (scrollTouchYRef.current !== null) {
        scrollAccumRef.current += scrollTouchYRef.current - y;
        const STEP = 8;
        const ticks = Math.trunc(scrollAccumRef.current / STEP);
        if (ticks !== 0) {
          callbacksRef.current.onScroll(cursorRef.current.x, cursorRef.current.y, ticks, 0);
          scrollAccumRef.current -= ticks * STEP;
        }
      }
      scrollTouchYRef.current = y;
    };

    const onStripEnd = () => {
      scrollTouchYRef.current = null;
      scrollAccumRef.current = 0;
    };

    if (padEl) {
      padEl.addEventListener('touchstart', onPadStart, { passive: false });
      padEl.addEventListener('touchmove', onPadMove, { passive: false });
      padEl.addEventListener('touchend', onPadEnd, { passive: false });
      padEl.addEventListener('touchcancel', onPadEnd, { passive: false });
    }
    if (stripEl) {
      stripEl.addEventListener('touchstart', onStripStart, { passive: false });
      stripEl.addEventListener('touchmove', onStripMove, { passive: false });
      stripEl.addEventListener('touchend', onStripEnd, { passive: false });
      stripEl.addEventListener('touchcancel', onStripEnd, { passive: false });
    }

    return () => {
      clearTapDragTimer();
      if (padEl) {
        padEl.removeEventListener('touchstart', onPadStart);
        padEl.removeEventListener('touchmove', onPadMove);
        padEl.removeEventListener('touchend', onPadEnd);
        padEl.removeEventListener('touchcancel', onPadEnd);
      }
      if (stripEl) {
        stripEl.removeEventListener('touchstart', onStripStart);
        stripEl.removeEventListener('touchmove', onStripMove);
        stripEl.removeEventListener('touchend', onStripEnd);
        stripEl.removeEventListener('touchcancel', onStripEnd);
      }
    };
  }, [visible, minimized, mobilePane]);

  if (!visible) return null;

  const fireKey = (sym: number, code: string) => {
    onKey(sym, code, { ctrl: ctrlOn, alt: altOn, shift: shiftOn });
    if (ctrlOn) setCtrlOn(false);
    if (altOn) setAltOn(false);
    if (shiftOn) setShiftOn(false);
  };

  const handleSendCompose = (withEnter = false) => {
    const val = composeText;
    if (!val && !withEnter) return;
    if (val && onSendText) {
      onSendText(withEnter ? `${val}\n` : val);
      setComposeText('');
      return;
    }
    if (withEnter) {
      onKey(KEYSYMS.Return.sym, KEYSYMS.Return.code);
    }
  };

  return (
    <div className="border-t border-neutral-800 bg-[#0b0b0d]/95 backdrop-blur-md text-white select-none">
      {/* Compact Header Bar */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-neutral-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <MousePointer2
            size={13}
            className={isDragActive ? 'text-emerald-400 shrink-0' : 'text-sky-400 shrink-0'}
          />
          <span className="text-[11.5px] font-medium truncate md:hidden">Mobile VM Cockpit</span>
          <span className="hidden md:inline text-[11.5px] font-medium truncate">{t('trackpad.title')}</span>
          {isDragActive && (
            <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-[10px] font-mono text-emerald-300 shrink-0">
              {t('trackpad.dragging')}
            </span>
          )}
          <span className="text-[10.5px] font-mono text-neutral-400 tabular-nums">
            {cursor.x},{cursor.y}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleKeyboard && (
            <button
              type="button"
              onClick={onToggleKeyboard}
              className={`h-7 md:h-6 px-2 rounded border text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                keyboardOpen
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                  : isTextCursor
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-neutral-700 text-neutral-300'
              }`}
              title="Open phone keyboard"
            >
              <Keyboard size={11} />
              <span>KB</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSensitivity((s) => (s >= 2.2 ? 1.0 : Number((s + 0.6).toFixed(1))))}
            className="h-7 md:h-6 px-2 rounded border border-neutral-700 text-[10.5px] font-mono text-neutral-300 tabular-nums cursor-pointer"
            title="Cursor speed"
          >
            {sensitivity}x
          </button>
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            className="h-7 w-7 md:h-6 md:w-6 rounded border border-neutral-700 flex items-center justify-center text-neutral-300 cursor-pointer"
            aria-label={minimized ? 'Expand trackpad' : 'Minimize trackpad'}
          >
            {minimized ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (isDragActive) setDragActive(false);
              onClose();
            }}
            className="h-7 w-7 md:h-6 md:w-6 rounded border border-neutral-700 flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer"
            aria-label="Close trackpad"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* PHONE COCKPIT (< 768px): Dedicated TrackPad · Keyboard · VM Use Ergonomic Switcher */}
          <div className="md:hidden p-2.5 space-y-2.5">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg border border-neutral-800 bg-neutral-950">
              {(
                [
                  { id: 'trackpad', label: 'TrackPad', icon: MousePointer2 },
                  { id: 'keyboard', label: 'Keyboard', icon: Keyboard },
                  { id: 'vm_use', label: 'VM Use', icon: Monitor },
                ] as const
              ).map((seg) => {
                const Icon = seg.icon;
                const active = mobilePane === seg.id;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => {
                      setMobilePane(seg.id);
                      if (seg.id === 'keyboard' && !keyboardOpen && onToggleKeyboard) {
                        onToggleKeyboard();
                      }
                    }}
                    className={`min-h-[40px] rounded-md text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-black'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{seg.label}</span>
                  </button>
                );
              })}
            </div>

            {mobilePane === 'trackpad' && (
              <div className="space-y-2">
                <div className="flex gap-2 h-40">
                  <div
                    ref={padRef}
                    className={`relative flex-1 rounded-xl border bg-gradient-to-br from-neutral-900 via-[#121216] to-neutral-950 touch-none flex flex-col items-center justify-center text-center px-4 overflow-hidden transition-colors ${
                      isDragActive ? 'border-emerald-400/80 ring-1 ring-emerald-400/40' : 'border-neutral-700/90'
                    }`}
                    onClick={() => {
                      if (Date.now() < suppressClickUntilRef.current) return;
                      if (isDragActive) {
                        setDragActive(false);
                      } else {
                        onClick(cursorRef.current.x, cursorRef.current.y, 1, false);
                      }
                    }}
                  >
                    <div
                      className={`pointer-events-none absolute rounded-full -translate-x-1/2 -translate-y-1/2 transition-all ${
                        isDragActive
                          ? 'w-3.5 h-3.5 bg-emerald-400/90 ring-4 ring-emerald-400/25 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                          : 'w-2.5 h-2.5 bg-sky-400/85 shadow-[0_0_8px_rgba(56,189,248,0.8)]'
                      }`}
                      style={{
                        left: `${(cursor.x / width) * 100}%`,
                        top: `${(cursor.y / height) * 100}%`,
                      }}
                    />
                    <span className="text-[11px] text-neutral-400 pointer-events-none leading-relaxed">
                      {isDragActive ? t('trackpad.dragging') : t('trackpad.hint')}
                    </span>
                  </div>

                  <div
                    ref={scrollStripRef}
                    className="w-14 shrink-0 rounded-xl border border-neutral-700/90 bg-neutral-900/90 touch-none flex flex-col items-center justify-between py-1.5 text-[10px] text-neutral-300 select-none"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onScroll(cursorRef.current.x, cursorRef.current.y, -3, 0);
                      }}
                      className="w-11 h-10 rounded-lg hover:bg-neutral-800 active:bg-neutral-700 flex items-center justify-center cursor-pointer"
                      aria-label="Scroll up"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <span className="font-medium leading-none text-neutral-400 pointer-events-none">
                      {t('trackpad.scroll')}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onScroll(cursorRef.current.x, cursorRef.current.y, 3, 0);
                      }}
                      className="w-11 h-10 rounded-lg hover:bg-neutral-800 active:bg-neutral-700 flex items-center justify-center cursor-pointer"
                      aria-label="Scroll down"
                    >
                      <ArrowDown size={15} />
                    </button>
                  </div>
                </div>

                {/* Tactile 44px Click & Move Controls */}
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDragActive) setDragActive(false);
                      onClick(cursor.x, cursor.y, 1, false);
                    }}
                    className="min-h-[44px] rounded-lg bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
                  >
                    {t('trackpad.leftClick')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDragActive(!isDragActive)}
                    aria-pressed={isDragActive}
                    className={`min-h-[44px] rounded-lg border text-[11px] font-medium cursor-pointer flex items-center justify-center gap-1 px-1.5 transition-colors ${
                      isDragActive
                        ? 'bg-emerald-500 text-black border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.4)]'
                        : 'bg-neutral-900 active:bg-neutral-800 border-neutral-700 text-white'
                    }`}
                  >
                    <Hand size={12} />
                    <span className="truncate">{t('trackpad.drag')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isDragActive) setDragActive(false);
                      onClick(cursor.x, cursor.y, 1, true);
                    }}
                    className="min-h-[44px] rounded-lg bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
                  >
                    {t('trackpad.doubleClick')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isDragActive) setDragActive(false);
                      onClick(cursor.x, cursor.y, 4, false);
                    }}
                    className="min-h-[44px] rounded-lg bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
                  >
                    {t('trackpad.rightClick')}
                  </button>
                </div>
              </div>
            )}

            {mobilePane === 'keyboard' && (
              <div className="space-y-2">
                {onSendText && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSendCompose(true);
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={composeText}
                      onChange={(e) => setComposeText(e.target.value)}
                      placeholder="Compose line to send to VM..."
                      className="flex-1 min-h-[44px] px-3 rounded-lg bg-neutral-900 border border-neutral-700 text-white placeholder:text-neutral-500 focus:outline-none focus:border-white text-[16px]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendCompose(false)}
                      disabled={!composeText}
                      className="min-h-[44px] px-3 rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-medium text-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
                      title="Type text"
                    >
                      <Send size={13} />
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] px-3 rounded-lg bg-white text-black text-xs font-medium cursor-pointer flex items-center gap-1"
                      title="Type text + Enter"
                    >
                      <CornerDownLeft size={13} />
                    </button>
                  </form>
                )}

                <div className="grid grid-cols-5 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCtrlOn((v) => !v)}
                    className={`min-h-[44px] rounded-lg text-xs font-medium border cursor-pointer ${
                      ctrlOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                    }`}
                  >
                    Ctrl
                  </button>
                  <button
                    type="button"
                    onClick={() => setAltOn((v) => !v)}
                    className={`min-h-[44px] rounded-lg text-xs font-medium border cursor-pointer ${
                      altOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                    }`}
                  >
                    Alt
                  </button>
                  <button
                    type="button"
                    onClick={() => setShiftOn((v) => !v)}
                    className={`min-h-[44px] rounded-lg text-xs font-medium border cursor-pointer ${
                      shiftOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                    }`}
                  >
                    Shift
                  </button>
                  <button
                    type="button"
                    onClick={() => onKey(0x0063, 'KeyC', { ctrl: true })}
                    className="min-h-[44px] rounded-lg text-xs font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 cursor-pointer"
                  >
                    ^C
                  </button>
                  <button
                    type="button"
                    onClick={() => onKey(0x0076, 'KeyV', { ctrl: true })}
                    className="min-h-[44px] rounded-lg text-xs font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 cursor-pointer"
                  >
                    ^V
                  </button>
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  {([KEYSYMS.Escape, KEYSYMS.Tab, KEYSYMS.Return, KEYSYMS.BackSpace, KEYSYMS.Delete] as const).map((k) => (
                    <button
                      key={k.code}
                      type="button"
                      onClick={() => fireKey(k.sym, k.code)}
                      className="min-h-[44px] rounded-lg text-xs font-medium bg-neutral-900 border border-neutral-700 text-neutral-200 active:bg-neutral-800 cursor-pointer"
                    >
                      {k.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => fireKey(KEYSYMS.ArrowLeft.sym, KEYSYMS.ArrowLeft.code)}
                    className="min-h-[44px] rounded-lg bg-neutral-900 border border-neutral-700 flex items-center justify-center cursor-pointer"
                    aria-label="Left arrow"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => fireKey(KEYSYMS.ArrowUp.sym, KEYSYMS.ArrowUp.code)}
                    className="min-h-[44px] rounded-lg bg-neutral-900 border border-neutral-700 flex items-center justify-center cursor-pointer"
                    aria-label="Up arrow"
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => fireKey(KEYSYMS.ArrowDown.sym, KEYSYMS.ArrowDown.code)}
                    className="min-h-[44px] rounded-lg bg-neutral-900 border border-neutral-700 flex items-center justify-center cursor-pointer"
                    aria-label="Down arrow"
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => fireKey(KEYSYMS.ArrowRight.sym, KEYSYMS.ArrowRight.code)}
                    className="min-h-[44px] rounded-lg bg-neutral-900 border border-neutral-700 flex items-center justify-center cursor-pointer"
                    aria-label="Right arrow"
                  >
                    <ArrowRight size={15} />
                  </button>
                </div>

                {onToggleKeyboard && (
                  <button
                    type="button"
                    onClick={onToggleKeyboard}
                    className="w-full min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-medium text-neutral-100 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Keyboard size={14} />
                    <span>{keyboardOpen ? 'Dismiss Soft Keyboard' : 'Open Phone Soft Keyboard'}</span>
                  </button>
                )}
              </div>
            )}

            {mobilePane === 'vm_use' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onScroll(cursorRef.current.x, cursorRef.current.y, -4, 0)}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowUp size={14} /> Scroll Page Up
                  </button>
                  <button
                    type="button"
                    onClick={() => onScroll(cursorRef.current.x, cursorRef.current.y, 4, 0)}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowDown size={14} /> Scroll Page Down
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onKey(KEYSYMS.Tab.sym, KEYSYMS.Tab.code, { alt: true })}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-mono cursor-pointer"
                  >
                    Alt+Tab
                  </button>
                  <button
                    type="button"
                    onClick={() => onKey(0x006c, 'KeyL', { ctrl: true })}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-mono cursor-pointer"
                  >
                    Ctrl+L (URL)
                  </button>
                  <button
                    type="button"
                    onClick={() => fireKey(KEYSYMS.Super.sym, KEYSYMS.Super.code)}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-mono cursor-pointer"
                  >
                    App Menu
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDragActive(!isDragActive)}
                    className={`min-h-[44px] rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      isDragActive
                        ? 'bg-emerald-500 text-black border-emerald-400'
                        : 'bg-neutral-900 border-neutral-700 text-white'
                    }`}
                  >
                    <Hand size={13} />
                    <span>{isDragActive ? 'Release Left Hold' : 'Hold Left Button'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCtrlAltDel?.()}
                    className="min-h-[44px] rounded-lg border border-neutral-700 bg-neutral-900 text-xs font-mono text-neutral-200 cursor-pointer"
                  >
                    Ctrl+Alt+Del
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* DESKTOP & TABLET PRECISION BAR (>= 768px) */}
          <div className="hidden md:block p-2.5 space-y-2">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCtrlOn((v) => !v)}
                className={`h-8 px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                  ctrlOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                }`}
              >
                Ctrl
              </button>
              <button
                type="button"
                onClick={() => setAltOn((v) => !v)}
                className={`h-8 px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                  altOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                }`}
              >
                Alt
              </button>
              <button
                type="button"
                onClick={() => setShiftOn((v) => !v)}
                className={`h-8 px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                  shiftOn ? 'bg-sky-500 text-black border-sky-400' : 'bg-neutral-900 border-neutral-700 text-neutral-200'
                }`}
              >
                Shift
              </button>
              <button
                type="button"
                onClick={() => onKey(0x0063, 'KeyC', { ctrl: true })}
                className="h-8 px-2 rounded-md text-[11px] font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
              >
                ^C
              </button>
              <button
                type="button"
                onClick={() => onKey(0x0076, 'KeyV', { ctrl: true })}
                className="h-8 px-2 rounded-md text-[11px] font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
              >
                ^V
              </button>

              {([KEYSYMS.Escape, KEYSYMS.Tab, KEYSYMS.Return, KEYSYMS.BackSpace, KEYSYMS.PageUp, KEYSYMS.PageDown] as const).map((k) => (
                <button
                  key={k.code}
                  type="button"
                  onClick={() => fireKey(k.sym, k.code)}
                  className="h-8 px-2.5 rounded-md text-[11px] font-medium bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
                >
                  {k.label}
                </button>
              ))}

              <div className="h-5 w-px bg-neutral-800 mx-1 shrink-0" />

              <button
                type="button"
                onClick={() => {
                  if (isDragActive) setDragActive(false);
                  onClick(cursor.x, cursor.y, 1, false);
                }}
                className="h-8 px-2.5 rounded-md bg-neutral-900 border border-neutral-700 text-[11px] font-medium text-white shrink-0 cursor-pointer"
              >
                {t('trackpad.leftClick')}
              </button>
              <button
                type="button"
                onClick={() => setDragActive(!isDragActive)}
                aria-pressed={isDragActive}
                className={`h-8 px-2.5 rounded-md border text-[11px] font-medium shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  isDragActive ? 'bg-emerald-500 text-black border-emerald-400' : 'bg-neutral-900 border-neutral-700 text-white'
                }`}
              >
                <Hand size={11} />
                {t('trackpad.drag')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isDragActive) setDragActive(false);
                  onClick(cursor.x, cursor.y, 4, false);
                }}
                className="h-8 px-2.5 rounded-md bg-neutral-900 border border-neutral-700 text-[11px] font-medium text-white shrink-0 cursor-pointer"
              >
                {t('trackpad.rightClick')}
              </button>
              <button
                type="button"
                onClick={() => onScroll(cursorRef.current.x, cursorRef.current.y, -3, 0)}
                className="h-8 px-2 rounded-md bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
                aria-label="Scroll up"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                onClick={() => onScroll(cursorRef.current.x, cursorRef.current.y, 3, 0)}
                className="h-8 px-2 rounded-md bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
                aria-label="Scroll down"
              >
                <ArrowDown size={13} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

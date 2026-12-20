import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Keyboard,
  MousePointer2,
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
  onMove: (x: number, y: number) => void;
  onClick: (x: number, y: number, button: 1 | 2 | 4, doubleClick?: boolean) => void;
  onScroll: (x: number, y: number, deltaY: number, deltaX?: number) => void;
  onKey: (keysym: number, code: string, mods?: { ctrl?: boolean; alt?: boolean; shift?: boolean }) => void;
}

const KEYSYMS = {
  Escape: { sym: 0xff1b, code: 'Escape', label: 'Esc' },
  Tab: { sym: 0xff09, code: 'Tab', label: 'Tab' },
  Return: { sym: 0xff0d, code: 'Enter', label: 'Enter' },
  BackSpace: { sym: 0xff08, code: 'Backspace', label: '⌫' },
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
  onMove,
  onClick,
  onScroll,
  onKey,
}: VirtualTrackpadOverlayProps) {
  const { t } = useI18n();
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

  const lastTouchRef = useRef<{ x: number; y: number; time: number; moved: boolean } | null>(null);
  const lastTapTimeRef = useRef<number>(0);
  const suppressClickUntilRef = useRef<number>(0);
  const scrollTouchYRef = useRef<number | null>(null);
  const scrollAccumRef = useRef<number>(0);
  const twoFingerRef = useRef<{ x: number; y: number } | null>(null);
  const twoFingerAccumRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const padRef = useRef<HTMLDivElement | null>(null);
  const scrollStripRef = useRef<HTMLDivElement | null>(null);

  const callbacksRef = useRef({ onMove, onClick, onScroll, sensitivity, width, height, controlledCursor });
  callbacksRef.current = { onMove, onClick, onScroll, sensitivity, width, height, controlledCursor };

  // Attach native { passive: false } touch listeners so mobile browsers NEVER hijack trackpad drags or scrolls
  useEffect(() => {
    if (!visible || minimized) return;
    const padEl = padRef.current;
    const stripEl = scrollStripRef.current;

    const clamp = (x: number, y: number) => ({
      x: Math.max(0, Math.min(callbacksRef.current.width - 1, Math.round(x))),
      y: Math.max(0, Math.min(callbacksRef.current.height - 1, Math.round(y))),
    });

    const onPadStart = (e: TouchEvent) => {
      e.preventDefault();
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
        floatPosRef.current = { x: cursorRef.current.x, y: cursorRef.current.y };
        lastTouchRef.current = {
          x: touch.clientX,
          y: touch.clientY,
          time: Date.now(),
          moved: false,
        };
      }
    };

    const onPadMove = (e: TouchEvent) => {
      e.preventDefault();
      const cb = callbacksRef.current;
      if (e.touches.length === 2) {
        const avgX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const avgY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (twoFingerRef.current) {
          // Natural scrolling: finger moves UP => scroll content DOWN (positive wheel down)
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
      if (e.touches.length < 2) {
        twoFingerRef.current = null;
        twoFingerAccumRef.current = { x: 0, y: 0 };
      }
      const start = lastTouchRef.current;
      lastTouchRef.current = null;
      suppressClickUntilRef.current = Date.now() + 450;
      if (start && !start.moved && Date.now() - start.time < 260) {
        const now = Date.now();
        const isDouble = now - lastTapTimeRef.current < 320;
        lastTapTimeRef.current = now;
        callbacksRef.current.onClick(cursorRef.current.x, cursorRef.current.y, 1, isDouble);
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
        // Finger swipes UP => dy > 0 => wheel down (scroll page down)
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
  }, [visible, minimized]);

  if (!visible) return null;

  const fireKey = (sym: number, code: string) => {
    onKey(sym, code, { ctrl: ctrlOn, alt: altOn, shift: shiftOn });
    if (ctrlOn) setCtrlOn(false);
    if (altOn) setAltOn(false);
    if (shiftOn) setShiftOn(false);
  };

  return (
    <div className="border-t border-neutral-800 bg-[#0b0b0d]/95 backdrop-blur-md text-white select-none">
      {/* Compact Header Bar */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-neutral-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <MousePointer2 size={13} className="text-sky-400 shrink-0" />
          <span className="text-[11.5px] font-medium truncate">{t('trackpad.title')}</span>
          <span className="text-[10.5px] font-mono text-neutral-400 tabular-nums">
            {cursor.x},{cursor.y}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleKeyboard && (
            <button
              type="button"
              onClick={onToggleKeyboard}
              className={`h-6 px-2 rounded border text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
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
            className="h-6 px-2 rounded border border-neutral-700 text-[10.5px] font-mono text-neutral-300 cursor-pointer"
            title="Cursor speed"
          >
            {sensitivity}x
          </button>
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            className="h-6 w-6 rounded border border-neutral-700 flex items-center justify-center text-neutral-300 cursor-pointer"
            aria-label={minimized ? 'Expand trackpad' : 'Minimize trackpad'}
          >
            {minimized ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-6 w-6 rounded border border-neutral-700 flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer"
            aria-label="Close trackpad"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="p-2.5 space-y-2">
          {/* Quick Modifier & Key Bar */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setCtrlOn((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                ctrlOn
                  ? 'bg-sky-500 text-black border-sky-400'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200'
              }`}
            >
              Ctrl
            </button>
            <button
              type="button"
              onClick={() => setAltOn((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                altOn
                  ? 'bg-sky-500 text-black border-sky-400'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200'
              }`}
            >
              Alt
            </button>
            <button
              type="button"
              onClick={() => setShiftOn((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-medium border shrink-0 cursor-pointer ${
                shiftOn
                  ? 'bg-sky-500 text-black border-sky-400'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200'
              }`}
            >
              Shift
            </button>

            <button
              type="button"
              onClick={() => onKey(0x0063, 'KeyC', { ctrl: true })}
              className="min-h-[34px] px-2 rounded-md text-[11px] font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
            >
              ^C
            </button>
            <button
              type="button"
              onClick={() => onKey(0x0076, 'KeyV', { ctrl: true })}
              className="min-h-[34px] px-2 rounded-md text-[11px] font-mono bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
            >
              ^V
            </button>

            {([KEYSYMS.Escape, KEYSYMS.Tab, KEYSYMS.Return, KEYSYMS.BackSpace] as const).map((k) => (
              <button
                key={k.code}
                type="button"
                onClick={() => fireKey(k.sym, k.code)}
                className="min-h-[34px] px-2.5 rounded-md text-[11px] font-medium bg-neutral-900 border border-neutral-700 text-neutral-200 shrink-0 cursor-pointer"
              >
                {k.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => fireKey(KEYSYMS.ArrowLeft.sym, KEYSYMS.ArrowLeft.code)}
              className="min-h-[34px] w-8 rounded-md bg-neutral-900 border border-neutral-700 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Left arrow"
            >
              <ArrowLeft size={13} />
            </button>
            <button
              type="button"
              onClick={() => fireKey(KEYSYMS.ArrowUp.sym, KEYSYMS.ArrowUp.code)}
              className="min-h-[34px] w-8 rounded-md bg-neutral-900 border border-neutral-700 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Up arrow"
            >
              <ArrowUp size={13} />
            </button>
            <button
              type="button"
              onClick={() => fireKey(KEYSYMS.ArrowDown.sym, KEYSYMS.ArrowDown.code)}
              className="min-h-[34px] w-8 rounded-md bg-neutral-900 border border-neutral-700 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Down arrow"
            >
              <ArrowDown size={13} />
            </button>
            <button
              type="button"
              onClick={() => fireKey(KEYSYMS.ArrowRight.sym, KEYSYMS.ArrowRight.code)}
              className="min-h-[34px] w-8 rounded-md bg-neutral-900 border border-neutral-700 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Right arrow"
            >
              <ArrowRight size={13} />
            </button>
          </div>

          {/* Touch Surface + Dedicated Scroll Strip */}
          <div className="flex gap-2 h-36">
            <div
              ref={padRef}
              className="relative flex-1 rounded-xl border border-neutral-700/90 bg-gradient-to-br from-neutral-900 via-[#121216] to-neutral-950 touch-none flex flex-col items-center justify-center text-center px-4 overflow-hidden"
              onClick={() => {
                if (Date.now() < suppressClickUntilRef.current) return;
                onClick(cursorRef.current.x, cursorRef.current.y, 1, false);
              }}
            >
              {/* Subtle precision crosshair */}
              <div
                className="pointer-events-none absolute w-2 h-2 rounded-full bg-sky-400/80 shadow-[0_0_8px_rgba(56,189,248,0.8)] -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${(cursor.x / width) * 100}%`,
                  top: `${(cursor.y / height) * 100}%`,
                }}
              />
              <span className="text-[11px] text-neutral-400 pointer-events-none">
                {t('trackpad.hint')}
              </span>
            </div>

            <div
              ref={scrollStripRef}
              className="w-12 shrink-0 rounded-xl border border-neutral-700/90 bg-neutral-900/90 touch-none flex flex-col items-center justify-between py-1.5 text-[10px] text-neutral-300 select-none"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onScroll(cursorRef.current.x, cursorRef.current.y, -3, 0);
                }}
                className="w-9 h-7 rounded-md hover:bg-neutral-800 active:bg-neutral-700 flex items-center justify-center cursor-pointer"
                aria-label="Scroll up"
              >
                <ArrowUp size={13} />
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
                className="w-9 h-7 rounded-md hover:bg-neutral-800 active:bg-neutral-700 flex items-center justify-center cursor-pointer"
                aria-label="Scroll down"
              >
                <ArrowDown size={13} />
              </button>
            </div>
          </div>

          {/* Tactile Click Buttons */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onClick(cursor.x, cursor.y, 1, false)}
              className="min-h-[42px] rounded-xl bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
            >
              {t('trackpad.leftClick')}
            </button>
            <button
              type="button"
              onClick={() => onClick(cursor.x, cursor.y, 1, true)}
              className="min-h-[42px] rounded-xl bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
            >
              {t('trackpad.doubleClick')}
            </button>
            <button
              type="button"
              onClick={() => onClick(cursor.x, cursor.y, 4, false)}
              className="min-h-[42px] rounded-xl bg-neutral-900 active:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white cursor-pointer"
            >
              {t('trackpad.rightClick')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

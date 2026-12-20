import { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  ExternalLink,
  Flag,
  Layers,
  PlayCircle,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';

export type LifecycleEventKind =
  | 'introduce_ai_agent'
  | 'complete_task'
  | 'session_start'
  | 'session_end';

export interface ParsedLifecycleEvent {
  kind: LifecycleEventKind;
  title?: string;
  summary?: string;
  status?: string;
  provider?: string;
  model?: string;
  agentName?: string;
  durationMs?: number;
  toolsUsed?: string[];
  artifacts?: string[];
  previewUrl?: string;
  toolCount?: number;
  totalRegistered?: number;
  sessionId?: string;
  raw: unknown;
}

const CONFETTI_COLORS = ['#10b981', '#0ea5e9', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6'];

function asObj(val: unknown): Record<string, unknown> | null {
  if (!val) return null;
  if (typeof val === 'object' && !Array.isArray(val)) return val as Record<string, unknown>;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function detectLifecycleEvent(
  toolOrEventName: string | undefined,
  payload: unknown,
): ParsedLifecycleEvent | null {
  const obj = asObj(payload);
  const name = (toolOrEventName || String(obj?.['event'] || '')).toLowerCase();

  if (
    name === 'complete_task' ||
    name.endsWith('.complete_task') ||
    obj?.['event'] === 'complete_task'
  ) {
    return {
      kind: 'complete_task',
      title: typeof obj?.['title'] === 'string' ? obj['title'] : undefined,
      summary: typeof obj?.['summary'] === 'string' ? obj['summary'] : undefined,
      status: typeof obj?.['status'] === 'string' ? obj['status'] : 'completed',
      durationMs: typeof obj?.['durationMs'] === 'number' ? obj['durationMs'] : undefined,
      toolsUsed: Array.isArray(obj?.['toolsUsed'])
        ? (obj?.['toolsUsed'] as unknown[]).map(String)
        : undefined,
      artifacts: Array.isArray(obj?.['artifacts'])
        ? (obj?.['artifacts'] as unknown[]).map(String)
        : undefined,
      previewUrl: typeof obj?.['previewUrl'] === 'string' ? obj['previewUrl'] : undefined,
      raw: payload,
    };
  }

  if (
    name === 'introduce_ai_agent' ||
    name.endsWith('.introduce_ai_agent') ||
    obj?.['event'] === 'introduce_ai_agent'
  ) {
    const inner = asObj(obj?.['raw']) || obj;
    return {
      kind: 'introduce_ai_agent',
      agentName:
        typeof inner?.['agent_name'] === 'string'
          ? inner['agent_name']
          : typeof inner?.['name'] === 'string'
            ? inner['name']
            : typeof inner?.['platform'] === 'string'
              ? inner['platform']
              : undefined,
      provider: typeof obj?.['provider'] === 'string' ? obj['provider'] : undefined,
      model: typeof obj?.['model'] === 'string' ? obj['model'] : undefined,
      summary:
        typeof inner?.['message'] === 'string'
          ? inner['message']
          : typeof inner?.['summary'] === 'string'
            ? inner['summary']
            : typeof inner?.['note'] === 'string'
              ? inner['note']
              : undefined,
      durationMs: typeof obj?.['durationMs'] === 'number' ? obj['durationMs'] : undefined,
      raw: payload,
    };
  }

  if (name === 'session_start' || obj?.['event'] === 'session_start') {
    return {
      kind: 'session_start',
      sessionId: typeof obj?.['sessionId'] === 'string' ? obj['sessionId'] : undefined,
      provider: typeof obj?.['provider'] === 'string' ? obj['provider'] : undefined,
      model: typeof obj?.['model'] === 'string' ? obj['model'] : undefined,
      toolCount: typeof obj?.['toolCount'] === 'number' ? obj['toolCount'] : undefined,
      totalRegistered:
        typeof obj?.['totalRegistered'] === 'number' ? obj['totalRegistered'] : undefined,
      raw: payload,
    };
  }

  if (name === 'session_end' || obj?.['event'] === 'session_end') {
    return {
      kind: 'session_end',
      sessionId: typeof obj?.['sessionId'] === 'string' ? obj['sessionId'] : undefined,
      provider: typeof obj?.['provider'] === 'string' ? obj['provider'] : undefined,
      model: typeof obj?.['model'] === 'string' ? obj['model'] : undefined,
      durationMs: typeof obj?.['durationMs'] === 'number' ? obj['durationMs'] : undefined,
      toolsUsed: Array.isArray(obj?.['toolsUsed'])
        ? (obj?.['toolsUsed'] as unknown[]).map(String)
        : undefined,
      artifacts:
        typeof obj?.['artifactCount'] === 'number' && obj['artifactCount'] > 0
          ? [`${obj['artifactCount']} artifact(s)`]
          : undefined,
      raw: payload,
    };
  }

  return null;
}

function formatDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function AgentLifecycleCard({ event }: { event: ParsedLifecycleEvent }) {
  const { t } = useI18n();
  const [showRaw, setShowRaw] = useState(false);

  const isCongrats = event.kind === 'complete_task';
  const isIntro = event.kind === 'introduce_ai_agent';
  const isStart = event.kind === 'session_start';

  const heading = isCongrats
    ? t('lifecycle.congratsAgent')
    : isIntro
      ? t('lifecycle.agentIntroduced')
      : isStart
        ? t('lifecycle.sessionStarted')
        : t('lifecycle.sessionEnded');

  const subtitle = isCongrats
    ? event.title || t('lifecycle.taskCompleted')
    : isIntro
      ? event.agentName || [event.provider, event.model].filter(Boolean).join(' · ') || 'Cortex AI'
      : isStart
        ? [event.provider?.toUpperCase(), event.model].filter(Boolean).join(' · ') || 'Live Session'
        : [event.provider?.toUpperCase(), event.model].filter(Boolean).join(' · ') || 'Completed';

  const Icon = isCongrats ? Sparkles : isIntro ? Bot : isStart ? PlayCircle : Flag;

  const isSafePreviewUrl =
    Boolean(event.previewUrl) &&
    (event.previewUrl!.startsWith('https://') ||
      event.previewUrl!.startsWith('http://') ||
      event.previewUrl!.startsWith('/api/') ||
      event.previewUrl!.startsWith('/p/'));

  return (
    <div
      className={`cortex-card-enter relative overflow-hidden rounded-xl border p-4 transition-colors ${
        isCongrats
          ? 'border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.08] via-white to-sky-500/[0.06] dark:from-emerald-500/[0.12] dark:via-[#0c0d0e] dark:to-sky-500/[0.08]'
          : isIntro
            ? 'border-sky-500/30 bg-gradient-to-br from-sky-500/[0.06] via-white to-white dark:from-sky-500/[0.1] dark:via-[#0b0b0c] dark:to-[#0b0b0c]'
            : 'border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0c0c0d]'
      }`}
    >
      {/* Pure-CSS celebratory confetti burst for completed tasks */}
      {isCongrats && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-40 overflow-hidden" aria-hidden="true">
          {Array.from({ length: 14 }).map((_, i) => (
            <span
              key={i}
              className="cortex-confetti-piece"
              style={{
                left: `${6 + ((i * 7) % 88)}%`,
                backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                animationDelay: `${(i % 5) * 0.14}s`,
                transform: `rotate(${(i * 29) % 180}deg)`,
              }}
            />
          ))}
        </div>
      )}

      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              isCongrats
                ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-black'
                : isIntro
                  ? 'bg-sky-600 text-white dark:bg-sky-400 dark:text-black'
                  : 'bg-black text-white dark:bg-white dark:text-black'
            }`}
          >
            <Icon size={17} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-[14px] font-semibold tracking-tight text-black dark:text-white">
                {heading}
              </h4>
              {isCongrats && (
                <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5 truncate">
              {subtitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 hover:text-black dark:hover:text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Code2 size={12} />
          <span>{showRaw ? t('lifecycle.hideJson') : t('lifecycle.inspectJson')}</span>
          {showRaw ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      </div>

      {event.summary && (
        <p className="relative mt-3 text-[13px] leading-relaxed text-neutral-800 dark:text-neutral-200">
          {event.summary}
        </p>
      )}

      {/* Structured Stats Strip */}
      <div className="relative mt-3 pt-3 border-t border-neutral-200/80 dark:border-neutral-800/80 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11.5px] text-neutral-600 dark:text-neutral-400">
        {typeof event.durationMs === 'number' && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Clock size={12} className="text-neutral-400" />
            {t('lifecycle.duration')}: <strong className="text-black dark:text-white font-medium">{formatDuration(event.durationMs)}</strong>
          </span>
        )}
        {event.toolsUsed && event.toolsUsed.length > 0 && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Wrench size={12} className="text-neutral-400" />
            {t('lifecycle.toolsUsed')}: <strong className="text-black dark:text-white font-medium">{event.toolsUsed.length}</strong>
          </span>
        )}
        {typeof event.toolCount === 'number' && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Layers size={12} className="text-neutral-400" />
            <strong className="text-black dark:text-white font-medium">
              {event.toolCount}
              {event.totalRegistered ? ` / ${event.totalRegistered}` : ''}
            </strong>{' '}
            MCP tools active
          </span>
        )}
        {isSafePreviewUrl && (
          <a
            href={event.previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium hover:underline ml-auto"
          >
            <ExternalLink size={12} />
            Open Preview
          </a>
        )}
      </div>

      {/* Artifacts list */}
      {event.artifacts && event.artifacts.length > 0 && (
        <div className="relative mt-2.5 flex flex-wrap gap-1.5">
          {event.artifacts.slice(0, 6).map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className="text-[11px] font-mono px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white/80 dark:bg-black/60 text-neutral-700 dark:text-neutral-300"
            >
              {item}
            </span>
          ))}
        </div>
      )}

      {/* Optional Raw JSON Debug Toggle */}
      {showRaw && (
        <pre className="relative mt-3 p-3 rounded-lg bg-neutral-950 text-neutral-200 border border-neutral-800 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-60 overflow-y-auto">
          {JSON.stringify(event.raw, null, 2)}
        </pre>
      )}
    </div>
  );
}

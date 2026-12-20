import { AlertCircle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { AgentLifecycleCard, detectLifecycleEvent } from './AgentLifecycleCard';
import type { ActivityEvent, EnvReadinessVar, VercelConnectionStatus } from '../types/cortex';

interface HistoryViewProps {
  events: ActivityEvent[];
  envVars: EnvReadinessVar[];
  vercel: VercelConnectionStatus | null;
  onRefresh: () => void;
}

export function HistoryView({ events, envVars, vercel, onRefresh }: HistoryViewProps) {
  const configuredCount = envVars.filter((v) => v.configured).length;

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-[#ededed]">
            Context Assembly & Execution History
          </h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Auto-saved MCP AI activities, session execution trajectory, environment readiness, and deployment health.
          </p>
        </div>

        {/* Status Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="text-[11px] text-neutral-500 mb-1.5">Harness Runtime</div>
            <div className="inline-flex items-center gap-2 text-sm font-medium text-black dark:text-white">
              <CheckCircle2 size={15} className="text-neutral-600 dark:text-neutral-300" />
              Online
            </div>
          </div>
          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="text-[11px] text-neutral-500 mb-1.5">Server Environment</div>
            <div className="inline-flex items-center gap-2 text-sm font-medium text-black dark:text-white tabular-nums">
              <AlertCircle size={15} className="text-neutral-500 dark:text-neutral-400" />
              {configuredCount}/{envVars.length} configured
            </div>
          </div>
          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4">
            <div className="text-[11px] text-neutral-500 mb-1.5">Vercel Deployment</div>
            <div className="inline-flex items-center gap-2 text-sm font-medium text-black dark:text-white">
              <CheckCircle2 size={15} className={vercel?.verified ? 'text-black dark:text-white' : 'text-neutral-500'} />
              {vercel?.verified ? 'Client ID verified' : 'vercel.json ready'}
            </div>
          </div>
        </div>

        {/* Auto-Saved Event Log */}
        <section className="space-y-3 pb-8">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-black dark:text-[#ededed] tabular-nums">
              MCP AI Activity History (Auto-Saved) · {events.length} events
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs text-black dark:text-neutral-200 cursor-pointer transition-colors"
            >
              <RefreshCw size={12} />
              Sync Now
            </button>
          </div>

          <div className="rounded-xl bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
            {events.length === 0 ? (
              <div className="p-6 text-center text-xs text-neutral-500">
                No MCP tool executions recorded yet.
              </div>
            ) : (
              events.map((evt) => {
                const lifecycle = detectLifecycleEvent(evt.tool, {
                  event: evt.tool,
                  summary: evt.summary,
                  durationMs: evt.durationMs,
                  source: evt.source,
                  status: evt.status,
                  timestamp: evt.timestamp,
                });
                if (lifecycle) {
                  return (
                    <div key={evt.id} className="p-3">
                      <AgentLifecycleCard event={lifecycle} />
                    </div>
                  );
                }
                return (
                  <div key={evt.id} className="px-4 py-3 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 shrink-0">
                        {evt.status === 'ok' ? (
                          <CheckCircle2 size={15} className="text-black dark:text-white" />
                        ) : evt.status === 'warning' ? (
                          <ShieldAlert size={15} className="text-neutral-500 dark:text-neutral-400" />
                        ) : (
                          <AlertCircle size={15} className="text-neutral-600 dark:text-neutral-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-black dark:text-[#ededed]">
                          {evt.summary}
                        </div>
                        <div className="text-[11px] font-mono text-neutral-500 mt-0.5">
                          {evt.source} · {evt.tool} · {evt.durationMs}ms
                        </div>
                      </div>
                    </div>
                    <div className="text-[10.5px] font-mono text-neutral-500 shrink-0 tabular-nums">
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

import { AlertCircle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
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
    <div className="flex-1 overflow-y-auto bg-[#f8fafc] dark:bg-[#0b0c12] px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Context Assembly & Execution History
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Auto-saved MCP AI activities, session execution trajectory, environment readiness, and deployment health.
          </p>
        </div>

        {/* Status Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4">
            <div className="text-[11px] text-slate-500 mb-1.5">Harness Runtime</div>
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-400">
              <CheckCircle2 size={15} />
              Online
            </div>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4">
            <div className="text-[11px] text-slate-500 mb-1.5">Server Environment</div>
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-400 tabular-nums">
              <AlertCircle size={15} />
              {configuredCount}/{envVars.length} configured
            </div>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] p-4">
            <div className="text-[11px] text-slate-500 mb-1.5">Vercel Deployment</div>
            <div
              className={`inline-flex items-center gap-2 text-sm font-semibold ${
                vercel?.verified ? 'text-emerald-400' : 'text-slate-300'
              }`}
            >
              <CheckCircle2 size={15} />
              {vercel?.verified ? 'Client ID verified' : 'vercel.json ready'}
            </div>
          </div>
        </div>

        {/* Auto-Saved Event Log */}
        <section className="space-y-3 pb-8">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
              MCP AI Activity History (Auto-Saved) · {events.length} events
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-700 dark:text-slate-200 hover:border-[#8b7cf6]/50 cursor-pointer"
            >
              <RefreshCw size={12} />
              Sync Now
            </button>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#212538] divide-y divide-slate-200 dark:divide-[#1d2133]">
            {events.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No MCP tool executions recorded yet.
              </div>
            ) : (
              events.map((evt) => (
                <div key={evt.id} className="px-4 py-3 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {evt.status === 'ok' ? (
                        <CheckCircle2 size={15} className="text-emerald-400" />
                      ) : evt.status === 'warning' ? (
                        <ShieldAlert size={15} className="text-amber-400" />
                      ) : (
                        <AlertCircle size={15} className="text-rose-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {evt.summary}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {evt.source} · {evt.tool} · {evt.durationMs}ms
                      </div>
                    </div>
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500 shrink-0 tabular-nums">
                    {new Date(evt.timestamp).toLocaleTimeString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

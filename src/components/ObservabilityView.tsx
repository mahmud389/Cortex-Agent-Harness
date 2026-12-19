import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Wrench } from 'lucide-react';

interface ObservabilitySnapshot {
  version: string;
  telemetry_format: string;
  metrics_window: string;
  total_executions: number;
  ok_count: number;
  error_count: number;
  success_rate_pct: number | null;
  avg_latency_ms: number;
  p95_latency_ms: number;
  by_domain: Record<string, { total: number; ok: number; error: number; avgMs: number }>;
  recent_spans: Array<{
    traceId: string;
    spanId: string;
    tool: string;
    domain: string;
    source: string;
    status: string;
    durationMs: number;
    timestamp: string;
    errorMessage?: string;
  }>;
}

export function ObservabilityView() {
  const [snap, setSnap] = useState<ObservabilitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errInput, setErrInput] = useState('');
  const [diagnosis, setDiagnosis] = useState<{ category: string; likelyCause: string; recommendedAction: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/v4/observability');
      if (resp.ok) setSnap((await resp.json()) as ObservabilitySnapshot);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const diagnose = async () => {
    if (!errInput.trim()) return;
    const resp = await fetch('/api/v4/diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: errInput }),
    });
    if (resp.ok) setDiagnosis(await resp.json());
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-10">
        <header className="flex items-start justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
              <Activity size={20} /> Observability & Recovery
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              OpenTelemetry-compatible execution spans recorded live on this runtime instance ({snap?.metrics_window || 'current_runtime_instance'}).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] text-xs text-black dark:text-white cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </header>

        {snap && (
          <>
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Total Calls', value: snap.total_executions },
                { label: 'Success Rate', value: snap.success_rate_pct !== null ? `${snap.success_rate_pct}%` : '—' },
                { label: 'Avg Latency', value: `${snap.avg_latency_ms}ms` },
                { label: 'P95 Latency', value: `${snap.p95_latency_ms}ms` },
              ].map((m) => (
                <div key={m.label} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4">
                  <div className="text-[11px] text-neutral-500">{m.label}</div>
                  <div className="text-2xl font-semibold text-black dark:text-white mt-1 tabular-nums">{m.value}</div>
                </div>
              ))}
            </section>

            {/* Error Recovery Classifier */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-black dark:text-white flex items-center gap-1.5">
                <Wrench size={13} /> Recovery Intelligence Classifier
              </div>
              <div className="flex gap-2">
                <input
                  value={errInput}
                  onChange={(e) => setErrInput(e.target.value)}
                  placeholder="Paste an error message (e.g. GitHub HTTP 401 bad credentials, TS2304, timeout...)"
                  className="flex-1 h-8 px-3 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void diagnose()}
                  className="px-3 h-8 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer"
                >
                  Diagnose
                </button>
              </div>
              {diagnosis && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-3 space-y-1 text-xs">
                  <div className="font-mono text-black dark:text-white">{diagnosis.category}</div>
                  <div className="text-neutral-600 dark:text-neutral-400">Cause: {diagnosis.likelyCause}</div>
                  <div className="text-neutral-800 dark:text-neutral-200">Action: {diagnosis.recommendedAction}</div>
                </div>
              )}
            </section>

            {/* Spans */}
            <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] divide-y divide-neutral-200 dark:divide-neutral-800">
              <div className="px-4 py-3 text-xs font-semibold text-black dark:text-white">
                Recent Execution Spans ({snap.recent_spans.length})
              </div>
              {snap.recent_spans.length === 0 ? (
                <div className="p-6 text-center text-xs text-neutral-500">
                  No MCP tool spans recorded in this instance yet. Run any tool to inspect trace telemetry.
                </div>
              ) : (
                snap.recent_spans.map((sp) => (
                  <div key={sp.spanId} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono text-black dark:text-white truncate">{sp.tool}</div>
                      <div className="text-[10.5px] font-mono text-neutral-500">
                        {sp.domain} · trace {sp.traceId.slice(0, 10)}… · {sp.status}
                        {sp.errorMessage ? ` · ${sp.errorMessage}` : ''}
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-neutral-500 shrink-0 tabular-nums">
                      {sp.durationMs}ms
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

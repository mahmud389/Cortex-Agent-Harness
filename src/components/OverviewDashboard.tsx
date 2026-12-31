import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Cpu,
  Globe,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { AppView } from '../types/cortex';
import { CardGridSkeleton } from './SkeletonShell';
import { CortexLogo } from './CortexLogo';

interface OverviewData {
  version: string;
  organization: string;
  release_phase: string;
  domains: Array<{
    id: string;
    label: string;
    description: string;
    phase: string;
    status: 'implemented' | 'partial' | 'adapter_ready';
  }>;
  counts: {
    total_tools: number;
    external_mcps: number;
    agent_roles: number;
    agent_tasks: number;
    pending_approvals: number;
    memories: number;
    decisions: number;
    api_routes: number;
    server_modules: number;
    ui_components: number;
    secret_findings: number;
    env_configured: number;
    env_total: number;
  };
  connections: {
    github: { connected: boolean; verified: boolean; account: string | null };
    vercel: { connected: boolean; verified: boolean; masked: string | null };
  };
  observability: {
    total_executions: number;
    ok_count: number;
    error_count: number;
    success_rate_pct: number | null;
    avg_latency_ms: number;
    p95_latency_ms: number;
  };
  recent_activity: Array<{
    id: string;
    timestamp: string;
    source: string;
    tool: string;
    status: string;
    summary: string;
    durationMs: number;
  }>;
  frameworks: string[];
  package_manager: string;
  domain_counts: Record<string, number>;
}

interface OverviewDashboardProps {
  onNavigate: (view: AppView) => void;
  getFreshIdToken: () => Promise<string | null>;
}

export function OverviewDashboard({ onNavigate, getFreshIdToken }: OverviewDashboardProps) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getFreshIdToken();
      const resp = await fetch('/api/v4/overview', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as OverviewData;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load overview.');
    } finally {
      setLoading(false);
    }
  }, [getFreshIdToken]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6 pb-10">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-500 uppercase tracking-[0.08em]">
              <CortexLogo size="xs" variant="symbol" />
              <span>AIRCIMPco · Cortex Agent Harness {data?.version || '4.0.0'} · {data?.release_phase || 'foundation'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-black dark:text-white mt-1">
              Engineering Command Center
            </h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-2xl">
              Live operational metrics pulled directly from your MCP registry, repository scanner, connection health, and execution telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-white text-xs text-black dark:text-white cursor-pointer transition-colors"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </header>

        {error && (
          <div className="rounded-xl border border-neutral-300 dark:border-neutral-700 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 text-xs font-mono text-neutral-700 dark:text-neutral-300">
            Could not load live overview: {error}
          </div>
        )}

        {/* Primary Real Metrics */}
        {loading && !data ? (
          <CardGridSkeleton count={4} />
        ) : (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-neutral-500 p-4 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-2">
              <span>Registered MCP Tools</span>
              <Server size={13} />
            </div>
            <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">
              {data ? data.counts.total_tools : '—'}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 mt-1">
              {data ? `${data.counts.external_mcps} integrations · live` : 'Loading...'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('observability')}
            className="text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-neutral-500 p-4 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-2">
              <span>Execution Telemetry</span>
              <Activity size={13} />
            </div>
            <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">
              {data ? data.observability.total_executions : '—'}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 mt-1">
              {data
                ? data.observability.success_rate_pct !== null
                  ? `${data.observability.success_rate_pct}% ok · ${data.observability.avg_latency_ms}ms avg`
                  : 'No calls recorded yet'
                : 'Loading...'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('security')}
            className="text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-neutral-500 p-4 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-2">
              <span>Security & Env</span>
              <ShieldCheck size={13} />
            </div>
            <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">
              {data ? `${data.counts.env_configured}/${data.counts.env_total}` : '—'}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 mt-1">
              {data ? `${data.counts.secret_findings} secret findings` : 'Loading...'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('agents')}
            className="text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-neutral-500 p-4 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-2">
              <span>Agents & Approvals</span>
              <Bot size={13} />
            </div>
            <div className="text-2xl font-semibold tracking-tight text-black dark:text-white tabular-nums">
              {data ? data.counts.agent_roles : '—'}
            </div>
            <div className="text-[11px] font-mono text-neutral-500 mt-1">
              {data
                ? `${data.counts.agent_tasks} tasks · ${data.counts.pending_approvals} pending`
                : 'Loading...'}
            </div>
          </button>
        </section>
        )}

        {/* System Status & Quick Launch */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-black dark:text-white">Repository Architecture</span>
              <button
                type="button"
                onClick={() => onNavigate('intelligence')}
                className="text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
              >
                Inspect <ArrowUpRight size={11} />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-neutral-500">Serverless Functions</span>
                <span className="font-mono text-black dark:text-white tabular-nums">
                  {data ? data.counts.api_routes : '—'} (Hobby cap: 2)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Server Modules</span>
                <span className="font-mono text-black dark:text-white tabular-nums">
                  {data ? data.counts.server_modules : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">UI Components</span>
                <span className="font-mono text-black dark:text-white tabular-nums">
                  {data ? data.counts.ui_components : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Package Manager</span>
                <span className="font-mono text-black dark:text-white">{data?.package_manager || '—'}</span>
              </div>
            </div>
            {data && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {data.frameworks.map((fw) => (
                  <span
                    key={fw}
                    className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-[10.5px] font-mono text-neutral-600 dark:text-neutral-300"
                  >
                    {fw}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-black dark:text-white">Connected Services</span>
              <button
                type="button"
                onClick={() => onNavigate('oauth')}
                className="text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
              >
                Manage <ArrowUpRight size={11} />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between py-1.5 border-b border-neutral-200/70 dark:border-neutral-800/70">
                <span className="text-neutral-600 dark:text-neutral-300">GitHub OAuth 2.1 + PKCE</span>
                <span className="font-mono text-[11px] text-black dark:text-white">
                  {data?.connections.github.verified ? 'Verified' : 'Needs auth'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-neutral-200/70 dark:border-neutral-800/70">
                <span className="text-neutral-600 dark:text-neutral-300">Vercel Deployment API</span>
                <span className="font-mono text-[11px] text-black dark:text-white">
                  {data?.connections.vercel.verified ? 'Connected' : 'Configure token'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-neutral-600 dark:text-neutral-300">Browser RFAU 2.0</span>
                <button
                  type="button"
                  onClick={() => onNavigate('browser')}
                  className="font-mono text-[11px] text-black dark:text-white underline underline-offset-4 cursor-pointer"
                >
                  Open Lab
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3">
            <div className="text-xs font-medium text-black dark:text-white">Quick Workspace Jump</div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Project Intel', view: 'intelligence' as AppView, icon: Cpu },
                { label: 'Browser Lab', view: 'browser' as AppView, icon: Globe },
                { label: 'Agent Studio', view: 'agents' as AppView, icon: Bot },
                { label: 'Security', view: 'security' as AppView, icon: ShieldCheck },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.view}
                    type="button"
                    onClick={() => onNavigate(item.view)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black hover:border-black dark:hover:border-white text-xs text-black dark:text-white cursor-pointer transition-colors"
                  >
                    <Icon size={13} className="text-neutral-500" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Honest 13-Domain Capability Matrix */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight text-black dark:text-white">
              Cortex 4.0 Capability Domains ({data?.domains.length || 13})
            </h2>
            <span className="text-[11px] font-mono text-neutral-500">
              Honest live status: implemented · partial · adapter_ready
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(data?.domains || []).map((dom) => (
              <div
                key={dom.id}
                className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-black dark:text-white truncate">
                    {dom.label}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-600 dark:text-neutral-300 shrink-0">
                    {dom.status}
                  </span>
                </div>
                <p className="text-[11.5px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  {dom.description}
                </p>
                <div className="text-[10.5px] font-mono text-neutral-500 pt-0.5 tabular-nums">
                  phase {dom.phase} · {data?.domain_counts?.[dom.id] || 0} tools
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Recent Real Activity */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight text-black dark:text-white">
              Recent Engineering Activity
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
            >
              View audit log
            </button>
          </div>
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] divide-y divide-neutral-200 dark:divide-neutral-800">
            {!data || data.recent_activity.length === 0 ? (
              <div className="p-5 text-xs text-neutral-500 text-center">No recent MCP activity yet.</div>
            ) : (
              data.recent_activity.map((evt) => (
                <div key={evt.id} className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-black dark:text-white truncate">{evt.summary}</div>
                    <div className="text-[11px] font-mono text-neutral-500 mt-0.5">
                      {evt.tool} · {evt.status} · {evt.durationMs}ms
                    </div>
                  </div>
                  <div className="text-[10.5px] font-mono text-neutral-500 shrink-0 tabular-nums">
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

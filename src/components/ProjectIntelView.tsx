import { useCallback, useEffect, useState } from 'react';
import { Brain, Cpu, Plus, RefreshCw, Trash2 } from 'lucide-react';

interface IntelReport {
  scanned_at: string;
  scan_mode: string;
  note: string;
  languages: Record<string, number>;
  frameworks: string[];
  package_manager: string;
  entry_points: string[];
  api_routes: string[];
  server_modules: string[];
  ui_components: string[];
  config_files: string[];
  dependencies_count: number;
  dev_dependencies_count: number;
  dependencies: string[];
  dev_dependencies: string[];
  total_files_scanned: number;
  scripts: Record<string, string>;
}

interface BrainSnapshot {
  project_id: string;
  credential_redaction: string;
  memories: Array<{ id: string; key: string; category: string; value: string; createdAt: string; updatedBy: string }>;
  decisions: Array<{ id: string; title: string; decision: string; rationale: string; status: string; createdAt: string }>;
  journal: Array<{ id: string; type: string; summary: string; createdAt: string }>;
}

interface ProjectIntelViewProps {
  getFreshIdToken: () => Promise<string | null>;
}

export function ProjectIntelView({ getFreshIdToken }: ProjectIntelViewProps) {
  const [intel, setIntel] = useState<IntelReport | null>(null);
  const [brain, setBrain] = useState<BrainSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [memKey, setMemKey] = useState('');
  const [memCategory, setMemCategory] = useState<'architecture' | 'constraint' | 'file' | 'change' | 'note'>('architecture');
  const [memValue, setMemValue] = useState('');
  const [adrTitle, setAdrTitle] = useState('');
  const [adrDecision, setAdrDecision] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const [iResp, bResp] = await Promise.all([
        fetch(`/api/v4/intelligence${force ? '?refresh=1' : ''}`),
        fetch('/api/v4/brain?projectId=default'),
      ]);
      if (iResp.ok) setIntel((await iResp.json()) as IntelReport);
      if (bResp.ok) setBrain((await bResp.json()) as BrainSnapshot);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitMemory = async () => {
    if (!memKey.trim() || !memValue.trim()) return;
    const token = await getFreshIdToken();
    const resp = await fetch('/api/v4/brain/memory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ key: memKey.trim(), category: memCategory, value: memValue.trim() }),
    });
    const json = (await resp.json()) as { error?: string };
    if (!resp.ok) {
      setFeedback(json.error || `HTTP ${resp.status}`);
      return;
    }
    setMemKey('');
    setMemValue('');
    setFeedback('Project memory saved (secret redaction active).');
    void load();
  };

  const submitDecision = async () => {
    if (!adrTitle.trim() || !adrDecision.trim()) return;
    const token = await getFreshIdToken();
    const resp = await fetch('/api/v4/brain/decision', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ title: adrTitle.trim(), decision: adrDecision.trim() }),
    });
    const json = (await resp.json()) as { error?: string };
    if (!resp.ok) {
      setFeedback(json.error || `HTTP ${resp.status}`);
      return;
    }
    setAdrTitle('');
    setAdrDecision('');
    setFeedback('Architecture decision recorded.');
    void load();
  };

  const clearBrain = async () => {
    const token = await getFreshIdToken();
    const resp = await fetch('/api/v4/brain/project?projectId=default', {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (resp.ok) {
      setFeedback('Cleared default project brain context.');
      void load();
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 pb-10">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-black dark:text-white flex items-center gap-2">
              <Cpu size={20} /> Project Intelligence & Engineering Brain
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              {intel?.note || 'Real static filesystem scan of languages, frameworks, routes, modules, and structured project memory.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] hover:border-black dark:hover:border-white text-xs text-black dark:text-white cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Rescan
          </button>
        </header>

        {feedback && (
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] px-3.5 py-2 text-xs font-mono text-black dark:text-white">
            {feedback}
          </div>
        )}

        {intel && (
          <>
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Files Scanned', value: intel.total_files_scanned },
                { label: 'API Routes', value: intel.api_routes.length },
                { label: 'Server Modules', value: intel.server_modules.length },
                { label: 'Dependencies', value: `${intel.dependencies_count} / ${intel.dev_dependencies_count} dev` },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4"
                >
                  <div className="text-[11px] text-neutral-500">{stat.label}</div>
                  <div className="text-xl font-semibold text-black dark:text-white mt-1 tabular-nums">
                    {stat.value}
                  </div>
                </div>
              ))}
            </section>

            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
                <div className="text-xs font-medium text-black dark:text-white">Detected Stack & Entry Points</div>
                <div className="text-[11px] font-mono text-neutral-500">Package Manager: {intel.package_manager}</div>
                <div className="flex flex-wrap gap-1.5">
                  {intel.frameworks.map((f) => (
                    <span key={f} className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-[11px] font-mono text-black dark:text-white">
                      {f}
                    </span>
                  ))}
                </div>
                <div className="pt-2 space-y-1 text-[11px] font-mono text-neutral-500">
                  <div className="text-black dark:text-neutral-300 font-sans font-medium text-xs mb-1">API & Server Modules</div>
                  {[...intel.api_routes, ...intel.server_modules].map((r) => (
                    <div key={r}>{r}</div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
                <div className="text-xs font-medium text-black dark:text-white">File Extensions & UI Components</div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(intel.languages)
                    .sort((a, b) => b[1] - a[1])
                    .map(([ext, count]) => (
                      <span key={ext} className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-[11px] font-mono text-neutral-600 dark:text-neutral-300 tabular-nums">
                        {ext}: {count}
                      </span>
                    ))}
                </div>
                <div className="pt-2 space-y-1 text-[11px] font-mono text-neutral-500 max-h-48 overflow-y-auto">
                  <div className="text-black dark:text-neutral-300 font-sans font-medium text-xs mb-1">UI Components ({intel.ui_components.length})</div>
                  {intel.ui_components.map((c) => (
                    <div key={c}>{c}</div>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}

        {/* Engineering Brain */}
        <section className="space-y-4 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-black dark:text-white flex items-center gap-2">
                <Brain size={16} /> Cortex Engineering Brain
              </h2>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                Persistent project context & architecture decisions. Credentials are automatically redacted before storage.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void clearBrain()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
            >
              <Trash2 size={12} /> Clear Context
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-medium text-black dark:text-white">Add Project Memory</div>
              <div className="grid grid-cols-[1fr_130px] gap-2">
                <input
                  value={memKey}
                  onChange={(e) => setMemKey(e.target.value)}
                  placeholder="Key (e.g. deploy.limit)"
                  className="h-8 px-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-white"
                />
                <select
                  value={memCategory}
                  onChange={(e) => setMemCategory(e.target.value as typeof memCategory)}
                  className="h-8 px-2 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white"
                >
                  <option value="architecture">architecture</option>
                  <option value="constraint">constraint</option>
                  <option value="file">file</option>
                  <option value="change">change</option>
                  <option value="note">note</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={memValue}
                onChange={(e) => setMemValue(e.target.value)}
                placeholder="Architecture fact or project constraint..."
                className="w-full p-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-white"
              />
              <button
                type="button"
                onClick={() => void submitMemory()}
                className="w-full h-8 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Save Memory
              </button>
              <div className="space-y-2 pt-2">
                {(brain?.memories || []).length === 0 ? (
                  <div className="text-[11px] text-neutral-500">No project memories recorded yet.</div>
                ) : (
                  brain!.memories.map((m) => (
                    <div key={m.id} className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-2.5 text-xs">
                      <div className="font-mono text-black dark:text-white">
                        {m.key} <span className="text-neutral-500">· {m.category}</span>
                      </div>
                      <div className="text-neutral-600 dark:text-neutral-400 mt-0.5">{m.value}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-2.5">
              <div className="text-xs font-medium text-black dark:text-white">Record Architecture Decision (ADR)</div>
              <input
                value={adrTitle}
                onChange={(e) => setAdrTitle(e.target.value)}
                placeholder="Decision title (e.g. Keep 2 Vercel functions)"
                className="w-full h-8 px-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-white"
              />
              <textarea
                rows={2}
                value={adrDecision}
                onChange={(e) => setAdrDecision(e.target.value)}
                placeholder="Decision summary and rationale..."
                className="w-full p-2.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-white"
              />
              <button
                type="button"
                onClick={() => void submitDecision()}
                className="w-full h-8 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Record Decision
              </button>
              <div className="space-y-2 pt-2">
                {(brain?.decisions || []).length === 0 ? (
                  <div className="text-[11px] text-neutral-500">No architecture decisions recorded yet.</div>
                ) : (
                  brain!.decisions.map((d) => (
                    <div key={d.id} className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-2.5 text-xs">
                      <div className="font-medium text-black dark:text-white">{d.title}</div>
                      <div className="text-neutral-600 dark:text-neutral-400 mt-0.5">{d.decision}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

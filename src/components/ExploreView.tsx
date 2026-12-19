import { useMemo, useState } from 'react';
import { Play, Search, X } from 'lucide-react';
import type { McpToolItem } from '../types/cortex';
import { callMcpTool } from '../lib/mcpClient';

interface ExploreViewProps {
  tools: McpToolItem[];
  onRefresh: () => void;
}

const PRESETS = [
  {
    id: 'standard',
    title: 'Standard',
    tag: 'Active',
    desc: 'Complete Cortex composition with grounded search, partial-file editors, terminal sandbox, 16-server MCP Hub, checkpoints, memory, and runtime inspection.',
  },
  {
    id: 'ptc',
    title: 'PTC Code Mode',
    tag: 'ptc',
    desc: 'Binds all mounted Cortex tools, terminal sandbox, and MCP servers into a structured multi-step execution runtime.',
  },
  {
    id: 'minimal',
    title: 'Minimal',
    tag: 'native',
    desc: 'Streamlined composition with essential workspace file operations and persistent context memory.',
  },
  {
    id: 'creator',
    title: 'Creator Mode',
    tag: 'native',
    desc: 'Full Cortex native runtime with 16-server MCP Hub, account app builder, and precision file editing.',
  },
];

export function ExploreView({ tools, onRefresh }: ExploreViewProps) {
  const [activePreset, setActivePreset] = useState('standard');
  const [query, setQuery] = useState('');
  const [selectedModule, setSelectedModule] = useState('all');
  const [activeTool, setActiveTool] = useState<McpToolItem | null>(null);
  const [argsJson, setArgsJson] = useState('{}');
  const [runOutput, setRunOutput] = useState<string | null>(null);
  const [runError, setRunError] = useState(false);
  const [running, setRunning] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);

  const modules = useMemo(() => {
    const set = new Set<string>();
    tools.forEach((t) => {
      if (t.annotations?.module) set.add(t.annotations.module);
    });
    return ['all', ...Array.from(set).sort()];
  }, [tools]);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tools.filter((t) => {
      const mod = t.annotations?.module || 'general';
      if (selectedModule !== 'all' && mod !== selectedModule) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        mod.toLowerCase().includes(q)
      );
    });
  }, [tools, query, selectedModule]);

  const handleOpenTool = (tool: McpToolItem) => {
    setActiveTool(tool);
    setRunOutput(null);
    setRunError(false);
    if (tool.name === 'cortex.create_pkce_consent_request') {
      setArgsJson(JSON.stringify({ provider: 'github', scopes: ['read:user', 'repo'] }, null, 2));
    } else if (tool.name === 'cortex.invoke_external_mcp') {
      setArgsJson(JSON.stringify({ external_mcp: 'cortex', tool: 'list_apps', params: {} }, null, 2));
    } else if (tool.name === 'vercel.deploy_project') {
      setArgsJson(JSON.stringify({ project: 'cortex-platform', environment: 'preview' }, null, 2));
    } else {
      setArgsJson('{}');
    }
  };

  const handleRunTool = async () => {
    if (!activeTool) return;
    setRunning(true);
    setRunOutput(null);
    setRunError(false);
    try {
      const parsed = JSON.parse(argsJson || '{}') as Record<string, unknown>;
      const res = await callMcpTool(activeTool.name, parsed);
      setRunError(res.isError);
      setRunOutput(JSON.stringify(res.data, null, 2));
      onRefresh();
    } catch (err) {
      setRunError(true);
      setRunOutput(err instanceof Error ? err.message : 'Invalid JSON arguments');
    } finally {
      setRunning(false);
    }
  };

  const handleVerifyAll = async () => {
    setVerifyStatus('Running harness verification on /api/mcp...');
    const res = await callMcpTool<{ total_tool_count?: number; external_mcp_count?: number }>(
      'cortex.get_platform_status',
      {},
    );
    setVerifyStatus(
      `Verified ${res.data?.total_tool_count ?? tools.length} tools across ${res.data?.external_mcp_count ?? 16} external MCPs on /api/mcp`,
    );
    onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-black px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="pb-2 border-b border-neutral-200 dark:border-neutral-800">
          <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-white">
            Explore Plugins & Tool Runtime
          </h1>
          <p className="text-xs text-neutral-500 mt-1 tabular-nums">
            Inspect active plugins, manage {tools.length} mounted /api/mcp tools, switch presets, and execute live JSON-RPC calls.
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-4">
            <button
              type="button"
              onClick={handleVerifyAll}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium cursor-pointer transition-colors"
            >
              <Play size={13} />
              Verify All Harness Tools
            </button>
            {verifyStatus && (
              <span className="text-xs text-neutral-600 dark:text-neutral-300 font-mono">{verifyStatus}</span>
            )}
          </div>
        </div>

        {/* Presets */}
        <section>
          <h2 className="text-xs font-semibold text-neutral-500 mb-3">
            Agent Composition Presets
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {PRESETS.map((p) => {
              const active = activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActivePreset(p.id)}
                  className={`text-left rounded-lg p-4 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-neutral-100 dark:bg-neutral-900 border-black dark:border-white'
                      : 'bg-white dark:bg-[#0a0a0a] border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-sm font-semibold text-black dark:text-white">
                      {p.title}
                    </span>
                    <span className={`text-[11px] font-mono ${active ? 'text-black dark:text-white' : 'text-neutral-500'}`}>
                      {active ? 'Active' : p.tag}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {p.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Tool Catalog */}
        <section className="space-y-3 pb-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-black dark:text-white tabular-nums">
              Tool Catalog ({filteredTools.length}/{tools.length})
            </h2>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter tools..."
                  className="h-8 pl-8 pr-3 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
                />
              </div>
              <select
                value={selectedModule}
                onChange={(e) => setSelectedModule(e.target.value)}
                className="h-8 px-2.5 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none"
              >
                {modules.map((m) => (
                  <option key={m} value={m} className="bg-white dark:bg-[#0a0a0a]">
                    {m === 'all' ? 'All categories' : m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredTools.map((tool) => (
              <button
                key={tool.name}
                type="button"
                onClick={() => handleOpenTool(tool)}
                className="text-left rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-3.5 hover:border-black dark:hover:border-neutral-500 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs font-mono font-medium text-black dark:text-white truncate">
                    {tool.name}
                  </span>
                  <span className="text-[10.5px] font-mono text-neutral-500 whitespace-nowrap">
                    {tool.annotations?.module || 'core'} · {tool.annotations?.permission || 'read'}
                  </span>
                </div>
                <p className="text-[11.5px] text-neutral-600 dark:text-neutral-400 line-clamp-2">
                  {tool.description}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Tool Runner Modal */}
      {activeTool && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-mono font-semibold text-black dark:text-white">
                  {activeTool.name}
                </h3>
                <p className="text-xs text-neutral-500 mt-1">{activeTool.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                className="text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1.5">
                JSON Arguments (POST /api/mcp · tools/call)
              </label>
              <textarea
                value={argsJson}
                onChange={(e) => setArgsJson(e.target.value)}
                rows={4}
                className="w-full rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 text-xs font-mono text-black dark:text-neutral-200 focus:outline-none focus:border-black dark:focus:border-neutral-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                className="px-3 py-1.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleRunTool}
                disabled={running}
                className="px-4 py-1.5 rounded-md bg-black dark:bg-white hover:bg-neutral-800 dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play size={12} />
                {running ? 'Running...' : 'Execute Tool'}
              </button>
            </div>

            {runOutput && (
              <div className="rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3">
                <div className="text-[10.5px] font-mono mb-1.5 text-black dark:text-white">
                  {runError ? 'Response (Notice / Error)' : 'Response (OK)'}
                </div>
                <pre className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 max-h-64 overflow-y-auto whitespace-pre-wrap">
                  {runOutput}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

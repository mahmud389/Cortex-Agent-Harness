import { useState } from 'react';
import {
  ArrowUp,
  Bookmark,
  Brain,
  Download,
  Globe,
  Image,
  KeyRound,
  Lightbulb,
  Paperclip,
  Server,
  Settings,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import { AgentLifecycleCard, detectLifecycleEvent } from './AgentLifecycleCard';
import type { AppView, ChatMessage } from '../types/cortex';
import { callMcpTool } from '../lib/mcpClient';

interface ChatViewProps {
  messages: ChatMessage[];
  onAddMessage: (msg: ChatMessage) => void;
  onNavigate: (view: AppView) => void;
  mcpCount: number;
  memoryCount: number;
  filesCount: number;
  userName: string;
  onRefreshData: () => void;
}

export function ChatView({
  messages,
  onAddMessage,
  onNavigate,
  mcpCount,
  memoryCount,
  filesCount,
  userName,
  onRefreshData,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [showNotice, setShowNotice] = useState(true);
  const [sending, setSending] = useState(false);
  const [preset, setPreset] = useState('Standard');

  const handleSend = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);

    onAddMessage({
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    });

    const lower = text.toLowerCase();
    try {
      let toolName = 'cortex.get_platform_status';
      const args: Record<string, unknown> = {};
      if (lower.includes('mcp') || lower.includes('16') || lower.includes('list')) {
        toolName = 'cortex.list_external_mcps';
      } else if (lower.includes('verify') || lower.includes('github') || lower.includes('vercel')) {
        toolName = 'cortex.verify_connections';
      } else if (lower.includes('env') || lower.includes('secret')) {
        toolName = 'get_env_status';
      }

      const res = await callMcpTool(toolName, args);
      onAddMessage({
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.isError
          ? `Tool "${toolName}" returned a verification notice from /api/mcp.`
          : `Executed "${toolName}" on /api/mcp successfully.`,
        timestamp: new Date().toISOString(),
        toolResult: {
          tool: toolName,
          ok: !res.isError,
          data: res.data,
        },
      });
      onRefreshData();
    } catch (err) {
      onAddMessage({
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: err instanceof Error ? err.message : 'Failed to reach /api/mcp.',
        timestamp: new Date().toISOString(),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-screen bg-white dark:bg-black relative overflow-hidden">
      {/* Top Toolbar */}
      <header className="h-14 px-5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white">
            <CortexLogo size="xs" variant="symbol" />
            <span>Cortex Agent Harness</span>
            <span className="text-neutral-400">·</span>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="bg-transparent text-neutral-600 dark:text-neutral-300 focus:outline-none cursor-pointer"
            >
              <option value="Standard" className="bg-white dark:bg-[#0a0a0a]">Standard</option>
              <option value="PTC Code Mode" className="bg-white dark:bg-[#0a0a0a]">PTC Code Mode</option>
              <option value="Minimal" className="bg-white dark:bg-[#0a0a0a]">Minimal</option>
              <option value="Creator Mode" className="bg-white dark:bg-[#0a0a0a]">Creator Mode</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            Export chat
          </button>
          <button
            type="button"
            onClick={() => onNavigate('hub')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:border-black dark:hover:border-neutral-600 transition-colors cursor-pointer whitespace-nowrap"
          >
            <KeyRound size={13} />
            MCP · BYOK
          </button>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            Inspector
          </button>
        </div>
      </header>

      {/* Top-Right Notice Card */}
      {showNotice && (
        <div className="hidden md:block absolute top-16 right-5 z-10 w-[320px] rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 shadow-lg">
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <CortexLogo size="sm" variant="symbol" />
              <span className="text-xs font-semibold text-black dark:text-white">
                MCP & BYOK Workspace
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowNotice(false)}
              className="text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
          <p className="text-[11.5px] leading-relaxed text-neutral-600 dark:text-neutral-400 mb-3">
            Manage all 16 MCP integrations, PKCE consent sessions, and GitHub/Vercel verification directly from the workspace.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('oauth')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-[11px] font-medium cursor-pointer transition-colors"
            >
              <KeyRound size={12} />
              OAuth Center
            </button>
            <button
              type="button"
              onClick={() => onNavigate('hub')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-200 text-[11px] font-medium cursor-pointer transition-colors"
            >
              <Server size={12} />
              Manage MCPs ({mcpCount}/16)
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 flex flex-col">
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center max-w-2xl w-full mx-auto py-8">
            <div className="mb-5">
              <CortexLogo size="xl" variant="symbol" pulse />
            </div>
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-neutral-500 mb-2">
              AIRCIMPco · Cortex Agent Harness
            </p>
            <p className="text-neutral-500 dark:text-neutral-400 text-sm font-medium mb-1">
              Hello, {userName}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-black dark:text-white mb-7 text-center">
              How can I assist you today?
            </h1>

            {/* Composer Box */}
            <div className="w-full rounded-lg bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 focus-within:border-black dark:focus-within:border-neutral-500 transition-colors">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Ask me anything... (try: status, list 16 mcps, verify connections, env status)"
                rows={2}
                className="w-full bg-transparent text-sm text-black dark:text-white placeholder:text-neutral-500 resize-none focus:outline-none"
              />
              <div className="flex items-center justify-between pt-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSend('Check platform status and /api/mcp readiness')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer transition-colors"
                  >
                    <Sparkles size={12} />
                    Deeper Research
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('files')}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 cursor-pointer"
                    title="Workspace Files"
                  >
                    <Image size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('library')}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 cursor-pointer"
                    title="Saved Prompts"
                  >
                    <Lightbulb size={14} />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('terminal')}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 cursor-pointer"
                    title="Sandbox Terminal"
                  >
                    <Terminal size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('oauth')}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 cursor-pointer"
                    title="OAuth 2.0 Settings"
                  >
                    <Settings size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('hub')}
                    className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-900 cursor-pointer"
                    title="Connected MCPs"
                  >
                    <Globe size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={sending || !input.trim()}
                    className="w-7 h-7 rounded-full bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 disabled:opacity-30 text-white dark:text-black flex items-center justify-center transition-colors cursor-pointer"
                    aria-label="Send message"
                  >
                    <ArrowUp size={14} />
                  </button>
                </div>
              </div>
            </div>

            {/* Composer Helper Row */}
            <div className="w-full flex items-center justify-between pt-2.5 pb-7 text-xs text-neutral-500">
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="inline-flex items-center gap-1.5 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <Bookmark size={12} />
                Saved prompts
              </button>
              <button
                type="button"
                onClick={() => onNavigate('files')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-neutral-500 cursor-pointer transition-colors"
              >
                <Paperclip size={12} />
                Attach file
              </button>
            </div>

            {/* 3 Quick Action Cards */}
            <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => onNavigate('hub')}
                className="text-left rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 hover:border-black dark:hover:border-neutral-500 transition-colors cursor-pointer"
              >
                <Server size={16} className="text-black dark:text-white mb-3" />
                <div className="text-xs font-semibold text-black dark:text-white mb-1">
                  MCP Hub & Apps
                </div>
                <p className="text-[11px] leading-relaxed text-neutral-500">
                  {mcpCount} MCP servers routed via /api/mcp with PKCE consent & verification.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('terminal')}
                className="text-left rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 hover:border-black dark:hover:border-neutral-500 transition-colors cursor-pointer"
              >
                <Terminal size={16} className="text-black dark:text-white mb-3" />
                <div className="text-xs font-semibold text-black dark:text-white mb-1">
                  Sandbox Terminal
                </div>
                <p className="text-[11px] leading-relaxed text-neutral-500">
                  Inspect workspace files, check MCP readiness, and run safe diagnostics ({filesCount} files).
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="text-left rounded-lg bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-4 hover:border-black dark:hover:border-neutral-500 transition-colors cursor-pointer"
              >
                <Brain size={16} className="text-black dark:text-white mb-3" />
                <div className="text-xs font-semibold text-black dark:text-white mb-1">
                  AI Memory
                </div>
                <p className="text-[11px] leading-relaxed text-neutral-500">
                  Manage persistent context injected across sessions ({memoryCount} stored).
                </p>
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-3xl w-full mx-auto py-6 space-y-4 flex-1">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-lg p-4 border ${
                  m.role === 'user'
                    ? 'bg-neutral-100 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 ml-12'
                    : 'bg-white dark:bg-[#0a0a0a] border-neutral-200 dark:border-neutral-800 mr-6'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-1.5">
                  <span className="font-medium text-black dark:text-white">
                    {m.role === 'user' ? userName : 'Cortex Agent'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {new Date(m.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-sm text-black dark:text-[#ededed] leading-relaxed">
                  {m.content}
                </p>
                {m.toolResult && (() => {
                  const lifecycle = detectLifecycleEvent(m.toolResult.tool, m.toolResult.data);
                  if (lifecycle) {
                    return (
                      <div className="mt-3">
                        <AgentLifecycleCard event={lifecycle} />
                      </div>
                    );
                  }
                  return (
                    <div className="mt-3 rounded-md bg-[#fafafa] dark:bg-black border border-neutral-200 dark:border-neutral-800 p-3 overflow-x-auto">
                      <div className="flex items-center justify-between text-[11px] font-mono mb-2">
                        <span className="text-black dark:text-white">{m.toolResult.tool}</span>
                        <span className="text-neutral-600 dark:text-neutral-400">
                          {m.toolResult.ok ? 'OK' : 'ACTION REQUIRED'}
                        </span>
                      </div>
                      <pre className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 leading-relaxed max-h-64 overflow-y-auto">
                        {JSON.stringify(m.toolResult.data, null, 2)}
                      </pre>
                    </div>
                  );
                })()}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer Info */}
      <footer className="px-6 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-[11px] text-neutral-500 shrink-0">
        <div className="font-mono tabular-nums">
          {memoryCount} memories · {filesCount} files · {mcpCount}/16 MCPs · /api/mcp
        </div>
        {messages.length > 0 && (
          <div className="flex items-center gap-2 max-w-md w-full justify-end">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSend();
              }}
              placeholder="Send another MCP command..."
              className="flex-1 h-8 px-3 rounded-md bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-white focus:outline-none focus:border-black dark:focus:border-neutral-500"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={sending || !input.trim()}
              className="h-8 px-3 rounded-md bg-black dark:bg-white text-white dark:text-black text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              Run
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}

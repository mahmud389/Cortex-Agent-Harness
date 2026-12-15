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
  Plus,
  Server,
  Settings,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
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
      let args: Record<string, unknown> = {};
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
    <div className="flex-1 flex flex-col h-screen bg-[#f8fafc] dark:bg-[#0b0c12] relative overflow-hidden">
      {/* Top Toolbar */}
      <header className="h-14 px-5 border-b border-slate-200 dark:border-[#1a1d2d] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] text-xs font-medium text-slate-900 dark:text-slate-100">
            <CortexLogo size="sm" showText={false} />
            <span>Cortex</span>
            <span className="text-slate-500">·</span>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="bg-transparent text-slate-600 dark:text-slate-300 focus:outline-none cursor-pointer"
            >
              <option value="Standard" className="bg-[#131622]">Standard</option>
              <option value="PTC Code Mode" className="bg-[#131622]">PTC Code Mode</option>
              <option value="Minimal" className="bg-[#131622]">Minimal</option>
              <option value="Creator Mode" className="bg-[#131622]">Creator Mode</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] text-xs text-slate-700 dark:text-slate-300 hover:border-[#8b7cf6]/50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            Export chat
          </button>
          <button
            type="button"
            onClick={() => onNavigate('hub')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8b7cf6]/15 border border-[#8b7cf6]/40 text-xs font-medium text-[#a79bfa] hover:bg-[#8b7cf6]/25 transition-colors cursor-pointer whitespace-nowrap"
          >
            <KeyRound size={13} />
            MCP · BYOK
          </button>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            Inspector
          </button>
        </div>
      </header>

      {/* Top-Right Notice Card */}
      {showNotice && (
        <div className="hidden md:block absolute top-16 right-5 z-10 w-[320px] rounded-xl bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] p-4 shadow-xl">
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-md cortex-logo-mark flex items-center justify-center text-white">
                <Plus size={13} strokeWidth={2.5} />
              </div>
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                MCP & BYOK Workspace
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowNotice(false)}
              className="text-slate-500 hover:text-slate-200 cursor-pointer"
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
          <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400 mb-3">
            Manage all 16 MCP integrations, PKCE consent sessions, and GitHub/Vercel verification directly from the workspace.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('oauth')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#8b7cf6] hover:bg-[#9c8ffa] text-white text-[11px] font-medium cursor-pointer transition-colors"
            >
              <KeyRound size={12} />
              OAuth Center
            </button>
            <button
              type="button"
              onClick={() => onNavigate('hub')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1a1e2f] border border-slate-200 dark:border-[#2a2f47] text-slate-700 dark:text-slate-200 text-[11px] font-medium cursor-pointer transition-colors"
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
            <div className="w-16 h-16 rounded-full cortex-orb mb-6" />
            <p className="text-[#8b7cf6] dark:text-[#a79bfa] text-lg font-medium mb-1">
              Hello, {userName}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white mb-7 text-center">
              How can I assist you today?
            </h1>

            {/* Composer Box */}
            <div className="w-full rounded-2xl bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#282d47] p-4 shadow-sm focus-within:border-[#8b7cf6] transition-colors">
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
                className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 resize-none focus:outline-none"
              />
              <div className="flex items-center justify-between pt-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSend('Check platform status and /api/mcp readiness')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1a1e2e] border border-slate-200 dark:border-[#262b42] text-xs text-slate-700 dark:text-slate-300 hover:border-[#8b7cf6]/50 cursor-pointer transition-colors"
                  >
                    <Sparkles size={12} className="text-[#8b7cf6]" />
                    Deeper Research
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('files')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2e] cursor-pointer"
                    title="Workspace Files"
                  >
                    <Image size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('library')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2e] cursor-pointer"
                    title="Saved Prompts"
                  >
                    <Lightbulb size={14} />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigate('terminal')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2e] cursor-pointer"
                    title="Sandbox Terminal"
                  >
                    <Terminal size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('oauth')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2e] cursor-pointer"
                    title="OAuth 2.0 Settings"
                  >
                    <Settings size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('hub')}
                    className="p-1.5 rounded-lg text-[#a79bfa] hover:bg-[#8b7cf6]/15 cursor-pointer"
                    title="Connected MCPs"
                  >
                    <Globe size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSend()}
                    disabled={sending || !input.trim()}
                    className="w-7 h-7 rounded-full bg-[#8b7cf6] hover:bg-[#9c8ffa] disabled:opacity-40 text-white flex items-center justify-center transition-colors cursor-pointer"
                    aria-label="Send message"
                  >
                    <ArrowUp size={14} />
                  </button>
                </div>
              </div>
            </div>

            {/* Composer Helper Row */}
            <div className="w-full flex items-center justify-between pt-2.5 pb-7 text-xs text-slate-500">
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="inline-flex items-center gap-1.5 hover:text-slate-300 cursor-pointer"
              >
                <Bookmark size={12} />
                Saved prompts
              </button>
              <button
                type="button"
                onClick={() => onNavigate('files')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] hover:border-[#8b7cf6]/40 cursor-pointer"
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
                className="text-left rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#1f2336] p-4 hover:border-[#8b7cf6]/50 transition-colors cursor-pointer"
              >
                <Server size={16} className="text-[#8b7cf6] mb-3" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  MCP Hub & Apps
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  {mcpCount} MCP servers routed via /api/mcp with PKCE consent & verification.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('terminal')}
                className="text-left rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#1f2336] p-4 hover:border-[#8b7cf6]/50 transition-colors cursor-pointer"
              >
                <Terminal size={16} className="text-[#8b7cf6] mb-3" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Sandbox Terminal
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Inspect workspace files, check MCP readiness, and run safe diagnostics ({filesCount} files).
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="text-left rounded-xl bg-white dark:bg-[#11131e] border border-slate-200 dark:border-[#1f2336] p-4 hover:border-[#8b7cf6]/50 transition-colors cursor-pointer"
              >
                <Brain size={16} className="text-[#8b7cf6] mb-3" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  AI Memory
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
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
                className={`rounded-xl p-4 border ${
                  m.role === 'user'
                    ? 'bg-[#8b7cf6]/10 border-[#8b7cf6]/30 ml-12'
                    : 'bg-white dark:bg-[#131622] border-slate-200 dark:border-[#212538] mr-6'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
                  <span className="font-medium text-slate-300">
                    {m.role === 'user' ? userName : 'Cortex Agent'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {new Date(m.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                  {m.content}
                </p>
                {m.toolResult && (
                  <div className="mt-3 rounded-lg bg-slate-950 border border-[#23273b] p-3 overflow-x-auto">
                    <div className="flex items-center justify-between text-[11px] font-mono mb-2">
                      <span className="text-[#a79bfa]">{m.toolResult.tool}</span>
                      <span className={m.toolResult.ok ? 'text-emerald-400' : 'text-amber-400'}>
                        {m.toolResult.ok ? 'OK' : 'ACTION REQUIRED'}
                      </span>
                    </div>
                    <pre className="text-[11px] font-mono text-slate-300 leading-relaxed max-h-64 overflow-y-auto">
                      {JSON.stringify(m.toolResult.data, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Footer Info (matches screenshot 1) */}
      <footer className="px-6 py-3 border-t border-slate-200/60 dark:border-[#181b2a] flex items-center justify-between text-[11px] text-slate-500 shrink-0">
        <div className="font-mono tabular-nums">
          {memoryCount} memories · {filesCount} files · {mcpCount}/16 MCPs · /api/mcp ready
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
              className="flex-1 h-8 px-3 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#24283d] text-xs text-slate-100 focus:outline-none focus:border-[#8b7cf6]"
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={sending || !input.trim()}
              className="h-8 px-3 rounded-lg bg-[#8b7cf6] text-white text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              Run
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}

import { useState } from 'react';
import { Folder, Play, RotateCcw, Terminal as TerminalIcon } from 'lucide-react';
import type { WorkspaceFile } from '../types/cortex';
import { callMcpTool } from '../lib/mcpClient';

interface TerminalViewProps {
  files: WorkspaceFile[];
  onRefresh: () => void;
}

interface TermLine {
  id: string;
  cmd: string;
  output: string;
}

const QUICK_COMMANDS = ['ls -la', 'find', 'git status', 'mcp status', 'verify', 'help'];

export function TerminalView({ files, onRefresh }: TerminalViewProps) {
  const [command, setCommand] = useState('');
  const [lines, setLines] = useState<TermLine[]>([]);

  const runCommand = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    setCommand('');

    let output = '';
    if (cmd === 'help') {
      output = [
        'Available sandbox commands:',
        '  ls -la       List files in /workspace',
        '  find         Print recursive workspace tree',
        '  git status   Show repository & GitHub PKCE status',
        '  mcp status   Query /api/mcp cortex.get_platform_status',
        '  verify       Run cortex.verify_connections',
        '  clear        Clear terminal history',
      ].join('\n');
    } else if (cmd === 'clear') {
      setLines([]);
      return;
    } else if (cmd === 'ls -la' || cmd === 'ls') {
      output =
        files.length === 0
          ? 'drwxr-xr-x  0 cortex  staff  0  /workspace (empty)'
          : files
              .map((f) => `-rw-r--r--  1 cortex  staff  ${String(f.content.length).padStart(5)}  ${f.path}`)
              .join('\n');
    } else if (cmd === 'find') {
      output = files.length === 0 ? '/workspace' : files.map((f) => `/workspace/${f.path}`).join('\n');
    } else if (cmd === 'git status') {
      const res = await callMcpTool('github.verify_pkce_connection');
      output = JSON.stringify(res.data, null, 2);
      onRefresh();
    } else if (cmd === 'mcp status') {
      const res = await callMcpTool('cortex.get_platform_status');
      output = JSON.stringify(res.data, null, 2);
      onRefresh();
    } else if (cmd === 'verify') {
      const res = await callMcpTool('cortex.verify_connections', {
        verify_github_pkce: true,
        verify_vercel_client_id: true,
      });
      output = JSON.stringify(res.data, null, 2);
      onRefresh();
    } else {
      output = `Command not recognized in sandbox: "${cmd}". Type "help" for available commands.`;
    }

    setLines((prev) => [...prev, { id: `t_${Date.now()}_${prev.length}`, cmd, output }]);
  };

  return (
    <div className="flex-1 flex flex-col h-screen bg-[#f8fafc] dark:bg-[#0b0c12] px-5 sm:px-8 py-6 overflow-hidden">
      <div className="max-w-5xl w-full mx-auto flex flex-col flex-1 min-h-0 space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Sandbox Terminal
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            Virtual safe shell bound directly to your Cortex session workspace ({files.length} files).
          </p>
          <div className="flex items-center gap-2 mt-3">
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] text-xs font-mono text-slate-300">
              <Folder size={13} className="text-[#8b7cf6]" />
              /workspace
            </div>
            <button
              type="button"
              onClick={() => setLines([])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              <RotateCcw size={13} />
              Clear
            </button>
          </div>
        </div>

        {/* Quick Commands */}
        <div className="flex flex-wrap gap-2">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => runCommand(cmd)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-[#131622] border border-slate-200 dark:border-[#23273a] text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:border-[#8b7cf6]/60 cursor-pointer transition-colors"
            >
              <Play size={10} className="text-[#8b7cf6]" />
              {cmd}
            </button>
          ))}
        </div>

        {/* Terminal Window */}
        <div className="flex-1 min-h-0 flex flex-col rounded-xl bg-[#07080d] border border-[#1f2336] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1c2032] flex items-center justify-between text-[11px] font-mono text-slate-500">
            <div className="inline-flex items-center gap-2">
              <TerminalIcon size={12} className="text-[#8b7cf6]" />
              <span className="text-slate-300">cortex-sandbox</span>
              <span>·</span>
              <span>MCP Diagnostics</span>
            </div>
            <span className="tabular-nums">{lines.length} commands</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-3">
            <div className="text-slate-400">
              <div className="text-emerald-400 mb-1">Cortex Sandbox Shell initialized.</div>
              <div>
                Try <span className="text-[#a79bfa]">ls -la</span>,{' '}
                <span className="text-[#a79bfa]">mcp status</span>,{' '}
                <span className="text-[#a79bfa]">verify</span>, or{' '}
                <span className="text-[#a79bfa]">help</span>.
              </div>
            </div>

            {lines.map((line) => (
              <div key={line.id} className="space-y-1">
                <div className="text-[#a79bfa]">
                  cortex:~$ <span className="text-slate-100">{line.cmd}</span>
                </div>
                <pre className="text-slate-300 whitespace-pre-wrap leading-relaxed pl-2">
                  {line.output}
                </pre>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runCommand(command);
            }}
            className="px-3 py-2.5 border-t border-[#1c2032] flex items-center gap-2"
          >
            <span className="font-mono text-xs text-[#a79bfa] shrink-0">cortex:~$</span>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Enter command..."
              className="flex-1 bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
            <button
              type="submit"
              className="px-3 py-1 rounded-md bg-[#1e2236] hover:bg-[#8b7cf6] text-slate-200 hover:text-white text-[11px] font-mono transition-colors cursor-pointer"
            >
              Run ↵
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

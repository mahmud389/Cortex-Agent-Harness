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
    <div className="flex-1 flex flex-col h-screen bg-white dark:bg-black px-5 sm:px-8 py-6 overflow-hidden">
      <div className="max-w-5xl w-full mx-auto flex flex-col flex-1 min-h-0 space-y-4">
        <div className="pb-2 border-b border-neutral-200 dark:border-neutral-800">
          <h1 className="text-2xl font-semibold tracking-tight text-black dark:text-white">
            Sandbox Terminal
          </h1>
          <p className="text-xs text-neutral-500 mt-1 tabular-nums">
            Virtual safe shell bound directly to your Cortex session workspace ({files.length} files).
          </p>
          <div className="flex items-center gap-2 mt-3">
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-black dark:text-neutral-200">
              <Folder size={13} />
              /workspace
            </div>
            <button
              type="button"
              onClick={() => setLines([])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#fafafa] dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-700 dark:text-neutral-300 hover:border-black dark:hover:border-neutral-500 cursor-pointer transition-colors"
            >
              <Play size={10} />
              {cmd}
            </button>
          ))}
        </div>

        {/* Terminal Window */}
        <div className="flex-1 min-h-0 flex flex-col rounded-lg bg-[#050505] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between text-[11px] font-mono text-neutral-500">
            <div className="inline-flex items-center gap-2">
              <TerminalIcon size={12} className="text-white" />
              <span className="text-neutral-200">cortex-sandbox</span>
              <span>·</span>
              <span>MCP Diagnostics</span>
            </div>
            <span className="tabular-nums">{lines.length} commands</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-3">
            <div className="text-neutral-400">
              <div className="text-white mb-1">Cortex Sandbox Shell initialized.</div>
              <div>
                Try <span className="text-neutral-200">ls -la</span>,{' '}
                <span className="text-neutral-200">mcp status</span>,{' '}
                <span className="text-neutral-200">verify</span>, or{' '}
                <span className="text-neutral-200">help</span>.
              </div>
            </div>

            {lines.map((line) => (
              <div key={line.id} className="space-y-1">
                <div className="text-neutral-400">
                  cortex:~$ <span className="text-white">{line.cmd}</span>
                </div>
                <pre className="text-neutral-300 whitespace-pre-wrap leading-relaxed pl-2">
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
            className="px-3 py-2.5 border-t border-neutral-800 flex items-center gap-2"
          >
            <span className="font-mono text-xs text-neutral-400 shrink-0">cortex:~$</span>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Enter command..."
              className="flex-1 bg-transparent font-mono text-xs text-white placeholder:text-neutral-600 focus:outline-none"
            />
            <button
              type="submit"
              className="px-3 py-1 rounded bg-white hover:bg-neutral-200 text-black text-[11px] font-mono font-medium transition-colors cursor-pointer"
            >
              Run ↵
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

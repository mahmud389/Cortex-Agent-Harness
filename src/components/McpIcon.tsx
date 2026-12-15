import {
  Cloud,
  Code2,
  Database,
  FileText,
  FolderOpen,
  GitBranch,
  GitCompare,
  Globe,
  Layers,
  MessageSquare,
  MonitorCheck,
  Plus,
  Search,
  Share2,
  Terminal,
  Triangle,
} from 'lucide-react';

export function McpIcon({ id, size = 18 }: { id: string; size?: number }) {
  switch (id) {
    case 'cortex':
      return (
        <div className="w-8 h-8 rounded-lg cortex-logo-mark flex items-center justify-center text-white shrink-0">
          <Plus size={size - 2} strokeWidth={2.4} />
        </div>
      );
    case 'github':
      return (
        <div className="w-8 h-8 rounded-lg bg-[#1c202c] border border-slate-700/60 flex items-center justify-center text-slate-100 shrink-0">
          <GitBranch size={size - 2} />
        </div>
      );
    case 'vercel':
      return (
        <div className="w-8 h-8 rounded-lg bg-white text-slate-950 flex items-center justify-center shrink-0">
          <Triangle size={size - 4} className="fill-slate-950" />
        </div>
      );
    case 'google_tools':
      return (
        <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
          <Search size={size - 2} />
        </div>
      );
    case 'chromium_qa':
      return (
        <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
          <MonitorCheck size={size - 2} />
        </div>
      );
    case 'terminal':
      return (
        <div className="w-8 h-8 rounded-lg bg-slate-800/80 border border-slate-600/50 text-slate-200 flex items-center justify-center shrink-0">
          <Terminal size={size - 2} />
        </div>
      );
    case 'filesystem':
      return (
        <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
          <FolderOpen size={size - 2} />
        </div>
      );
    case 'code_intelligence':
      return (
        <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
          <Code2 size={size - 2} />
        </div>
      );
    case 'postgres':
      return (
        <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400 flex items-center justify-center shrink-0">
          <Database size={size - 2} />
        </div>
      );
    case 'cloudflare':
      return (
        <div className="w-8 h-8 rounded-lg bg-orange-500/15 border border-orange-500/30 text-orange-400 flex items-center justify-center shrink-0">
          <Cloud size={size - 2} />
        </div>
      );
    case 'linear':
      return (
        <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-500/35 text-indigo-300 flex items-center justify-center shrink-0">
          <Layers size={size - 2} />
        </div>
      );
    case 'notion':
      return (
        <div className="w-8 h-8 rounded-lg bg-slate-200/10 border border-slate-500/30 text-slate-100 flex items-center justify-center shrink-0">
          <FileText size={size - 2} />
        </div>
      );
    case 'slack':
      return (
        <div className="w-8 h-8 rounded-lg bg-fuchsia-500/15 border border-fuchsia-500/30 text-fuchsia-300 flex items-center justify-center shrink-0">
          <MessageSquare size={size - 2} />
        </div>
      );
    case 'memory_graph':
      return (
        <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-300 flex items-center justify-center shrink-0">
          <Share2 size={size - 2} />
        </div>
      );
    case 'sequential_thinking':
      return (
        <div className="w-8 h-8 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 flex items-center justify-center shrink-0">
          <GitCompare size={size - 2} />
        </div>
      );
    case 'web_fetch':
    default:
      return (
        <div className="w-8 h-8 rounded-lg bg-slate-700/30 border border-slate-600/40 text-slate-300 flex items-center justify-center shrink-0">
          <Globe size={size - 2} />
        </div>
      );
  }
}

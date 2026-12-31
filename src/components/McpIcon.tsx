import {
  Cloud,
  Code2,
  Database,
  FileText,
  Flame,
  FolderOpen,
  GitCompare,
  Globe,
  HardDrive,
  Layers,
  Mail,
  MessageSquare,
  Monitor,
  MonitorCheck,
  MonitorPlay,
  Plug,
  Search,
  Share2,
  Terminal,
  Triangle,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';

const TILE_BASE =
  'cortex-icon-shine w-8 h-8 rounded-md border flex items-center justify-center shrink-0 transition-transform duration-150';

export function McpIcon({ id, size = 18 }: { id: string; size?: number }) {
  const s = size - 2;
  if (id.startsWith('custom:')) {
    return (
      <div className={`${TILE_BASE} bg-black dark:bg-white border-black dark:border-white text-white dark:text-black`}>
        <Plug size={s} />
      </div>
    );
  }
  switch (id) {
    case 'cortex':
      return (
        <div className={`${TILE_BASE} bg-white dark:bg-black border-neutral-200 dark:border-neutral-800`}>
          <CortexLogo size="xs" variant="symbol" />
        </div>
      );
    case 'github':
      return (
        <div className={`${TILE_BASE} bg-neutral-100 dark:bg-[#111] border-neutral-200 dark:border-neutral-800 text-black dark:text-white`}>
          <svg
            width={s}
            height={s}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z"
            />
          </svg>
        </div>
      );
    case 'vercel':
      return (
        <div className={`${TILE_BASE} bg-black dark:bg-white border-black dark:border-white text-white dark:text-black`}>
          <Triangle size={size - 5} className="fill-current" />
        </div>
      );
    case 'google_gmail':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-red-600 dark:text-red-400`}>
          <Mail size={s} />
        </div>
      );
    case 'google_drive':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-emerald-600 dark:text-emerald-400`}>
          <HardDrive size={s} />
        </div>
      );
    case 'firebase':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-amber-600 dark:text-amber-400`}>
          <Flame size={s} />
        </div>
      );
    case 'google_tools':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-sky-600 dark:text-sky-400`}>
          <Search size={s} />
        </div>
      );
    case 'chromium_qa':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-emerald-600 dark:text-emerald-400`}>
          <MonitorCheck size={s} />
        </div>
      );
    case 'terminal':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-200`}>
          <Terminal size={s} />
        </div>
      );
    case 'instabox':
      return (
        <div className={`${TILE_BASE} bg-black dark:bg-white border-black dark:border-white text-white dark:text-black`}>
          <Monitor size={s} />
        </div>
      );
    case 'filesystem':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-amber-600 dark:text-amber-400`}>
          <FolderOpen size={s} />
        </div>
      );
    case 'code_intelligence':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-cyan-600 dark:text-cyan-400`}>
          <Code2 size={s} />
        </div>
      );
    case 'postgres':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-blue-600 dark:text-blue-400`}>
          <Database size={s} />
        </div>
      );
    case 'cloudflare':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-orange-600 dark:text-orange-400`}>
          <Cloud size={s} />
        </div>
      );
    case 'linear':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-indigo-600 dark:text-indigo-400`}>
          <Layers size={s} />
        </div>
      );
    case 'notion':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100`}>
          <FileText size={s} />
        </div>
      );
    case 'slack':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-fuchsia-600 dark:text-fuchsia-400`}>
          <MessageSquare size={s} />
        </div>
      );
    case 'memory_graph':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-violet-600 dark:text-violet-400`}>
          <Share2 size={s} />
        </div>
      );
    case 'sequential_thinking':
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-rose-600 dark:text-rose-400`}>
          <GitCompare size={s} />
        </div>
      );
    case 'uipc_vm':
      return (
        <div className={`${TILE_BASE} bg-black dark:bg-white border-black dark:border-white text-white dark:text-black`}>
          <MonitorPlay size={s} />
        </div>
      );
    case 'web_fetch':
    default:
      return (
        <div className={`${TILE_BASE} bg-neutral-50 dark:bg-[#0d0d0d] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300`}>
          <Globe size={s} />
        </div>
      );
  }
}

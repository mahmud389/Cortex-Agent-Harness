import {
  Compass,
  FolderOpen,
  History,
  Layers,
  LogOut,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Server,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import type { AppView } from '../types/cortex';

interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onNewChat: () => void;
  onSignOut: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  userEmail: string;
  userName: string;
}

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: typeof Server }> = [
  { id: 'hub', label: 'MCP Hub', icon: Server },
  { id: 'explore', label: 'Explore', icon: Compass },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'library', label: 'Library', icon: Layers },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'history', label: 'History', icon: History },
];

export function Sidebar({
  activeView,
  onSelectView,
  onNewChat,
  onSignOut,
  isDark,
  onToggleTheme,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  searchQuery,
  onSearchChange,
  userEmail,
  userName,
}: SidebarProps) {
  const handleSelect = (view: AppView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const sidebarContent = (isMobileDrawer: boolean) => (
    <aside
      className={`${
        !isMobileDrawer && collapsed ? 'w-[68px]' : 'w-[248px]'
      } shrink-0 bg-[#fafafa] dark:bg-[#0a0a0a] border-r border-neutral-200 dark:border-neutral-800 flex flex-col h-full transition-all duration-200 select-none`}
    >
      {/* Top Brand */}
      <div className="px-4 h-14 flex items-center justify-between border-b border-neutral-200/70 dark:border-neutral-900">
        <button
          type="button"
          onClick={() => handleSelect('chat')}
          className="cursor-pointer focus:outline-none"
          title="Cortex Home"
        >
          <CortexLogo size="sm" showText={isMobileDrawer || !collapsed} />
        </button>
        {isMobileDrawer ? (
          <button
            type="button"
            onClick={onCloseMobile}
            className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X size={16} />
          </button>
        ) : (
          !collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title="Collapse sidebar"
            >
              <PanelLeftClose size={16} />
            </button>
          )
        )}
      </div>

      {/* Primary Action */}
      <div className="px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full h-9 rounded-md bg-black hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-black text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus size={15} strokeWidth={2.2} />
          {(isMobileDrawer || !collapsed) && <span className="whitespace-nowrap">New chat</span>}
        </button>
      </div>

      {/* Search */}
      {(isMobileDrawer || !collapsed) && (
        <div className="px-3 pb-3">
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search chats"
              className="w-full h-8 pl-8 pr-9 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-500 focus:outline-none focus:border-black dark:focus:border-neutral-500 transition-colors"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-neutral-500 pointer-events-none">
              ⌘K
            </span>
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav className="px-2 space-y-0.5 flex-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              title={item.label}
              className={`w-full h-9 px-2.5 rounded-md flex items-center gap-2.5 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-neutral-200/70 dark:bg-neutral-900 text-black dark:text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 hover:text-black dark:hover:text-white'
              }`}
            >
              <Icon size={15} className="shrink-0" />
              {(isMobileDrawer || !collapsed) && <span>{item.label}</span>}
            </button>
          );
        })}

        {(isMobileDrawer || !collapsed) && (
          <div className="pt-5 px-2.5 space-y-3">
            <div>
              <div className="text-[11px] font-medium text-neutral-500 mb-1">Today</div>
              <button
                type="button"
                onClick={() => handleSelect('chat')}
                className={`w-full text-left px-2 py-1.5 rounded-md text-xs truncate cursor-pointer transition-colors ${
                  activeView === 'chat'
                    ? 'bg-neutral-200/70 dark:bg-neutral-900 text-black dark:text-white font-medium'
                    : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900/60'
                }`}
              >
                New chat
              </button>
            </div>
            <div>
              <div className="text-[11px] font-medium text-neutral-500 mb-1">7 days</div>
              <button
                type="button"
                onClick={() => handleSelect('hub')}
                className="w-full text-left px-2 py-1.5 rounded-md text-xs text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 truncate cursor-pointer transition-colors"
              >
                MCP Gateway Setup
              </button>
            </div>
          </div>
        )}
      </nav>

      {/* Footer User Row */}
      <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
        {(isMobileDrawer || !collapsed) && (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-full bg-black dark:bg-white text-white dark:text-black text-[11px] font-semibold flex items-center justify-center shrink-0">
              {userName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-black dark:text-white truncate">
                {userName}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">{userEmail}</div>
            </div>
          </div>
        )}
        <div className="flex items-center gap-0.5 shrink-0">
          {!isMobileDrawer && collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
              title="Expand sidebar"
            >
              <PanelLeftClose size={15} className="rotate-180" />
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title="Sign Out"
          >
            <LogOut size={14} />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-1.5 rounded-md text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title="Toggle theme"
          >
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden md:flex h-screen shrink-0">{sidebarContent(false)}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full shadow-2xl">{sidebarContent(true)}</div>
        </div>
      )}
    </>
  );
}

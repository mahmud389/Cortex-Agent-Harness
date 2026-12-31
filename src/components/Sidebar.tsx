import {
  Activity,
  Bot,
  Code2,
  Compass,
  Cpu,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { CortexLogo } from './CortexLogo';
import { LANGUAGE_OPTIONS, useI18n } from '../lib/i18n';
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

const NAV_GROUPS: Array<{
  titleKey: 'nav.group.workspace' | 'nav.group.engineering' | 'nav.group.system';
  items: Array<{ id: AppView; labelKey:
    | 'nav.overview'
    | 'nav.playground'
    | 'nav.studio'
    | 'nav.hub'
    | 'nav.terminal'
    | 'nav.vm'
    | 'nav.files'
    | 'nav.browser'
    | 'nav.agents'
    | 'nav.intelligence'
    | 'nav.security'
    | 'nav.observability'
    | 'nav.library'
    | 'nav.explore'
    | 'nav.oauth'
    | 'nav.history'; icon: typeof Server }>;
}> = [
  {
    titleKey: 'nav.group.workspace',
    items: [
      { id: 'overview', labelKey: 'nav.overview', icon: LayoutDashboard },
      { id: 'playground', labelKey: 'nav.playground', icon: Sparkles },
      { id: 'studio', labelKey: 'nav.studio', icon: Code2 },
      { id: 'hub', labelKey: 'nav.hub', icon: Server },
      { id: 'terminal', labelKey: 'nav.terminal', icon: Terminal },
      { id: 'vm', labelKey: 'nav.vm', icon: Monitor },
      { id: 'files', labelKey: 'nav.files', icon: FolderOpen },
      { id: 'browser', labelKey: 'nav.browser', icon: Globe },
      { id: 'agents', labelKey: 'nav.agents', icon: Bot },
    ],
  },
  {
    titleKey: 'nav.group.engineering',
    items: [
      { id: 'intelligence', labelKey: 'nav.intelligence', icon: Cpu },
      { id: 'security', labelKey: 'nav.security', icon: ShieldCheck },
      { id: 'observability', labelKey: 'nav.observability', icon: Activity },
      { id: 'library', labelKey: 'nav.library', icon: Layers },
    ],
  },
  {
    titleKey: 'nav.group.system',
    items: [
      { id: 'explore', labelKey: 'nav.explore', icon: Compass },
      { id: 'oauth', labelKey: 'nav.oauth', icon: KeyRound },
      { id: 'history', labelKey: 'nav.history', icon: History },
    ],
  },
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
  const { lang, setLang, t } = useI18n();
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
          onClick={() => handleSelect('overview')}
          className="cursor-pointer focus:outline-none flex items-center gap-2 min-w-0"
          title="AIRCIMPco — Cortex Agent Harness"
        >
          {isMobileDrawer || !collapsed ? (
            <>
              <CortexLogo size="xs" variant="lockup" />
              <span className="text-[9.5px] font-mono text-neutral-500 border border-neutral-200 dark:border-neutral-800 rounded px-1 py-0.5 shrink-0">
                4.0
              </span>
            </>
          ) : (
            <CortexLogo size="md" variant="symbol" />
          )}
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
          {(isMobileDrawer || !collapsed) && <span className="whitespace-nowrap">{t('nav.newWorkspace')}</span>}
        </button>
      </div>

      {/* Search */}
      {(isMobileDrawer || !collapsed) && (
        <div className="px-3 pb-2">
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('nav.filterPlaceholder')}
              className="w-full h-8 pl-8 pr-9 rounded-md bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 text-xs text-black dark:text-[#ededed] placeholder:text-neutral-500 focus:outline-none focus:border-black dark:focus:border-neutral-500 transition-colors"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-neutral-500 pointer-events-none">
              ⌘K
            </span>
          </div>
        </div>
      )}

      {/* Grouped Navigation */}
      <nav className="px-2 py-1 space-y-4 flex-1 overflow-y-auto">
        {NAV_GROUPS.map((group) => {
          const visible = searchQuery.trim()
            ? group.items.filter((i) =>
                t(i.labelKey).toLowerCase().includes(searchQuery.trim().toLowerCase()),
              )
            : group.items;
          if (visible.length === 0) return null;
          return (
            <div key={group.titleKey} className="space-y-0.5">
              {(isMobileDrawer || !collapsed) && (
                <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-neutral-500">
                  {t(group.titleKey)}
                </div>
              )}
              {visible.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                const label = t(item.labelKey);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    title={label}
                    className={`w-full h-8 px-2.5 rounded-md flex items-center gap-2.5 text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-neutral-200/80 dark:bg-neutral-900 text-black dark:text-white'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <Icon size={14} className="shrink-0" />
                    {(isMobileDrawer || !collapsed) && <span className="truncate">{label}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Language Switcher Row */}
      {(isMobileDrawer || !collapsed) && (
        <div className="px-3 py-2 border-t border-neutral-200/80 dark:border-neutral-900 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-neutral-500">{t('nav.language')}</span>
          <div className="inline-flex rounded-md border border-neutral-200 dark:border-neutral-800 p-0.5 bg-white dark:bg-black">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLang(opt.code)}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  lang === opt.code
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-neutral-500 hover:text-black dark:hover:text-white'
                }`}
              >
                {opt.code === 'en' ? 'EN' : opt.code === 'bn' ? 'বাংলা' : 'ES'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Brand Attribution */}
      {(isMobileDrawer || !collapsed) && (
        <div className="px-3 py-1.5 border-t border-neutral-200/60 dark:border-neutral-900 text-[10px] text-neutral-500 flex items-center justify-between">
          <span className="truncate font-medium">Cortex Agent Harness</span>
          <span className="font-mono text-[9.5px] shrink-0">AIRCIMPco</span>
        </div>
      )}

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

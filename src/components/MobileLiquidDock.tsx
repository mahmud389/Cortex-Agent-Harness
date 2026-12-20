import { Code2, LayoutDashboard, Menu, Monitor, Server, Sparkles } from 'lucide-react';
import type { AppView } from '../types/cortex';
import { useI18n } from '../lib/i18n';

interface MobileLiquidDockProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onOpenMenu: () => void;
}

export function MobileLiquidDock({
  activeView,
  onSelectView,
  onOpenMenu,
}: MobileLiquidDockProps) {
  const { t } = useI18n();

  const items: Array<{ id: AppView; label: string; icon: typeof Server }> = [
    { id: 'overview', label: t('dock.home'), icon: LayoutDashboard },
    { id: 'playground', label: t('dock.ai'), icon: Sparkles },
    { id: 'studio', label: t('dock.ide'), icon: Code2 },
    { id: 'vm', label: t('dock.vm'), icon: Monitor },
    { id: 'hub', label: t('dock.mcp'), icon: Server },
  ];

  return (
    <nav
      className="md:hidden fixed bottom-2.5 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,410px)] pb-[env(safe-area-inset-bottom)] pointer-events-none"
      aria-label="Mobile quick navigation"
    >
      <div className="liquid-glass-dock pointer-events-auto h-14 px-1.5 rounded-2xl flex items-center justify-between gap-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`min-h-[44px] flex-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95 ${
                active
                  ? 'bg-black text-white dark:bg-white dark:text-black shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Icon size={17} strokeWidth={active ? 2.2 : 1.85} />
              <span className="text-[10px] font-medium leading-none tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenMenu}
          className="min-h-[44px] w-12 shrink-0 rounded-xl flex flex-col items-center justify-center gap-0.5 text-neutral-600 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer active:scale-95"
          aria-label={t('dock.menu')}
        >
          <Menu size={17} strokeWidth={1.85} />
          <span className="text-[10px] font-medium leading-none tracking-tight whitespace-nowrap">
            {t('dock.menu')}
          </span>
        </button>
      </div>
    </nav>
  );
}

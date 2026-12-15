import { Plus } from 'lucide-react';

interface CortexLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
}

export function CortexLogo({ size = 'md', showText = true }: CortexLogoProps) {
  const dims =
    size === 'sm' ? 'w-7 h-7 rounded-lg' : size === 'lg' ? 'w-10 h-10 rounded-xl' : 'w-8 h-8 rounded-lg';
  const iconSize = size === 'sm' ? 14 : size === 'lg' ? 20 : 16;

  return (
    <div className="inline-flex items-center gap-2.5 shrink-0 select-none">
      <div
        className={`${dims} cortex-logo-mark flex items-center justify-center text-white shadow-sm shrink-0`}
      >
        <Plus size={iconSize} strokeWidth={2.5} />
      </div>
      {showText && (
        <span className="font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-[15px] whitespace-nowrap">
          Cortex
        </span>
      )}
    </div>
  );
}

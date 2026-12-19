import { Waypoints } from 'lucide-react';

interface CortexLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  animated?: boolean;
  pulse?: boolean;
}

export function CortexLogo({
  size = 'md',
  showText = true,
  animated = true,
  pulse = false,
}: CortexLogoProps) {
  const dims =
    size === 'sm'
      ? 'w-7 h-7 rounded-md'
      : size === 'xl'
        ? 'w-14 h-14 rounded-2xl'
        : size === 'lg'
          ? 'w-10 h-10 rounded-xl'
          : 'w-8 h-8 rounded-lg';
  const iconSize = size === 'sm' ? 14 : size === 'xl' ? 28 : size === 'lg' ? 20 : 16;
  const haloRadius =
    size === 'sm'
      ? 'rounded-lg'
      : size === 'xl'
        ? 'rounded-[20px]'
        : size === 'lg'
          ? 'rounded-2xl'
          : 'rounded-xl';

  return (
    <div className="inline-flex items-center gap-2.5 shrink-0 select-none">
      <div className="relative flex items-center justify-center shrink-0">
        {pulse && (
          <>
            <span className={`cortex-logo-halo ${haloRadius}`} aria-hidden="true" />
            <span
              className={`cortex-logo-halo cortex-logo-halo-delay ${haloRadius}`}
              aria-hidden="true"
            />
          </>
        )}
        <div
          className={`${dims} cortex-logo-mark ${animated ? 'cortex-logo-animated' : ''} flex items-center justify-center text-white dark:text-black shrink-0`}
        >
          <Waypoints size={iconSize} strokeWidth={2.2} className="cortex-logo-glyph" />
        </div>
      </div>
      {showText && (
        <span className="font-semibold tracking-tight text-black dark:text-white text-[15px] whitespace-nowrap">
          Cortex
        </span>
      )}
    </div>
  );
}

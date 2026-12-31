export const BRAND_NAME = 'AIRCIMPco';
export const PRODUCT_NAME = 'Cortex Agent Harness';

export const BRAND_ASSETS = {
  lockupLight: '/assets/brand/aircimp-lockup-light.png',
  lockupDark: '/assets/brand/aircimp-lockup-dark.png',
  lockupLight64: '/assets/brand/aircimp-lockup-light-64.png',
  lockupLight128: '/assets/brand/aircimp-lockup-light-128.png',
  lockupLight256: '/assets/brand/aircimp-lockup-light-256.png',
  lockupDark64: '/assets/brand/aircimp-lockup-dark-64.png',
  lockupDark128: '/assets/brand/aircimp-lockup-dark-128.png',
  lockupDark256: '/assets/brand/aircimp-lockup-dark-256.png',
  symbolLight: '/assets/brand/aircimp-symbol-light.png',
  symbolDark: '/assets/brand/aircimp-symbol-dark.png',
  symbolLight64: '/assets/brand/aircimp-symbol-light-64.png',
  symbolLight128: '/assets/brand/aircimp-symbol-light-128.png',
  symbolLight256: '/assets/brand/aircimp-symbol-light-256.png',
  symbolDark64: '/assets/brand/aircimp-symbol-dark-64.png',
  symbolDark128: '/assets/brand/aircimp-symbol-dark-128.png',
  symbolDark256: '/assets/brand/aircimp-symbol-dark-256.png',
  favicon512: '/assets/brand/favicon-512.png',
} as const;

export interface CortexLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  variant?: 'lockup' | 'symbol';
  surface?: 'auto' | 'dark' | 'light';
  animated?: boolean;
  pulse?: boolean;
  productLabel?: string;
  productLabelClassName?: string;
  className?: string;
}

const LOCKUP_HEIGHT_CLASSES: Record<NonNullable<CortexLogoProps['size']>, string> = {
  xs: 'h-[22px] w-auto',
  sm: 'h-[26px] w-auto',
  md: 'h-[30px] w-auto',
  lg: 'h-[38px] w-auto',
  xl: 'h-[48px] w-auto',
};

const SYMBOL_SIZE_CLASSES: Record<NonNullable<CortexLogoProps['size']>, string> = {
  xs: 'w-5 h-5',
  sm: 'w-7 h-7',
  md: 'w-9 h-9',
  lg: 'w-11 h-11',
  xl: 'w-16 h-16',
};

const HALO_RADIUS_CLASSES: Record<NonNullable<CortexLogoProps['size']>, string> = {
  xs: 'rounded-md',
  sm: 'rounded-lg',
  md: 'rounded-xl',
  lg: 'rounded-2xl',
  xl: 'rounded-[20px]',
};

function getSrcSet(isLockup: boolean, isLightInk: boolean, size: NonNullable<CortexLogoProps['size']>) {
  if (isLockup) {
    if (isLightInk) {
      return size === 'lg' || size === 'xl'
        ? `${BRAND_ASSETS.lockupLight128} 1x, ${BRAND_ASSETS.lockupLight256} 2x, ${BRAND_ASSETS.lockupLight} 3x`
        : `${BRAND_ASSETS.lockupLight64} 1x, ${BRAND_ASSETS.lockupLight128} 2x, ${BRAND_ASSETS.lockupLight256} 3x`;
    }
    return size === 'lg' || size === 'xl'
      ? `${BRAND_ASSETS.lockupDark128} 1x, ${BRAND_ASSETS.lockupDark256} 2x, ${BRAND_ASSETS.lockupDark} 3x`
      : `${BRAND_ASSETS.lockupDark64} 1x, ${BRAND_ASSETS.lockupDark128} 2x, ${BRAND_ASSETS.lockupDark256} 3x`;
  }
  if (isLightInk) {
    return `${BRAND_ASSETS.symbolLight64} 1x, ${BRAND_ASSETS.symbolLight128} 2x, ${BRAND_ASSETS.symbolLight256} 3x`;
  }
  return `${BRAND_ASSETS.symbolDark64} 1x, ${BRAND_ASSETS.symbolDark128} 2x, ${BRAND_ASSETS.symbolDark256} 3x`;
}

/**
 * Official AIRCIMPco brand logo component backed exclusively by multi-resolution,
 * genuinely transparent PNG assets extracted faithfully from the authoritative
 * 2K brand artwork. Always renders a single clean mark — never duplicates or distorts.
 */
export function CortexLogo({
  size = 'md',
  showText = true,
  variant,
  surface = 'auto',
  pulse = false,
  productLabel,
  productLabelClassName = 'inline-flex',
  className = '',
}: CortexLogoProps) {
  const resolvedVariant = variant ?? (showText ? 'lockup' : 'symbol');
  const isLockup = resolvedVariant === 'lockup';

  const lightSrc = isLockup ? BRAND_ASSETS.lockupLight256 : BRAND_ASSETS.symbolLight256;
  const darkSrc = isLockup ? BRAND_ASSETS.lockupDark256 : BRAND_ASSETS.symbolDark256;
  const lightSrcSet = getSrcSet(isLockup, true, size);
  const darkSrcSet = getSrcSet(isLockup, false, size);

  const intrinsicWidth = isLockup ? 1920 : 429;
  const intrinsicHeight = isLockup ? 396 : 429;
  const dimClass = isLockup ? LOCKUP_HEIGHT_CLASSES[size] : SYMBOL_SIZE_CLASSES[size];
  const imgBase = `${dimClass} max-w-none object-contain select-none pointer-events-none shrink-0`;
  const altText = isLockup ? `${BRAND_NAME} — ${PRODUCT_NAME}` : BRAND_NAME;

  const renderImages = () => {
    if (surface === 'dark') {
      return (
        <img
          src={lightSrc}
          srcSet={lightSrcSet}
          alt={altText}
          width={intrinsicWidth}
          height={intrinsicHeight}
          decoding="async"
          draggable={false}
          className={`${imgBase} block`}
        />
      );
    }
    if (surface === 'light') {
      return (
        <img
          src={darkSrc}
          srcSet={darkSrcSet}
          alt={altText}
          width={intrinsicWidth}
          height={intrinsicHeight}
          decoding="async"
          draggable={false}
          className={`${imgBase} block`}
        />
      );
    }
    return (
      <>
        <img
          src={darkSrc}
          srcSet={darkSrcSet}
          alt={altText}
          width={intrinsicWidth}
          height={intrinsicHeight}
          decoding="async"
          draggable={false}
          className={`${imgBase} block dark:hidden`}
        />
        <img
          src={lightSrc}
          srcSet={lightSrcSet}
          alt={altText}
          width={intrinsicWidth}
          height={intrinsicHeight}
          decoding="async"
          draggable={false}
          className={`${imgBase} hidden dark:block`}
        />
      </>
    );
  };

  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 select-none ${className}`}>
      <span className="relative inline-flex items-center justify-center shrink-0">
        {pulse && !isLockup && (
          <>
            <span className={`cortex-logo-halo ${HALO_RADIUS_CLASSES[size]}`} aria-hidden="true" />
            <span
              className={`cortex-logo-halo cortex-logo-halo-delay ${HALO_RADIUS_CLASSES[size]}`}
              aria-hidden="true"
            />
          </>
        )}
        {renderImages()}
      </span>
      {productLabel && (
        <span className={`${productLabelClassName} items-center gap-2.5 shrink-0`}>
          <span
            className={`h-3.5 w-px shrink-0 ${
              surface === 'dark'
                ? 'bg-neutral-700'
                : surface === 'light'
                  ? 'bg-neutral-300'
                  : 'bg-neutral-300 dark:bg-neutral-700'
            }`}
            aria-hidden="true"
          />
          <span
            className={`text-[12px] font-medium tracking-tight whitespace-nowrap ${
              surface === 'dark'
                ? 'text-neutral-300'
                : surface === 'light'
                  ? 'text-neutral-600'
                  : 'text-neutral-600 dark:text-neutral-300'
            }`}
          >
            {productLabel}
          </span>
        </span>
      )}
    </span>
  );
}

export const AircimpLogo = CortexLogo;

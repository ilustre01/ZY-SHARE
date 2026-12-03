interface ZyShareLogoProps {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

export function ZyShareLogo({ size = 32, showWordmark = true, subtitle }: ZyShareLogoProps) {
  return (
    <div className="inline-flex items-center gap-3 shrink-0">
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="zyCoreGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#7C3AED" />
          </linearGradient>
          <linearGradient id="zyFacetGrad" x1="12" y1="10" x2="30" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="100%" stopColor="#A78BFA" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="36" height="36" rx="10" fill="url(#zyCoreGrad)" fillOpacity="0.16" stroke="url(#zyCoreGrad)" strokeWidth="1.75" />
        <path
          d="M11 12.5H23.5L13.5 27.5H26"
          stroke="url(#zyFacetGrad)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M25.5 15.5L30 20L25.5 24.5"
          stroke="#E2E8F0"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-slate-800 dark:stroke-slate-100"
        />
      </svg>
      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            ZY SHARE
          </span>
          {subtitle && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap mt-0.5">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

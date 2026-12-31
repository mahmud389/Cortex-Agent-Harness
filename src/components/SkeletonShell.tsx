import { CortexLogo } from './CortexLogo';

export function SkeletonShell() {
  return (
    <div
      className="flex h-screen w-screen overflow-hidden bg-white dark:bg-black text-black dark:text-[#ededed]"
      aria-busy="true"
      aria-label="Loading AIRCIMPco Cortex Agent Harness workspace"
    >
      {/* Structured Sidebar Skeleton (Desktop) */}
      <aside className="hidden md:flex w-[248px] shrink-0 bg-[#fafafa] dark:bg-[#0a0a0a] border-r border-neutral-200 dark:border-neutral-800 flex-col p-3 gap-4">
        <div className="h-9 px-1 flex items-center gap-2.5 opacity-80">
          <CortexLogo size="xs" variant="lockup" />
        </div>

        <div className="h-9 w-full rounded-md cortex-shimmer" />
        <div className="h-8 w-full rounded-md cortex-shimmer" />

        <div className="space-y-4 flex-1 pt-2">
          {[5, 4, 3].map((count, groupIdx) => (
            <div key={groupIdx} className="space-y-2">
              <div className="h-2.5 w-16 rounded cortex-shimmer mx-2" />
              {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="h-8 px-2 flex items-center gap-2.5">
                  <div className="w-4 h-4 rounded cortex-shimmer shrink-0" />
                  <div
                    className="h-3 rounded cortex-shimmer"
                    style={{ width: `${55 + ((i * 13 + groupIdx * 11) % 35)}%` }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-full cortex-shimmer shrink-0" />
          <div className="space-y-1.5 flex-1">
            <div className="h-3 w-20 rounded cortex-shimmer" />
            <div className="h-2.5 w-28 rounded cortex-shimmer" />
          </div>
        </div>
      </aside>

      {/* Main Content Skeleton */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <div className="h-14 px-4 sm:px-8 border-b border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="md:hidden shrink-0 opacity-80">
              <CortexLogo size="xs" variant="lockup" />
            </div>
            <div className="h-4 w-40 rounded cortex-shimmer hidden md:block" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-20 rounded-lg cortex-shimmer" />
            <div className="h-8 w-8 rounded-lg cortex-shimmer hidden sm:block" />
          </div>
        </div>

        {/* Workspace Content */}
        <div className="flex-1 overflow-hidden p-5 sm:p-8">
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="space-y-2 pb-4 border-b border-neutral-200 dark:border-neutral-800">
              <div className="h-3 w-36 rounded cortex-shimmer" />
              <div className="h-7 w-72 max-w-full rounded cortex-shimmer" />
              <div className="h-3.5 w-96 max-w-full rounded cortex-shimmer" />
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3"
                >
                  <div className="h-3 w-24 rounded cortex-shimmer" />
                  <div className="h-7 w-16 rounded cortex-shimmer" />
                  <div className="h-2.5 w-28 rounded cortex-shimmer" />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-5 space-y-3">
                <div className="h-4 w-32 rounded cortex-shimmer" />
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-10 w-full rounded-lg cortex-shimmer" />
                ))}
              </div>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-5 space-y-3">
                <div className="h-4 w-28 rounded cortex-shimmer" />
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-12 w-full rounded-lg cortex-shimmer" />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Floating Dock Skeleton */}
        <div className="md:hidden fixed bottom-3 left-1/2 -translate-x-1/2 w-[min(92vw,360px)] h-14 rounded-2xl liquid-glass-dock flex items-center justify-around px-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="w-9 h-9 rounded-xl cortex-shimmer" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function CardGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="h-3 w-24 rounded cortex-shimmer" />
            <div className="h-3.5 w-3.5 rounded cortex-shimmer" />
          </div>
          <div className="h-7 w-16 rounded cortex-shimmer" />
          <div className="h-2.5 w-28 rounded cortex-shimmer" />
        </div>
      ))}
    </div>
  );
}

export function IdePanelSkeleton() {
  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-white dark:bg-black" aria-busy="true">
      <div className="hidden md:flex w-64 border-r border-neutral-200 dark:border-neutral-800 bg-[#fafafa] dark:bg-[#0a0a0a] flex-col p-3 gap-2">
        <div className="h-4 w-20 rounded cortex-shimmer mb-2" />
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="h-6 rounded cortex-shimmer"
            style={{ width: `${55 + ((i * 17) % 40)}%` }}
          />
        ))}
      </div>
      <div className="flex-1 flex flex-col p-4 gap-3">
        <div className="h-8 w-56 rounded-md cortex-shimmer" />
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className="h-3.5 rounded cortex-shimmer"
            style={{ width: `${30 + ((i * 23) % 62)}%` }}
          />
        ))}
      </div>
    </div>
  );
}

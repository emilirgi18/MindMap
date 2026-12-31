import { Skeleton } from '@emilirgi/ui'

/** The graph's shape while it loads: the header, then the box the graph draws in. */
export default function GraphLoading() {
  return (
    <div aria-busy="true" className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-4 md:px-6 md:pt-6">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="w-40" />
      </div>
      <div className="mx-4 mb-4 mt-6 grid min-h-0 flex-1 place-items-center rounded-panel border border-line bg-surface md:mx-6 md:mb-6">
        <p className="text-small text-muted">Loading the graph</p>
      </div>
    </div>
  )
}

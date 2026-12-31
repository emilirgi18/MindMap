import { Skeleton } from '@emilirgi/ui'

/** The timeline's shape while it loads: the header, then a list of numbered rows. */
export default function TimelineLoading() {
  return (
    <div aria-busy="true" className="flex h-full min-h-0 flex-col overflow-hidden">
      <span className="sr-only">Loading the timeline</span>
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-4 md:px-6 md:pt-6">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="w-20" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-4 pb-6 pt-6 md:px-6">
        <div className="flex max-w-3xl flex-col rounded-box border border-line bg-surface">
          {[4, 3, 4, 2, 3].map((width, row) => (
            <div key={row} className="flex min-h-14 items-center gap-3 border-b border-line px-4 py-2 last:border-b-0">
              <Skeleton className="size-4" />
              <Skeleton className="w-6" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className={['w-1/3', 'w-1/2', 'w-2/5', 'w-1/4', 'w-1/3'][row]} />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

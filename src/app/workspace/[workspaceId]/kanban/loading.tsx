import { Skeleton } from '@emilirgi/ui'

/** The board's shape while it loads: the header, then three columns of cards. */
export default function KanbanLoading() {
  return (
    <div aria-busy="true" className="flex h-full min-h-0 flex-col overflow-hidden">
      <span className="sr-only">Loading the board</span>
      <div className="flex shrink-0 items-start justify-between gap-6 px-4 pt-4 md:px-6 md:pt-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="w-36" />
        </div>
        <Skeleton className="h-10 w-32" />
      </div>
      <div className="flex min-h-0 flex-1 items-start gap-4 overflow-hidden p-4 md:p-6">
        {[3, 2, 1].map((cards, column) => (
          <div key={column} className="flex w-72 shrink-0 flex-col gap-2 rounded-panel bg-surface-2 p-2">
            <Skeleton className="mx-2 my-3 w-24" />
            {Array.from({ length: cards }).map((_, card) => (
              <div key={card} className="flex flex-col gap-2 rounded-box border border-line bg-surface p-3">
                <Skeleton className="w-4/5" />
                <Skeleton className="h-3 w-full" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

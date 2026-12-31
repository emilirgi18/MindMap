import { Skeleton } from '@emilirgi/ui'

/** The members page's shape while it loads: the header, then a list of people. */
export default function MembersLoading() {
  return (
    <div aria-busy="true" className="h-full overflow-hidden">
      <span className="sr-only">Loading the members</span>
      <div className="flex max-w-3xl flex-col gap-10 px-4 py-4 md:px-6 md:py-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-36" />
          <Skeleton className="w-48" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="w-20" />
          <div className="flex flex-col divide-y divide-line border-y border-line">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-3 py-4">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="w-40" />
                  <Skeleton className="h-3 w-56" />
                </div>
                <Skeleton className="w-16" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

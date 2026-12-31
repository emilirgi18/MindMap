import { Skeleton } from '@emilirgi/ui'

/** An admin page's shape while it loads: the header and its tabs, then the table. */
export default function AdminLoading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <span className="sr-only">Loading</span>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="w-56" />
      </div>
      <div className="flex gap-6 border-b border-line pb-3">
        <Skeleton className="w-14" />
        <Skeleton className="w-24" />
        <Skeleton className="w-16" />
      </div>
      <Skeleton className="h-10 w-72" />
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-center gap-4 py-3">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="w-48" />
            <Skeleton className="ml-auto w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}

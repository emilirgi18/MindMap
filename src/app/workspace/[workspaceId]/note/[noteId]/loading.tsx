import { Skeleton, SkeletonText } from '@emilirgi/ui'

/** The note screen's shape while it loads: the title and its controls, the toolbar, the text. */
export default function NoteLoading() {
  return (
    <div aria-busy="true" className="flex h-full flex-col overflow-hidden">
      <span className="sr-only">Loading the note</span>
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 px-4 pt-6 pb-3 md:px-10 md:pt-8">
        <Skeleton className="h-9 w-2/3 max-w-md" />
        <Skeleton className="w-28" />
      </div>
      <div className="flex shrink-0 items-center gap-1 border-y border-line px-4 py-2 md:px-10">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="size-8" />
        ))}
      </div>
      <div className="flex max-w-note flex-col gap-4 px-4 py-6 md:px-10">
        <SkeletonText lines={5} />
        <SkeletonText lines={3} />
      </div>
    </div>
  )
}

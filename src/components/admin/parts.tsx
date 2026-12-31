'use client'

import { Avatar, Badge, EmptyState, type DataTableLabels } from '@emilirgi/ui'

/** A person in a cell: avatar, name, and the email under it (or the email alone). */
export function PersonCell({ name, email, you }: { name: string | null; email: string; you?: boolean }) {
  const shown = name || email || 'Unknown'
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar name={shown} size="sm" decorative />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-ink">{shown}</span>
          {you && <Badge size="sm">You</Badge>}
        </span>
        {name && email ? <span className="truncate text-small text-muted">{email}</span> : null}
      </span>
    </span>
  )
}

/** The table's words: its count line in this table's nouns, and the search. */
export function tableLabels(one: string, many: string): DataTableLabels {
  const noun = (n: number) => (n === 1 ? one : many)
  return {
    search: `Search ${many}`,
    count: (shown, total, format) =>
      shown === total ? `${format(total)} ${noun(total)}` : `${format(shown)} of ${format(total)} ${many}`,
    noMatch: `No ${many} match “{words}”`,
    clearSearch: `Show all ${many}`,
  }
}

/**
 * The actions column's header: read out, not shown. Anchored in its cell, or the hidden text is placed
 * against the page and, in a table scrolled sideways on a phone, widens the page.
 */
export const actionsHeader = (
  <span className="relative">
    <span className="sr-only">Actions</span>
  </span>
)

export function TableEmpty({ title }: { title: string }) {
  return <EmptyState size="compact" headingLevel={2} title={title} />
}

/**
 * Where focus goes once a row's control takes its row away: the cell holding the same control on the
 * row after it in the table as shown, or before it, or else the table's search. A table keeps focus
 * on its rows, so focusing a control in a row is undone; a focused cell passes it on to its control.
 */
export function focusAfterRemoving(root: HTMLElement | null, attribute: string, id: string) {
  const all = [...(root?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? [])]
  const index = all.findIndex((el) => el.getAttribute(attribute) === id)
  const next = (all[index + 1] ?? all[index - 1])?.getAttribute(attribute)
  return next ? `[role="gridcell"]:has([${attribute}="${next}"])` : 'input[type="search"]'
}

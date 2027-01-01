import 'server-only'
import { parseId } from '@/lib/data/ids'
import { BadRequest, NotFound } from '@/server/errors'
import type { WorkspaceReader, WorkspaceWriter } from './scope'

// Small rules every repository applies the same way.

/** Whether this scope's actor sees restricted notes (owners and admins). Reads and writes add `restricted = false` otherwise. */
export function seesRestricted(w: Pick<WorkspaceReader | WorkspaceWriter, 'can'>): boolean {
  return w.can('note.view', { restricted: true })
}

/** An UPDATE or DELETE matched exactly one row, or NotFound: counted in matched rows, never changed ones (staff file). */
export function expectOne(result: { numUpdatedRows: bigint } | { numDeletedRows: bigint }): void {
  const n = 'numUpdatedRows' in result ? result.numUpdatedRows : result.numDeletedRows
  if (Number(n) !== 1) throw new NotFound()
}

/** The longest ordered list a reorder takes. */
export const ORDER_MAX = 500

/**
 * An ordered list of ids from a reorder: each parsed (NotFound when one isn't
 * a UUID), none twice (BadRequest), at most ORDER_MAX.
 */
export function parseOrder(values: readonly string[]): string[] {
  if (!Array.isArray(values) || values.length > ORDER_MAX) throw new BadRequest(`At most ${ORDER_MAX} items at a time.`)
  const ids = values.map((value) => {
    const id = parseId(value)
    if (id === null) throw new NotFound()
    return id
  })
  if (new Set(ids).size !== ids.length) throw new BadRequest('An item is listed twice.')
  return ids
}

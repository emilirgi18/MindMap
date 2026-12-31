import 'server-only'
import { NotFound } from '@/server/errors'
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

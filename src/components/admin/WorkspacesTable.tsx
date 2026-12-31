'use client'

import { useMemo, useRef, useState } from 'react'
import { Button, DataTable, Dialog, DialogFooter, toast, type DataTableColumn } from '@emilirgi/ui'
import { useFocusLater, WATCH_DIALOG_MS } from '@/components/useFocusLater'
import { deleteWorkspace } from '@/lib/actions/admin'
import { formatDay } from '@/lib/formatDate'
import { actionsHeader, focusAfterRemoving, PersonCell, TableEmpty, tableLabels } from './parts'

export interface AdminWorkspaceRow {
  id: string
  name: string
  ownerName: string | null
  ownerEmail: string
  members: number
  notes: number
  created: string
}

const LABELS = tableLabels('workspace', 'workspaces')

const membersLine = (n: number) => (n === 1 ? '1 member loses access' : `${n} members lose access`)
const notesLine = (n: number) => (n === 1 ? '1 note is deleted' : `${n} notes are deleted`)

/** The shared workspaces, with who owns them and how big they are; the site admin can delete one. */
export function WorkspacesTable({ rows }: { rows: AdminWorkspaceRow[] }) {
  const [target, setTarget] = useState<AdminWorkspaceRow | null>(null)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const focusLater = useFocusLater(rootRef)

  async function remove(row: AdminWorkspaceRow) {
    const after = focusAfterRemoving(rootRef.current, 'data-delete', row.id)
    const result = await deleteWorkspace(row.id).catch(() => ({ error: 'failed' }))
    if (result.error) {
      toast({ title: `“${row.name}” could not be deleted`, tone: 'danger' })
      return
    }
    focusLater(after, undefined, WATCH_DIALOG_MS)
  }

  const columns = useMemo<DataTableColumn<AdminWorkspaceRow>[]>(
    () => [
      { id: 'name', label: 'Name', isRowHeader: true, sortable: true, minWidth: 200 },
      {
        id: 'owner',
        label: 'Owner',
        sortable: true,
        minWidth: 240,
        render: (r) => <PersonCell name={r.ownerName} email={r.ownerEmail} />,
        sortValue: (r) => r.ownerName || r.ownerEmail,
        filterValue: (r) => `${r.ownerName ?? ''} ${r.ownerEmail}`,
      },
      { id: 'members', label: 'Members', align: 'end', sortable: true },
      { id: 'notes', label: 'Notes', align: 'end', sortable: true },
      {
        id: 'created',
        label: 'Created',
        sortable: true,
        render: (r) => <span className="tabular-nums">{formatDay(r.created)}</span>,
        sortValue: (r) => new Date(r.created),
        filterValue: (r) => formatDay(r.created),
      },
      {
        id: 'actions',
        label: actionsHeader,
        textValue: 'Actions',
        align: 'end',
        render: (r) => (
          <Button
            size="sm"
            variant="secondary"
            data-delete={r.id}
            aria-label={`Delete ${r.name}`}
            onPress={() => {
              setTarget(r)
              setOpen(true)
            }}
          >
            Delete
          </Button>
        ),
        filterValue: () => '',
      },
    ],
    []
  )

  return (
    <div ref={rootRef}>
      <DataTable
        aria-label="Workspaces"
        columns={columns}
        rows={rows}
        defaultSort={{ column: 'created', direction: 'descending' }}
        searchable
        labels={LABELS}
        renderEmptyState={() => <TableEmpty title="No shared workspaces yet" />}
      />
      <Dialog title={`Delete “${target?.name ?? ''}”?`} role="alertdialog" size="sm" isOpen={open} onOpenChange={setOpen}>
        {({ close }) => (
          <div className="flex flex-col gap-6">
            <p className="text-body text-muted">
              {target
                ? `${membersLine(target.members)}, and ${notesLine(target.notes)} along with its folders, board and timeline. There is no undo.`
                : null}
            </p>
            <DialogFooter>
              <Button variant="secondary" onPress={close} autoFocus>
                Cancel
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  if (target) void remove(target)
                  close()
                }}
              >
                Delete
              </Button>
            </DialogFooter>
          </div>
        )}
      </Dialog>
    </div>
  )
}

'use client'

import { useMemo, useState } from 'react'
import { Badge, Button, DataTable, toast, type DataTableColumn } from '@emilirgi/ui'
import { setUserApproved } from '@/lib/actions/admin'
import { formatDay } from '@/lib/formatDate'
import { actionsHeader, PersonCell, TableEmpty, tableLabels } from './parts'

export interface AdminUserRow {
  id: string
  name: string | null
  email: string
  approved: boolean
  joined: string
  /** The site admin's own row, which keeps its access. */
  you: boolean
}

const LABELS = tableLabels('person', 'people')

/** Everyone with an account: approve the people waiting, or take access back. */
export function UsersTable({ rows }: { rows: AdminUserRow[] }) {
  const [busy, setBusy] = useState<string | null>(null)

  const columns = useMemo<DataTableColumn<AdminUserRow>[]>(() => {
    async function change(row: AdminUserRow, approved: boolean) {
      const who = row.name || row.email
      setBusy(row.id)
      const result = await setUserApproved(row.id, approved).catch(() => ({ error: 'failed' }))
      setBusy(null)
      if (result.error) {
        toast({ title: approved ? `${who} could not be approved` : `${who}’s access could not be revoked`, tone: 'danger' })
      }
    }
    return [
      {
        id: 'name',
        label: 'Name',
        isRowHeader: true,
        sortable: true,
        minWidth: 240,
        render: (r) => <PersonCell name={r.name} email={r.email} you={r.you} />,
        sortValue: (r) => r.name || r.email,
        filterValue: (r) => `${r.name ?? ''} ${r.email}`,
      },
      {
        id: 'joined',
        label: 'Joined',
        sortable: true,
        render: (r) => <span className="tabular-nums">{formatDay(r.joined)}</span>,
        sortValue: (r) => new Date(r.joined),
        filterValue: (r) => formatDay(r.joined),
      },
      {
        id: 'status',
        label: 'Status',
        sortable: true,
        render: (r) =>
          r.approved ? (
            <Badge size="sm" tone="success" dot>
              Approved
            </Badge>
          ) : (
            <Badge size="sm" tone="warning" dot>
              Waiting
            </Badge>
          ),
        sortValue: (r) => (r.approved ? 1 : 0),
        filterValue: (r) => (r.approved ? 'Approved' : 'Waiting'),
      },
      {
        id: 'actions',
        label: actionsHeader,
        textValue: 'Actions',
        align: 'end',
        render: (r) =>
          r.you ? null : (
            <Button
              size="sm"
              variant="secondary"
              isPending={busy === r.id}
              onPress={() => void change(r, !r.approved)}
              aria-label={r.approved ? `Revoke access for ${r.name || r.email}` : `Approve ${r.name || r.email}`}
            >
              {r.approved ? 'Revoke access' : 'Approve'}
            </Button>
          ),
        filterValue: () => '',
      },
    ]
  }, [busy])

  return (
    <DataTable
      aria-label="Users"
      columns={columns}
      rows={rows}
      defaultSort={{ column: 'joined', direction: 'descending' }}
      searchable
      labels={LABELS}
      renderEmptyState={() => <TableEmpty title="No one has signed up yet" />}
    />
  )
}

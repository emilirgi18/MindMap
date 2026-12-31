'use client'

import { useMemo, useRef, useState } from 'react'
import { Badge, Button, DataTable, toast, type DataTableColumn } from '@emilirgi/ui'
import { useFocusLater, WATCH_DIALOG_MS } from '@/components/useFocusLater'
import { adminRevokeInvite } from '@/lib/actions/admin'
import { formatDay } from '@/lib/formatDate'
import { actionsHeader, focusAfterRemoving, PersonCell, TableEmpty, tableLabels } from './parts'

export type InviteStatus = 'open' | 'used' | 'expired'

export interface AdminInviteRow {
  id: string
  workspace: string
  byName: string | null
  byEmail: string
  expires: string
  /** Worked out on the server, so both renders agree. */
  status: InviteStatus
}

const LABELS = tableLabels('invite link', 'invite links')
const STATUS: Record<InviteStatus, { word: string; order: number }> = {
  open: { word: 'Open', order: 0 },
  used: { word: 'Used', order: 1 },
  expired: { word: 'Expired', order: 2 },
}

/** Every workspace's invite links, open, used or expired; the site admin can revoke an open one. */
export function InvitesTable({ rows }: { rows: AdminInviteRow[] }) {
  const [busy, setBusy] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const focusLater = useFocusLater(rootRef)

  const columns = useMemo<DataTableColumn<AdminInviteRow>[]>(() => {
    async function revoke(row: AdminInviteRow) {
      const after = focusAfterRemoving(rootRef.current, 'data-revoke', row.id)
      setBusy(row.id)
      const result = await adminRevokeInvite(row.id).catch(() => ({ error: 'failed' }))
      setBusy(null)
      if (result.error) {
        toast({ title: 'The invite link could not be revoked', tone: 'danger' })
        return
      }
      // the row goes once the page refreshes, and focus with it
      focusLater(after, undefined, WATCH_DIALOG_MS)
    }
    return [
      { id: 'workspace', label: 'Workspace', isRowHeader: true, sortable: true, minWidth: 200 },
      {
        id: 'by',
        label: 'Made by',
        sortable: true,
        minWidth: 240,
        render: (r) => <PersonCell name={r.byName} email={r.byEmail} />,
        sortValue: (r) => r.byName || r.byEmail,
        filterValue: (r) => `${r.byName ?? ''} ${r.byEmail}`,
      },
      {
        id: 'expires',
        label: 'Expires',
        sortable: true,
        render: (r) => <span className="tabular-nums">{formatDay(r.expires)}</span>,
        sortValue: (r) => new Date(r.expires),
        filterValue: (r) => formatDay(r.expires),
      },
      {
        id: 'status',
        label: 'Status',
        sortable: true,
        render: (r) => (
          <Badge size="sm" tone={r.status === 'open' ? 'success' : 'neutral'} dot={r.status === 'open'}>
            {STATUS[r.status].word}
          </Badge>
        ),
        sortValue: (r) => STATUS[r.status].order,
        filterValue: (r) => STATUS[r.status].word,
      },
      {
        id: 'actions',
        label: actionsHeader,
        textValue: 'Actions',
        align: 'end',
        render: (r) =>
          r.status === 'open' ? (
            <Button
              size="sm"
              variant="secondary"
              data-revoke={r.id}
              isPending={busy === r.id}
              aria-label={`Revoke the invite link to ${r.workspace}`}
              onPress={() => void revoke(r)}
            >
              Revoke
            </Button>
          ) : null,
        filterValue: () => '',
      },
    ]
  }, [busy, focusLater])

  return (
    <div ref={rootRef}>
      <DataTable
        aria-label="Invite links"
        columns={columns}
        rows={rows}
        searchable
        labels={LABELS}
        renderEmptyState={() => <TableEmpty title="No invite links yet" />}
      />
    </div>
  )
}

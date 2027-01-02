'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { Button, EmptyState, Heading, SegmentedControl, Text, toast } from '@emilirgi/ui'
import { AddIcon, CheckIcon, CopyIcon } from '@/components/icons'
import { useFocusLater, WATCH_DIALOG_MS } from '@/components/useFocusLater'
import { createInvite, revokeInvite } from '@/lib/actions/invites'
import { DEFAULT_INVITE_ROLE, INVITE_ROLES, parseInviteRole, type InviteRole } from '@/lib/data/roles'
import { roleLabel } from '@/lib/labels'

export interface InviteRow {
  id: string
  token: string
  /** The role the person joins with, as stored. */
  role: string
  /** Whole days until it stops working, worked out on the server so both renders agree. */
  daysLeft: number
}

interface Props {
  invites: InviteRow[]
  workspaceId: string
}

const inDays = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/**
 * Single-use links that let someone join; shown to the owner and admins, who make and revoke them.
 * Each new link carries the role picked beside New invite link: Editor, or Viewer to share read-only.
 */
export default function InvitePanel({ invites, workspaceId }: Props) {
  const [creating, startCreate] = useTransition()
  const [role, setRole] = useState<InviteRole>(DEFAULT_INVITE_ROLE)
  const roleId = useId()
  const [revoking, setRevoking] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const rootRef = useRef<HTMLElement>(null)
  const focusLater = useFocusLater(rootRef)

  function create() {
    startCreate(async () => {
      const result = await createInvite(workspaceId, role)
      if (result.error) toast({ title: 'The invite link could not be made', tone: 'danger' })
    })
  }

  async function revoke(id: string) {
    const index = invites.findIndex((i) => i.id === id)
    const neighbour = invites[index + 1] ?? invites[index - 1]
    setRevoking(id)
    const result = await revokeInvite(id, workspaceId)
    setRevoking(null)
    if (result.error) {
      toast({ title: 'The invite link could not be revoked', tone: 'danger' })
      return
    }
    // its row goes once the page refreshes, and focus with it: the next link's Revoke, or New invite link
    focusLater(neighbour ? `[data-invite="${neighbour.id}"] [data-revoke]` : '[data-new-invite]', undefined, WATCH_DIALOG_MS)
  }

  function copy(invite: InviteRow) {
    navigator.clipboard.writeText(`${window.location.origin}/invite/${invite.token}`).then(
      () => {
        setCopiedId(invite.id)
        setTimeout(() => setCopiedId((id) => (id === invite.id ? null : id)), 2000)
      },
      () => toast({ title: 'The link could not be copied', tone: 'danger' })
    )
  }

  return (
    <section ref={rootRef} aria-labelledby="invite-links" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1">
          <Heading level={2} size="card" id="invite-links">
            Invite links
          </Heading>
          <Text size="small" tone="muted">
            Each link lets one person join, as an {roleLabel('editor')} or a {roleLabel('viewer')}, who reads without
            changing anything. Links work for 7 days.
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span id={roleId} className="text-small text-muted">
            Joins as
          </span>
          <SegmentedControl
            aria-labelledby={roleId}
            size="sm"
            items={INVITE_ROLES.map((id) => ({ id, label: roleLabel(id) }))}
            selectedKey={role}
            onSelectionChange={(key) => setRole(parseInviteRole(key) ?? DEFAULT_INVITE_ROLE)}
          />
          <Button variant="secondary" onPress={create} isPending={creating} data-new-invite="">
            <AddIcon />
            New invite link
          </Button>
        </div>
      </div>

      {invites.length === 0 ? (
        <EmptyState size="compact" headingLevel={3} title="No open invite links" />
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {invites.map((invite) => {
            const end = invite.token.slice(-4)
            const copied = copiedId === invite.id
            return (
              <li key={invite.id} data-invite={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
                <div className="flex min-w-0 flex-1 basis-56 flex-col">
                  <span className="truncate font-mono text-small text-ink">…/invite/{invite.token}</span>
                  <span className="text-small text-muted">
                    {roleLabel(invite.role)} · Expires {inDays.format(invite.daysLeft, 'day')}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() => copy(invite)}
                  aria-label={copied ? 'Copied' : `Copy the link ending ${end}`}
                >
                  {copied ? <CheckIcon /> : <CopyIcon />}
                  {copied ? 'Copied' : 'Copy link'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() => void revoke(invite.id)}
                  isPending={revoking === invite.id}
                  aria-label={`Revoke the link ending ${end}`}
                  data-revoke=""
                >
                  Revoke
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <span aria-live="polite" className="sr-only">
        {copiedId ? 'Link copied' : ''}
      </span>
    </section>
  )
}

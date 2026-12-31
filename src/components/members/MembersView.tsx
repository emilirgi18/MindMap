'use client'

import { useActionState, useMemo } from 'react'
import { MemberList, type Member } from '@emilirgi/ui'
import { changeMember, type MemberFormState } from '@/lib/actions/members'
import { roleLabel } from '@/lib/labels'

export interface MemberRow {
  userId: string
  role: 'owner' | 'dm' | 'player'
  fullName: string | null
  email: string
}

interface Props {
  members: MemberRow[]
  workspaceId: string
  currentUserId: string
  /** Only the owner changes roles and removes people (row-level security checks it again). */
  isOwner: boolean
}

/** The roles the owner can give, in the order offered. */
const ROLES = [
  { id: 'dm', label: roleLabel('dm') },
  { id: 'player', label: roleLabel('player') },
]

export default function MembersView({ members, workspaceId, currentUserId, isOwner }: Props) {
  const action = useMemo(() => changeMember.bind(null, workspaceId), [workspaceId])
  const [state, formAction] = useActionState(action, {} as MemberFormState)

  const list: Member[] = members.map((m) => ({
    id: m.userId,
    name: m.fullName ?? m.email,
    email: m.fullName ? m.email : '',
    // The owner's role isn't one this list gives, so it goes in as its words: an unknown role shows as it is.
    role: m.role === 'owner' ? roleLabel('owner') : m.role,
    you: m.userId === currentUserId,
    canEdit: isOwner && m.role !== 'owner' && m.userId !== currentUserId,
  }))

  return (
    <MemberList
      members={list}
      roles={ROLES}
      canEdit={isOwner}
      action={formAction}
      message={state.message}
      tone="danger"
    />
  )
}

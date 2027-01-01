'use client'

import { useActionState, useMemo } from 'react'
import { MemberList, type Member } from '@emilirgi/ui'
import { changeMember, type MemberFormState } from '@/lib/actions/members'
import type { Role } from '@/lib/data/roles'
import { roleLabel } from '@/lib/labels'

export interface MemberRow {
  userId: string
  role: Role
  fullName: string | null
  email: string
}

interface Props {
  members: MemberRow[]
  workspaceId: string
  currentUserId: string
  /** Only the owner changes roles and removes people (member.manage checks it again). */
  isOwner: boolean
}

/** The roles the owner can give, in the order offered: the values changeMember takes. Viewer comes with DL-T27. */
const ROLES = [
  { id: 'admin', label: roleLabel('admin') },
  { id: 'editor', label: roleLabel('editor') },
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

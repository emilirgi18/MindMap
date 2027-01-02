'use client'

import { useActionState, useMemo } from 'react'
import { MemberList, type Member } from '@emilirgi/ui'
import { changeMember, type MemberFormState } from '@/lib/actions/members'
import { ASSIGNABLE_ROLES, type Role } from '@/lib/data/roles'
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
  /** May change roles and remove people: the owner (member.manage, which checks it again). */
  canManage: boolean
}

/** The roles the owner can give, in the order offered: the values changeMember takes. Several members may be admins. */
const ROLES = ASSIGNABLE_ROLES.map((id) => ({ id, label: roleLabel(id) }))

export default function MembersView({ members, workspaceId, currentUserId, canManage }: Props) {
  const action = useMemo(() => changeMember.bind(null, workspaceId), [workspaceId])
  const [state, formAction] = useActionState(action, {} as MemberFormState)

  const list: Member[] = members.map((m) => ({
    id: m.userId,
    name: m.fullName ?? m.email,
    email: m.fullName ? m.email : '',
    // The owner's role isn't one this list gives, so it goes in as its words: an unknown role shows as it is.
    role: m.role === 'owner' ? roleLabel('owner') : m.role,
    you: m.userId === currentUserId,
    canEdit: canManage && m.role !== 'owner' && m.userId !== currentUserId,
  }))

  return (
    <MemberList
      members={list}
      roles={ROLES}
      canEdit={canManage}
      action={formAction}
      message={state.message}
      tone="danger"
    />
  )
}

'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

/** What the members list shows under itself after a post: an error, or nothing. */
export type MemberFormState = { message?: string }

/** The roles this page gives. A workspace has one owner, who keeps that role. */
const ASSIGNABLE = new Set(['dm', 'player'])

/**
 * The members list's form (the kit's MemberList): `intent=role` with `member` and `role`, or
 * `intent=remove` with `member`. Row-level security decides who may: the owner, never on their own
 * row. A change that matched no row was refused, and says so.
 */
export async function changeMember(
  workspaceId: string,
  _previous: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  const intent = formData.get('intent')
  const member = formData.get('member')
  if (typeof member !== 'string' || member === '') return { message: 'Nothing was changed' }
  const supabase = await createClient()

  if (intent === 'role') {
    const role = formData.get('role')
    if (typeof role !== 'string' || !ASSIGNABLE.has(role)) return { message: 'That role can’t be given here' }
    const { data, error } = await supabase
      .from('workspace_members')
      .update({ role: role as 'dm' | 'player' })
      .eq('workspace_id', workspaceId)
      .eq('user_id', member)
      .select('user_id')
    if (error || !data?.length) return { message: 'The role could not be changed' }
  } else if (intent === 'remove') {
    const { data, error } = await supabase
      .from('workspace_members')
      .delete()
      .eq('workspace_id', workspaceId)
      .eq('user_id', member)
      .select('user_id')
    if (error || !data?.length) return { message: 'The member could not be removed' }
    revalidatePath(`/workspace/${workspaceId}`)
  } else {
    return { message: 'Nothing was changed' }
  }

  revalidatePath(`/workspace/${workspaceId}/members`)
  return {}
}

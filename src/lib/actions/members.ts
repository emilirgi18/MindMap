'use server'

import { BadRequest, NotFound } from '@/server/errors'
import * as members from '@/server/repos/members'
import { actionWrite } from '@/server/services/writes'

// The members page's writes (DL-T21), one transaction as the signed-in user.
// member.manage decides who may: the owner of a shared workspace, on anyone
// but themself, and nobody gives or takes the owner's role. Each write
// refreshes the workspace's pages, the members list among them.

/** What the members list shows under itself after a post: an error, or nothing. */
export type MemberFormState = { message?: string }

/**
 * The members list's form (the kit's MemberList): `intent=role` with `member`
 * and `role` (admin, editor or viewer), or `intent=remove` with `member`.
 */
export async function changeMember(workspaceId: string, _previous: MemberFormState, formData: FormData): Promise<MemberFormState> {
  const intent = formData.get('intent')
  const member = formData.get('member')
  const role = formData.get('role')
  const result = await actionWrite(workspaceId, async (w) => {
    if (typeof member !== 'string') throw new NotFound()
    if (intent === 'role') return members.changeRole(w, member, typeof role === 'string' ? role : '')
    if (intent === 'remove') return members.remove(w, member)
    throw new BadRequest()
  })
  return result.error === undefined ? {} : { message: result.error }
}

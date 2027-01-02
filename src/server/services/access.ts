import 'server-only'
import type { WorkspaceAccess } from '@/lib/data/access'
import type { WorkspaceReader } from '@/server/repos/scope'

/**
 * What this member may do in the workspace, for the browser to hide what they can't (DL-T27). Each
 * flag is can()'s answer, so the rules stay in one place; the server still checks every write.
 */
export function workspaceAccessOf(r: WorkspaceReader): WorkspaceAccess {
  return {
    // note.create, folder.write, board.write and image.upload all go to the writers
    canWrite: r.can('note.create'),
    canSeeRestricted: r.can('note.view', { restricted: true }),
    canInvite: r.can('invite.manage'),
    // member.manage is asked about one member: an editor who isn't the actor stands for them all
    canManageMembers: r.can('member.manage', { targetUserId: `${r.actor.userId}:another`, targetRole: 'editor' }),
  }
}

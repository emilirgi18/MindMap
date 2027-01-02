// What the signed-in member may do in a workspace (DL-T27), worked out with
// can() on the server and handed to the browser, so screens show no controls
// for changes the member can't make. Screens read these flags, never role
// names, and the server checks every write again. Shared with client
// components, so it imports nothing.

export interface WorkspaceAccess {
  /** Make and change notes, folders, tags, links, board columns and the timeline; upload images. */
  readonly canWrite: boolean
  /** See restricted notes, and so see them marked. */
  readonly canSeeRestricted: boolean
  /** Make and revoke invite links. */
  readonly canInvite: boolean
  /** Change members' roles and remove members. */
  readonly canManageMembers: boolean
}

/** Reading only: what a screen assumes when it's given nothing. */
export const READ_ONLY: WorkspaceAccess = {
  canWrite: false,
  canSeeRestricted: false,
  canInvite: false,
  canManageMembers: false,
}

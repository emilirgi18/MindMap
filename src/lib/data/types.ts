// The shapes repositories return (architect file): type-only, so client
// components import them without pulling in anything else. Field names are
// the column names, as the components' types use today.

import type { Role, WorkspaceType } from './roles'

/** A note in the sidebar tree. `updated_at` is ISO text. */
export interface TreeNote {
  readonly id: string
  readonly title: string
  readonly folder_id: string | null
  readonly restricted: boolean
  readonly updated_at: string
}

/** A folder in the sidebar tree. */
export interface TreeFolder {
  readonly id: string
  readonly name: string
  readonly parent_id: string | null
}

/** A note named in a list: links, backlinks, search results. The title as stored; screens show "Untitled" for an empty one. */
export interface NoteTitle {
  readonly id: string
  readonly title: string
}

/** A note's links: the notes it links to, and the notes that link to it. Both ends are always visible notes. */
export interface NoteLinks {
  readonly links: readonly NoteTitle[]
  readonly backlinks: readonly NoteTitle[]
}

/** A note in the graph. */
export interface GraphNote {
  readonly id: string
  readonly title: string
  readonly folder_id: string | null
  readonly restricted: boolean
}

/** A link in the graph, between two of its notes. */
export interface GraphLink {
  readonly source_id: string
  readonly target_id: string
}

export interface Graph {
  readonly nodes: readonly GraphNote[]
  readonly links: readonly GraphLink[]
}

/** One tag on one note, for lists that show many notes' tags. */
export interface NoteTag {
  readonly note_id: string
  readonly name: string
}

/** The sidebar's tree: the folders, the latest notes the member may see, and those notes' tags. */
export interface WorkspaceTree {
  readonly folders: readonly TreeFolder[]
  readonly notes: readonly TreeNote[]
  readonly tags: readonly NoteTag[]
}

/** A workspace the user is a member of, with their role, for the workspace switcher. */
export interface MemberWorkspace {
  readonly id: string
  readonly name: string
  readonly type: WorkspaceType
  readonly owner_id: string | null
  readonly role: Role
}

/** A note as its page opens it: the stored document, and the text it was seeded from. */
export interface NoteContent {
  readonly id: string
  readonly title: string
  readonly body: string
  readonly restricted: boolean
  readonly yjs_state: string | null
  readonly yjs_version: number
}

/** A board column. `position` orders the columns. */
export interface BoardColumn {
  readonly id: string
  readonly name: string
  readonly position: number
  readonly color: string | null
}

/** A note on the board. `excerpt` is the start of its text (`excerpt()` in `src/lib/utils.ts`). */
export interface BoardCard {
  readonly id: string
  readonly title: string
  readonly excerpt: string
  readonly restricted: boolean
  readonly kanban_column_id: string
  readonly kanban_position: number | null
  readonly tags: readonly string[]
}

export interface Board {
  readonly columns: readonly BoardColumn[]
  readonly cards: readonly BoardCard[]
}

/** Where a note shows besides its own page, for its board panel: the board's columns, the note's column, and whether it is on the timeline. */
export interface NotePlacement {
  readonly columns: readonly BoardColumn[]
  readonly kanban_column_id: string | null
  readonly on_timeline: boolean
}

/** A note on the timeline, in order. */
export interface TimelineItem {
  readonly id: string
  readonly title: string
  readonly excerpt: string
  readonly restricted: boolean
  readonly timeline_position: number
  readonly tags: readonly string[]
}

/** A member of a workspace, for the members page. `role` as stored. */
export interface Member {
  readonly user_id: string
  readonly role: string
  readonly full_name: string | null
  readonly email: string
}

/** An invite not used and not expired, for the members page. Times are ISO text. */
export interface PendingInvite {
  readonly id: string
  readonly token: string
  readonly role: string
  readonly expires_at: string
  readonly created_at: string
}

/** A user on the site admin's users page. */
export interface SiteUser {
  readonly id: string
  readonly full_name: string | null
  readonly email: string
  readonly approved: boolean
  readonly created_at: string
}

/** A shared workspace on the site admin's workspaces page. `notes` counts every note, the trash included. */
export interface SiteWorkspace {
  readonly id: string
  readonly name: string
  readonly created_at: string
  readonly owner_name: string | null
  readonly owner_email: string | null
  readonly members: number
  readonly notes: number
}

/** An invite on the site admin's invites page. */
export interface SiteInvite {
  readonly id: string
  readonly role: string
  readonly expires_at: string
  readonly used_at: string | null
  readonly created_at: string
  readonly workspace_name: string | null
  readonly creator_name: string | null
  readonly creator_email: string | null
}

/** What an invite link can do now, for the invite page: let someone in, or say why not. */
export type InviteState = 'open' | 'used' | 'expired'

// Derived / composed types used across components. The stored values come
// from src/lib/data (DL-T23): roles owner, admin, editor and viewer;
// workspaces personal and shared; notes restricted or not.

import type { Role } from '@/lib/data/roles'
import type { MemberWorkspace } from '@/lib/data/types'

export type WorkspaceRole = Role

/** A workspace in the switcher, with the user's role in it. */
export type WorkspaceWithRole = MemberWorkspace

/** A note in the sidebar tree and the search palette. */
export interface NoteListItem {
  id: string
  title: string
  restricted: boolean
  folder_id: string | null
  updated_at: string
  tags: string[]
}

export interface FolderItem {
  id: string
  name: string
  parent_id: string | null
}

export interface KanbanColumnItem {
  id: string
  name: string
  position: number
  color: string | null
}

export interface UserProfile {
  id: string
  full_name: string | null
  email: string
}

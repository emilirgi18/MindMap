import type { ColumnType, Generated, SqlBool } from 'kysely'

// The nine app tables, as the live database has them before the data-layer
// switch (checked read-only on 2026-12-31). DL-T5 adds the expand columns
// (workspaces.revision, invites.role, notes.restricted, the new profiles
// columns) and Better Auth's session, account and verification tables.
//
// Only types every engine can return:
// - Booleans are SqlBool: true/false on Postgres, 0/1 on SQLite and MySQL.
// - Times are read as a Date (Postgres, MySQL) or ISO text (SQLite) and
//   written as a Date (see toDbTime and fromDbTime in ./values).
// - Ids are generated in the app (newId), so they are required on insert.
//   Defaults that are functions, such as now(), exist on Postgres only, so
//   those columns are required on insert too. Constant defaults ('', 0,
//   false) exist on every engine and are Generated.

export type Time = ColumnType<Date | string, Date, Date>
export type NullableTime = ColumnType<Date | string | null, Date | null | undefined, Date | null>

export interface ProfilesTable {
  id: string
  email: string
  full_name: string | null
  approved: Generated<SqlBool>
  created_at: Time
}

export interface WorkspacesTable {
  id: string
  owner_id: string | null
  /** 'personal' or 'campaign' until the switch. */
  type: string
  name: string
  created_at: Time
}

export interface WorkspaceMembersTable {
  workspace_id: string
  user_id: string
  /** 'owner', 'dm' or 'player' until the switch. */
  role: string
  joined_at: Time
}

export interface FoldersTable {
  id: string
  workspace_id: string
  name: Generated<string>
  parent_id: string | null
  deleted_at: NullableTime
  created_at: Time
}

export interface KanbanColumnsTable {
  id: string
  workspace_id: string
  name: string
  position: Generated<number>
  color: string | null
  created_at: Time
}

export interface NotesTable {
  id: string
  workspace_id: string
  user_id: string | null
  title: Generated<string>
  body: Generated<string>
  dm_only: Generated<SqlBool>
  /** The Yjs document, base64. */
  yjs_state: string | null
  yjs_version: Generated<number>
  folder_id: string | null
  kanban_column_id: string | null
  kanban_position: number | null
  timeline_position: number | null
  deleted_at: NullableTime
  created_at: Time
  updated_at: Time
}

export interface NoteLinksTable {
  id: string
  source_id: string
  target_id: string
}

export interface TagsTable {
  id: string
  note_id: string
  name: string
}

export interface InvitesTable {
  id: string
  workspace_id: string
  token: string
  created_by: string
  expires_at: Time
  used_at: NullableTime
  created_at: Time
}

export interface Database {
  profiles: ProfilesTable
  workspaces: WorkspacesTable
  workspace_members: WorkspaceMembersTable
  folders: FoldersTable
  kanban_columns: KanbanColumnsTable
  notes: NotesTable
  note_links: NoteLinksTable
  tags: TagsTable
  invites: InvitesTable
}

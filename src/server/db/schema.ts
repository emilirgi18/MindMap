import type { ColumnType, Generated, SqlBool } from 'kysely'

// The app's tables after the data-layer migrations (0001-0004): the nine
// tables live had on 2026-12-31, plus what 0002_expand adds, with the names
// 0003_switch gives the roles and workspace types. notes.dm_only is left out:
// live keeps it until 0004_cleanup, and the app never reads it.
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

/** Better Auth's user model is this table (see DL-T2's mapping). */
export interface ProfilesTable {
  id: string
  /** Unique, as Better Auth stores it (lowercase). */
  email: string
  full_name: string | null
  approved: Generated<SqlBool>
  created_at: Time
  email_verified: Generated<SqlBool>
  image: string | null
  updated_at: Time
}

export interface WorkspacesTable {
  id: string
  owner_id: string | null
  /** 'personal' or 'shared'. */
  type: string
  name: string
  created_at: Time
  /** Bumped by every write to the workspace (DL-T9). */
  revision: Generated<number>
}

export interface WorkspaceMembersTable {
  workspace_id: string
  user_id: string
  /** 'owner', 'admin', 'editor' or 'viewer'. */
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
  /** Only the owner and admins see it. */
  restricted: Generated<SqlBool>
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
  /** 'editor' or 'viewer': the role the invite gives. */
  role: Generated<string>
}

export interface SessionTable {
  id: string
  expires_at: Time
  token: string
  created_at: Time
  updated_at: Time
  ip_address: string | null
  user_agent: string | null
  user_id: string
}

export interface AccountTable {
  id: string
  /** The provider's id for the user: Google's `sub`. */
  account_id: string
  /** 'google'. Unique with account_id. */
  provider_id: string
  user_id: string
  access_token: string | null
  refresh_token: string | null
  id_token: string | null
  access_token_expires_at: NullableTime
  refresh_token_expires_at: NullableTime
  scope: string | null
  password: string | null
  created_at: Time
  updated_at: Time
}

export interface VerificationTable {
  id: string
  identifier: string
  value: string
  expires_at: Time
  created_at: Time
  updated_at: Time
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
  session: SessionTable
  account: AccountTable
  verification: VerificationTable
}

import type { Generated, SqlBool } from 'kysely'

// The tables and columns the portable data layer uses so far. It grows table
// by table as the data-layer sub-project moves code off supabase-js. Only
// types every engine can return: booleans arrive as 0/1 on SQLite (SqlBool),
// timestamps as Date on Postgres and as text on SQLite.

export interface NotesTable {
  id: string
  workspace_id: string
  body: Generated<string>
  yjs_state: string | null
  yjs_version: Generated<number>
  dm_only: Generated<SqlBool>
  deleted_at: Date | string | null
}

export interface WorkspaceMembersTable {
  workspace_id: string
  user_id: string
  role: string
}

export interface ProfilesTable {
  id: string
  approved: SqlBool
}

export interface Database {
  notes: NotesTable
  workspace_members: WorkspaceMembersTable
  profiles: ProfilesTable
}

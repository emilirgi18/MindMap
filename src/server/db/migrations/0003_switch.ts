import { sql } from 'kysely'
import { replaceCheckIn, type MigrationDb } from './_types.ts'

// The switch: the new names for roles and workspace types, notes.restricted
// taken from dm_only, and CHECKs that allow only the new values.
//   dm → admin, player → editor, campaign → shared
//
// On Supabase it runs after supabase/migrations/20240101000016_data_layer_switch.sql
// in the same transaction: that drops the old policies, functions and
// triggers first, so these updates fire none of them (the type trigger would
// refuse the rename, and the updated_at trigger would stamp every copied
// note). supabase/rollback/data_layer_reverse_switch.sql undoes both.

export async function up(db: MigrationDb): Promise<void> {
  await db.updateTable('workspace_members').set({ role: 'admin' }).where('role', '=', 'dm').execute()
  await db.updateTable('workspace_members').set({ role: 'editor' }).where('role', '=', 'player').execute()
  await db.updateTable('workspaces').set({ type: 'shared' }).where('type', '=', 'campaign').execute()
  await db
    .updateTable('notes')
    .set({ restricted: sql.ref('dm_only') })
    .where(sql.ref('restricted'), '<>', sql.ref('dm_only'))
    .execute()

  await replaceCheckIn(db, 'workspace_members', 'workspace_members_role_check', 'role', ['owner', 'admin', 'editor', 'viewer'])
  await replaceCheckIn(db, 'workspaces', 'workspaces_type_check', 'type', ['personal', 'shared'])
}

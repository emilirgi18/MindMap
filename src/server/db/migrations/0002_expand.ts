import { sql } from 'kysely'
import { addCheckIn, engineOf, kit, replaceCheckIn, type MigrationDb } from './_types.ts'

// Expand: additive only, so the old app keeps working until the switch.
// - profiles gains what Better Auth's user model needs, and a unique email.
// - Better Auth's session, account and verification tables (DL-T2's types).
// - workspaces.revision, invites.role and notes.restricted for the new app.
// - The role and type CHECKs allow both the old and the new values.
//
// On Supabase it runs with supabase/migrations/20240101000015_data_layer_expand.sql
// in the same transaction (npm run db:migrate -- --with-supabase), which
// closes the new tables to the browser roles before anyone can reach them.
//
// notes.restricted is copied from dm_only by 0003_switch, not here. On live
// the old trigger notes_set_updated_at would stamp every copied note as
// edited now, and nothing reads restricted before the switch.

export async function up(db: MigrationDb): Promise<void> {
  const k = kit(engineOf(db))
  const t = k.type

  // profiles: one column per statement, as SQLite adds only one at a time.
  await db.schema.alterTable('profiles').addColumn('email_verified', t.bool, (c) => k.boolDefault(false)(c.notNull())).execute()
  await db.schema.alterTable('profiles').addColumn('image', t.text).execute()
  // updated_at starts as created_at. Postgres keeps now() as its default,
  // like the other timestamps there, so the old sign-up trigger can still
  // insert. MySQL and SQLite need a default only to add a NOT NULL column to
  // a table with rows; MySQL drops it again, SQLite can't.
  const updatedAtDefault =
    k.engine === 'postgres' ? sql`now()` : k.engine === 'mysql' ? sql`current_timestamp(3)` : sql.lit('1970-01-01T00:00:00.000Z')
  await db.schema.alterTable('profiles').addColumn('updated_at', t.time, (c) => c.notNull().defaultTo(updatedAtDefault)).execute()
  await db.updateTable('profiles').set({ updated_at: sql.ref('created_at') }).execute()
  if (k.engine === 'mysql') await db.schema.alterTable('profiles').alterColumn('updated_at', (c) => c.dropDefault()).execute()
  await db.schema.createIndex('profiles_email_key').on('profiles').column('email').unique().execute()

  // Better Auth. The app writes every id and time; none has a default.
  await db.schema
    .createTable('session')
    .addColumn('id', t.id, (c) => c.notNull())
    .addColumn('expires_at', t.time, (c) => c.notNull())
    .addColumn('token', t.shortText(255), (c) => c.notNull())
    .addColumn('created_at', t.time, (c) => c.notNull())
    .addColumn('updated_at', t.time, (c) => c.notNull())
    .addColumn('ip_address', t.text)
    .addColumn('user_agent', t.text)
    .addColumn('user_id', t.id, (c) => c.notNull())
    .addPrimaryKeyConstraint('session_pkey', ['id'])
    .addUniqueConstraint('session_token_key', ['token'])
    .addForeignKeyConstraint('session_user_id_fkey', ['user_id'], 'profiles', ['id'], (f) => f.onDelete('cascade'))
    .$call(k.tableDefaults)
    .execute()
  await db.schema.createIndex('idx_session_user_id').on('session').column('user_id').execute()

  await db.schema
    .createTable('account')
    .addColumn('id', t.id, (c) => c.notNull())
    .addColumn('account_id', t.shortText(255), (c) => c.notNull())
    .addColumn('provider_id', t.shortText(255), (c) => c.notNull())
    .addColumn('user_id', t.id, (c) => c.notNull())
    .addColumn('access_token', t.text)
    .addColumn('refresh_token', t.text)
    .addColumn('id_token', t.text)
    .addColumn('access_token_expires_at', t.time)
    .addColumn('refresh_token_expires_at', t.time)
    .addColumn('scope', t.text)
    .addColumn('password', t.text)
    .addColumn('created_at', t.time, (c) => c.notNull())
    .addColumn('updated_at', t.time, (c) => c.notNull())
    .addPrimaryKeyConstraint('account_pkey', ['id'])
    // Better Auth declares no such key; the account import's insertIgnore needs it.
    .addUniqueConstraint('account_provider_id_account_id_key', ['provider_id', 'account_id'])
    .addForeignKeyConstraint('account_user_id_fkey', ['user_id'], 'profiles', ['id'], (f) => f.onDelete('cascade'))
    .$call(k.tableDefaults)
    .execute()
  await db.schema.createIndex('idx_account_user_id').on('account').column('user_id').execute()

  await db.schema
    .createTable('verification')
    .addColumn('id', t.id, (c) => c.notNull())
    .addColumn('identifier', t.shortText(255), (c) => c.notNull())
    .addColumn('value', t.text, (c) => c.notNull())
    .addColumn('expires_at', t.time, (c) => c.notNull())
    .addColumn('created_at', t.time, (c) => c.notNull())
    .addColumn('updated_at', t.time, (c) => c.notNull())
    .addPrimaryKeyConstraint('verification_pkey', ['id'])
    .$call(k.tableDefaults)
    .execute()
  await db.schema.createIndex('idx_verification_identifier').on('verification').column('identifier').execute()

  // The new app's columns.
  await db.schema.alterTable('workspaces').addColumn('revision', t.int, (c) => c.notNull().defaultTo(0)).execute()
  await db.schema.alterTable('invites').addColumn('role', t.shortText(16), (c) => c.notNull().defaultTo('editor')).execute()
  await addCheckIn(db, 'invites', 'invites_role_check', 'role', ['editor', 'viewer'])
  await db.schema.alterTable('notes').addColumn('restricted', t.bool, (c) => k.boolDefault(false)(c.notNull())).execute()

  // Old and new values both pass until 0003_switch renames them.
  await replaceCheckIn(db, 'workspace_members', 'workspace_members_role_check', 'role', [
    'owner',
    'dm',
    'player',
    'admin',
    'editor',
    'viewer',
  ])
  await replaceCheckIn(db, 'workspaces', 'workspaces_type_check', 'type', ['personal', 'campaign', 'shared'])

  // Title search is lower(title) LIKE ? (containsText). The baseline's
  // trigram index covers title itself; 0004_cleanup drops it.
  if (k.engine === 'postgres') {
    await sql`create index idx_notes_title_lower_trgm on notes using gin (lower(title) gin_trgm_ops)`.execute(db)
  }
}

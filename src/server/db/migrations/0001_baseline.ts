import { sql } from 'kysely'
import { engineOf, kit, type MigrationDb } from './_types.ts'

// The nine app tables exactly as the live database has them on 2026-12-31,
// taken read-only from information_schema, pg_constraint and pg_indexes:
// names, column order, nullability, defaults, keys, foreign keys with their
// ON DELETE actions, unique keys, CHECKs and indexes.
//
// On live this migration is recorded as applied and never run (DL-T32). It
// runs on new databases: tests, CI, local SQLite and any new install.
//
// Left out on purpose: the foreign key from profiles.id to auth.users, and
// the RLS policies, functions and triggers. They are Supabase's and stay in
// supabase/migrations until the switch drops them.
//
// Engine differences: MySQL tables compare text exactly (utf8mb4_bin), as
// Postgres and SQLite do. MySQL has no partial indexes, so those are plain
// indexes there. The trigram index on notes.title needs pg_trgm and exists on
// Postgres only. SQLite gets no CHECKs (see _types.ts).

export async function up(db: MigrationDb): Promise<void> {
  const k = kit(engineOf(db))
  const t = k.type

  const index = async (name: string, table: string, columns: string[], where?: 'used_at is null' | 'not null') => {
    let builder = db.schema.createIndex(name).on(table).columns(columns)
    if (where && k.engine !== 'mysql') {
      builder =
        where === 'used_at is null'
          ? builder.where(sql.ref('used_at'), 'is', null)
          : builder.where(sql.ref(columns[columns.length - 1]), 'is not', null)
    }
    await builder.execute()
  }

  await db.schema
    .createTable('profiles')
    .addColumn('id', t.id, (c) => c.notNull())
    .addColumn('email', t.shortText(320), (c) => c.notNull())
    .addColumn('full_name', t.text)
    .addColumn('approved', t.bool, (c) => k.boolDefault(false)(c.notNull()))
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addPrimaryKeyConstraint('profiles_pkey', ['id'])
    .$call(k.tableDefaults)
    .execute()
  await index('idx_profiles_approved', 'profiles', ['approved'])

  await db.schema
    .createTable('workspaces')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('owner_id', t.id)
    .addColumn('type', t.shortText(16), (c) => c.notNull())
    .addColumn('name', t.text, (c) => c.notNull())
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addPrimaryKeyConstraint('workspaces_pkey', ['id'])
    .addForeignKeyConstraint('workspaces_owner_id_fkey', ['owner_id'], 'profiles', ['id'], (f) => f.onDelete('set null'))
    .$call(k.checkIn('workspaces_type_check', 'type', ['personal', 'campaign']))
    .$call(k.tableDefaults)
    .execute()
  await index('idx_workspaces_owner_id', 'workspaces', ['owner_id'])
  await index('idx_workspaces_type', 'workspaces', ['type'])

  await db.schema
    .createTable('workspace_members')
    .addColumn('workspace_id', t.id, (c) => c.notNull())
    .addColumn('user_id', t.id, (c) => c.notNull())
    .addColumn('role', t.shortText(16), (c) => c.notNull())
    .addColumn('joined_at', t.time, (c) => k.pgNow(c.notNull()))
    .addPrimaryKeyConstraint('workspace_members_pkey', ['workspace_id', 'user_id'])
    .addForeignKeyConstraint('workspace_members_user_id_fkey', ['user_id'], 'profiles', ['id'], (f) => f.onDelete('cascade'))
    .addForeignKeyConstraint('workspace_members_workspace_id_fkey', ['workspace_id'], 'workspaces', ['id'], (f) =>
      f.onDelete('cascade'),
    )
    .$call(k.checkIn('workspace_members_role_check', 'role', ['owner', 'dm', 'player']))
    .$call(k.tableDefaults)
    .execute()
  await index('idx_workspace_members_user_id', 'workspace_members', ['user_id'])
  await index('idx_workspace_members_ws_id', 'workspace_members', ['workspace_id'])

  await db.schema
    .createTable('folders')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('workspace_id', t.id, (c) => c.notNull())
    .addColumn('name', t.text, (c) => k.textDefault('New folder')(c.notNull()))
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addColumn('parent_id', t.id)
    .addColumn('deleted_at', t.time)
    .addPrimaryKeyConstraint('folders_pkey', ['id'])
    .addForeignKeyConstraint('folders_parent_id_fkey', ['parent_id'], 'folders', ['id'], (f) => f.onDelete('cascade'))
    .addForeignKeyConstraint('folders_workspace_id_fkey', ['workspace_id'], 'workspaces', ['id'], (f) => f.onDelete('cascade'))
    .$call(k.tableDefaults)
    .execute()
  await index('idx_folders_workspace', 'folders', ['workspace_id'])

  await db.schema
    .createTable('kanban_columns')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('workspace_id', t.id, (c) => c.notNull())
    .addColumn('name', t.text, (c) => c.notNull())
    .addColumn('position', t.int, (c) => c.notNull().defaultTo(0))
    .addColumn('color', t.text)
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addPrimaryKeyConstraint('kanban_columns_pkey', ['id'])
    .addForeignKeyConstraint('kanban_columns_workspace_id_fkey', ['workspace_id'], 'workspaces', ['id'], (f) =>
      f.onDelete('cascade'),
    )
    .$call(k.tableDefaults)
    .execute()
  await index('idx_kanban_columns_workspace_id', 'kanban_columns', ['workspace_id'])

  await db.schema
    .createTable('notes')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('workspace_id', t.id, (c) => c.notNull())
    .addColumn('user_id', t.id)
    .addColumn('title', t.text, (c) => k.textDefault('Untitled')(c.notNull()))
    .addColumn('body', t.longText, (c) => k.textDefault('')(c.notNull()))
    .addColumn('dm_only', t.bool, (c) => k.boolDefault(false)(c.notNull()))
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addColumn('updated_at', t.time, (c) => k.pgNow(c.notNull()))
    .addColumn('yjs_state', t.longText)
    .addColumn('folder_id', t.id)
    .addColumn('deleted_at', t.time)
    .addColumn('kanban_column_id', t.id)
    .addColumn('kanban_position', t.int)
    .addColumn('timeline_position', t.int)
    .addColumn('yjs_version', t.int, (c) => c.notNull().defaultTo(0))
    .addPrimaryKeyConstraint('notes_pkey', ['id'])
    .addForeignKeyConstraint('notes_folder_id_fkey', ['folder_id'], 'folders', ['id'], (f) => f.onDelete('set null'))
    .addForeignKeyConstraint('notes_kanban_column_id_fkey', ['kanban_column_id'], 'kanban_columns', ['id'], (f) =>
      f.onDelete('set null'),
    )
    .addForeignKeyConstraint('notes_user_id_fkey', ['user_id'], 'profiles', ['id'], (f) => f.onDelete('set null'))
    .addForeignKeyConstraint('notes_workspace_id_fkey', ['workspace_id'], 'workspaces', ['id'], (f) => f.onDelete('cascade'))
    .$call(k.tableDefaults)
    .execute()
  await index('idx_notes_dm_only', 'notes', ['dm_only'])
  await index('idx_notes_kanban_column', 'notes', ['kanban_column_id'], 'not null')
  await index('idx_notes_timeline', 'notes', ['workspace_id', 'timeline_position'], 'not null')
  await index('idx_notes_updated_at', 'notes', ['updated_at desc'])
  await index('idx_notes_user_id', 'notes', ['user_id'])
  await index('idx_notes_workspace_id', 'notes', ['workspace_id'])
  if (k.engine === 'postgres') {
    await sql`create extension if not exists pg_trgm`.execute(db)
    await sql`create index idx_notes_title_trgm on notes using gin (title gin_trgm_ops)`.execute(db)
  }

  await db.schema
    .createTable('note_links')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('source_id', t.id, (c) => c.notNull())
    .addColumn('target_id', t.id, (c) => c.notNull())
    .addPrimaryKeyConstraint('note_links_pkey', ['id'])
    .addForeignKeyConstraint('note_links_source_id_fkey', ['source_id'], 'notes', ['id'], (f) => f.onDelete('cascade'))
    .addForeignKeyConstraint('note_links_target_id_fkey', ['target_id'], 'notes', ['id'], (f) => f.onDelete('cascade'))
    .addUniqueConstraint('note_links_source_id_target_id_key', ['source_id', 'target_id'])
    .$call(k.tableDefaults)
    .execute()
  await index('idx_note_links_source_id', 'note_links', ['source_id'])
  await index('idx_note_links_target_id', 'note_links', ['target_id'])

  await db.schema
    .createTable('tags')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('note_id', t.id, (c) => c.notNull())
    .addColumn('name', t.shortText(100), (c) => c.notNull())
    .addPrimaryKeyConstraint('tags_pkey', ['id'])
    .addForeignKeyConstraint('tags_note_id_fkey', ['note_id'], 'notes', ['id'], (f) => f.onDelete('cascade'))
    .addUniqueConstraint('tags_note_id_name_key', ['note_id', 'name'])
    .$call(k.tableDefaults)
    .execute()
  await index('idx_tags_name', 'tags', ['name'])
  await index('idx_tags_note_id', 'tags', ['note_id'])

  await db.schema
    .createTable('invites')
    .addColumn('id', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('workspace_id', t.id, (c) => c.notNull())
    .addColumn('token', t.id, (c) => k.pgUuid(c.notNull()))
    .addColumn('created_by', t.id, (c) => c.notNull())
    .addColumn('expires_at', t.time, (c) => c.notNull())
    .addColumn('used_at', t.time)
    .addColumn('created_at', t.time, (c) => k.pgNow(c.notNull()))
    .addPrimaryKeyConstraint('invites_pkey', ['id'])
    .addForeignKeyConstraint('invites_created_by_fkey', ['created_by'], 'profiles', ['id'], (f) => f.onDelete('cascade'))
    .addForeignKeyConstraint('invites_workspace_id_fkey', ['workspace_id'], 'workspaces', ['id'], (f) => f.onDelete('cascade'))
    .addUniqueConstraint('invites_token_key', ['token'])
    .$call(k.tableDefaults)
    .execute()
  await index('idx_invites_pending', 'invites', ['workspace_id', 'expires_at'], 'used_at is null')
  await index('idx_invites_workspace_id', 'invites', ['workspace_id'])
}

import type { Kysely } from 'kysely'
import type { Database } from './schema'

/**
 * Builds the tables the data layer uses, with Kysely's schema builder, so
 * the same fixture runs on SQLite in Vitest and on Postgres and MySQL in CI.
 * Test-only: the real schema comes from migrations.
 */
export async function createTestSchema(db: Kysely<Database>): Promise<void> {
  await db.schema
    .createTable('profiles')
    .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
    .addColumn('approved', 'boolean', (c) => c.notNull().defaultTo(false))
    .execute()
  await db.schema
    .createTable('workspace_members')
    .addColumn('workspace_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('user_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('role', 'varchar(16)', (c) => c.notNull())
    .addPrimaryKeyConstraint('workspace_members_pk', ['workspace_id', 'user_id'])
    .execute()
  await db.schema
    .createTable('notes')
    .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
    .addColumn('workspace_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('body', 'text', (c) => c.notNull().defaultTo(''))
    .addColumn('yjs_state', 'text')
    .addColumn('yjs_version', 'integer', (c) => c.notNull().defaultTo(false))
    .addColumn('dm_only', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('deleted_at', 'varchar(32)')
    .execute()
}

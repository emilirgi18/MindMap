import type { Insertable, Kysely } from 'kysely'
import type { Database, NotesTable } from './schema'
import { toDbBool, toDbTime } from './values'

/**
 * Builds the tables the data layer uses, with Kysely's schema builder, so
 * the same fixture runs on SQLite in Vitest and on Postgres and MySQL in CI.
 * Test-only: the real schema comes from migrations (DL-T4 replaces this).
 */
export async function createTestSchema(db: Kysely<Database>): Promise<void> {
  await db.schema
    .createTable('profiles')
    .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
    .addColumn('email', 'varchar(320)', (c) => c.notNull())
    .addColumn('approved', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('created_at', 'varchar(32)', (c) => c.notNull())
    .execute()
  await db.schema
    .createTable('workspace_members')
    .addColumn('workspace_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('user_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('role', 'varchar(16)', (c) => c.notNull())
    .addColumn('joined_at', 'varchar(32)', (c) => c.notNull())
    .addPrimaryKeyConstraint('workspace_members_pk', ['workspace_id', 'user_id'])
    .execute()
  await db.schema
    .createTable('notes')
    .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
    .addColumn('workspace_id', 'varchar(36)', (c) => c.notNull())
    .addColumn('body', 'text', (c) => c.notNull().defaultTo(''))
    .addColumn('yjs_state', 'text')
    .addColumn('yjs_version', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('dm_only', 'boolean', (c) => c.notNull().defaultTo(false))
    .addColumn('deleted_at', 'varchar(32)')
    .addColumn('created_at', 'varchar(32)', (c) => c.notNull())
    .addColumn('updated_at', 'varchar(32)', (c) => c.notNull())
    .execute()
}

// Row builders that fill the columns a test doesn't care about.

export function testProfile(id: string, approved: boolean): Insertable<Database['profiles']> {
  return { id, email: `${id}@example.test`, approved: toDbBool(approved), created_at: toDbTime() }
}

export function testMember(workspace_id: string, user_id: string, role: string): Insertable<Database['workspace_members']> {
  return { workspace_id, user_id, role, joined_at: toDbTime() }
}

export function testNote(
  row: Omit<Insertable<NotesTable>, 'created_at' | 'updated_at'> & Partial<Pick<Insertable<NotesTable>, 'created_at' | 'updated_at'>>,
): Insertable<NotesTable> {
  return { created_at: toDbTime(), updated_at: toDbTime(), ...row }
}

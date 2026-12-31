import { sql } from 'kysely'
import { engineOf, type MigrationDb } from './_types.ts'

// Clean-up, days after the switch, once a rollback is no longer wanted:
// notes.dm_only goes (the new app reads restricted), with its index, and on
// Postgres the trigram index on title, which 0002_expand replaced with one on
// lower(title). After this the reverse switch can't run.
//
// On Supabase it runs with supabase/migrations/20240101000017_data_layer_cleanup.sql
// in the same transaction.

export async function up(db: MigrationDb): Promise<void> {
  const engine = engineOf(db)
  // SQLite won't drop an indexed column, so the index goes first. Only MySQL
  // names the table in DROP INDEX.
  await db.schema
    .dropIndex('idx_notes_dm_only')
    .$call((b) => (engine === 'mysql' ? b.on('notes') : b))
    .execute()
  await db.schema.alterTable('notes').dropColumn('dm_only').execute()
  if (engine === 'postgres') await sql`drop index if exists idx_notes_title_trgm`.execute(db)
}

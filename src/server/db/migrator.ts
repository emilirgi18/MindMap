import 'server-only'
import type { Kysely } from 'kysely'
import { Migrator, type Migration } from 'kysely/migration'
import { engineOf } from './migrations/_types.ts'
import { migrations } from './migrations/index.ts'

/**
 * On Postgres, Kysely keeps its bookkeeping (kysely_migration and its lock
 * table) in a schema of its own. On Supabase the browser roles have no use of
 * it, so the tables never appear on the REST API, even for the moment before
 * a migration's transaction closes the public ones. Elsewhere they sit beside
 * the app tables.
 */
export const MIGRATION_SCHEMA = 'app_migrations'

/** Kysely's migrator over the static list in ./migrations, or another list for scripts/db-migrate.ts. */
export function createMigrator(db: Kysely<any>, list: Record<string, Migration> = migrations): Migrator {
  return new Migrator({
    db,
    provider: { getMigrations: async () => list },
    ...(engineOf(db) === 'postgres' ? { migrationTableSchema: MIGRATION_SCHEMA } : {}),
  })
}

/** Runs every pending migration, or those up to and including `to`, and throws if one fails. */
export async function migrateToLatest(db: Kysely<any>, to?: string): Promise<void> {
  const migrator = createMigrator(db)
  const { error, results } = await (to ? migrator.migrateTo(to) : migrator.migrateToLatest())
  if (error) {
    const failed = results?.find((r) => r.status === 'Error')?.migrationName ?? 'unknown'
    throw new Error(`[db] migration ${failed} failed`, { cause: error })
  }
}

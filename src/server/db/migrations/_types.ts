import {
  MysqlAdapter,
  PostgresAdapter,
  SqliteAdapter,
  sql,
  type ColumnDefinitionBuilder,
  type CreateTableBuilder,
  type Expression,
  type Kysely,
} from 'kysely'

// What migrations share: the column types and defaults per engine. Migrations
// import only `kysely` and this file, never app code, so a migration that has
// shipped never changes. Engines: Postgres (and PGlite), MySQL 8.0.19 or
// later (expression defaults on TEXT, and DROP CONSTRAINT for a CHECK), and
// SQLite.

export type Engine = 'postgres' | 'mysql' | 'sqlite'

/** How Kysely types a migration's database: migrations never use the app's types. */
export type MigrationDb = Kysely<any>

export function engineOf(db: MigrationDb): Engine {
  const adapter = db.getExecutor().adapter
  if (adapter instanceof PostgresAdapter) return 'postgres'
  if (adapter instanceof MysqlAdapter) return 'mysql'
  if (adapter instanceof SqliteAdapter) return 'sqlite'
  throw new Error('[migrations] unknown database adapter')
}

type Column = ColumnDefinitionBuilder
type Table = CreateTableBuilder<string, string>

/** Column types and defaults for one engine. */
export function kit(engine: Engine) {
  const pick = (postgres: string, mysql: string, sqlite: string): Expression<unknown> =>
    sql.raw(engine === 'postgres' ? postgres : engine === 'mysql' ? mysql : sqlite)

  return {
    engine,
    type: {
      /** Ids: uuid on Postgres, as live has them. */
      id: pick('uuid', 'varchar(36)', 'text'),
      /** Timestamps, always UTC. */
      time: pick('timestamptz', 'datetime(3)', 'text'),
      bool: pick('boolean', 'boolean', 'integer'),
      int: pick('integer', 'integer', 'integer'),
      /** Text that is never indexed. */
      text: pick('text', 'text', 'text'),
      /** Long text, such as a note's body and its Yjs state. */
      longText: pick('text', 'longtext', 'text'),
      /** Text that is indexed or unique: MySQL needs a length. */
      shortText: (length: number) => pick('text', `varchar(${length})`, 'text'),
    },
    /** A constant text default. MySQL takes one on TEXT only as an expression. */
    textDefault: (value: string) => (c: Column) =>
      engine === 'mysql' ? c.defaultTo(sql`(${sql.lit(value)})`) : c.defaultTo(value),
    boolDefault: (value: boolean) => (c: Column) => c.defaultTo(engine === 'sqlite' ? (value ? 1 : 0) : value),
    /** now(), on Postgres only. Elsewhere the app always writes the time. */
    pgNow: (c: Column) => (engine === 'postgres' ? c.defaultTo(sql`now()`) : c),
    /** gen_random_uuid(), on Postgres only. Elsewhere the app always writes the id. */
    pgUuid: (c: Column) => (engine === 'postgres' ? c.defaultTo(sql`gen_random_uuid()`) : c),
    /**
     * MySQL's default collation ignores case and accents, so 'Lore' and
     * 'lore' would clash in a unique key. Its tables compare text exactly,
     * as Postgres and SQLite do.
     */
    tableDefaults: (t: Table) => (engine === 'mysql' ? t.modifyEnd(sql`default character set utf8mb4 collate utf8mb4_bin`) : t),
    /**
     * A CHECK that the column holds one of `values`, on Postgres and MySQL.
     * SQLite can't change a constraint in place, so it gets none; the app
     * validates the values on every engine.
     */
    checkIn: (name: string, column: string, values: readonly string[]) => (t: Table) =>
      engine === 'sqlite' ? t : t.addCheckConstraint(name, checkValues(column, values)),
  }
}

const checkValues = (column: string, values: readonly string[]) =>
  sql`${sql.ref(column)} in (${sql.join(values.map((v) => sql.lit(v)))})`

/** Adds a CHECK like checkIn's to an existing table. None on SQLite (see checkIn). */
export async function addCheckIn(db: MigrationDb, table: string, name: string, column: string, values: readonly string[]): Promise<void> {
  if (engineOf(db) === 'sqlite') return
  await db.schema.alterTable(table).addCheckConstraint(name, checkValues(column, values)).execute()
}

/** Swaps a CHECK made by checkIn or addCheckIn for one with other values. None on SQLite. */
export async function replaceCheckIn(db: MigrationDb, table: string, name: string, column: string, values: readonly string[]): Promise<void> {
  if (engineOf(db) === 'sqlite') return
  await db.schema.alterTable(table).dropConstraint(name).execute()
  await addCheckIn(db, table, name, column, values)
}

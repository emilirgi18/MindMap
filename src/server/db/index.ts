import 'server-only'
import {
  CompiledQuery,
  Kysely,
  MysqlAdapter,
  MysqlDialect,
  PostgresAdapter,
  PostgresDialect,
  SqliteAdapter,
  SqliteDialect,
  type Dialect,
  type SqliteDatabase,
  type Transaction,
} from 'kysely'
import type { Database } from './schema'

export type { Database } from './schema'

/** What repositories and services take: the database or an open transaction. */
export type Executor = Kysely<Database> | Transaction<Database>

export const DATABASE_DIALECTS = ['postgres', 'mysql', 'sqlite'] as const
export type DatabaseDialect = (typeof DATABASE_DIALECTS)[number]

export interface DbConfig {
  dialect: DatabaseDialect
  url: string
  /** PEM text of the server's CA, for verified TLS (Postgres and MySQL). */
  caCert?: string
}

function isDialect(value: string): value is DatabaseDialect {
  return (DATABASE_DIALECTS as readonly string[]).includes(value)
}

/** Reads the database settings from the environment. Server-only. */
export function readDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const dialect = (env.DATABASE_DIALECT ?? 'postgres').trim().toLowerCase()
  if (!isDialect(dialect)) {
    throw new Error(`DATABASE_DIALECT must be "postgres", "mysql" or "sqlite", not "${dialect}".`)
  }
  const url = env.DATABASE_URL?.trim()
  if (!url) throw new Error('DATABASE_URL is not set. See .env.local.example.')
  const caCert = env.DATABASE_CA_CERT?.trim() || undefined
  return { dialect, url, caCert }
}

let warnedUnverifiedTls = false

/** TLS for a networked engine: verified with a CA, encrypted without one, off for localhost. */
function tlsOptions(hostname: string, caCert?: string): false | { ca?: string; rejectUnauthorized: boolean } {
  if (caCert) return { ca: caCert, rejectUnauthorized: true }
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname)) return false
  if (!warnedUnverifiedTls) {
    warnedUnverifiedTls = true
    console.warn('[db] DATABASE_CA_CERT is not set: the connection is encrypted but the server certificate is not verified.')
  }
  return { rejectUnauthorized: false }
}

function postgresDialect({ url, caCert }: DbConfig): Dialect {
  // TLS is set here, not by `sslmode` in the URL: node-postgres treats
  // sslmode=require as full verification, which fails against a private CA.
  const parsed = new URL(url)
  parsed.searchParams.delete('sslmode')
  const ssl = tlsOptions(parsed.hostname, caCert)
  return new PostgresDialect({
    pool: async () => {
      const { Pool } = (await import('pg')).default
      return new Pool({ connectionString: parsed.toString(), ssl, max: 3, idleTimeoutMillis: 10_000 })
    },
  })
}

function mysqlDialect({ url, caCert }: DbConfig): Dialect {
  const ssl = tlsOptions(new URL(url).hostname, caCert)
  return new MysqlDialect({
    pool: async () => {
      const { createPool } = await import('mysql2')
      return createPool({
        uri: url,
        ssl: ssl || undefined,
        // Matched rows, not changed rows: an update that sets a row to its
        // own values still counts as 1, as on Postgres and SQLite.
        flags: ['FOUND_ROWS'],
        // Dates are sent and read as UTC.
        timezone: 'Z',
        dateStrings: false,
        connectionLimit: 3,
      })
    },
    // So NOW() and CURRENT_TIMESTAMP are UTC too, whatever the server's zone.
    onCreateConnection: async (connection) => {
      await connection.executeQuery(CompiledQuery.raw("set time_zone = '+00:00'"))
    },
  })
}

/**
 * better-sqlite3 can bind neither Date nor boolean. The connection stores a
 * Date as ISO 8601 text in UTC (the format Better Auth writes, so text order
 * is time order) and a boolean as 0 or 1, as Postgres and MySQL accept both.
 */
function bindable(parameters: ReadonlyArray<unknown>): unknown[] {
  return parameters.map((value) => {
    if (value instanceof Date) return value.toISOString()
    if (typeof value === 'boolean') return value ? 1 : 0
    return value
  })
}

export function portableSqlite(db: SqliteDatabase): SqliteDatabase {
  return {
    get inTransaction() {
      return db.inTransaction
    },
    close: () => db.close(),
    prepare(sql) {
      const statement = db.prepare(sql)
      return {
        get reader() {
          return statement.reader
        },
        all: (parameters) => statement.all(bindable(parameters)),
        run: (parameters) => statement.run(bindable(parameters)),
        iterate: (parameters) => statement.iterate(bindable(parameters)),
      }
    },
  }
}

function sqliteDialect({ url }: DbConfig): Dialect {
  const file = url.replace(/^file:/, '')
  return new SqliteDialect({
    database: async () => {
      const BetterSqlite = (await import('better-sqlite3')).default
      const db = new BetterSqlite(file)
      // SQLite leaves foreign keys off unless each connection turns them on.
      db.pragma('foreign_keys = ON')
      if (file !== ':memory:') {
        // A local file is shared by the dev server and the scripts.
        db.pragma('journal_mode = WAL')
        db.pragma('busy_timeout = 5000')
      }
      return portableSqlite(db)
    },
  })
}

export function createDb(config: DbConfig): Kysely<Database> {
  const make = { postgres: postgresDialect, mysql: mysqlDialect, sqlite: sqliteDialect }[config.dialect]
  return new Kysely<Database>({ dialect: make(config) })
}

/** Which engine an executor talks to. Dialect branches stay inside `src/server/db/`. */
export function dialectOf(executor: Executor): DatabaseDialect {
  const adapter = executor.getExecutor().adapter
  if (adapter instanceof PostgresAdapter) return 'postgres'
  if (adapter instanceof MysqlAdapter) return 'mysql'
  if (adapter instanceof SqliteAdapter) return 'sqlite'
  throw new Error('[db] unknown database adapter')
}

// One instance per server process. Kept on globalThis so dev hot reloads
// reuse the pool instead of opening a new one on every edit.
const holder = globalThis as unknown as { __mindmapDb?: Kysely<Database> }

export function getDb(): Kysely<Database> {
  if (!holder.__mindmapDb) holder.__mindmapDb = createDb(readDbConfig())
  return holder.__mindmapDb
}

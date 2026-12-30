import 'server-only'
import { Kysely, PostgresDialect, SqliteDialect, type Dialect } from 'kysely'
import type { Database } from './schema'

export type { Database } from './schema'

export type DatabaseDialect = 'postgres' | 'sqlite'

export interface DbConfig {
  dialect: DatabaseDialect
  url: string
  /** PEM text of the server's CA, for verified TLS (Postgres only). */
  caCert?: string
}

/** Reads the database settings from the environment. Server-only. */
export function readDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const dialect = (env.DATABASE_DIALECT ?? 'postgres').trim().toLowerCase()
  if (dialect !== 'postgres' && dialect !== 'sqlite') {
    throw new Error(
      `DATABASE_DIALECT must be "postgres" or "sqlite", not "${dialect}". MySQL arrives with the data-layer work.`,
    )
  }
  const url = env.DATABASE_URL?.trim()
  if (!url) throw new Error('DATABASE_URL is not set. See .env.local.example.')
  const caCert = env.DATABASE_CA_CERT?.trim() || undefined
  return { dialect, url, caCert }
}

let warnedUnverifiedTls = false

function postgresDialect({ url, caCert }: DbConfig): Dialect {
  // TLS is set here, not by `sslmode` in the URL: node-postgres treats
  // sslmode=require as full verification, which fails against a private CA.
  const parsed = new URL(url)
  parsed.searchParams.delete('sslmode')
  const local = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
  let ssl: false | { ca?: string; rejectUnauthorized: boolean } = false
  if (caCert) {
    ssl = { ca: caCert, rejectUnauthorized: true }
  } else if (!local) {
    if (!warnedUnverifiedTls) {
      warnedUnverifiedTls = true
      console.warn('[db] DATABASE_CA_CERT is not set: the connection is encrypted but the server certificate is not verified.')
    }
    ssl = { rejectUnauthorized: false }
  }
  return new PostgresDialect({
    pool: async () => {
      const { Pool } = (await import('pg')).default
      return new Pool({ connectionString: parsed.toString(), ssl, max: 3, idleTimeoutMillis: 10_000 })
    },
  })
}

function sqliteDialect({ url }: DbConfig): Dialect {
  const file = url.replace(/^file:/, '')
  return new SqliteDialect({
    database: async () => {
      const BetterSqlite = (await import('better-sqlite3')).default
      return new BetterSqlite(file)
    },
  })
}

export function createDb(config: DbConfig): Kysely<Database> {
  const dialect = config.dialect === 'sqlite' ? sqliteDialect(config) : postgresDialect(config)
  return new Kysely<Database>({ dialect })
}

// One instance per server process. Kept on globalThis so dev hot reloads
// reuse the pool instead of opening a new one on every edit.
const holder = globalThis as unknown as { __mindmapDb?: Kysely<Database> }

export function getDb(): Kysely<Database> {
  if (!holder.__mindmapDb) holder.__mindmapDb = createDb(readDbConfig())
  return holder.__mindmapDb
}

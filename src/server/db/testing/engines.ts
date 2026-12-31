import { randomUUID } from 'node:crypto'
import { Kysely } from 'kysely'
import { createDb, type Database } from '../index'
import { migrateToLatest } from '../migrator'

// The engines a test can run on. Each open() gives a fresh, empty database
// built by the real migrations, so tests see the schema production has.
// open({ to }) stops after that migration, for tests of the migrations.
// - sqlite: in memory, always.
// - pglite: Postgres in WebAssembly (19 in PGlite 0.6; live runs 17), in memory, always.
// - postgres: when TEST_POSTGRES_URL is set (CI). A new database per open().
// - mysql: when TEST_MYSQL_URL is set (CI). A new database per open().
// The Postgres and MySQL URLs need a user that may create databases.

export type EngineName = 'sqlite' | 'pglite' | 'postgres' | 'mysql'

export interface TestDb {
  readonly engine: EngineName
  readonly db: Kysely<Database>
  close(): Promise<void>
}

export interface OpenOptions {
  /** The last migration to run; all of them when left out. */
  readonly to?: string
}

export interface TestEngine {
  readonly name: EngineName
  open(options?: OpenOptions): Promise<TestDb>
}

const scratchName = () => `mindmap_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url)
  parsed.pathname = `/${name}`
  return parsed.toString()
}

async function migrated(
  engine: EngineName,
  db: Kysely<Database>,
  cleanup: () => Promise<void>,
  { to }: OpenOptions = {},
): Promise<TestDb> {
  try {
    await migrateToLatest(db, to)
  } catch (err) {
    await cleanup()
    throw err
  }
  return { engine, db, close: cleanup }
}

const sqlite: TestEngine = {
  name: 'sqlite',
  async open(options) {
    const db = createDb({ dialect: 'sqlite', url: ':memory:' })
    return migrated('sqlite', db, () => db.destroy(), options)
  },
}

const pglite: TestEngine = {
  name: 'pglite',
  async open(options) {
    const { PGlite } = await import('@electric-sql/pglite')
    const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
    const { PGliteDialect } = await import('kysely-pglite-dialect')
    const client = await PGlite.create({ extensions: { pg_trgm } })
    const db = new Kysely<Database>({ dialect: new PGliteDialect(client) })
    return migrated('pglite', db, () => db.destroy(), options)
  },
}

function postgres(url: string): TestEngine {
  return {
    name: 'postgres',
    async open(options) {
      const { Client } = (await import('pg')).default
      const admin = async (statement: string) => {
        const client = new Client({ connectionString: url })
        await client.connect()
        try {
          await client.query(statement)
        } finally {
          await client.end()
        }
      }
      const name = scratchName()
      await admin(`create database "${name}"`)
      const db = createDb({ dialect: 'postgres', url: withDatabase(url, name) })
      const cleanup = async () => {
        await db.destroy()
        await admin(`drop database if exists "${name}" with (force)`)
      }
      return migrated('postgres', db, cleanup, options)
    },
  }
}

function mysql(url: string): TestEngine {
  return {
    name: 'mysql',
    async open(options) {
      const { createConnection } = await import('mysql2/promise')
      const admin = async (statement: string) => {
        const connection = await createConnection(url)
        try {
          await connection.query(statement)
        } finally {
          await connection.end()
        }
      }
      const name = scratchName()
      await admin(`create database \`${name}\``)
      const db = createDb({ dialect: 'mysql', url: withDatabase(url, name) })
      const cleanup = async () => {
        await db.destroy()
        await admin(`drop database if exists \`${name}\``)
      }
      return migrated('mysql', db, cleanup, options)
    },
  }
}

/** The engines available here: SQLite and PGlite always, Postgres and MySQL when CI provides them. */
export function testEngines(env: NodeJS.ProcessEnv = process.env): TestEngine[] {
  const engines = [sqlite, pglite]
  if (env.TEST_POSTGRES_URL) engines.push(postgres(env.TEST_POSTGRES_URL))
  if (env.TEST_MYSQL_URL) engines.push(mysql(env.TEST_MYSQL_URL))
  return engines
}

/** One engine by name, for tests that need only one (SQLite, usually). */
export function testEngine(name: EngineName): TestEngine {
  const engine = testEngines().find((e) => e.name === name)
  if (!engine) throw new Error(`[testing] engine ${name} is not available here`)
  return engine
}

/** Empties every app table, children first, so one database can serve a whole test file. */
export async function clearTables(db: Kysely<Database>): Promise<void> {
  const tables = [
    'tags',
    'note_links',
    'invites',
    'notes',
    'kanban_columns',
    'folders',
    'workspace_members',
    'workspaces',
    'session',
    'account',
    'verification',
    'profiles',
  ] as const
  for (const table of tables) {
    await db.deleteFrom(table).execute()
  }
}

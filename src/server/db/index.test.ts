import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql } from 'kysely'
import { createDb, dialectOf, readDbConfig } from './index'
import { createTestSchema, testNote, testProfile } from './testing'

// A fake mysql2 pool: records the pool options and every query, so the
// MySQL setup can be checked without a MySQL server. CI runs the real one.
const mysqlCalls = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], queries: [] as string[] }))
vi.mock('mysql2', () => ({
  createPool: (options: Record<string, unknown>) => {
    mysqlCalls.options.push(options)
    const connection = {
      query: (text: string, _parameters: unknown[], callback: (err: null, result: unknown) => void) => {
        mysqlCalls.queries.push(text)
        callback(null, text.startsWith('select') ? [{ one: 1 }] : { affectedRows: 0, insertId: 0, changedRows: 0 })
      },
      release: () => {},
    }
    return {
      getConnection: (callback: (err: null, c: typeof connection) => void) => callback(null, connection),
      end: (callback: (err: null) => void) => callback(null),
    }
  },
}))

describe('readDbConfig', () => {
  const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv

  it('accepts postgres, mysql and sqlite, and defaults to postgres', () => {
    for (const dialect of ['postgres', 'mysql', 'sqlite', ' MySQL ']) {
      expect(readDbConfig(env({ DATABASE_DIALECT: dialect, DATABASE_URL: 'x' })).dialect).toBe(dialect.trim().toLowerCase())
    }
    expect(readDbConfig(env({ DATABASE_URL: 'x' })).dialect).toBe('postgres')
  })

  it('refuses an unknown engine or a missing URL', () => {
    expect(() => readDbConfig(env({ DATABASE_DIALECT: 'oracle', DATABASE_URL: 'x' }))).toThrow(/postgres", "mysql" or "sqlite/)
    expect(() => readDbConfig(env({ DATABASE_DIALECT: 'sqlite' }))).toThrow(/DATABASE_URL/)
  })
})

describe('createDb', () => {
  const opened: { destroy: () => Promise<void> }[] = []
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.destroy()))
  })

  it('knows which engine each instance talks to, without connecting', () => {
    const urls = { postgres: 'postgres://u:p@localhost/x', mysql: 'mysql://u:p@localhost/x', sqlite: ':memory:' } as const
    for (const [dialect, url] of Object.entries(urls) as [keyof typeof urls, string][]) {
      expect(dialectOf(createDb({ dialect, url }))).toBe(dialect)
    }
  })

  it('sets up MySQL for matched rows, UTC dates and a UTC session', async () => {
    const db = createDb({ dialect: 'mysql', url: 'mysql://u:p@localhost:3306/mindmap' })
    opened.push(db)
    await sql`select 1 as one`.execute(db)
    expect(mysqlCalls.options).toHaveLength(1)
    expect(mysqlCalls.options[0]).toMatchObject({
      uri: 'mysql://u:p@localhost:3306/mindmap',
      flags: ['FOUND_ROWS'],
      timezone: 'Z',
      dateStrings: false,
      connectionLimit: 3,
    })
    expect(mysqlCalls.options[0].ssl).toBeUndefined()
    expect(mysqlCalls.queries).toEqual(["set time_zone = '+00:00'", 'select 1 as one'])
    // The session setting runs once per connection, not once per query.
    await sql`select 1 as one`.execute(db)
    expect(mysqlCalls.queries.filter((q) => q.startsWith('set time_zone'))).toHaveLength(1)
  })

  it('stores Dates as ISO text and booleans as 0/1 on SQLite', async () => {
    const db = createDb({ dialect: 'sqlite', url: ':memory:' })
    opened.push(db)
    await createTestSchema(db)
    const at = new Date('2026-12-31T13:51:45.920Z')
    await db.insertInto('notes').values(testNote({ id: 'n1', workspace_id: 'w1', dm_only: true, created_at: at, updated_at: at })).execute()
    const row = await db.selectFrom('notes').select(['created_at', 'dm_only']).where('id', '=', 'n1').executeTakeFirstOrThrow()
    expect(row).toEqual({ created_at: '2026-12-31T13:51:45.920Z', dm_only: 1 })
    const later = await db
      .selectFrom('notes')
      .select('id')
      .where('created_at', '<', new Date('2027-01-01T00:00:00.000Z'))
      .execute()
    expect(later).toEqual([{ id: 'n1' }])
  })

  it('enforces foreign keys on SQLite', async () => {
    const db = createDb({ dialect: 'sqlite', url: ':memory:' })
    opened.push(db)
    await createTestSchema(db)
    await db.schema
      .createTable('child')
      .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
      .addColumn('profile_id', 'varchar(36)', (c) => c.notNull().references('profiles.id').onDelete('cascade'))
      .execute()
    const raw = db as unknown as import('kysely').Kysely<{ child: { id: string; profile_id: string } }>
    await expect(raw.insertInto('child').values({ id: 'c1', profile_id: 'nobody' }).execute()).rejects.toThrow(/FOREIGN KEY/)
    await db.insertInto('profiles').values(testProfile('p1', true)).execute()
    await raw.insertInto('child').values({ id: 'c2', profile_id: 'p1' }).execute()
    await db.deleteFrom('profiles').where('id', '=', 'p1').execute()
    expect(await raw.selectFrom('child').selectAll().execute()).toEqual([])
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DummyDriver,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type Dialect,
} from 'kysely'
import { createDb, type Database } from './index'
import { containsText, escapeLike, forUpdate, insertIgnore, upsert } from './sql'
import { createTestSchema, testProfile } from './testing'

describe('escapeLike', () => {
  it('escapes the wildcards and the escape character', () => {
    expect(escapeLike('50%_off!')).toBe('50!%!_off!!')
    expect(escapeLike('plain \\ text')).toBe('plain \\ text')
  })
})

describe('helpers on sqlite', () => {
  let db: Kysely<Database>

  beforeEach(async () => {
    db = createDb({ dialect: 'sqlite', url: ':memory:' })
    await createTestSchema(db)
    await db.schema
      .createTable('tags')
      .addColumn('id', 'varchar(36)', (c) => c.primaryKey())
      .addColumn('note_id', 'varchar(36)', (c) => c.notNull().references('notes.id'))
      .addColumn('name', 'varchar(100)', (c) => c.notNull())
      .execute()
    await db.schema.createIndex('tags_note_name').unique().on('tags').columns(['note_id', 'name']).execute()
    const at = new Date()
    await db.insertInto('notes').values({ id: 'n1', workspace_id: 'w1', created_at: at, updated_at: at }).execute()
  })
  afterEach(async () => {
    await db.destroy()
  })

  const tagNames = async () => (await db.selectFrom('tags').select('name').orderBy('name').execute()).map((r) => r.name)

  it('insertIgnore skips duplicates of the unique key', async () => {
    await insertIgnore(db, 'tags', { id: 't1', note_id: 'n1', name: 'lore' }, ['note_id', 'name'])
    await insertIgnore(
      db,
      'tags',
      [
        { id: 't2', note_id: 'n1', name: 'lore' },
        { id: 't3', note_id: 'n1', name: 'maps' },
      ],
      ['note_id', 'name'],
    )
    await insertIgnore(db, 'tags', [], ['note_id', 'name'])
    expect(await db.selectFrom('tags').select(['id', 'name']).orderBy('id').execute()).toEqual([
      { id: 't1', name: 'lore' },
      { id: 't3', name: 'maps' },
    ])
  })

  it('insertIgnore still throws for a missing parent row', async () => {
    await expect(insertIgnore(db, 'tags', { id: 't1', note_id: 'missing', name: 'lore' }, ['note_id', 'name'])).rejects.toThrow(
      /FOREIGN KEY/,
    )
  })

  it('upsert inserts, then updates only the named columns', async () => {
    await upsert(db, 'profiles', testProfile('p1', false), ['id'], ['email'])
    await upsert(db, 'profiles', { ...testProfile('p1', true), email: 'new@example.test' }, ['id'], ['email'])
    expect(await db.selectFrom('profiles').select(['id', 'email', 'approved']).execute()).toEqual([
      { id: 'p1', email: 'new@example.test', approved: 0 },
    ])
  })

  it('upsert refuses an update column that is not in the row', async () => {
    await expect(upsert(db, 'tags', { id: 't1', note_id: 'n1', name: 'x' }, ['id'], ['missing' as 'name'])).rejects.toThrow(
      /not in the row/,
    )
  })

  it('containsText ignores case and treats wildcards in the term as text', async () => {
    for (const [id, name] of [['1', 'a%b'], ['2', 'a_b'], ['3', 'axb'], ['4', 'A!B'], ['5', 'Lore']]) {
      await db.insertInto('tags').values({ id, note_id: 'n1', name }).execute()
    }
    const find = async (term: string) =>
      (await db.selectFrom('tags').select('name').where(containsText('tags.name', term)).orderBy('name').execute()).map((r) => r.name)
    expect(await find('%')).toEqual(['a%b'])
    expect(await find('_')).toEqual(['a_b'])
    expect(await find('!')).toEqual(['A!B'])
    expect(await find('LOR')).toEqual(['Lore'])
    expect(await find('')).toEqual(await tagNames())
  })

  it('forUpdate leaves the query alone on SQLite', async () => {
    const query = db.selectFrom('notes').select('id')
    expect(forUpdate(db, query).compile().sql).not.toContain('for update')
    expect(await forUpdate(db, query).execute()).toEqual([{ id: 'n1' }])
  })
})

// Postgres and MySQL, compiled only: the queries go to a driver that answers
// nothing, and the SQL is recorded. The contract tests (DL-T4) run them for real.
function recording(make: () => Pick<Dialect, 'createAdapter' | 'createIntrospector' | 'createQueryCompiler'>) {
  const statements: string[] = []
  const db = new Kysely<Database>({
    dialect: { ...make(), createDriver: () => new DummyDriver() } as Dialect,
    log: (event) => {
      if (event.level === 'query') statements.push(event.query.sql)
    },
  })
  return { db, statements }
}

const engines = {
  postgres: () => ({
    createAdapter: () => new PostgresAdapter(),
    createIntrospector: (db: Kysely<unknown>) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  }),
  mysql: () => ({
    createAdapter: () => new MysqlAdapter(),
    createIntrospector: (db: Kysely<unknown>) => new MysqlIntrospector(db),
    createQueryCompiler: () => new MysqlQueryCompiler(),
  }),
}

describe('helpers compiled for postgres', () => {
  it('uses ON CONFLICT and FOR UPDATE', async () => {
    const { db, statements } = recording(engines.postgres)
    await insertIgnore(db, 'tags', { id: 't1', note_id: 'n1', name: 'lore' }, ['note_id', 'name'])
    await upsert(db, 'profiles', testProfile('p1', true), ['id'], ['email', 'approved'])
    await forUpdate(db, db.selectFrom('notes').select('id')).execute()
    await db.selectFrom('tags').select('id').where(containsText('tags.name', 'x')).execute()
    expect(statements).toEqual([
      'insert into "tags" ("id", "note_id", "name") values ($1, $2, $3) on conflict ("note_id", "name") do nothing',
      'insert into "profiles" ("id", "email", "approved", "created_at") values ($1, $2, $3, $4) on conflict ("id") do update set "email" = $5, "approved" = $6',
      'select "id" from "notes" for update',
      `select "id" from "tags" where lower("tags"."name") like $1 escape '!'`,
    ])
  })
})

describe('helpers compiled for mysql', () => {
  it('uses a no-op ON DUPLICATE KEY UPDATE rather than INSERT IGNORE', async () => {
    const { db, statements } = recording(engines.mysql)
    await insertIgnore(db, 'tags', { id: 't1', note_id: 'n1', name: 'lore' }, ['note_id', 'name'])
    await upsert(db, 'profiles', testProfile('p1', true), ['id'], ['email'])
    await forUpdate(db, db.selectFrom('notes').select('id')).execute()
    await db.selectFrom('tags').select('id').where(containsText('tags.name', 'x')).execute()
    expect(statements).toEqual([
      'insert into `tags` (`id`, `note_id`, `name`) values (?, ?, ?) on duplicate key update `note_id` = `note_id`',
      'insert into `profiles` (`id`, `email`, `approved`, `created_at`) values (?, ?, ?, ?) on duplicate key update `email` = ?',
      'select `id` from `notes` for update',
      "select `id` from `tags` where lower(`tags`.`name`) like ? escape '!'",
    ])
  })
})

import { describe, expect, it } from 'vitest'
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
import type { Database } from './index'
import { containsText, escapeLike, forUpdate, insertIgnore, upsert } from './sql'
import { testProfile } from './testing'

describe('escapeLike', () => {
  it('escapes the wildcards and the escape character', () => {
    expect(escapeLike('50%_off!')).toBe('50!%!_off!!')
    expect(escapeLike('plain \\ text')).toBe('plain \\ text')
  })
})

// Postgres and MySQL, compiled only: the queries go to a driver that answers
// nothing, and the SQL is recorded. helpers.contract.test.ts runs them for
// real on every engine.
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
      'insert into "profiles" ("id", "email", "approved", "created_at", "updated_at") values ($1, $2, $3, $4, $5) on conflict ("id") do update set "email" = $6, "approved" = $7',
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
      'insert into `profiles` (`id`, `email`, `approved`, `created_at`, `updated_at`) values (?, ?, ?, ?, ?) on duplicate key update `email` = ?',
      'select `id` from `notes` for update',
      "select `id` from `tags` where lower(`tags`.`name`) like ? escape '!'",
    ])
  })
})

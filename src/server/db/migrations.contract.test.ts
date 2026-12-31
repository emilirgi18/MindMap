import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DummyDriver, Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler, type Dialect } from 'kysely'
import { migrateToLatest } from './migrator'
import * as expand from './migrations/0002_expand'
import * as switchOver from './migrations/0003_switch'
import * as cleanup from './migrations/0004_cleanup'
import { testEngines, testId, testMember, testNote, testProfile, testWorkspace, type TestDb } from './testing'
import { fromDbBool, fromDbTime, toDbBool, toDbTime } from './values'

// 0002_expand, 0003_switch and 0004_cleanup on every engine: the data the
// old app left is carried across, and the latest schema holds what the app
// relies on. supabaseSwitch.contract.test.ts covers the Supabase steps.

const P = { old: testId('m-old'), owner: testId('m-owner'), dm: testId('m-dm'), player: testId('m-player') }
const W = testId('m-ws')

async function columns(db: Kysely<any>, table: string): Promise<string[]> {
  const found = (await db.introspection.getTables()).find((t) => t.name === table)
  return found?.columns.map((c) => c.name) ?? []
}

for (const engine of testEngines()) {
  describe(`the data-layer migrations on ${engine.name}`, () => {
    it('carry the old data across the switch and the clean-up', async () => {
      const t = await engine.open({ to: '0001_baseline' })
      const db = t.db as Kysely<any>
      try {
        // A profile from before the expand, which has no updated_at yet.
        await db
          .insertInto('profiles')
          .values({ id: P.old, email: 'old@example.test', approved: toDbBool(true), created_at: toDbTime('2026-10-01T08:00:00.000Z') })
          .execute()
        await migrateToLatest(db, '0002_expand')
        const old = await db.selectFrom('profiles').selectAll().where('id', '=', P.old).executeTakeFirstOrThrow()
        expect([fromDbTime(old.updated_at), fromDbBool(old.email_verified), old.image]).toEqual(['2026-10-01T08:00:00.000Z', false, null])

        // What the old app writes between the expand and the switch.
        await db.insertInto('profiles').values([testProfile(P.owner, true), testProfile(P.dm, true), testProfile(P.player, true)]).execute()
        await db.insertInto('workspaces').values({ ...testWorkspace(W, P.owner), type: 'campaign' }).execute()
        await db
          .insertInto('workspace_members')
          .values([testMember(W, P.owner, 'owner'), testMember(W, P.dm, 'dm'), testMember(W, P.player, 'player')])
          .execute()
        await db
          .insertInto('notes')
          .values([
            { ...testNote({ id: testId('m-open'), workspace_id: W, title: 'Open' }), dm_only: toDbBool(false) },
            { ...testNote({ id: testId('m-secret'), workspace_id: W, title: 'Secret' }), dm_only: toDbBool(true) },
          ])
          .execute()

        await migrateToLatest(db, '0003_switch')
        const roles = await db.selectFrom('workspace_members').select(['user_id', 'role']).orderBy('role').execute()
        expect(roles).toEqual([
          { user_id: P.dm, role: 'admin' },
          { user_id: P.player, role: 'editor' },
          { user_id: P.owner, role: 'owner' },
        ])
        expect(await db.selectFrom('workspaces').select('type').execute()).toEqual([{ type: 'shared' }])

        await migrateToLatest(db)
        expect(await columns(db, 'notes')).not.toContain('dm_only')
        const notes = await db.selectFrom('notes').select(['title', 'restricted']).orderBy('title').execute()
        expect(notes.map((n) => [n.title, fromDbBool(n.restricted)])).toEqual([
          ['Open', false],
          ['Secret', true],
        ])
      } finally {
        await t.close()
      }
    }, 60_000)

    describe('the latest schema', () => {
      let t: TestDb

      beforeAll(async () => {
        t = await engine.open()
        await t.db.insertInto('profiles').values([testProfile(P.owner, true), testProfile(P.dm, true)]).execute()
        await t.db.insertInto('workspaces').values(testWorkspace(W, P.owner)).execute()
      }, 60_000)

      afterAll(async () => {
        await t?.close()
      })

      const now = () => toDbTime()
      const session = (id: string, token: string, user_id: string) => ({
        id,
        token,
        user_id,
        expires_at: now(),
        created_at: now(),
        updated_at: now(),
      })
      const account = (id: string, account_id: string, user_id: string) => ({
        id,
        account_id,
        provider_id: 'google',
        user_id,
        created_at: now(),
        updated_at: now(),
      })

      it('gives the new columns their defaults', async () => {
        await t.db
          .insertInto('invites')
          .values({ id: testId('m-inv'), workspace_id: W, token: testId('m-tok'), created_by: P.owner, expires_at: now(), created_at: now() })
          .execute()
        await t.db.insertInto('notes').values(testNote({ id: testId('m-note'), workspace_id: W })).execute()
        const ws = await t.db.selectFrom('workspaces').select('revision').executeTakeFirstOrThrow()
        const invite = await t.db.selectFrom('invites').select('role').executeTakeFirstOrThrow()
        const note = await t.db.selectFrom('notes').select('restricted').executeTakeFirstOrThrow()
        const profile = await t.db.selectFrom('profiles').select(['email_verified', 'image']).where('id', '=', P.owner).executeTakeFirstOrThrow()
        expect([Number(ws.revision), invite.role, fromDbBool(note.restricted), fromDbBool(profile.email_verified), profile.image]).toEqual([
          0,
          'editor',
          false,
          false,
          null,
        ])
      })

      it('keeps one profile per email, one account per Google identity and one session per token', async () => {
        await expect(t.db.insertInto('profiles').values({ ...testProfile(testId('m-twin'), true), email: `${P.owner}@example.test` }).execute()).rejects.toThrow()
        await t.db.insertInto('account').values(account(testId('m-a1'), 'sub-1', P.owner)).execute()
        await expect(t.db.insertInto('account').values(account(testId('m-a2'), 'sub-1', P.dm)).execute()).rejects.toThrow()
        await t.db.insertInto('session').values(session(testId('m-s1'), 'token-1', P.owner)).execute()
        await expect(t.db.insertInto('session').values(session(testId('m-s2'), 'token-1', P.dm)).execute()).rejects.toThrow()
      })

      it("removes a profile's sessions and accounts with it", async () => {
        const gone = testId('m-gone')
        await t.db.insertInto('profiles').values(testProfile(gone, true)).execute()
        await t.db.insertInto('session').values(session(testId('m-s3'), 'token-3', gone)).execute()
        await t.db.insertInto('account').values(account(testId('m-a3'), 'sub-3', gone)).execute()
        await t.db.deleteFrom('profiles').where('id', '=', gone).execute()
        expect(await t.db.selectFrom('session').select('id').where('user_id', '=', gone).execute()).toEqual([])
        expect(await t.db.selectFrom('account').select('id').where('user_id', '=', gone).execute()).toEqual([])
      })

      if (engine.name === 'sqlite') {
        it('leaves the role and type names to the app (SQLite has no CHECKs)', async () => {
          await t.db.insertInto('workspace_members').values(testMember(W, P.dm, 'dm')).execute()
          await t.db.deleteFrom('workspace_members').execute()
        })
      } else {
        it('allows only the new role, type and invite names', async () => {
          await t.db.insertInto('workspace_members').values(testMember(W, P.dm, 'viewer')).execute()
          await expect(t.db.updateTable('workspace_members').set({ role: 'dm' }).execute()).rejects.toThrow()
          await expect(t.db.updateTable('workspace_members').set({ role: 'player' }).execute()).rejects.toThrow()
          await expect(t.db.updateTable('workspaces').set({ type: 'campaign' }).execute()).rejects.toThrow()
          await expect(t.db.updateTable('invites').set({ role: 'admin' }).execute()).rejects.toThrow()
          await t.db.updateTable('invites').set({ role: 'viewer' }).execute()
        })
      }
    })
  })
}

// MySQL runs for real in CI only (TEST_MYSQL_URL). Until then, the DDL the
// migrations send it, compiled: they never change once shipped.
describe('the data-layer migrations compiled for mysql', () => {
  it('send this DDL', async () => {
    const statements: string[] = []
    const db = new Kysely<any>({
      dialect: {
        createAdapter: () => new MysqlAdapter(),
        createIntrospector: (d: Kysely<unknown>) => new MysqlIntrospector(d),
        createQueryCompiler: () => new MysqlQueryCompiler(),
        createDriver: () => new DummyDriver(),
      } as Dialect,
      log: (event) => {
        if (event.level === 'query') statements.push(event.query.sql)
      },
    })
    for (const migration of [expand, switchOver, cleanup]) await migration.up(db)
    const collate = 'default character set utf8mb4 collate utf8mb4_bin'
    expect(statements).toEqual([
      'alter table `profiles` add column `email_verified` boolean default false not null',
      'alter table `profiles` add column `image` text',
      'alter table `profiles` add column `updated_at` datetime(3) default current_timestamp(3) not null',
      'update `profiles` set `updated_at` = `created_at`',
      'alter table `profiles` alter column `updated_at` drop default',
      'create unique index `profiles_email_key` on `profiles` (`email`)',
      'create table `session` (`id` varchar(36) not null, `expires_at` datetime(3) not null, `token` varchar(255) not null, `created_at` datetime(3) not null, `updated_at` datetime(3) not null, `ip_address` text, `user_agent` text, `user_id` varchar(36) not null, constraint `session_pkey` primary key (`id`), constraint `session_token_key` unique (`token`), constraint `session_user_id_fkey` foreign key (`user_id`) references `profiles` (`id`) on delete cascade) ' + collate,
      'create index `idx_session_user_id` on `session` (`user_id`)',
      'create table `account` (`id` varchar(36) not null, `account_id` varchar(255) not null, `provider_id` varchar(255) not null, `user_id` varchar(36) not null, `access_token` text, `refresh_token` text, `id_token` text, `access_token_expires_at` datetime(3), `refresh_token_expires_at` datetime(3), `scope` text, `password` text, `created_at` datetime(3) not null, `updated_at` datetime(3) not null, constraint `account_pkey` primary key (`id`), constraint `account_provider_id_account_id_key` unique (`provider_id`, `account_id`), constraint `account_user_id_fkey` foreign key (`user_id`) references `profiles` (`id`) on delete cascade) ' + collate,
      'create index `idx_account_user_id` on `account` (`user_id`)',
      'create table `verification` (`id` varchar(36) not null, `identifier` varchar(255) not null, `value` text not null, `expires_at` datetime(3) not null, `created_at` datetime(3) not null, `updated_at` datetime(3) not null, constraint `verification_pkey` primary key (`id`)) ' + collate,
      'create index `idx_verification_identifier` on `verification` (`identifier`)',
      'alter table `workspaces` add column `revision` integer default 0 not null',
      "alter table `invites` add column `role` varchar(16) default 'editor' not null",
      "alter table `invites` add constraint `invites_role_check` check (`role` in ('editor', 'viewer'))",
      'alter table `notes` add column `restricted` boolean default false not null',
      'alter table `workspace_members` drop constraint `workspace_members_role_check`',
      "alter table `workspace_members` add constraint `workspace_members_role_check` check (`role` in ('owner', 'dm', 'player', 'admin', 'editor', 'viewer'))",
      'alter table `workspaces` drop constraint `workspaces_type_check`',
      "alter table `workspaces` add constraint `workspaces_type_check` check (`type` in ('personal', 'campaign', 'shared'))",
      'update `workspace_members` set `role` = ? where `role` = ?',
      'update `workspace_members` set `role` = ? where `role` = ?',
      'update `workspaces` set `type` = ? where `type` = ?',
      'update `notes` set `restricted` = `dm_only` where `restricted` <> `dm_only`',
      'alter table `workspace_members` drop constraint `workspace_members_role_check`',
      "alter table `workspace_members` add constraint `workspace_members_role_check` check (`role` in ('owner', 'admin', 'editor', 'viewer'))",
      'alter table `workspaces` drop constraint `workspaces_type_check`',
      "alter table `workspaces` add constraint `workspaces_type_check` check (`type` in ('personal', 'shared'))",
      'drop index `idx_notes_dm_only` on `notes`',
      'alter table `notes` drop column `dm_only`',
    ])
  })
})

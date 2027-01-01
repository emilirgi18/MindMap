import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NotFound } from '@/server/errors'
import { locateNote, requireVisibleNote } from '@/server/repos/notes'
import { openWorkspace } from '@/server/repos/scope'
import { seedLocal, seedTarget, type SeedSummary } from './seedLocal'
import { testEngines, type TestDb } from './testing'
import { fromDbBool } from './values'

const ROOT = '/repo'

describe('seedTarget', () => {
  const sqlite = (url: string) => ({ dialect: 'sqlite' as const, url })

  it('accepts a SQLite file under .local/', () => {
    expect(seedTarget(sqlite('file:.local/dev.db'), ROOT)).toBe('/repo/.local/dev.db')
    expect(seedTarget(sqlite('.local/qa/run.db'), ROOT)).toBe('/repo/.local/qa/run.db')
    expect(seedTarget(sqlite('file:/repo/.local/dev.db'), ROOT, '/elsewhere')).toBe('/repo/.local/dev.db')
    expect(seedTarget(sqlite('file:dev.db'), ROOT, '/repo/.local')).toBe('/repo/.local/dev.db')
  })

  it('refuses every other engine, without showing its URL', () => {
    const url = 'postgres://user:secret@db.example.test:5432/postgres'
    expect(() => seedTarget({ dialect: 'postgres', url }, ROOT)).toThrow(/only to SQLite, and DATABASE_DIALECT is postgres\.$/)
    expect(() => seedTarget({ dialect: 'mysql', url }, ROOT)).toThrow(/DATABASE_DIALECT is mysql/)
    try {
      seedTarget({ dialect: 'postgres', url }, ROOT)
    } catch (error) {
      expect((error as Error).message).not.toContain('secret')
    }
  })

  it.each(['file:mindmap.db', 'file:./mindmap.db', ':memory:', 'file:.local', 'file:.local/', 'file:.local/../dev.db', 'file:/tmp/dev.db', 'file:', '.localx/dev.db'])(
    'refuses %s',
    (url) => {
      expect(() => seedTarget(sqlite(url), ROOT)).toThrow(/only to a SQLite file under \.local\//)
    },
  )

  it('resolves a relative path from where it runs', () => {
    expect(() => seedTarget(sqlite('file:.local/dev.db'), ROOT, '/repo/src')).toThrow(/under \.local\//)
    expect(path.isAbsolute(seedTarget(sqlite('file:.local/dev.db'), ROOT))).toBe(true)
  })
})

for (const engine of testEngines()) {
  describe(`seedLocal on ${engine.name}`, () => {
    let t: TestDb
    let seeded: SeedSummary
    const ADMIN_ID = '01940000-0000-7000-8000-00000000a0a0'
    const id = (key: string) => seeded.users.find((u) => u.key === key)!.id
    const workspace = async (name: string) =>
      (await t.db.selectFrom('workspaces').select('id').where('name', '=', name).executeTakeFirstOrThrow()).id
    const noteId = async (title: string) =>
      (await t.db.selectFrom('notes').select('id').where('title', '=', title).executeTakeFirstOrThrow()).id

    beforeAll(async () => {
      t = await engine.open()
      seeded = await seedLocal(t.db, { adminUserId: ADMIN_ID, now: new Date('2026-12-31T12:00:00Z') })
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('writes a user for every role, with made-up emails, and the site admin from ADMIN_USER_ID', async () => {
      expect(seeded.users.map((u) => [u.key, u.email, u.approved])).toEqual([
        ['owner', 'owner@example.test', true],
        ['admin', 'admin@example.test', true],
        ['editor', 'editor@example.test', true],
        ['viewer', 'viewer@example.test', true],
        ['unapproved', 'unapproved@example.test', false],
        ['siteAdmin', 'site-admin@example.test', true],
      ])
      expect(id('siteAdmin')).toBe(ADMIN_ID)
      const profiles = await t.db.selectFrom('profiles').select(['email', 'approved']).execute()
      expect(profiles).toHaveLength(6)
      expect(profiles.filter((p) => !fromDbBool(p.approved)).map((p) => p.email)).toEqual(['unapproved@example.test'])
      expect(seeded.counts).toEqual({ workspaces: 8, members: 13, folders: 5, notes: 12, tags: 9, links: 5, columns: 4, invites: 3 })
    })

    it('gives everyone one personal workspace of their own', async () => {
      const rows = await t.db
        .selectFrom('workspaces as w')
        .innerJoin('workspace_members as m', 'm.workspace_id', 'w.id')
        .select(['w.owner_id', 'm.user_id', 'm.role'])
        .where('w.type', '=', 'personal')
        .execute()
      expect(rows).toHaveLength(6)
      for (const row of rows) expect([row.user_id, row.role]).toEqual([row.owner_id, 'owner'])
    })

    it('puts each role in the shared workspaces', async () => {
      const roles = async (name: string) =>
        (
          await t.db
            .selectFrom('workspace_members as m')
            .innerJoin('profiles as p', 'p.id', 'm.user_id')
            .select(['p.email', 'm.role'])
            .where('m.workspace_id', '=', await workspace(name))
            .orderBy('p.email')
            .execute()
        ).map((r) => `${r.email.split('@')[0]}:${r.role}`)
      expect(await roles('Project Atlas')).toEqual(['admin:admin', 'editor:editor', 'owner:owner', 'viewer:viewer'])
      expect(await roles('Reading group')).toEqual(['admin:owner', 'editor:admin', 'owner:viewer'])
    })

    it('has a restricted note, trash, folders, a board, a timeline, tags, links and invites', async () => {
      const atlas = await workspace('Project Atlas')
      const notes = await t.db
        .selectFrom('notes')
        .select(['title', 'restricted', 'deleted_at', 'kanban_column_id', 'timeline_position'])
        .where('workspace_id', '=', atlas)
        .execute()
      expect(notes.filter((n) => fromDbBool(n.restricted)).map((n) => n.title)).toEqual(['Budget'])
      expect(notes.filter((n) => n.deleted_at !== null).map((n) => n.title)).toEqual(['Retired idea'])
      expect(notes.filter((n) => n.kanban_column_id !== null)).toHaveLength(3)
      expect(
        notes
          .filter((n) => n.timeline_position !== null)
          .sort((a, b) => Number(a.timeline_position) - Number(b.timeline_position))
          .map((n) => n.title),
      ).toEqual(['Interview: Maya', 'Interview: Theo', 'Roadmap', 'Launch checklist'])
      const nested = await t.db
        .selectFrom('folders as child')
        .innerJoin('folders as parent', 'parent.id', 'child.parent_id')
        .select(['parent.name as parent', 'child.name as child'])
        .execute()
      expect(nested).toEqual([{ parent: 'Research', child: 'Interviews' }])
      const roadmapLinks = await t.db.selectFrom('note_links').select('target_id').where('source_id', '=', await noteId('Roadmap')).execute()
      expect(roadmapLinks).toEqual([{ target_id: await noteId('Budget') }])
      const invites = await t.db.selectFrom('invites').select(['role', 'used_at']).where('workspace_id', '=', atlas).execute()
      expect(invites.filter((i) => i.used_at === null).map((i) => i.role).sort()).toEqual(['editor', 'viewer'])
    })

    it('works with the rules: restricted for owner and admin, read-only for viewers', async () => {
      // As the doc route decides (services/noteDocs.ts): the note's scope, then note.edit on a note the user can see.
      const edit = async (user: string, title: string) => {
        const note = await noteId(title)
        try {
          const r = await openWorkspace(t.db, { id: id(user) }, (await locateNote(t.db, note))!)
          const { restricted } = await requireVisibleNote(r, note)
          return r.can('note.edit', { restricted })
        } catch (err) {
          if (err instanceof NotFound) return false
          throw err
        }
      }
      expect(await edit('owner', 'Budget')).toBe(true)
      expect(await edit('admin', 'Budget')).toBe(true)
      expect(await edit('editor', 'Budget')).toBe(false)
      expect(await edit('editor', 'Roadmap')).toBe(true)
      expect(await edit('viewer', 'Roadmap')).toBe(false)
      expect(await edit('siteAdmin', 'Roadmap')).toBe(false)
      // Opening the workspace is what lets someone read its images (services/images.ts).
      const files = async (user: string) => openWorkspace(t.db, { id: id(user) }, await workspace('Project Atlas')).then(() => true, () => false)
      expect([await files('viewer'), await files('unapproved'), await files('siteAdmin')]).toEqual([true, false, false])
    })

    it('refuses a database that already has profiles', async () => {
      await expect(seedLocal(t.db)).rejects.toThrow(/already has profiles/)
      expect(await t.db.selectFrom('profiles').select('id').execute()).toHaveLength(6)
    })
  })
}

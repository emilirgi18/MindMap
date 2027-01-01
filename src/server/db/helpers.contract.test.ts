import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dialectOf } from './index'
import { containsText, equalsTextIgnoringCase, forUpdate, insertIgnore, upsert } from './sql'
import { clearTables, testEngines, testId, testMember, testNote, testProfile, testWorkspace, type TestDb } from './testing'
import { fromDbBool, fromDbTime, newId, toDbBool, toDbTime } from './values'

// The portable rules (spec §11), on every engine available: SQLite and
// PGlite here, plus Postgres and MySQL in CI. Each engine gets one database
// built by the real migrations; every test starts from the same three rows.

const OWNER = testId('owner')
const WS = testId('workspace')
const NOTE = testId('note')

for (const engine of testEngines()) {
  describe(`db helpers on ${engine.name}`, () => {
    let t: TestDb

    beforeAll(async () => {
      t = await engine.open()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    beforeEach(async () => {
      await clearTables(t.db)
      await t.db.insertInto('profiles').values(testProfile(OWNER, true)).execute()
      await t.db.insertInto('workspaces').values(testWorkspace(WS, OWNER)).execute()
      await t.db.insertInto('notes').values(testNote({ id: NOTE, workspace_id: WS })).execute()
    })

    const note = () => t.db.selectFrom('notes').selectAll().where('id', '=', NOTE).executeTakeFirstOrThrow()
    const tagNames = async () => (await t.db.selectFrom('tags').select('name').execute()).map((r) => r.name).sort()

    it('reports its engine', () => {
      expect(dialectOf(t.db)).toBe(engine.name === 'pglite' ? 'postgres' : engine.name)
    })

    it('fills the constant defaults', async () => {
      const row = await note()
      expect([row.title, row.body, fromDbBool(row.restricted), Number(row.yjs_version)]).toEqual(['Untitled', '', false, 0])
    })

    it('keeps times in UTC to the millisecond, and compares them', async () => {
      const at = '2026-12-31T13:51:45.920Z'
      await t.db.updateTable('notes').set({ updated_at: toDbTime(at) }).where('id', '=', NOTE).execute()
      expect(fromDbTime((await note()).updated_at)).toBe(at)
      const before = (iso: string) =>
        t.db.selectFrom('notes').select('id').where('updated_at', '<', toDbTime(iso)).execute()
      expect(await before('2027-01-01T00:00:00.000Z')).toEqual([{ id: NOTE }])
      expect(await before(at)).toEqual([])
    })

    it('keeps booleans', async () => {
      await t.db.updateTable('notes').set({ restricted: toDbBool(true) }).where('id', '=', NOTE).execute()
      expect(fromDbBool((await note()).restricted)).toBe(true)
    })

    it('counts an update to the same values as one matched row', async () => {
      const result = await t.db.updateTable('notes').set({ title: 'Untitled' }).where('id', '=', NOTE).executeTakeFirst()
      expect(Number(result.numUpdatedRows)).toBe(1)
      const none = await t.db.updateTable('notes').set({ title: 'x' }).where('id', '=', testId('missing')).executeTakeFirst()
      expect(Number(none.numUpdatedRows)).toBe(0)
    })

    it('enforces foreign keys and their delete actions', async () => {
      await expect(
        t.db.insertInto('tags').values({ id: newId(), note_id: testId('missing'), name: 'x' }).execute(),
      ).rejects.toThrow()
      const folder = testId('folder')
      await t.db.insertInto('folders').values({ id: folder, workspace_id: WS, created_at: toDbTime() }).execute()
      await t.db.updateTable('notes').set({ folder_id: folder }).where('id', '=', NOTE).execute()
      await t.db.insertInto('tags').values({ id: newId(), note_id: NOTE, name: 'lore' }).execute()
      await t.db.deleteFrom('folders').where('id', '=', folder).execute()
      expect((await note()).folder_id).toBeNull()
      await t.db.deleteFrom('workspaces').where('id', '=', WS).execute()
      expect(await t.db.selectFrom('notes').select('id').execute()).toEqual([])
      expect(await t.db.selectFrom('tags').select('id').execute()).toEqual([])
    })

    it('checks role values on Postgres and MySQL, and leaves them to the app on SQLite', async () => {
      const bad = t.db.insertInto('workspace_members').values(testMember(WS, OWNER, 'superuser')).execute()
      if (engine.name === 'sqlite') await expect(bad).resolves.toBeDefined()
      else await expect(bad).rejects.toThrow()
    })

    it('compares text exactly: case and accents count', async () => {
      for (const name of ['Lore', 'lore', 'cafe', 'café']) {
        await t.db.insertInto('tags').values({ id: newId(), note_id: NOTE, name }).execute()
      }
      expect(await tagNames()).toEqual(['Lore', 'cafe', 'café', 'lore'])
      expect(await t.db.selectFrom('tags').select('name').where('name', '=', 'lore').execute()).toEqual([{ name: 'lore' }])
    })

    it('insertIgnore skips duplicates of the unique key, and still refuses a missing parent', async () => {
      await insertIgnore(t.db, 'tags', { id: newId(), note_id: NOTE, name: 'lore' }, ['note_id', 'name'])
      await insertIgnore(
        t.db,
        'tags',
        [
          { id: newId(), note_id: NOTE, name: 'lore' },
          { id: newId(), note_id: NOTE, name: 'maps' },
        ],
        ['note_id', 'name'],
      )
      await insertIgnore(t.db, 'tags', [], ['note_id', 'name'])
      expect(await tagNames()).toEqual(['lore', 'maps'])
      await expect(
        insertIgnore(t.db, 'tags', { id: newId(), note_id: testId('missing'), name: 'x' }, ['note_id', 'name']),
      ).rejects.toThrow()
    })

    it('upsert inserts, then updates only the named columns', async () => {
      const id = testId('player')
      await upsert(t.db, 'profiles', testProfile(id, false), ['id'], ['email'])
      await upsert(t.db, 'profiles', { ...testProfile(id, true), email: 'new@example.test' }, ['id'], ['email'])
      const row = await t.db.selectFrom('profiles').select(['email', 'approved']).where('id', '=', id).executeTakeFirstOrThrow()
      expect({ email: row.email, approved: fromDbBool(row.approved) }).toEqual({ email: 'new@example.test', approved: false })
    })

    it('containsText ignores case and treats wildcards in the term as text', async () => {
      for (const name of ['a%b', 'a_b', 'axb', 'A!B', 'Lore']) {
        await t.db.insertInto('tags').values({ id: newId(), note_id: NOTE, name }).execute()
      }
      const find = async (term: string) =>
        (await t.db.selectFrom('tags').select('name').where(containsText('tags.name', term)).execute()).map((r) => r.name).sort()
      expect(await find('%')).toEqual(['a%b'])
      expect(await find('_')).toEqual(['a_b'])
      expect(await find('!')).toEqual(['A!B'])
      expect(await find('LOR')).toEqual(['Lore'])
      expect(await find('')).toEqual(await tagNames())
    })

    it('equalsTextIgnoringCase matches the whole text, ignoring case, with wildcards as text', async () => {
      for (const name of ['a%b', 'a_b', 'axb', 'Lore', 'Lorem']) {
        await t.db.insertInto('tags').values({ id: newId(), note_id: NOTE, name }).execute()
      }
      const find = async (text: string) =>
        (await t.db.selectFrom('tags').select('name').where(equalsTextIgnoringCase('tags.name', text)).execute()).map((r) => r.name).sort()
      expect(await find('LORE')).toEqual(['Lore'])
      expect(await find('a_b')).toEqual(['a_b'])
      expect(await find('a%b')).toEqual(['a%b'])
      expect(await find('lor')).toEqual([])
    })

    it('forUpdate locks inside a transaction, and a failed transaction rolls back', async () => {
      await t.db.transaction().execute(async (trx) => {
        const rows = await forUpdate(trx, trx.selectFrom('notes').select('id').where('id', '=', NOTE)).execute()
        expect(rows).toEqual([{ id: NOTE }])
        await trx.updateTable('notes').set({ title: 'Locked' }).where('id', '=', NOTE).execute()
      })
      expect((await note()).title).toBe('Locked')
      await expect(
        t.db.transaction().execute(async (trx) => {
          await trx.updateTable('notes').set({ title: 'Lost' }).where('id', '=', NOTE).execute()
          throw new Error('stop')
        }),
      ).rejects.toThrow('stop')
      expect((await note()).title).toBe('Locked')
    })
  })
}

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbBool } from '@/server/db/values'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import * as notes from './notes'
import { openWorkspace } from './scope'
import { OLD_MS, ms, repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`notes repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = () => testId(`notes-fresh-${n++}`)
    const id = {
      open: testId('notes-open'),
      top: testId('notes-top'),
      secret: testId('notes-secret'),
      trashed: testId('notes-trashed'),
      other: testId('notes-other'),
      folder: testId('notes-folder'),
      trashedFolder: testId('notes-trashed-folder'),
      otherFolder: testId('notes-other-folder'),
    }
    const tree = async (user: string, workspaceId = f.W) => notes.listTree(await openWorkspace(t.db, { id: user }, workspaceId))
    const revision = async () => Number((await t.db.selectFrom('workspaces').select('revision').where('id', '=', f.W).executeTakeFirstOrThrow()).revision)
    const count = async () => Number((await t.db.selectFrom('notes').select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()).n)

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'notes')
      await f.addFolder({ id: id.folder })
      await f.addFolder({ id: id.trashedFolder, deleted: true })
      await f.addFolder({ id: id.otherFolder, workspaceId: f.OTHER })
      await f.addNote({ id: id.open, folderId: id.folder, title: 'Open', updatedAt: '2020-01-03T00:00:00.000Z' })
      await f.addNote({ id: id.secret, title: 'Secret', restricted: true, updatedAt: '2020-01-02T00:00:00.000Z' })
      await f.addNote({ id: id.top, title: 'Top', updatedAt: '2020-01-01T00:00:00.000Z' })
      await f.addNote({ id: id.trashed, title: 'Trashed', deleted: true, updatedAt: '2020-01-04T00:00:00.000Z' })
      await f.addNote({ id: id.other, workspaceId: f.OTHER, title: 'Elsewhere', updatedAt: '2020-01-05T00:00:00.000Z' })
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('listTree', () => {
      it('lists this workspace’s notes outside the trash, newest first, with restricted ones for owners and admins', async () => {
        const forEditor = [
          { id: id.open, title: 'Open', folder_id: id.folder, restricted: false, updated_at: '2020-01-03T00:00:00.000Z' },
          { id: id.top, title: 'Top', folder_id: null, restricted: false, updated_at: '2020-01-01T00:00:00.000Z' },
        ]
        expect(await tree(f.U.editor)).toEqual(forEditor)
        expect(await tree(f.U.viewer)).toEqual(forEditor)
        for (const user of [f.U.owner, f.U.admin]) {
          expect((await tree(user)).map((x) => [x.title, x.restricted])).toEqual([
            ['Open', false],
            ['Secret', true],
            ['Top', false],
          ])
        }
      })

      it('shows the 200 most recently edited notes, where listVisible has no limit', async () => {
        const big = testId('notes-big')
        await t.db.insertInto('workspaces').values(testWorkspace(big, f.U.owner)).execute()
        await t.db.insertInto('workspace_members').values(testMember(big, f.U.owner, 'owner')).execute()
        for (let i = 0; i < 205; i++) {
          await f.addNote({ id: testId(`notes-big-${i}`), workspaceId: big, title: `#${i}`, updatedAt: new Date(Date.UTC(2021, 0, 1, 0, 0, i)).toISOString() })
        }
        const listed = await tree(f.U.owner, big)
        expect(listed).toHaveLength(notes.TREE_NOTE_LIMIT)
        expect(listed[0].title).toBe('#204')
        expect(listed.at(-1)?.title).toBe('#5')
        expect(await notes.listVisible(await openWorkspace(t.db, { id: f.U.owner }, big))).toHaveLength(205)
      })
    })

    describe('listVisible', () => {
      const visible = async (user: string) =>
        (await notes.listVisible(await openWorkspace(t.db, { id: user }, f.W))).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const sorted = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

      it('lists the same notes as the tree: outside the trash, restricted ones for owners and admins', async () => {
        const open = [
          { id: id.open, restricted: false },
          { id: id.top, restricted: false },
        ]
        expect(await visible(f.U.editor)).toEqual(sorted(open))
        expect(await visible(f.U.viewer)).toEqual(sorted(open))
        for (const user of [f.U.owner, f.U.admin]) expect(await visible(user)).toEqual(sorted([...open, { id: id.secret, restricted: true }]))
      })

      it('lists only the scope’s workspace', async () => {
        expect(await notes.listVisible(await openWorkspace(t.db, { id: f.U.owner }, f.OTHER))).toEqual([{ id: id.other, restricted: false }])
      })
    })

    describe('get', () => {
      const get = async (user: string, noteId: string, workspaceId = f.W) => notes.get(await openWorkspace(t.db, { id: user }, workspaceId), noteId)

      it('answers the note as its page opens it, restricted as a boolean, to every role that may see it', async () => {
        const plain = fresh()
        const locked = fresh()
        await f.addNote({ id: plain, title: 'Stored', body: 'Hello' })
        await f.addNote({ id: locked, title: 'Locked', restricted: true })
        await t.db.updateTable('notes').set({ yjs_state: 'AQID', yjs_version: 3 }).where('id', '=', plain).execute()
        for (const who of [f.U.owner, f.U.admin, f.U.editor, f.U.viewer]) {
          expect(await get(who, plain)).toEqual({ id: plain, title: 'Stored', body: 'Hello', restricted: false, yjs_state: 'AQID', yjs_version: 3 })
        }
        expect(await get(f.U.admin, locked)).toMatchObject({ id: locked, restricted: true })
        expect(await get(f.U.owner, plain.toUpperCase())).toMatchObject({ id: plain })
      })

      it('is NotFound for a restricted note to an editor or viewer, the trash, another workspace’s note and a bad id', async () => {
        for (const [who, noteId] of [
          [f.U.editor, id.secret],
          [f.U.viewer, id.secret],
          [f.U.owner, id.trashed],
          [f.U.owner, id.other],
          [f.U.owner, 'nope'],
        ]) {
          await expect(get(who, noteId)).rejects.toThrow(NotFound)
        }
        expect(await get(f.U.owner, id.other, f.OTHER)).toMatchObject({ id: id.other, title: 'Elsewhere' })
      })
    })

    describe('create', () => {
      it('creates an untitled note for a writer, and bumps the revision', async () => {
        const before = await revision()
        const created = await f.write(f.U.editor, (w) => notes.create(w))
        const row = await f.note(created)
        expect(row).toMatchObject({ workspace_id: f.W, user_id: f.U.editor, title: 'Untitled', body: '', folder_id: null, deleted_at: null, yjs_state: null })
        expect(fromDbBool(row.restricted)).toBe(false)
        expect(ms(row.updated_at)).toBeGreaterThan(OLD_MS)
        expect(await revision()).toBe(before + 1)
      })

      it('puts it in a live folder of this workspace only', async () => {
        const created = await f.write(f.U.editor, (w) => notes.create(w, { title: 'Filed', folderId: id.folder }))
        expect((await f.note(created)).folder_id).toBe(id.folder)
        const before = await count()
        for (const folderId of [id.trashedFolder, id.otherFolder, testId('notes-no-folder'), 'not-a-uuid']) {
          await expect(f.write(f.U.editor, (w) => notes.create(w, { folderId }))).rejects.toBeInstanceOf(NotFound)
        }
        expect(await count()).toBe(before)
      })

      it('makes restricted notes for owners and admins only, and nothing for viewers', async () => {
        const created = await f.write(f.U.admin, (w) => notes.create(w, { restricted: true }))
        expect(fromDbBool((await f.note(created)).restricted)).toBe(true)
        await expect(f.write(f.U.editor, (w) => notes.create(w, { restricted: true }))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => notes.create(w))).rejects.toBeInstanceOf(Forbidden)
      })

      it('checks the title', async () => {
        expect((await f.note(await f.write(f.U.editor, (w) => notes.create(w, { title: '' })))).title).toBe('')
        for (const title of ['x'.repeat(501), 'two\nlines']) {
          await expect(f.write(f.U.editor, (w) => notes.create(w, { title }))).rejects.toBeInstanceOf(BadRequest)
        }
      })
    })

    describe('writes to an existing note', () => {
      const mine = async (over: { restricted?: boolean } = {}) => {
        const noteId = fresh()
        await f.addNote({ id: noteId, ...over })
        return noteId
      }

      it('renames, and sets updated_at', async () => {
        const noteId = await mine()
        await f.write(f.U.editor, (w) => notes.rename(w, noteId, 'Renamed '))
        const row = await f.note(noteId)
        expect(row.title).toBe('Renamed ')
        expect(ms(row.updated_at)).toBeGreaterThan(OLD_MS)
      })

      it('moves into a live folder of this workspace or to the top, and nowhere else', async () => {
        const noteId = await mine()
        await f.write(f.U.editor, (w) => notes.move(w, noteId, id.folder))
        expect((await f.note(noteId)).folder_id).toBe(id.folder)
        expect(ms((await f.note(noteId)).updated_at)).toBeGreaterThan(OLD_MS)
        for (const folderId of [id.trashedFolder, id.otherFolder, 'not-a-uuid']) {
          await expect(f.write(f.U.editor, (w) => notes.move(w, noteId, folderId))).rejects.toBeInstanceOf(NotFound)
        }
        expect((await f.note(noteId)).folder_id).toBe(id.folder)
        await f.write(f.U.editor, (w) => notes.move(w, noteId, null))
        expect((await f.note(noteId)).folder_id).toBeNull()
      })

      it('restricts for owners and admins only, and the note leaves an editor’s tree', async () => {
        const noteId = await mine()
        await expect(f.write(f.U.editor, (w) => notes.setRestricted(w, noteId, true))).rejects.toBeInstanceOf(Forbidden)
        await f.write(f.U.admin, (w) => notes.setRestricted(w, noteId, true))
        const row = await f.note(noteId)
        expect(fromDbBool(row.restricted)).toBe(true)
        expect(ms(row.updated_at)).toBeGreaterThan(OLD_MS)
        expect((await tree(f.U.editor)).some((x) => x.id === noteId)).toBe(false)
        await f.write(f.U.owner, (w) => notes.setRestricted(w, noteId, false))
        expect((await tree(f.U.editor)).some((x) => x.id === noteId)).toBe(true)
      })

      it('puts a note in the trash once', async () => {
        const noteId = await mine()
        await f.write(f.U.editor, (w) => notes.softDelete(w, noteId))
        const row = await f.note(noteId)
        expect(row.deleted_at).not.toBeNull()
        expect(ms(row.updated_at)).toBeGreaterThan(OLD_MS)
        expect((await tree(f.U.owner)).some((x) => x.id === noteId)).toBe(false)
        await expect(f.write(f.U.editor, (w) => notes.softDelete(w, noteId))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => notes.rename(w, noteId, 'Back?'))).rejects.toBeInstanceOf(NotFound)
      })

      it('treats a restricted note as missing for editors, and lets owners and admins write it', async () => {
        const noteId = await mine({ restricted: true })
        const attempts = [
          (w: Parameters<typeof notes.rename>[0]) => notes.rename(w, noteId, 'Peek'),
          (w: Parameters<typeof notes.move>[0]) => notes.move(w, noteId, id.folder),
          (w: Parameters<typeof notes.softDelete>[0]) => notes.softDelete(w, noteId),
        ]
        for (const attempt of attempts) await expect(f.write(f.U.editor, attempt)).rejects.toBeInstanceOf(NotFound)
        const untouched = await f.note(noteId)
        expect([untouched.title, untouched.folder_id, untouched.deleted_at, ms(untouched.updated_at)]).toEqual(['Note', null, null, OLD_MS])
        await f.write(f.U.owner, (w) => notes.rename(w, noteId, 'Owner'))
        await f.write(f.U.admin, (w) => notes.move(w, noteId, id.folder))
        expect(await f.note(noteId)).toMatchObject({ title: 'Owner', folder_id: id.folder })
      })

      it('refuses viewers every write', async () => {
        const noteId = await mine()
        for (const attempt of [
          (w: Parameters<typeof notes.rename>[0]) => notes.rename(w, noteId, 'No'),
          (w: Parameters<typeof notes.move>[0]) => notes.move(w, noteId, null),
          (w: Parameters<typeof notes.setRestricted>[0]) => notes.setRestricted(w, noteId, true),
          (w: Parameters<typeof notes.softDelete>[0]) => notes.softDelete(w, noteId),
        ]) {
          await expect(f.write(f.U.viewer, attempt)).rejects.toBeInstanceOf(Forbidden)
        }
        expect(ms((await f.note(noteId)).updated_at)).toBe(OLD_MS)
      })

      it('changes nothing for an id from another workspace, in the trash, or malformed', async () => {
        for (const noteId of [id.other, id.trashed, testId('notes-missing'), 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => notes.rename(w, noteId, 'Hijack'))).rejects.toBeInstanceOf(NotFound)
          await expect(f.write(f.U.owner, (w) => notes.softDelete(w, noteId))).rejects.toBeInstanceOf(NotFound)
        }
        expect((await f.note(id.other)).title).toBe('Elsewhere')
        expect((await f.note(id.other)).deleted_at).toBeNull()
      })

      it('checks the new title', async () => {
        const noteId = await mine()
        await expect(f.write(f.U.editor, (w) => notes.rename(w, noteId, 'x'.repeat(501)))).rejects.toBeInstanceOf(BadRequest)
        expect((await f.note(noteId)).title).toBe('Note')
      })
    })
  })
}

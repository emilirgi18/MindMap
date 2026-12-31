import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import * as folders from './folders'
import * as notes from './notes'
import { openWorkspace } from './scope'
import { repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`folders repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = () => testId(`folders-fresh-${n++}`)
    const id = {
      first: testId('folders-first'),
      child: testId('folders-child'),
      grandchild: testId('folders-grandchild'),
      trashed: testId('folders-trashed'),
      other: testId('folders-other'),
    }
    const list = async (user: string) => folders.list(await openWorkspace(t.db, { id: user }, f.W))
    const parentOf = async (folderId: string) => (await f.folder(folderId)).parent_id

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'folders')
      await f.addFolder({ id: id.first, name: 'First', createdAt: '2020-01-01T00:00:00.000Z' })
      await f.addFolder({ id: id.child, name: 'Child', parentId: id.first, createdAt: '2020-01-02T00:00:00.000Z' })
      await f.addFolder({ id: id.grandchild, name: 'Grandchild', parentId: id.child, createdAt: '2020-01-03T00:00:00.000Z' })
      await f.addFolder({ id: id.trashed, name: 'Trashed', deleted: true, createdAt: '2020-01-04T00:00:00.000Z' })
      await f.addFolder({ id: id.other, name: 'Elsewhere', workspaceId: f.OTHER })
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('lists this workspace’s folders outside the trash, oldest first, for every member', async () => {
      const expected = [
        { id: id.first, name: 'First', parent_id: null },
        { id: id.child, name: 'Child', parent_id: id.first },
        { id: id.grandchild, name: 'Grandchild', parent_id: id.child },
      ]
      for (const user of Object.values(f.U)) expect(await list(user)).toEqual(expected)
    })

    describe('create', () => {
      it('creates at the top or in a live folder, with the name trimmed', async () => {
        const top = await f.write(f.U.editor, (w) => folders.create(w))
        expect(await f.folder(top)).toMatchObject({ workspace_id: f.W, name: 'New folder', parent_id: null, deleted_at: null })
        const inside = await f.write(f.U.editor, (w) => folders.create(w, { name: '  Books  ', parentId: id.first }))
        expect(await f.folder(inside)).toMatchObject({ name: 'Books', parent_id: id.first })
      })

      it('refuses a parent from another workspace or the trash, a bad name, and viewers', async () => {
        for (const parentId of [id.trashed, id.other, 'not-a-uuid']) {
          await expect(f.write(f.U.editor, (w) => folders.create(w, { parentId }))).rejects.toBeInstanceOf(NotFound)
        }
        for (const name of ['', '   ', 'x'.repeat(81), 'a\nb']) {
          await expect(f.write(f.U.editor, (w) => folders.create(w, { name }))).rejects.toBeInstanceOf(BadRequest)
        }
        await expect(f.write(f.U.viewer, (w) => folders.create(w))).rejects.toBeInstanceOf(Forbidden)
      })
    })

    describe('rename', () => {
      it('renames a live folder of this workspace only', async () => {
        const folderId = fresh()
        await f.addFolder({ id: folderId })
        await f.write(f.U.editor, (w) => folders.rename(w, folderId, ' Renamed '))
        expect((await f.folder(folderId)).name).toBe('Renamed')
        for (const other of [id.trashed, id.other, 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => folders.rename(w, other, 'Hijack'))).rejects.toBeInstanceOf(NotFound)
        }
        expect((await f.folder(id.other)).name).toBe('Elsewhere')
        await expect(f.write(f.U.viewer, (w) => folders.rename(w, folderId, 'No'))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.editor, (w) => folders.rename(w, folderId, ''))).rejects.toBeInstanceOf(BadRequest)
      })
    })

    describe('setParent', () => {
      it('moves a folder into another and back to the top', async () => {
        const a = fresh()
        const b = fresh()
        await f.addFolder({ id: a })
        await f.addFolder({ id: b })
        await f.write(f.U.editor, (w) => folders.setParent(w, a, b))
        expect(await parentOf(a)).toBe(b)
        await f.write(f.U.editor, (w) => folders.setParent(w, a, null))
        expect(await parentOf(a)).toBeNull()
      })

      it('refuses to put a folder inside itself or a folder inside it', async () => {
        for (const parent of [id.first, id.child, id.grandchild]) {
          await expect(f.write(f.U.owner, (w) => folders.setParent(w, id.first, parent))).rejects.toBeInstanceOf(BadRequest)
        }
        await expect(f.write(f.U.owner, (w) => folders.setParent(w, id.child, id.grandchild))).rejects.toBeInstanceOf(BadRequest)
        expect([await parentOf(id.first), await parentOf(id.child), await parentOf(id.grandchild)]).toEqual([null, id.first, id.child])
        // Moving down a branch the other way is fine.
        await f.write(f.U.owner, (w) => folders.setParent(w, id.grandchild, id.first))
        expect(await parentOf(id.grandchild)).toBe(id.first)
        await f.write(f.U.owner, (w) => folders.setParent(w, id.grandchild, id.child))
      })

      it('ends its walk at a loop already stored, and still refuses to close another', async () => {
        const x = fresh()
        const y = fresh()
        const z = fresh()
        for (const folderId of [x, y, z]) await f.addFolder({ id: folderId })
        await t.db.updateTable('folders').set({ parent_id: y }).where('id', '=', x).execute()
        await t.db.updateTable('folders').set({ parent_id: x }).where('id', '=', y).execute()
        await f.write(f.U.owner, (w) => folders.setParent(w, z, x))
        expect(await parentOf(z)).toBe(x)
        await expect(f.write(f.U.owner, (w) => folders.setParent(w, x, y))).rejects.toBeInstanceOf(BadRequest)
        await expect(f.write(f.U.owner, (w) => folders.setParent(w, y, z))).rejects.toBeInstanceOf(BadRequest)
      })

      it('walks no further than a folder in the trash, as the sidebar draws it', async () => {
        // outer holds trashed, which holds inner. On screen outer and inner are both at the top.
        const outer = fresh()
        const trashed = fresh()
        const inner = fresh()
        await f.addFolder({ id: outer })
        await f.addFolder({ id: trashed, parentId: outer, deleted: true })
        await f.addFolder({ id: inner, parentId: trashed })
        await f.write(f.U.owner, (w) => folders.setParent(w, outer, inner))
        expect(await parentOf(outer)).toBe(inner)
        // Through live folders the check still holds: inner can't now go into outer.
        await expect(f.write(f.U.owner, (w) => folders.setParent(w, inner, outer))).rejects.toBeInstanceOf(BadRequest)
      })

      it('refuses folders and parents from another workspace or the trash, and viewers', async () => {
        const a = fresh()
        await f.addFolder({ id: a })
        for (const parent of [id.trashed, id.other, 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => folders.setParent(w, a, parent))).rejects.toBeInstanceOf(NotFound)
        }
        for (const folderId of [id.trashed, id.other]) {
          await expect(f.write(f.U.owner, (w) => folders.setParent(w, folderId, null))).rejects.toBeInstanceOf(NotFound)
        }
        expect(await parentOf(a)).toBeNull()
        await expect(f.write(f.U.viewer, (w) => folders.setParent(w, a, id.first))).rejects.toBeInstanceOf(Forbidden)
      })
    })

    describe('softDelete', () => {
      it('puts only the folder in the trash, as today: what was in it stays', async () => {
        const parent = fresh()
        const sub = fresh()
        const noteId = fresh()
        await f.addFolder({ id: parent })
        await f.addFolder({ id: sub, parentId: parent })
        await f.addNote({ id: noteId, folderId: parent })
        await f.write(f.U.editor, (w) => folders.softDelete(w, parent))
        expect((await f.folder(parent)).deleted_at).not.toBeNull()
        expect((await f.folder(sub)).deleted_at).toBeNull()
        expect((await f.note(noteId)).deleted_at).toBeNull()
        const listed = await list(f.U.editor)
        expect(listed.some((x) => x.id === parent)).toBe(false)
        expect(listed.find((x) => x.id === sub)?.parent_id).toBe(parent)
        // Gone for every write after that, including moving a note into it.
        await expect(f.write(f.U.editor, (w) => folders.softDelete(w, parent))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => folders.rename(w, parent, 'Back'))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => notes.move(w, noteId, parent))).rejects.toBeInstanceOf(NotFound)
      })

      it('refuses a folder from another workspace, and viewers', async () => {
        await expect(f.write(f.U.owner, (w) => folders.softDelete(w, id.other))).rejects.toBeInstanceOf(NotFound)
        expect((await f.folder(id.other)).deleted_at).toBeNull()
        await expect(f.write(f.U.viewer, (w) => folders.softDelete(w, id.first))).rejects.toBeInstanceOf(Forbidden)
      })
    })
  })
}

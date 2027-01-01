import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import { openWorkspace } from './scope'
import * as tags from './tags'
import { repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`tags repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = async () => {
      const noteId = testId(`tags-fresh-${n++}`)
      await f.addNote({ id: noteId })
      return noteId
    }
    const id = {
      a: testId('tags-a'),
      b: testId('tags-b'),
      secret: testId('tags-secret'),
      trashed: testId('tags-trashed'),
      other: testId('tags-other'),
    }
    const read = async (user: string) => openWorkspace(t.db, { id: user }, f.W)
    const stored = async (noteId: string) =>
      (await t.db.selectFrom('tags').select('name').where('note_id', '=', noteId).orderBy('name').execute()).map((r) => r.name)
    const revision = async () => Number((await t.db.selectFrom('workspaces').select('revision').where('id', '=', f.W).executeTakeFirstOrThrow()).revision)

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'tags')
      await f.addNote({ id: id.a })
      await f.addNote({ id: id.b })
      await f.addNote({ id: id.secret, restricted: true })
      await f.addNote({ id: id.trashed, deleted: true })
      await f.addNote({ id: id.other, workspaceId: f.OTHER })
      await f.addTags(id.a, ['work', 'lore'])
      await f.addTags(id.b, ['work'])
      await f.addTags(id.secret, ['secret'])
      await f.addTags(id.trashed, ['gone'])
      await f.addTags(id.other, ['elsewhere'])
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('reading', () => {
      it('gives a visible note’s tags, sorted', async () => {
        expect(await tags.forNote(await read(f.U.viewer), id.a)).toEqual(['lore', 'work'])
        expect(await tags.forNote(await read(f.U.admin), id.secret)).toEqual(['secret'])
        for (const noteId of [id.secret, id.trashed, id.other, 'not-a-uuid']) {
          await expect(tags.forNote(await read(f.U.editor), noteId)).rejects.toBeInstanceOf(NotFound)
        }
      })

      it('lists the workspace’s names from visible notes only, once each', async () => {
        expect(await tags.workspaceNames(await read(f.U.editor))).toEqual(['lore', 'work'])
        expect(await tags.workspaceNames(await read(f.U.owner))).toEqual(['lore', 'secret', 'work'])
      })

      it('gives many notes’ tags, leaving out notes that aren’t visible', async () => {
        const all = [id.a, id.b, id.secret, id.trashed, id.other, 'not-a-uuid', id.a]
        const pairs = async (user: string) => (await tags.forNotes(await read(user), all)).map((x) => `${x.note_id}:${x.name}`).sort()
        expect(await pairs(f.U.editor)).toEqual([`${id.a}:lore`, `${id.a}:work`, `${id.b}:work`].sort())
        expect(await pairs(f.U.owner)).toEqual([`${id.a}:lore`, `${id.a}:work`, `${id.b}:work`, `${id.secret}:secret`].sort())
        expect(await tags.forNotes(await read(f.U.owner), [])).toEqual([])
        await expect(tags.forNotes(await read(f.U.owner), Array(201).fill(id.a))).rejects.toBeInstanceOf(BadRequest)
      })
    })

    describe('change', () => {
      it('stores names trimmed and in lower case, once each, and bumps the revision', async () => {
        const noteId = await fresh()
        const before = await revision()
        expect(await f.write(f.U.editor, (w) => tags.change(w, noteId, { add: ['  Work ', 'work', 'Lore'] }))).toEqual(['lore', 'work'])
        expect(await f.write(f.U.editor, (w) => tags.change(w, noteId, { add: ['WORK'] }))).toEqual(['lore', 'work'])
        expect(await stored(noteId)).toEqual(['lore', 'work'])
        expect(await revision()).toBe(before + 2)
      })

      it('removes by the same rule, and removing a missing tag changes nothing', async () => {
        const noteId = await fresh()
        await f.addTags(noteId, ['lore', 'work'])
        expect(await f.write(f.U.editor, (w) => tags.change(w, noteId, { remove: [' WORK', 'never'] }))).toEqual(['lore'])
        expect(await f.write(f.U.editor, (w) => tags.change(w, noteId, { add: ['x'], remove: ['x', 'lore'] }))).toEqual([])
      })

      it('merges changes from two people', async () => {
        const noteId = await fresh()
        await f.write(f.U.editor, (w) => tags.change(w, noteId, { add: ['one'] }))
        await f.write(f.U.admin, (w) => tags.change(w, noteId, { add: ['two'] }))
        expect(await stored(noteId)).toEqual(['one', 'two'])
      })

      it('treats a restricted note as missing for editors, and lets owners and admins tag it', async () => {
        await expect(f.write(f.U.editor, (w) => tags.change(w, id.secret, { add: ['peek'] }))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => tags.change(w, id.secret, { remove: ['secret'] }))).rejects.toBeInstanceOf(NotFound)
        expect(await stored(id.secret)).toEqual(['secret'])
        expect(await f.write(f.U.owner, (w) => tags.change(w, id.secret, { add: ['plot'] }))).toEqual(['plot', 'secret'])
      })

      it('refuses notes in the trash or another workspace, viewers, and bad names', async () => {
        for (const noteId of [id.trashed, id.other, 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => tags.change(w, noteId, { add: ['x'] }))).rejects.toBeInstanceOf(NotFound)
        }
        expect([await stored(id.trashed), await stored(id.other)]).toEqual([['gone'], ['elsewhere']])
        await expect(f.write(f.U.viewer, (w) => tags.change(w, id.a, { add: ['x'] }))).rejects.toBeInstanceOf(Forbidden)
        // Refused before anything is read: Forbidden, not NotFound, even for a note a viewer can't see.
        await expect(f.write(f.U.viewer, (w) => tags.change(w, id.secret, { add: ['x'] }))).rejects.toBeInstanceOf(Forbidden)
        for (const name of ['', '   ', 'x'.repeat(101), 'a\nb']) {
          await expect(f.write(f.U.editor, (w) => tags.change(w, id.a, { add: ['fine', name] }))).rejects.toBeInstanceOf(BadRequest)
        }
        const many = Array.from({ length: tags.TAG_CHANGE_MAX + 1 }, (_, i) => `t${i}`)
        await expect(f.write(f.U.editor, (w) => tags.change(w, id.a, { add: many }))).rejects.toBeInstanceOf(BadRequest)
        expect(await stored(id.a)).toEqual(['lore', 'work'])
      })

      it('keeps a 100-character name whole', async () => {
        const noteId = await fresh()
        const long = 'é'.repeat(100)
        expect(await f.write(f.U.editor, (w) => tags.change(w, noteId, { add: [long] }))).toEqual([long])
      })
    })
  })
}

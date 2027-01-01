import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testWorkspace, type TestDb } from '@/server/db/testing'
import { Forbidden, NotFound } from '@/server/errors'
import * as links from './links'
import { openWorkspace } from './scope'
import { repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`links repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = () => testId(`links-fresh-${n++}`)
    const id = {
      a: testId('links-a'),
      b: testId('links-b'),
      secret: testId('links-secret'),
      trashed: testId('links-trashed'),
      other: testId('links-other'),
    }
    const read = async (user: string) => openWorkspace(t.db, { id: user }, f.W)
    const has = async (source: string, target: string) =>
      (await t.db.selectFrom('note_links').select('id').where('source_id', '=', source).where('target_id', '=', target).execute()).length
    const revision = async () => Number((await t.db.selectFrom('workspaces').select('revision').where('id', '=', f.W).executeTakeFirstOrThrow()).revision)

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'links')
      await f.addNote({ id: id.a, title: 'Alpha', updatedAt: '2020-01-04T00:00:00.000Z' })
      await f.addNote({ id: id.b, title: 'Beta', updatedAt: '2020-01-03T00:00:00.000Z' })
      await f.addNote({ id: id.secret, title: 'Gamma secret', restricted: true, updatedAt: '2020-01-02T00:00:00.000Z' })
      await f.addNote({ id: id.trashed, title: 'Trashed', deleted: true })
      await f.addNote({ id: id.other, workspaceId: f.OTHER, title: 'Elsewhere' })
      for (const [source, target] of [
        [id.a, id.b],
        [id.b, id.a],
        [id.a, id.secret],
        [id.secret, id.b],
        [id.a, id.trashed],
        [id.a, id.other],
        [id.other, id.a],
      ]) {
        await f.addLink(source, target)
      }
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('forNote', () => {
      it('shows only links whose other end is visible', async () => {
        const beta = { id: id.b, title: 'Beta' }
        for (const user of [f.U.editor, f.U.viewer]) {
          expect(await links.forNote(await read(user), id.a)).toEqual({ links: [beta], backlinks: [beta] })
        }
        for (const user of [f.U.owner, f.U.admin]) {
          expect(await links.forNote(await read(user), id.a)).toEqual({
            links: [beta, { id: id.secret, title: 'Gamma secret' }],
            backlinks: [beta],
          })
        }
        expect(await links.forNote(await read(f.U.admin), id.secret)).toEqual({
          links: [beta],
          backlinks: [{ id: id.a, title: 'Alpha' }],
        })
      })

      it('is NotFound for a note the actor can’t see', async () => {
        for (const noteId of [id.secret, id.trashed, id.other, testId('links-missing'), 'not-a-uuid']) {
          await expect(links.forNote(await read(f.U.editor), noteId)).rejects.toBeInstanceOf(NotFound)
        }
        for (const noteId of [id.trashed, id.other]) {
          await expect(links.forNote(await read(f.U.owner), noteId)).rejects.toBeInstanceOf(NotFound)
        }
      })
    })

    describe('graph', () => {
      it('has the visible notes, newest first, and the links between them', async () => {
        const editor = await links.graph(await read(f.U.editor))
        expect(editor.nodes).toEqual([
          { id: id.a, title: 'Alpha', folder_id: null, restricted: false },
          { id: id.b, title: 'Beta', folder_id: null, restricted: false },
        ])
        const pairs = (g: typeof editor) => g.links.map((l) => `${l.source_id}>${l.target_id}`).sort()
        expect(pairs(editor)).toEqual([`${id.a}>${id.b}`, `${id.b}>${id.a}`].sort())
        const owner = await links.graph(await read(f.U.owner))
        expect(owner.nodes.map((x) => [x.title, x.restricted])).toEqual([
          ['Alpha', false],
          ['Beta', false],
          ['Gamma secret', true],
        ])
        expect(pairs(owner)).toEqual([`${id.a}>${id.b}`, `${id.b}>${id.a}`, `${id.a}>${id.secret}`, `${id.secret}>${id.b}`].sort())
      })

      it('shows the 500 most recently edited notes, and leaves out links to the rest', async () => {
        const big = testId('links-big')
        await t.db.insertInto('workspaces').values(testWorkspace(big, f.U.owner)).execute()
        await t.db.insertInto('workspace_members').values(testMember(big, f.U.owner, 'owner')).execute()
        const ids = Array.from({ length: 503 }, (_, i) => testId(`links-big-${i}`))
        const rows = ids.map((noteId, i) =>
          f.noteRow({ id: noteId, workspaceId: big, title: `#${i}`, updatedAt: new Date(Date.UTC(2021, 0, 1, 0, 0, i)).toISOString() }),
        )
        for (let i = 0; i < rows.length; i += 100) await t.db.insertInto('notes').values(rows.slice(i, i + 100)).execute()
        await f.addLink(ids[502], ids[3]) // both shown
        await f.addLink(ids[502], ids[0]) // #0 is past the limit
        const g = await links.graph(await openWorkspace(t.db, { id: f.U.owner }, big))
        expect(g.nodes).toHaveLength(links.GRAPH_NOTE_LIMIT)
        expect(g.nodes[0].title).toBe('#502')
        expect(g.nodes.at(-1)?.title).toBe('#3')
        expect(g.links).toEqual([{ source_id: ids[502], target_id: ids[3] }])
      })
    })

    describe('add and remove', () => {
      it('adds a link once, bumping the revision', async () => {
        const c = fresh()
        await f.addNote({ id: c })
        const before = await revision()
        await f.write(f.U.editor, (w) => links.add(w, id.b, c))
        await f.write(f.U.editor, (w) => links.add(w, id.b, c))
        expect(await has(id.b, c)).toBe(1)
        expect(await revision()).toBe(before + 2)
      })

      it('removes a link, and removing it again changes nothing', async () => {
        const c = fresh()
        await f.addNote({ id: c })
        await f.addLink(c, id.b)
        await f.write(f.U.editor, (w) => links.remove(w, c, id.b))
        expect(await has(c, id.b)).toBe(0)
        await f.write(f.U.editor, (w) => links.remove(w, c, id.b))
      })

      it('treats a restricted end as missing for editors, and lets owners and admins link it', async () => {
        const c = fresh()
        await f.addNote({ id: c })
        await expect(f.write(f.U.editor, (w) => links.add(w, c, id.secret))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => links.add(w, id.secret, c))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => links.remove(w, id.a, id.secret))).rejects.toBeInstanceOf(NotFound)
        expect([await has(c, id.secret), await has(id.secret, c), await has(id.a, id.secret)]).toEqual([0, 0, 1])
        await f.write(f.U.admin, (w) => links.add(w, c, id.secret))
        expect(await has(c, id.secret)).toBe(1)
        await f.write(f.U.owner, (w) => links.remove(w, c, id.secret))
        expect(await has(c, id.secret)).toBe(0)
      })

      it('refuses ends in the trash, in another workspace or malformed, and viewers', async () => {
        for (const target of [id.trashed, id.other, testId('links-missing'), 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => links.add(w, id.b, target))).rejects.toBeInstanceOf(NotFound)
          await expect(f.write(f.U.owner, (w) => links.add(w, target, id.b))).rejects.toBeInstanceOf(NotFound)
        }
        await expect(f.write(f.U.owner, (w) => links.remove(w, id.a, id.other))).rejects.toBeInstanceOf(NotFound)
        expect([await has(id.b, id.trashed), await has(id.b, id.other), await has(id.a, id.other)]).toEqual([0, 0, 1])
        await expect(f.write(f.U.viewer, (w) => links.add(w, id.b, id.a))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => links.remove(w, id.a, id.b))).rejects.toBeInstanceOf(Forbidden)
        expect(await has(id.a, id.b)).toBe(1)
        // Refused before anything is read: Forbidden, not NotFound, even for a note a viewer can't see.
        await expect(f.write(f.U.viewer, (w) => links.add(w, id.b, id.secret))).rejects.toBeInstanceOf(Forbidden)
      })
    })
  })
}

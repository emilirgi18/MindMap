import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import { openWorkspace } from './scope'
import * as timeline from './timeline'
import { OLD_MS, ms, repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`timeline repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = async (spec: { restricted?: boolean; timelinePosition?: number | null } = {}) => {
      const noteId = testId(`timeline-fresh-${n++}`)
      await f.addNote({ id: noteId, ...spec })
      return noteId
    }
    const id = {
      first: testId('timeline-first'),
      second: testId('timeline-second'),
      secret: testId('timeline-secret'),
      trashed: testId('timeline-trashed'),
      off: testId('timeline-off'),
      other: testId('timeline-other'),
    }
    const read = async (user: string) => timeline.read(await openWorkspace(t.db, { id: user }, f.W))
    const positionOf = async (noteId: string) => {
      const p = (await f.note(noteId)).timeline_position
      return p === null ? null : Number(p)
    }

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'timeline')
      await f.addNote({ id: id.first, title: 'First', body: 'Once upon a time', timelinePosition: 0 })
      await f.addNote({ id: id.secret, title: 'Secret', restricted: true, timelinePosition: 500 })
      await f.addNote({ id: id.second, title: 'Second', timelinePosition: 1000 })
      await f.addNote({ id: id.trashed, title: 'Trashed', deleted: true, timelinePosition: 1500 })
      await f.addNote({ id: id.off, title: 'Off' })
      await f.addNote({ id: id.other, workspaceId: f.OTHER, title: 'Other', timelinePosition: 90_000 })
      await f.addTags(id.second, ['war'])
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('reads the visible notes on the timeline in order, with excerpts and tags', async () => {
      expect(await read(f.U.viewer)).toEqual([
        { id: id.first, title: 'First', excerpt: 'Once upon a time', restricted: false, timeline_position: 0, tags: [] },
        { id: id.second, title: 'Second', excerpt: '', restricted: false, timeline_position: 1000, tags: ['war'] },
      ])
      expect((await read(f.U.admin)).map((x) => x.title)).toEqual(['First', 'Secret', 'Second'])
    })

    describe('add and remove', () => {
      it('adds a note after every note on the timeline, hidden ones included, and leaves one already on it', async () => {
        const noteId = await fresh()
        await f.write(f.U.editor, (w) => timeline.add(w, noteId))
        // The trashed note at 1500 still counts; the other workspace's 90000 doesn't.
        expect(await positionOf(noteId)).toBe(2500)
        expect(ms((await f.note(noteId)).updated_at)).toBeGreaterThan(OLD_MS)
        await f.write(f.U.editor, (w) => timeline.add(w, noteId))
        expect(await positionOf(noteId)).toBe(2500)
        await f.write(f.U.editor, (w) => timeline.remove(w, noteId))
        expect(await positionOf(noteId)).toBeNull()
        await f.write(f.U.editor, (w) => timeline.remove(w, noteId))
      })

      it('treats a restricted note as missing for editors, and lets owners and admins place it', async () => {
        const noteId = await fresh({ restricted: true })
        await expect(f.write(f.U.editor, (w) => timeline.add(w, noteId))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => timeline.remove(w, id.secret))).rejects.toBeInstanceOf(NotFound)
        expect([await positionOf(noteId), await positionOf(id.secret)]).toEqual([null, 500])
        await f.write(f.U.owner, (w) => timeline.add(w, noteId))
        expect(await positionOf(noteId)).not.toBeNull()
      })

      it('refuses notes in the trash or another workspace, and viewers', async () => {
        for (const noteId of [id.trashed, id.other, 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => timeline.add(w, noteId))).rejects.toBeInstanceOf(NotFound)
          await expect(f.write(f.U.owner, (w) => timeline.remove(w, noteId))).rejects.toBeInstanceOf(NotFound)
        }
        expect(await positionOf(id.other)).toBe(90_000)
        await expect(f.write(f.U.viewer, (w) => timeline.add(w, id.off))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => timeline.remove(w, id.first))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => timeline.add(w, id.secret))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => timeline.remove(w, id.secret))).rejects.toBeInstanceOf(Forbidden)
        expect(await positionOf(id.off)).toBeNull()
      })
    })

    describe('reorder', () => {
      it('numbers the listed notes in order, and leaves out the ones not listed', async () => {
        const [x, y] = [await fresh({ timelinePosition: 40_000 }), await fresh({ timelinePosition: 41_000 })]
        await f.write(f.U.editor, (w) => timeline.reorder(w, [y, x]))
        expect([await positionOf(y), await positionOf(x), await positionOf(id.secret)]).toEqual([0, 1000, 500])
        expect(ms((await f.note(y)).updated_at)).toBeGreaterThan(OLD_MS)
      })

      it('refuses the whole list for a note off the timeline, hidden, in the trash or elsewhere', async () => {
        const x = await fresh({ timelinePosition: 50_000 })
        for (const noteId of [id.off, id.secret, id.trashed, id.other, testId('timeline-missing'), 'not-a-uuid']) {
          await expect(f.write(f.U.editor, (w) => timeline.reorder(w, [x, noteId]))).rejects.toBeInstanceOf(NotFound)
        }
        await expect(f.write(f.U.editor, (w) => timeline.reorder(w, [x, x]))).rejects.toBeInstanceOf(BadRequest)
        expect([await positionOf(x), await positionOf(id.off)]).toEqual([50_000, null])
      })

      it('lets owners and admins reorder restricted notes, and refuses viewers', async () => {
        await f.write(f.U.owner, (w) => timeline.reorder(w, [id.secret, id.first]))
        expect([await positionOf(id.secret), await positionOf(id.first)]).toEqual([0, 1000])
        await expect(f.write(f.U.viewer, (w) => timeline.reorder(w, [id.first]))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => timeline.reorder(w, [id.secret]))).rejects.toBeInstanceOf(Forbidden)
      })
    })
  })
}

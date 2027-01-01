import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testWorkspace, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import * as board from './board'
import { openWorkspace } from './scope'
import { OLD_MS, ms, repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`board repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const fresh = (label = 'x') => testId(`board-${label}-${n++}`)
    const id = {
      todo: testId('board-todo'),
      done: testId('board-done'),
      otherColumn: testId('board-other-column'),
      a: testId('board-a'),
      b: testId('board-b'),
      secret: testId('board-secret'),
      trashed: testId('board-trashed'),
      off: testId('board-off'),
      stray: testId('board-stray'),
      other: testId('board-other'),
    }
    const read = async (user: string) => board.read(await openWorkspace(t.db, { id: user }, f.W))
    const placeOf = async (noteId: string) => {
      const row = await f.note(noteId)
      return [row.kanban_column_id, row.kanban_position === null ? null : Number(row.kanban_position)]
    }
    const column = (columnId: string) =>
      t.db.selectFrom('kanban_columns').selectAll().where('id', '=', columnId).executeTakeFirst()

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'board')
      await f.addColumn({ id: id.todo, name: 'To do', position: 0 })
      await f.addColumn({ id: id.done, name: 'Done', position: 1000 })
      await f.addColumn({ id: id.otherColumn, name: 'Elsewhere', position: 0, workspaceId: f.OTHER })
      await f.addNote({ id: id.a, title: 'A', body: '# Heading\n**Bold** text', columnId: id.todo, kanbanPosition: 1000 })
      await f.addNote({ id: id.b, title: 'B', columnId: id.todo, kanbanPosition: 0 })
      await f.addNote({ id: id.secret, title: 'Secret', restricted: true, columnId: id.todo, kanbanPosition: 500 })
      await f.addNote({ id: id.trashed, title: 'Trashed', deleted: true, columnId: id.done, kanbanPosition: 0 })
      await f.addNote({ id: id.off, title: 'Off the board' })
      // Stored before S-R2-1: a note of W in another workspace's column.
      await f.addNote({ id: id.stray, title: 'Stray', columnId: id.otherColumn, kanbanPosition: 0 })
      await f.addNote({ id: id.other, workspaceId: f.OTHER, title: 'Other', columnId: id.otherColumn, kanbanPosition: 0 })
      await f.addTags(id.a, ['work', 'lore'])
      await f.addTags(id.secret, ['secret'])
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('read', () => {
      it('has the columns in order and the visible cards on them, with excerpts and tags', async () => {
        const forEditor = await read(f.U.editor)
        expect(forEditor.columns).toEqual([
          { id: id.todo, name: 'To do', position: 0, color: null },
          { id: id.done, name: 'Done', position: 1000, color: null },
        ])
        expect(forEditor.cards).toEqual([
          { id: id.b, title: 'B', excerpt: '', restricted: false, kanban_column_id: id.todo, kanban_position: 0, tags: [] },
          { id: id.a, title: 'A', excerpt: 'Heading Bold text', restricted: false, kanban_column_id: id.todo, kanban_position: 1000, tags: ['lore', 'work'] },
        ])
        const forOwner = await read(f.U.owner)
        expect(forOwner.cards.map((c) => [c.title, c.tags])).toEqual([
          ['B', []],
          ['Secret', ['secret']],
          ['A', ['lore', 'work']],
        ])
      })

      it('counts a missing position as 0 on every engine', async () => {
        const columnId = fresh('col')
        await f.addColumn({ id: columnId, position: 5000 })
        const [first, second] = [fresh('card'), fresh('card')].sort()
        await f.addNote({ id: second, columnId, kanbanPosition: null })
        await f.addNote({ id: first, columnId, kanbanPosition: 0 })
        const third = fresh('card')
        await f.addNote({ id: third, columnId, kanbanPosition: 10 })
        const cards = (await read(f.U.owner)).cards.filter((c) => c.kanban_column_id === columnId).map((c) => c.id)
        expect(cards).toEqual([first, second, third])
        await t.db.deleteFrom('notes').where('id', 'in', [first, second, third]).execute()
        await t.db.deleteFrom('kanban_columns').where('id', '=', columnId).execute()
      })
    })

    describe('forNote', () => {
      const placement = async (user: string, noteId: string) => board.forNote(await openWorkspace(t.db, { id: user }, f.W), noteId)
      const columns = () => [
        { id: id.todo, name: 'To do', position: 0, color: null },
        { id: id.done, name: 'Done', position: 1000, color: null },
      ]

      it('has the board’s columns, the note’s column and whether it is on the timeline', async () => {
        expect(await placement(f.U.editor, id.a)).toEqual({ columns: columns(), kanban_column_id: id.todo, on_timeline: false })
        expect(await placement(f.U.viewer, id.off)).toEqual({ columns: columns(), kanban_column_id: null, on_timeline: false })
        const both = fresh('both')
        await f.addNote({ id: both, columnId: id.done, kanbanPosition: 0, timelinePosition: 0 })
        expect(await placement(f.U.editor, both)).toEqual({ columns: columns(), kanban_column_id: id.done, on_timeline: true })
        expect(await placement(f.U.owner, id.secret)).toMatchObject({ kanban_column_id: id.todo })
      })

      it('counts another workspace’s column as none, as the board does', async () => {
        expect(await placement(f.U.editor, id.stray)).toEqual({ columns: columns(), kanban_column_id: null, on_timeline: false })
      })

      it('is NotFound for a note the member can’t see', async () => {
        await expect(placement(f.U.editor, id.secret)).rejects.toBeInstanceOf(NotFound)
        for (const noteId of [id.trashed, id.other, 'not-an-id']) await expect(placement(f.U.owner, noteId)).rejects.toBeInstanceOf(NotFound)
      })
    })

    describe('columns', () => {
      it('creates a column after the last one, with the name trimmed', async () => {
        const columnId = await f.write(f.U.editor, (w) => board.createColumn(w, '  Doing  '))
        expect(await column(columnId)).toMatchObject({ workspace_id: f.W, name: 'Doing', color: null })
        expect(Number((await column(columnId))?.position)).toBe(2000)
        await t.db.deleteFrom('kanban_columns').where('id', '=', columnId).execute()
      })

      it('starts at 0 in a workspace with no columns', async () => {
        const empty = testId('board-empty')
        await t.db.insertInto('workspaces').values(testWorkspace(empty, f.U.owner)).execute()
        await t.db.insertInto('workspace_members').values(testMember(empty, f.U.owner, 'owner')).execute()
        const columnId = await f.write(f.U.owner, (w) => board.createColumn(w, 'First'), empty)
        expect(Number((await column(columnId))?.position)).toBe(0)
      })

      it('renames a column of this workspace only', async () => {
        const columnId = fresh('col')
        await f.addColumn({ id: columnId, position: 9000 })
        await f.write(f.U.editor, (w) => board.renameColumn(w, columnId, ' Later '))
        expect((await column(columnId))?.name).toBe('Later')
        for (const other of [id.otherColumn, 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => board.renameColumn(w, other, 'Hijack'))).rejects.toBeInstanceOf(NotFound)
        }
        expect((await column(id.otherColumn))?.name).toBe('Elsewhere')
        await t.db.deleteFrom('kanban_columns').where('id', '=', columnId).execute()
      })

      it('checks names, and refuses viewers', async () => {
        for (const name of ['', '   ', 'x'.repeat(61), 'a\nb']) {
          await expect(f.write(f.U.editor, (w) => board.createColumn(w, name))).rejects.toBeInstanceOf(BadRequest)
          await expect(f.write(f.U.editor, (w) => board.renameColumn(w, id.todo, name))).rejects.toBeInstanceOf(BadRequest)
        }
        await expect(f.write(f.U.viewer, (w) => board.createColumn(w, 'No'))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => board.renameColumn(w, id.todo, 'No'))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => board.deleteColumn(w, id.todo))).rejects.toBeInstanceOf(Forbidden)
        await expect(f.write(f.U.viewer, (w) => board.reorderColumns(w, [id.done, id.todo]))).rejects.toBeInstanceOf(Forbidden)
        expect((await column(id.todo))?.name).toBe('To do')
      })

      it('deletes a column, taking its notes off the board, in this workspace only', async () => {
        const columnId = fresh('col')
        await f.addColumn({ id: columnId, position: 8000 })
        const open = fresh('card')
        const hidden = fresh('card')
        const elsewhere = fresh('card')
        await f.addNote({ id: open, columnId, kanbanPosition: 0 })
        await f.addNote({ id: hidden, columnId, kanbanPosition: 1000, restricted: true })
        // Stored before S-R2-1: another workspace's note in this column. Nothing here writes it;
        // the foreign key clears its column when the column goes.
        await f.addNote({ id: elsewhere, workspaceId: f.OTHER, columnId, kanbanPosition: 3000 })
        await f.write(f.U.editor, (w) => board.deleteColumn(w, columnId))
        expect(await placeOf(elsewhere)).toEqual([null, 3000])
        expect(ms((await f.note(elsewhere)).updated_at)).toBe(OLD_MS)
        expect(await column(columnId)).toBeUndefined()
        for (const noteId of [open, hidden]) {
          expect(await placeOf(noteId)).toEqual([null, null])
          expect(ms((await f.note(noteId)).updated_at)).toBeGreaterThan(OLD_MS)
        }
      })

      it('refuses to delete another workspace’s column, and leaves its notes alone', async () => {
        await expect(f.write(f.U.owner, (w) => board.deleteColumn(w, id.otherColumn))).rejects.toBeInstanceOf(NotFound)
        expect(await column(id.otherColumn)).toBeDefined()
        expect(await placeOf(id.other)).toEqual([id.otherColumn, 0])
        expect(await placeOf(id.stray)).toEqual([id.otherColumn, 0])
        await expect(f.write(f.U.owner, (w) => board.deleteColumn(w, 'not-a-uuid'))).rejects.toBeInstanceOf(NotFound)
      })

      it('reorders columns, and refuses the whole list when one isn’t this workspace’s', async () => {
        await f.write(f.U.editor, (w) => board.reorderColumns(w, [id.done, id.todo]))
        expect((await read(f.U.editor)).columns.map((c) => [c.name, c.position])).toEqual([
          ['Done', 0],
          ['To do', 1000],
        ])
        for (const list of [[id.todo, id.otherColumn], [id.todo, testId('board-no-column')], [id.todo, 'not-a-uuid']]) {
          await expect(f.write(f.U.editor, (w) => board.reorderColumns(w, list))).rejects.toBeInstanceOf(NotFound)
        }
        await expect(f.write(f.U.editor, (w) => board.reorderColumns(w, [id.todo, id.todo]))).rejects.toBeInstanceOf(BadRequest)
        await expect(f.write(f.U.editor, (w) => board.reorderColumns(w, Array(501).fill(id.todo)))).rejects.toBeInstanceOf(BadRequest)
        // Rolled back: Done is still first.
        expect((await read(f.U.editor)).columns.map((c) => c.name)).toEqual(['Done', 'To do'])
        await f.write(f.U.editor, (w) => board.reorderColumns(w, [id.todo, id.done]))
      })
    })

    describe('placeCards', () => {
      it('fills a column in the listed order, moving a card from another column', async () => {
        const from = fresh('col')
        const to = fresh('col')
        await f.addColumn({ id: from, position: 20_000 })
        await f.addColumn({ id: to, position: 21_000 })
        const [x, y, z] = [fresh('card'), fresh('card'), fresh('card')]
        await f.addNote({ id: x, columnId: to, kanbanPosition: 0 })
        await f.addNote({ id: y, columnId: to, kanbanPosition: 1000 })
        await f.addNote({ id: z, columnId: from, kanbanPosition: 0 })
        await f.write(f.U.editor, (w) => board.placeCards(w, to, [y, z, x]))
        expect([await placeOf(y), await placeOf(z), await placeOf(x)]).toEqual([
          [to, 0],
          [to, 1000],
          [to, 2000],
        ])
        expect(ms((await f.note(z)).updated_at)).toBeGreaterThan(OLD_MS)
      })

      it('refuses the whole list for a card off the board, hidden, in the trash or elsewhere', async () => {
        const to = fresh('col')
        await f.addColumn({ id: to, position: 22_000 })
        const x = fresh('card')
        await f.addNote({ id: x, columnId: to, kanbanPosition: 0 })
        for (const card of [id.off, id.secret, id.trashed, id.other, testId('board-missing'), 'not-a-uuid']) {
          await expect(f.write(f.U.editor, (w) => board.placeCards(w, to, [x, card]))).rejects.toBeInstanceOf(NotFound)
        }
        await expect(f.write(f.U.editor, (w) => board.placeCards(w, to, [x, x]))).rejects.toBeInstanceOf(BadRequest)
        expect(await placeOf(x)).toEqual([to, 0])
        expect(await placeOf(id.off)).toEqual([null, null])
        expect(await placeOf(id.secret)).toEqual([id.todo, 500])
      })

      it('refuses a column of another workspace, and viewers', async () => {
        await expect(f.write(f.U.owner, (w) => board.placeCards(w, id.otherColumn, [id.b]))).rejects.toBeInstanceOf(NotFound)
        expect(await placeOf(id.b)).toEqual([id.todo, 0])
        await expect(f.write(f.U.viewer, (w) => board.placeCards(w, id.todo, [id.b]))).rejects.toBeInstanceOf(Forbidden)
        // Refused before anything is read, even for a card a viewer can't see.
        await expect(f.write(f.U.viewer, (w) => board.placeCards(w, id.todo, [id.secret]))).rejects.toBeInstanceOf(Forbidden)
      })

      it('lets owners and admins move restricted cards', async () => {
        await f.write(f.U.admin, (w) => board.placeCards(w, id.todo, [id.b, id.secret, id.a]))
        expect([await placeOf(id.b), await placeOf(id.secret), await placeOf(id.a)]).toEqual([
          [id.todo, 0],
          [id.todo, 1000],
          [id.todo, 2000],
        ])
      })
    })

    describe('setCardColumn', () => {
      it('puts a note at the end of a column, and takes it off the board', async () => {
        const noteId = fresh('card')
        await f.addNote({ id: noteId })
        const before = (await read(f.U.owner)).cards.filter((c) => c.kanban_column_id === id.todo)
        const top = Math.max(...before.map((c) => c.kanban_position ?? 0))
        await f.write(f.U.editor, (w) => board.setCardColumn(w, noteId, id.todo))
        expect(await placeOf(noteId)).toEqual([id.todo, top + 1000])
        expect(ms((await f.note(noteId)).updated_at)).toBeGreaterThan(OLD_MS)
        await f.write(f.U.editor, (w) => board.setCardColumn(w, noteId, id.todo))
        expect(await placeOf(noteId)).toEqual([id.todo, top + 1000])
        await f.write(f.U.editor, (w) => board.setCardColumn(w, noteId, null))
        expect(await placeOf(noteId)).toEqual([null, null])
      })

      it('counts hidden cards when it finds the end of a column', async () => {
        const columnId = fresh('col')
        await f.addColumn({ id: columnId, position: 30_000 })
        await f.addNote({ id: fresh('card'), columnId, kanbanPosition: 7000, restricted: true })
        const noteId = fresh('card')
        await f.addNote({ id: noteId })
        await f.write(f.U.editor, (w) => board.setCardColumn(w, noteId, columnId))
        expect(await placeOf(noteId)).toEqual([columnId, 8000])
      })

      it('refuses hidden notes, other workspaces’ columns, and viewers', async () => {
        await expect(f.write(f.U.editor, (w) => board.setCardColumn(w, id.secret, null))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.editor, (w) => board.setCardColumn(w, id.trashed, id.todo))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.owner, (w) => board.setCardColumn(w, id.off, id.otherColumn))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.owner, (w) => board.setCardColumn(w, id.other, id.todo))).rejects.toBeInstanceOf(NotFound)
        await expect(f.write(f.U.viewer, (w) => board.setCardColumn(w, id.off, id.todo))).rejects.toBeInstanceOf(Forbidden)
        expect(await placeOf(id.off)).toEqual([null, null])
        expect(await placeOf(id.secret)).not.toEqual([null, null])
      })
    })
  })
}

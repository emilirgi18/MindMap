import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, type TestDb } from '@/server/db/testing'
import { BadRequest } from '@/server/errors'
import { openWorkspace } from './scope'
import * as search from './search'
import { repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`search on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    const id = {
      lore: testId('search-lore'),
      eggs: testId('search-eggs'),
      secret: testId('search-secret'),
      trashed: testId('search-trashed'),
      other: testId('search-other'),
      percent: testId('search-percent'),
      under: testId('search-under'),
      notUnder: testId('search-not-under'),
      bang: testId('search-bang'),
      twinA: testId('search-twin-a'),
      twinB: testId('search-twin-b'),
    }
    const read = async (user: string) => openWorkspace(t.db, { id: user }, f.W)
    const found = async (user: string, text: string, exclude?: string[]) =>
      (await search.titles(await read(user), text, { exclude })).map((x) => x.title)

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'search')
      const day = (d: number) => `2020-01-${String(d).padStart(2, '0')}T00:00:00.000Z`
      await f.addNote({ id: id.lore, title: 'Dragon lore', updatedAt: day(9) })
      await f.addNote({ id: id.eggs, title: 'dragon eggs', updatedAt: day(8) })
      await f.addNote({ id: id.secret, title: 'Secret dragon', restricted: true, updatedAt: day(7) })
      await f.addNote({ id: id.trashed, title: 'Trashed dragon', deleted: true, updatedAt: day(6) })
      await f.addNote({ id: id.other, workspaceId: f.OTHER, title: 'Other dragon' })
      await f.addNote({ id: id.percent, title: '100% sure' })
      await f.addNote({ id: id.under, title: 'snake_case' })
      await f.addNote({ id: id.notUnder, title: 'snakeXcase' })
      await f.addNote({ id: id.bang, title: 'Wow!' })
      await f.addNote({ id: id.twinA, title: 'Twin' })
      await f.addNote({ id: id.twinB, title: 'twin' })
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('titles', () => {
      it('finds visible notes by part of the title, ignoring case, newest first', async () => {
        expect(await found(f.U.editor, 'DRAGON')).toEqual(['Dragon lore', 'dragon eggs'])
        expect(await found(f.U.viewer, ' dragon ')).toEqual(['Dragon lore', 'dragon eggs'])
        expect(await found(f.U.admin, 'dragon')).toEqual(['Dragon lore', 'dragon eggs', 'Secret dragon'])
      })

      it('treats %, _ and ! as text', async () => {
        expect(await found(f.U.owner, '%')).toEqual(['100% sure'])
        expect(await found(f.U.owner, 'e_c')).toEqual(['snake_case'])
        expect(await found(f.U.owner, '!')).toEqual(['Wow!'])
      })

      it('leaves out the notes asked, and ignores ids that aren’t UUIDs', async () => {
        expect(await found(f.U.owner, 'dragon', [id.lore, 'not-a-uuid'])).toEqual(['dragon eggs', 'Secret dragon'])
        await expect(search.titles(await read(f.U.owner), 'x', { exclude: Array(201).fill(id.lore) })).rejects.toBeInstanceOf(BadRequest)
      })

      it('finds nothing for empty or overlong text', async () => {
        for (const text of ['', '   ', 'x'.repeat(501)]) expect(await found(f.U.owner, text)).toEqual([])
      })

      it('returns at most 20', async () => {
        const rows = Array.from({ length: 25 }, (_, i) => f.noteRow({ id: testId(`search-many-${i}`), title: `Many ${i}`, workspaceId: f.W }))
        await t.db.insertInto('notes').values(rows).execute()
        expect(await found(f.U.owner, 'many')).toHaveLength(search.SEARCH_LIMIT)
      })
    })

    describe('byTitle', () => {
      it('finds the one visible note with that title, ignoring case', async () => {
        expect(await search.byTitle(await read(f.U.editor), 'dragon LORE')).toBe(id.lore)
        expect(await search.byTitle(await read(f.U.editor), 'snake_case')).toBe(id.under)
        expect(await search.byTitle(await read(f.U.admin), 'secret dragon')).toBe(id.secret)
      })

      it('is null for no match, part of a title, a hidden note, or two notes of that title', async () => {
        const editor = await read(f.U.editor)
        for (const title of ['dragon', 'Secret dragon', 'Trashed dragon', 'Other dragon', 'Twin', '100%', '', 'x'.repeat(501)]) {
          expect(await search.byTitle(editor, title)).toBeNull()
        }
      })
    })
  })
}

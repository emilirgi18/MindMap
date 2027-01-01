import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import { locateNote } from '@/server/repos/notes'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { collabTopic, collabTopics, parseNoteIds } from './realtime'

describe('parseNoteIds', () => {
  const a = '0194f5c8-0000-7000-8000-00000000000a'
  const b = '0194f5c8-0000-7000-8000-00000000000b'

  it('takes 1 to 5 ids, lower-cased, each once', () => {
    expect(parseNoteIds(a)).toEqual([a])
    expect(parseNoteIds(` ${a.toUpperCase()},${b} ,${a}`)).toEqual([a, b])
    expect(parseNoteIds([a, b, a, b, a].join(','))).toEqual([a, b])
  })

  it('refuses no list or a long one, and is NotFound for anything that isn’t an id', () => {
    for (const value of [null, undefined, '', '  ', 42, [a]]) expect(() => parseNoteIds(value)).toThrow(BadRequest)
    expect(() => parseNoteIds(Array(6).fill(a).join(','))).toThrow(BadRequest)
    for (const value of ['nope', `${a},`, `${a},../x`]) expect(() => parseNoteIds(value)).toThrow(NotFound)
  })
})

for (const engine of testEngines()) {
  describe(`collab topics on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    const OPEN = newId()
    const RESTRICTED = newId()
    const TRASHED = newId()
    const ELSEWHERE = newId()
    const WAITING = testId('rt-waiting')
    const STRANGER = testId('rt-stranger')

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'rt')
      await f.addNote({ id: OPEN })
      await f.addNote({ id: RESTRICTED, restricted: true })
      await f.addNote({ id: TRASHED, deleted: true })
      await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER })
      await t.db.insertInto('profiles').values([testProfile(WAITING, false), testProfile(STRANGER, true)]).execute()
      await t.db.insertInto('workspace_members').values(testMember(f.W, WAITING, 'editor')).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('finds a note’s workspace whoever asks, and nothing for an id that isn’t a note', async () => {
      expect(await locateNote(t.db, OPEN)).toBe(f.W)
      expect(await locateNote(t.db, ELSEWHERE.toUpperCase())).toBe(f.OTHER)
      expect(await locateNote(t.db, newId())).toBeNull()
      expect(await locateNote(t.db, 'not-an-id')).toBeNull()
    })

    it('lets owners, admins and editors read and send, and viewers only read', async () => {
      for (const who of [f.U.owner, f.U.admin, f.U.editor]) {
        expect(await collabTopics(t.db, { id: who }, [OPEN])).toEqual({ read: [collabTopic(OPEN)], write: [collabTopic(OPEN)] })
      }
      expect(await collabTopics(t.db, { id: f.U.viewer }, [OPEN])).toEqual({ read: [collabTopic(OPEN)], write: [] })
    })

    it('gives a restricted note to owners and admins only', async () => {
      for (const who of [f.U.owner, f.U.admin]) {
        expect(await collabTopics(t.db, { id: who }, [RESTRICTED])).toEqual({ read: [collabTopic(RESTRICTED)], write: [collabTopic(RESTRICTED)] })
      }
      for (const who of [f.U.editor, f.U.viewer]) await expect(collabTopics(t.db, { id: who }, [RESTRICTED])).rejects.toThrow(NotFound)
    })

    it('leaves out notes the user can’t see, and keeps the rest', async () => {
      const gone = newId()
      expect(await collabTopics(t.db, { id: f.U.editor }, [RESTRICTED, OPEN, TRASHED, ELSEWHERE, gone])).toEqual({
        read: [collabTopic(OPEN)],
        write: [collabTopic(OPEN)],
      })
    })

    it('is NotFound when nothing is left: a stranger, a waiting member, the trash, another workspace', async () => {
      for (const [who, notes] of [
        [STRANGER, [OPEN]],
        [WAITING, [OPEN]],
        [testId('rt-no-profile'), [OPEN]],
        [f.U.owner, [TRASHED]],
        [f.U.editor, [ELSEWHERE]],
        [f.U.owner, [newId()]],
      ] as const) {
        await expect(collabTopics(t.db, { id: who }, notes)).rejects.toThrow(NotFound)
      }
    })
  })
}

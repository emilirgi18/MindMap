import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { fakeStorage, FAKE_STORAGE_ORIGIN } from '@/server/storage/testing'
import { prepareImageUpload, signImageRead } from './images'

const UUID_V7 = '[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const FILE = 'ac68921a-91ac-40f0-83b0-fac6432b0837.png'

for (const engine of testEngines()) {
  describe(`image service on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    const WAITING = testId('img-waiting')
    const STRANGER = testId('img-stranger')

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'img')
      await t.db.insertInto('profiles').values([testProfile(WAITING, false), testProfile(STRANGER, true)]).execute()
      await t.db.insertInto('workspace_members').values(testMember(f.W, WAITING, 'editor')).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('prepareImageUpload', () => {
      it('gives an owner, an admin and an editor a URL for one new file, named by the server', async () => {
        for (const who of [f.U.owner, f.U.admin, f.U.editor]) {
          const storage = fakeStorage()
          const upload = await prepareImageUpload(t.db, storage, { id: who }, f.W, 'IMAGE/PNG')
          expect(storage.uploads).toHaveLength(1)
          const { path, contentType } = storage.uploads[0]
          expect(path).toMatch(new RegExp(`^${f.W}/images/${UUID_V7}\\.png$`))
          expect(contentType).toBe('image/png')
          expect(upload).toEqual({
            url: `${FAKE_STORAGE_ORIGIN}/upload/${path}?token=t`,
            headers: { 'content-type': 'image/png' },
            src: `/api/images/${path.replace('/images/', '/')}`,
          })
        }
      })

      it('names every file anew, with the type’s own extension', async () => {
        const storage = fakeStorage()
        for (const type of ['image/jpeg', 'image/gif', 'image/webp', 'image/jpeg']) await prepareImageUpload(t.db, storage, { id: f.U.editor }, f.W, type)
        const names = storage.uploads.map((u) => u.path.split('/').pop())
        expect(new Set(names).size).toBe(4)
        expect(names.map((n) => n!.split('.')[1])).toEqual(['jpg', 'gif', 'webp', 'jpg'])
      })

      it('refuses a viewer, and asks storage for nothing', async () => {
        const storage = fakeStorage()
        await expect(prepareImageUpload(t.db, storage, { id: f.U.viewer }, f.W, 'image/png')).rejects.toBeInstanceOf(Forbidden)
        expect(storage.uploads).toEqual([])
      })

      it('is NotFound for anyone who can’t see the workspace, and for an id that isn’t one', async () => {
        const storage = fakeStorage()
        for (const [who, workspace] of [
          [STRANGER, f.W],
          [WAITING, f.W],
          [testId('img-no-profile'), f.W],
          [f.U.editor, f.OTHER],
          [f.U.owner, 'not-a-uuid'],
          [f.U.owner, 42],
        ] as const) {
          await expect(prepareImageUpload(t.db, storage, { id: who }, workspace, 'image/png')).rejects.toBeInstanceOf(NotFound)
        }
        expect(storage.uploads).toEqual([])
      })

      it('takes only JPEG, PNG, GIF and WebP, and says so', async () => {
        const storage = fakeStorage()
        for (const type of ['image/svg+xml', 'text/html', 'image/png; x=1', '', undefined, 42]) {
          const refused = prepareImageUpload(t.db, storage, { id: f.U.owner }, f.W, type)
          await expect(refused).rejects.toBeInstanceOf(BadRequest)
          await expect(refused).rejects.toThrow('Use a JPEG, PNG, GIF or WebP image.')
        }
        expect(storage.uploads).toEqual([])
      })
    })

    describe('signImageRead', () => {
      it('signs an hour’s read for any approved member, viewers included', async () => {
        const storage = fakeStorage()
        storage.files.add(`${f.W}/images/${FILE}`)
        for (const who of [f.U.owner, f.U.viewer]) {
          expect(await signImageRead(t.db, storage, { id: who }, f.W, FILE)).toBe(`${FAKE_STORAGE_ORIGIN}/read/${f.W}/images/${FILE}?token=t`)
        }
        expect(storage.reads).toEqual([
          { path: `${f.W}/images/${FILE}`, seconds: 3600 },
          { path: `${f.W}/images/${FILE}`, seconds: 3600 },
        ])
        // The path is the stored, lower-case one whatever case the link has.
        expect(await signImageRead(t.db, storage, { id: f.U.owner }, f.W.toUpperCase(), FILE)).toContain(`/read/${f.W}/images/${FILE}`)
      })

      it('is NotFound alike for a stranger, a waiting member, a bad path and a missing file', async () => {
        const storage = fakeStorage()
        storage.files.add(`${f.W}/images/${FILE}`)
        for (const [who, workspace, file] of [
          [STRANGER, f.W, FILE],
          [WAITING, f.W, FILE],
          [f.U.owner, f.W, 'photo.png'],
          [f.U.owner, f.W, `../${FILE}`],
          [f.U.owner, 'w1', FILE],
        ] as const) {
          await expect(signImageRead(t.db, storage, { id: who }, workspace, file)).rejects.toBeInstanceOf(NotFound)
        }
        expect(storage.reads).toEqual([])
        await expect(signImageRead(t.db, storage, { id: f.U.owner }, f.W, FILE.replace('ac', 'bd'))).rejects.toBeInstanceOf(NotFound)
      })
    })
  })
}

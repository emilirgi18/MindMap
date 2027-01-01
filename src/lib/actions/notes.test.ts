import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { fromDbBool, newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The note actions against the SQLite fixtures, as each role, with the
// AuthPort stubbed and revalidatePath recorded (it needs a request).
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { createLinkedNote, createNote, deleteNote, renameNote, setNoteFolder, setNoteRestricted } = await import('./notes')

const REFUSED = { error: "You don't have permission to do that." }
const GONE = { error: "That item doesn't exist or was removed." }
const SIGNED_OUT = { error: 'Please sign in again.' }

let t: TestDb
let f: RepoFixture
const OPEN = newId()
const SECRET = newId()
const FOLDER = newId()
const TRASHED_FOLDER = newId()

async function noteCount() {
  return (await t.db.selectFrom('notes').select('id').execute()).length
}
async function revision() {
  return Number((await t.db.selectFrom('workspaces').select('revision').where('id', '=', f.W).executeTakeFirstOrThrow()).revision)
}
/** Where createNote sent the browser: Next's redirect throws, with the address in its digest. */
async function wentTo(run: Promise<unknown>): Promise<string> {
  const err = (await run.then(
    (value) => {
      throw new Error(`expected a redirect, got ${JSON.stringify(value)}`)
    },
    (e: unknown) => e,
  )) as { digest?: string }
  const url = /;(\/[^;]+);/.exec(err.digest ?? '')?.[1]
  if (!url) throw err
  return url
}
const refreshedWorkspace = () => expect(h.revalidated).toEqual([[`/workspace/${f.W}`, 'layout']])

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'notes-actions')
  await f.addNote({ id: OPEN, title: 'Open' })
  await f.addNote({ id: SECRET, title: 'Secret', restricted: true })
  await f.addFolder({ id: FOLDER })
  await f.addFolder({ id: TRASHED_FOLDER, deleted: true })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('createNote', () => {
  it('makes a note at the top, refreshes the workspace and goes to the note', async () => {
    const url = await wentTo(createNote(f.W))
    const id = /\/note\/([0-9a-f-]{36})$/.exec(url)![1]
    expect(url).toBe(`/workspace/${f.W}/note/${id}`)
    const row = await f.note(id)
    expect([row.title, row.folder_id, fromDbBool(row.restricted), row.user_id]).toEqual(['Untitled', null, false, f.U.editor])
    refreshedWorkspace()
  })

  it('makes one in a folder, and a restricted one for an owner', async () => {
    const inFolder = /\/note\/(.+)$/.exec(await wentTo(createNote(f.W, FOLDER)))![1]
    expect((await f.note(inFolder)).folder_id).toBe(FOLDER)
    h.userId = f.U.owner
    const restricted = /\/note\/(.+)$/.exec(await wentTo(createNote(f.W, null, true)))![1]
    expect(fromDbBool((await f.note(restricted)).restricted)).toBe(true)
  })

  it('refreshes and goes by the id as parsed, in lower case', async () => {
    expect(await wentTo(createNote(f.W.toUpperCase()))).toMatch(new RegExp(`^/workspace/${f.W}/note/`))
    refreshedWorkspace()
  })

  it('answers why it can’t, and makes nothing, refreshes nothing, leaves the revision', async () => {
    const before = [await noteCount(), await revision()]
    expect(await createNote(f.W, null, true)).toEqual(REFUSED)
    expect(await createNote(f.W, TRASHED_FOLDER)).toEqual(GONE)
    expect(await createNote(f.W, 7)).toEqual(GONE)
    expect(await createNote(f.W, null, 'yes')).toEqual({ error: 'Expected yes or no.' })
    expect(await createNote(f.OTHER)).toEqual(GONE)
    expect(await createNote(42)).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await createNote(f.W)).toEqual(REFUSED)
    h.userId = null
    expect(await createNote(f.W)).toEqual(SIGNED_OUT)
    expect([await noteCount(), await revision()]).toEqual(before)
    expect(h.revalidated).toEqual([])
  })
})

describe('createLinkedNote', () => {
  it('makes the note with its title and links to it from the note being written', async () => {
    const result = await createLinkedNote(OPEN, f.W, 'Dragons')
    const id = result.data!.id
    expect((await f.note(id)).title).toBe('Dragons')
    expect(await t.db.selectFrom('note_links').select('target_id').where('source_id', '=', OPEN).execute()).toEqual([{ target_id: id }])
    refreshedWorkspace()
  })

  it('makes it unlinked when no note is being written', async () => {
    const { id } = (await createLinkedNote(null, f.W, 'Loose')).data!
    expect(await t.db.selectFrom('note_links').select('id').where('target_id', '=', id).execute()).toEqual([])
  })

  it('makes neither when the link can’t be made, nor for a bad title', async () => {
    const before = await noteCount()
    expect(await createLinkedNote(SECRET, f.W, 'Behind the secret')).toEqual(GONE)
    expect(await createLinkedNote(OPEN, f.W, 'x'.repeat(501))).toEqual({ error: 'A title is at most 500 characters.' })
    expect(await createLinkedNote(OPEN, f.W, 5)).toEqual({ error: 'A title is at most 500 characters.' })
    expect(await createLinkedNote(OPEN, f.OTHER, 'Elsewhere')).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await createLinkedNote(OPEN, f.W, 'Viewer')).toEqual(REFUSED)
    expect(await noteCount()).toBe(before)
    expect(h.revalidated).toEqual([])
  })
})

describe('renameNote', () => {
  it('renames without refreshing the page, as it is made while typing', async () => {
    expect(await renameNote(OPEN, f.W, 'Open, renamed')).toEqual({ data: undefined })
    expect((await f.note(OPEN)).title).toBe('Open, renamed')
    expect(h.revalidated).toEqual([])
  })

  it('refuses a viewer, a restricted note for an editor, and a bad title', async () => {
    expect(await renameNote(SECRET, f.W, 'Nope')).toEqual(GONE)
    expect(await renameNote(OPEN, f.W, 'x'.repeat(501))).toEqual({ error: 'A title is at most 500 characters.' })
    expect(await renameNote(OPEN, f.W, null)).toEqual({ error: 'A title is at most 500 characters.' })
    h.userId = f.U.viewer
    expect(await renameNote(OPEN, f.W, 'Nope')).toEqual(REFUSED)
    expect((await f.note(SECRET)).title).toBe('Secret')
  })
})

describe('setNoteFolder', () => {
  it('moves a note into a folder and back to the top, refreshing each time', async () => {
    expect(await setNoteFolder(OPEN, f.W, FOLDER)).toEqual({ data: undefined })
    expect((await f.note(OPEN)).folder_id).toBe(FOLDER)
    expect(await setNoteFolder(OPEN, f.W, null)).toEqual({ data: undefined })
    expect((await f.note(OPEN)).folder_id).toBeNull()
    expect(h.revalidated).toHaveLength(2)
  })

  it('refuses a folder in the trash, a bad folder and a viewer', async () => {
    expect(await setNoteFolder(OPEN, f.W, TRASHED_FOLDER)).toEqual(GONE)
    expect(await setNoteFolder(OPEN, f.W, { id: FOLDER })).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await setNoteFolder(OPEN, f.W, FOLDER)).toEqual(REFUSED)
    expect(h.revalidated).toEqual([])
  })
})

describe('setNoteRestricted', () => {
  it('lets owners and admins restrict a note and open it again', async () => {
    h.userId = f.U.owner
    expect(await setNoteRestricted(OPEN, f.W, true)).toEqual({ data: undefined })
    expect(fromDbBool((await f.note(OPEN)).restricted)).toBe(true)
    h.userId = f.U.admin
    expect(await setNoteRestricted(OPEN, f.W, false)).toEqual({ data: undefined })
    expect(fromDbBool((await f.note(OPEN)).restricted)).toBe(false)
    expect(h.revalidated).toHaveLength(2)
  })

  it('refuses editors and anything but yes or no', async () => {
    expect(await setNoteRestricted(OPEN, f.W, true)).toEqual(REFUSED)
    h.userId = f.U.owner
    expect(await setNoteRestricted(OPEN, f.W, 'true')).toEqual({ error: 'Expected yes or no.' })
    expect(await setNoteRestricted(OPEN, f.W, 1)).toEqual({ error: 'Expected yes or no.' })
    expect(fromDbBool((await f.note(OPEN)).restricted)).toBe(false)
  })
})

describe('deleteNote', () => {
  it('puts the note in the trash once', async () => {
    const id = newId()
    await f.addNote({ id })
    expect(await deleteNote(id, f.W)).toEqual({ data: undefined })
    expect((await f.note(id)).deleted_at).not.toBeNull()
    refreshedWorkspace()
    expect(await deleteNote(id, f.W)).toEqual(GONE)
  })

  it('refuses a viewer, and a restricted note for an editor', async () => {
    expect(await deleteNote(SECRET, f.W)).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await deleteNote(OPEN, f.W)).toEqual(REFUSED)
    expect((await f.note(OPEN)).deleted_at).toBeNull()
  })
})

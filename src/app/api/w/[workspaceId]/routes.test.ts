import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { testEngine, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// Every GET route under /api/w/[workspaceId] against the SQLite fixtures, as
// each role, with the AuthPort stubbed. The repositories' own contract tests
// cover what each reader leaves out on every engine; these check that each
// route reads as the signed-in member, answers the shape its view takes,
// and refuses the same way everywhere.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))

type Handler = { GET: (request: NextRequest, props: { params: Promise<Record<string, string>> }) => Promise<Response> }
const routes = {
  revision: (await import('./revision/route')) as unknown as Handler,
  tree: (await import('./tree/route')) as unknown as Handler,
  board: (await import('./board/route')) as unknown as Handler,
  timeline: (await import('./timeline/route')) as unknown as Handler,
  graph: (await import('./graph/route')) as unknown as Handler,
  tags: (await import('./tags/route')) as unknown as Handler,
  search: (await import('./notes/search/route')) as unknown as Handler,
  byTitle: (await import('./notes/by-title/route')) as unknown as Handler,
  noteLinks: (await import('./notes/[noteId]/links/route')) as unknown as Handler,
  noteTags: (await import('./notes/[noteId]/tags/route')) as unknown as Handler,
  noteBoard: (await import('./notes/[noteId]/board/route')) as unknown as Handler,
}

let t: TestDb
let f: RepoFixture
const FOLDER = testId('routes-folder')
const TODO = testId('routes-todo')
const [A, B, SECRET, TRASHED, ELSEWHERE] = ['a', 'b', 'secret', 'trashed', 'elsewhere'].map((n) => testId(`routes-${n}`))
const WAITING = testId('routes-waiting')

/** Calls a route as the browser would, and reads its answer. */
async function get(route: Handler, workspaceId: string, { noteId, query = '' }: { noteId?: string; query?: string } = {}) {
  const params: Record<string, string> = noteId === undefined ? { workspaceId } : { workspaceId, noteId }
  const res = await route.GET(new NextRequest(`http://localhost:3000/api/w/${workspaceId}/x${query}`), { params: Promise.resolve(params) })
  expect(res.headers.get('cache-control')).toBe('no-store')
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}
/** A 200's body, as the view will take it. */
async function ok<T = Record<string, unknown>>(...args: Parameters<typeof get>): Promise<T> {
  const { status, body } = await get(...args)
  expect(status).toBe(200)
  return body as T
}
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id)

const GONE = { error: "That item doesn't exist or was removed." }

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'routes')
  await f.addFolder({ id: FOLDER, name: 'Places' })
  await f.addColumn({ id: TODO, name: 'To do', position: 0 })
  await f.addNote({ id: A, title: 'Alpha', folderId: FOLDER, columnId: TODO, kanbanPosition: 0, timelinePosition: 0 })
  await f.addNote({ id: B, title: 'Beta', timelinePosition: 1000 })
  await f.addNote({ id: SECRET, title: 'Secret plan', restricted: true, columnId: TODO, kanbanPosition: 1000, timelinePosition: 2000 })
  await f.addNote({ id: TRASHED, title: 'Alpha, trashed', deleted: true })
  await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER, title: 'Alpha elsewhere' })
  await f.addLink(A, B)
  await f.addLink(A, SECRET)
  await f.addTags(A, ['lore'])
  await f.addTags(SECRET, ['hidden'])
  await t.db.insertInto('profiles').values(testProfile(WAITING, false)).execute()
  await t.db.insertInto('workspace_members').values(testMember(f.W, WAITING, 'editor')).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
})

describe('every route', () => {
  const calls: [string, Handler, { noteId?: string; query?: string }][] = [
    ['revision', routes.revision, {}],
    ['tree', routes.tree, {}],
    ['board', routes.board, {}],
    ['timeline', routes.timeline, {}],
    ['graph', routes.graph, {}],
    ['tags', routes.tags, {}],
    ['notes/search', routes.search, { query: '?q=alpha' }],
    ['notes/by-title', routes.byTitle, { query: '?title=Alpha' }],
    ['note links', routes.noteLinks, { noteId: A }],
    ['note tags', routes.noteTags, { noteId: A }],
    ['note board', routes.noteBoard, { noteId: A }],
  ]

  it.each(calls)('%s answers a member, and never anyone else', async (_name, route, options) => {
    for (const who of [f.U.owner, f.U.admin, f.U.editor, f.U.viewer]) {
      h.userId = who
      expect((await get(route, f.W, options)).status).toBe(200)
    }
    h.userId = null
    expect(await get(route, f.W, options)).toEqual({ status: 401, body: { error: 'Please sign in again.' } })
    // A waiting member, a workspace the user isn't in, and no workspace id at all.
    h.userId = WAITING
    expect(await get(route, f.W, options)).toEqual({ status: 404, body: GONE })
    h.userId = f.U.editor
    expect(await get(route, f.OTHER, options)).toEqual({ status: 404, body: GONE })
    expect(await get(route, 'not-a-workspace', options)).toEqual({ status: 404, body: GONE })
  })
})

describe('the workspace’s views', () => {
  it('revision: a number that every write moves', async () => {
    const { revision } = await ok<{ revision: number }>(routes.revision, f.W)
    expect(typeof revision).toBe('number')
    await t.db.updateTable('workspaces').set((eb) => ({ revision: eb('revision', '+', 1) })).where('id', '=', f.W).execute()
    expect(await ok(routes.revision, f.W)).toEqual({ revision: revision + 1 })
  })

  it('tree: folders, the notes the member may see, and their tags only', async () => {
    const forEditor = await ok<{ folders: { id: string }[]; notes: { id: string }[]; tags: unknown[] }>(routes.tree, f.W)
    expect(forEditor.folders).toEqual([{ id: FOLDER, name: 'Places', parent_id: null }])
    expect(ids(forEditor.notes).sort()).toEqual([A, B].sort())
    expect(forEditor.tags).toEqual([{ note_id: A, name: 'lore' }])
    h.userId = f.U.owner
    const forOwner = await ok<{ notes: { id: string }[]; tags: { name: string }[] }>(routes.tree, f.W)
    expect(ids(forOwner.notes).sort()).toEqual([A, B, SECRET].sort())
    expect(forOwner.tags.map((g) => g.name).sort()).toEqual(['hidden', 'lore'])
  })

  it('board, timeline and graph: only what the member may see', async () => {
    const board = await ok<{ columns: { id: string }[]; cards: { id: string }[] }>(routes.board, f.W)
    expect([ids(board.columns), ids(board.cards)]).toEqual([[TODO], [A]])
    expect(ids((await ok<{ items: { id: string }[] }>(routes.timeline, f.W)).items)).toEqual([A, B])
    const graph = await ok<{ nodes: { id: string }[]; links: unknown[] }>(routes.graph, f.W)
    expect(ids(graph.nodes).sort()).toEqual([A, B].sort())
    expect(graph.links).toEqual([{ source_id: A, target_id: B }])
    h.userId = f.U.admin
    expect(ids((await ok<{ cards: { id: string }[] }>(routes.board, f.W)).cards)).toEqual([A, SECRET])
    expect(ids((await ok<{ items: { id: string }[] }>(routes.timeline, f.W)).items)).toEqual([A, B, SECRET])
    expect((await ok<{ links: unknown[] }>(routes.graph, f.W)).links).toHaveLength(2)
  })

  it('tags: the names on notes the member may see', async () => {
    expect(await ok(routes.tags, f.W)).toEqual({ names: ['lore'] })
    h.userId = f.U.owner
    expect(await ok(routes.tags, f.W)).toEqual({ names: ['hidden', 'lore'] })
  })

  it('notes/search: titles containing the text, with notes left out, and 400 without any text', async () => {
    expect(await ok(routes.search, f.W, { query: '?q=ALPHA' })).toEqual({ notes: [{ id: A, title: 'Alpha' }] })
    expect(await ok(routes.search, f.W, { query: `?q=a&exclude=${A},${B}` })).toEqual({ notes: [] })
    expect(await ok(routes.search, f.W, { query: '?q=plan' })).toEqual({ notes: [] })
    h.userId = f.U.owner
    expect(await ok(routes.search, f.W, { query: '?q=plan' })).toEqual({ notes: [{ id: SECRET, title: 'Secret plan' }] })
    expect(await get(routes.search, f.W)).toEqual({ status: 400, body: { error: 'Search for some text.' } })
  })

  it('notes/by-title: the one note a wikilink names, or null', async () => {
    expect(await ok(routes.byTitle, f.W, { query: '?title=alpha' })).toEqual({ id: A })
    expect(await ok(routes.byTitle, f.W, { query: '?title=Secret%20plan' })).toEqual({ id: null })
    expect(await ok(routes.byTitle, f.W, { query: '?title=Alpha%20elsewhere' })).toEqual({ id: null })
    // Exactly the title: part of one names nothing.
    expect(await ok(routes.byTitle, f.W, { query: '?title=Alph' })).toEqual({ id: null })
    expect(await ok(routes.byTitle, f.W)).toEqual({ id: null })
    h.userId = f.U.owner
    expect(await ok(routes.byTitle, f.W, { query: '?title=secret%20PLAN' })).toEqual({ id: SECRET })
  })
})

describe('a note’s panels', () => {
  it('links: both ways, only to notes the member may see', async () => {
    expect(await ok(routes.noteLinks, f.W, { noteId: A })).toEqual({ links: [{ id: B, title: 'Beta' }], backlinks: [] })
    expect(await ok(routes.noteLinks, f.W, { noteId: B })).toEqual({ links: [], backlinks: [{ id: A, title: 'Alpha' }] })
    h.userId = f.U.owner
    expect(await ok(routes.noteLinks, f.W, { noteId: A })).toEqual({
      links: [
        { id: B, title: 'Beta' },
        { id: SECRET, title: 'Secret plan' },
      ],
      backlinks: [],
    })
  })

  it('tags and board: the note’s own', async () => {
    expect(await ok(routes.noteTags, f.W, { noteId: A })).toEqual({ names: ['lore'] })
    expect(await ok(routes.noteTags, f.W, { noteId: B })).toEqual({ names: [] })
    expect(await ok(routes.noteBoard, f.W, { noteId: A })).toEqual({
      columns: [{ id: TODO, name: 'To do', position: 0, color: null }],
      kanban_column_id: TODO,
      on_timeline: true,
    })
    expect(await ok(routes.noteBoard, f.W, { noteId: B })).toMatchObject({ kanban_column_id: null, on_timeline: true })
  })

  it.each([
    ['links', routes.noteLinks],
    ['tags', routes.noteTags],
    ['board', routes.noteBoard],
  ])('%s: 404 for a note the member can’t see, in the trash, elsewhere or not a note', async (_name, route) => {
    for (const noteId of [SECRET, TRASHED, ELSEWHERE, 'not-a-note']) expect(await get(route, f.W, { noteId })).toEqual({ status: 404, body: GONE })
    h.userId = f.U.owner
    expect(await get(route, f.OTHER, { noteId: A })).toEqual({ status: 404, body: GONE })
    expect((await get(route, f.W, { noteId: SECRET })).status).toBe(200)
  })
})

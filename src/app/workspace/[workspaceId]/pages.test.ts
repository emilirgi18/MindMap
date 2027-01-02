import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemberWorkspace } from '@/lib/data/types'
import type { NoteListItem } from '@/lib/types'
import { testId, testEngine, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import * as invites from '@/server/repos/invites'
import { GRAPH_NOTE_LIMIT } from '@/server/repos/links'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { has, outcome, propsOf, rendered } from '@/server/services/testing/pages'

// The workspace layout and its pages (DL-T23) against the SQLite fixtures,
// with the AuthPort stubbed and the view components mocked: each page reads
// as the signed-in account, read fresh, hands its view what the repositories
// let this member see, and turns everyone else away. The repositories'
// contract tests cover the reads on every engine.
const h = vi.hoisted(() => {
  const stub = (name: string) => Object.assign(() => null, { displayName: name })
  return {
    db: undefined as unknown,
    userId: null as string | null,
    cookie: undefined as string | undefined,
    ui: {
      WorkspaceAccessProvider: stub('WorkspaceAccessProvider'),
      WorkspaceShell: stub('WorkspaceShell'),
      WorkspaceSidebar: stub('WorkspaceSidebar'),
      WorkspacePalette: stub('WorkspacePalette'),
      KanbanView: stub('KanbanView'),
      TimelineView: stub('TimelineView'),
      GraphPageClient: stub('GraphPageClient'),
      NoteView: stub('NoteView'),
      MembersView: stub('MembersView'),
      InvitePanel: stub('InvitePanel'),
      NewNoteButton: stub('NewNoteButton'),
      EmptyState: stub('EmptyState'),
      Heading: stub('Heading'),
      PageHeader: stub('PageHeader'),
      Text: stub('Text'),
    },
  }
})
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'mm_sidebar' && h.cookie ? { name, value: h.cookie } : undefined) }),
}))
vi.mock('@/components/shell/WorkspaceShell', () => ({ WorkspaceShell: h.ui.WorkspaceShell }))
vi.mock('@/components/shell/workspaceAccess', () => ({ WorkspaceAccessProvider: h.ui.WorkspaceAccessProvider }))
vi.mock('@/components/shell/WorkspaceSidebar', () => ({ WorkspaceSidebar: h.ui.WorkspaceSidebar }))
vi.mock('@/components/shell/WorkspacePalette', () => ({ WorkspacePalette: h.ui.WorkspacePalette }))
vi.mock('@/components/kanban/KanbanView', () => ({ default: h.ui.KanbanView }))
vi.mock('@/components/timeline/TimelineView', () => ({ default: h.ui.TimelineView }))
vi.mock('@/components/graph/GraphPageClient', () => ({ default: h.ui.GraphPageClient }))
vi.mock('@/components/graph/GraphView', () => ({}))
vi.mock('@/components/editor/NoteView', () => ({ default: h.ui.NoteView }))
vi.mock('@/components/members/MembersView', () => ({ default: h.ui.MembersView }))
vi.mock('@/components/members/InvitePanel', () => ({ default: h.ui.InvitePanel }))
vi.mock('@/components/notes/NewNoteButton', () => ({ NewNoteButton: h.ui.NewNoteButton }))
vi.mock('@emilirgi/ui', () => ({ EmptyState: h.ui.EmptyState, Heading: h.ui.Heading, PageHeader: h.ui.PageHeader, Text: h.ui.Text }))

const { default: Layout } = await import('./layout')
const { default: HomePage } = await import('./page')
const { default: KanbanPage } = await import('./kanban/page')
const { default: TimelinePage } = await import('./timeline/page')
const { default: GraphPage } = await import('./graph/page')
const { default: MembersPage } = await import('./members/page')
const { default: NotePage } = await import('./note/[noteId]/page')

let t: TestDb
let f: RepoFixture
const PERSONAL = testId('pages-personal')
const CREW = testId('pages-crew')
const FOLDER = testId('pages-folder')
const TODO = testId('pages-todo')
const [A, B, SECRET, TRASHED, ELSEWHERE] = ['a', 'b', 'secret', 'trashed', 'elsewhere'].map((n) => testId(`pages-${n}`))
const WAITING = testId('pages-waiting')
const GONE = testId('pages-gone')

const params = (workspaceId: string) => ({ params: Promise.resolve({ workspaceId }) })
const layout = (workspaceId: string) => Layout({ children: 'page', ...params(workspaceId) })
const notePage = (workspaceId: string, noteId: string) => NotePage({ params: Promise.resolve({ workspaceId, noteId }) })
const ids = (rows: unknown) => (rows as { id: string }[]).map((r) => r.id)

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'pages')
  await t.db
    .insertInto('workspaces')
    .values([testWorkspace(PERSONAL, f.U.editor, 'personal'), testWorkspace(CREW, f.U.owner)])
    .execute()
  await t.db.insertInto('workspace_members').values([testMember(PERSONAL, f.U.editor, 'owner'), testMember(CREW, f.U.editor, 'viewer')]).execute()
  for (const [id, name] of [
    [f.W, 'Zeta team'],
    [CREW, 'Alpha crew'],
    [PERSONAL, 'Notes'],
  ]) {
    await t.db.updateTable('workspaces').set({ name }).where('id', '=', id).execute()
  }
  await f.addFolder({ id: FOLDER, name: 'Places' })
  await f.addColumn({ id: TODO, name: 'To do', position: 0 })
  await f.addNote({ id: A, title: 'Alpha', body: 'The first note', folderId: FOLDER, columnId: TODO, kanbanPosition: 0, timelinePosition: 0, updatedAt: '2026-12-01T00:00:00.000Z' })
  await f.addNote({ id: B, title: 'Beta', timelinePosition: 1000, updatedAt: '2026-12-02T00:00:00.000Z' })
  await f.addNote({ id: SECRET, title: 'Secret plan', restricted: true, columnId: TODO, kanbanPosition: 1000, timelinePosition: 2000, updatedAt: '2026-12-05T00:00:00.000Z' })
  await f.addNote({ id: TRASHED, title: 'Trashed', deleted: true, updatedAt: '2026-12-06T00:00:00.000Z' })
  await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER, title: 'Elsewhere' })
  await f.addLink(A, B)
  await f.addLink(A, SECRET)
  await f.addLink(SECRET, B)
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
  h.cookie = undefined
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the workspace layout', () => {
  it('gives the sidebar and the palette the user’s workspaces, personal first, and the notes this member may see', async () => {
    const tree = await rendered(layout(f.W))
    const shell = propsOf(tree, h.ui.WorkspaceShell)
    expect(shell.profile).toEqual({ id: f.U.editor, full_name: null, email: `${f.U.editor}@example.test` })
    expect([shell.isSiteAdmin, shell.sidebarFolded, shell.children]).toEqual([false, false, 'page'])

    const sidebar = propsOf(tree, h.ui.WorkspaceSidebar)
    const workspaces = sidebar.workspaces as MemberWorkspace[]
    expect(workspaces.map((w) => [w.name, w.type, w.role])).toEqual([
      ['Notes', 'personal', 'owner'],
      ['Alpha crew', 'shared', 'viewer'],
      ['Zeta team', 'shared', 'editor'],
    ])
    expect(sidebar.currentWorkspaceId).toBe(f.W)
    // Latest first; the restricted note and the trash are left out for an editor.
    const notes = sidebar.notes as NoteListItem[]
    expect(notes.map((n) => [n.id, n.restricted, n.folder_id, n.tags])).toEqual([
      [B, false, null, []],
      [A, false, FOLDER, ['lore']],
    ])
    expect(ids(sidebar.folders)).toEqual([FOLDER])

    const palette = propsOf(tree, h.ui.WorkspacePalette)
    expect(palette).toEqual({ notes, workspaces, currentWorkspaceId: f.W })
  })

  it('hands every screen below it what the member may do there, from can() (DL-T27)', async () => {
    const accessOf = async (user: string, workspaceId = f.W) => {
      h.userId = user
      return propsOf(await rendered(layout(workspaceId)), h.ui.WorkspaceAccessProvider).access
    }
    const access = (canWrite: boolean, canSeeRestricted: boolean, canInvite: boolean, canManageMembers: boolean) => ({
      canWrite,
      canSeeRestricted,
      canInvite,
      canManageMembers,
    })
    expect(await accessOf(f.U.owner)).toEqual(access(true, true, true, true))
    expect(await accessOf(f.U.admin)).toEqual(access(true, true, true, false))
    expect(await accessOf(f.U.editor)).toEqual(access(true, false, false, false))
    expect(await accessOf(f.U.viewer)).toEqual(access(false, false, false, false))
    // A personal workspace's owner takes no invites and has nobody to manage; a viewer elsewhere only reads.
    expect(await accessOf(f.U.editor, PERSONAL)).toEqual(access(true, true, false, false))
    expect(await accessOf(f.U.editor, CREW)).toEqual(access(false, false, false, false))
  })

  it('shows an owner the restricted note, marked, and follows the sidebar cookie and the site admin', async () => {
    h.userId = f.U.owner
    h.cookie = 'folded'
    vi.stubEnv('ADMIN_USER_ID', f.U.owner)
    const tree = await rendered(layout(f.W.toUpperCase()))
    const shell = propsOf(tree, h.ui.WorkspaceShell)
    expect([shell.isSiteAdmin, shell.sidebarFolded]).toEqual([true, true])
    const sidebar = propsOf(tree, h.ui.WorkspaceSidebar)
    expect(sidebar.currentWorkspaceId).toBe(f.W)
    expect((sidebar.notes as NoteListItem[]).map((n) => [n.id, n.restricted, n.tags])).toEqual([
      [SECRET, true, ['hidden']],
      [B, false, []],
      [A, false, ['lore']],
    ])
  })

  it('sends the signed-out and a missing profile to sign in, the unapproved to /pending, and a non-member home', async () => {
    h.userId = null
    expect(await outcome(layout(f.W))).toEqual({ redirect: '/login' })
    h.userId = GONE
    expect(await outcome(layout(f.W))).toEqual({ redirect: '/login' })
    h.userId = WAITING
    expect(await outcome(layout(f.W))).toEqual({ redirect: '/pending' })
    h.userId = f.U.admin
    expect(await outcome(layout(f.OTHER))).toEqual({ redirect: '/' })
    expect(await outcome(layout('nope'))).toEqual({ redirect: '/' })
  })
})

describe('the workspace pages', () => {
  const pages: [string, () => Promise<unknown>][] = [
    ['home', () => HomePage(params(f.OTHER))],
    ['board', () => KanbanPage(params(f.OTHER))],
    ['timeline', () => TimelinePage(params(f.OTHER))],
    ['graph', () => GraphPage(params(f.OTHER))],
    ['members', () => MembersPage(params(f.OTHER))],
    ['note', () => notePage(f.OTHER, ELSEWHERE)],
  ]

  it.each(pages)('%s: 404 for a non-member, sign-in for nobody, /pending for the unapproved', async (_name, page) => {
    h.userId = f.U.admin
    expect(await outcome(page())).toEqual({ notFound: true })
    h.userId = null
    expect(await outcome(page())).toEqual({ redirect: '/login' })
    h.userId = WAITING
    expect(await outcome(page())).toEqual({ redirect: '/pending' })
    h.userId = f.U.owner
    expect(await outcome(page())).not.toEqual({ notFound: true })
  })

  it('home opens the latest note the member may see, or offers a new one', async () => {
    expect(await outcome(HomePage(params(f.W)))).toEqual({ redirect: `/workspace/${f.W}/note/${B}` })
    h.userId = f.U.owner
    expect(await outcome(HomePage(params(f.W)))).toEqual({ redirect: `/workspace/${f.W}/note/${SECRET}` })
    h.userId = f.U.editor
    const tree = await rendered(HomePage(params(PERSONAL)))
    expect(propsOf(tree, h.ui.NewNoteButton)).toEqual({ workspaceId: PERSONAL })
    // A viewer, in a workspace with no notes, isn't offered one (DL-T27).
    const readers = await rendered(HomePage(params(CREW)))
    expect(has(readers, h.ui.NewNoteButton)).toBe(false)
    expect(propsOf(readers, h.ui.EmptyState).children).toBe('Notes show here once someone in the workspace writes one.')
  })

  it('the board hands its view the columns and the cards this member may see, with excerpts and tags', async () => {
    const board = propsOf(await rendered(KanbanPage(params(f.W))), h.ui.KanbanView)
    expect([ids(board.initialColumns), board.workspaceId]).toEqual([[TODO], f.W])
    const cards = board.initialNotes as Record<string, unknown>[]
    expect(cards).toEqual([
      { id: A, title: 'Alpha', excerpt: 'The first note', restricted: false, tags: ['lore'], kanban_column_id: TODO, kanban_position: 0 },
    ])
    h.userId = f.U.owner
    const owners = propsOf(await rendered(KanbanPage(params(f.W))), h.ui.KanbanView)
    expect((owners.initialNotes as Record<string, unknown>[]).map((c) => [c.id, c.restricted, c.tags])).toEqual([
      [A, false, ['lore']],
      [SECRET, true, ['hidden']],
    ])
  })

  it('the timeline hands its view the notes in order', async () => {
    const timeline = propsOf(await rendered(TimelinePage(params(f.W))), h.ui.TimelineView)
    expect(timeline.workspaceId).toBe(f.W)
    expect(timeline.initialNotes).toEqual([
      { id: A, title: 'Alpha', excerpt: 'The first note', restricted: false, tags: ['lore'], timeline_position: 0 },
      { id: B, title: 'Beta', excerpt: '', restricted: false, tags: [], timeline_position: 1000 },
    ])
    h.userId = f.U.viewer
    expect(ids(propsOf(await rendered(TimelinePage(params(f.W))), h.ui.TimelineView).initialNotes)).toEqual([A, B])
  })

  it('the graph draws the notes this member may see, sized by their links either way, with the folder legend', async () => {
    const graph = propsOf(await rendered(GraphPage(params(f.W))), h.ui.GraphPageClient)
    expect(graph).toEqual({
      initialNodes: expect.arrayContaining([
        { id: A, name: 'Alpha', restricted: false, folderId: FOLDER, val: 1 },
        { id: B, name: 'Beta', restricted: false, folderId: null, val: 1 },
      ]),
      initialLinks: [{ source: A, target: B }],
      workspaceId: f.W,
      folderLegend: [{ id: FOLDER, name: 'Places', depth: 0 }],
      hasUnfolderedNotes: true,
      atNodeLimit: false,
      nodeLimit: GRAPH_NOTE_LIMIT,
    })
    expect(graph.initialNodes).toHaveLength(2)
    h.userId = f.U.owner
    const owners = propsOf(await rendered(GraphPage(params(f.W))), h.ui.GraphPageClient)
    expect(owners.initialNodes).toEqual(
      expect.arrayContaining([
        { id: A, name: 'Alpha', restricted: false, folderId: FOLDER, val: 2 },
        { id: B, name: 'Beta', restricted: false, folderId: null, val: 2 },
        { id: SECRET, name: 'Secret plan', restricted: true, folderId: null, val: 2 },
      ]),
    )
    // The owner sees all three links; the editor above saw only Alpha to Beta.
    expect(owners.initialLinks).toHaveLength(3)
  })

  it('members: the people, owner first, and the open invites for those who manage them', async () => {
    const { token } = await f.write(f.U.owner, (w) => invites.create(w, 'viewer'))
    h.userId = f.U.owner
    const owners = await rendered(MembersPage(params(f.W)))
    const view = propsOf(owners, h.ui.MembersView)
    const members = view.members as { userId: string; role: string }[]
    expect(members.map((m) => m.role)).toEqual(['owner', 'admin', 'editor', 'editor', 'viewer'])
    expect(members[0].userId).toBe(f.U.owner)
    expect([view.workspaceId, view.currentUserId, view.canManage]).toEqual([f.W, f.U.owner, true])
    expect(propsOf(owners, h.ui.PageHeader).description).toBe('Zeta team · 5 members')
    const panel = propsOf(owners, h.ui.InvitePanel)
    expect(panel.workspaceId).toBe(f.W)
    expect((panel.invites as { token: string; role: string; daysLeft: number }[]).map((i) => [i.token, i.role, i.daysLeft])).toEqual([[token, 'viewer', 7]])

    h.userId = f.U.admin
    const admins = await rendered(MembersPage(params(f.W)))
    expect([propsOf(admins, h.ui.MembersView).canManage, has(admins, h.ui.InvitePanel)]).toEqual([false, true])
    // Only the owner, who gives roles, is told what each one may do.
    expect([has(owners, h.ui.Text), has(admins, h.ui.Text)]).toEqual([true, false])
    for (const who of [f.U.editor, f.U.viewer]) {
      h.userId = who
      const tree = await rendered(MembersPage(params(f.W)))
      expect([propsOf(tree, h.ui.MembersView).canManage, has(tree, h.ui.InvitePanel)]).toEqual([false, false])
    }
    // A personal workspace has no members page.
    h.userId = f.U.editor
    expect(await outcome(MembersPage(params(PERSONAL)))).toEqual({ notFound: true })
  })

  it('a note opens with its document, its place on the board and the timeline, and what this member may do', async () => {
    const view = propsOf(await rendered(notePage(f.W, A)), h.ui.NoteView)
    expect(view).toEqual({
      note: {
        id: A,
        title: 'Alpha',
        body: 'The first note',
        restricted: false,
        yjs_state: null,
        yjs_version: 0,
        workspace_id: f.W,
        kanban_column_id: TODO,
        on_timeline: true,
      },
      canEdit: true,
      canRestrict: false,
      profile: { id: f.U.editor, full_name: null, email: `${f.U.editor}@example.test` },
      kanbanColumns: [expect.objectContaining({ id: TODO, name: 'To do' })],
    })
    const rights = async (who: string, noteId: string) => {
      h.userId = who
      const v = propsOf(await rendered(notePage(f.W, noteId)), h.ui.NoteView)
      const note = v.note as { kanban_column_id: string | null; on_timeline: boolean }
      return [v.canEdit, v.canRestrict, note.kanban_column_id, note.on_timeline]
    }
    expect(await rights(f.U.viewer, A)).toEqual([false, false, TODO, true])
    expect(await rights(f.U.editor, B)).toEqual([true, false, null, true])
    expect(await rights(f.U.admin, SECRET)).toEqual([true, true, TODO, true])
    expect(await rights(f.U.owner, SECRET)).toEqual([true, true, TODO, true])
    // The workspace's id as stored, whatever case the address used: the view's realtime keys on it.
    const upper = propsOf(await rendered(notePage(f.W.toUpperCase(), A)), h.ui.NoteView)
    expect((upper.note as { workspace_id: string }).workspace_id).toBe(f.W)
  })

  it('a note the member can’t see is not found: restricted, in the trash, another workspace’s, or no note at all', async () => {
    expect(await outcome(notePage(f.W, SECRET))).toEqual({ notFound: true })
    expect(await outcome(notePage(f.W, TRASHED))).toEqual({ notFound: true })
    expect(await outcome(notePage(f.W, 'nope'))).toEqual({ notFound: true })
    h.userId = f.U.owner
    expect(await outcome(notePage(f.W, ELSEWHERE))).toEqual({ notFound: true })
    expect(await outcome(notePage(f.OTHER, ELSEWHERE))).not.toEqual({ notFound: true })
  })
})

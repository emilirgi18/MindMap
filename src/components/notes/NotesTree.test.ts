// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import type { WorkspaceTree } from '@/lib/data/types'
import { READ_ONLY, type WorkspaceAccess } from '@/lib/data/access'
import { EDITOR_ACCESS, OWNER_ACCESS, cleanUpViews, render, resetViews, revision, routes, settle, withAccess } from '@/lib/data/testing/views'
import type { FolderItem, NoteListItem } from '@/lib/types'

// The sidebar's tree on its route and the revision (DL-T25), on the kit's
// real Tree; the actions are spies.
const h = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  toast: vi.fn(),
  notes: { createNote: vi.fn(), deleteNote: vi.fn(), setNoteFolder: vi.fn() },
  folders: { createFolder: vi.fn(), createSubfolder: vi.fn(), deleteFolder: vi.fn(), renameFolder: vi.fn(), setFolderParent: vi.fn() },
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => h.router, usePathname: () => '/workspace/workspace-w' }))
vi.mock('@/lib/actions/notes', () => h.notes)
vi.mock('@/lib/actions/folders', () => h.folders)
vi.mock('@emilirgi/ui', async (original) => ({ ...(await original<object>()), toast: h.toast }))

const { NotesTree } = await import('./NotesTree')

const W = 'workspace-w'
const TREE = `/api/w/${W}/tree`
const listed = (id: string, title: string, folder_id: string | null = null): NoteListItem => ({
  id,
  title,
  folder_id,
  restricted: false,
  updated_at: '2026-12-01T00:00:00.000Z',
  tags: [],
})
const routeTree = (notes: NoteListItem[], folders: FolderItem[] = []): WorkspaceTree => ({
  folders,
  notes: notes.map(({ tags: _, ...n }) => n),
  tags: notes.flatMap((n) => n.tags.map((name) => ({ note_id: n.id, name }))),
})
const tree = (props: { notes: NoteListItem[]; folders?: FolderItem[] }, access: WorkspaceAccess = OWNER_ACCESS) =>
  withAccess(access, createElement(NotesTree, { workspaceId: W, folders: props.folders ?? [], notes: props.notes }))
const PAGE = [listed('a', 'Alpha')]
const button = (container: HTMLElement, label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const press = (el: HTMLElement) => act(async () => el.click())

async function mount(notes = PAGE, folders: FolderItem[] = [], access: WorkspaceAccess = OWNER_ACCESS) {
  routes.answer(TREE, routeTree(notes, folders))
  const view = await render(tree({ notes, folders }, access))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.toast.mockClear()
  h.router.push.mockClear()
  h.router.refresh.mockClear()
  for (const action of [...Object.values(h.notes), ...Object.values(h.folders)]) action.mockReset().mockResolvedValue({ data: undefined })
})
afterEach(cleanUpViews)

describe('NotesTree', () => {
  it('shows the layout’s tree, then the tree route’s answer in its place', async () => {
    routes.answer(TREE, routeTree([listed('b', 'Beta', 'f')], [{ id: 'f', name: 'Folder', parent_id: null }]))
    routes.hold = true
    const view = await render(tree({ notes: PAGE }))
    expect(view.container.textContent).toContain('Alpha')
    routes.release()
    await settle()
    expect(routes.calls).toEqual([TREE])
    expect(view.container.textContent).not.toContain('Alpha')
    expect(view.container.textContent).toContain('Folder')
    expect(view.container.textContent).toContain('Beta')
  })

  it('reads the tree again when the workspace’s revision moves, and on Refresh notes', async () => {
    const view = await mount()
    routes.answer(TREE, routeTree([listed('b', 'Beta')]))
    revision.moved(W)
    await settle()
    expect(view.container.textContent).toContain('Beta')
    routes.answer(TREE, routeTree([listed('c', 'Gamma')]))
    await press(button(view.container, 'Refresh notes'))
    await settle()
    expect(routes.calls).toEqual([TREE, TREE, TREE])
    expect(view.container.textContent).toContain('Gamma')
    expect(h.router.refresh).not.toHaveBeenCalled()
  })

  it('a new render of the layout (after a change made here) takes the place of the last answer', async () => {
    const view = await mount()
    await view.rerender(tree({ notes: [listed('d', 'Delta')] }))
    expect(view.container.textContent).toContain('Delta')
    expect(view.container.textContent).not.toContain('Alpha')
  })

  it('a change made here: the action, then the workspace is told; an answer to a read from before it is dropped', async () => {
    const view = await mount()
    routes.hold = true
    revision.moved(W)
    await settle()
    await press(button(view.container, 'New folder'))
    await settle()
    expect(h.folders.createFolder).toHaveBeenCalledWith(W)
    expect(revision.notified).toHaveBeenCalledWith(W)
    // the action renders the layout again with the new folder; the read from before it answers late
    await view.rerender(tree({ notes: PAGE, folders: [{ id: 'n', name: 'New folder', parent_id: null }] }))
    routes.release()
    await settle()
    expect(view.container.querySelector('[role="treegrid"], [role="tree"]')?.textContent).toContain('New folder')
  })

  it('a change refused: a toast and nobody told', async () => {
    const view = await mount()
    h.folders.createFolder.mockResolvedValue({ error: 'No' })
    await press(button(view.container, 'New folder'))
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The folder could not be made', tone: 'danger' }))
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('a new note: the action, then the workspace is told', async () => {
    const view = await mount()
    await press(button(view.container, 'New note'))
    await settle()
    expect(h.notes.createNote).toHaveBeenCalledWith(W, undefined)
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  describe('what the member may do (DL-T27)', () => {
    const SECRET = { ...listed('s', 'Secret'), restricted: true }
    const FOLDERS: FolderItem[] = [{ id: 'f', name: 'Lore', parent_id: null }]
    const labels = (container: HTMLElement) => [...container.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label'))

    it('a writer gets New folder, New note and each row’s More', async () => {
      const view = await mount([listed('a', 'Alpha', 'f')], FOLDERS, EDITOR_ACCESS)
      expect(labels(view.container)).toEqual(expect.arrayContaining(['New folder', 'New note', 'More for Lore', 'More for Alpha']))
    })

    it('someone who can’t write gets the tree to open notes from, with none of them', async () => {
      const view = await mount([listed('a', 'Alpha', 'f')], FOLDERS, READ_ONLY)
      expect(labels(view.container).filter((l) => /^(New|More)/.test(l ?? ''))).toEqual([])
      expect(labels(view.container)).toContain('Refresh notes')
      expect(view.container.textContent).toContain('Alpha')
    })

    it('only someone who sees restricted notes sees them marked', async () => {
      const owners = await mount([SECRET], [], OWNER_ACCESS)
      expect(owners.container.textContent).toContain('Secret, restricted')
      await owners.unmount()
      const others = await mount([SECRET], [], EDITOR_ACCESS)
      expect(others.container.textContent).not.toContain('restricted')
    })
  })

  it('a new note refused: a toast and nobody told', async () => {
    const view = await mount()
    h.notes.createNote.mockResolvedValue({ error: 'No' })
    await press(button(view.container, 'New note'))
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The note could not be made' }))
    expect(revision.notified).not.toHaveBeenCalled()
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import type { WorkspaceTree } from '@/lib/data/types'
import { READ_ONLY, type WorkspaceAccess } from '@/lib/data/access'
import { OWNER_ACCESS, cleanUpViews, render, resetViews, revision, routes, settle, withAccess } from '@/lib/data/testing/views'
import type { NoteListItem, WorkspaceWithRole } from '@/lib/types'

// The palette's notes (DL-T26): the layout's, and the tree route's while it
// is open. The kit's CommandPalette is a stub whose props the tests read.
type PaletteProps = { sections: { id: string; items: { id: string; label: string }[] }[]; onOpenChange: (open: boolean) => void }
const h = vi.hoisted(() => ({ palette: null as PaletteProps | null }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/notes', () => ({ createNote: vi.fn() }))
vi.mock('@emilirgi/ui', () => ({
  toast: vi.fn(),
  CommandPalette: (props: PaletteProps) => {
    h.palette = props
    return null
  },
  CommandPaletteTrigger: () => null,
}))

const { WorkspacePalette } = await import('./WorkspacePalette')

const W = 'workspace-w'
const TREE = `/api/w/${W}/tree`
const listed = (id: string, title: string): NoteListItem => ({ id, title, folder_id: null, restricted: false, updated_at: '2026-12-01T00:00:00.000Z', tags: [] })
const tree = (...notes: NoteListItem[]): WorkspaceTree => ({
  folders: [],
  notes: notes.map(({ tags: _, ...n }) => n),
  tags: [],
})
const WORKSPACES: WorkspaceWithRole[] = [{ id: W, name: 'Mine', type: 'personal', role: 'owner' } as WorkspaceWithRole]
const palette = (notes: NoteListItem[], access: WorkspaceAccess = OWNER_ACCESS) =>
  withAccess(access, createElement(WorkspacePalette, { notes, workspaces: WORKSPACES, currentWorkspaceId: W }))
/** The notes the palette offers. */
const offered = () =>
  h.palette!.sections.flatMap((s) => s.items).filter((i) => i.id.startsWith('note:')).map((i) => i.label)
const open = (isOpen: boolean) => act(async () => h.palette!.onOpenChange(isOpen))

beforeEach(() => {
  resetViews()
  h.palette = null
  routes.answer(TREE, tree(listed('b', 'Beta')))
})
afterEach(cleanUpViews)

describe('WorkspacePalette', () => {
  it('closed: offers the layout’s notes and asks nothing, whatever changes', async () => {
    await render(palette([listed('a', 'Alpha')]))
    await settle()
    revision.moved(W)
    await settle()
    expect(routes.calls).toEqual([])
    expect(offered()).toEqual(['Alpha'])
  })

  it('opened: reads the tree route and offers its notes; again on each change while open', async () => {
    await render(palette([listed('a', 'Alpha')]))
    await open(true)
    await settle()
    expect(routes.calls).toEqual([TREE])
    expect(offered()).toEqual(['Beta'])
    routes.answer(TREE, tree(listed('b', 'Beta'), listed('c', '')))
    revision.moved(W)
    await settle()
    expect(offered()).toEqual(['Beta', 'Untitled'])
  })

  it('closed again: asks nothing more, and keeps the last notes it read', async () => {
    await render(palette([listed('a', 'Alpha')]))
    await open(true)
    await settle()
    await open(false)
    revision.moved(W)
    await settle()
    expect(routes.calls).toEqual([TREE])
    expect(offered()).toEqual(['Beta'])
  })

  it('offers New note to a writer only, and marks restricted notes only for those who see them (DL-T27)', async () => {
    const secret = { ...listed('s', 'Secret'), restricted: true }
    const ids = () => h.palette!.sections.flatMap((s) => s.items).map((i) => i.id)
    const view = await render(palette([secret]))
    expect(ids()).toContain('new-note')
    const icon = () => h.palette!.sections.flatMap((s) => s.items).find((i) => i.id === 'note:s') as unknown as { icon: { type: unknown } }
    const ownersIcon = icon().icon.type
    await view.rerender(palette([secret], READ_ONLY))
    expect(ids()).not.toContain('new-note')
    expect(icon().icon.type).not.toBe(ownersIcon)
  })

  it('a new render of the layout takes the place of what it read', async () => {
    const view = await render(palette([listed('a', 'Alpha')]))
    await open(true)
    await settle()
    await open(false)
    await view.rerender(palette([listed('d', 'Delta')]))
    expect(offered()).toEqual(['Delta'])
  })
})

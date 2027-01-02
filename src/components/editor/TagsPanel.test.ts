// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'

// The note's tags on its routes and changeNoteTags (DL-T26). The kit's
// TagInput is a stub whose props the tests read and drive.
type TagInputProps = { value: string[]; onChange: (next: string[]) => void; suggestions: string[] }
const h = vi.hoisted(() => ({
  input: null as TagInputProps | null,
  toast: vi.fn(),
  changeNoteTags: vi.fn(),
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/tags', () => ({ changeNoteTags: h.changeNoteTags }))
vi.mock('@emilirgi/ui', () => ({
  toast: h.toast,
  TagInput: (props: TagInputProps) => {
    h.input = props
    return null
  },
}))

const { default: TagsPanel } = await import('./TagsPanel')

const W = 'workspace-w'
const N = 'note-n'
const NOTE_TAGS = `/api/w/${W}/notes/${N}/tags`
const POOL = `/api/w/${W}/tags`

async function mount(canEdit = true, noteTags = ['lore'], pool = ['lore', 'npc', 'town']) {
  routes.answer(NOTE_TAGS, { names: noteTags })
  routes.answer(POOL, { names: pool })
  const view = await render(createElement(TagsPanel, { noteId: N, workspaceId: W, canEdit }))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.input = null
  h.toast.mockClear()
  h.changeNoteTags.mockReset().mockImplementation(async (_n, _w, { add, remove }: { add: string[]; remove: string[] }) => ({
    data: [...new Set([...['lore'].filter((t) => !remove.includes(t)), ...add])].sort(),
  }))
})
afterEach(cleanUpViews)

describe('TagsPanel', () => {
  it('shows the note’s tags from its route, and offers the workspace’s other tags', async () => {
    await mount()
    expect([...routes.calls].sort()).toEqual([NOTE_TAGS, POOL].sort())
    expect(h.input!.value).toEqual(['lore'])
    expect(h.input!.suggestions).toEqual(['npc', 'town'])
  })

  it('someone who can’t edit sees the tags as text, and the workspace’s tags aren’t read', async () => {
    const view = await mount(false, ['lore', 'town'])
    expect(view.container.textContent).toContain('lore, town')
    expect(h.input).toBeNull()
    expect(routes.calls).toEqual([NOTE_TAGS])
  })

  it('no tags, for someone who can’t edit, says so', async () => {
    const view = await mount(false, [])
    expect(view.container.textContent).toContain('No tags')
  })

  it('reads both again when the workspace’s revision moves', async () => {
    await mount()
    routes.answer(NOTE_TAGS, { names: ['lore', 'town'] })
    routes.answer(POOL, { names: ['lore', 'new', 'town'] })
    revision.moved(W)
    await settle()
    expect(h.input!.value).toEqual(['lore', 'town'])
    expect(h.input!.suggestions).toEqual(['new'])
  })

  it('a change: trimmed, in lower case, once each, sorted; saved as what was added and removed; then the workspace is told', async () => {
    await mount()
    h.input!.onChange([' Town ', 'town', 'NPC', ''])
    await settle()
    expect(h.changeNoteTags).toHaveBeenCalledWith(N, W, { add: ['npc', 'town'], remove: ['lore'] })
    expect(h.input!.value).toEqual(['npc', 'town'])
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('the tags the server answers are the ones shown', async () => {
    await mount()
    h.changeNoteTags.mockResolvedValue({ data: ['lore', 'merged', 'town'] })
    h.input!.onChange(['lore', 'town'])
    await settle()
    expect(h.input!.value).toEqual(['lore', 'merged', 'town'])
  })

  it('shows at once, before the server answers', async () => {
    await mount()
    h.changeNoteTags.mockReturnValue(new Promise(() => {}))
    h.input!.onChange(['lore', 'town'])
    await settle()
    expect(h.input!.value).toEqual(['lore', 'town'])
  })

  it('nothing changed (the same tags, written differently): nothing is saved', async () => {
    await mount()
    h.input!.onChange([' LORE '])
    await settle()
    expect(h.changeNoteTags).not.toHaveBeenCalled()
  })

  it('refused: a toast, the tags read again as stored, nobody told', async () => {
    await mount()
    h.changeNoteTags.mockResolvedValue({ error: 'No' })
    h.input!.onChange(['lore', 'town'])
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The tags could not be saved', tone: 'danger' }))
    expect(routes.calls.filter((c) => c === NOTE_TAGS)).toHaveLength(2)
    expect(h.input!.value).toEqual(['lore'])
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('an answer to a read from before the change doesn’t undo it', async () => {
    await mount()
    h.changeNoteTags.mockReturnValue(new Promise(() => {}))
    routes.hold = true
    revision.moved(W)
    await settle()
    h.input!.onChange(['lore', 'town'])
    routes.release()
    await settle()
    expect(h.input!.value).toEqual(['lore', 'town'])
  })
})

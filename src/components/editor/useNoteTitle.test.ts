// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { cleanUpViews, render, resetViews, revision, settle } from '@/lib/data/testing/views'

// The note's title field on renameNote (DL-T26), rendered through a probe.
const h = vi.hoisted(() => ({ renameNote: vi.fn() }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('@/lib/actions/notes', () => ({ renameNote: h.renameNote }))

const { useNoteTitle, TITLE_SAVE_DELAY_MS } = await import('./useNoteTitle')

const W = 'workspace-w'
const N = 'note-n'
let field: ReturnType<typeof useNoteTitle>
let statuses: string[] = []
function Probe({ title, onStatus = (s: string) => statuses.push(s) }: { title: string; onStatus?: (s: string) => void }) {
  field = useNoteTitle({ noteId: N, workspaceId: W, title, onStatus })
  return null
}
const mount = (title = 'Old') => render(createElement(Probe, { title }))
const typeTitle = (value: string) => act(async () => field.onChange(value))

beforeEach(() => {
  resetViews()
  statuses = []
  h.renameNote.mockReset().mockResolvedValue({ data: undefined })
})
afterEach(cleanUpViews)

describe('useNoteTitle', () => {
  it('starts from the page’s title', async () => {
    await mount('Old')
    expect(field.title).toBe('Old')
  })

  it('typing shows at once, is unsaved, and is saved once typing rests; then the workspace is told', async () => {
    await mount()
    await typeTitle('N')
    await settle(200)
    await typeTitle('Ne')
    await typeTitle('New')
    expect(field.title).toBe('New')
    expect(statuses).toEqual(['unsaved', 'unsaved', 'unsaved'])
    await settle(TITLE_SAVE_DELAY_MS - 1)
    expect(h.renameNote).not.toHaveBeenCalled()
    await settle(1)
    expect(h.renameNote).toHaveBeenCalledTimes(1)
    expect(h.renameNote).toHaveBeenCalledWith(N, W, 'New')
    expect(statuses.at(-1)).toBe('saved')
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('leaving the field saves at once, and the save waiting for typing to rest is dropped', async () => {
    await mount()
    await act(async () => field.onFocus())
    await typeTitle('New')
    await act(async () => field.onBlur())
    await settle(TITLE_SAVE_DELAY_MS * 2)
    expect(h.renameNote).toHaveBeenCalledTimes(1)
    expect(h.renameNote).toHaveBeenCalledWith(N, W, 'New')
    expect(statuses).toEqual(['unsaved', 'saved'])
  })

  it('leaving the field with the title as stored saves nothing and tells nobody', async () => {
    await mount()
    await act(async () => field.onFocus())
    await act(async () => field.onBlur())
    await settle()
    expect(h.renameNote).not.toHaveBeenCalled()
    expect(revision.notified).not.toHaveBeenCalled()
    expect(statuses).toEqual(['saved'])
  })

  it('refused: unsaved, nobody told', async () => {
    h.renameNote.mockResolvedValue({ error: 'No' })
    await mount()
    await typeTitle('New')
    await settle(TITLE_SAVE_DELAY_MS)
    expect(statuses.at(-1)).toBe('unsaved')
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('a title the page brings shows, unless the field is being edited, and counts as stored', async () => {
    const view = await mount('Old')
    await view.rerender(createElement(Probe, { title: 'Renamed elsewhere' }))
    expect(field.title).toBe('Renamed elsewhere')
    // it counts as stored: leaving the field with it saves nothing
    await act(async () => field.onFocus())
    await act(async () => field.onBlur())
    await settle()
    expect(h.renameNote).not.toHaveBeenCalled()
    await act(async () => field.onFocus())
    await typeTitle('Mine')
    await view.rerender(createElement(Probe, { title: 'Again elsewhere' }))
    expect(field.title).toBe('Mine')
    await act(async () => field.onBlur())
    await settle()
    expect(h.renameNote).toHaveBeenCalledWith(N, W, 'Mine')
  })

  it('the latest status callback is told', async () => {
    const view = await mount()
    const later: string[] = []
    await view.rerender(createElement(Probe, { title: 'Old', onStatus: (s) => later.push(s) }))
    await typeTitle('New')
    await settle(TITLE_SAVE_DELAY_MS)
    expect(later).toEqual(['unsaved', 'saved'])
    expect(statuses).toEqual([])
  })

  it('a save still waiting when the note is left still runs', async () => {
    const view = await mount()
    await typeTitle('New')
    await view.unmount()
    await settle(TITLE_SAVE_DELAY_MS)
    expect(h.renameNote).toHaveBeenCalledWith(N, W, 'New')
  })
})

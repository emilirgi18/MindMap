// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import type { NoteLinks, NoteTitle } from '@/lib/data/types'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'

// The note's links on its route, the search route and the link actions
// (DL-T26). The kit's ComboBox is a stub whose props the tests read and drive.
type ComboProps = {
  items: { id: string; title: string }[]
  inputValue: string
  onInputChange: (text: string) => void
  onSelectionChange: (key: string | null) => void
  emptyLabel: string
}
const h = vi.hoisted(() => ({
  combo: null as ComboProps | null,
  toast: vi.fn(),
  addLink: vi.fn(),
  removeLink: vi.fn(),
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/links', () => ({ addLink: h.addLink, removeLink: h.removeLink }))
vi.mock('next/link', async () => {
  const { createElement: el } = await import('react')
  return { default: (props: { href: string; children: ReactNode }) => el('a', { href: props.href }, props.children) }
})
vi.mock('@emilirgi/ui', async () => {
  const { createElement: el } = await import('react')
  return {
    toast: h.toast,
    ComboBox: (props: ComboProps) => {
      h.combo = props
      return null
    },
    ComboBoxItem: () => null,
    IconButton: (props: { label: string; onPress: () => void; children: ReactNode }) =>
      el('button', { 'aria-label': props.label, onClick: props.onPress }, props.children),
  }
})

const { default: NoteLinksPanel } = await import('./NoteLinksPanel')

const W = 'workspace-w'
const N = 'note-n'
const LINKS = `/api/w/${W}/notes/${N}/links`
const search = (q: string, exclude: string[]) =>
  `/api/w/${W}/notes/search?q=${encodeURIComponent(q)}&exclude=${encodeURIComponent(exclude.join(','))}`
const note = (id: string, title = id.toUpperCase()): NoteTitle => ({ id, title })
const ANSWER: NoteLinks = { links: [note('a', 'Alpha')], backlinks: [note('b', '')] }
const titles = (container: HTMLElement, heading: string) => {
  const section = [...container.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === heading)
  return [...(section?.querySelectorAll('a') ?? [])].map((a) => a.textContent)
}
const type = async (text: string) => {
  await act(async () => h.combo!.onInputChange(text))
  await settle(200)
}
const ok = { data: undefined }

async function mount(canEdit = true, answer: NoteLinks = ANSWER) {
  routes.answer(LINKS, answer)
  const view = await render(createElement(NoteLinksPanel, { noteId: N, workspaceId: W, canEdit }))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.combo = null
  h.toast.mockClear()
  h.addLink.mockReset().mockResolvedValue(ok)
  h.removeLink.mockReset().mockResolvedValue(ok)
})
afterEach(cleanUpViews)

describe('NoteLinksPanel', () => {
  it('shows the note’s links and where it is mentioned, from its route; an empty title is Untitled', async () => {
    const view = await mount()
    expect(routes.calls).toEqual([LINKS])
    expect(titles(view.container, 'Linked notes')).toEqual(['Alpha'])
    expect(titles(view.container, 'Mentioned in')).toEqual(['Untitled'])
  })

  it('reads the links again when the workspace’s revision moves', async () => {
    const view = await mount()
    routes.answer(LINKS, { links: [note('a', 'Alpha'), note('c', 'Gamma')], backlinks: [] })
    revision.moved(W)
    await settle()
    expect(titles(view.container, 'Linked notes')).toEqual(['Alpha', 'Gamma'])
    expect(view.container.textContent).not.toContain('Mentioned in')
  })

  it('someone who can’t edit gets no picker and no remove buttons', async () => {
    const view = await mount(false)
    expect(h.combo).toBeNull()
    expect(view.container.querySelector('button')).toBeNull()
  })

  describe('the picker', () => {
    it('searches 200 ms after typing, leaving out this note and those linked; at most 8, Untitled for an empty title', async () => {
      await mount()
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma'), note('d', ''), ...'efghijk'.split('').map((id) => note(id))] })
      await act(async () => h.combo!.onInputChange(' ga '))
      expect(h.combo!.emptyLabel).toBe('Searching')
      await settle(199)
      expect(routes.calls).toEqual([LINKS])
      await settle(1)
      expect(routes.calls).toEqual([LINKS, search('ga', [N, 'a'])])
      expect(h.combo!.items.map((n) => n.title)).toEqual(['Gamma', 'Untitled', 'E', 'F', 'G', 'H', 'I', 'J'])
    })

    it('an older search answered late is dropped', async () => {
      await mount()
      routes.hold = true
      routes.answer(search('g', [N, 'a']), { notes: [note('old', 'Old answer')] })
      await type('g')
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma')] })
      await type('ga')
      routes.release([1, 0])
      await settle()
      expect(h.combo!.items.map((n) => n.title)).toEqual(['Gamma'])
    })

    it('this note and those linked aren’t offered, even when the route sends them', async () => {
      await mount()
      routes.answer(search('a', [N, 'a']), { notes: [note(N, 'Itself'), note('a', 'Alpha'), note('c', 'Gamma')] })
      await type('a')
      expect(h.combo!.items.map((n) => n.title)).toEqual(['Gamma'])
    })

    it('what’s typed goes in the address as typed, encoded', async () => {
      await mount()
      routes.answer(search('Town & Gown', [N, 'a']), { notes: [note('c', 'Gamma')] })
      await type('Town & Gown')
      expect(h.combo!.items.map((n) => n.title)).toEqual(['Gamma'])
    })

    it('a search that works after one that failed says no note has that name', async () => {
      await mount()
      routes.answer(search('zz', [N, 'a']), { error: 'boom' }, 500)
      await type('zz')
      expect(h.combo!.emptyLabel).toBe('The notes could not be searched')
      routes.answer(search('zzz', [N, 'a']), { notes: [] })
      await type('zzz')
      expect(h.combo!.emptyLabel).toBe('No note by that name')
    })

    it('says when no note has that name', async () => {
      await mount()
      routes.answer(search('zz', [N, 'a']), { notes: [] })
      await type('zz')
      expect(h.combo!.items).toEqual([])
      expect(h.combo!.emptyLabel).toBe('No note by that name')
    })

    it('says when the search failed', async () => {
      await mount()
      routes.answer(search('zz', [N, 'a']), { error: 'boom' }, 500)
      await type('zz')
      expect(h.combo!.emptyLabel).toBe('The notes could not be searched')
    })

    it('a newer search replaces one in flight', async () => {
      await mount()
      routes.hold = true
      await type('g')
      await type('ga')
      expect(routes.signals.at(-2)?.aborted).toBe(true)
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma')] })
      routes.release()
      await settle()
      expect(h.combo!.emptyLabel).not.toBe('Searching')
    })

    it('nothing typed: no search, and the list stays shut', async () => {
      await mount()
      await type('   ')
      expect(routes.calls).toEqual([LINKS])
      expect(h.combo!.items).toEqual([])
    })
  })

  describe('a link added', () => {
    it('shows at once, is saved through addLink, then the workspace is told', async () => {
      const view = await mount()
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma')] })
      await type('ga')
      await act(async () => h.combo!.onSelectionChange('c'))
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual(['Alpha', 'Gamma'])
      expect(h.addLink).toHaveBeenCalledWith(N, W, 'c')
      expect(h.combo!.inputValue).toBe('')
      expect(revision.notified).toHaveBeenCalledWith(W)
    })

    it('refused: taken away again, a toast, nobody told', async () => {
      const view = await mount()
      h.addLink.mockResolvedValue({ error: 'No' })
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma')] })
      await type('ga')
      await act(async () => h.combo!.onSelectionChange('c'))
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual(['Alpha'])
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The link to Gamma could not be added', tone: 'danger' }))
      expect(revision.notified).not.toHaveBeenCalled()
    })

    it('an answer to a read from before it doesn’t take it away', async () => {
      const view = await mount()
      h.addLink.mockReturnValue(new Promise(() => {}))
      routes.answer(search('ga', [N, 'a']), { notes: [note('c', 'Gamma')] })
      await type('ga')
      routes.hold = true
      revision.moved(W)
      await settle()
      await act(async () => h.combo!.onSelectionChange('c'))
      routes.release()
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual(['Alpha', 'Gamma'])
    })
  })

  describe('a link removed', () => {
    const remove = (container: HTMLElement) =>
      act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove the link to Alpha"]')!.click())

    it('goes at once, is removed through removeLink, then the workspace is told', async () => {
      const view = await mount()
      await remove(view.container)
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual([])
      expect(view.container.textContent).toContain('No linked notes yet')
      expect(h.removeLink).toHaveBeenCalledWith(N, W, 'a')
      expect(revision.notified).toHaveBeenCalledWith(W)
    })

    it('refused: back again, a toast, nobody told', async () => {
      const view = await mount()
      h.removeLink.mockResolvedValue({ error: 'No' })
      await remove(view.container)
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual(['Alpha'])
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The link to Alpha could not be removed' }))
      expect(revision.notified).not.toHaveBeenCalled()
    })

    it('an answer to a read from before it doesn’t bring it back', async () => {
      const view = await mount()
      h.removeLink.mockReturnValue(new Promise(() => {}))
      routes.hold = true
      revision.moved(W)
      await settle()
      await remove(view.container)
      routes.release()
      await settle()
      expect(titles(view.container, 'Linked notes')).toEqual([])
    })
  })
})

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import type { NodeViewProps } from '@tiptap/react'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'

// A wikilink's node view on the by-title route and the actions (DL-T26),
// rendered alone: the editor element it reads its place from is made here.
const h = vi.hoisted(() => ({
  push: vi.fn(),
  toast: vi.fn(),
  addLink: vi.fn(),
  createLinkedNote: vi.fn(),
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push: h.push }) }))
vi.mock('@/lib/actions/links', () => ({ addLink: h.addLink }))
vi.mock('@/lib/actions/notes', () => ({ createLinkedNote: h.createLinkedNote }))
vi.mock('@emilirgi/ui', () => ({ toast: h.toast }))
vi.mock('@tiptap/react', async () => {
  const { createElement: el } = await import('react')
  return {
    ReactNodeViewRenderer: () => null,
    NodeViewWrapper: (props: { children: ReactNode }) => el('span', null, props.children),
  }
})

const { WikilinkView } = await import('./WikilinkExtension')

const W = 'workspace-w'
const SOURCE = 'note-source'
const byTitle = (title: string) => `/api/w/${W}/notes/by-title?title=${encodeURIComponent(title)}`
let updates: Record<string, unknown>[] = []

function place(workspaceId = W, noteId = SOURCE) {
  const editor = document.createElement('div')
  editor.setAttribute('data-workspace-id', workspaceId)
  editor.setAttribute('data-note-id', noteId)
  document.body.append(editor)
}

async function mount(attrs: { title: string; noteId?: string | null; href?: string | null }, isEditable = true) {
  const props = {
    node: { attrs: { noteId: null, href: null, ...attrs } },
    updateAttributes: (next: Record<string, unknown>) => updates.push(next),
    editor: { isEditable },
  } as unknown as NodeViewProps
  const view = await render(createElement(WikilinkView, props))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  updates = []
  h.push.mockClear()
  h.toast.mockClear()
  h.addLink.mockReset().mockResolvedValue({ data: undefined })
  h.createLinkedNote.mockReset().mockResolvedValue({ data: { id: 'new-note' } })
  place()
})
afterEach(cleanUpViews)

describe('WikilinkView', () => {
  it('a new wikilink finds its note by title, links to it from this note, and tells the workspace', async () => {
    routes.answer(byTitle('Town & Gown'), { id: 'found' })
    await mount({ title: 'Town & Gown' })
    expect(routes.calls).toEqual([byTitle('Town & Gown')])
    expect(h.addLink).toHaveBeenCalledWith(SOURCE, W, 'found')
    expect(revision.notified).toHaveBeenCalledWith(W)
    expect(updates).toEqual([{ noteId: 'found', href: `/workspace/${W}/note/found` }])
  })

  it('a link that can’t be saved still points at the note, and nobody is told', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    routes.answer(byTitle('Town'), { id: 'found' })
    h.addLink.mockResolvedValue({ error: 'No' })
    await mount({ title: 'Town' })
    expect(updates).toEqual([{ noteId: 'found', href: `/workspace/${W}/note/found` }])
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('no note of that title: a button to make it, and no link', async () => {
    routes.answer(byTitle('Nowhere'), { id: null })
    const view = await mount({ title: 'Nowhere' })
    expect(view.container.querySelector('button')?.textContent).toBe('Nowhere')
    expect(h.addLink).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('the lookup failed: plain text, no button, so a click can’t make a second note of that name', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    routes.answer(byTitle('Town'), { error: 'boom' }, 500)
    const view = await mount({ title: 'Town' })
    expect(view.container.querySelector('button')).toBeNull()
    expect(view.container.textContent).toBe('Town')
    expect(h.addLink).not.toHaveBeenCalled()
  })

  it('a wikilink that already points at its note looks nothing up', async () => {
    const view = await mount({ title: 'Town', noteId: 'known', href: `/workspace/${W}/note/known` })
    expect(routes.calls).toEqual([])
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe(`/workspace/${W}/note/known`)
  })

  it('outside an editor of a workspace: nothing looked up, shown as missing', async () => {
    document.body.replaceChildren()
    const view = await mount({ title: 'Town' })
    expect(routes.calls).toEqual([])
    expect(view.container.querySelector('button')).not.toBeNull()
  })

  describe('in a read-only editor (a viewer’s, DL-T27)', () => {
    it('links to the note it finds, but saves no link and changes no text', async () => {
      routes.answer(byTitle('Town'), { id: 'found' })
      const view = await mount({ title: 'Town' }, false)
      expect(view.container.querySelector('a')?.getAttribute('href')).toBe(`/workspace/${W}/note/found`)
      expect(h.addLink).not.toHaveBeenCalled()
      expect(updates).toEqual([])
      expect(revision.notified).not.toHaveBeenCalled()
    })

    it('no note of that title: plain text, no button to make one', async () => {
      routes.answer(byTitle('Nowhere'), { id: null })
      const view = await mount({ title: 'Nowhere' }, false)
      expect(view.container.querySelector('button')).toBeNull()
      expect(view.container.textContent).toBe('Nowhere')
    })

    it('a wikilink that already points at its note is a link', async () => {
      const view = await mount({ title: 'Town', noteId: 'known', href: `/workspace/${W}/note/known` }, false)
      expect(view.container.querySelector('a')?.getAttribute('href')).toBe(`/workspace/${W}/note/known`)
    })
  })

  describe('making the note', () => {
    async function missing(title = 'Nowhere') {
      routes.answer(byTitle(title), { id: null })
      const view = await mount({ title })
      const button = view.container.querySelector('button')!
      await act(async () => button.click())
      await settle()
      return { view, button }
    }

    it('makes it with its link in one write, tells the workspace, and goes to it', async () => {
      await missing()
      expect(h.createLinkedNote).toHaveBeenCalledWith(SOURCE, W, 'Nowhere')
      expect(revision.notified).toHaveBeenCalledWith(W)
      expect(updates).toEqual([{ noteId: 'new-note', href: `/workspace/${W}/note/new-note` }])
      expect(h.push).toHaveBeenCalledWith(`/workspace/${W}/note/new-note`)
    })

    it('from an editor without a note: made without a link', async () => {
      document.body.replaceChildren()
      place(W, '')
      await missing()
      expect(h.createLinkedNote).toHaveBeenCalledWith(null, W, 'Nowhere')
    })

    it('refused: a toast, the button back, nothing told or opened', async () => {
      h.createLinkedNote.mockResolvedValue({ error: 'No' })
      const { button } = await missing()
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The note Nowhere could not be made', tone: 'danger' }))
      expect(button.disabled).toBe(false)
      expect(revision.notified).not.toHaveBeenCalled()
      expect(h.push).not.toHaveBeenCalled()
      expect(updates).toEqual([])
    })
  })
})

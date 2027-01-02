// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { cleanUpViews, render, resetViews, revision, settle } from '@/lib/data/testing/views'

// The note's restricted switch on setNoteRestricted (DL-T26); the kit's
// Switch is a stub whose props the tests read and drive.
type SwitchProps = { isSelected: boolean; onChange: () => void }
const h = vi.hoisted(() => ({ toggle: null as SwitchProps | null, toast: vi.fn(), setNoteRestricted: vi.fn() }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('@/lib/actions/notes', () => ({ setNoteRestricted: h.setNoteRestricted }))
vi.mock('@emilirgi/ui', () => ({
  toast: h.toast,
  Switch: (props: SwitchProps) => {
    h.toggle = props
    return null
  },
}))

const { RestrictedControl } = await import('./RestrictedControl')

const W = 'workspace-w'
const N = 'note-n'
const mount = (canRestrict: boolean, initialRestricted: boolean) =>
  render(createElement(RestrictedControl, { noteId: N, workspaceId: W, canRestrict, initialRestricted }))
const flip = async () => {
  await act(async () => h.toggle!.onChange())
  await settle()
}

beforeEach(() => {
  resetViews()
  h.toggle = null
  h.toast.mockClear()
  h.setNoteRestricted.mockReset().mockResolvedValue({ data: undefined })
})
afterEach(cleanUpViews)

describe('RestrictedControl', () => {
  it('owners and admins get the switch; on: shown at once, saved, then the workspace is told', async () => {
    await mount(true, false)
    expect(h.toggle!.isSelected).toBe(false)
    await flip()
    expect(h.toggle!.isSelected).toBe(true)
    expect(h.setNoteRestricted).toHaveBeenCalledWith(N, W, true)
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('off again: shown to everyone', async () => {
    await mount(true, true)
    await flip()
    expect(h.setNoteRestricted).toHaveBeenCalledWith(N, W, false)
    expect(h.toggle!.isSelected).toBe(false)
  })

  it.each([
    [false, 'The note could not be restricted'],
    [true, 'The note could not be shown to everyone again'],
  ])('refused (restricted: %s): back as it was, a toast, nobody told', async (restricted, title) => {
    await mount(true, restricted)
    h.setNoteRestricted.mockResolvedValue({ error: 'No' })
    await flip()
    expect(h.toggle!.isSelected).toBe(restricted)
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title, tone: 'danger' }))
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('anyone else sees a mark on a restricted note, and nothing on another', async () => {
    const marked = await mount(false, true)
    expect(h.toggle).toBeNull()
    expect(marked.container.textContent).toContain('Restricted')
    await marked.unmount()
    const plain = await mount(false, false)
    expect(plain.container.textContent).toBe('')
  })
})

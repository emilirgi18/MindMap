import { describe, expect, it, vi } from 'vitest'
import { createTitleSaver } from './titleSaver'

// The note's title saves, in order and only when the title changed (DL-T26).
function saver(stored = 'Old', answers: (() => Promise<{ error?: string }>)[] = []) {
  const renamed: string[] = []
  const status: string[] = []
  const saved: string[] = []
  const rename = vi.fn((title: string) => {
    renamed.push(title)
    return answers.shift()?.() ?? Promise.resolve({})
  })
  const titles = createTitleSaver(stored, rename, { status: (s) => status.push(s), saved: (t) => saved.push(t) })
  return { titles, renamed, status, saved }
}
const later = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('createTitleSaver', () => {
  it('saves a new title, then says so and tells the workspace', async () => {
    const { titles, renamed, status, saved } = saver()
    await titles.save('New')
    expect(renamed).toEqual(['New'])
    expect(status).toEqual(['saved'])
    expect(saved).toEqual(['New'])
  })

  it('a title already stored is not saved again, and tells nobody', async () => {
    const { titles, renamed, status, saved } = saver()
    await titles.save('Old')
    await titles.save('New')
    await titles.save('New')
    expect(renamed).toEqual(['New'])
    expect(status).toEqual(['saved', 'saved', 'saved'])
    expect(saved).toEqual(['New'])
  })

  it('each save waits for the one before, so a later title never lands first', async () => {
    const first = later<{ error?: string }>()
    const { titles, renamed } = saver('Old', [() => first.promise])
    const one = titles.save('A')
    const two = titles.save('AB')
    await Promise.resolve()
    expect(renamed).toEqual(['A'])
    first.resolve({})
    await Promise.all([one, two])
    expect(renamed).toEqual(['A', 'AB'])
  })

  it.each([
    ['refused', () => Promise.resolve({ error: 'No' })],
    ['no answer', () => Promise.reject(new Error('Failed to fetch'))],
  ])('%s: unsaved, nobody told, the title still unsaved, and the saves after it still run', async (_, answer) => {
    const { titles, renamed, status, saved } = saver('Old', [answer])
    await titles.save('New')
    expect(status).toEqual(['unsaved'])
    expect(saved).toEqual([])
    await titles.save('New')
    expect(renamed).toEqual(['New', 'New'])
    expect(status).toEqual(['unsaved', 'saved'])
    expect(saved).toEqual(['New'])
  })

  it('stored(): a title the page brings counts as stored', async () => {
    const { titles, renamed, status } = saver()
    titles.stored('From elsewhere')
    await titles.save('From elsewhere')
    expect(renamed).toEqual([])
    expect(status).toEqual(['saved'])
    await titles.save('Old')
    expect(renamed).toEqual(['Old'])
  })
})

import { describe, expect, it } from 'vitest'
import { wouldNestInItself } from './folderNesting'

// research > books > novels; work at the top
const folders = [
  { id: 'research', parent_id: null },
  { id: 'books', parent_id: 'research' },
  { id: 'novels', parent_id: 'books' },
  { id: 'work', parent_id: null },
]

describe('wouldNestInItself', () => {
  it('refuses the folder itself and the folders inside it, at any depth', () => {
    expect(wouldNestInItself(folders, 'research', 'research')).toBe(true)
    expect(wouldNestInItself(folders, 'research', 'books')).toBe(true)
    expect(wouldNestInItself(folders, 'research', 'novels')).toBe(true)
  })

  it('allows other folders, folders above it and the top level', () => {
    expect(wouldNestInItself(folders, 'research', 'work')).toBe(false)
    expect(wouldNestInItself(folders, 'novels', 'research')).toBe(false)
    expect(wouldNestInItself(folders, 'books', null)).toBe(false)
  })

  it('allows a folder it does not know, and stops at a stored loop', () => {
    expect(wouldNestInItself(folders, 'research', 'gone')).toBe(false)
    const looped = [...folders, { id: 'x', parent_id: 'y' }, { id: 'y', parent_id: 'x' }]
    expect(wouldNestInItself(looped, 'research', 'x')).toBe(false)
    expect(wouldNestInItself(looped, 'x', 'y')).toBe(true)
  })
})

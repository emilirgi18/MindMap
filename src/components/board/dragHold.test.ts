import { describe, expect, it } from 'vitest'
import { createDragHold } from './dragHold'

describe('createDragHold', () => {
  it('applies a change at once when nothing is being dragged', () => {
    const hold = createDragHold()
    const seen: string[] = []
    hold.run(() => seen.push('a'))
    expect(seen).toEqual(['a'])
  })

  it('holds changes during a drag and applies them in order when it ends', () => {
    const hold = createDragHold()
    const seen: string[] = []
    hold.setDragging(true)
    hold.run(() => seen.push('a'))
    hold.run(() => seen.push('b'))
    expect(seen).toEqual([])
    hold.setDragging(false)
    expect(seen).toEqual(['a', 'b'])
  })

  it('applies each held change once', () => {
    const hold = createDragHold()
    const seen: string[] = []
    hold.setDragging(true)
    hold.run(() => seen.push('a'))
    hold.setDragging(false)
    hold.setDragging(true)
    hold.setDragging(false)
    expect(seen).toEqual(['a'])
  })

  it('applies a change that comes while held changes are applied, once and after them', () => {
    const hold = createDragHold()
    const seen: string[] = []
    hold.setDragging(true)
    hold.run(() => {
      seen.push('a')
      hold.run(() => seen.push('b'))
    })
    hold.setDragging(false)
    expect(seen).toEqual(['a', 'b'])
  })
})

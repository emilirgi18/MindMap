import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { coversStored, mergeStates } from './mergeDocs'

const textOf = (update: Uint8Array) => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, update)
  return doc.getText('t').toString()
}

/** A document that starts from `base` (if given) and appends `value`. */
function edit(base: Uint8Array | null, value: string): Uint8Array {
  const doc = new Y.Doc()
  if (base) Y.applyUpdate(doc, base)
  const t = doc.getText('t')
  t.insert(t.length, value)
  return Y.encodeStateAsUpdate(doc)
}

describe('coversStored', () => {
  const stored = edit(null, 'stored ')

  it('is true for the same document', () => {
    expect(coversStored(stored, stored)).toBe(true)
  })

  it('is true when the incoming document was built on top of the stored one', () => {
    expect(coversStored(edit(stored, 'more'), stored)).toBe(true)
  })

  it('is false when the stored document has text the incoming one lacks', () => {
    const incoming = edit(null, 'mine')
    expect(coversStored(incoming, stored)).toBe(false)
  })

  it('is false when the stored document has a deletion the incoming one lacks', () => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, stored)
    doc.getText('t').delete(0, 3)
    const storedWithDeletion = Y.encodeStateAsUpdate(doc)
    expect(coversStored(stored, storedWithDeletion)).toBe(false)
  })

  it('is false for an empty incoming document against a stored one', () => {
    expect(coversStored(Y.encodeStateAsUpdate(new Y.Doc()), stored)).toBe(false)
  })

  it('is false for an incoming update that is missing its own history', () => {
    const base = new Y.Doc()
    Y.applyUpdate(base, stored)
    const before = Y.encodeStateVector(base)
    base.getText('t').insert(0, 'x')
    // Only the newest change, without the history it builds on.
    const partial = Y.encodeStateAsUpdate(base, before)
    expect(coversStored(partial, Y.encodeStateAsUpdate(new Y.Doc()))).toBe(false)
  })
})

describe('mergeStates', () => {
  it('keeps both sides, in either order', () => {
    const base = edit(null, 'base ')
    const a = edit(base, 'from-a ')
    const b = edit(base, 'from-b ')
    for (const merged of [mergeStates(a, b), mergeStates(b, a)]) {
      const text = textOf(merged)
      expect(text).toContain('base')
      expect(text).toContain('from-a')
      expect(text).toContain('from-b')
    }
    expect(textOf(mergeStates(a, b))).toBe(textOf(mergeStates(b, a)))
  })
})

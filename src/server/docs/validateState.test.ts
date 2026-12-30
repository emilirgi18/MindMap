import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { isLoadableYjsUpdate } from './validateState'

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

describe('isLoadableYjsUpdate', () => {
  it('accepts a real document state, including an empty one', () => {
    const doc = new Y.Doc()
    doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')])
    expect(isLoadableYjsUpdate(b64(Y.encodeStateAsUpdate(doc)))).toBe(true)
    expect(isLoadableYjsUpdate(b64(Y.encodeStateAsUpdate(new Y.Doc())))).toBe(true)
  })

  it('refuses bytes that are not a Yjs update', () => {
    expect(isLoadableYjsUpdate(b64(new TextEncoder().encode('definitely not yjs, just some text')))).toBe(false)
    expect(isLoadableYjsUpdate(b64(new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 1])))).toBe(false)
    expect(isLoadableYjsUpdate('')).toBe(false)
  })
})

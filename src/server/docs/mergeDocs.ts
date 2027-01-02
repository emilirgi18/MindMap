import 'server-only'
import * as Y from 'yjs'

// Yjs helpers for saves that arrive on an old version (ADR-006). Pure: no
// database, so the client's test double runs the same rules as the route
// (under Vitest, where `server-only` is empty).

/**
 * Does `incoming` already hold everything in `stored`, insertions and
 * deletions alike? Yjs decides: apply `stored` on top of `incoming` and see
 * whether anything changes. An update that leaves parts waiting on missing
 * history doesn't count as covering.
 */
export function coversStored(incoming: Uint8Array, stored: Uint8Array): boolean {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, incoming)
    let changed = false
    doc.on('update', () => {
      changed = true
    })
    Y.applyUpdate(doc, stored)
    return !changed && doc.store.pendingStructs === null && doc.store.pendingDs === null
  } finally {
    doc.destroy()
  }
}

/** Both documents as one update. Yjs merges are lossless, in either order. */
export function mergeStates(a: Uint8Array, b: Uint8Array): Uint8Array {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, a)
    Y.applyUpdate(doc, b)
    return Y.encodeStateAsUpdate(doc)
  } finally {
    doc.destroy()
  }
}

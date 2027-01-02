import 'server-only'
import * as Y from 'yjs'

/**
 * Does this base64 text hold a Yjs update that loads? A save that stored
 * anything else would leave a note no client can open, so the route checks
 * before writing. It costs one decode, done off the request's database work.
 */
export function isLoadableYjsUpdate(base64: string): boolean {
  const doc = new Y.Doc()
  try {
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    if (bytes.length === 0) return false
    Y.applyUpdate(doc, bytes)
    return true
  } catch {
    return false
  } finally {
    doc.destroy()
  }
}

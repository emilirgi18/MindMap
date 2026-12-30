// Yjs transaction origins (staff-engineer conventions, yjs-sync).
// Anything else, such as the editor's own transactions, counts as a local edit.

/** An update that came from a peer over the transport. Never re-broadcast. */
export const REMOTE = Symbol('collab:remote')

/** The stored document, merged after a save conflict or when seeding. Broadcast, but never marks the document unsaved. */
export const STORE = Symbol('collab:store')

export function isLocalOrigin(origin: unknown): boolean {
  return origin !== REMOTE && origin !== STORE
}

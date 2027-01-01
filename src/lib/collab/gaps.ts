import * as Y from 'yjs'
import { STORE } from './origins'

// A viewer can't ask peers for what it missed (it never sends sync-step-1),
// so an edit that builds on something it doesn't have waits in the Yjs
// store's pending queue. When that happens, it reloads the stored document
// after a short wait, long enough for an editor's save to land, and again,
// waiting longer each time, while anything is still pending (ADR-008).

export const GAP_RELOAD_FIRST_MS = 3000
export const GAP_RELOAD_MAX_MS = 30_000

/** Edits or deletions that wait for something this copy doesn't have. */
export function hasGaps(doc: Y.Doc): boolean {
  return doc.store.pendingStructs !== null || doc.store.pendingDs !== null
}

export interface GapReloadOptions {
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/**
 * Watches `doc` and applies `loadStored()` (the stored state, or null) with
 * the STORE origin whenever it has gaps. Returns a function that stops it.
 */
export function reloadOnGaps(doc: Y.Doc, loadStored: () => Promise<Uint8Array | null>, options: GapReloadOptions = {}): () => void {
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let timer: unknown = null
  let delay = GAP_RELOAD_FIRST_MS
  let stopped = false

  const check = () => {
    if (stopped || timer !== null) return
    if (!hasGaps(doc)) {
      delay = GAP_RELOAD_FIRST_MS
      return
    }
    timer = setTimer(() => void reload(), delay)
  }

  const reload = async () => {
    timer = null
    if (stopped) return
    delay = Math.min(delay * 2, GAP_RELOAD_MAX_MS)
    try {
      const state = await loadStored()
      if (!stopped && state) Y.applyUpdate(doc, state, STORE)
    } catch (error) {
      console.error('[collab] could not reload the stored document', { error: error instanceof Error ? error.name : 'Error' })
    }
    check()
  }

  doc.on('afterTransaction', check)
  check()
  return () => {
    stopped = true
    doc.off('afterTransaction', check)
    if (timer !== null) clearTimer(timer)
    timer = null
  }
}

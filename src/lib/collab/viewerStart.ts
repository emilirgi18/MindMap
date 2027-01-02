import type * as Y from 'yjs'
import type { GetDocResult } from './docApi'
import { fromBase64 } from './encoding'
import { GAP_RELOAD_FIRST_MS } from './gaps'
import { REMOTE } from './origins'

// A viewer opening a note that has no stored document yet (QA-2, DL-T33).
//
// The first conversion of a note's text is stored by whoever opens it first,
// and storing needs note.edit, so a viewer can't do it. Instead the viewer
// asks for the stored document, in case an editor converted the note after
// the page was rendered, and otherwise shows its own conversion of the text:
// read-only and never saved.
//
// Two conversions of the same text are different Yjs documents (each is a
// new client), so merging them would show the text twice. The viewer's own
// conversion therefore never meets the stored one: it stays alone in the
// editor, and the live channel is bound to a separate, empty document. An
// editor stores the conversion before it joins the channel, so anything that
// arrives there means a stored document exists, and the viewer reopens from
// it (watchForStoredDoc).

export type ViewerStart =
  /** The stored document, converted by an editor since the page was rendered. */
  | { kind: 'stored'; state: Uint8Array; version: number }
  /** No stored document yet: the viewer's own conversion of the text, never saved. */
  | { kind: 'own'; seed: Uint8Array }

export async function startForViewer({
  loadStored,
  buildSeed,
}: {
  loadStored: () => Promise<GetDocResult>
  buildSeed: () => Uint8Array
}): Promise<ViewerStart> {
  const stored = await loadStored()
  if (stored.kind === 'loaded' && stored.state) {
    return { kind: 'stored', state: fromBase64(stored.state), version: stored.version }
  }
  if (stored.kind === 'failed') {
    // The page already brought the text, so it can still be read.
    console.warn('[collab] could not check for a stored document; showing the note’s text', { status: stored.status })
  }
  return { kind: 'own', seed: buildSeed() }
}

export interface WatchOptions {
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/**
 * Calls `onStored` once, GAP_RELOAD_FIRST_MS after the first transaction a
 * peer brings to `liveDoc` (the empty document the channel is bound to):
 * long enough for the editor's first save to land, as for a gap (gaps.ts).
 *
 * Any transaction, not only an `update` event: an edit that builds on the
 * stored text waits in the empty document's pending queue, and Yjs emits no
 * `update` for that. Returns a function that stops it.
 */
export function watchForStoredDoc(liveDoc: Y.Doc, onStored: () => void, options: WatchOptions = {}): () => void {
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let timer: unknown = null
  let stopped = false

  const onTransaction = (transaction: Y.Transaction) => {
    if (stopped || timer !== null || transaction.origin !== REMOTE) return
    liveDoc.off('afterTransaction', onTransaction)
    timer = setTimer(() => {
      timer = null
      if (!stopped) onStored()
    }, GAP_RELOAD_FIRST_MS)
  }

  liveDoc.on('afterTransaction', onTransaction)
  return () => {
    stopped = true
    liveDoc.off('afterTransaction', onTransaction)
    if (timer !== null) clearTimer(timer)
    timer = null
  }
}

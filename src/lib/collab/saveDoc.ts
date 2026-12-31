import * as Y from 'yjs'
import { fromBase64, toBase64 } from './encoding'
import { putDoc } from './docApi'
import { STORE, isLocalOrigin } from './origins'

export type SaveStatus = 'saved' | 'saving' | 'unsaved'

interface SaverOptions {
  noteId: string
  doc: Y.Doc
  /** The note as Markdown, read from the editor at save time. */
  getBody: () => string
  /** The `yjs_version` the document was loaded at. */
  initialVersion: number
  onStatus?: (status: SaveStatus) => void
  fetchImpl?: typeof fetch
  delayMs?: number
  maxAttempts?: number
  /** Wait before trying again after a network or server error. */
  retryMs?: number
}

export interface DocSaver {
  /** A local edit happened: save after a short pause. */
  markDirty(): void
  /**
   * Save now if there is anything unsaved. Resolves when done. `leaving`:
   * the page is closing or hiding, so the save goes out as a keepalive
   * request the server merges rather than refuses, even while another save
   * is still running (ADR-006).
   */
  flush(options?: { leaving?: boolean }): Promise<void>
  /** Stop the timer. A save already running finishes. */
  destroy(): void
  readonly version: number
}

/**
 * Calls `onLocalEdit` for edits made here, not for peers' updates or merged
 * stored state, so only the client that made an edit saves it.
 */
export function onLocalEdits(doc: Y.Doc, onLocalEdit: () => void): () => void {
  const handler = (_update: Uint8Array, origin: unknown) => {
    if (isLocalOrigin(origin)) onLocalEdit()
  }
  doc.on('update', handler)
  return () => doc.off('update', handler)
}

export type SeedResult = { ok: true; version: number } | { ok: false; error: string }

/**
 * First conversion of a legacy note (ADR-003 §6). The server keeps the first
 * seed only. The winner applies its own seed; everyone else applies the
 * winner's, so the content can't appear twice.
 */
export async function seedDoc({
  noteId,
  doc,
  seedUpdate,
  body,
  fetchImpl,
}: {
  noteId: string
  doc: Y.Doc
  seedUpdate: Uint8Array
  body: string
  fetchImpl?: typeof fetch
}): Promise<SeedResult> {
  const result = await putDoc(
    noteId,
    { state: toBase64(seedUpdate), body, expectedVersion: 0, seed: true },
    { fetchImpl },
  )
  if (result.kind === 'saved') {
    Y.applyUpdate(doc, seedUpdate, STORE)
    return { ok: true, version: result.version }
  }
  if (result.kind === 'conflict') {
    if (result.state) Y.applyUpdate(doc, fromBase64(result.state), STORE)
    return { ok: true, version: result.version }
  }
  return {
    ok: false,
    error: result.status === 0 ? 'You seem to be offline' : (result.error ?? 'The note could not be opened'),
  }
}

/** Lets y-prosemirror finish updating the editor before the body is read. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The save loop (ADR-003 §5). Saves are version-checked on the server: a
 * conflict returns the stored document, which is merged here (merging is
 * lossless), and the save is tried again on the new version. The server
 * accepts a stale save that already holds the stored document, and merges a
 * leaving save itself (ADR-006).
 */
export function createDocSaver({
  noteId,
  doc,
  getBody,
  initialVersion,
  onStatus,
  fetchImpl,
  delayMs = 2000,
  maxAttempts = 3,
  retryMs = 10_000,
}: SaverOptions): DocSaver {
  let version = initialVersion
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  /** The running loop started as a leaving save. */
  let runningLeaving = false
  let destroyed = false

  const report = (status: SaveStatus) => {
    if (!destroyed) onStatus?.(status)
  }

  /** Offline, rate-limited or a server error: worth trying again by itself. */
  let retriable = false

  /**
   * Takes a document the server merged from a leaving save. The page may
   * still be open (hidden, not closed): then it saves again soon, so the
   * stored body catches up with the merged document.
   */
  function takeMerged(state: string) {
    Y.applyUpdate(doc, fromBase64(state), STORE)
    if (destroyed) return
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), delayMs)
  }

  async function saveOnce(leaving: boolean): Promise<boolean> {
    retriable = false
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      report('saving')
      // Only the first attempt can be the leaving one: by the time a retry
      // runs, the page is evidently still open.
      const leavingNow = leaving && attempt === 1
      const result = await putDoc(
        noteId,
        {
          state: toBase64(Y.encodeStateAsUpdate(doc)),
          body: getBody(),
          expectedVersion: version,
          ...(leavingNow ? { leaving: true } : {}),
        },
        { fetchImpl, keepalive: leavingNow },
      )
      if (result.kind === 'saved') {
        if (result.state) takeMerged(result.state)
        version = result.version
        return true
      }
      if (result.kind === 'failed') {
        console.error('[collab] save failed', { noteId, status: result.status, error: result.error })
        retriable = result.status === 0 || result.status === 429 || result.status >= 500
        return false
      }
      // Someone saved first: take their document, then try on their version.
      if (result.state) Y.applyUpdate(doc, fromBase64(result.state), STORE)
      version = result.version
      await nextTask()
    }
    console.error('[collab] save kept conflicting', { noteId, attempts: maxAttempts })
    return false
  }

  async function run(leaving: boolean) {
    while (dirty) {
      dirty = false
      const saved = await saveOnce(leaving)
      leaving = false
      if (!saved) {
        // Stays unsaved. The next edit or flush tries again, and so does a
        // timer when the failure may pass by itself.
        dirty = true
        report('unsaved')
        if (retriable && !destroyed) {
          clearTimeout(timer)
          timer = setTimeout(() => void flush(), retryMs)
        }
        return
      }
    }
    report('saved')
  }

  /**
   * Leaving while a save is running: that request may not survive the page,
   * and edits made since it started aren't in it. Send the whole document
   * once more as a keepalive leaving save. The server keeps everything in
   * either order; the running loop keeps track of the version.
   */
  function sendLeavingBeside() {
    void putDoc(
      noteId,
      { state: toBase64(Y.encodeStateAsUpdate(doc)), body: getBody(), expectedVersion: version, leaving: true },
      { fetchImpl, keepalive: true },
    ).then((result) => {
      if (result.kind === 'saved' && result.state) takeMerged(result.state)
    })
  }

  function flush({ leaving = false }: { leaving?: boolean } = {}): Promise<void> {
    clearTimeout(timer)
    if (running) {
      // Leaving fires twice (visibilitychange, then pagehide). A leaving save
      // already on its way with nothing typed since needs no second one.
      if (leaving && (dirty || !runningLeaving)) sendLeavingBeside()
      return running
    }
    if (!dirty) return Promise.resolve()
    runningLeaving = leaving
    running = run(leaving).finally(() => {
      running = null
      runningLeaving = false
    })
    return running
  }

  return {
    markDirty() {
      dirty = true
      report('unsaved')
      if (destroyed) return
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), delayMs)
    },

    flush,

    destroy() {
      destroyed = true
      clearTimeout(timer)
    },

    get version() {
      return version
    },
  }
}

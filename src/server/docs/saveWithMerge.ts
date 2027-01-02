import 'server-only'
import type { DocStore, SaveInput, StoredDoc } from './docStore'
import { coversStored, mergeStates } from './mergeDocs'

// The client's test double (`FakeDocServer`) answers saves with this same
// function, under Vitest, where `server-only` is empty.

export interface MergeSaveInput extends SaveInput {
  /** Sent by the page as it closes or hides, when it can't retry. */
  leaving?: boolean
}

export type MergeSaveResult =
  | {
      ok: true
      version: number
      /** The merged document, only after a leaving save was merged. */
      state?: string
    }
  | { ok: false; reason: 'conflict'; current: StoredDoc }
  | { ok: false; reason: 'not-found' }

const decode = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

/**
 * A version-checked save (ADR-003) with ADR-006's two exceptions for a save
 * on an old version:
 * - if it already holds everything stored, it lands as it is;
 * - if it is a leaving save, the server stores the merge of both, with the
 *   incoming body, and returns the merged document.
 * Any other stale save is refused with the stored document, and the client
 * merges and tries again, so the body it sends next matches the document.
 * A race with another save repeats the check, up to `maxRounds` times.
 */
export async function saveWithMerge(store: DocStore, input: MergeSaveInput, maxRounds = 3): Promise<MergeSaveResult> {
  const { noteId, state, body, leaving = false } = input
  let result = await store.save({ noteId, expectedVersion: input.expectedVersion, state, body })
  let incoming: Uint8Array | undefined

  for (let round = 0; round < maxRounds; round++) {
    if (result.ok || result.reason === 'not-found') return result
    const current = result.current
    incoming ??= decode(state)
    const stored = current.state === null ? null : decode(current.state)

    if (stored === null || coversStored(incoming, stored)) {
      result = await store.save({ noteId, expectedVersion: current.version, state, body })
      continue
    }
    if (!leaving) return result

    const merged = encode(mergeStates(stored, incoming))
    const saved = await store.save({ noteId, expectedVersion: current.version, state: merged, body })
    if (saved.ok) return { ok: true, version: saved.version, state: merged }
    result = saved
  }
  return result
}

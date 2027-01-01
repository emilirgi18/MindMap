// The browser side of /api/notes/[noteId]/doc (ADR-003 §4): PUT saves, GET
// reads the stored document (for viewers, ADR-008).

export type PutDocResult =
  /** `state` comes back only when the server merged a leaving save (ADR-006). */
  | { kind: 'saved'; version: number; state?: string }
  | { kind: 'conflict'; state: string | null; version: number }
  | { kind: 'failed'; status: number; error?: string }

export interface PutDocPayload {
  state: string
  body: string
  expectedVersion: number
  seed?: boolean
  /** The page is closing or hiding and can't retry: the server merges instead of refusing. */
  leaving?: boolean
}

/** Browsers cap the total size of keepalive requests in flight at 64 KB. */
export const KEEPALIVE_LIMIT = 60 * 1024

export async function putDoc(
  noteId: string,
  payload: PutDocPayload,
  { fetchImpl = fetch, keepalive = false }: { fetchImpl?: typeof fetch; keepalive?: boolean } = {},
): Promise<PutDocResult> {
  const body = JSON.stringify(payload)
  let response: Response
  try {
    response = await fetchImpl(`/api/notes/${encodeURIComponent(noteId)}/doc`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: keepalive && body.length <= KEEPALIVE_LIMIT,
    })
  } catch {
    return { kind: 'failed', status: 0, error: 'offline' }
  }

  let data: Record<string, unknown> = {}
  try {
    data = (await response.json()) as Record<string, unknown>
  } catch {
    // An empty or non-JSON answer is treated as a failure below.
  }

  if (response.ok && typeof data.version === 'number') {
    return typeof data.state === 'string'
      ? { kind: 'saved', version: data.version, state: data.state }
      : { kind: 'saved', version: data.version }
  }
  if (response.status === 409 && typeof data.version === 'number') {
    return { kind: 'conflict', state: typeof data.state === 'string' ? data.state : null, version: data.version }
  }
  return { kind: 'failed', status: response.status, error: typeof data.error === 'string' ? data.error : undefined }
}

export type GetDocResult = { kind: 'loaded'; state: string | null; version: number } | { kind: 'failed'; status: number }

/** The stored document, as anyone who can see the note may read it. */
export async function getDoc(noteId: string, { fetchImpl = fetch }: { fetchImpl?: typeof fetch } = {}): Promise<GetDocResult> {
  let response: Response
  try {
    response = await fetchImpl(`/api/notes/${encodeURIComponent(noteId)}/doc`, { cache: 'no-store' })
  } catch {
    return { kind: 'failed', status: 0 }
  }
  let data: Record<string, unknown> = {}
  try {
    data = (await response.json()) as Record<string, unknown>
  } catch {
    // Treated as a failure below.
  }
  if (response.ok && typeof data.version === 'number' && (data.state === null || typeof data.state === 'string')) {
    return { kind: 'loaded', state: data.state, version: data.version }
  }
  return { kind: 'failed', status: response.status }
}

import 'server-only'

// Parses the body of PUT /api/notes/[noteId]/doc. Pure, so it is tested on
// its own (ADR-003 §4). No schema library: one small, explicit shape.

export const MAX_STATE_CHARS = 8 * 1024 * 1024
export const MAX_BODY_CHARS = 2 * 1024 * 1024
/** The whole JSON request: both fields at their limits plus some room. */
export const MAX_REQUEST_CHARS = MAX_STATE_CHARS + MAX_BODY_CHARS + 64 * 1024

export interface DocSaveRequest {
  state: string
  body: string
  expectedVersion: number
  seed: boolean
  /** The page is closing or hiding and can't retry (ADR-006). Never set on a seed. */
  leaving: boolean
}

export type ParseResult =
  | { ok: true; value: DocSaveRequest }
  | { ok: false; status: 400 | 413; error: string }

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export function parseDocSaveRequest(raw: string): ParseResult {
  if (raw.length > MAX_REQUEST_CHARS) return { ok: false, status: 413, error: 'This note is too large to save' }

  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, status: 400, error: 'The request is not valid JSON' }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, status: 400, error: 'The request must be a JSON object' }
  }
  const { state, body, expectedVersion, seed, leaving } = data as Record<string, unknown>

  if (typeof state !== 'string' || state.length === 0 || state.length % 4 !== 0 || !BASE64.test(state)) {
    return { ok: false, status: 400, error: 'state must be base64 text' }
  }
  if (typeof body !== 'string') return { ok: false, status: 400, error: 'body must be text' }
  if (state.length > MAX_STATE_CHARS || body.length > MAX_BODY_CHARS) {
    return { ok: false, status: 413, error: 'This note is too large to save' }
  }
  if (seed !== undefined && typeof seed !== 'boolean') return { ok: false, status: 400, error: 'seed must be true or false' }
  if (leaving !== undefined && typeof leaving !== 'boolean') return { ok: false, status: 400, error: 'leaving must be true or false' }
  const isSeed = seed === true
  if (!isSeed && (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {
    return { ok: false, status: 400, error: 'expectedVersion must be a whole number of 0 or more' }
  }

  return {
    ok: true,
    value: { state, body, expectedVersion: isSeed ? 0 : (expectedVersion as number), seed: isSeed, leaving: !isSeed && leaving === true },
  }
}

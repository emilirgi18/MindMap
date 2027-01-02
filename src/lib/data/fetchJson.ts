// The browser's reads of the app's GET routes (DL-T24, ADR-008). Views call
// this, never fetch by hand (staff file): it asks past the HTTP cache, and an
// answer other than a 200 becomes a FetchJsonError that says what happened,
// in the words the route sent when it sent any.

/** What went wrong, as a view acts on it. */
export type FetchFailure = 'offline' | 'signed-out' | 'not-found' | 'bad-request' | 'conflict' | 'server'

const DEFAULT_MESSAGES: Record<FetchFailure, string> = {
  offline: 'MindMap couldn’t be reached. Check your connection.',
  'signed-out': 'Please sign in again.',
  'not-found': 'That item doesn’t exist or was removed.',
  'bad-request': 'That request is not valid.',
  conflict: 'That changed in the meantime. Try again.',
  server: 'Something went wrong. Try again.',
}

export class FetchJsonError extends Error {
  constructor(
    readonly failure: FetchFailure,
    /** The answer's status, or 0 when there was no answer. */
    readonly status: number,
    message: string = DEFAULT_MESSAGES[failure],
  ) {
    super(message)
    this.name = 'FetchJsonError'
  }
}

/** The failure for a status other than 2xx. A 403 reads as not found, as the routes answer it (toRouteResponse). */
export function failureFor(status: number): FetchFailure {
  if (status === 401) return 'signed-out'
  if (status === 403 || status === 404) return 'not-found'
  if (status === 400) return 'bad-request'
  if (status === 409) return 'conflict'
  return 'server'
}

export interface FetchJsonOptions {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

/**
 * GETs one of the app's own routes and returns its JSON. Throws FetchJsonError
 * for anything but a 2xx with JSON; an aborted request throws its AbortError,
 * which a view that moved on ignores. Only same-origin paths: a view never
 * sends the session's cookies anywhere else.
 */
export async function fetchJson<T>(path: string, { signal, fetchImpl = fetch }: FetchJsonOptions = {}): Promise<T> {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error(`fetchJson reads the app's own routes, not ${path}`)
  let response: Response
  try {
    response = await fetchImpl(path, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' }, signal })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new FetchJsonError('offline', 0)
  }
  let data: unknown
  try {
    data = await response.json()
  } catch {
    if (signal?.aborted) throw signal.reason
    throw new FetchJsonError(response.ok ? 'server' : failureFor(response.status), response.status)
  }
  if (response.ok) return data as T
  const error = typeof data === 'object' && data !== null ? (data as { error?: unknown }).error : undefined
  throw new FetchJsonError(failureFor(response.status), response.status, typeof error === 'string' && error ? error : undefined)
}

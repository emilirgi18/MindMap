import 'server-only'
import { unstable_rethrow } from 'next/navigation'

// Typed errors for the data layer, and how server actions and GET routes
// answer them. Messages on these errors are written by us and safe to show.
// Anything else is logged without its message (which can carry data from the
// database) and answered generically.

export type LogTag = '[data-layer]' | '[auth]' | '[storage]' | '[realtime]'

type Status = 400 | 401 | 403 | 404 | 409

export abstract class AppError extends Error {
  abstract readonly status: Status
  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

export class BadRequest extends AppError {
  readonly status = 400
  constructor(message = 'That request is not valid.') {
    super(message)
  }
}

export class Unauthorized extends AppError {
  readonly status = 401
  constructor(message = 'Please sign in again.') {
    super(message)
  }
}

export class Forbidden extends AppError {
  readonly status = 403
  constructor(message = "You don't have permission to do that.") {
    super(message)
  }
}

export class NotFound extends AppError {
  readonly status = 404
  constructor(message = "That item doesn't exist or was removed.") {
    super(message)
  }
}

export class Conflict extends AppError {
  readonly status = 409
  constructor(message = 'That changed while you were working. Try again.') {
    super(message)
  }
}

const GENERIC = 'Something went wrong. Try again.'

/** Logs an unexpected error by name, code and stack frames only, never its message. */
export function logUnexpected(tag: LogTag, err: unknown): void {
  const name = err instanceof Error ? err.name : typeof err
  const code = (err as { code?: unknown } | null)?.code
  const frames =
    err instanceof Error && err.stack
      ? err.stack
          .split('\n')
          .filter((line) => /^\s+at /.test(line))
          .slice(0, 8)
      : []
  console.error([`${tag} unexpected ${name}${typeof code === 'string' || typeof code === 'number' ? ` ${code}` : ''}`, ...frames].join('\n'))
}

export type ActionResult<T> = { data: T; error?: undefined } | { data?: undefined; error: string }

/** Runs a server action's work and answers `{ data }` or `{ error }` with a message safe to show. */
export async function toActionResult<T>(fn: () => Promise<T>, tag: LogTag = '[data-layer]'): Promise<ActionResult<T>> {
  try {
    return { data: await fn() }
  } catch (err) {
    unstable_rethrow(err)
    if (err instanceof AppError) return { error: err.message }
    logUnexpected(tag, err)
    return { error: GENERIC }
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * Runs a GET route's work and answers JSON with `Cache-Control: no-store`.
 * Forbidden answers 404, so a route never shows that something exists.
 */
export async function toRouteResponse<T>(fn: () => Promise<T>, tag: LogTag = '[data-layer]'): Promise<Response> {
  try {
    return Response.json((await fn()) ?? null, { headers: NO_STORE })
  } catch (err) {
    unstable_rethrow(err)
    if (err instanceof AppError) {
      const hidden = err instanceof Forbidden ? new NotFound() : err
      return Response.json({ error: hidden.message }, { status: hidden.status, headers: NO_STORE })
    }
    logUnexpected(tag, err)
    return Response.json({ error: GENERIC }, { status: 500, headers: NO_STORE })
  }
}

// The browser's Realtime token (ADR-008): one token for the notes the page
// has open, from GET /api/realtime/token. The Realtime client asks for it
// through its accessToken callback on connect, before each join and on every
// heartbeat, so it gets the cached token nearly always, and a new one once
// the notes change or the token is within 3 minutes of its end. A token lasts
// 10 minutes (COLLAB_TOKEN_SECONDS on the server), so a page asks about every
// 7 minutes, and the server checks access each time.

export interface CollabToken {
  token: string
  /** Milliseconds since the epoch. */
  expiresAt: number
}

/**
 * Renew this long before the end, so the server never closes a channel at
 * expiry. It leaves room for several heartbeats (25 s) to retry a failed
 * request first.
 */
export const RENEW_BEFORE_MS = 3 * 60 * 1000
/** The token route takes at most this many notes. */
export const TOKEN_MAX_NOTES = 5

export type FetchToken = (noteIds: readonly string[]) => Promise<CollabToken>

/** Asks the app for a token. Throws on any answer but a token. */
export const fetchCollabToken: FetchToken = async (noteIds) => {
  const response = await fetch(`/api/realtime/token?notes=${noteIds.map(encodeURIComponent).join(',')}`, { cache: 'no-store' })
  if (!response.ok) throw new Error(`The realtime token request answered ${response.status}`)
  const data = (await response.json()) as Partial<CollabToken>
  if (typeof data.token !== 'string' || typeof data.expiresAt !== 'number') throw new Error('The realtime token answer had no token')
  return { token: data.token, expiresAt: data.expiresAt }
}

export class CollabTokenSource {
  /** Open notes, oldest first. */
  private notes: string[] = []
  private cached: (CollabToken & { asked: ReadonlySet<string> }) | null = null
  private pending: { key: string; promise: Promise<string> } | null = null
  private generation = 0

  constructor(
    private readonly fetchToken: FetchToken = fetchCollabToken,
    private readonly now: () => number = Date.now,
  ) {}

  /** A note the page now has open. Past 5, the oldest ones are left out of new tokens. */
  add(noteId: string) {
    this.notes = [...this.notes.filter((id) => id !== noteId), noteId]
  }

  remove(noteId: string) {
    this.notes = this.notes.filter((id) => id !== noteId)
  }

  /** The next get() fetches a new token: a join was refused or the channel closed. */
  invalidate() {
    this.cached = null
    this.generation++
  }

  /**
   * A token for the open notes, or null when none is open and none is held.
   * A note the server leaves out (the user can't see it) still counts as
   * asked for, so it doesn't start a fetch on every heartbeat; its join fails
   * and the transport invalidates the token instead.
   */
  async get(): Promise<string | null> {
    const wanted = this.notes.slice(-TOKEN_MAX_NOTES)
    const cached = this.cached
    const fresh = cached !== null && cached.expiresAt - this.now() > RENEW_BEFORE_MS
    if (fresh && wanted.every((id) => cached.asked.has(id))) return cached.token
    if (wanted.length === 0) return fresh ? cached.token : null

    const key = wanted.join(',')
    if (this.pending?.key === key) return this.pending.promise
    const generation = this.generation
    const promise = this.fetchToken(wanted).then((token) => {
      // An invalidate() while this was in flight means it may be the token that failed.
      if (generation === this.generation) this.cached = { ...token, asked: new Set(wanted) }
      return token.token
    })
    this.pending = { key, promise }
    const clear = () => {
      if (this.pending?.promise === promise) this.pending = null
    }
    promise.then(clear, clear)
    return promise
  }
}

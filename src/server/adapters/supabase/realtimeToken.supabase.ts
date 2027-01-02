import 'server-only'
import { createHmac } from 'node:crypto'

// Tokens for Supabase Realtime's private collab channels (ADR-008, DL-T1).
// An HS256 JWT signed with the project's JWT secret, as plain text, the way
// Supabase verifies its own keys. Realtime sets `role` for the channel
// policies, and the `collab` claim lists the exact topics: `read` to join and
// receive, `write` to send (the "collab: claim" policies in 000015). The
// policies read no app tables, so the token is the whole grant.

/**
 * A token lasts 10 minutes, and the browser renews it 3 minutes before the
 * end. Nothing can revoke a token once it's signed, so this is how long
 * someone who loses access to a note can still receive on its channel, and an
 * editor still send (S-DL-2, DL-T34; ADR-008 had an hour). Each renewal
 * checks access again.
 */
export const COLLAB_TOKEN_SECONDS = 600

export interface CollabGrant {
  readonly userId: string
  /** Topics (`collab:<noteId>`) the user may join and receive on. */
  readonly read: readonly string[]
  /** Topics the user may also send on. Always a subset of `read`. */
  readonly write: readonly string[]
}

export interface CollabToken {
  readonly token: string
  /** When it stops working, in milliseconds since the epoch. */
  readonly expiresAt: number
}

export interface RealtimeConfig {
  readonly jwtSecret: string
}

/** Realtime isn't set up. Errors are logged by name only, so the name says it. */
export class RealtimeConfigError extends Error {
  override readonly name = 'RealtimeConfigError'
}

/** The signing secret. A missing one is named; its value never is. */
export function readRealtimeConfig(env: Record<string, string | undefined> = process.env): RealtimeConfig {
  const secret = env.SUPABASE_JWT_SECRET?.trim() ?? ''
  if (secret === '') throw new RealtimeConfigError('[realtime] missing SUPABASE_JWT_SECRET')
  if (secret.length < 32) throw new RealtimeConfigError('[realtime] SUPABASE_JWT_SECRET must be at least 32 characters')
  return { jwtSecret: secret }
}

const base64url = (value: string) => Buffer.from(value, 'utf8').toString('base64url')

/** Signs a token for these topics, valid for COLLAB_TOKEN_SECONDS from `now`. */
export function signCollabToken(grant: CollabGrant, config: RealtimeConfig, now: Date = new Date()): CollabToken {
  const iat = Math.floor(now.getTime() / 1000)
  const exp = iat + COLLAB_TOKEN_SECONDS
  const write = grant.write.filter((topic) => grant.read.includes(topic))
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64url(
    JSON.stringify({ sub: grant.userId, role: 'authenticated', aud: 'authenticated', iat, exp, collab: { read: [...grant.read], write } }),
  )
  const signature = createHmac('sha256', config.jwtSecret).update(`${header}.${payload}`).digest('base64url')
  return { token: `${header}.${payload}.${signature}`, expiresAt: exp * 1000 }
}

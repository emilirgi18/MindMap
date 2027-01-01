import 'server-only'
import { generateRandomString, makeSignature } from 'better-auth/crypto'
import type { Kysely } from 'kysely'
import type { Database } from './index.ts'
import { newId, toDbTime } from './values.ts'

// Signed-in sessions for the seeded users (`npm run seed:local -- --sessions`),
// so the browser pane can open the app as any of them with no Google sign-in.
// Only for the made-up users: a profile whose email doesn't end in
// example.test never gets one. The cookie is Better Auth's own: the token,
// a dot, and its HMAC-SHA256 with BETTER_AUTH_SECRET.

/** Better Auth's session cookie on http://localhost. On https it is `__Secure-` prefixed. */
export const SESSION_COOKIE = 'better-auth.session_token'
export const DEV_SESSION_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

export interface DevSession {
  readonly userId: string
  readonly email: string
  /** `name=value`, ready for a Cookie header or `document.cookie`. */
  readonly cookie: string
}

/** A new session for every seeded user, valid for DEV_SESSION_DAYS. */
export async function seedSessions(db: Kysely<Database>, secret: string, now = new Date()): Promise<DevSession[]> {
  const users = await db.selectFrom('profiles').select(['id', 'email']).where('email', 'like', '%@example.test').orderBy('email').execute()
  const sessions: DevSession[] = []
  for (const user of users) {
    const token = generateRandomString(32)
    await db
      .insertInto('session')
      .values({
        id: newId(),
        token,
        user_id: user.id,
        expires_at: toDbTime(new Date(now.getTime() + DEV_SESSION_DAYS * DAY_MS)),
        created_at: toDbTime(now),
        updated_at: toDbTime(now),
        ip_address: null,
        user_agent: 'seed:local',
      })
      .execute()
    const value = encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)
    sessions.push({ userId: user.id, email: user.email, cookie: `${SESSION_COOKIE}=${value}` })
  }
  return sessions
}

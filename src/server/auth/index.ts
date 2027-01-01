import 'server-only'
import { Unauthorized } from '@/server/errors'
import { getCurrentUser } from './currentUser.betterAuth'

// AuthPort (spec §11). Code asks this module who is signed in; which provider
// answers is an adapter detail. Better Auth answers since DL-T16.

/** What the scopes need: who it is. Approval and roles are read from the database every time. */
export interface CurrentUser {
  id: string
}

/**
 * The signed-in user as the session has it. `approved` is the session's
 * cookie copy, up to five minutes old: never for a decision. The scopes, and
 * `currentAccount` in account.ts, read it fresh.
 */
export interface SignedInUser extends CurrentUser {
  email: string
  name: string | null
  approved: boolean
}

export { getCurrentUser }

/** The signed-in user. Unauthorized when nobody is. */
export async function requireUser(): Promise<NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>> {
  const user = await getCurrentUser()
  if (!user) throw new Unauthorized()
  return user
}

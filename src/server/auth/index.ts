import 'server-only'
import { Unauthorized } from '@/server/errors'
import { getCurrentUser } from './currentUser.supabase'

// AuthPort (spec §11). Code asks this module who is signed in; which provider
// answers is an adapter detail. Supabase Auth answers until sign-in moves to
// Better Auth (DL-T16), which changes the import above to
// './currentUser.betterAuth'.

/** What the scopes need: who it is. Approval and roles are read from the database every time. */
export interface CurrentUser {
  id: string
}

/**
 * The Better Auth adapter's user. `approved` is as the session's cookie copy
 * has it, up to five minutes old: for screens such as the pending page,
 * never for a decision. The scopes read it fresh.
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

import 'server-only'
import { headers } from 'next/headers'
import { getAuth, type Auth } from './betterAuth'
import type { SignedInUser } from './index'

/** Better Auth adapter: the signed-in user for these request headers, or null. */
export async function userFromHeaders(auth: Auth, requestHeaders: Headers): Promise<SignedInUser | null> {
  const session = await auth.api.getSession({ headers: requestHeaders })
  if (!session) return null
  const { id, email, name, approved } = session.user
  return { id, email, name: name?.trim() ? name : null, approved: approved === true }
}

/**
 * The signed-in user for the request being served, or null. The headers are
 * read first: that is what tells Next the page depends on the request, so a
 * build never prerenders it, or makes the instance.
 */
export async function getCurrentUser(): Promise<SignedInUser | null> {
  const requestHeaders = await headers()
  return userFromHeaders(getAuth(), requestHeaders)
}

'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuth } from '@/server/auth/betterAuth'

/** Ends this browser's session (its cookie goes through the nextCookies plugin), then goes to sign-in. */
export async function signOut() {
  await getAuth().api.signOut({ headers: await headers() })
  redirect('/login')
}

import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { CurrentUser } from './index'

/** Supabase Auth adapter: the signed-in user from the session cookies. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user ? { id: user.id } : null
}

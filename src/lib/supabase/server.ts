import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/lib/database.types'

// For use in Server Components, Server Actions, and Route Handlers.
// Reads/writes session cookies; the proxy (proxy.ts) keeps the session fresh.
// Async since Next 15, where cookies() returns a promise.
export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // Thrown when called from a Server Component (cookies are read-only).
            // The proxy handles session refresh in that case.
          }
          // The no-cache headers @supabase/ssr passes as a second argument are
          // set by the proxy, which runs first on every page request. Server
          // Actions and Route Handlers here answer POST/PUT, which CDNs don't cache.
        },
      },
    }
  )
}

import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { Database } from '@/lib/database.types'

// Routes that bypass session + approval checks entirely
const PUBLIC_PREFIXES = ['/login', '/pending', '/auth/']

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))
}

// API routes check the session and approval themselves and answer with a
// status code (401, 403) that the client reads. A redirect to /login would be
// followed by fetch and turn a failed save into an HTML page.
function isApi(pathname: string) {
  return pathname.startsWith('/api/')
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Build a mutable response so cookie mutations can be forwarded
  let response = NextResponse.next({ request })

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet, headers) {
          // Mirror mutations onto both the request and the response so the
          // session is visible to downstream Server Components in the same
          // render pass.
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
          // No-cache headers from @supabase/ssr: a response that sets auth
          // cookies must never be cached and served to another user.
          Object.entries(headers).forEach(([key, value]) =>
            response.headers.set(key, value)
          )
        },
      },
    }
  )

  // Reads the session and refreshes it when the access token has expired (the
  // new cookies go out through setAll above), then checks the token's signature
  // locally against the project's published signing key (ES256, cached per
  // process). No Auth server round trip for a fresh token: this runs on every
  // request. Pages still call getUser(), which asks the Auth server, before
  // they show anything, and row-level security reads the same token.
  const { data: claimsData } = await supabase.auth.getClaims()
  const userId = claimsData?.claims?.sub ?? null

  // A redirect is a new response: carry over any refreshed session cookies and
  // their no-cache headers, or the rotated refresh token is lost.
  function redirectTo(url: URL) {
    const redirect = NextResponse.redirect(url)
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    ;['cache-control', 'expires', 'pragma'].forEach((key) => {
      const value = response.headers.get(key)
      if (value) redirect.headers.set(key, value)
    })
    return redirect
  }

  // Public and API routes: still refresh the session cookie, but skip the gates
  if (isPublic(pathname) || isApi(pathname)) {
    return response
  }

  // Unauthenticated → /login
  if (!userId) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', pathname)
    return redirectTo(loginUrl)
  }

  // Approval is not checked here: it would cost a database round trip on every
  // request. The home page and the workspace layout read the profile row they
  // already load and send unapproved users to /pending, /invite/[token] must
  // stay open to them so the invite can approve them, and row-level security
  // refuses their queries everywhere.

  // Admin gate — only the designated admin user may access /admin
  if (pathname.startsWith('/admin')) {
    const adminUserId = process.env.ADMIN_USER_ID
    if (!adminUserId || userId !== adminUserId) {
      return redirectTo(new URL('/', request.url))
    }
  }

  return response
}

export const config = {
  matcher: [
    // Run on all routes except Next.js internals and static files
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}

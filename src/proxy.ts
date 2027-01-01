import { getSessionCookie } from 'better-auth/cookies'
import { NextResponse, type NextRequest } from 'next/server'

// Sends visitors without a session cookie to sign in (ADR-005, spec §5). It
// only looks for the cookie: pages, actions and routes check the session
// itself, and approval, through the AuthPort and the scopes. The site admin's
// pages check ADMIN_USER_ID themselves.

/** Pages anyone may open: they check for themselves. */
const PUBLIC_PREFIXES = ['/login', '/pending']

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

// API routes answer 401 themselves, which the client reads. A redirect to
// /login would be followed by fetch and turn a failed save into an HTML page.
// /api/auth is Better Auth's own, the Google callback among them.
function isApi(pathname: string) {
  return pathname.startsWith('/api/')
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (isPublic(pathname) || isApi(pathname) || getSessionCookie(request)) return NextResponse.next()
  const loginUrl = new URL('/login', request.url)
  loginUrl.searchParams.set('next', pathname)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: [
    // Run on all routes except Next.js internals and static files
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}

import { unstable_rethrow } from 'next/navigation'
import { NextResponse, type NextRequest } from 'next/server'
import { AppError, logUnexpected, Unauthorized } from '@/server/errors'
import { IMAGE_READ_SECONDS, imageReadUrlForCurrentUser } from '@/server/services/images'

// Serves note images (ADR-007). Notes link here, never to storage: this
// checks the session and workspace membership (services/images.ts), then
// redirects to a URL signed for an hour. The browser keeps the redirect a
// little less than that, so a note doesn't call the route on every render.
// Image paths end in .png and the like, which the proxy's matcher skips, so
// the AuthPort reads the session here.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const BROWSER_CACHE_SECONDS = IMAGE_READ_SECONDS - 300

function refuse(status: 401 | 404 | 500) {
  return new NextResponse(null, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: NextRequest, props: { params: Promise<{ workspaceId: string; file: string }> }) {
  const { workspaceId, file } = await props.params
  try {
    const url = await imageReadUrlForCurrentUser(workspaceId, file)
    return NextResponse.redirect(url, {
      status: 302,
      // private: per user, never in a shared cache.
      headers: { 'Cache-Control': `private, max-age=${BROWSER_CACHE_SECONDS}` },
    })
  } catch (err) {
    unstable_rethrow(err)
    if (err instanceof Unauthorized) return refuse(401)
    // The same 404 for a bad path, an unknown workspace, a non-member and a
    // missing file, so the route says nothing about what exists.
    if (err instanceof AppError) return refuse(404)
    logUnexpected('[storage]', err)
    return refuse(500)
  }
}

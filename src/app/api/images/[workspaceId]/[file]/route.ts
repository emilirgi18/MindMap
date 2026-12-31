import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { IMAGE_BUCKET, imagePath, isImageFileName, isWorkspaceId } from '@/lib/images'
import { getDb } from '@/server/db'
import { canViewWorkspaceFiles, loadWorkspaceAccess } from '@/server/policy/workspaces'

// Serves note images (ADR-007). Notes link here, never to storage: this
// checks the session and workspace membership, then redirects to a signed
// URL that expires in an hour. The browser keeps the redirect a little less
// than that, so a note doesn't call the route on every render.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SIGNED_URL_SECONDS = 3600
const BROWSER_CACHE_SECONDS = 3300

function refuse(status: 401 | 404 | 500) {
  return new NextResponse(null, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: NextRequest, props: { params: Promise<{ workspaceId: string; file: string }> }) {
  const { workspaceId, file } = await props.params
  // The same 404 for a bad path, an unknown workspace and a non-member, so
  // the route says nothing about which workspaces or files exist.
  if (!isWorkspaceId(workspaceId) || !isImageFileName(file)) return refuse(404)

  // Image paths end in .png and the like, which the proxy's matcher skips,
  // so this reads the session itself. getClaims() refreshes an expired
  // token (new cookies go out with this response) and checks it locally.
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const userId = claimsData?.claims?.sub
  if (!userId) return refuse(401)

  try {
    // The direct connection bypasses RLS, so this check is the guard. The
    // signing below runs as the user, so the storage read policy is a second one.
    const facts = await loadWorkspaceAccess(getDb(), userId, workspaceId)
    if (!canViewWorkspaceFiles(facts)) return refuse(404)

    const { data, error } = await supabase.storage
      .from(IMAGE_BUCKET)
      .createSignedUrl(imagePath(workspaceId, file), SIGNED_URL_SECONDS)
    if (error || !data?.signedUrl) return refuse(404)

    return NextResponse.redirect(data.signedUrl, {
      status: 302,
      // private: per user, never in a shared cache.
      headers: { 'Cache-Control': `private, max-age=${BROWSER_CACHE_SECONDS}` },
    })
  } catch (error) {
    console.error('[image route] failed', { workspaceId, error })
    return refuse(500)
  }
}

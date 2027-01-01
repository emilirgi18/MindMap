import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import { realtimeTokenForCurrentUser } from '@/server/services/realtime'

// The token a page's live-editing channels join with (ADR-008):
// GET /api/realtime/token?notes=<id>,<id>, at most 5. It answers
// { token, expiresAt } with no-store; 401 signed out, 404 for notes the user
// can't see, 400 for a bad list. The token is never logged.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  return toRouteResponse(() => realtimeTokenForCurrentUser(request.nextUrl.searchParams.get('notes')), '[realtime]')
}

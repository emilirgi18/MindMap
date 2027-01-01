import { toNextJsHandler } from 'better-auth/next-js'
import { getAuth } from '@/server/auth/betterAuth'

// Better Auth's endpoints: the Google sign-in and its callback, the session,
// sign-out. The instance is made on the first request, so a build needs none
// of its variables.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export const { GET, POST } = toNextJsHandler((request: Request) => getAuth().handler(request))

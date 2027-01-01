import { createAuthClient } from 'better-auth/react'

// The browser's side of Better Auth: starting the Google sign-in. It talks to
// /api/auth on the page's own origin.
export const authClient = createAuthClient()

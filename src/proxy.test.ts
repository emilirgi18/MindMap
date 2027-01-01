import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { proxy } from './proxy'

const request = (path: string, cookie?: string) =>
  new NextRequest(new URL(path, 'http://localhost:3000'), { headers: cookie ? { cookie } : {} })
const passes = (response: Response) => response.headers.get('x-middleware-next') === '1'

describe('proxy', () => {
  it('sends a visitor with no session cookie to sign in, remembering where they were going', () => {
    for (const path of ['/', '/workspace/abc', '/admin/users', '/invite/7f9c']) {
      const response = proxy(request(path))
      expect(response.status).toBe(307)
      const location = new URL(response.headers.get('location')!)
      expect([location.pathname, location.searchParams.get('next')]).toEqual(['/login', path])
    }
  })

  it('lets a visitor with a session cookie through, leaving the session itself to the page', () => {
    for (const cookie of ['better-auth.session_token=anything', '__Secure-better-auth.session_token=anything']) {
      expect(passes(proxy(request('/workspace/abc', cookie)))).toBe(true)
    }
  })

  it('leaves sign-in, the pending page and the API to check for themselves', () => {
    for (const path of ['/login', '/login?next=/x', '/pending', '/api/auth/callback/google', '/api/notes/n/doc']) {
      expect(passes(proxy(request(path)))).toBe(true)
    }
  })

  it('doesn’t take a lookalike path for a public one, or another cookie for the session', () => {
    expect(proxy(request('/loginx')).status).toBe(307)
    expect(proxy(request('/pendingx')).status).toBe(307)
    expect(proxy(request('/workspace/abc', 'sb-access-token=anything')).status).toBe(307)
  })
})

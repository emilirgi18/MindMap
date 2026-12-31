import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// The proxy's own wiring is what's under test: where refreshed session cookies
// and @supabase/ssr's no-cache headers end up. The Supabase client is a stub
// that refreshes (calls setAll) when asked to, the way the real one does when
// the access token has expired. It has no from(): the proxy must not query the
// database on every request.
type Stub = {
  user: { id: string } | null
  refresh?: { name: string; value: string; options: Record<string, unknown> }[]
}
let stub: Stub

const NO_CACHE = {
  'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0',
  Expires: '0',
  Pragma: 'no-cache',
}

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, { cookies }: { cookies: { setAll: Function } }) => ({
    auth: {
      getClaims: async () => {
        if (stub.refresh) await cookies.setAll(stub.refresh, NO_CACHE)
        return { data: stub.user ? { claims: { sub: stub.user.id } } : null, error: null }
      },
    },
  }),
}))

const { proxy } = await import('./proxy')

const request = (path: string) => new NextRequest(`http://localhost:3000${path}`)
const refreshed = [{ name: 'sb-test-auth-token', value: 'base64-new-session', options: { path: '/', maxAge: 34560000 } }]

beforeEach(() => {
  process.env.ADMIN_USER_ID = 'admin-id'
})

describe('proxy session handling', () => {
  it('passes a refreshed session and no-cache headers through on a normal page', async () => {
    stub = { user: { id: 'u1' }, refresh: refreshed }
    const res = await proxy(request('/workspace/w1'))
    expect(res.status).toBe(200)
    expect(res.cookies.get('sb-test-auth-token')?.value).toBe('base64-new-session')
    expect(res.headers.get('cache-control')).toBe(NO_CACHE['Cache-Control'])
    expect(res.headers.get('pragma')).toBe('no-cache')
  })

  it('keeps the refreshed session when the admin gate redirects home', async () => {
    stub = { user: { id: 'not-admin' }, refresh: refreshed }
    const res = await proxy(request('/admin/users'))
    expect(new URL(res.headers.get('location')!).pathname).toBe('/')
    expect(res.cookies.get('sb-test-auth-token')?.value).toBe('base64-new-session')
    expect(res.cookies.get('sb-test-auth-token')?.maxAge).toBe(34560000)
    expect(res.headers.get('cache-control')).toBe(NO_CACHE['Cache-Control'])
    expect(res.headers.get('expires')).toBe('0')
  })

  it('carries cookie removals with the redirect to /login when the session is gone', async () => {
    stub = { user: null, refresh: [{ name: 'sb-test-auth-token', value: '', options: { path: '/', maxAge: 0 } }] }
    const res = await proxy(request('/workspace/w1'))
    const location = new URL(res.headers.get('location')!)
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('next')).toBe('/workspace/w1')
    expect(res.cookies.get('sb-test-auth-token')?.maxAge).toBe(0)
  })

  it('adds nothing when no refresh happened', async () => {
    stub = { user: null }
    const res = await proxy(request('/workspace/w1'))
    expect(res.status).toBe(307)
    expect(res.cookies.getAll()).toEqual([])
    expect(res.headers.get('cache-control')).toBeNull()
  })

  it('leaves API routes to answer for themselves, with the session still refreshed', async () => {
    stub = { user: null, refresh: refreshed }
    const res = await proxy(request('/api/notes/n1/doc'))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(res.cookies.get('sb-test-auth-token')?.value).toBe('base64-new-session')
    stub = { user: { id: 'u1' } }
    expect((await proxy(request('/api/notes/n1/doc'))).headers.get('location')).toBeNull()
  })

  it('lets the admin into /admin and signed-in users reach their pages and invites', async () => {
    stub = { user: { id: 'admin-id' } }
    expect((await proxy(request('/admin/users'))).status).toBe(200)
    stub = { user: { id: 'u1' } }
    expect((await proxy(request('/workspace/w1'))).status).toBe(200)
    expect((await proxy(request('/invite/t1'))).status).toBe(200)
  })

  it('sends signed-out visitors of an invite to /login and back', async () => {
    stub = { user: null }
    const location = new URL((await proxy(request('/invite/t1'))).headers.get('location')!)
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('next')).toBe('/invite/t1')
  })
})

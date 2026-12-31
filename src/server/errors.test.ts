import { afterEach, describe, expect, it, vi } from 'vitest'
import { notFound, redirect } from 'next/navigation'
import { BadRequest, Conflict, Forbidden, NotFound, Unauthorized, logUnexpected, toActionResult, toRouteResponse } from './errors'

afterEach(() => {
  vi.restoreAllMocks()
})

const secret = 'duplicate key value (email)=(someone@example.com)'

describe('toActionResult', () => {
  it('answers { data } on success', async () => {
    expect(await toActionResult(async () => 42)).toEqual({ data: 42 })
    expect(await toActionResult(async () => undefined)).toEqual({ data: undefined })
  })

  it('answers our own errors with their message', async () => {
    expect(await toActionResult(async () => Promise.reject(new BadRequest('Title is too long.')))).toEqual({ error: 'Title is too long.' })
    for (const err of [new Unauthorized(), new Forbidden(), new NotFound(), new Conflict()]) {
      expect(await toActionResult(async () => Promise.reject(err))).toEqual({ error: err.message })
    }
  })

  it('answers anything else generically and never logs its message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const dbError = Object.assign(new Error(secret), { code: '23505' })
    expect(await toActionResult(async () => Promise.reject(dbError), '[auth]')).toEqual({ error: 'Something went wrong. Try again.' })
    expect(log).toHaveBeenCalledOnce()
    const logged = String(log.mock.calls[0][0])
    expect(logged).toMatch(/^\[auth\] unexpected Error 23505/)
    expect(logged).not.toContain('someone@example.com')
    expect(logged).toContain(' at ')
  })

  it('lets redirect() and notFound() through to Next', async () => {
    await expect(toActionResult(async () => redirect('/login'))).rejects.toThrow('NEXT_REDIRECT')
    await expect(toActionResult(async () => notFound())).rejects.toThrow()
  })
})

describe('toRouteResponse', () => {
  it('answers JSON that is never cached', async () => {
    const res = await toRouteResponse(async () => ({ revision: 3 }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ revision: 3 })
    expect(await (await toRouteResponse(async () => undefined)).json()).toBeNull()
  })

  it('maps our errors to status codes, and Forbidden to 404', async () => {
    const cases = [
      [new BadRequest(), 400],
      [new Unauthorized(), 401],
      [new Forbidden(), 404],
      [new NotFound(), 404],
      [new Conflict(), 409],
    ] as const
    for (const [err, status] of cases) {
      const res = await toRouteResponse(async () => Promise.reject(err))
      expect(res.status).toBe(status)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    const hidden = await toRouteResponse(async () => Promise.reject(new Forbidden()))
    expect(await hidden.json()).toEqual({ error: new NotFound().message })
  })

  it('answers 500 for anything else, without its message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await toRouteResponse(async () => Promise.reject(new Error(secret)))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('someone@example.com')
  })
})

describe('logUnexpected', () => {
  it('drops a message that spans lines', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    logUnexpected('[storage]', new Error(`first line\n${secret}\nthird`))
    expect(String(log.mock.calls[0][0])).not.toContain('someone@example.com')
  })

  it('copes with values that are not errors', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    logUnexpected('[realtime]', 'just a string')
    logUnexpected('[realtime]', null)
    expect(log.mock.calls.map((c) => c[0])).toEqual(['[realtime] unexpected string', '[realtime] unexpected object'])
  })
})

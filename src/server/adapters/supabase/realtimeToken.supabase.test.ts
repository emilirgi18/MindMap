import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { RENEW_BEFORE_MS } from '@/lib/collab/realtimeToken'
import { COLLAB_TOKEN_SECONDS, readRealtimeConfig, RealtimeConfigError, signCollabToken } from './realtimeToken.supabase'

const SECRET = 'a-jwt-secret-that-is-only-for-these-tests'
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

describe('signCollabToken', () => {
  const now = new Date('2027-01-01T12:00:00.000Z')
  const { token, expiresAt } = signCollabToken(
    { userId: 'u1', read: ['collab:a', 'collab:b'], write: ['collab:a', 'collab:elsewhere'] },
    { jwtSecret: SECRET },
    now,
  )
  const [header, payload, signature] = token.split('.')

  it('signs HS256 with the secret as plain text, as Supabase checks its own keys', () => {
    expect(decode(header)).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(signature).toBe(createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url'))
    expect(signature).not.toBe(createHmac('sha256', 'another-secret-entirely-for-the-test').update(`${header}.${payload}`).digest('base64url'))
  })

  it('carries the user, the authenticated role, a 10-minute life and the exact topics, writing only what it reads', () => {
    const iat = Math.floor(now.getTime() / 1000)
    expect(decode(payload)).toEqual({
      sub: 'u1',
      role: 'authenticated',
      aud: 'authenticated',
      iat,
      exp: iat + COLLAB_TOKEN_SECONDS,
      collab: { read: ['collab:a', 'collab:b'], write: ['collab:a'] },
    })
    expect(COLLAB_TOKEN_SECONDS).toBe(600)
    expect(expiresAt).toBe((iat + 600) * 1000)
  })

  it('lives long enough for the browser to renew it in time, and no longer (S-DL-2)', () => {
    const life = COLLAB_TOKEN_SECONDS * 1000
    // Someone who loses access keeps a token this long at most: it can't be revoked.
    expect(life).toBeLessThanOrEqual(10 * 60 * 1000)
    // The browser renews with room for four 25-second heartbeats to retry first...
    expect(RENEW_BEFORE_MS).toBeGreaterThanOrEqual(4 * 25_000)
    // ...and uses most of each token, so a page asks at most every 5 minutes.
    expect(life - RENEW_BEFORE_MS).toBeGreaterThanOrEqual(5 * 60 * 1000)
  })
})

describe('readRealtimeConfig', () => {
  it('reads the secret, trimmed', () => {
    expect(readRealtimeConfig({ SUPABASE_JWT_SECRET: `  ${SECRET} ` })).toEqual({ jwtSecret: SECRET })
  })

  it('names what is wrong, never the value, in an error whose name alone says so', () => {
    for (const [env, message] of [
      [{}, '[realtime] missing SUPABASE_JWT_SECRET'],
      [{ SUPABASE_JWT_SECRET: '   ' }, '[realtime] missing SUPABASE_JWT_SECRET'],
      [{ SUPABASE_JWT_SECRET: 'short-secret-value' }, '[realtime] SUPABASE_JWT_SECRET must be at least 32 characters'],
    ] as const) {
      let thrown: unknown
      try {
        readRealtimeConfig(env)
      } catch (err) {
        thrown = err
      }
      expect(thrown).toBeInstanceOf(RealtimeConfigError)
      expect((thrown as Error).name).toBe('RealtimeConfigError')
      expect((thrown as Error).message).toBe(message)
    }
  })
})

import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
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

  it('carries the user, the authenticated role, an hour’s life and the exact topics, writing only what it reads', () => {
    const iat = Math.floor(now.getTime() / 1000)
    expect(decode(payload)).toEqual({
      sub: 'u1',
      role: 'authenticated',
      aud: 'authenticated',
      iat,
      exp: iat + COLLAB_TOKEN_SECONDS,
      collab: { read: ['collab:a', 'collab:b'], write: ['collab:a'] },
    })
    expect(COLLAB_TOKEN_SECONDS).toBe(3600)
    expect(expiresAt).toBe((iat + 3600) * 1000)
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

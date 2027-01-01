import type { Kysely } from 'kysely'
import { describe, expect, it, vi } from 'vitest'
import type { Database } from '@/server/db'
import { readAuthConfig } from './betterAuth'

const SECRET = 'a-secret-of-at-least-thirty-two-characters'
const env = (overrides: Record<string, string | undefined> = {}) =>
  ({
    BETTER_AUTH_SECRET: ` ${SECRET} `,
    BETTER_AUTH_URL: 'http://localhost:3000\n',
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    ...overrides,
  }) as unknown as NodeJS.ProcessEnv

describe('readAuthConfig', () => {
  const db = {} as Kysely<Database>

  it('reads the four variables, trimmed, and the database', () => {
    const getDb = vi.fn(() => db)
    expect(readAuthConfig(env(), getDb)).toEqual({
      db,
      secret: SECRET,
      baseURL: 'http://localhost:3000',
      google: { clientId: 'client-id', clientSecret: 'client-secret' },
    })
    expect(getDb).toHaveBeenCalledOnce()
  })

  it('names every missing variable, and never a value', () => {
    const read = () => readAuthConfig(env({ BETTER_AUTH_URL: '  ', GOOGLE_CLIENT_SECRET: undefined }), () => db)
    expect(read).toThrow('[auth] missing BETTER_AUTH_URL, GOOGLE_CLIENT_SECRET')
    expect(read).not.toThrow(SECRET)
  })

  it('refuses a short secret without printing it', () => {
    const read = () => readAuthConfig(env({ BETTER_AUTH_SECRET: 'short-secret' }), () => db)
    expect(read).toThrow('[auth] BETTER_AUTH_SECRET must be at least 32 characters')
    expect(read).not.toThrow('short-secret')
  })
})

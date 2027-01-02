import type { Kysely } from 'kysely'
import { describe, expect, it, vi } from 'vitest'
import type { Database } from '@/server/db'
import { checkUserUpdate, IMAGE_URL_MAX, readAuthConfig } from './betterAuth'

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

describe('checkUserUpdate (S-DL-3)', () => {
  const at = new Date('2027-01-02T12:00:00.000Z')

  it('passes Better Auth’s own updates as they are', () => {
    expect(checkUserUpdate({ emailVerified: true, updatedAt: at })).toEqual({ data: { emailVerified: true, updatedAt: at } })
    // update-user sends the fields it wasn't given as undefined.
    expect(checkUserUpdate({ name: undefined, image: undefined, updatedAt: at })).toEqual({ data: { name: undefined, image: undefined, updatedAt: at } })
  })

  it('stores a name trimmed, up to 80 characters', () => {
    expect(checkUserUpdate({ name: '  Ola Nordmann  ' }).data.name).toBe('Ola Nordmann')
    expect(checkUserUpdate({ name: 'n'.repeat(80) }).data.name).toBe('n'.repeat(80))
  })

  it('refuses a name that is too long, empty, not text, or holds control characters', () => {
    for (const name of ['n'.repeat(81), '', '   ', 42, { first: 'Ola' }, ['Ola'], null, 'Ola\u0000Nordmann', 'Ola\nNordmann']) {
      expect(() => checkUserUpdate({ name })).toThrow('A name is 1 to 80 characters.')
    }
  })

  it('takes a picture only as an https address, or none', () => {
    expect(checkUserUpdate({ image: 'https://lh3.googleusercontent.com/a/photo' }).data.image).toBe('https://lh3.googleusercontent.com/a/photo')
    expect(checkUserUpdate({ image: null }).data.image).toBeNull()
    const long = `https://img.example/${'p'.repeat(IMAGE_URL_MAX)}`
    for (const image of ['http://img.example/p.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '/api/images/x', long, 42]) {
      expect(() => checkUserUpdate({ image })).toThrow('A picture is an https address.')
    }
  })
})

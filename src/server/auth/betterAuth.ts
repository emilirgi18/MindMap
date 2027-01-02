import 'server-only'
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { APIError } from 'better-auth/api'
import { nextCookies } from 'better-auth/next-js'
import type { Kysely } from 'kysely'
import { parseName, PERSON_NAME_MAX } from '@/lib/data/names'
import { dialectOf, getDb, type Database } from '@/server/db'
import { newId } from '@/server/db/values'
import { logUnexpected } from '@/server/errors'
import { createPersonalWorkspace } from '@/server/services/workspaces'

// The one Better Auth instance (staff file, ADR-008). Only /api/auth, the
// AuthPort adapter, the proxy's cookie check and the sign-in and sign-out UI
// use it. It stores its users in `profiles` and its sessions, accounts and
// verifications in the tables 0002_expand made, through our own Kysely.

/** What an instance needs. `readAuthConfig` fills it from the environment. */
export interface AuthConfig {
  readonly db: Kysely<Database>
  /** BETTER_AUTH_SECRET: signs the session cookies. At least 32 characters. */
  readonly secret: string
  /** BETTER_AUTH_URL: the site's own origin, such as http://localhost:3000. */
  readonly baseURL: string
  readonly google: { readonly clientId: string; readonly clientSecret: string }
  /** Extra plugins, for tests only. */
  readonly plugins?: readonly BetterAuthPlugin[]
}

/** How long a session's copy in its cookie stays good before Better Auth reads the database again (5 minutes). */
export const SESSION_CACHE_SECONDS = 300

/**
 * Better Auth's messages go to the log with our tag. An error among the
 * arguments is logged by name, code and stack only, as every unexpected
 * error is (staff file: never a database message in the logs).
 */
function log(level: 'debug' | 'info' | 'warn' | 'error', message: string, ...args: unknown[]): void {
  if (level !== 'warn' && level !== 'error') return
  console.error(`[auth] ${level}: ${message}`)
  for (const arg of args) if (arg instanceof Error) logUnexpected('[auth]', arg)
}

/** The longest profile picture address a user may set. The app doesn't show it today. */
export const IMAGE_URL_MAX = 2048

const refuse = (message: string) => APIError.fromStatus('BAD_REQUEST', { message })

/**
 * Checks a change to a user before Better Auth writes it (S-DL-3, DL-T34).
 * Better Auth's own /api/auth/update-user takes any JSON for `name` and
 * `image`, and co-members see the name. A name must be 1 to PERSON_NAME_MAX
 * characters with no control characters, and it is stored trimmed. An image
 * must be an https address of at most IMAGE_URL_MAX characters, or null.
 * Fields the change doesn't touch (Better Auth's own updates, such as
 * `emailVerified`) pass as they are.
 */
export function checkUserUpdate(data: Record<string, unknown>): { data: Record<string, unknown> } {
  const checked = { ...data }
  if (data.name !== undefined) {
    const name = parseName(data.name, PERSON_NAME_MAX)
    if (name === null) throw refuse(`A name is 1 to ${PERSON_NAME_MAX} characters.`)
    checked.name = name
  }
  if (data.image !== undefined && data.image !== null) {
    const ok = typeof data.image === 'string' && data.image.length <= IMAGE_URL_MAX && /^https:\/\//i.test(data.image)
    if (!ok) throw refuse('A picture is an https address.')
  }
  return { data: checked }
}

export function authOptions(config: AuthConfig) {
  const { db } = config
  return {
    database: { db, type: dialectOf(db) },
    secret: config.secret,
    baseURL: config.baseURL,
    trustedOrigins: [config.baseURL],
    telemetry: { enabled: false },
    logger: { level: 'warn', log },
    emailAndPassword: { enabled: false },
    socialProviders: { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret } },
    user: {
      modelName: 'profiles',
      fields: { name: 'full_name', emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
      additionalFields: {
        // Only the site admin's approval and invite redemption set it (spec §4).
        approved: { type: 'boolean', required: true, defaultValue: false, input: false },
      },
    },
    session: {
      fields: { expiresAt: 'expires_at', ipAddress: 'ip_address', userAgent: 'user_agent', userId: 'user_id', createdAt: 'created_at', updatedAt: 'updated_at' },
      cookieCache: { enabled: true, maxAge: SESSION_CACHE_SECONDS },
    },
    account: {
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      // A returning user is matched by their Google account, never by email (spec §5, DL-T2).
      accountLinking: { disableImplicitLinking: true },
    },
    verification: {
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    advanced: {
      database: { generateId: () => newId() },
      // Better Auth skips its origin and callback checks when NODE_ENV is
      // 'test' or TEST is set. Saying so here keeps them on everywhere.
      disableOriginCheck: false,
    },
    databaseHooks: {
      user: {
        update: {
          before: async (data) => checkUserUpdate(data),
        },
        create: {
          // Runs once Better Auth's own transaction has committed (DL-T2). A
          // failure doesn't undo the sign-up: the home page makes the
          // workspace when it's missing.
          after: async (user) => {
            try {
              await createPersonalWorkspace(db, user.id)
            } catch (err) {
              logUnexpected('[auth]', err)
            }
          },
        },
      },
    },
    plugins: [...(config.plugins ?? []), nextCookies()],
  } satisfies BetterAuthOptions
}

export function createAuth(config: AuthConfig) {
  return betterAuth(authOptions(config))
}

export type Auth = ReturnType<typeof createAuth>

/** The instance's settings from the environment. Throws, naming only the missing variables. */
export function readAuthConfig(env: NodeJS.ProcessEnv = process.env, db: () => Kysely<Database> = getDb): AuthConfig {
  const names = ['BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] as const
  const missing = names.filter((name) => !env[name]?.trim())
  if (missing.length > 0) throw new Error(`[auth] missing ${missing.join(', ')}`)
  const secret = env.BETTER_AUTH_SECRET!.trim()
  if (secret.length < 32) throw new Error('[auth] BETTER_AUTH_SECRET must be at least 32 characters')
  return {
    db: db(),
    secret,
    baseURL: env.BETTER_AUTH_URL!.trim(),
    google: { clientId: env.GOOGLE_CLIENT_ID!.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET!.trim() },
  }
}

// One instance per server process, made on first use so a build needs none
// of the variables. Kept on globalThis, like the database, for hot reloads.
const holder = globalThis as unknown as { __mindmapAuth?: Auth }

export function getAuth(): Auth {
  if (!holder.__mindmapAuth) holder.__mindmapAuth = createAuth(readAuthConfig())
  return holder.__mindmapAuth
}

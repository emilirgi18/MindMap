// Fills a local SQLite file with fixtures (src/server/db/seedLocal.ts), so
// the app can run with no Supabase:
//
//   DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local
//   DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local -- --reset
//   DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local -- --sessions
//
// --sessions signs each seeded user in (src/server/db/seedSessions.ts) and
// prints their session cookies, for opening the app in the browser pane
// without Google. It needs BETTER_AUTH_SECRET, the one the dev server uses.
// On a file that is already seeded it only adds the sessions.
//
// --reset deletes the file first. It refuses anything but a SQLite file
// under .local/ (git-ignored), whatever .env.local says, so it can never
// write to the live database. Variables given on the command line win over
// .env.local. When ADMIN_USER_ID is set, the seeded site admin gets that id,
// so /admin works locally with the same setting.
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, readDbConfig } from '../src/server/db/index.ts'
import { migrateToLatest } from '../src/server/db/migrator.ts'
import { seedLocal, seedTarget } from '../src/server/db/seedLocal.ts'
import { DEV_SESSION_DAYS, seedSessions } from '../src/server/db/seedSessions.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function fail(message: string): never {
  console.error(`[seed:local] ${message}`)
  process.exit(1)
}

const { values: args } = parseArgs({
  options: { reset: { type: 'boolean', default: false }, sessions: { type: 'boolean', default: false } },
})

// Checked before anything is written. Never printed.
const secret = process.env.BETTER_AUTH_SECRET?.trim() ?? ''
if (args.sessions && secret.length < 32) fail('--sessions needs BETTER_AUTH_SECRET (at least 32 characters), the one the dev server signs cookies with.')

let target: string
try {
  target = seedTarget(readDbConfig(), ROOT, process.cwd())
} catch (error) {
  fail((error as Error).message)
}
const shown = path.relative(ROOT, target)

if (args.reset) {
  for (const suffix of ['', '-wal', '-shm']) await rm(`${target}${suffix}`, { force: true })
  console.log(`[seed:local] Deleted ${shown}.`)
}
await mkdir(path.dirname(target), { recursive: true })

const db = createDb({ dialect: 'sqlite', url: target })
try {
  await migrateToLatest(db)
  const seeded = await db.selectFrom('profiles').select('id').limit(1).executeTakeFirst()
  if (!(args.sessions && seeded)) {
    const adminUserId = process.env.ADMIN_USER_ID?.trim() || undefined
    const { users, counts } = await seedLocal(db, { adminUserId })
    console.log(`[seed:local] Seeded ${shown}:`)
    for (const u of users) console.log(`  ${u.email.padEnd(26)} ${u.name}${u.approved ? '' : ' (not approved)'}`)
    console.log(
      `  ${Object.entries(counts)
        .map(([name, n]) => `${n} ${name}`)
        .join(', ')}`,
    )
    const siteAdmin = users.find((u) => u.key === 'siteAdmin')
    if (adminUserId) console.log('[seed:local] The site admin has the id in ADMIN_USER_ID.')
    else console.log(`[seed:local] ADMIN_USER_ID is not set. To open /admin locally as the site admin, set ADMIN_USER_ID=${siteAdmin?.id}.`)
  }
  if (args.sessions) {
    const sessions = await seedSessions(db, secret)
    console.log(`[seed:local] Sessions for ${DEV_SESSION_DAYS} days. To be one of these users in a browser on localhost, run in its console:`)
    for (const s of sessions) console.log(`  ${s.email.padEnd(26)} document.cookie = '${s.cookie}; path=/'`)
  }
} catch (error) {
  const message = (error as Error).message
  fail(message.includes('already has profiles') ? `${message} Add -- --reset to start over.` : message)
} finally {
  await db.destroy()
}

// Fills a local SQLite file with fixtures (src/server/db/seedLocal.ts), so
// the app can run with no Supabase:
//
//   DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local
//   DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local -- --reset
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

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function fail(message: string): never {
  console.error(`[seed:local] ${message}`)
  process.exit(1)
}

const { values: args } = parseArgs({ options: { reset: { type: 'boolean', default: false } } })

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
} catch (error) {
  const message = (error as Error).message
  fail(message.includes('already has profiles') ? `${message} Add -- --reset to start over.` : message)
} finally {
  await db.destroy()
}

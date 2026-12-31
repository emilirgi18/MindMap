// Counts objects in the `workspaces` storage bucket whose top-level folder
// names no workspace row: images left behind by deletes that ran before
// deleteWorkspace removed them, or by deletes outside the app. READ-ONLY:
// one `begin read only` transaction, rolled back. It prints counts only,
// never object names, workspace ids or the connection string.
//
//   node --env-file=/path/to/.env.local scripts/count-orphaned-images.mjs
//
// Needs DATABASE_URL (and DATABASE_CA_CERT for a verified connection), as
// the app's own database connection does (src/server/db/index.ts).

import pg from 'pg'

const url = process.env.DATABASE_URL?.trim()
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}

// The same TLS setup as the app: node-postgres treats sslmode=require as full
// verification, which fails against Supabase's CA unless it is given.
const parsed = new URL(url)
parsed.searchParams.delete('sslmode')
const local = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
const ca = process.env.DATABASE_CA_CERT?.trim()
const ssl = ca ? { ca, rejectUnauthorized: true } : local ? false : { rejectUnauthorized: false }

const COUNTS = `
  with objs as (
    select lower(split_part(o.name, '/', 1)) as prefix,
           position('/' in o.name) > 0 as in_folder,
           split_part(o.name, '/', 2) = 'images' as in_images,
           coalesce((o.metadata ->> 'size')::bigint, 0) as bytes
      from storage.objects o
     where o.bucket_id = 'workspaces'
  ),
  tagged as (
    select objs.*,
           exists (select 1 from public.workspaces w where w.id::text = objs.prefix) as has_row
      from objs
  )
  select count(*)::int                                                          as objects,
         count(*) filter (where not in_folder)::int                             as root_objects,
         count(distinct prefix) filter (where in_folder)::int                   as prefixes,
         count(distinct prefix) filter (where in_folder and has_row)::int       as live_prefixes,
         count(*) filter (where in_folder and has_row)::int                     as live_objects,
         count(distinct prefix) filter (where in_folder and not has_row)::int   as orphan_prefixes,
         count(*) filter (where in_folder and not has_row)::int                 as orphan_objects,
         count(*) filter (where in_folder and not has_row and in_images)::int   as orphan_objects_in_images,
         coalesce(sum(bytes) filter (where in_folder and not has_row), 0)::bigint as orphan_bytes
    from tagged
`

const client = new pg.Client({ connectionString: parsed.toString(), ssl })
try {
  await client.connect()
  await client.query('begin read only')
  await client.query(`set local statement_timeout = '15s'`)
  const { rows } = await client.query(COUNTS)
  await client.query('rollback')
  for (const [key, value] of Object.entries(rows[0])) console.log(`${key}: ${value}`)
} catch (error) {
  // The message only: a connection error object can carry the connection settings.
  console.error('count failed:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await client.end().catch(() => {})
}

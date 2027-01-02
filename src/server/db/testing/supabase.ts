import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Kysely } from 'kysely'

// A stand-in for the live Supabase database, on PGlite: just enough of
// Supabase's roles and its auth, storage and realtime schemas for the old
// Supabase migrations (supabase/migrations/2024010100000{0-14}) to replay,
// and for the data-layer steps and the reverse switch to run against them.
// It checks the SQL and the catalog it leaves, not Supabase's own behaviour:
// Realtime and Storage are out of its reach. Row-level security does run as
// `authenticated` (the access check, DL-T30), but with this stub's auth.uid(),
// not Supabase's. The browser roles get no use of the auth schema: the notes
// policies call auth.uid() only inside security-definer functions.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

const STUB = String.raw`
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
grant usage on schema public to anon, authenticated, service_role;
-- What Supabase grants on every new object in public.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}',
  email_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
-- The columns the export (DL-T29) and the account import (DL-T30) read.
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  provider_id text not null,
  identity_data jsonb not null,
  created_at timestamptz default now(),
  unique (provider_id, provider)
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;

create schema realtime;
create table realtime.messages (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean default false,
  inserted_at timestamp not null default now()
);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$
  select nullif(current_setting('realtime.topic', true), '')::text
$$;
create publication supabase_realtime;

create schema supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
`

/** The old Supabase migrations, 000000 to 000014, in order. */
export async function oldSupabaseMigrations(): Promise<string[]> {
  const dir = path.join(ROOT, 'supabase/migrations')
  const files = (await readdir(dir)).filter((f) => /^2024010100000\d_|^2024010100001[0-4]_/.test(f)).sort()
  return Promise.all(files.map((f) => readFile(path.join(dir, f), 'utf8')))
}

export interface SupabaseReplay {
  /** Runs SQL as the superuser, several statements at once. */
  exec(sql: string): Promise<void>
  query<R>(sql: string, params?: unknown[]): Promise<R[]>
  readonly db: Kysely<any>
  readonly root: string
  close(): Promise<void>
}

/** A PGlite database in the state live was in before the data layer: the stub plus the old migrations. */
export async function openSupabaseReplay(): Promise<SupabaseReplay> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
  const { PGliteDialect } = await import('kysely-pglite-dialect')
  const pg = await PGlite.create({ extensions: { pg_trgm } })
  const db = new Kysely<any>({ dialect: new PGliteDialect(pg) })
  const replay: SupabaseReplay = {
    exec: async (sql) => {
      await pg.exec(sql)
    },
    query: async <R>(sql: string, params?: unknown[]) => (await pg.query<R>(sql, params)).rows,
    db,
    root: ROOT,
    close: () => db.destroy(),
  }
  try {
    await replay.exec(STUB)
    for (const sql of await oldSupabaseMigrations()) await replay.exec(sql)
  } catch (err) {
    await replay.close()
    throw err
  }
  return replay
}

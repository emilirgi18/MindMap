-- data-layer (ADR-008), expand, Supabase part. Additive: the old app keeps
-- working.
--
-- Runs only through `npm run db:migrate -- --apply --with-supabase`, right
-- after the Kysely migration 0002_expand and in the same transaction, which
-- also records this file in supabase_migrations.schema_migrations. Never with
-- `supabase db push`: 0002_expand creates the tables this file locks down.
-- No BEGIN or COMMIT here, for that reason.
--
-- 1. Better Auth's tables are closed to the browser roles. Supabase grants
--    every new public table to anon and authenticated by default, which would
--    put the session table on the REST API.
-- 2. Tables created from now on get no grants for those roles.
-- 3. profiles.id no longer has to be a Supabase Auth user: Better Auth
--    creates profiles from now on.
-- 4. Realtime: the channel policies the new app's server-signed token uses.
--    Permissive, so they add to the old ones. A token's collab claim lists
--    the exact topics, so the policies read no app tables.
-- 5. Profiles take email_verified and image from Supabase Auth. The switch
--    does it again for anyone who signs up in between.

alter table public."session" enable row level security;
alter table public.account enable row level security;
alter table public.verification enable row level security;
revoke all on table public."session", public.account, public.verification from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

alter table public.profiles drop constraint if exists profiles_id_fkey;

drop policy if exists "collab: claim receive" on realtime.messages;
create policy "collab: claim receive"
  on realtime.messages for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() in (select jsonb_array_elements_text(auth.jwt() -> 'collab' -> 'read'))
  );

drop policy if exists "collab: claim send" on realtime.messages;
create policy "collab: claim send"
  on realtime.messages for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and realtime.topic() in (select jsonb_array_elements_text(auth.jwt() -> 'collab' -> 'write'))
  );

update public.profiles p
set email_verified = p.email_verified or u.email_confirmed_at is not null,
    image = coalesce(p.image, u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture')
from auth.users u
where u.id = p.id
  and ((not p.email_verified and u.email_confirmed_at is not null) or p.image is null);

-- data-layer (ADR-008): the reverse of the switch, for a rollback after the
-- cut-over (spec §10). It puts the database back in the expanded state the
-- old app ran on: the old role and type names, dm_only from restricted, and
-- the policies, functions, triggers and grants of 20240101000000-000014.
-- The expand stays (new tables, columns, claim policies, default privileges).
--
-- Run it, with the user's go-ahead, after reverting the merge:
--   npm run db:migrate -- --reverse-switch
-- That runs it as one transaction. Pasted into the SQL editor it is one
-- transaction too (a single query string), so it has no BEGIN or COMMIT.
-- It also forgets 0003_switch and 20240101000016, so the switch can run
-- again later. A second run changes nothing.
--
-- The definitions are live's, read from pg_get_functiondef, pg_get_triggerdef
-- and pg_policies on 2026-12-31, and rehearsed on PGlite against a replay of
-- the Supabase migrations (src/server/db/migrateOps.contract.test.ts).
--
-- It refuses, changing nothing, when the old rules can't hold the data: a
-- viewer, a workspace with several admins, a pending viewer invite, or no
-- dm_only column (the clean-up ran). The refusal lists them by id.
-- Known limit: someone who first signed in after the cut-over has a profile
-- but no Supabase Auth user, so the old app can't sign them in.

do $guard$
declare
  problems text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'notes' and column_name = 'dm_only'
  ) then
    raise exception 'reverse switch refused: notes.dm_only is gone, so the clean-up has run and the old app cannot come back';
  end if;
  select string_agg(item, '; ' order by item) into problems
  from (
    select format('viewer %s in workspace %s', m.user_id, m.workspace_id) as item
    from public.workspace_members m where m.role = 'viewer'
    union all
    select format('workspace %s has %s admins', m.workspace_id, count(*))
    from public.workspace_members m where m.role = 'admin'
    group by m.workspace_id having count(*) > 1
    union all
    select format('pending viewer invite %s in workspace %s', i.id, i.workspace_id)
    from public.invites i where i.role = 'viewer' and i.used_at is null and i.expires_at > now()
  ) found;
  if problems is not null then
    raise exception 'reverse switch refused: the old rules have no viewer and one DM per workspace. Change these, then run it again: %', problems;
  end if;
end
$guard$;

-- The values, before any trigger is back: the type trigger would refuse the
-- rename, and the updated_at trigger would stamp every note.
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'dm', 'player', 'admin', 'editor', 'viewer'));
alter table public.workspaces drop constraint if exists workspaces_type_check;
alter table public.workspaces add constraint workspaces_type_check
  check (type in ('personal', 'campaign', 'shared'));
update public.workspace_members set role = 'dm' where role = 'admin';
update public.workspace_members set role = 'player' where role = 'editor';
update public.workspaces set type = 'campaign' where type = 'shared';
update public.notes set dm_only = restricted where dm_only <> restricted;

-- The 13 functions.
CREATE OR REPLACE FUNCTION public.can_access_collab_topic(p_topic text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_note_id text := substr(p_topic, length('collab:') + 1);
begin
  if p_topic not like 'collab:%'
     or v_note_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  return exists (
    select 1
    from public.notes n
    where n.id = v_note_id::uuid
      and n.deleted_at is null
      and public.is_approved()
      and public.is_workspace_member(n.workspace_id)
      and (not n.dm_only or public.workspace_role(n.workspace_id) in ('owner', 'dm'))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_campaign_workspace(p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_workspace_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.is_approved() then
    raise exception 'Account not approved';
  end if;
  if p_name is null or trim(p_name) = '' then
    raise exception 'Workspace name cannot be empty';
  end if;

  insert into public.workspaces (owner_id, type, name)
  values (auth.uid(), 'campaign', trim(p_name))
  returning id into v_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, auth.uid(), 'owner');

  return v_workspace_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_single_dm()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.role = 'dm' then
    update public.workspace_members
    set role = 'player'
    where workspace_id = new.workspace_id
      and role = 'dm'
      and user_id <> new.user_id;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_invite(p_token uuid)
 RETURNS TABLE(workspace_id uuid, expires_at timestamp with time zone, used_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.workspace_id, i.expires_at, i.used_at
  from public.invites i
  where i.token = p_token
    and auth.uid() is not null;
$function$;

CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if current_user in ('anon', 'authenticated')
     and (new.approved is distinct from old.approved
          or new.email is distinct from old.email) then
    raise exception 'profiles.approved and profiles.email cannot be changed by users';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_workspace_id uuid;
  v_full_name    text;
begin
  -- Prefer full_name from OAuth metadata, fall back to email prefix
  v_full_name := coalesce(
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    split_part(new.email, '@', 1)
  );

  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, v_full_name);

  insert into public.workspaces (owner_id, type, name)
  values (new.id, 'personal', 'My Notes')
  returning id into v_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, new.id, 'owner');

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.handle_profile_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.workspaces
  where owner_id = old.id
    and type = 'personal';

  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.is_approved()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select approved from public.profiles where id = auth.uid()),
    false
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_workspace_member(p_workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id
      and user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.prevent_workspace_type_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.type <> old.type then
    raise exception 'workspace.type is immutable';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.redeem_invite(p_token uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_invite    public.invites%rowtype;
  v_ws_type   text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  -- Lock the invite row to prevent double-redemption under concurrent requests
  select * into v_invite
  from public.invites
  where token    = p_token
    and used_at  is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Invalid or expired invite token';
  end if;

  select type into v_ws_type
  from public.workspaces
  where id = v_invite.workspace_id;

  if v_ws_type <> 'campaign' then
    raise exception 'Invite target is not a campaign workspace';
  end if;

  -- An explicit invite is sufficient approval
  update public.profiles
  set approved = true
  where id = auth.uid()
    and not approved;

  -- Add user as player; silently ignore if already a member
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_invite.workspace_id, auth.uid(), 'player')
  on conflict (workspace_id, user_id) do nothing;

  update public.invites
  set used_at = now()
  where id = v_invite.id;

  return v_invite.workspace_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_role(p_workspace_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select role
  from public.workspace_members
  where workspace_id = p_workspace_id
    and user_id = auth.uid();
$function$;

-- Who may call them, as on live: everyone, except these two.
grant execute on function
  public.create_campaign_workspace(text),
  public.enforce_single_dm(),
  public.guard_profile_privileged_columns(),
  public.handle_new_user(),
  public.handle_profile_delete(),
  public.is_approved(),
  public.is_workspace_member(uuid),
  public.prevent_workspace_type_change(),
  public.redeem_invite(uuid),
  public.set_updated_at(),
  public.workspace_role(uuid)
  to anon, authenticated, service_role;
revoke execute on function public.get_invite(uuid), public.can_access_collab_topic(text) from public, anon;
grant execute on function public.get_invite(uuid), public.can_access_collab_topic(text) to authenticated, service_role;

-- The 6 triggers.
drop trigger if exists on_auth_user_created on auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
drop trigger if exists notes_set_updated_at on public.notes;
CREATE TRIGGER notes_set_updated_at BEFORE UPDATE ON public.notes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
drop trigger if exists on_profile_deleted on public.profiles;
CREATE TRIGGER on_profile_deleted BEFORE DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.handle_profile_delete();
drop trigger if exists profiles_guard_privileged_columns on public.profiles;
CREATE TRIGGER profiles_guard_privileged_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privileged_columns();
drop trigger if exists workspace_members_single_dm on public.workspace_members;
CREATE TRIGGER workspace_members_single_dm BEFORE INSERT OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.enforce_single_dm();
drop trigger if exists workspaces_immutable_type on public.workspaces;
CREATE TRIGGER workspaces_immutable_type BEFORE UPDATE ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.prevent_workspace_type_change();

-- The 39 policies: the app tables' 33, Storage's 4 and the old collab pair.
drop policy if exists "folders: members delete" on public.folders;
create policy "folders: members delete"
  on public.folders as permissive for delete
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "folders: members insert" on public.folders;
create policy "folders: members insert"
  on public.folders as permissive for insert
  to public
  with check (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "folders: members select" on public.folders;
create policy "folders: members select"
  on public.folders as permissive for select
  to public
  using (is_approved() AND is_workspace_member(workspace_id) AND (deleted_at IS NULL));

drop policy if exists "folders: members update" on public.folders;
create policy "folders: members update"
  on public.folders as permissive for update
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "invites: owner/dm delete" on public.invites;
create policy "invites: owner/dm delete"
  on public.invites as permissive for delete
  to public
  using (is_approved() AND (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])));

drop policy if exists "invites: owner/dm insert" on public.invites;
create policy "invites: owner/dm insert"
  on public.invites as permissive for insert
  to public
  with check (is_approved() AND (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])) AND (created_by = auth.uid()) AND (expires_at <= (now() + '8 days'::interval)));

drop policy if exists "invites: owner/dm select" on public.invites;
create policy "invites: owner/dm select"
  on public.invites as permissive for select
  to public
  using (is_approved() AND (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])));

drop policy if exists "kanban_columns: member delete" on public.kanban_columns;
create policy "kanban_columns: member delete"
  on public.kanban_columns as permissive for delete
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "kanban_columns: member insert" on public.kanban_columns;
create policy "kanban_columns: member insert"
  on public.kanban_columns as permissive for insert
  to public
  with check (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "kanban_columns: member select" on public.kanban_columns;
create policy "kanban_columns: member select"
  on public.kanban_columns as permissive for select
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "kanban_columns: member update" on public.kanban_columns;
create policy "kanban_columns: member update"
  on public.kanban_columns as permissive for update
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "note_links: source note access delete" on public.note_links;
create policy "note_links: source note access delete"
  on public.note_links as permissive for delete
  to public
  using (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = note_links.source_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "note_links: source note access insert" on public.note_links;
create policy "note_links: source note access insert"
  on public.note_links as permissive for insert
  to public
  with check (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = note_links.source_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "note_links: source note access select" on public.note_links;
create policy "note_links: source note access select"
  on public.note_links as permissive for select
  to public
  using (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = note_links.source_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "notes: member delete" on public.notes;
create policy "notes: member delete"
  on public.notes as permissive for delete
  to public
  using (is_approved() AND is_workspace_member(workspace_id) AND ((NOT dm_only) OR (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text]))));

drop policy if exists "notes: member insert" on public.notes;
create policy "notes: member insert"
  on public.notes as permissive for insert
  to public
  with check (is_approved() AND is_workspace_member(workspace_id) AND ((NOT dm_only) OR (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text]))));

drop policy if exists "notes: member select" on public.notes;
create policy "notes: member select"
  on public.notes as permissive for select
  to public
  using (is_approved() AND is_workspace_member(workspace_id) AND (deleted_at IS NULL) AND ((NOT dm_only) OR (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text]))));

drop policy if exists "notes: member update" on public.notes;
create policy "notes: member update"
  on public.notes as permissive for update
  to public
  using (is_approved() AND is_workspace_member(workspace_id) AND ((NOT dm_only) OR (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text]))))
  with check (is_workspace_member(workspace_id) AND ((NOT dm_only) OR (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text]))));

drop policy if exists "profiles: co-member select" on public.profiles;
create policy "profiles: co-member select"
  on public.profiles as permissive for select
  to public
  using (is_approved() AND (EXISTS ( SELECT 1
   FROM (workspace_members m1
     JOIN workspace_members m2 ON ((m1.workspace_id = m2.workspace_id)))
  WHERE ((m1.user_id = auth.uid()) AND (m2.user_id = profiles.id)))));

drop policy if exists "profiles: own select" on public.profiles;
create policy "profiles: own select"
  on public.profiles as permissive for select
  to public
  using (id = auth.uid());

drop policy if exists "profiles: own update" on public.profiles;
create policy "profiles: own update"
  on public.profiles as permissive for update
  to public
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "tags: note access delete" on public.tags;
create policy "tags: note access delete"
  on public.tags as permissive for delete
  to public
  using (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = tags.note_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "tags: note access insert" on public.tags;
create policy "tags: note access insert"
  on public.tags as permissive for insert
  to public
  with check (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = tags.note_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "tags: note access select" on public.tags;
create policy "tags: note access select"
  on public.tags as permissive for select
  to public
  using (is_approved() AND (EXISTS ( SELECT 1
   FROM (notes n
     JOIN workspace_members wm ON ((wm.workspace_id = n.workspace_id)))
  WHERE ((n.id = tags.note_id) AND (wm.user_id = auth.uid()) AND ((NOT n.dm_only) OR (workspace_role(n.workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])))))));

drop policy if exists "workspace_members: leave or owner kick" on public.workspace_members;
create policy "workspace_members: leave or owner kick"
  on public.workspace_members as permissive for delete
  to public
  using (is_approved() AND ((user_id = auth.uid()) OR (workspace_role(workspace_id) = 'owner'::text)) AND (NOT ((user_id = auth.uid()) AND (workspace_role(workspace_id) = 'owner'::text))));

drop policy if exists "workspace_members: member select" on public.workspace_members;
create policy "workspace_members: member select"
  on public.workspace_members as permissive for select
  to public
  using (is_approved() AND is_workspace_member(workspace_id));

drop policy if exists "workspace_members: owner self-bootstrap" on public.workspace_members;
create policy "workspace_members: owner self-bootstrap"
  on public.workspace_members as permissive for insert
  to public
  with check (is_approved() AND (user_id = auth.uid()) AND (role = 'owner'::text) AND (( SELECT workspaces.owner_id
   FROM workspaces
  WHERE (workspaces.id = workspace_members.workspace_id)) = auth.uid()));

drop policy if exists "workspace_members: owner update role" on public.workspace_members;
create policy "workspace_members: owner update role"
  on public.workspace_members as permissive for update
  to public
  using (is_approved() AND (workspace_role(workspace_id) = 'owner'::text))
  with check (NOT ((user_id = ( SELECT workspaces.owner_id
   FROM workspaces
  WHERE (workspaces.id = workspace_members.workspace_id))) AND (role <> 'owner'::text)));

drop policy if exists "workspace_members: owner/dm insert" on public.workspace_members;
create policy "workspace_members: owner/dm insert"
  on public.workspace_members as permissive for insert
  to public
  with check (is_approved() AND (( SELECT workspaces.type
   FROM workspaces
  WHERE (workspaces.id = workspace_members.workspace_id)) = 'campaign'::text) AND (workspace_role(workspace_id) = ANY (ARRAY['owner'::text, 'dm'::text])));

drop policy if exists "workspaces: approved create campaign" on public.workspaces;
create policy "workspaces: approved create campaign"
  on public.workspaces as permissive for insert
  to public
  with check (is_approved() AND (auth.uid() = owner_id) AND (type = 'campaign'::text));

drop policy if exists "workspaces: member select" on public.workspaces;
create policy "workspaces: member select"
  on public.workspaces as permissive for select
  to public
  using (is_approved() AND is_workspace_member(id));

drop policy if exists "workspaces: owner delete campaign" on public.workspaces;
create policy "workspaces: owner delete campaign"
  on public.workspaces as permissive for delete
  to public
  using (is_approved() AND (owner_id = auth.uid()) AND (type = 'campaign'::text));

drop policy if exists "workspaces: owner update" on public.workspaces;
create policy "workspaces: owner update"
  on public.workspaces as permissive for update
  to public
  using (is_approved() AND (owner_id = auth.uid()))
  with check (owner_id = auth.uid());

drop policy if exists "collab: note access receive" on realtime.messages;
create policy "collab: note access receive"
  on realtime.messages as permissive for select
  to authenticated
  using ((extension = 'broadcast'::text) AND can_access_collab_topic(realtime.topic()));

drop policy if exists "collab: note access send" on realtime.messages;
create policy "collab: note access send"
  on realtime.messages as permissive for insert
  to authenticated
  with check ((extension = 'broadcast'::text) AND can_access_collab_topic(realtime.topic()));

drop policy if exists "storage workspaces: member read" on storage.objects;
create policy "storage workspaces: member read"
  on storage.objects as permissive for select
  to public
  using ((bucket_id = 'workspaces'::text) AND is_approved() AND is_workspace_member(((storage.foldername(name))[1])::uuid));

drop policy if exists "storage workspaces: member update" on storage.objects;
create policy "storage workspaces: member update"
  on storage.objects as permissive for update
  to public
  using ((bucket_id = 'workspaces'::text) AND is_approved() AND is_workspace_member(((storage.foldername(name))[1])::uuid));

drop policy if exists "storage workspaces: member upload" on storage.objects;
create policy "storage workspaces: member upload"
  on storage.objects as permissive for insert
  to public
  with check ((bucket_id = 'workspaces'::text) AND is_approved() AND is_workspace_member(((storage.foldername(name))[1])::uuid));

drop policy if exists "storage workspaces: owner/dm delete" on storage.objects;
create policy "storage workspaces: owner/dm delete"
  on storage.objects as permissive for delete
  to public
  using ((bucket_id = 'workspaces'::text) AND is_approved() AND (workspace_role(((storage.foldername(name))[1])::uuid) = ANY (ARRAY['owner'::text, 'dm'::text])));

-- The browser roles' grants, as on live: everything on seven tables; on notes
-- and profiles everything but UPDATE, which authenticated has on a few columns.
-- Better Auth's tables stay closed.
grant all on table
  public.folders,
  public.invites,
  public.kanban_columns,
  public.note_links,
  public.tags,
  public.workspace_members,
  public.workspaces
  to anon, authenticated;
grant select, insert, delete, truncate, references, trigger, maintain on table public.notes, public.profiles to anon, authenticated;
grant update (title, dm_only, folder_id, kanban_column_id, kanban_position, timeline_position) on table public.notes to authenticated;
grant update (full_name) on table public.profiles to authenticated;

-- Forget the switch, so it can run again.
delete from app_migrations.kysely_migration where name = '0003_switch';
do $forget$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    delete from supabase_migrations.schema_migrations where version = '20240101000016';
  end if;
end
$forget$;

-- data-layer (ADR-008), the switch, Supabase part. From here the browser
-- reaches no table; the server reaches them as the table owner.
--
-- Runs only through `npm run db:migrate -- --apply --with-supabase`, right
-- before the Kysely migration 0003_switch and in the same transaction, which
-- also records this file in supabase_migrations.schema_migrations. Never with
-- `supabase db push`, and no BEGIN or COMMIT here. Its undo is
-- supabase/rollback/data_layer_reverse_switch.sql.
--
-- The names are live's, read from pg_policies, pg_proc and pg_trigger on
-- 2026-12-31. Every drop says IF EXISTS, so a second run changes nothing.
-- RLS stays on everywhere: with no policies, anon and authenticated get no
-- rows, and the bucket is reachable only with the service role. The two
-- claim-based Realtime policies from the expand stay.

-- Profiles created since the expand (the old sign-up trigger) get what the
-- expand gave the others.
update public.profiles p
set email_verified = p.email_verified or u.email_confirmed_at is not null,
    image = coalesce(p.image, u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture')
from auth.users u
where u.id = p.id
  and ((not p.email_verified and u.email_confirmed_at is not null) or p.image is null);

-- The app tables' 33 policies.
drop policy if exists "folders: members delete" on public.folders;
drop policy if exists "folders: members insert" on public.folders;
drop policy if exists "folders: members select" on public.folders;
drop policy if exists "folders: members update" on public.folders;
drop policy if exists "invites: owner/dm delete" on public.invites;
drop policy if exists "invites: owner/dm insert" on public.invites;
drop policy if exists "invites: owner/dm select" on public.invites;
drop policy if exists "kanban_columns: member delete" on public.kanban_columns;
drop policy if exists "kanban_columns: member insert" on public.kanban_columns;
drop policy if exists "kanban_columns: member select" on public.kanban_columns;
drop policy if exists "kanban_columns: member update" on public.kanban_columns;
drop policy if exists "note_links: source note access delete" on public.note_links;
drop policy if exists "note_links: source note access insert" on public.note_links;
drop policy if exists "note_links: source note access select" on public.note_links;
drop policy if exists "notes: member delete" on public.notes;
drop policy if exists "notes: member insert" on public.notes;
drop policy if exists "notes: member select" on public.notes;
drop policy if exists "notes: member update" on public.notes;
drop policy if exists "profiles: co-member select" on public.profiles;
drop policy if exists "profiles: own select" on public.profiles;
drop policy if exists "profiles: own update" on public.profiles;
drop policy if exists "tags: note access delete" on public.tags;
drop policy if exists "tags: note access insert" on public.tags;
drop policy if exists "tags: note access select" on public.tags;
drop policy if exists "workspace_members: leave or owner kick" on public.workspace_members;
drop policy if exists "workspace_members: member select" on public.workspace_members;
drop policy if exists "workspace_members: owner self-bootstrap" on public.workspace_members;
drop policy if exists "workspace_members: owner update role" on public.workspace_members;
drop policy if exists "workspace_members: owner/dm insert" on public.workspace_members;
drop policy if exists "workspaces: approved create campaign" on public.workspaces;
drop policy if exists "workspaces: member select" on public.workspaces;
drop policy if exists "workspaces: owner delete campaign" on public.workspaces;
drop policy if exists "workspaces: owner update" on public.workspaces;

-- Storage's 4 and the old collab pair, which call the functions below.
drop policy if exists "storage workspaces: member read" on storage.objects;
drop policy if exists "storage workspaces: member update" on storage.objects;
drop policy if exists "storage workspaces: member upload" on storage.objects;
drop policy if exists "storage workspaces: owner/dm delete" on storage.objects;
drop policy if exists "collab: note access receive" on realtime.messages;
drop policy if exists "collab: note access send" on realtime.messages;

-- The 6 triggers, then the 13 functions.
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists notes_set_updated_at on public.notes;
drop trigger if exists on_profile_deleted on public.profiles;
drop trigger if exists profiles_guard_privileged_columns on public.profiles;
drop trigger if exists workspace_members_single_dm on public.workspace_members;
drop trigger if exists workspaces_immutable_type on public.workspaces;

drop function if exists public.can_access_collab_topic(text);
drop function if exists public.create_campaign_workspace(text);
drop function if exists public.enforce_single_dm();
drop function if exists public.get_invite(uuid);
drop function if exists public.guard_profile_privileged_columns();
drop function if exists public.handle_new_user();
drop function if exists public.handle_profile_delete();
drop function if exists public.is_approved();
drop function if exists public.is_workspace_member(uuid);
drop function if exists public.prevent_workspace_type_change();
drop function if exists public.redeem_invite(uuid);
drop function if exists public.set_updated_at();
drop function if exists public.workspace_role(uuid);

-- Every grant the browser roles hold in public, column grants included.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

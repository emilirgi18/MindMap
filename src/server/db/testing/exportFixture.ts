import { readExport, type LiveExport } from '../liveExport'
import { testId } from './rows'
import { openSupabaseReplay } from './supabase'

// A backup export made the way live's is (DL-T29), from a replay of the old
// Supabase migrations with a few sign-ups: what the rehearsal (DL-T31) and its
// script's tests load. Three Google users, each with a personal workspace from
// the old sign-up trigger; one shared workspace with an owner, a DM and a
// player; an open, a DM-only and a trashed note in it, and a note of the
// player's own.

export const FIXTURE = {
  users: { owner: testId('rh-owner'), dm: testId('rh-dm'), player: testId('rh-player') },
  workspace: testId('rh-shared'),
  notes: { open: testId('rh-open'), secret: testId('rh-secret'), trashed: testId('rh-trashed'), own: testId('rh-own') },
} as const

/** The Google id of a fixture user: `g-` and the user's label. */
export const googleId = (label: keyof typeof FIXTURE.users) => `g-${label}`

export async function fixtureExport(now: Date): Promise<LiveExport> {
  const { users: U, workspace: W, notes: N } = FIXTURE
  const r = await openSupabaseReplay()
  try {
    const labels = Object.keys(U) as (keyof typeof U)[]
    const meta = (label: string) => (label === 'owner' ? `{"avatar_url": "https://example.test/${label}.png"}` : '{}')
    await r.exec(`
      insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
        ${labels.map((l) => `('${U[l]}', '${l}@example.test', '${meta(l)}', now())`).join(', ')};
      insert into auth.identities (user_id, provider, provider_id, identity_data) values
        ${labels.map((l) => `('${U[l]}', 'google', '${googleId(l)}', '{"sub": "${googleId(l)}"}')`).join(', ')};
      update public.profiles set approved = true;
      insert into public.workspaces (id, owner_id, type, name) values ('${W}', '${U.owner}', 'campaign', 'Shared');
      insert into public.workspace_members (workspace_id, user_id, role) values
        ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.dm}', 'dm'), ('${W}', '${U.player}', 'player');
      insert into public.notes (id, workspace_id, title, dm_only, deleted_at) values
        ('${N.open}', '${W}', 'Open', false, null),
        ('${N.secret}', '${W}', 'Secret', true, null),
        ('${N.trashed}', '${W}', 'Trashed', false, now()),
        ('${N.own}', (select id from public.workspaces where owner_id = '${U.player}' and type = 'personal'), 'Own', false, null);
    `)
    return (await readExport(r.db, now)).data
  } finally {
    await r.close()
  }
}

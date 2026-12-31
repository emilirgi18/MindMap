import { notFound } from 'next/navigation'
import { Heading, PageHeader, Text } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/server'
import { roleLabel } from '@/lib/labels'
import MembersView, { type MemberRow } from '@/components/members/MembersView'
import InvitePanel, { type InviteRow } from '@/components/members/InvitePanel'

export default async function MembersPage(props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params
  const { workspaceId } = params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) notFound()

  const [{ data: roleData }, { data: workspace }, { data: membersData }, { data: invitesData }] =
    await Promise.all([
      supabase.rpc('workspace_role', { p_workspace_id: workspaceId }),
      supabase
        .from('workspaces')
        .select('id, name, type, owner_id')
        .eq('id', workspaceId)
        .single(),
      supabase
        .from('workspace_members')
        .select('user_id, role, profiles(id, full_name, email)')
        .eq('workspace_id', workspaceId)
        .order('role'),
      // Pending invites (used_at is null and not expired)
      supabase
        .from('invites')
        .select('id, token, expires_at, created_at')
        .eq('workspace_id', workspaceId)
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }),
    ])

  if (!roleData || !workspace) notFound()
  if (workspace.type === 'personal') notFound()

  type RawMember = {
    user_id: string
    role: 'owner' | 'dm' | 'player'
    profiles: { id: string; full_name: string | null; email: string } | null
  }
  const members: MemberRow[] = ((membersData ?? []) as unknown as RawMember[]).map((m) => ({
    userId: m.user_id,
    role: m.role,
    fullName: m.profiles?.full_name ?? null,
    email: m.profiles?.email ?? '',
  }))

  const ROLE_ORDER = { owner: 0, dm: 1, player: 2 }
  members.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role])

  const currentRole = roleData as 'owner' | 'dm' | 'player'
  const canManage = currentRole === 'owner' || currentRole === 'dm'

  const isOwner = currentRole === 'owner'
  const now = Date.now()
  const invites: InviteRow[] = canManage
    ? (invitesData ?? []).map((inv) => ({
        id: inv.id,
        token: inv.token,
        daysLeft: Math.max(0, Math.ceil((new Date(inv.expires_at).getTime() - now) / 86_400_000)),
      }))
    : []

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex max-w-3xl flex-col gap-10 px-4 py-4 md:px-6 md:py-6">
        <PageHeader
          title="Members"
          description={`${workspace.name} · ${members.length} ${members.length === 1 ? 'member' : 'members'}`}
        />

        <section aria-labelledby="people" className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Heading level={2} size="card" id="people">
              People
            </Heading>
            {isOwner && (
              <Text size="small" tone="muted">
                A workspace has one {roleLabel('dm')} at a time: giving someone the role makes the current{' '}
                {roleLabel('dm')} an {roleLabel('player')}.
              </Text>
            )}
          </div>
          <MembersView members={members} workspaceId={workspaceId} currentUserId={user.id} isOwner={isOwner} />
        </section>

        {canManage && <InvitePanel invites={invites} workspaceId={workspaceId} />}
      </div>
    </div>
  )
}

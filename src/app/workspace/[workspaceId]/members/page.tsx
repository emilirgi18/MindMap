import { Heading, PageHeader, Text } from '@emilirgi/ui'
import MembersView, { type MemberRow } from '@/components/members/MembersView'
import InvitePanel, { type InviteRow } from '@/components/members/InvitePanel'
import { parseRole } from '@/lib/data/roles'
import { roleLabel } from '@/lib/labels'
import { NotFound } from '@/server/errors'
import * as invites from '@/server/repos/invites'
import * as members from '@/server/repos/members'
import { workspaceAccessOf } from '@/server/services/access'
import { pageAccount, pageRead } from '@/server/services/pages'
import { workspaceNameOf } from '@/server/services/workspaces'

// A shared workspace's people and, for those who manage invites (owners and
// admins), its open invite links. A personal workspace has none: 404, as before.
export default async function MembersPage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const account = await pageAccount()
  const page = await pageRead(workspaceId, async (r) => {
    if (r.actor.workspaceType === 'personal') throw new NotFound()
    const { canInvite, canManageMembers } = workspaceAccessOf(r)
    const [name, people, pending] = await Promise.all([
      workspaceNameOf(r),
      members.list(r),
      canInvite ? invites.listPending(r) : Promise.resolve([]),
    ])
    return { name, people, pending, canInvite, canManageMembers }
  })

  // Sorted by the repository: owner, admins, editors, viewers. A role this code doesn't know is left off, as can() refuses it.
  const memberRows: MemberRow[] = page.people.flatMap((m) => {
    const role = parseRole(m.role)
    return role === null ? [] : [{ userId: m.user_id, role, fullName: m.full_name, email: m.email }]
  })
  const now = Date.now()
  const inviteRows: InviteRow[] = page.pending.map((inv) => ({
    id: inv.id,
    token: inv.token,
    role: inv.role,
    daysLeft: Math.max(0, Math.ceil((new Date(inv.expires_at).getTime() - now) / 86_400_000)),
  }))

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex max-w-3xl flex-col gap-10 px-4 py-4 md:px-6 md:py-6">
        <PageHeader
          title="Members"
          description={`${page.name} · ${memberRows.length} ${memberRows.length === 1 ? 'member' : 'members'}`}
        />

        <section aria-labelledby="people" className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Heading level={2} size="card" id="people">
              People
            </Heading>
            {page.canManageMembers && (
              <Text size="small" tone="muted">
                {roleLabel('admin')}s see restricted notes and make invite links, and there can be several.{' '}
                {roleLabel('editor')}s write; {roleLabel('viewer')}s read without changing anything.
              </Text>
            )}
          </div>
          <MembersView members={memberRows} workspaceId={workspaceId} currentUserId={account.id} canManage={page.canManageMembers} />
        </section>

        {page.canInvite && <InvitePanel invites={inviteRows} workspaceId={workspaceId} />}
      </div>
    </div>
  )
}

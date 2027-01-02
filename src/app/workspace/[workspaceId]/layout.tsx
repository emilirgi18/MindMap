import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { WorkspaceShell } from '@/components/shell/WorkspaceShell'
import { WorkspaceAccessProvider } from '@/components/shell/workspaceAccess'
import { WorkspaceSidebar } from '@/components/shell/WorkspaceSidebar'
import { WorkspacePalette } from '@/components/shell/WorkspacePalette'
import { SIDEBAR_COOKIE } from '@/components/shell/sidebarCookie'
import { treeItems } from '@/components/notes/noteTree'
import type { UserProfile } from '@/lib/types'
import { isSiteAdmin } from '@/server/repos/scope'
import { workspaceAccessOf } from '@/server/services/access'
import { pageAccount, pageRead } from '@/server/services/pages'
import { readTree } from '@/server/services/reads'
import { memberWorkspacesOf } from '@/server/services/workspaces'

// Every workspace page sits in this layout: the sidebar with the user's
// workspaces and this one's tree, and the search palette. The proxy doesn't
// check approval; pageAccount does, read fresh. Pages render alongside the
// layout, not after it, so each page checks access again. What the member may
// do here (can()'s flags) goes to every screen below, which hides the rest.
export default async function WorkspaceLayout(props: { children: React.ReactNode; params: Promise<{ workspaceId: string }> }) {
  const { children } = props
  const { workspaceId } = await props.params

  const account = await pageAccount()
  const workspaces = await memberWorkspacesOf(account)
  // Not (or no longer) a member: home, as before.
  const current = workspaces.find((w) => w.id === workspaceId.toLowerCase())
  if (!current) redirect('/')

  const { tree, access } = await pageRead(current.id, async (r) => ({ tree: await readTree(r), access: workspaceAccessOf(r) }))
  const { notes, folders } = treeItems(tree)

  const profile: UserProfile = { id: account.id, full_name: account.name, email: account.email }
  const sidebarFolded = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'folded'

  return (
    <WorkspaceAccessProvider access={access}>
      <WorkspaceShell
        profile={profile}
        isSiteAdmin={isSiteAdmin(account)}
        sidebarFolded={sidebarFolded}
        search={<WorkspacePalette notes={notes} workspaces={workspaces} currentWorkspaceId={current.id} />}
        nav={<WorkspaceSidebar workspaces={workspaces} currentWorkspaceId={current.id} notes={notes} folders={folders} />}
      >
        {children}
      </WorkspaceShell>
    </WorkspaceAccessProvider>
  )
}

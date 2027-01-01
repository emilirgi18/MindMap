import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { WorkspaceShell } from '@/components/shell/WorkspaceShell'
import { WorkspaceSidebar } from '@/components/shell/WorkspaceSidebar'
import { WorkspacePalette } from '@/components/shell/WorkspacePalette'
import { SIDEBAR_COOKIE } from '@/components/shell/sidebarCookie'
import type { NoteListItem, UserProfile } from '@/lib/types'
import { isSiteAdmin } from '@/server/repos/scope'
import { pageAccount, pageRead } from '@/server/services/pages'
import { readTree } from '@/server/services/reads'
import { memberWorkspacesOf } from '@/server/services/workspaces'

// Every workspace page sits in this layout: the sidebar with the user's
// workspaces and this one's tree, and the search palette. The proxy doesn't
// check approval; pageAccount does, read fresh. Pages render alongside the
// layout, not after it, so each page checks access again.
export default async function WorkspaceLayout(props: { children: React.ReactNode; params: Promise<{ workspaceId: string }> }) {
  const { children } = props
  const { workspaceId } = await props.params

  const account = await pageAccount()
  const workspaces = await memberWorkspacesOf(account)
  // Not (or no longer) a member: home, as before.
  const current = workspaces.find((w) => w.id === workspaceId.toLowerCase())
  if (!current) redirect('/')

  const tree = await pageRead(current.id, readTree)
  const tagsOf = new Map<string, string[]>()
  for (const t of tree.tags) tagsOf.set(t.note_id, [...(tagsOf.get(t.note_id) ?? []), t.name])
  const notes: NoteListItem[] = tree.notes.map((n) => ({
    id: n.id,
    title: n.title,
    restricted: n.restricted,
    folder_id: n.folder_id,
    updated_at: n.updated_at,
    tags: tagsOf.get(n.id) ?? [],
  }))
  const folders = [...tree.folders]

  const profile: UserProfile = { id: account.id, full_name: account.name, email: account.email }
  const sidebarFolded = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'folded'

  return (
    <WorkspaceShell
      profile={profile}
      isSiteAdmin={isSiteAdmin(account)}
      sidebarFolded={sidebarFolded}
      search={<WorkspacePalette notes={notes} workspaces={workspaces} currentWorkspaceId={current.id} currentRole={current.role} />}
      nav={
        <WorkspaceSidebar
          workspaces={workspaces}
          currentWorkspaceId={current.id}
          currentRole={current.role}
          notes={notes}
          folders={folders}
        />
      }
    >
      {children}
    </WorkspaceShell>
  )
}

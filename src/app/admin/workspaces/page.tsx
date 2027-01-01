import { AdminHeader } from '@/components/admin/AdminHeader'
import { WorkspacesTable, type AdminWorkspaceRow } from '@/components/admin/WorkspacesTable'
import * as site from '@/server/repos/site'
import { sitePageRead } from '@/server/services/pages'

export const metadata = { title: 'Workspaces · Site admin · MindMap' }

export default async function AdminWorkspacesPage() {
  // Counted by the database, so a workspace past a thousand notes still counts right.
  const workspaces = await sitePageRead((s) => site.workspaces(s))

  const rows: AdminWorkspaceRow[] = workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    ownerName: w.owner_name,
    ownerEmail: w.owner_email ?? '',
    members: w.members,
    notes: w.notes,
    created: w.created_at,
  }))

  return (
    <>
      <AdminHeader
        current="/admin/workspaces"
        description={`${rows.length === 1 ? '1 shared workspace' : `${rows.length} shared workspaces`} · personal ones aren’t listed`}
      />
      <WorkspacesTable rows={rows} />
    </>
  )
}

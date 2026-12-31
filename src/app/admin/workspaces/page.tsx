import { createAdminClient } from '@/lib/supabase/admin'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { WorkspacesTable, type AdminWorkspaceRow } from '@/components/admin/WorkspacesTable'

export const metadata = { title: 'Workspaces · Site admin · MindMap' }

type Raw = {
  id: string
  name: string
  created_at: string
  profiles: { full_name: string | null; email: string } | null
  workspace_members: { count: number }[]
  notes: { count: number }[]
}

export default async function AdminWorkspacesPage() {
  // Counted by the database, so a workspace past a thousand notes still counts right.
  const { data } = await createAdminClient()
    .from('workspaces')
    .select('id, name, created_at, profiles!owner_id(full_name, email), workspace_members(count), notes(count)')
    .eq('type', 'campaign')
    .order('created_at', { ascending: false })

  const rows: AdminWorkspaceRow[] = ((data ?? []) as unknown as Raw[]).map((w) => ({
    id: w.id,
    name: w.name,
    ownerName: w.profiles?.full_name ?? null,
    ownerEmail: w.profiles?.email ?? '',
    members: w.workspace_members[0]?.count ?? 0,
    notes: w.notes[0]?.count ?? 0,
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

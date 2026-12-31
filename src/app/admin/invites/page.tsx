import { createAdminClient } from '@/lib/supabase/admin'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { InvitesTable, type AdminInviteRow } from '@/components/admin/InvitesTable'

export const metadata = { title: 'Invites · Site admin · MindMap' }

const LIMIT = 200

type Raw = {
  id: string
  expires_at: string
  used_at: string | null
  workspaces: { name: string } | null
  profiles: { full_name: string | null; email: string } | null
}

export default async function AdminInvitesPage() {
  const { data } = await createAdminClient()
    .from('invites')
    .select('id, expires_at, used_at, workspaces!workspace_id(name), profiles!created_by(full_name, email)')
    .order('created_at', { ascending: false })
    .limit(LIMIT)

  const now = Date.now()
  const rows: AdminInviteRow[] = ((data ?? []) as unknown as Raw[]).map((i) => ({
    id: i.id,
    workspace: i.workspaces?.name ?? 'A deleted workspace',
    byName: i.profiles?.full_name ?? null,
    byEmail: i.profiles?.email ?? '',
    expires: i.expires_at,
    status: i.used_at ? 'used' : new Date(i.expires_at).getTime() > now ? 'open' : 'expired',
  }))
  const open = rows.filter((r) => r.status === 'open').length

  return (
    <>
      <AdminHeader
        current="/admin/invites"
        description={[
          rows.length === 1 ? '1 invite link' : `${rows.length} invite links`,
          `${open} open`,
          rows.length === LIMIT && `the latest ${LIMIT}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <InvitesTable rows={rows} />
    </>
  )
}

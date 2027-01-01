import { AdminHeader } from '@/components/admin/AdminHeader'
import { InvitesTable, type AdminInviteRow } from '@/components/admin/InvitesTable'
import * as site from '@/server/repos/site'
import { sitePageRead } from '@/server/services/pages'

export const metadata = { title: 'Invites · Site admin · MindMap' }

export default async function AdminInvitesPage() {
  const invites = await sitePageRead((s) => site.invites(s))

  const now = Date.now()
  const rows: AdminInviteRow[] = invites.map((i) => ({
    id: i.id,
    workspace: i.workspace_name ?? 'A deleted workspace',
    byName: i.creator_name,
    byEmail: i.creator_email ?? '',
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
          rows.length === site.SITE_INVITE_LIMIT && `the latest ${site.SITE_INVITE_LIMIT}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      <InvitesTable rows={rows} />
    </>
  )
}

import { AdminHeader } from '@/components/admin/AdminHeader'
import { UsersTable, type AdminUserRow } from '@/components/admin/UsersTable'
import * as site from '@/server/repos/site'
import { sitePageRead } from '@/server/services/pages'

export const metadata = { title: 'Users · Site admin · MindMap' }

export default async function AdminUsersPage() {
  const users = await sitePageRead((s) => site.users(s))

  const adminId = process.env.ADMIN_USER_ID?.trim()
  const rows: AdminUserRow[] = users.map((p) => ({
    id: p.id,
    name: p.full_name,
    email: p.email,
    approved: p.approved,
    joined: p.created_at,
    you: p.id === adminId,
  }))
  const waiting = rows.filter((r) => !r.approved).length

  return (
    <>
      <AdminHeader
        current="/admin/users"
        description={[rows.length === 1 ? '1 person' : `${rows.length} people`, waiting > 0 && `${waiting} waiting for approval`]
          .filter(Boolean)
          .join(' · ')}
      />
      <UsersTable rows={rows} />
    </>
  )
}

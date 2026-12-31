import { createAdminClient } from '@/lib/supabase/admin'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { UsersTable, type AdminUserRow } from '@/components/admin/UsersTable'

export const metadata = { title: 'Users · Site admin · MindMap' }

export default async function AdminUsersPage() {
  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, full_name, email, approved, created_at')
    .order('created_at', { ascending: false })

  const adminId = process.env.ADMIN_USER_ID
  const rows: AdminUserRow[] = (data ?? []).map((p) => ({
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

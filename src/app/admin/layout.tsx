import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AdminShell } from '@/components/admin/AdminShell'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const adminId = process.env.ADMIN_USER_ID
  if (!user || !adminId || user.id !== adminId) redirect('/')

  const { data: profile } = await supabase.from('profiles').select('id, full_name, email').eq('id', user.id).single()

  return (
    <AdminShell profile={profile ?? { id: user.id, full_name: null, email: user.email ?? '' }}>{children}</AdminShell>
  )
}

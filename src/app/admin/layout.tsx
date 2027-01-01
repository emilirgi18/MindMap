import { redirect } from 'next/navigation'
import { AdminShell } from '@/components/admin/AdminShell'
import { currentAccount } from '@/server/auth/account'
import { isSiteAdmin } from '@/server/repos/scope'

// The site admin's pages. Anyone but ADMIN_USER_ID goes home, as before;
// each page checks again through openSite, as pages render alongside this.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const account = await currentAccount()
  if (!account || !isSiteAdmin(account)) redirect('/')

  return <AdminShell profile={{ id: account.id, full_name: account.name, email: account.email }}>{children}</AdminShell>
}

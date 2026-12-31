import { PageHeader } from '@emilirgi/ui'

const TABS = [
  { id: 'users', label: 'Users', href: '/admin/users' },
  { id: 'workspaces', label: 'Workspaces', href: '/admin/workspaces' },
  { id: 'invites', label: 'Invites', href: '/admin/invites' },
]

/** "Site admin" over each admin page, with its sub-pages as tabs and a line of counts for this one. */
export function AdminHeader({ current, description }: { current: string; description: string }) {
  return <PageHeader title="Site admin" description={description} tabs={TABS} currentHref={current} tabsLabel="Site admin" />
}

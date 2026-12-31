'use client'

import { useRouter } from 'next/navigation'
import { AppHeader, RouterProvider, SkipLink } from '@emilirgi/ui'
import { RouterProgress } from '@/components/RouterProgress'
import { AccountMenu } from '@/components/shell/AccountMenu'
import type { UserProfile } from '@/lib/types'

/** The frame of the site admin's pages: the app's header, then the page, which scrolls as a whole. */
export function AdminShell({ profile, children }: { profile: UserProfile; children: React.ReactNode }) {
  const router = useRouter()
  return (
    <RouterProvider navigate={(href) => router.push(href)}>
      <SkipLink href="#main">Skip to content</SkipLink>
      <AppHeader brand={{ name: 'MindMap', href: '/' }} actions={<AccountMenu profile={profile} isSiteAdmin />} />
      <main id="main" tabIndex={-1} className="flex flex-col gap-6 px-4 py-4 outline-none md:px-6 md:py-6">
        <RouterProgress />
        {children}
      </main>
    </RouterProvider>
  )
}

'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AppHeader, AppShell, RouterProvider } from '@emilirgi/ui'
import { RouterProgress } from '@/components/RouterProgress'
import type { UserProfile } from '@/lib/types'
import { AccountMenu } from './AccountMenu'
import { sidebarCookie } from './sidebarCookie'
import { ShellInspectorContext, useInspectorIsColumn, type InspectorPanel } from './shellInspector'

/**
 * The frame of every workspace page: the header across the top, the sidebar on the left (from
 * 768px; a drawer from the header's menu button below that), the page beside it.
 *
 * The frame fills the screen and each page scrolls inside it, as the editor, board and graph
 * expect, rather than the whole document scrolling.
 *
 * A page can put a panel in the inspector on the right (the note's linked graph) through
 * `ShellInspectorContext`; pages without one have no inspector.
 */
export function WorkspaceShell({
  profile,
  isSiteAdmin,
  sidebarFolded,
  nav,
  search,
  children,
}: {
  profile: UserProfile
  isSiteAdmin: boolean
  /** From the sidebar cookie, so the server's HTML already has the reader's choice. */
  sidebarFolded: boolean
  nav: React.ReactNode
  /** The header's search: beside the brand, on its own row under 640px. */
  search: React.ReactNode
  children: React.ReactNode
}) {
  const router = useRouter()
  const [folded, setFolded] = useState(sidebarFolded)
  const [panel, setPanel] = useState<InspectorPanel | null>(null)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  // An open column doesn't carry over as a sheet when the window narrows past 1280px: the sheet
  // would stay unseen while the button said open. So the switch shuts it.
  const inColumn = useInspectorIsColumn()
  useEffect(() => {
    if (!inColumn) setInspectorOpen(false)
  }, [inColumn])
  const inspector = useMemo(
    () => ({ show: setPanel, open: inspectorOpen, setOpen: setInspectorOpen }),
    [inspectorOpen],
  )

  function onCollapsedChange(next: boolean) {
    setFolded(next)
    document.cookie = sidebarCookie(next)
  }

  return (
    // React Aria's links (the board's cards) go through Next's router, not a full page load.
    <RouterProvider navigate={(href) => router.push(href)}>
      <ShellInspectorContext.Provider value={inspector}>
        <AppShell
          collapsible
          collapsed={folded}
          onCollapsedChange={onCollapsedChange}
          collapseLabel="Fold sidebar"
          expandLabel="Unfold sidebar"
          navLabel="Workspace"
          // overflow-hidden: the kit sizes the sticky sidebar without the header's 1px line, which
          // would make the document scroll by 1px in a frame of fixed height.
          className="h-svh overflow-hidden max-md:flex max-md:flex-col"
          mainClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
          header={
            <AppHeader
              brand={{ name: 'MindMap', href: '/' }}
              menuLabel="Open the sidebar"
              search={search}
              actions={<AccountMenu profile={profile} isSiteAdmin={isSiteAdmin} />}
            />
          }
          nav={nav}
          inspector={panel?.content}
          inspectorLabel={panel?.label}
          inspectorOpen={inspectorOpen}
          onInspectorOpenChange={setInspectorOpen}
        >
          <RouterProgress />
          {children}
        </AppShell>
      </ShellInspectorContext.Provider>
    </RouterProvider>
  )
}

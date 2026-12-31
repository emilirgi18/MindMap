'use client'

import { useContext, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { AppShellContext, SideNav } from '@emilirgi/ui'
import NoteTree from '@/components/sidebar/NoteTree'
import { BoardIcon, GraphIcon, MembersIcon, TimelineIcon } from '@/components/icons'
import type { FolderItem, NoteListItem, WorkspaceWithRole } from '@/lib/types'
import { workspacePlaces, type PlaceId } from './places'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

const PLACE_ICONS: Record<PlaceId, React.ReactNode> = {
  graph: <GraphIcon />,
  board: <BoardIcon />,
  timeline: <TimelineIcon />,
  members: <MembersIcon />,
}

/**
 * The sidebar: the workspace switcher, the workspace's places, then its notes. Folded to the
 * strip, the switcher and places show as icons and the notes hide.
 */
export function WorkspaceSidebar({
  workspaces,
  currentWorkspaceId,
  currentRole,
  notes,
  folders,
}: {
  workspaces: WorkspaceWithRole[]
  currentWorkspaceId: string
  currentRole: WorkspaceWithRole['role']
  notes: NoteListItem[]
  folders: FolderItem[]
}) {
  const pathname = usePathname()
  const shell = useContext(AppShellContext)
  const current = workspaces.find((w) => w.id === currentWorkspaceId)
  const places = workspacePlaces(currentWorkspaceId, current?.type ?? 'personal').map((p) => ({
    ...p,
    icon: PLACE_ICONS[p.id],
  }))

  // On a phone the sidebar is a drawer: opening a note from the tree closes it, as the places do.
  // Only a new address closes it: the kit gives `closeNav` a new identity each time the drawer
  // opens, so reacting to that would close the drawer as soon as it opened.
  const shownPath = useRef(pathname)
  useEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    shell?.closeNav()
  }, [pathname, shell])

  return (
    <div className="flex flex-col gap-6">
      <SideNav
        label="Workspace"
        currentHref={pathname}
        items={places}
        header={<WorkspaceSwitcher workspaces={workspaces} currentWorkspaceId={currentWorkspaceId} />}
        headerCompact={<WorkspaceSwitcher workspaces={workspaces} currentWorkspaceId={currentWorkspaceId} compact />}
      />
      {/* R2-T3 replaces this with the kit's Tree. */}
      <div className="nav-strip:hidden">
        <NoteTree notes={notes} folders={folders} workspaceId={currentWorkspaceId} currentRole={currentRole} />
      </div>
    </div>
  )
}

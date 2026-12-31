'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button as AriaButton } from 'react-aria-components'
import { DropdownMenu, MenuItem, MenuSection, MenuSeparator, MenuTrigger, cn, focusRing } from '@emilirgi/ui'
import { AddIcon, CheckIcon, SwitchWorkspaceIcon } from '@/components/icons'
import { roleLabel, workspaceTypeLabel } from '@/lib/labels'
import type { WorkspaceWithRole } from '@/lib/types'
import { NewWorkspaceDialog } from './NewWorkspaceDialog'

const NEW_WORKSPACE = 'new-workspace'

/** "Personal", or "Shared · Owner": what the workspace is and the reader's part in it. */
function workspaceLine(workspace: WorkspaceWithRole): string {
  const type = workspaceTypeLabel(workspace.type)
  return workspace.type === 'personal' ? type : `${type} · ${roleLabel(workspace.role)}`
}

/**
 * The sidebar's first row: the current workspace, and a menu to switch to another or start a
 * shared one. `compact` draws the button for the folded sidebar: the workspace's initial only.
 */
export function WorkspaceSwitcher({
  workspaces,
  currentWorkspaceId,
  compact = false,
}: {
  workspaces: WorkspaceWithRole[]
  currentWorkspaceId: string
  compact?: boolean
}) {
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  const current = workspaces.find((w) => w.id === currentWorkspaceId)
  const personal = workspaces.filter((w) => w.type === 'personal')
  const shared = workspaces.filter((w) => w.type !== 'personal')
  const name = current?.name ?? 'Workspace'

  function onAction(key: React.Key) {
    if (key === NEW_WORKSPACE) setCreating(true)
    else if (key !== currentWorkspaceId) router.push(`/workspace/${String(key)}`)
  }

  const item = (w: WorkspaceWithRole) => (
    <MenuItem key={w.id} id={w.id} textValue={w.name}>
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{w.name}</span>
        {w.type !== 'personal' && <span className="text-small text-muted">{roleLabel(w.role)}</span>}
        {w.id === currentWorkspaceId && <CheckIcon className="shrink-0 text-action" aria-label="Current" aria-hidden={false} />}
      </span>
    </MenuItem>
  )

  return (
    <>
      <MenuTrigger>
        {compact ? (
          <AriaButton
            aria-label={`Switch workspace, now ${name}`}
            className={cn(
              'grid size-10 cursor-pointer place-items-center rounded-control bg-surface-2 text-small font-medium text-ink hovered:bg-line',
              focusRing,
            )}
          >
            {name.charAt(0).toUpperCase()}
          </AriaButton>
        ) : (
          <AriaButton
            aria-label={`Switch workspace, now ${name}`}
            className={cn(
              'flex w-full cursor-pointer items-center gap-3 rounded-control px-3 py-2 text-left hovered:bg-surface-2 pressed:bg-surface-2',
              focusRing,
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{name}</span>
              {current && <span className="block truncate text-small text-muted">{workspaceLine(current)}</span>}
            </span>
            <SwitchWorkspaceIcon className="shrink-0 text-muted" />
          </AriaButton>
        )}
        <DropdownMenu placement="bottom start" onAction={onAction} popoverClassName="w-64">
          {personal.length > 0 && <MenuSection title="Personal">{personal.map(item)}</MenuSection>}
          {shared.length > 0 && <MenuSection title="Shared">{shared.map(item)}</MenuSection>}
          <MenuSeparator />
          <MenuItem id={NEW_WORKSPACE} icon={<AddIcon />}>
            New shared workspace
          </MenuItem>
        </DropdownMenu>
      </MenuTrigger>
      <NewWorkspaceDialog isOpen={creating} onOpenChange={setCreating} />
    </>
  )
}

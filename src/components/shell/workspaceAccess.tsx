'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { READ_ONLY, type WorkspaceAccess } from '@/lib/data/access'

// The member's access in this workspace (DL-T27), from the workspace layout.
// Outside it, or with none given, a screen is read-only.
const WorkspaceAccessContext = createContext<WorkspaceAccess>(READ_ONLY)

export function WorkspaceAccessProvider({ access, children }: { access: WorkspaceAccess; children: ReactNode }) {
  return <WorkspaceAccessContext.Provider value={access}>{children}</WorkspaceAccessContext.Provider>
}

/** What the signed-in member may do here: hide the controls for the rest. */
export function useWorkspaceAccess(): WorkspaceAccess {
  return useContext(WorkspaceAccessContext)
}

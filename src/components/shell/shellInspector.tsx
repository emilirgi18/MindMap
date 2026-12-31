'use client'

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'

/** A page's panel for the shell's inspector: its name (the sheet's title) and what it holds. */
export type InspectorPanel = { label: string; content: ReactNode }

export type ShellInspector = {
  /** Puts the page's panel in the inspector, or takes it away with null (when the page goes). */
  show: (panel: InspectorPanel | null) => void
  open: boolean
  setOpen: (open: boolean) => void
}

/**
 * The workspace shell's inspector, for the page inside it: the kit's AppShell draws it as a column
 * on the right from 1280px and as a sheet from the side below that. The shell keeps it open or
 * shut, so it stays open from one note to the next.
 */
export const ShellInspectorContext = createContext<ShellInspector | null>(null)

export function useShellInspector(): ShellInspector | null {
  return useContext(ShellInspectorContext)
}

// Where AppShell shows the inspector as a column rather than a sheet (the kit's own breakpoint).
const COLUMN = '(min-width: 1280px)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia(COLUMN)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** Whether the inspector shows as a column (true) or a sheet with its own title (false). */
export function useInspectorIsColumn(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(COLUMN).matches, () => false)
}

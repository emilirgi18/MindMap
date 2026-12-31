'use client'

import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** Long enough for a menu to fade out and hand focus back, measured at about 160ms. */
export const WATCH_MENU_MS = 600
/** Long enough for a dialog to fade out and let go of focus, measured at up to a second. */
export const WATCH_DIALOG_MS = 1500

/**
 * Puts focus on a control once the change that took focus away has landed (a moved card or column,
 * a deleted column, a revoked invite), watching for a moment:
 * while focus is nowhere (the closed menu's button or the dropped row went away with the move), or
 * on the moved card's own row, where React Aria puts it once the menu has faded out. Never from
 * anywhere else.
 *
 * A control inside a card is reached through its row: focusing the row first makes it the list's
 * focused row, or React Aria, seeing keyboard focus enter the list, moves it on to the first row.
 * In a table, give the control's cell instead: React Aria passes a focused cell on to its control.
 */
export function useFocusLater(rootRef: RefObject<HTMLElement | null>) {
  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return useCallback(
    (selector: string, card?: string, watchMs = WATCH_MENU_MS) => {
      cancelAnimationFrame(frame.current)
      const start = performance.now()
      const step = () => {
        const root = rootRef.current
        const target = root?.querySelector<HTMLElement>(selector)
        const active = document.activeElement
        const lost = !active || active === document.body || !active.isConnected
        const onRow = card !== undefined && active instanceof HTMLElement && active.dataset.card === card
        if (target && active !== target && (lost || onRow)) {
          const row = card === undefined ? null : root?.querySelector<HTMLElement>(`[data-card="${card}"]`)
          if (row && row !== target && active !== row) row.focus()
          target.focus()
        }
        if (performance.now() - start < watchMs) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [rootRef]
  )
}

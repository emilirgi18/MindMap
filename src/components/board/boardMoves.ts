// The board's moves as plain data: where a dragged or menu-moved card lands, and which way a
// column goes. No React, so they carry the unit tests (platform-upgrade staff standards).

import type { ReorderEvent } from '@emilirgi/ui'

/** A column and its cards, in the order they show. */
export type BoardColumn<T> = { id: string; name: string; cards: readonly T[] }

/** Where moved cards land: next to `target` in `toColumn`, or at its end when `target` is null. */
export type BoardCardMove = {
  /** The moved cards, in their order on screen. */
  keys: string[]
  toColumn: string
  target: string | null
  position: 'before' | 'after'
}

type WithId = { id: string }

/**
 * The board after a card move, as a new array; untouched columns keep their objects. The moved
 * cards keep their order. A target that is gone (another tab moved it) puts them at the column's
 * end. An unknown column, or a target among the moved cards, leaves the board as it was.
 */
export function applyCardMove<T extends WithId>(
  columns: readonly BoardColumn<T>[],
  move: BoardCardMove
): BoardColumn<T>[] {
  const moving = new Set(move.keys)
  if (!columns.some((c) => c.id === move.toColumn)) return [...columns]
  if (move.target !== null && moving.has(move.target)) return [...columns]

  const byId = new Map(columns.flatMap((c) => c.cards.map((card) => [card.id, card] as const)))
  const cards = move.keys.flatMap((key) => {
    const card = byId.get(key)
    return card ? [card] : []
  })
  if (cards.length === 0) return [...columns]

  return columns.map((column) => {
    const holds = column.cards.some((card) => moving.has(card.id))
    if (column.id !== move.toColumn && !holds) return column
    const rest = holds ? column.cards.filter((card) => !moving.has(card.id)) : [...column.cards]
    if (column.id !== move.toColumn) return { ...column, cards: rest }

    const at = move.target === null ? -1 : rest.findIndex((card) => card.id === move.target)
    const index = at === -1 ? rest.length : move.position === 'before' ? at : at + 1
    return { ...column, cards: [...rest.slice(0, index), ...cards, ...rest.slice(index)] }
  })
}

/** The moves a card's menu offers: one step up or down its column, and to the end of each other column. */
export function cardMenuMoves<T extends WithId>(columns: readonly BoardColumn<T>[], cardId: string) {
  const home = columns.find((c) => c.cards.some((card) => card.id === cardId))
  if (!home) return { up: null, down: null, toColumns: [] }
  const index = home.cards.findIndex((card) => card.id === cardId)
  const keys = [cardId]
  const up: BoardCardMove | null =
    index > 0 ? { keys, toColumn: home.id, target: home.cards[index - 1].id, position: 'before' } : null
  const down: BoardCardMove | null =
    index < home.cards.length - 1
      ? { keys, toColumn: home.id, target: home.cards[index + 1].id, position: 'after' }
      : null
  const toColumns = columns
    .filter((c) => c.id !== home.id)
    .map((c) => ({
      column: c,
      move: { keys, toColumn: c.id, target: null, position: 'after' } satisfies BoardCardMove,
    }))
  return { up, down, toColumns }
}

/** The moves a column's menu offers: one step left or right, as the kit's reorder events. */
export function columnMenuMoves(columns: readonly WithId[], columnId: string) {
  const index = columns.findIndex((c) => c.id === columnId)
  const keys = [columnId]
  const left: ReorderEvent | null =
    index > 0 ? { keys, target: columns[index - 1].id, position: 'before' } : null
  const right: ReorderEvent | null =
    index !== -1 && index < columns.length - 1
      ? { keys, target: columns[index + 1].id, position: 'after' }
      : null
  return { left, right }
}

/**
 * A column dropped on another takes its place: after it when it came from the left, before it
 * when it came from the right. Null when it is dropped on itself or either is unknown.
 */
export function columnDropEvent(
  columns: readonly WithId[],
  dragged: string,
  target: string
): ReorderEvent | null {
  const from = columns.findIndex((c) => c.id === dragged)
  const to = columns.findIndex((c) => c.id === target)
  if (from === -1 || to === -1 || from === to) return null
  return { keys: [dragged], target, position: from < to ? 'after' : 'before' }
}

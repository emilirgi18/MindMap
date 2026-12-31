import { describe, expect, it } from 'vitest'
import { reorderItems } from '@emilirgi/ui'
import {
  applyCardMove,
  cardMenuMoves,
  columnDropEvent,
  columnMenuMoves,
  type BoardColumn,
} from './boardMoves'

type Card = { id: string }
const board = (spec: Record<string, string[]>): BoardColumn<Card>[] =>
  Object.entries(spec).map(([id, cards]) => ({ id, name: id, cards: cards.map((c) => ({ id: c })) }))
const ids = (columns: BoardColumn<Card>[]) =>
  Object.fromEntries(columns.map((c) => [c.id, c.cards.map((card) => card.id)]))

describe('applyCardMove', () => {
  const start = board({ todo: ['a', 'b', 'c'], doing: ['d'], done: [] })

  it('moves a card down its own column', () => {
    const next = applyCardMove(start, { keys: ['a'], toColumn: 'todo', target: 'c', position: 'after' })
    expect(ids(next)).toEqual({ todo: ['b', 'c', 'a'], doing: ['d'], done: [] })
  })

  it('moves a card up its own column', () => {
    const next = applyCardMove(start, { keys: ['c'], toColumn: 'todo', target: 'a', position: 'before' })
    expect(ids(next)).toEqual({ todo: ['c', 'a', 'b'], doing: ['d'], done: [] })
  })

  it('moves a card into another column, next to a card there', () => {
    const next = applyCardMove(start, { keys: ['b'], toColumn: 'doing', target: 'd', position: 'before' })
    expect(ids(next)).toEqual({ todo: ['a', 'c'], doing: ['b', 'd'], done: [] })
  })

  it('puts a card at the end of a column when there is no target', () => {
    expect(ids(applyCardMove(start, { keys: ['a'], toColumn: 'doing', target: null, position: 'after' }))).toEqual({
      todo: ['b', 'c'],
      doing: ['d', 'a'],
      done: [],
    })
    expect(ids(applyCardMove(start, { keys: ['a'], toColumn: 'done', target: null, position: 'after' }))).toEqual({
      todo: ['b', 'c'],
      doing: ['d'],
      done: ['a'],
    })
  })

  it('keeps several moved cards in their order', () => {
    const next = applyCardMove(start, { keys: ['c', 'a'], toColumn: 'doing', target: 'd', position: 'after' })
    expect(ids(next)).toEqual({ todo: ['b'], doing: ['d', 'c', 'a'], done: [] })
  })

  it('puts the card at the end when its target has gone', () => {
    const next = applyCardMove(start, { keys: ['a'], toColumn: 'doing', target: 'gone', position: 'before' })
    expect(ids(next)).toEqual({ todo: ['b', 'c'], doing: ['d', 'a'], done: [] })
  })

  it('changes nothing for an unknown column, a target among the moved cards or an unknown card', () => {
    for (const move of [
      { keys: ['a'], toColumn: 'nowhere', target: null, position: 'after' as const },
      { keys: ['a'], toColumn: 'todo', target: 'a', position: 'after' as const },
      { keys: ['zz'], toColumn: 'doing', target: null, position: 'after' as const },
    ]) {
      expect(ids(applyCardMove(start, move))).toEqual(ids(start))
    }
  })

  it('keeps the columns it does not touch', () => {
    const next = applyCardMove(start, { keys: ['a'], toColumn: 'todo', target: 'c', position: 'after' })
    expect(next[1]).toBe(start[1])
    expect(next[2]).toBe(start[2])
    expect(start[0].cards.map((c) => c.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('cardMenuMoves', () => {
  const start = board({ todo: ['a', 'b', 'c'], doing: ['d'] })

  it('offers up, down and the other columns for a middle card', () => {
    const moves = cardMenuMoves(start, 'b')
    expect(moves.up).toEqual({ keys: ['b'], toColumn: 'todo', target: 'a', position: 'before' })
    expect(moves.down).toEqual({ keys: ['b'], toColumn: 'todo', target: 'c', position: 'after' })
    expect(moves.toColumns.map((m) => m.column.id)).toEqual(['doing'])
    expect(moves.toColumns[0].move).toEqual({ keys: ['b'], toColumn: 'doing', target: null, position: 'after' })
  })

  it('offers no up for the first card and no down for the last', () => {
    expect(cardMenuMoves(start, 'a').up).toBeNull()
    expect(cardMenuMoves(start, 'c').down).toBeNull()
    expect(cardMenuMoves(start, 'd')).toMatchObject({ up: null, down: null })
  })

  it('offers nothing for an unknown card', () => {
    expect(cardMenuMoves(start, 'zz')).toEqual({ up: null, down: null, toColumns: [] })
  })

  it('lands each menu move where it says', () => {
    const { up, down, toColumns } = cardMenuMoves(start, 'b')
    expect(ids(applyCardMove(start, up!)).todo).toEqual(['b', 'a', 'c'])
    expect(ids(applyCardMove(start, down!)).todo).toEqual(['a', 'c', 'b'])
    expect(ids(applyCardMove(start, toColumns[0].move))).toEqual({ todo: ['a', 'c'], doing: ['d', 'b'] })
  })
})

describe('column moves', () => {
  const columns = [{ id: 'x' }, { id: 'y' }, { id: 'z' }]

  it('offers left and right only where there is a neighbour', () => {
    expect(columnMenuMoves(columns, 'x')).toEqual({
      left: null,
      right: { keys: ['x'], target: 'y', position: 'after' },
    })
    expect(columnMenuMoves(columns, 'z')).toEqual({
      left: { keys: ['z'], target: 'y', position: 'before' },
      right: null,
    })
    expect(columnMenuMoves(columns, 'nope')).toEqual({ left: null, right: null })
  })

  it('drops a column into the place of the one it lands on', () => {
    expect(columnDropEvent(columns, 'x', 'z')).toEqual({ keys: ['x'], target: 'z', position: 'after' })
    expect(columnDropEvent(columns, 'z', 'x')).toEqual({ keys: ['z'], target: 'x', position: 'before' })
    expect(columnDropEvent(columns, 'y', 'y')).toBeNull()
    expect(columnDropEvent(columns, 'y', 'nope')).toBeNull()
  })

  it('reorders the columns with the kit, both by menu and by drop', () => {
    const order = (event: Parameters<typeof reorderItems>[1] | null) => reorderItems(columns, event!).map((c) => c.id)
    expect(order(columnMenuMoves(columns, 'x').right)).toEqual(['y', 'x', 'z'])
    expect(order(columnMenuMoves(columns, 'z').left)).toEqual(['x', 'z', 'y'])
    expect(order(columnDropEvent(columns, 'x', 'z'))).toEqual(['y', 'z', 'x'])
    expect(order(columnDropEvent(columns, 'z', 'x'))).toEqual(['z', 'x', 'y'])
  })
})

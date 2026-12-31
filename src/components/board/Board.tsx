'use client'

import { useCallback, useEffect, useId, useRef, type HTMLAttributes, type ReactNode } from 'react'
import {
  Button as RACButton,
  DropIndicator,
  GridList,
  GridListItem,
  isTextDropItem,
  useDrag,
  useDragAndDrop,
  useDrop,
  type DropItem,
  type DropTarget,
} from 'react-aria-components'
import {
  DropdownMenu,
  IconButton,
  MenuItem,
  MenuTrigger,
  SubmenuTrigger,
  type ReorderEvent,
} from '@emilirgi/ui'
import { DragHandleIcon, MoreIcon } from '@/components/icons'
import {
  cardMenuMoves,
  columnDropEvent,
  columnMenuMoves,
  type BoardCardMove,
  type BoardColumn,
} from './boardMoves'

export type { BoardCardMove, BoardColumn } from './boardMoves'

/** Its words, for another language. `{name}` is the card's or column's name. */
export type BoardLabels = {
  cardMenu: string
  columnMenu: string
  moveColumn: string
  moveUp: string
  moveDown: string
  moveTo: string
  moveLeft: string
  moveRight: string
  empty: string
}

const LABELS: BoardLabels = {
  cardMenu: 'More for {name}',
  columnMenu: 'More for {name}',
  moveColumn: 'Move the column {name}',
  moveUp: 'Move up',
  moveDown: 'Move down',
  moveTo: 'Move to',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  empty: 'No cards',
}

const fill = (text: string, name: string) => text.replace('{name}', name)

// What a drag carries. Other boards' and other apps' drags carry neither, so nothing else lands.
const CARD_TYPE = 'application/x-mindmap-board-card'
const COLUMN_TYPE = 'application/x-mindmap-board-column'

export type BoardProps<T extends { id: string }> = {
  /** The board's name for screen readers ("Board"). */
  'aria-label': string
  columns: readonly BoardColumn<T>[]
  /** A card's words: its row's name, the drag's text and what typing jumps to. */
  cardText: (card: T) => string
  /** Makes each card a link. */
  cardHref?: (card: T) => string
  /** What a card shows between its drag handle and its menu. */
  renderCard: (card: T) => ReactNode
  /**
   * A card was dragged or moved with its menu. The board doesn't move it itself: give it the new
   * columns (`applyCardMove`). Without it cards stay put.
   */
  onMoveCard?: (move: BoardCardMove) => void
  /** A column was dragged or moved with its menu; apply with the kit's `reorderItems`. */
  onReorderColumns?: (event: ReorderEvent) => void
  /** More entries for a column's menu, after its moves: MenuItems with their own `onAction`. */
  columnMenu?: (column: BoardColumn<T>) => ReactNode
  /** A drag started (true) or ended (false), to hold refreshes until it lands. */
  onDraggingChange?: (dragging: boolean) => void
  /** After the last column: an Add column control. */
  children?: ReactNode
  labels?: Partial<BoardLabels>
}

const SHOW_ON_HOVER =
  'opacity-0 group-hovered/card:opacity-100 group-focus-within/card:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100'
const GRIP =
  'grid size-7 shrink-0 cursor-grab place-items-center rounded-control text-muted outline-none hovered:bg-surface-2 hovered:text-ink pointer-coarse:size-11 focus-ring:outline-solid focus-ring:outline-2 focus-ring:outline-focus'

/**
 * Columns of cards, moved by pointer, touch, keyboard (the drag handle, Enter to pick up and to
 * drop) or each card's and column's menu. It holds no data and calls no server: the owner gives
 * it columns and applies the moves it reports, as with the kit's ListView. Shaped to become a
 * `Board` part in the kit.
 */
export function Board<T extends { id: string }>({
  columns,
  onMoveCard,
  onReorderColumns,
  children,
  labels: labelsProp,
  ...props
}: BoardProps<T>) {
  const labels = { ...LABELS, ...labelsProp }
  const rootRef = useRef<HTMLDivElement>(null)
  const focusLater = useFocusLater(rootRef)

  const moveCard = useCallback(
    (move: BoardCardMove, from: 'menu' | 'drop') => {
      if (!onMoveCard) return
      // a moved card's row mounts anew in its column, and its menu closes onto nothing
      const card = move.keys[0]
      // after a menu move, its menu button again, ready for the next step; after a drop, the card
      if (from === 'menu') focusLater(`[data-card="${card}"] [data-card-menu]`, card)
      else focusLater(`[data-card="${card}"]`)
      onMoveCard(move)
    },
    [onMoveCard, focusLater]
  )
  const reorderColumns = useCallback(
    (event: ReorderEvent) => {
      if (!onReorderColumns) return
      focusLater(`[data-column="${String(event.keys[0])}"] [data-column-menu]`)
      onReorderColumns(event)
    },
    [onReorderColumns, focusLater]
  )

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={props['aria-label']}
      className="flex h-full min-h-0 items-start gap-4 overflow-x-auto p-4 md:p-6"
    >
      {columns.map((column) => (
        <Column
          key={column.id}
          column={column}
          columns={columns}
          labels={labels}
          moveCard={onMoveCard ? moveCard : undefined}
          reorderColumns={onReorderColumns ? reorderColumns : undefined}
          {...props}
        />
      ))}
      {children}
    </div>
  )
}

type ColumnProps<T extends { id: string }> = Omit<BoardProps<T>, 'columns' | 'onMoveCard' | 'onReorderColumns' | 'children' | 'labels' | 'aria-label'> & {
  column: BoardColumn<T>
  columns: readonly BoardColumn<T>[]
  labels: BoardLabels
  moveCard?: (move: BoardCardMove, from: 'menu' | 'drop') => void
  reorderColumns?: (event: ReorderEvent) => void
}

function Column<T extends { id: string }>({
  column,
  columns,
  labels,
  cardText,
  cardHref,
  renderCard,
  moveCard,
  reorderColumns,
  columnMenu,
  onDraggingChange,
}: ColumnProps<T>) {
  const nameId = useId()

  const { dragAndDropHooks } = useDragAndDrop<T>({
    getItems: (_keys, items) => items.map((card) => ({ [CARD_TYPE]: card.id, 'text/plain': cardText(card) })),
    acceptedDragTypes: [CARD_TYPE],
    getDropOperation: () => 'move',
    onReorder: (event) =>
      moveCard?.(
        {
          keys: [...event.keys].map(String),
          toColumn: column.id,
          target: String(event.target.key),
          position: event.target.dropPosition === 'before' ? 'before' : 'after',
        },
        'drop'
      ),
    onInsert: async (event) => {
      const keys = await dragged(event.items, CARD_TYPE)
      if (keys.length === 0) return
      moveCard?.(
        {
          keys,
          toColumn: column.id,
          target: String(event.target.key),
          position: event.target.dropPosition === 'before' ? 'before' : 'after',
        },
        'drop'
      )
    },
    onRootDrop: async (event) => {
      const keys = await dragged(event.items, CARD_TYPE)
      if (keys.length) moveCard?.({ keys, toColumn: column.id, target: null, position: 'after' }, 'drop')
    },
    onDragStart: () => onDraggingChange?.(true),
    onDragEnd: () => onDraggingChange?.(false),
    renderDropIndicator,
    renderDragPreview: (items) => (
      <div className="w-64 rounded-box border border-line-strong bg-surface px-3 py-2 text-small text-ink shadow-overlay">
        <span className="line-clamp-2">{items[0]?.['text/plain']}</span>
        {items.length > 1 && <span className="text-label text-muted"> and {items.length - 1} more</span>}
      </div>
    ),
    isDisabled: !moveCard,
  })

  return (
    <section
      data-column={column.id}
      aria-labelledby={nameId}
      className="flex max-h-full w-72 shrink-0 flex-col rounded-panel bg-surface-2 p-2"
    >
      <ColumnHeader
        column={column}
        columns={columns}
        nameId={nameId}
        labels={labels}
        reorderColumns={reorderColumns}
        columnMenu={columnMenu}
        onDraggingChange={onDraggingChange}
      />
      <GridList
        // named outright: a drop target's name ("Drop on To do") takes the list's own label, not one by reference
        aria-label={column.name}
        items={column.cards}
        // React Aria keeps each card's rendering while the card object stays the same; its menu's
        // moves come from the whole board, so a move anywhere has to render the cards again
        dependencies={[columns, labels, cardText, cardHref, renderCard, moveCard]}
        dragAndDropHooks={dragAndDropHooks}
        renderEmptyState={() => <p className="px-2 py-6 text-center text-small text-muted">{labels.empty}</p>}
        className="flex min-h-24 flex-1 flex-col overflow-y-auto rounded-box p-1 outline-none transition-colors duration-(--ui-fast) data-drop-target:bg-action/8 focus-ring:outline-solid focus-ring:outline-2 focus-ring:outline-focus"
      >
        {(card) => {
          const text = cardText(card)
          return (
            <GridListItem
              id={card.id}
              textValue={text}
              href={cardHref?.(card)}
              data-card={card.id}
              className="group/card relative my-1 flex cursor-pointer items-start gap-1 rounded-box border border-line bg-surface p-1.5 text-ink outline-none transition-[border-color,opacity] duration-(--ui-fast) hovered:border-line-strong data-dragging:opacity-50 focus-ring:outline-solid focus-ring:outline-2 focus-ring:outline-offset-2 focus-ring:outline-focus"
            >
              {({ allowsDragging }) => (
                <>
                  {allowsDragging && (
                    <RACButton slot="drag" className={`${GRIP} ${SHOW_ON_HOVER}`}>
                      <DragHandleIcon />
                    </RACButton>
                  )}
                  <div className="min-w-0 flex-1 py-1">{renderCard(card)}</div>
                  {moveCard && <CardMenu card={card} name={text} columns={columns} labels={labels} moveCard={moveCard} />}
                </>
              )}
            </GridListItem>
          )
        }}
      </GridList>
    </section>
  )
}

function ColumnHeader<T extends { id: string }>({
  column,
  columns,
  nameId,
  labels,
  reorderColumns,
  columnMenu,
  onDraggingChange,
}: {
  column: BoardColumn<T>
  columns: readonly BoardColumn<T>[]
  nameId: string
  labels: BoardLabels
  reorderColumns?: (event: ReorderEvent) => void
  columnMenu?: (column: BoardColumn<T>) => ReactNode
  onDraggingChange?: (dragging: boolean) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { dragProps, dragButtonProps, isDragging } = useDrag({
    getItems: () => [{ [COLUMN_TYPE]: column.id, 'text/plain': column.name }],
    hasDragButton: true,
    isDisabled: !reorderColumns,
    onDragStart: () => onDraggingChange?.(true),
    onDragEnd: () => onDraggingChange?.(false),
  })
  // A column lands on another's header: the card list below takes every drag over it for itself.
  const { dropProps, isDropTarget } = useDrop({
    ref,
    getDropOperation: (types) => (reorderColumns && types.has(COLUMN_TYPE) ? 'move' : 'cancel'),
    onDrop: async (event) => {
      const [dragged_] = await dragged(event.items, COLUMN_TYPE)
      const move = dragged_ ? columnDropEvent(columns, dragged_, column.id) : null
      if (move) reorderColumns?.(move)
    },
  })
  const { left, right } = columnMenuMoves(columns, column.id)
  const extra = columnMenu?.(column)

  return (
    <div
      ref={ref}
      {...chainProps(dragProps, dropProps)}
      data-drop-target={isDropTarget || undefined}
      data-dragging={isDragging || undefined}
      className="flex h-10 shrink-0 items-center gap-1 rounded-box px-1 transition-colors duration-(--ui-fast) data-dragging:opacity-50 data-drop-target:bg-action/8 data-drop-target:outline-2 data-drop-target:outline-action"
    >
      {reorderColumns && (
        <RACButton {...dragButtonProps} aria-label={fill(labels.moveColumn, column.name)} className={GRIP}>
          <DragHandleIcon />
        </RACButton>
      )}
      <h2 id={nameId} className="min-w-0 flex-1 truncate px-1 font-sans text-small font-medium text-ink">
        {column.name}
      </h2>
      <span className="px-1 text-label text-muted tabular-nums" aria-hidden="true">
        {column.cards.length}
      </span>
      {(left || right || extra) && (
        <MenuTrigger>
          <IconButton label={fill(labels.columnMenu, column.name)} size="sm" data-column-menu="">
            <MoreIcon />
          </IconButton>
          <DropdownMenu
            placement="bottom end"
            onAction={(key) => {
              if (key === 'left' && left) reorderColumns?.(left)
              if (key === 'right' && right) reorderColumns?.(right)
            }}
          >
            {left && reorderColumns ? <MenuItem id="left">{labels.moveLeft}</MenuItem> : null}
            {right && reorderColumns ? <MenuItem id="right">{labels.moveRight}</MenuItem> : null}
            {extra}
          </DropdownMenu>
        </MenuTrigger>
      )}
    </div>
  )
}

function CardMenu<T extends { id: string }>({
  card,
  name,
  columns,
  labels,
  moveCard,
}: {
  card: T
  name: string
  columns: readonly BoardColumn<T>[]
  labels: BoardLabels
  moveCard: (move: BoardCardMove, from: 'menu' | 'drop') => void
}) {
  const { up, down, toColumns } = cardMenuMoves(columns, card.id)
  if (!up && !down && toColumns.length === 0) return null
  return (
    <MenuTrigger>
      <IconButton label={fill(labels.cardMenu, name)} size="sm" className={SHOW_ON_HOVER} data-card-menu="">
        <MoreIcon />
      </IconButton>
      <DropdownMenu
        placement="bottom end"
        onAction={(key) => {
          if (key === 'up' && up) moveCard(up, 'menu')
          if (key === 'down' && down) moveCard(down, 'menu')
        }}
      >
        {up ? <MenuItem id="up">{labels.moveUp}</MenuItem> : null}
        {down ? <MenuItem id="down">{labels.moveDown}</MenuItem> : null}
        {toColumns.length > 0 ? (
          <SubmenuTrigger>
            <MenuItem id="to">{labels.moveTo}</MenuItem>
            <DropdownMenu
              onAction={(key) => {
                const choice = toColumns.find((c) => c.column.id === key)
                if (choice) moveCard(choice.move, 'menu')
              }}
            >
              {toColumns.map(({ column }) => (
                <MenuItem key={column.id} id={column.id}>
                  {column.name}
                </MenuItem>
              ))}
            </DropdownMenu>
          </SubmenuTrigger>
        ) : null}
      </DropdownMenu>
    </MenuTrigger>
  )
}

/** The 2px rust line where a dragged card will land. */
function renderDropIndicator(target: DropTarget) {
  return (
    <DropIndicator
      target={target}
      className="relative h-0 outline-none before:absolute before:inset-x-1 before:-top-px before:z-10 before:h-0.5 before:rounded-full before:bg-action before:opacity-0 data-drop-target:before:opacity-100"
    />
  )
}

/** The ids a drop carries, of one kind. */
async function dragged(items: DropItem[], type: string): Promise<string[]> {
  const texts = await Promise.all(
    items.filter(isTextDropItem).filter((item) => item.types.has(type)).map((item) => item.getText(type))
  )
  return texts.filter(Boolean)
}

/** Both hooks' props on one element; their handlers never share a name, but chain any that do. */
function chainProps(a: HTMLAttributes<HTMLElement>, b: HTMLAttributes<HTMLElement>): HTMLAttributes<HTMLElement> {
  const merged: Record<string, unknown> = { ...a }
  for (const [key, value] of Object.entries(b)) {
    const first = merged[key]
    merged[key] =
      typeof first === 'function' && typeof value === 'function' && key.startsWith('on')
        ? (...args: unknown[]) => {
            first(...args)
            value(...args)
          }
        : value
  }
  return merged as HTMLAttributes<HTMLElement>
}

/**
 * Puts focus on the moved card's or column's control once it has landed, watching for a moment:
 * while focus is nowhere (the closed menu's button or the dropped row went away with the move), or
 * on the moved card's own row, where React Aria puts it once the menu has faded out. Never from
 * anywhere else.
 *
 * A control inside a card is reached through its row: focusing the row first makes it the list's
 * focused row, or React Aria, seeing keyboard focus enter the list, moves it on to the first row.
 */
/** Long enough for a menu to fade out and hand focus back, measured at about 160ms. */
const WATCH_FOCUS_MS = 600

function useFocusLater(rootRef: React.RefObject<HTMLElement | null>) {
  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return useCallback(
    (selector: string, card?: string) => {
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
        if (performance.now() - start < WATCH_FOCUS_MS) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [rootRef]
  )
}

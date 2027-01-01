'use server'

import type { ActionResult } from '@/server/errors'
import * as board from '@/server/repos/board'
import { actionWrite, optionalIdArg } from '@/server/services/writes'

// Board writes (DL-T20), each one transaction as the signed-in user, for
// owners, admins and editors (`board.write`). Every column and card is
// checked against the workspace (S-R2-1), and the server numbers positions,
// so none comes from the browser. Arguments come in the order the thing
// changed, the workspace, then the new value.

/** A new column after the last one. Answers its id. */
export async function createKanbanColumn(workspaceId: unknown, name: unknown): Promise<ActionResult<string>> {
  return actionWrite(workspaceId, (w) => board.createColumn(w, name as string))
}

export async function renameKanbanColumn(columnId: unknown, workspaceId: unknown, name: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => board.renameColumn(w, columnId as string, name as string))
}

/** Deletes a column; its cards leave the board. */
export async function deleteKanbanColumn(columnId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => board.deleteColumn(w, columnId as string))
}

/** Numbers the columns in this order. */
export async function reorderKanbanColumns(workspaceId: unknown, orderedIds: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => board.reorderColumns(w, orderedIds as string[]))
}

/**
 * A drag: these cards, in this order, fill the column, the moved one
 * included. A list from a tab that missed another's change fails whole.
 */
export async function placeKanbanCards(columnId: unknown, workspaceId: unknown, orderedNoteIds: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => board.placeCards(w, columnId as string, orderedNoteIds as string[]))
}

/**
 * The note page's board setting: the end of a column, or off the board
 * (null). The panel keeps its own state, so the page stays as it is.
 */
export async function setNoteColumn(noteId: unknown, workspaceId: unknown, columnId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => board.setCardColumn(w, noteId as string, optionalIdArg(columnId)), { refresh: false })
}

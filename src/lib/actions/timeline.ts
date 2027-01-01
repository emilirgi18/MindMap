'use server'

import type { ActionResult } from '@/server/errors'
import * as timeline from '@/server/repos/timeline'
import { actionWrite } from '@/server/services/writes'

// Timeline writes (DL-T20), each one transaction as the signed-in user, for
// owners, admins and editors (`timeline.write`). The server numbers
// positions. Arguments come in the order the thing changed, the workspace,
// then the new value.

/** Puts a note at the end of the timeline, from the note page, which keeps its own state. */
export async function addNoteToTimeline(noteId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => timeline.add(w, noteId as string), { refresh: false })
}

/** Takes a note off the timeline, from the note page. */
export async function removeNoteFromTimeline(noteId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => timeline.remove(w, noteId as string), { refresh: false })
}

/** Numbers the timeline's notes in this order. A list that missed another tab's change fails whole. */
export async function reorderTimeline(workspaceId: unknown, orderedNoteIds: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => timeline.reorder(w, orderedNoteIds as string[]))
}

'use server'

import type { ActionResult } from '@/server/errors'
import * as tags from '@/server/repos/tags'
import { actionWrite, tagChangesArg } from '@/server/services/writes'

// Tag writes (DL-T19), in place of the tags panel's own inserts and deletes.

/**
 * Adds and removes tags on a note in one go, and answers its tags after.
 * Changes merge, so a tab that didn't see another's new tag doesn't remove
 * it (DL-T11). The panel reloads its own tags, so the page stays as it is.
 */
export async function changeNoteTags(noteId: unknown, workspaceId: unknown, changes: unknown): Promise<ActionResult<string[]>> {
  return actionWrite(workspaceId, (w) => tags.change(w, noteId as string, tagChangesArg(changes)), { refresh: false })
}

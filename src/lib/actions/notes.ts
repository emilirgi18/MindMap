'use server'

import { redirect } from 'next/navigation'
import type { ActionResult } from '@/server/errors'
import * as links from '@/server/repos/links'
import * as notes from '@/server/repos/notes'
import { actionWrite, flagArg, optionalIdArg } from '@/server/services/writes'

// Note writes (DL-T19), each one transaction as the signed-in user. The
// repository checks the role: writers change notes, and only owners and
// admins touch restricted ones or the restricted switch. Arguments come in
// the order the thing changed, the workspace, then the new value.

/** A new note, at the top or in a folder; then goes to it. `{ error }` when it can't be made. */
export async function createNote(workspaceId: unknown, folderId?: unknown, restricted: unknown = false): Promise<{ error: string }> {
  const result = await actionWrite(workspaceId, async (w) => ({
    workspaceId: w.workspaceId,
    id: await notes.create(w, { folderId: optionalIdArg(folderId), restricted: flagArg(restricted) }),
  }))
  if (result.error !== undefined) return { error: result.error }
  redirect(`/workspace/${result.data.workspaceId}/note/${result.data.id}`)
}

/**
 * A note made from a wikilink: this title, and a link to it from the note
 * being written (when there is one), both or neither. Answers its id.
 */
export async function createLinkedNote(sourceId: unknown, workspaceId: unknown, title: unknown): Promise<ActionResult<{ id: string }>> {
  return actionWrite(workspaceId, async (w) => {
    const source = optionalIdArg(sourceId)
    const id = await notes.create(w, { title: title as string, folderId: null })
    if (source !== null) await links.add(w, source, id)
    return { id }
  })
}

/** Renames a note. Made while typing, so it leaves the page as it is. */
export async function renameNote(noteId: unknown, workspaceId: unknown, title: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => notes.rename(w, noteId as string, title as string), { refresh: false })
}

/** Moves a note to the top (null) or into a folder. */
export async function setNoteFolder(noteId: unknown, workspaceId: unknown, folderId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => notes.move(w, noteId as string, optionalIdArg(folderId)))
}

/** Shows a note to owners and admins only, or to everyone again. */
export async function setNoteRestricted(noteId: unknown, workspaceId: unknown, restricted: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => notes.setRestricted(w, noteId as string, flagArg(restricted)))
}

/** Puts a note in the trash. */
export async function deleteNote(noteId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => notes.softDelete(w, noteId as string))
}

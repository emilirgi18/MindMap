import 'server-only'
import type { Kysely } from 'kysely'
import { parseId } from '@/lib/data/ids'
import { COLLAB_TOKEN_SECONDS, readRealtimeConfig, signCollabToken, type CollabToken } from '@/server/adapters/supabase/realtimeToken.supabase'
import { requireUser, type CurrentUser } from '@/server/auth'
import { getDb, type Database } from '@/server/db'
import { BadRequest, NotFound } from '@/server/errors'
import { locateNote, requireVisibleNote } from '@/server/repos/notes'
import { openWorkspace } from '@/server/repos/scope'

// Who may use which note's live-editing channel (ADR-008). The token lists
// the topics, and Realtime's policies only compare against it, so this is
// where the rules apply: `collab.receive` to join, `collab.send` to send.
// Viewers receive only.

/** One token covers the notes a page has open, at most this many. */
export const COLLAB_TOKEN_MAX_NOTES = 5

export { COLLAB_TOKEN_SECONDS }

export const collabTopic = (noteId: string) => `collab:${noteId}`

export interface CollabTopics {
  readonly read: string[]
  readonly write: string[]
}

/** `a,b,c` from the query: 1 to 5 note ids, lower case, each once. NotFound for one that isn't an id. */
export function parseNoteIds(value: unknown): string[] {
  if (typeof value !== 'string' || value.trim() === '') throw new BadRequest(`Ask for 1 to ${COLLAB_TOKEN_MAX_NOTES} notes.`)
  const parts = value.split(',')
  if (parts.length > COLLAB_TOKEN_MAX_NOTES) throw new BadRequest(`Ask for 1 to ${COLLAB_TOKEN_MAX_NOTES} notes.`)
  const ids = parts.map((part) => parseId(part.trim()))
  if (ids.some((id) => id === null)) throw new NotFound()
  return [...new Set(ids as string[])]
}

/**
 * The topics this user may read and write among these notes. A note the user
 * can't see (another workspace, restricted, in the trash, gone) is left out
 * rather than refused, so one lost note doesn't cut the others off. NotFound
 * when none is left.
 */
export async function collabTopics(db: Kysely<Database>, user: CurrentUser, noteIds: readonly string[]): Promise<CollabTopics> {
  const read: string[] = []
  const write: string[] = []
  for (const noteId of noteIds) {
    const workspaceId = await locateNote(db, noteId)
    if (workspaceId === null) continue
    try {
      const w = await openWorkspace(db, user, workspaceId)
      const note = await requireVisibleNote(w, noteId)
      if (!w.can('collab.receive', { restricted: note.restricted })) continue
      read.push(collabTopic(note.id))
      if (w.can('collab.send', { restricted: note.restricted })) write.push(collabTopic(note.id))
    } catch (err) {
      if (!(err instanceof NotFound)) throw err
    }
  }
  if (read.length === 0) throw new NotFound()
  return { read, write }
}

/** A Realtime token for the signed-in user and these notes (`GET /api/realtime/token?notes=…`). */
export async function realtimeTokenForCurrentUser(notes: unknown, now: Date = new Date()): Promise<CollabToken> {
  const noteIds = parseNoteIds(notes)
  const user = await requireUser()
  const topics = await collabTopics(getDb(), user, noteIds)
  return signCollabToken({ userId: user.id, ...topics }, readRealtimeConfig(), now)
}

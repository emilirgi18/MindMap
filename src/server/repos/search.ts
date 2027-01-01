import 'server-only'
import { parseId } from '@/lib/data/ids'
import { NOTE_TITLE_MAX } from '@/lib/data/names'
import type { NoteTitle } from '@/lib/data/types'
import { toDbBool } from '@/server/db/values'
import { containsText, equalsTextIgnoringCase } from '@/server/db/sql'
import { BadRequest } from '@/server/errors'
import { TREE_NOTE_LIMIT } from './notes'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { seesRestricted } from './shared'

// Finding notes by title (DL-T11): the link picker and wikilinks. Only
// visible notes: in this workspace, outside the trash, and unrestricted
// unless the actor is an owner or admin.

/** The most notes a search returns. */
export const SEARCH_LIMIT = 20

type Reader = WorkspaceReader | WorkspaceWriter

function visibleNotes(w: Reader) {
  let query = w.db
    .selectFrom('notes')
    .select(['id', 'title'])
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
  if (!seesRestricted(w)) query = query.where('restricted', '=', toDbBool(false))
  return query
}

/**
 * Notes whose title contains the text, ignoring case, most recently edited
 * first, at most SEARCH_LIMIT. `%` and `_` match themselves. Empty text, or
 * text longer than any title, finds nothing. `exclude` leaves notes out, such
 * as the note itself and those it already links to.
 */
export async function titles(w: Reader, text: string, options: { exclude?: readonly string[] } = {}): Promise<NoteTitle[]> {
  if (typeof text !== 'string') throw new BadRequest('Search for some text.')
  const exclude = options.exclude ?? []
  if (exclude.length > TREE_NOTE_LIMIT) throw new BadRequest(`At most ${TREE_NOTE_LIMIT} notes left out.`)
  const term = text.trim()
  if (term.length === 0 || term.length > NOTE_TITLE_MAX) return []
  const skip = [...new Set(exclude.map(parseId).filter((id): id is string => id !== null))]
  let query = visibleNotes(w).where(containsText('title', term))
  if (skip.length > 0) query = query.where('id', 'not in', skip)
  return query.orderBy('updated_at', 'desc').orderBy('id').limit(SEARCH_LIMIT).execute()
}

/**
 * The note a wikilink names: the one visible note with exactly this title,
 * ignoring case. Null when there is none, or more than one (as today, where
 * an ambiguous title stays unresolved).
 */
export async function byTitle(w: Reader, title: string): Promise<string | null> {
  if (typeof title !== 'string' || title.length === 0 || title.length > NOTE_TITLE_MAX) return null
  const rows = await visibleNotes(w).where(equalsTextIgnoringCase('title', title)).orderBy('id').limit(2).execute()
  return rows.length === 1 ? rows[0].id : null
}

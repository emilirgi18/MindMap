import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'
import { MEMBER_ROLES } from './workspaces'

/** What the rules need to know about one user and one note. */
export interface NoteAccessFacts {
  approved: boolean
  /** The user's role in the note's workspace, or null when not a member. */
  role: string | null
  restricted: boolean
  deleted: boolean
}

/** Roles that may see and change restricted notes. */
const RESTRICTED_ROLES = new Set(['owner', 'admin'])

/**
 * Can this user change the note's document? Approved, a member who may
 * write (not a viewer), the note not deleted, and not restricted unless
 * owner or admin (spec §7). Denies anything it doesn't recognise, including
 * unknown roles. DL-T8's can() takes this over.
 */
export function canEditNote(facts: NoteAccessFacts): boolean {
  if (!facts.approved || facts.deleted) return false
  if (facts.role === null || !MEMBER_ROLES.has(facts.role) || facts.role === 'viewer') return false
  return !facts.restricted || RESTRICTED_ROLES.has(facts.role)
}

/** Loads the facts in one query. Null when the note doesn't exist. */
export async function loadNoteAccess(
  db: Kysely<Database>,
  userId: string,
  noteId: string,
): Promise<NoteAccessFacts | null> {
  const row = await db
    .selectFrom('notes as n')
    .leftJoin('workspace_members as m', (join) =>
      join.onRef('m.workspace_id', '=', 'n.workspace_id').on('m.user_id', '=', userId),
    )
    .leftJoin('profiles as p', (join) => join.on('p.id', '=', userId))
    .select(['n.restricted', 'n.deleted_at', 'm.role', 'p.approved'])
    .where('n.id', '=', noteId)
    .executeTakeFirst()
  if (!row) return null
  return {
    approved: fromDbBool(row.approved),
    role: row.role ?? null,
    restricted: fromDbBool(row.restricted),
    deleted: row.deleted_at !== null,
  }
}

import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'

/** What the rules need to know about one user and one note. */
export interface NoteAccessFacts {
  approved: boolean
  /** The user's role in the note's workspace, or null when not a member. */
  role: string | null
  /** `dm_only` today; becomes `restricted` in the data-layer migration. */
  restricted: boolean
  deleted: boolean
}

const MEMBER_ROLES = new Set(['owner', 'dm', 'player'])
const RESTRICTED_ROLES = new Set(['owner', 'dm'])

/**
 * Can this user change the note's document? Mirrors the notes RLS policies
 * (approved, a member, and not dm_only unless owner or dm), plus "not
 * deleted", which the select policy enforces. Denies anything it doesn't
 * recognise, including unknown roles.
 */
export function canEditNote(facts: NoteAccessFacts): boolean {
  if (!facts.approved || facts.deleted) return false
  if (facts.role === null || !MEMBER_ROLES.has(facts.role)) return false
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
    .select(['n.dm_only', 'n.deleted_at', 'm.role', 'p.approved'])
    .where('n.id', '=', noteId)
    .executeTakeFirst()
  if (!row) return null
  return {
    approved: fromDbBool(row.approved),
    role: row.role ?? null,
    restricted: fromDbBool(row.dm_only),
    deleted: row.deleted_at !== null,
  }
}

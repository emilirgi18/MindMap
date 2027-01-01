import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'
import { can, type MemberActor } from './can'

/** What the rules need to know about one user and one note: the actor in the note's workspace, and the note. */
export interface NoteAccessFacts extends MemberActor {
  readonly restricted: boolean
  readonly deleted: boolean
}

/**
 * Can this user change the note's document? `can(…, 'note.edit')` on a note
 * that isn't in the trash. A thin wrapper until DL-T23 moves the doc route
 * onto the scopes.
 */
export function canEditNote(facts: NoteAccessFacts): boolean {
  return !facts.deleted && can(facts, 'note.edit', { restricted: facts.restricted })
}

/**
 * Can this user read the note's document? `can(…, 'note.view')` on a note
 * that isn't in the trash: any approved member, viewers included, and
 * restricted notes only for owners and admins.
 */
export function canViewNote(facts: NoteAccessFacts): boolean {
  return !facts.deleted && can(facts, 'note.view', { restricted: facts.restricted })
}

/** Loads the facts in one query. Null when the note doesn't exist. */
export async function loadNoteAccess(
  db: Kysely<Database>,
  userId: string,
  noteId: string,
): Promise<NoteAccessFacts | null> {
  const row = await db
    .selectFrom('notes as n')
    .innerJoin('workspaces as w', 'w.id', 'n.workspace_id')
    .leftJoin('workspace_members as m', (join) =>
      join.onRef('m.workspace_id', '=', 'n.workspace_id').on('m.user_id', '=', userId),
    )
    .leftJoin('profiles as p', (join) => join.on('p.id', '=', userId))
    .select(['n.workspace_id', 'n.restricted', 'n.deleted_at', 'w.type', 'm.role', 'p.approved'])
    .where('n.id', '=', noteId)
    .executeTakeFirst()
  if (!row) return null
  return {
    userId,
    workspaceId: row.workspace_id,
    approved: fromDbBool(row.approved),
    role: row.role ?? null,
    workspaceType: row.type,
    restricted: fromDbBool(row.restricted),
    deleted: row.deleted_at !== null,
  }
}

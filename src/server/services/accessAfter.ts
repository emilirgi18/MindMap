import 'server-only'
import { sql, type Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { accessList, type AccessList, type UserAccess } from '@/server/db/accessCheck'
import { MIGRATION_SCHEMA } from '@/server/db/migrator'
import { inReadOnlySnapshot } from '@/server/db/readOnly'
import { NotFound } from '@/server/errors'
import { listVisible } from '@/server/repos/notes'
import { openWorkspace } from '@/server/repos/scope'

// The "after" half of the per-user access check (spec §12, DL-T30): for every
// profile, the notes the app itself lets them read and edit, through the same
// openWorkspace, notes repository and can() that pages and actions use, in
// one read-only snapshot. The "before" half, under the old row-level
// security, and the comparison are in src/server/db/accessCheck.ts.
//
// A scripts-only module: scripts/access-check.ts loads it through
// scripts/appModules.ts, which resolves the app's `@/` imports for Node.

/** The after list: each profile's readable and editable notes through the app's scopes. Postgres only. */
export async function readAccessAfter(db: Kysely<Database>, now: Date = new Date()): Promise<AccessList> {
  return inReadOnlySnapshot(db, async (trx) => {
    // Checked before it is read: a failed query would abort the transaction.
    const table = `${MIGRATION_SCHEMA}.kysely_migration`
    const present = await sql<{ present: boolean }>`select to_regclass(${table}) is not null as present`.execute(trx)
    const switched =
      present.rows[0]?.present === true &&
      (await sql<{ n: number }>`select count(*)::int as n from ${sql.table(table)} where name = '0003_switch'`.execute(trx)).rows[0]?.n === 1
    if (!switched) throw new Error("[access] this database hasn't had the switch (0003_switch): take the after list once it has")

    const profiles = await trx.selectFrom('profiles').select('id').execute()
    const members = await trx.selectFrom('workspace_members').select(['user_id', 'workspace_id']).execute()
    const out: UserAccess[] = []
    for (const { id: userId } of profiles) {
      const readable: string[] = []
      const editable: string[] = []
      for (const m of members.filter((x) => x.user_id === userId)) {
        let w
        try {
          w = await openWorkspace(trx, { id: userId }, m.workspace_id)
        } catch (error) {
          if (error instanceof NotFound) continue // not approved, or a role the app doesn't know: nothing to read
          throw error
        }
        for (const note of await listVisible(w)) {
          readable.push(note.id)
          if (w.can('note.edit', { restricted: note.restricted })) editable.push(note.id)
        }
      }
      out.push({ userId, readable, editable })
    }
    return accessList('after', out, now)
  })
}

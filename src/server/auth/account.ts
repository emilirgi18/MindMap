import 'server-only'
import type { Kysely } from 'kysely'
import { getDb, type Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'
import { createPersonalWorkspace } from '@/server/services/workspaces'
import { getCurrentUser, type CurrentUser } from './index'

// The signed-in user's own account, for the pages around sign-in (/, /login,
// /pending). Pages never get the database (staff file), so these take none.

/** The profile as the database has it now. The session's copy can be five minutes old. */
export interface Account {
  readonly id: string
  readonly email: string
  readonly name: string | null
  readonly approved: boolean
}

/** The account with this id, or null when the profile is gone. */
export async function accountOf(db: Kysely<Database>, userId: string): Promise<Account | null> {
  const row = await db.selectFrom('profiles').select(['id', 'email', 'full_name', 'approved']).where('id', '=', userId).executeTakeFirst()
  if (!row) return null
  return { id: row.id, email: row.email, name: row.full_name?.trim() ? row.full_name : null, approved: fromDbBool(row.approved) }
}

/** The signed-in user's account, read fresh, or null when nobody is signed in. */
export async function currentAccount(): Promise<Account | null> {
  const user = await getCurrentUser()
  return user ? accountOf(getDb(), user.id) : null
}

/** The user's personal workspace, made now if the sign-up hook didn't (spec §5). */
export async function homeWorkspaceOf(user: CurrentUser): Promise<string> {
  return createPersonalWorkspace(getDb(), user.id)
}

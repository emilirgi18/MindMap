import { createHash } from 'node:crypto'
import type { Insertable } from 'kysely'
import type { Database } from '../schema'
import { toDbBool, toDbTime } from '../values'

// Row builders for tests. They fill the columns a test doesn't care about,
// so each test names only what it checks.

/** A stable UUID for a readable label: testId('owner') is the same everywhere. Postgres needs real UUIDs. */
export function testId(label: string): string {
  const h = createHash('sha256').update(label).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

type Row<T extends keyof Database> = Insertable<Database[T]>

export function testProfile(id: string, approved: boolean): Row<'profiles'> {
  const at = toDbTime()
  return { id, email: `${id}@example.test`, approved: toDbBool(approved), created_at: at, updated_at: at }
}

export function testWorkspace(id: string, ownerId: string | null, type: 'personal' | 'shared' = 'shared'): Row<'workspaces'> {
  return { id, owner_id: ownerId, type, name: 'Test workspace', created_at: toDbTime() }
}

export function testMember(workspace_id: string, user_id: string, role: string): Row<'workspace_members'> {
  return { workspace_id, user_id, role, joined_at: toDbTime() }
}

type NoteInput = Omit<Row<'notes'>, 'created_at' | 'updated_at'> & Partial<Pick<Row<'notes'>, 'created_at' | 'updated_at'>>

export function testNote(row: NoteInput): Row<'notes'> {
  return { created_at: toDbTime(), updated_at: toDbTime(), ...row }
}

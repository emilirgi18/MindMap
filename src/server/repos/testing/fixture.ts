import type { Insertable, Selectable } from 'kysely'
import type { Database } from '@/server/db'
import { testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { newId, toDbBool, toDbTime } from '@/server/db/values'
import { writeWorkspace, type WorkspaceWriter } from '../scope'

// A workspace with one member of each role, for repository contract tests.
// Every row a helper inserts names every column, so multi-row inserts behave
// the same on SQLite (staff file: SQLite fills a missing column with NULL).

export interface RepoFixture {
  readonly W: string
  readonly OTHER: string
  readonly U: { readonly owner: string; readonly admin: string; readonly editor: string; readonly viewer: string }
  /** Runs fn in writeWorkspace for this user, in W unless another workspace is given. */
  write<T>(user: string, fn: (w: WorkspaceWriter) => Promise<T>, workspaceId?: string): Promise<T>
  addFolder(row: { id: string; workspaceId?: string; parentId?: string | null; name?: string; deleted?: boolean; createdAt?: string }): Promise<void>
  addNote(row: NoteSpec): Promise<void>
  /** A whole notes row, for inserting many at once. */
  noteRow(row: NoteSpec): Insertable<Database['notes']>
  addColumn(row: { id: string; workspaceId?: string; name?: string; position: number }): Promise<void>
  addLink(sourceId: string, targetId: string): Promise<void>
  addTags(noteId: string, names: readonly string[]): Promise<void>
  note(id: string): Promise<Selectable<Database['notes']>>
  folder(id: string): Promise<Selectable<Database['folders']>>
}

const OLD = '2020-01-01T00:00:00.000Z'

export interface NoteSpec {
  id: string
  workspaceId?: string
  folderId?: string | null
  title?: string
  restricted?: boolean
  deleted?: boolean
  updatedAt?: string
  body?: string
  columnId?: string | null
  kanbanPosition?: number | null
  timelinePosition?: number | null
}

/** Sets up the users and two shared workspaces (W, where each role is a member, and OTHER, the owner's alone). */
export async function repoFixture(t: TestDb, label: string): Promise<RepoFixture> {
  const U = {
    owner: testId(`${label}-owner`),
    admin: testId(`${label}-admin`),
    editor: testId(`${label}-editor`),
    viewer: testId(`${label}-viewer`),
  }
  const W = testId(`${label}-w`)
  const OTHER = testId(`${label}-other`)
  await t.db.insertInto('profiles').values(Object.values(U).map((id) => testProfile(id, true))).execute()
  await t.db.insertInto('workspaces').values([testWorkspace(W, U.owner), testWorkspace(OTHER, U.owner)]).execute()
  await t.db
    .insertInto('workspace_members')
    .values([
      testMember(W, U.owner, 'owner'),
      testMember(W, U.admin, 'admin'),
      testMember(W, U.editor, 'editor'),
      testMember(W, U.viewer, 'viewer'),
      testMember(OTHER, U.owner, 'owner'),
    ])
    .execute()

  return {
    W,
    OTHER,
    U,
    write: (user, fn, workspaceId = W) => writeWorkspace(t.db, { id: user }, workspaceId, fn),
    async addFolder({ id, workspaceId = W, parentId = null, name = 'Folder', deleted = false, createdAt = OLD }) {
      const row: Insertable<Database['folders']> = {
        id,
        workspace_id: workspaceId,
        name,
        parent_id: parentId,
        deleted_at: deleted ? toDbTime(OLD) : null,
        created_at: toDbTime(createdAt),
      }
      await t.db.insertInto('folders').values(row).execute()
    },
    noteRow,
    async addNote(spec) {
      await t.db.insertInto('notes').values(noteRow(spec)).execute()
    },
    async addColumn({ id, workspaceId = W, name = 'Column', position }) {
      await t.db
        .insertInto('kanban_columns')
        .values({ id, workspace_id: workspaceId, name, position, color: null, created_at: toDbTime(OLD) })
        .execute()
    },
    async addLink(sourceId, targetId) {
      await t.db.insertInto('note_links').values({ id: newId(), source_id: sourceId, target_id: targetId }).execute()
    },
    async addTags(noteId, names) {
      if (names.length === 0) return
      await t.db.insertInto('tags').values(names.map((name) => ({ id: newId(), note_id: noteId, name }))).execute()
    },
    note: (id) => t.db.selectFrom('notes').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    folder: (id) => t.db.selectFrom('folders').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
  }

  function noteRow({
    id,
    workspaceId = W,
    folderId = null,
    title = 'Note',
    restricted = false,
    deleted = false,
    updatedAt = OLD,
    body = '',
    columnId = null,
    kanbanPosition = null,
    timelinePosition = null,
  }: NoteSpec) {
    const row: Insertable<Database['notes']> = {
      id,
      workspace_id: workspaceId,
      user_id: U.owner,
      title,
      body,
      restricted: toDbBool(restricted),
      yjs_state: null,
      folder_id: folderId,
      kanban_column_id: columnId,
      kanban_position: kanbanPosition,
      timeline_position: timelinePosition,
      deleted_at: deleted ? toDbTime(OLD) : null,
      created_at: toDbTime(OLD),
      updated_at: toDbTime(updatedAt),
    }
    return row
  }
}

/** A row's time as epoch milliseconds, whatever the engine hands back. */
export const ms = (value: unknown) => new Date(value as string | Date).getTime()
export const OLD_MS = Date.parse(OLD)

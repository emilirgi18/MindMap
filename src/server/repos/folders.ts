import 'server-only'
import { parseId } from '@/lib/data/ids'
import { DEFAULT_FOLDER_NAME, FOLDER_NAME_MAX, parseName } from '@/lib/data/names'
import type { TreeFolder } from '@/lib/data/types'
import { newId, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne } from './shared'

// Folders (DL-T10). Every query names the scope's workspace; a folder id
// from another workspace, in the trash, or malformed is NotFound. Writes
// check folder.write (owners, admins, editors).

/** The workspace's folders, outside the trash, oldest first (as today). */
export async function list(w: WorkspaceReader | WorkspaceWriter): Promise<TreeFolder[]> {
  return w.db
    .selectFrom('folders')
    .select(['id', 'name', 'parent_id'])
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
    .orderBy('created_at')
    .orderBy('id')
    .execute()
}

/** The folder's id, parsed, when it is in this workspace and not in the trash. NotFound otherwise. */
export async function requireLiveFolder(w: WorkspaceReader | WorkspaceWriter, folderId: string): Promise<string> {
  const id = parseId(folderId)
  if (id === null) throw new NotFound()
  const row = await w.db
    .selectFrom('folders')
    .select('id')
    .where('id', '=', id)
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  if (!row) throw new NotFound()
  return id
}

function folderName(name: string): string {
  const parsed = parseName(name, FOLDER_NAME_MAX)
  if (parsed === null) throw new BadRequest(`A folder name is 1 to ${FOLDER_NAME_MAX} characters.`)
  return parsed
}

/** A new folder, at the top or inside a live folder. Returns its id. */
export async function create(w: WorkspaceWriter, input: { name?: string; parentId?: string | null } = {}): Promise<string> {
  w.require('folder.write')
  const name = folderName(input.name ?? DEFAULT_FOLDER_NAME)
  const parentId = input.parentId == null ? null : await requireLiveFolder(w, input.parentId)
  const id = newId()
  await w.db
    .insertInto('folders')
    .values({ id, workspace_id: w.workspaceId, name, parent_id: parentId, created_at: toDbTime() })
    .execute()
  return id
}

export async function rename(w: WorkspaceWriter, folderId: string, name: string): Promise<void> {
  w.require('folder.write')
  const text = folderName(name)
  const id = parseId(folderId)
  if (id === null) throw new NotFound()
  expectOne(
    await w.db
      .updateTable('folders')
      .set({ name: text })
      .where('id', '=', id)
      .where('workspace_id', '=', w.workspaceId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst(),
  )
}

/**
 * Whether `folderId` is `parentId` or one of the live folders above it:
 * walks up from the new parent with WITH RECURSIVE. UNION, not UNION ALL, so
 * a loop already stored above the parent ends the walk instead of running
 * forever. A folder in the trash ends the walk, as in `wouldNestInItself`
 * today: the sidebar draws what was in it at the top level, so the menus
 * offer moves through it, and this must allow the same moves.
 */
async function isAtOrAbove(w: WorkspaceWriter, folderId: string, parentId: string): Promise<boolean> {
  const hit = await w.db
    .withRecursive('above(id, parent_id)', (db) =>
      db
        .selectFrom('folders')
        .select(['id', 'parent_id'])
        .where('id', '=', parentId)
        .where('workspace_id', '=', w.workspaceId)
        .union(
          db
            .selectFrom('folders as f')
            .innerJoin('above as a', 'a.parent_id', 'f.id')
            .select(['f.id', 'f.parent_id'])
            .where('f.workspace_id', '=', w.workspaceId)
            .where('f.deleted_at', 'is', null),
        ),
    )
    .selectFrom('above')
    .select('id')
    .where('id', '=', folderId)
    .executeTakeFirst()
  return hit !== undefined
}

/** Moves a folder to the top (null) or into a live folder. Refuses to put a folder inside itself or a folder inside it. */
export async function setParent(w: WorkspaceWriter, folderId: string, parentId: string | null): Promise<void> {
  w.require('folder.write')
  const id = await requireLiveFolder(w, folderId)
  const parent = parentId === null ? null : await requireLiveFolder(w, parentId)
  if (parent !== null && (await isAtOrAbove(w, id, parent))) {
    throw new BadRequest('A folder can’t go inside itself or a folder inside it.')
  }
  expectOne(
    await w.db
      .updateTable('folders')
      .set({ parent_id: parent })
      .where('id', '=', id)
      .where('workspace_id', '=', w.workspaceId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst(),
  )
}

/**
 * Puts the folder in the trash, and only the folder, as `deleteFolder` does
 * today: the folders and notes in it stay, and the sidebar draws them at
 * the top level (`buildNoteTree`). Nothing on screen restores a folder.
 */
export async function softDelete(w: WorkspaceWriter, folderId: string): Promise<void> {
  w.require('folder.write')
  const id = parseId(folderId)
  if (id === null) throw new NotFound()
  expectOne(
    await w.db
      .updateTable('folders')
      .set({ deleted_at: toDbTime() })
      .where('id', '=', id)
      .where('workspace_id', '=', w.workspaceId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst(),
  )
}

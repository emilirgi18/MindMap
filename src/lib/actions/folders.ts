'use server'

import type { ActionResult } from '@/server/errors'
import * as folders from '@/server/repos/folders'
import { actionWrite, optionalIdArg } from '@/server/services/writes'

// Folder writes (DL-T19), each one transaction as the signed-in user, for
// owners, admins and editors (`folder.write`). Arguments come in the order
// the thing changed, the workspace, then the new value.

/** A new folder at the top. Answers its id. */
export async function createFolder(workspaceId: unknown): Promise<ActionResult<string>> {
  return actionWrite(workspaceId, (w) => folders.create(w))
}

/** A new folder inside another. Answers its id. */
export async function createSubfolder(parentId: unknown, workspaceId: unknown): Promise<ActionResult<string>> {
  return actionWrite(workspaceId, (w) => folders.create(w, { parentId: optionalIdArg(parentId) }))
}

export async function renameFolder(folderId: unknown, workspaceId: unknown, name: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => folders.rename(w, folderId as string, name as string))
}

/** Moves a folder to the top (null) or into another; never into itself or a folder inside it. */
export async function setFolderParent(folderId: unknown, workspaceId: unknown, parentId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => folders.setParent(w, folderId as string, optionalIdArg(parentId)))
}

/** Puts a folder in the trash, and only the folder: what's in it moves to the top (DL-T10). */
export async function deleteFolder(folderId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => folders.softDelete(w, folderId as string))
}

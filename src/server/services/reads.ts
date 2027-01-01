import 'server-only'
import { requireUser } from '@/server/auth'
import { getDb } from '@/server/db'
import type { WorkspaceTree } from '@/lib/data/types'
import { readRevision } from '@/server/events/revision'
import * as folders from '@/server/repos/folders'
import * as notes from '@/server/repos/notes'
import { openWorkspace, type WorkspaceReader } from '@/server/repos/scope'
import * as tags from '@/server/repos/tags'

// How a GET route reads (DL-T22): as the signed-in user, on openWorkspace,
// for an approved member of the workspace it names. Routes can't reach the
// database themselves (the boundary rule). Unauthorized when nobody is
// signed in, NotFound for anyone who may not see the workspace; the
// repositories leave out what the member may not see.

/** Runs `fn` on the workspace as the signed-in user. */
export async function readAsCurrentUser<T>(workspaceId: string, fn: (r: WorkspaceReader) => Promise<T>): Promise<T> {
  const user = await requireUser()
  return fn(await openWorkspace(getDb(), user, workspaceId))
}

/** The workspace's revision, which every write moves: what the poll compares. One query. */
export async function revisionForCurrentUser(workspaceId: string): Promise<{ revision: number }> {
  const user = await requireUser()
  return { revision: await readRevision(getDb(), user, workspaceId) }
}

/** The sidebar's tree, for the workspace layout and the tree route: the folders, the latest notes the member may see, and their tags. */
export async function readTree(r: WorkspaceReader): Promise<WorkspaceTree> {
  const [folderList, noteList] = await Promise.all([folders.list(r), notes.listTree(r)])
  return { folders: folderList, notes: noteList, tags: await tags.forNotes(r, noteList.map((n) => n.id)) }
}

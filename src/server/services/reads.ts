import 'server-only'
import { requireUser } from '@/server/auth'
import { getDb } from '@/server/db'
import { readRevision } from '@/server/events/revision'
import { openWorkspace, type WorkspaceReader } from '@/server/repos/scope'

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

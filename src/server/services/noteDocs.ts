import 'server-only'
import type { CurrentUser } from '@/server/auth'
import { getDb } from '@/server/db'
import { createKyselyDocStore, type DocStore } from '@/server/docs/docStore'
import { NotFound } from '@/server/errors'
import { locateNote, requireVisibleNote } from '@/server/repos/notes'
import { openWorkspace } from '@/server/repos/scope'

// Who may read and save a note's collaborative document (DL-T23): the doc
// route asks here, through the note's workspace's scope, in place of the
// policy wrappers it used until now.

/**
 * The document store, once the user may do `need` to this note: note.view to
 * read it (viewers included), note.edit to save it. Either way the note must
 * be outside the trash, and a restricted one is for owners and admins.
 * NotFound or Forbidden otherwise, which the route answers as 404.
 */
export async function noteDocStoreFor(user: CurrentUser, noteId: string, need: 'note.view' | 'note.edit'): Promise<DocStore> {
  const db = getDb()
  const workspaceId = await locateNote(db, noteId)
  if (workspaceId === null) throw new NotFound()
  const r = await openWorkspace(db, user, workspaceId)
  const { restricted } = await requireVisibleNote(r, noteId)
  r.require(need, { restricted })
  return createKyselyDocStore(db)
}

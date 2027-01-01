import 'server-only'
import type { Graph, GraphLink, NoteLinks, NoteTitle } from '@/lib/data/types'
import { fromDbBool, newId, toDbBool } from '@/server/db/values'
import { insertIgnore } from '@/server/db/sql'
import { requireVisibleNote } from './notes'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { seesRestricted } from './shared'

// Links between notes (DL-T11). A link is returned only when the notes at
// both ends are visible to the actor: in this workspace, outside the trash,
// and unrestricted unless the actor is an owner or admin. Today only the
// source note is checked (spec §7: "new, slightly tighter").

/** As today's graph page: the 500 most recently edited notes. */
export const GRAPH_NOTE_LIMIT = 500

type Reader = WorkspaceReader | WorkspaceWriter

/** The notes this note links to and the notes that link to it, by title. NotFound when the note isn't visible. */
export async function forNote(w: Reader, noteId: string): Promise<NoteLinks> {
  const { id } = await requireVisibleNote(w, noteId)
  const hidden = !seesRestricted(w)
  const ends = (direction: 'out' | 'in') => {
    const [from, to] = direction === 'out' ? (['source_id', 'target_id'] as const) : (['target_id', 'source_id'] as const)
    let query = w.db
      .selectFrom('note_links as l')
      .innerJoin('notes as n', 'n.id', `l.${to}`)
      .select(['n.id', 'n.title'])
      .where(`l.${from}`, '=', id)
      .where('n.workspace_id', '=', w.workspaceId)
      .where('n.deleted_at', 'is', null)
    if (hidden) query = query.where('n.restricted', '=', toDbBool(false))
    return query.orderBy('n.title').orderBy('n.id').execute() as Promise<NoteTitle[]>
  }
  const [links, backlinks] = await Promise.all([ends('out'), ends('in')])
  return { links, backlinks }
}

/**
 * The graph: the 500 most recently edited visible notes, and the links
 * between them. Links join `notes` at both ends, each filtered the same way.
 */
export async function graph(w: Reader): Promise<Graph> {
  const hidden = !seesRestricted(w)
  let notes = w.db
    .selectFrom('notes')
    .select(['id', 'title', 'folder_id', 'restricted'])
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
  if (hidden) notes = notes.where('restricted', '=', toDbBool(false))
  let links = w.db
    .selectFrom('note_links as l')
    .innerJoin('notes as s', 's.id', 'l.source_id')
    .innerJoin('notes as t', 't.id', 'l.target_id')
    .select(['l.source_id', 'l.target_id'])
    .where('s.workspace_id', '=', w.workspaceId)
    .where('t.workspace_id', '=', w.workspaceId)
    .where('s.deleted_at', 'is', null)
    .where('t.deleted_at', 'is', null)
  if (hidden) links = links.where('s.restricted', '=', toDbBool(false)).where('t.restricted', '=', toDbBool(false))

  const [noteRows, linkRows] = await Promise.all([
    notes.orderBy('updated_at', 'desc').orderBy('id').limit(GRAPH_NOTE_LIMIT).execute(),
    links.orderBy('l.source_id').orderBy('l.target_id').execute(),
  ])
  const shown = new Set(noteRows.map((n) => n.id))
  return {
    nodes: noteRows.map((n) => ({ id: n.id, title: n.title, folder_id: n.folder_id, restricted: fromDbBool(n.restricted) })),
    // A link to a note past the limit is left out, as today.
    links: linkRows.filter((l): l is GraphLink => shown.has(l.source_id) && shown.has(l.target_id)),
  }
}

/**
 * Both ends, when this actor may link them: link.write refuses viewers, and
 * a restricted end is NotFound to editors (not visible) and allowed for
 * owners and admins.
 */
async function ends(w: WorkspaceWriter, sourceId: string, targetId: string) {
  w.require('link.write', { restricted: false })
  const source = await requireVisibleNote(w, sourceId)
  const target = await requireVisibleNote(w, targetId)
  w.require('link.write', { restricted: source.restricted || target.restricted })
  return { source: source.id, target: target.id }
}

/** Links one note to another. Adding a link that exists changes nothing. */
export async function add(w: WorkspaceWriter, sourceId: string, targetId: string): Promise<void> {
  const { source, target } = await ends(w, sourceId, targetId)
  await insertIgnore(w.db, 'note_links', { id: newId(), source_id: source, target_id: target }, ['source_id', 'target_id'])
}

/** Removes a link. Removing one that is already gone changes nothing, as today: another tab may have removed it. */
export async function remove(w: WorkspaceWriter, sourceId: string, targetId: string): Promise<void> {
  const { source, target } = await ends(w, sourceId, targetId)
  await w.db.deleteFrom('note_links').where('source_id', '=', source).where('target_id', '=', target).execute()
}

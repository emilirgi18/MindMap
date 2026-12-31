import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentUser } from '@/server/auth'
import { getDb } from '@/server/db'
import { createKyselyDocStore } from '@/server/docs/docStore'
import { MAX_REQUEST_CHARS, parseDocSaveRequest } from '@/server/docs/saveRequest'
import { isLoadableYjsUpdate } from '@/server/docs/validateState'
import { saveWithMerge } from '@/server/docs/saveWithMerge'
import { canEditNote, loadNoteAccess } from '@/server/policy/notes'

// The only writer of a note's collaborative document (ADR-003). Saves are
// version-checked. A stale save that already holds the stored document lands,
// a stale leaving save is merged here, and any other stale save gets 409 with
// the stored document to merge (ADR-006).

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(request: NextRequest, props: { params: Promise<{ noteId: string }> }) {
  const params = await props.params
  const { noteId } = params
  // Not found, rather than "bad id", so the route says nothing about which ids exist.
  if (!UUID.test(noteId)) return reply({ error: 'Note not found' }, 404)

  // JSON only: a cross-site form can't send it without a CORS preflight,
  // which this route never answers.
  const type = request.headers.get('content-type') ?? ''
  if (!type.toLowerCase().startsWith('application/json')) return reply({ error: 'Send the document as JSON' }, 415)

  // Refuse an oversized body before reading it. parseDocSaveRequest checks
  // again, for requests sent without a length.
  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > MAX_REQUEST_CHARS) return reply({ error: 'This note is too large to save' }, 413)

  const user = await getCurrentUser()
  if (!user) return reply({ error: 'Your session has ended. Sign in again.' }, 401)

  const parsed = parseDocSaveRequest(await request.text())
  if (!parsed.ok) return reply({ error: parsed.error }, parsed.status)
  const { state, body, expectedVersion, seed, leaving } = parsed.value

  try {
    const db = getDb()
    // The direct connection bypasses RLS, so this check is the guard.
    const facts = await loadNoteAccess(db, user.id, noteId)
    if (!facts || !canEditNote(facts)) return reply({ error: 'Note not found' }, 404)
    // Storing a state no client can load would lock everyone out of the note.
    if (!isLoadableYjsUpdate(state)) return reply({ error: 'state is not a document' }, 400)

    const store = createKyselyDocStore(db)
    const result = seed
      ? await store.seed({ noteId, state, body })
      : await saveWithMerge(store, { noteId, expectedVersion, state, body, leaving })

    if (result.ok) {
      // After a leaving merge, the page gets the merged document, in case it stays open.
      return reply('state' in result && result.state ? { version: result.version, state: result.state } : { version: result.version })
    }
    if (result.reason === 'not-found') return reply({ error: 'Note not found' }, 404)
    return reply({ state: result.current.state, version: result.current.version }, 409)
  } catch (error) {
    console.error('[doc route] save failed', { noteId, error })
    return reply({ error: 'The note could not be saved. It will try again.' }, 500)
  }
}

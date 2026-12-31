'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCursor from '@tiptap/extension-collaboration-cursor'
import { Markdown } from 'tiptap-markdown'
import * as Y from 'yjs'
import { CollabProvider } from '@/lib/collab/CollabProvider'
import { createSupabaseTransport } from '@/lib/collab/transport.supabase'
import { fromBase64 } from '@/lib/collab/encoding'
import { STORE } from '@/lib/collab/origins'
import { createDocSaver, onLocalEdits, seedDoc, type DocSaver, type SaveStatus } from '@/lib/collab/saveDoc'
import { buildSeedUpdate } from '@/lib/collab/seed'
import { getUserColor } from '@/lib/yjs/utils'
import { createClient } from '@/lib/supabase/client'
import { IMAGE_BUCKET, IMAGE_TYPES_LABEL, extensionFor, imagePath, imageSrc } from '@/lib/images'
import { NoteImage } from './extensions/NoteImage'
import { WikilinkExtension } from './extensions/WikilinkExtension'
import Toolbar from './Toolbar'
import PresenceBar from './PresenceBar'
import NoteLinksPanel from './NoteLinksPanel'
import TagsPanel from './TagsPanel'
import BoardPanel from './BoardPanel'
import NoteGraphPanel from './NoteGraphPanel'
import { setNoteDmOnly } from '@/lib/actions/notes'
import type { KanbanColumnItem } from '@/lib/types'

class UnsupportedImageError extends Error {}

interface NoteData {
  id: string
  title: string
  body: string
  yjs_state: string | null
  yjs_version: number
  workspace_id: string
  dm_only: boolean
  kanban_column_id?: string | null
  timeline_position?: number | null
}

interface UserProfile {
  id: string
  full_name: string | null
  email: string
}

interface Props {
  note: NoteData
  role: string
  profile: UserProfile
  kanbanColumns?: KanbanColumnItem[]
}

interface CollabState {
  noteId: string
  ydoc: Y.Doc
  provider: CollabProvider
  saver: DocSaver
}

export default function NoteView({ note, role, profile, kanbanColumns = [] }: Props) {
  const router = useRouter()
  const supabase = createClient()

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const editorRef = useRef<Editor | null>(null)
  // The last Markdown read from the editor, for saves that finish after it is gone.
  const lastBodyRef = useRef(note.body)

  // The document, its peers and its save loop are created and destroyed
  // together in one effect, so the pairing survives React StrictMode's
  // dev-only mount, cleanup, mount cycle. The editor is shown only once the
  // document is ready (ADR-003 §6), so nothing typed can land in a document
  // that is about to be replaced.
  const [collab, setCollab] = useState<CollabState | null>(null)
  const collabRef = useRef<CollabState | null>(null)

  useEffect(() => {
    let cancelled = false
    let teardown: (() => void) | null = null
    setCollab(null)
    setLoadError(null)

    async function open() {
      const ydoc = new Y.Doc()
      let version = note.yjs_version ?? 0

      try {
        if (note.yjs_state) {
          Y.applyUpdate(ydoc, fromBase64(note.yjs_state), STORE)
        } else if (note.body.trim()) {
          // A note from before collaborative editing: convert it once. The
          // server keeps the first conversion; everyone else loads that one.
          const result = await seedDoc({ noteId: note.id, doc: ydoc, seedUpdate: buildSeedUpdate(note.body), body: note.body })
          if (!result.ok) throw new Error(result.error)
          version = result.version
        }
      } catch (error) {
        ydoc.destroy()
        console.error('[collab] could not open note', { noteId: note.id, error })
        if (!cancelled) setLoadError(error instanceof Error && error.message ? error.message : 'The note could not be opened')
        return
      }
      if (cancelled) {
        ydoc.destroy()
        return
      }

      const provider = new CollabProvider({ doc: ydoc, transport: createSupabaseTransport(createClient(), note.id) })
      provider.setUser({ name: profile.full_name ?? profile.email, color: getUserColor(profile.id) })

      const saver = createDocSaver({
        noteId: note.id,
        doc: ydoc,
        initialVersion: version,
        onStatus: setSaveStatus,
        getBody: () => {
          const ed = editorRef.current
          const bound = ed && !ed.isDestroyed
            && ed.extensionManager.extensions.some((x) => x.name === 'collaboration' && x.options.document === ydoc)
          if (bound) lastBodyRef.current = ed.storage.markdown?.getMarkdown?.() ?? lastBodyRef.current
          return lastBodyRef.current
        },
      })
      const stopTracking = onLocalEdits(ydoc, () => saver.markDirty())

      // Closing or hiding the tab: send what is unsaved straight away, as a
      // leaving save the server merges rather than refuses (ADR-006).
      const flushNow = () => void saver.flush({ leaving: true })
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') flushNow()
      }
      window.addEventListener('pagehide', flushNow)
      document.addEventListener('visibilitychange', onVisibility)

      teardown = () => {
        window.removeEventListener('pagehide', flushNow)
        document.removeEventListener('visibilitychange', onVisibility)
        stopTracking()
        provider.destroy()
        // Save what is left before letting the document go.
        void saver.flush().finally(() => {
          saver.destroy()
          ydoc.destroy()
        })
      }
      const state = { noteId: note.id, ydoc, provider, saver }
      collabRef.current = state
      setCollab(state)
    }

    void open()
    return () => {
      cancelled = true
      collabRef.current = null
      teardown?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, loadAttempt])

  const [title, setTitle] = useState(note.title)
  const [dmOnly, setDmOnly] = useState(note.dm_only)
  const [imageError, setImageError] = useState<string | null>(null)
  const [showGraph, setShowGraph] = useState(false)

  const canToggleDm = role === 'owner' || role === 'dm'

  async function handleDmToggle() {
    const next = !dmOnly
    setDmOnly(next)
    await setNoteDmOnly(note.id, note.workspace_id, next)
  }

  const titleTimer      = useRef<ReturnType<typeof setTimeout>>(undefined)
  const titleEditingRef = useRef(false)

  /**
   * Uploads into the workspace's image folder and returns what the note
   * stores: the image route, which checks access and signs a short-lived
   * URL (ADR-007). The extension comes from the type, not the file name.
   */
  async function uploadImage(file: File): Promise<string> {
    const ext = extensionFor(file.type)
    if (!ext) throw new UnsupportedImageError()
    const name = `${crypto.randomUUID()}.${ext}`
    const { error: uploadErr } = await supabase.storage
      .from(IMAGE_BUCKET)
      .upload(imagePath(note.workspace_id, name), file, { contentType: file.type })
    if (uploadErr) throw uploadErr
    return imageSrc(note.workspace_id, name)
  }

  function addImage(file: File, pos?: number) {
    setImageError(null)
    uploadImage(file)
      .then((src) => insertImageUrl(src, pos))
      .catch((err) => {
        if (err instanceof UnsupportedImageError) return setImageError(`Use a ${IMAGE_TYPES_LABEL} image`)
        console.error(err)
        setImageError('Image upload failed')
      })
  }

  async function insertImageUrl(url: string, pos?: number) {
    const ed = editorRef.current
    if (!ed || ed.isDestroyed || !url) return
    if (pos !== undefined) {
      ed.chain().focus().insertContentAt(pos, { type: 'image', attrs: { src: url } }).run()
    } else {
      ed.chain().focus().setImage({ src: url }).run()
    }
    await collabRef.current?.saver.flush()
  }

  const editor = useEditor({
    immediatelyRender: false,
    editable: Boolean(collab),
    extensions: [
      StarterKit.configure({ history: false }),
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-' }),
      NoteImage,
      Placeholder.configure({ placeholder: 'Start writing…' }),
      ...(collab ? [Collaboration.configure({ document: collab.ydoc }), CollaborationCursor.configure({
        provider: collab.provider,
        // The extension writes this into the shared presence state when it
        // starts; without it, peers see "User: <number>" instead of a name.
        user: { name: profile.full_name ?? profile.email, color: getUserColor(profile.id) },
      })] : []),
      WikilinkExtension,
    ],
    editorProps: {
      attributes: {
        class: 'prose prose-invert max-w-none focus:outline-hidden min-h-[60vh] py-1',
        'data-workspace-id': note.workspace_id,
        'data-note-id': note.id,
      },
      handlePaste(_view, event) {
        const items = Array.from(event.clipboardData?.items ?? [])
        const img = items.find((i) => i.type.startsWith('image/'))
        if (!img) return false
        event.preventDefault()
        const file = img.getAsFile()
        if (!file) return false
        addImage(file)
        return true
      },
      handleDrop(view, event, _slice, moved) {
        if (moved) return false
        const files = Array.from(event.dataTransfer?.files ?? [])
        const img = files.find((f) => f.type.startsWith('image/'))
        if (!img) return false
        event.preventDefault()
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        addImage(img, pos)
        return true
      },
    },
  }, [collab])

  useEffect(() => { editorRef.current = editor }, [editor])
  // The page is keyed by note id, so this only follows title changes made elsewhere.
  useEffect(() => { if (!titleEditingRef.current) setTitle(note.title) }, [note.id, note.title])

  function handleTitleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value
    setTitle(val)
    setSaveStatus('unsaved')
    clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(async () => {
      const { error } = await supabase.from('notes').update({ title: val }).eq('id', note.id)
      setSaveStatus(error ? 'unsaved' : 'saved')
    }, 500)
  }

  function handleTitleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') { e.preventDefault(); editor?.commands.focus('start') }
  }

  async function handleTitleBlur() {
    titleEditingRef.current = false
    clearTimeout(titleTimer.current)
    const { error } = await supabase.from('notes').update({ title }).eq('id', note.id)
    setSaveStatus(error ? 'unsaved' : 'saved')
    router.refresh()
  }

  const canEdit = role !== 'player' || !note.dm_only

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Title + meta bar */}
      <div className="px-10 pt-8 pb-3 shrink-0">
        <div className="flex items-start gap-3">
          <input
            type="text"
            value={title}
            onChange={handleTitleChange}
            onKeyDown={handleTitleKeyDown}
            onFocus={() => { titleEditingRef.current = true }}
            onBlur={handleTitleBlur}
            disabled={!canEdit}
            placeholder="Untitled"
            className="flex-1 min-w-0 bg-transparent text-3xl font-bold text-white placeholder-slate-700 focus:outline-hidden disabled:cursor-default"
          />
          <div className="flex items-center gap-3 pt-2.5 shrink-0">
            {(canToggleDm || dmOnly) && (
              <div className="flex items-center gap-1.5" title={canToggleDm ? (dmOnly ? 'DM only — click to make visible to all' : 'Click to make DM-only') : 'DM only'}>
                <LockIcon className={`h-3 w-3 shrink-0 ${dmOnly ? 'text-orange-400' : 'text-slate-600'}`} />
                <span className={`text-xs ${dmOnly ? 'text-orange-400' : 'text-slate-600'}`}>DM only</span>
                {canToggleDm && (
                  <button
                    role="switch"
                    aria-checked={dmOnly}
                    onClick={handleDmToggle}
                    className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-hidden ${
                      dmOnly ? 'bg-orange-500' : 'bg-slate-700'
                    }`}
                  >
                    <span className={`inline-block h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-150 ${dmOnly ? 'translate-x-3' : 'translate-x-0'}`} />
                  </button>
                )}
              </div>
            )}
            <PresenceBar provider={collab?.provider ?? null} />
            <button
              onClick={() => setShowGraph((v) => !v)}
              title={showGraph ? 'Hide linked graph' : 'Show linked graph'}
              className={`p-1.5 rounded-md transition-colors ${
                showGraph ? 'text-orange-400 bg-slate-700/40' : 'text-slate-600 hover:text-orange-400 hover:bg-slate-700/40'
              }`}
            >
              <GraphIcon className="h-4 w-4" />
            </button>
            <span className={`text-xs tabular-nums transition-colors ${
              saveStatus === 'saved' ? 'text-slate-600' : saveStatus === 'saving' ? 'text-slate-500' : 'text-orange-500/80'
            }`}>
              {saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving…' : 'Unsaved'}
            </span>
          </div>
        </div>
      </div>

      {/* Formatting toolbar */}
      {editor && collab && (
        <Toolbar
          editor={editor}
          onImageFile={canEdit ? (file) => addImage(file) : undefined}
        />
      )}

      {imageError && (
        <div className="mx-10 mb-2 px-3 py-2 rounded-md bg-red-900/40 text-red-300 text-xs flex items-center justify-between shrink-0">
          {imageError}
          <button onClick={() => setImageError(null)} className="ml-2 hover:text-red-100">✕</button>
        </div>
      )}

      {/* Editor + bottom panels, with an optional right-side linked-graph panel */}
      <div className="flex-1 min-h-0 flex gap-4 px-10 py-4">
        <div className="flex-1 min-w-0 overflow-y-auto">
          {collab ? (
            <EditorContent editor={editor} />
          ) : loadError ? (
            <div role="alert" className="flex items-center gap-3 py-1 text-sm text-slate-400">
              <span>{loadError}</span>
              <button onClick={() => setLoadAttempt((n) => n + 1)} className="text-orange-400 hover:text-orange-300">
                Try again
              </button>
            </div>
          ) : (
            <p className="py-1 text-sm text-slate-500" aria-busy="true">Opening note</p>
          )}
          <div className="mt-6 pt-5 border-t border-[#334155] flex gap-10">
            <div className="flex-1 min-w-0">
              <NoteLinksPanel noteId={note.id} workspaceId={note.workspace_id} canEdit={canEdit} />
            </div>
            <div className="w-56 shrink-0 flex flex-col gap-6">
              <TagsPanel noteId={note.id} workspaceId={note.workspace_id} canEdit={canEdit} />
              <BoardPanel
                noteId={note.id}
                workspaceId={note.workspace_id}
                kanbanColumns={kanbanColumns}
                initialKanbanColumnId={note.kanban_column_id ?? null}
                initialOnTimeline={note.timeline_position != null}
              />
            </div>
          </div>
        </div>
        {showGraph && <NoteGraphPanel noteId={note.id} workspaceId={note.workspace_id} />}
      </div>
    </div>
  )
}

function GraphIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <circle cx="4" cy="10" r="2" />
      <circle cx="16" cy="5" r="2" />
      <circle cx="16" cy="15" r="2" />
      <path d="M5.7 9.1l8.6-3.5M5.7 10.9l8.6 3.5" stroke="currentColor" strokeWidth="1.3" fill="none" />
    </svg>
  )
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
    </svg>
  )
}

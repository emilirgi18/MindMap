'use client'

import { useState, useRef, useEffect, useCallback, useId } from 'react'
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
import { getDoc } from '@/lib/collab/docApi'
import { reloadOnGaps } from '@/lib/collab/gaps'
import { fromBase64 } from '@/lib/collab/encoding'
import { STORE } from '@/lib/collab/origins'
import { createDocSaver, onLocalEdits, seedDoc, type DocSaver, type SaveStatus } from '@/lib/collab/saveDoc'
import { buildSeedUpdate } from '@/lib/collab/seed'
import { getUserColor } from '@/lib/yjs/utils'
import { createClient } from '@/lib/supabase/client'
import { IMAGE_TYPES_LABEL, extensionFor } from '@/lib/images'
import { uploadNoteImage } from '@/lib/imageUpload'
import { NoteImage } from './extensions/NoteImage'
import { WikilinkExtension } from './extensions/WikilinkExtension'
import Toolbar from './Toolbar'
import PresenceBar from './PresenceBar'
import NoteLinksPanel from './NoteLinksPanel'
import TagsPanel from './TagsPanel'
import BoardPanel from './BoardPanel'
import NoteGraphPanel from './NoteGraphPanel'
import { setNoteRestricted } from '@/lib/actions/notes'
import { Button, Switch, toast } from '@emilirgi/ui'
import { GraphIcon, RestrictedIcon } from '@/components/icons'
import { RESTRICTED_HELP } from '@/lib/labels'
import { useShellInspector } from '@/components/shell/shellInspector'
import type { KanbanColumnItem } from '@/lib/types'

class UnsupportedImageError extends Error {}

interface NoteData {
  id: string
  title: string
  body: string
  yjs_state: string | null
  yjs_version: number
  workspace_id: string
  restricted: boolean
  kanban_column_id?: string | null
  on_timeline?: boolean
}

interface UserProfile {
  id: string
  full_name: string | null
  email: string
}

interface Props {
  note: NoteData
  /** note.edit for this member on this note, decided on the server (can()). */
  canEdit: boolean
  /** note.restrict: owners and admins. */
  canRestrict: boolean
  profile: UserProfile
  kanbanColumns?: KanbanColumnItem[]
}

interface CollabState {
  noteId: string
  ydoc: Y.Doc
  provider: CollabProvider
  saver: DocSaver
}

export default function NoteView({ note, canEdit, canRestrict, profile, kanbanColumns = [] }: Props) {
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

      // Someone who can't edit never sends on the channel, and reloads the
      // stored document for edits it missed (ADR-008).
      const provider = new CollabProvider({ doc: ydoc, transport: createSupabaseTransport(note.id), canSend: canEdit })
      const stopGapReload = canEdit
        ? () => {}
        : reloadOnGaps(ydoc, async () => {
            const stored = await getDoc(note.id)
            return stored.kind === 'loaded' && stored.state ? fromBase64(stored.state) : null
          })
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
        stopGapReload()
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
  const [restricted, setRestricted] = useState(note.restricted)
  // The linked graph lives in the shell's inspector: a column on the right, or a sheet on smaller screens.
  const inspector = useShellInspector()
  const showInInspector = inspector?.show
  useEffect(() => {
    showInInspector?.({
      label: 'Linked graph',
      content: <NoteGraphPanel noteId={note.id} workspaceId={note.workspace_id} />,
    })
    return () => showInInspector?.(null)
  }, [showInInspector, note.id, note.workspace_id])

  async function handleRestrictedToggle() {
    const next = !restricted
    setRestricted(next)
    await setNoteRestricted(note.id, note.workspace_id, next)
  }

  const titleTimer      = useRef<ReturnType<typeof setTimeout>>(undefined)
  const titleEditingRef = useRef(false)

  /**
   * Uploads into the workspace's image folder and returns what the note
   * stores: the image route, which checks access and signs a short-lived
   * URL (ADR-007). The server names the file from its type.
   */
  async function uploadImage(file: File): Promise<string> {
    if (!extensionFor(file.type)) throw new UnsupportedImageError()
    return uploadNoteImage(note.workspace_id, file)
  }

  function addImage(file: File, pos?: number) {
    uploadImage(file)
      .then((src) => insertImageUrl(src, pos))
      .catch((err) => {
        if (err instanceof UnsupportedImageError) {
          toast({ title: 'That image can’t go in a note', description: `Use a ${IMAGE_TYPES_LABEL} image`, tone: 'danger' })
          return
        }
        console.error(err)
        toast({ title: 'The image could not be uploaded', tone: 'danger' })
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
        class: 'prose focus:outline-hidden min-h-[60vh] py-1',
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

  const restrictedHelpId = useId()
  const saveWords = saveStatus === 'saved' ? 'Saved' : saveStatus === 'saving' ? 'Saving…' : 'Unsaved'

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Title and the note's controls */}
      <div className="shrink-0 px-4 pt-6 pb-3 md:px-10 md:pt-8">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <input
            type="text"
            aria-label="Title"
            value={title}
            onChange={handleTitleChange}
            onKeyDown={handleTitleKeyDown}
            onFocus={() => { titleEditingRef.current = true }}
            onBlur={handleTitleBlur}
            disabled={!canEdit}
            placeholder="Untitled"
            className="min-w-0 flex-1 basis-72 bg-transparent font-display text-h2 font-medium text-ink outline-none placeholder:text-muted disabled:cursor-default"
          />
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 pt-2">
            {canRestrict ? (
              <span title={RESTRICTED_HELP}>
                <Switch isSelected={restricted} onChange={handleRestrictedToggle} aria-describedby={restrictedHelpId}>
                  Restricted
                </Switch>
              </span>
            ) : restricted ? (
              <span className="flex items-center gap-1.5 text-small text-muted" title={RESTRICTED_HELP} aria-describedby={restrictedHelpId}>
                <RestrictedIcon />
                Restricted
              </span>
            ) : null}
            {(canRestrict || restricted) && (
              <span id={restrictedHelpId} className="sr-only">
                {RESTRICTED_HELP}
              </span>
            )}
            <PresenceBar provider={collab?.provider ?? null} />
            {inspector && (
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={inspector.open}
                onPress={() => inspector.setOpen(!inspector.open)}
              >
                <GraphIcon />
                Linked graph
              </Button>
            )}
            <span className={`text-small tabular-nums ${saveStatus === 'unsaved' ? 'text-danger' : 'text-muted'}`}>
              {saveWords}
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

      {/* Editor and the panels under it */}
      <div className="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-10">
        {/* relative: hidden inputs (the switches' checkboxes) stay inside this scroll area, not below the page */}
        <div className="relative min-w-0 flex-1 overflow-y-auto">
          {collab ? (
            <EditorContent editor={editor} />
          ) : loadError ? (
            <div role="alert" className="flex items-center gap-3 py-1 text-body text-muted">
              <span>{loadError}</span>
              <Button variant="secondary" size="sm" onPress={() => setLoadAttempt((n) => n + 1)}>
                Try again
              </Button>
            </div>
          ) : (
            <p className="py-1 text-body text-muted" aria-busy="true">Opening note</p>
          )}
          {/* Under the text, as wide as it: links on the left, tags and where it shows on the right */}
          <div className="mt-8 flex max-w-note flex-col gap-8 border-t border-line pt-6 pb-4 md:flex-row md:gap-10">
            <div className="min-w-0 flex-1">
              <NoteLinksPanel noteId={note.id} workspaceId={note.workspace_id} canEdit={canEdit} />
            </div>
            <div className="flex shrink-0 flex-col gap-6 md:w-64">
              <TagsPanel noteId={note.id} workspaceId={note.workspace_id} canEdit={canEdit} />
              <BoardPanel
                noteId={note.id}
                workspaceId={note.workspace_id}
                kanbanColumns={kanbanColumns}
                initialKanbanColumnId={note.kanban_column_id ?? null}
                initialOnTimeline={note.on_timeline ?? false}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

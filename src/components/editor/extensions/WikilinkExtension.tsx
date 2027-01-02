'use client'

import { Node, InputRule, mergeAttributes } from '@tiptap/core'
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from '@emilirgi/ui'
import { addLink } from '@/lib/actions/links'
import { createLinkedNote } from '@/lib/actions/notes'
import { fetchJson } from '@/lib/data/fetchJson'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import { workspaceRoute } from '@/lib/data/useWorkspaceData'
import { LinkDot } from '@/components/LinkDot'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface WikilinkAttrs {
  title: string
  noteId: string | null
  href: string | null
}

// ---------------------------------------------------------------------------
// React node view
// ---------------------------------------------------------------------------

/** The workspace and note being written, as the editor marks them on its element. */
function editorPlace(): { workspaceId: string; sourceNoteId: string } {
  const editorEl = document.querySelector('[data-workspace-id]')
  return {
    workspaceId: editorEl?.getAttribute('data-workspace-id') ?? '',
    sourceNoteId: editorEl?.getAttribute('data-note-id') ?? '',
  }
}

/**
 * A wikilink in the text: the note it names, linked; or a button to make it. In a read-only editor
 * (a viewer's) it finds the note to link to but changes nothing: no link saved, no text changed, and
 * no button to make a missing note. Exported for its tests.
 */
export function WikilinkView({ node, updateAttributes, editor }: NodeViewProps) {
  const attrs = node.attrs as WikilinkAttrs
  const router = useRouter()
  const readOnly = !editor.isEditable
  // In a read-only editor: where the note it names is, found but not written into the text.
  const [foundHref, setFoundHref] = useState<string | null>(null)
  const [resolving, setResolving] = useState(!attrs.noteId)
  // The lookup failed: shown as plain text, so a click can't make a second note of that name.
  const [unknown, setUnknown] = useState(false)
  const [creating, setCreating] = useState(false)
  const didResolve = useRef(false)

  const { title, noteId } = attrs
  const href = attrs.href ?? foundHref

  // A new wikilink: the note of that title (GET /api/w/[id]/notes/by-title), linked from this one.
  useEffect(() => {
    if (noteId || didResolve.current) return
    didResolve.current = true

    async function resolve() {
      const { workspaceId, sourceNoteId } = editorPlace()
      if (!workspaceId) { setResolving(false); return }

      let id: string | null
      try {
        ;({ id } = await fetchJson<{ id: string | null }>(workspaceRoute(workspaceId, `notes/by-title?title=${encodeURIComponent(title)}`)))
      } catch (error) {
        console.error('[wikilink] could not look up', { title, error })
        setUnknown(true)
        setResolving(false)
        return
      }
      if (!id) {
        // No note of that title (or more than one): shown as missing, not made until clicked
        setResolving(false)
        return
      }

      if (readOnly) {
        setFoundHref(`/workspace/${workspaceId}/note/${id}`)
        setResolving(false)
        return
      }

      if (sourceNoteId) {
        const result = await addLink(sourceNoteId, workspaceId, id)
        if (result.error === undefined) notifyWorkspaceChanged(workspaceId)
        else console.error('[wikilink] could not link', { title, error: result.error })
      }

      updateAttributes({ noteId: id, href: `/workspace/${workspaceId}/note/${id}` })
      setResolving(false)
    }

    void resolve()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function handleClick(e: React.MouseEvent) {
    e.preventDefault()
    if (href) router.push(href)
  }

  async function handleCreate(e: React.MouseEvent) {
    e.preventDefault()
    const { workspaceId, sourceNoteId } = editorPlace()
    if (!workspaceId) return

    setCreating(true)
    // The note and the link from this one, in one write.
    const result = await createLinkedNote(sourceNoteId || null, workspaceId, title)
    if (result.error !== undefined) {
      setCreating(false)
      toast({ title: `The note ${title} could not be made`, description: result.error, tone: 'danger' })
      return
    }

    const resolvedHref = `/workspace/${workspaceId}/note/${result.data.id}`
    notifyWorkspaceChanged(workspaceId)
    updateAttributes({ noteId: result.data.id, href: resolvedHref })
    router.push(resolvedHref)
  }

  return (
    <NodeViewWrapper as="span" className="wikilink-wrapper">
      {resolving || unknown || (readOnly && !href) ? (
        <span className="text-muted">{title}</span>
      ) : !href ? (
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating}
          title={`No note called “${title}” yet. Click to make it`}
          className="wikilink-missing"
        >
          {title}
        </button>
      ) : (
        <a href={href} onClick={handleClick} className="wikilink" data-wikilink={title}>
          <LinkDot />
          {title}
        </a>
      )}
    </NodeViewWrapper>
  )
}

// ---------------------------------------------------------------------------
// TipTap extension
// ---------------------------------------------------------------------------

const WIKILINK_INPUT_REGEX = /\[\[([^\[\]\n]+)\]\]$/

export const WikilinkExtension = Node.create({
  name: 'wikilink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      title: { default: '' },
      noteId: { default: null },
      href: { default: null },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-wikilink]',
        getAttrs: (el) => {
          const span = el as HTMLElement
          return {
            title: span.getAttribute('data-wikilink') ?? '',
            noteId: span.getAttribute('data-note-id') ?? null,
            href: span.getAttribute('data-href') ?? null,
          }
        },
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-wikilink': HTMLAttributes.title,
        'data-note-id': HTMLAttributes.noteId,
        'data-href': HTMLAttributes.href,
        class: 'wikilink',
      }),
      `[[${HTMLAttributes.title}]]`,
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(WikilinkView)
  },

  addInputRules() {
    return [
      new InputRule({
        find: WIKILINK_INPUT_REGEX,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        handler: ({ state, range, match }: any) => {
          const title = (match[1] as string | undefined)?.trim()
          if (!title) return null
          const wikiNode = this.type.create({ title, noteId: null, href: null })
          return state.tr.replaceWith(range.from, range.to, wikiNode)
        },
      }),
    ]
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void }, node: { attrs: WikilinkAttrs }) {
          state.write(`[[${node.attrs.title}]]`)
        },
        parse: {},
      },
    }
  },
})

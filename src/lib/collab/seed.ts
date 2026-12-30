import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import ImageExt from '@tiptap/extension-image'
import { Markdown } from 'tiptap-markdown'
import { prosemirrorJSONToYDoc } from 'y-prosemirror'
import * as Y from 'yjs'
import { WikilinkExtension } from '@/components/editor/extensions/WikilinkExtension'

/**
 * Turns a legacy note's Markdown into a Yjs update (ADR-003 §6), off-screen.
 * Browser only: the Markdown parser needs the DOM.
 *
 * The extensions must give the same schema as the live editor in NoteView.
 * Extensions that add no nodes or marks (placeholder, collaboration) are left out.
 */
export function buildSeedUpdate(markdown: string): Uint8Array {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({ history: false }),
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-' }),
      ImageExt.configure({ inline: false, allowBase64: false }),
      WikilinkExtension,
    ],
    content: markdown,
    editable: false,
  })
  try {
    // 'default' is the fragment TipTap's Collaboration extension binds to.
    const seedDoc = prosemirrorJSONToYDoc(editor.schema, editor.getJSON(), 'default')
    const update = Y.encodeStateAsUpdate(seedDoc)
    seedDoc.destroy()
    return update
  } finally {
    editor.destroy()
  }
}

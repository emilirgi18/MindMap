import ImageExt from '@tiptap/extension-image'
import { toAppImageSrc } from '@/lib/images'

/**
 * The image node for notes, shared by the live editor (NoteView) and the
 * off-screen seed editor, so both have the same schema. A public storage URL
 * of this project's image bucket is shown and parsed as the image route
 * (ADR-007), so it keeps working once the bucket is private.
 */
export const NoteImage = ImageExt.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (element: HTMLElement) => toAppImageSrc(element.getAttribute('src')),
        renderHTML: (attributes: { src?: string | null }) => ({ src: toAppImageSrc(attributes.src) }),
      },
    }
  },
}).configure({ inline: false, allowBase64: false })

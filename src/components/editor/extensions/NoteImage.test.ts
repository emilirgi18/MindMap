import { describe, expect, it, vi } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

const BASE = 'https://abcdefgh.supabase.co'
const WS = 'c6c70775-f682-4997-812d-e3d9c6a879ad'
const FILE = 'ac68921a-91ac-40f0-83b0-fac6432b0837.png'
const PUBLIC = `${BASE}/storage/v1/object/public/workspaces/${WS}/images/${FILE}`
const ROUTE = `/api/images/${WS}/${FILE}`

vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE)
const { NoteImage } = await import('./NoteImage')
const schema = getSchema([StarterKit, NoteImage])
const image = schema.nodes.image

/** Just enough of an <img> element for the parse rule. */
const img = (src: string) => ({ getAttribute: (name: string) => (name === 'src' ? src : null) }) as unknown as HTMLElement

describe('NoteImage', () => {
  it('keeps the node name and block placement the stored documents use', () => {
    expect(image.name).toBe('image')
    expect(image.isInline).toBe(false)
  })

  it('renders an old public URL as the image route, and the route as itself', () => {
    const rendered = (src: string) => (image.spec.toDOM!(image.create({ src })) as [string, Record<string, string>])[1].src
    expect(rendered(PUBLIC)).toBe(ROUTE)
    expect(rendered(ROUTE)).toBe(ROUTE)
    expect(rendered('https://example.com/cat.png')).toBe('https://example.com/cat.png')
  })

  it('parses an old public URL (pasted HTML, Markdown) as the image route', () => {
    const rule = image.spec.parseDOM!.find((r) => 'tag' in r && r.tag?.startsWith('img'))!
    const attrs = (src: string) => (rule.getAttrs as (el: HTMLElement) => Record<string, unknown>)(img(src))
    expect(attrs(PUBLIC).src).toBe(ROUTE)
    expect(attrs('https://example.com/cat.png').src).toBe('https://example.com/cat.png')
  })

  it('still refuses data URLs', () => {
    const rule = image.spec.parseDOM!.find((r) => 'tag' in r && r.tag?.startsWith('img'))!
    expect(rule.tag).toContain(':not([src^="data:"])')
  })
})

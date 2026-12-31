import { describe, expect, it } from 'vitest'
import { extensionFor, imagePath, imageSrc, isImageFileName, isWorkspaceId, toAppImageSrc } from './images'

const WS = 'c6c70775-f682-4997-812d-e3d9c6a879ad'
const FILE = 'ac68921a-91ac-40f0-83b0-fac6432b0837.png'
const BASE = 'https://abcdefgh.supabase.co'

describe('extensionFor', () => {
  it.each([
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['IMAGE/JPEG', 'jpg'],
    ['image/gif', 'gif'],
    ['image/webp', 'webp'],
  ])('%s → %s', (mime, ext) => {
    expect(extensionFor(mime)).toBe(ext)
  })

  it.each(['image/svg+xml', 'image/heic', 'text/html', ''])('refuses %j', (mime) => {
    expect(extensionFor(mime)).toBeNull()
  })
})

describe('names and paths', () => {
  it('accepts a uuid with a short extension, and nothing else', () => {
    expect(isImageFileName(FILE)).toBe(true)
    expect(isImageFileName('AC68921A-91AC-40F0-83B0-FAC6432B0837.JPEG')).toBe(true)
    for (const bad of ['', 'photo.png', `${FILE}.png`, `../${FILE}`, FILE.replace('.png', ''), FILE.replace('.png', '.toolongext'), `${FILE}%00`]) {
      expect(isImageFileName(bad)).toBe(false)
    }
    expect(isWorkspaceId(WS)).toBe(true)
    expect(isWorkspaceId('w1')).toBe(false)
  })

  it('builds the storage path and the route path', () => {
    expect(imagePath(WS, FILE)).toBe(`${WS}/images/${FILE}`)
    expect(imageSrc(WS, FILE)).toBe(`/api/images/${WS}/${FILE}`)
  })
})

describe('toAppImageSrc', () => {
  const publicUrl = `${BASE}/storage/v1/object/public/workspaces/${WS}/images/${FILE}`

  it("maps this project's public bucket URL to the route", () => {
    expect(toAppImageSrc(publicUrl, BASE)).toBe(`/api/images/${WS}/${FILE}`)
    expect(toAppImageSrc(publicUrl, `${BASE}/`)).toBe(`/api/images/${WS}/${FILE}`)
  })

  it.each([
    ['the route itself', `/api/images/${WS}/${FILE}`],
    ['another project', publicUrl.replace('abcdefgh', 'otherproj')],
    ['another bucket', publicUrl.replace('/public/workspaces/', '/public/avatars/')],
    ['a signed URL', `${BASE}/storage/v1/object/sign/workspaces/${WS}/images/${FILE}?token=x`],
    ['a query string', `${publicUrl}?download=1`],
    ['a path outside images', `${BASE}/storage/v1/object/public/workspaces/${WS}/other/${FILE}`],
    ['an external image', 'https://example.com/cat.png'],
    ['a data URL', 'data:image/png;base64,AAAA'],
  ])('leaves %s alone', (_label, src) => {
    expect(toAppImageSrc(src, BASE)).toBe(src)
  })

  it('passes empty values through and maps nothing without a project URL', () => {
    expect(toAppImageSrc(null, BASE)).toBeNull()
    expect(toAppImageSrc(undefined, BASE)).toBeNull()
    expect(toAppImageSrc('', BASE)).toBe('')
    expect(toAppImageSrc(publicUrl, undefined)).toBe(publicUrl)
  })
})

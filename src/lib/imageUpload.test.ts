import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createImageUpload = vi.fn()
vi.mock('@/lib/actions/images', () => ({ createImageUpload: (...args: unknown[]) => createImageUpload(...args) }))

const { ImageUploadError, uploadNoteImage } = await import('./imageUpload')

const UPLOAD = {
  url: 'https://abcdefgh.supabase.co/storage/v1/object/upload/sign/workspaces/w/images/f.png?token=t',
  headers: { 'content-type': 'image/png', 'cache-control': 'max-age=3600' },
  src: '/api/images/w/f.png',
}
const file = () => new File([new Uint8Array([137, 80, 78, 71])], 'holiday.png', { type: 'image/png' })
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  createImageUpload.mockReset().mockResolvedValue({ data: UPLOAD })
  fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('uploadNoteImage', () => {
  it('asks the server where to put the file, PUTs the raw file there, and returns what the note stores', async () => {
    const f = file()
    expect(await uploadNoteImage('w', f)).toBe('/api/images/w/f.png')
    expect(createImageUpload).toHaveBeenCalledWith('w', 'image/png')
    expect(fetchMock).toHaveBeenCalledWith(UPLOAD.url, { method: 'PUT', headers: UPLOAD.headers, body: f })
  })

  it('sends nothing to storage when the server refuses, and says why', async () => {
    createImageUpload.mockResolvedValue({ error: "You don't have permission to do that." })
    const upload = uploadNoteImage('w', file())
    await expect(upload).rejects.toBeInstanceOf(ImageUploadError)
    await expect(upload).rejects.toThrow("You don't have permission to do that.")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails, with nothing for the note, when storage doesn’t take the file', async () => {
    fetchMock.mockResolvedValue(new Response('{"error":"invalid_mime_type"}', { status: 415 }))
    await expect(uploadNoteImage('w', file())).rejects.toThrow('The image store answered 415.')
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(uploadNoteImage('w', file())).rejects.toThrow('Failed to fetch')
  })
})

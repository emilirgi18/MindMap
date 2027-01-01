import { afterEach, describe, expect, it, vi } from 'vitest'
import { Forbidden, Unauthorized } from '@/server/errors'

const imageUploadForCurrentUser = vi.fn()
vi.mock('@/server/services/images', () => ({ imageUploadForCurrentUser: (...args: unknown[]) => imageUploadForCurrentUser(...args) }))

const { createImageUpload } = await import('./images')

afterEach(() => {
  imageUploadForCurrentUser.mockReset()
  vi.restoreAllMocks()
})

describe('createImageUpload', () => {
  it('passes the arguments through, as they came, and answers the upload', async () => {
    const upload = { url: 'https://storage.example/u?token=t', headers: { 'content-type': 'image/png' }, src: '/api/images/w/f.png' }
    imageUploadForCurrentUser.mockResolvedValue(upload)
    expect(await createImageUpload('w', 'image/png')).toEqual({ data: upload })
    expect(imageUploadForCurrentUser).toHaveBeenCalledWith('w', 'image/png')
  })

  it('answers the message of a refusal', async () => {
    imageUploadForCurrentUser.mockRejectedValueOnce(new Forbidden()).mockRejectedValueOnce(new Unauthorized())
    expect(await createImageUpload('w', 'image/png')).toEqual({ error: "You don't have permission to do that." })
    expect(await createImageUpload('w', 'image/png')).toEqual({ error: 'Please sign in again.' })
  })

  it('answers a fault generically, and logs it as storage, by name only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    imageUploadForCurrentUser.mockRejectedValue(Object.assign(new Error('bucket secret-thing'), { name: 'StorageApiError' }))
    expect(await createImageUpload('w', 'image/png')).toEqual({ error: 'Something went wrong. Try again.' })
    expect(String(logged.mock.calls[0][0])).toMatch(/^\[storage\] unexpected StorageApiError/)
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret-thing')
  })
})

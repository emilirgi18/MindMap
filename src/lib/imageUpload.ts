import { createImageUpload } from '@/lib/actions/images'

// The browser's half of an image upload (ADR-007): ask the server where the
// file may go, PUT the raw file there, and return what the note stores.
// Nothing is added to the note unless the file landed.

export class ImageUploadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageUploadError'
  }
}

/** Uploads one image into the workspace and returns the note's `src` for it. */
export async function uploadNoteImage(workspaceId: string, file: File): Promise<string> {
  const result = await createImageUpload(workspaceId, file.type)
  if (result.error !== undefined) throw new ImageUploadError(result.error)
  const { url, headers, src } = result.data
  const response = await fetch(url, { method: 'PUT', headers, body: file })
  if (!response.ok) throw new ImageUploadError(`The image store answered ${response.status}.`)
  return src
}

// Where note images live and how notes link to them (ADR-007). Notes store
// the app route, never a storage URL: the route checks the session and
// workspace membership, then redirects to a short-lived signed URL.

export const IMAGE_BUCKET = 'workspaces'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_RE = new RegExp(`^${UUID}$`, 'i')
// Uploads before ADR-007 took the extension from the file name, so accept
// any short alphanumeric one. The shape rules out paths and dots.
const FILE_RE = new RegExp(`^${UUID}\\.[a-z0-9]{1,8}$`, 'i')
const PUBLIC_PATH_RE = new RegExp(`^/storage/v1/object/public/${IMAGE_BUCKET}/(${UUID})/images/(${UUID}\\.[a-z0-9]{1,8})$`, 'i')

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** The image types a note takes, for a file picker's `accept`. */
export const IMAGE_TYPES = Object.keys(EXTENSIONS)

/** The kinds of image a note can hold, for messages. */
export const IMAGE_TYPES_LABEL = 'JPEG, PNG, GIF or WebP'

/** The file extension for an image type, or null when notes don't take that type (SVG included). */
export function extensionFor(mime: string): string | null {
  return EXTENSIONS[mime.toLowerCase()] ?? null
}

export function isWorkspaceId(value: string): boolean {
  return UUID_RE.test(value)
}

/** `<uuid>.<ext>`, the only file name the image route serves. */
export function isImageFileName(value: string): boolean {
  return FILE_RE.test(value)
}

/** The object's path inside the bucket. */
export function imagePath(workspaceId: string, file: string): string {
  return `${workspaceId}/images/${file}`
}

/** What a note stores: a same-origin path, so the browser sends the session cookie. */
export function imageSrc(workspaceId: string, file: string): string {
  return `/api/images/${workspaceId}/${file}`
}

/**
 * Maps a public URL of this project's image bucket (stored before ADR-007,
 * or inserted by a tab still running the old code) to the image route.
 * Any other value comes back unchanged.
 */
export function toAppImageSrc(
  src: string | null | undefined,
  supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): string | null {
  if (!src) return src ?? null
  if (!supabaseUrl || !/^https?:\/\//i.test(src)) return src
  let url: URL
  let base: URL
  try {
    url = new URL(src)
    base = new URL(supabaseUrl)
  } catch {
    return src
  }
  if (url.origin !== base.origin || url.search || url.hash) return src
  const match = PUBLIC_PATH_RE.exec(url.pathname)
  return match ? imageSrc(match[1], match[2]) : src
}

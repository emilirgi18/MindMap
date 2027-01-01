import 'server-only'
import type { Kysely } from 'kysely'
import { parseId } from '@/lib/data/ids'
import { extensionFor, imagePath, imageSrc, IMAGE_TYPES_LABEL, isImageFileName } from '@/lib/images'
import { requireUser, type CurrentUser } from '@/server/auth'
import { getDb, type Database } from '@/server/db'
import { newId } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import { openWorkspace } from '@/server/repos/scope'
import { getStorage, type StoragePort, type UploadUrl } from '@/server/storage'

// Note images (ADR-007, architect file). Uploads: the app checks
// `image.upload`, names the file, and hands the browser a URL for that one
// file. Reads: the image route checks `workspace.view`, then redirects to a
// URL signed for an hour. The store never decides who may do what.

/** A signed read lasts an hour; the route lets the browser keep it a little less. */
export const IMAGE_READ_SECONDS = 3600

/** Where the browser PUTs the file, and what the note stores once it has. */
export interface ImageUpload extends UploadUrl {
  readonly src: string
}

/**
 * A URL for one new image in the workspace, for an owner, admin or editor.
 * The name is a new id and the type's own extension, never the file's name.
 */
export async function prepareImageUpload(
  db: Kysely<Database>,
  storage: StoragePort,
  user: CurrentUser,
  workspaceId: unknown,
  contentType: unknown,
): Promise<ImageUpload> {
  const id = parseId(workspaceId)
  if (id === null) throw new NotFound()
  const type = typeof contentType === 'string' ? contentType.toLowerCase() : ''
  const ext = extensionFor(type)
  if (ext === null) throw new BadRequest(`Use a ${IMAGE_TYPES_LABEL} image.`)

  const w = await openWorkspace(db, user, id)
  w.require('image.upload')

  const file = `${newId()}.${ext}`
  const upload = await storage.createUploadUrl(imagePath(id, file), type)
  return { url: upload.url, headers: upload.headers, src: imageSrc(id, file) }
}

/**
 * A URL that reads the image for an hour, for any approved member, viewers
 * included. NotFound alike for a bad path, a workspace the user isn't in and
 * a file that isn't there, so nobody learns which exist.
 */
export async function signImageRead(
  db: Kysely<Database>,
  storage: StoragePort,
  user: CurrentUser,
  workspaceId: string,
  file: string,
): Promise<string> {
  const id = parseId(workspaceId)
  if (id === null || !isImageFileName(file)) throw new NotFound()
  await openWorkspace(db, user, id)
  const url = await storage.createReadUrl(imagePath(id, file), IMAGE_READ_SECONDS)
  if (url === null) throw new NotFound()
  return url
}

// For the action and the route, which never get the database (staff file).

/** prepareImageUpload for the signed-in user. */
export async function imageUploadForCurrentUser(workspaceId: unknown, contentType: unknown): Promise<ImageUpload> {
  const user = await requireUser()
  return prepareImageUpload(getDb(), getStorage(), user, workspaceId, contentType)
}

/**
 * signImageRead for the signed-in user. A malformed path is NotFound before
 * the session is read, as it was before Better Auth.
 */
export async function imageReadUrlForCurrentUser(workspaceId: string, file: string): Promise<string> {
  if (parseId(workspaceId) === null || !isImageFileName(file)) throw new NotFound()
  const user = await requireUser()
  return signImageRead(getDb(), getStorage(), user, workspaceId, file)
}

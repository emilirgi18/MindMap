'use server'

import { toActionResult, type ActionResult } from '@/server/errors'
import { imageUploadForCurrentUser, type ImageUpload } from '@/server/services/images'

/**
 * Where the browser sends one new image for this workspace (ADR-007), and
 * what the note stores once it has. Owners, admins and editors only.
 */
export async function createImageUpload(workspaceId: unknown, contentType: unknown): Promise<ActionResult<ImageUpload>> {
  return toActionResult(() => imageUploadForCurrentUser(workspaceId, contentType), '[storage]')
}

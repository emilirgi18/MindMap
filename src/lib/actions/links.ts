'use server'

import type { ActionResult } from '@/server/errors'
import * as links from '@/server/repos/links'
import { actionWrite } from '@/server/services/writes'

// Link writes (DL-T19), in place of the links panel's and the wikilinks'
// own writes. Both notes must be ones the user can see, in this workspace.
// The panels reload their own links, so the page stays as it is.

/** Links one note to another. A link that exists already changes nothing. */
export async function addLink(sourceId: unknown, workspaceId: unknown, targetId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => links.add(w, sourceId as string, targetId as string), { refresh: false })
}

/** Removes a link. One already gone changes nothing. */
export async function removeLink(sourceId: unknown, workspaceId: unknown, targetId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => links.remove(w, sourceId as string, targetId as string), { refresh: false })
}

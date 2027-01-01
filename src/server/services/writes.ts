import 'server-only'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/server/auth'
import { getDb } from '@/server/db'
import { BadRequest, NotFound, toActionResult, type ActionResult } from '@/server/errors'
import { openSite, writeWorkspace, type SiteScope, type WorkspaceWriter } from '@/server/repos/scope'

// How a server action writes (DL-T19): as the signed-in user, in one
// writeWorkspace transaction on the workspace it names. Actions can't reach
// the database themselves (the boundary rule). The repositories check the
// role, the ids and the names; what comes from the browser is checked for
// its type here first, where a repository would only see TypeScript's word
// for it.

export interface WriteOptions {
  /**
   * Refresh the workspace's pages once the write has landed, as today's
   * actions do. Off for writes made while typing, such as a title, which
   * would otherwise re-render the page on every pause.
   */
  refresh?: boolean
}

/** Runs `fn` in writeWorkspace as the signed-in user. */
export async function writeAsCurrentUser<T>(workspaceId: unknown, fn: (w: WorkspaceWriter) => Promise<T>): Promise<T> {
  const user = await requireUser()
  return writeWorkspace(getDb(), user, typeof workspaceId === 'string' ? workspaceId : '', fn)
}

/** Runs `fn` on the site admin's pages as the signed-in user (DL-T21). NotFound for anyone but ADMIN_USER_ID. */
export async function siteAsCurrentUser<T>(fn: (s: SiteScope) => Promise<T>): Promise<T> {
  return fn(await openSite(getDb(), await requireUser()))
}

/**
 * An action's whole write: `{ data }` or `{ error }` (toActionResult), and
 * the workspace's pages refreshed after a write that landed.
 */
export async function actionWrite<T>(
  workspaceId: unknown,
  fn: (w: WorkspaceWriter) => Promise<T>,
  { refresh = true }: WriteOptions = {},
): Promise<ActionResult<T>> {
  let landedIn: string | null = null
  const result = await toActionResult(() =>
    writeAsCurrentUser(workspaceId, async (w) => {
      const value = await fn(w)
      landedIn = w.workspaceId
      return value
    }),
  )
  // After the commit, and with the id as the scope parsed it.
  if (refresh && result.error === undefined && landedIn !== null) revalidatePath(`/workspace/${landedIn}`, 'layout')
  return result
}

/** A yes or no from the browser. */
export function flagArg(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new BadRequest('Expected yes or no.')
  return value
}

/** An id that may be left out: null for none (the top level), NotFound for anything but a string. */
export function optionalIdArg(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new NotFound()
  return value
}

/** Tags to add and remove, `{ add?: string[], remove?: string[] }`. The repository checks each name. */
export function tagChangesArg(value: unknown): { add?: string[]; remove?: string[] } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected tags to add and remove.')
  const { add, remove } = value as Record<string, unknown>
  const list = (v: unknown): string[] | undefined => {
    if (v === undefined) return undefined
    if (!Array.isArray(v)) throw new BadRequest('Expected tags to add and remove.')
    return v as string[]
  }
  return { add: list(add), remove: list(remove) }
}

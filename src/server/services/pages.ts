import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { currentAccount, type Account } from '@/server/auth/account'
import { getDb } from '@/server/db'
import { Forbidden, NotFound } from '@/server/errors'
import { openSite, openWorkspace, type SiteScope, type WorkspaceReader } from '@/server/repos/scope'

// How a page reads (DL-T23): as the signed-in account, read fresh. Pages get
// no database (staff file), and answer with Next's own pages: sign-in for
// nobody, /pending while the site admin hasn't let the user in, and
// notFound() for anything they may not see, so a page never shows that it
// exists. Any other error goes to the error page.

/** The signed-in, approved account. */
export async function pageAccount(): Promise<Account> {
  const account = await currentAccount()
  if (!account) redirect('/login')
  if (!account.approved) redirect('/pending')
  return account
}

async function orNotFound<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (err) {
    if (err instanceof NotFound || err instanceof Forbidden) notFound()
    throw err
  }
}

/** A workspace page's read, on openWorkspace as the approved account. */
export async function pageRead<T>(workspaceId: string, fn: (r: WorkspaceReader) => Promise<T>): Promise<T> {
  const account = await pageAccount()
  return orNotFound(async () => fn(await openWorkspace(getDb(), account, workspaceId)))
}

/** A site admin page's read, on openSite: notFound() for anyone but ADMIN_USER_ID. */
export async function sitePageRead<T>(fn: (s: SiteScope) => Promise<T>): Promise<T> {
  const account = await pageAccount()
  return orNotFound(async () => fn(await openSite(getDb(), account)))
}

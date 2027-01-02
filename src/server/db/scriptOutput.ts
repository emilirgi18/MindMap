import 'server-only'
import type { DbConfig } from './index.ts'

// What the database scripts print about where they point and what failed.
// Neither ever prints a credential or a database message: a message can
// quote row data (Postgres's "invalid input syntax for type uuid: …", say).

/** Where a script points: the engine, host, port and database, without credentials. */
export function describeTarget({ dialect, url }: DbConfig): string {
  if (dialect === 'sqlite') return `sqlite ${url.replace(/^file:/, '')}`
  const parsed = new URL(url)
  return `${dialect} ${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}`
}

/** Messages this code writes itself, which name tables, columns and files, never values. */
const OWN_MESSAGE = /^\[(db|export|drift|import|access)\] /

/**
 * The error's name and code only. When this code wrote the message, the
 * message, with the name and code of the database error underneath, if any.
 */
export function describeError(error: unknown): string {
  type Described = { name?: string; code?: unknown; message?: string; cause?: unknown }
  const top = (error ?? {}) as Described
  const own = typeof top.message === 'string' && OWN_MESSAGE.test(top.message) ? top.message : null
  let e = top
  while (e.cause && !e.code) e = e.cause as Described
  // The reverse switch's own refusal lists ids only, and says what to change.
  if (e.code === 'P0001' && e.message?.startsWith('reverse switch refused')) return e.message
  const what = `${e.name ?? 'Error'}${e.code ? ` ${String(e.code)}` : ''}`
  if (!own) return what
  return e === top ? own : `${own} (${what})`
}

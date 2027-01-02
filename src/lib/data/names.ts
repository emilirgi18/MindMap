// Names and titles from forms and requests, checked by hand (staff file:
// no schema library). Shared with client components, so it imports nothing.

/** The sidebar's name fields allow 80 characters (TreeDialogs, NewWorkspaceDialog). */
export const FOLDER_NAME_MAX = 80
/** No limit on screen today; this keeps a title well inside MySQL's TEXT. */
export const NOTE_TITLE_MAX = 500
/** The new workspace dialog allows 80 characters (NewWorkspaceDialog). */
export const WORKSPACE_NAME_MAX = 80
/** The board's column name field allows 60 characters (ColumnDialogs). */
export const COLUMN_NAME_MAX = 60
/** The tags column is varchar(100) on MySQL. */
export const TAG_NAME_MAX = 100
/** A person's own name, as Better Auth's update-user may set it (S-DL-3). Like a workspace's. */
export const PERSON_NAME_MAX = 80
export const DEFAULT_NOTE_TITLE = 'Untitled'
export const DEFAULT_FOLDER_NAME = 'New folder'
/** Everyone's own workspace, made at sign-up, as today's trigger names it. */
export const PERSONAL_WORKSPACE_NAME = 'My Notes'

const CONTROL = /[\u0000-\u001f\u007f]/

/** A name: trimmed, 1 to `max` characters, no control characters. Null otherwise. */
export function parseName(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  return name.length > 0 && name.length <= max && !CONTROL.test(name) ? name : null
}

/**
 * A note title as typed: spaces kept, since it saves while the user types,
 * and empty allowed (screens show "Untitled"). At most NOTE_TITLE_MAX
 * characters, no control characters. Null otherwise.
 */
export function parseTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return value.length <= NOTE_TITLE_MAX && !CONTROL.test(value) ? value : null
}

/**
 * A tag as stored: trimmed and in lower case, as TagsPanel does today, so
 * "Work" and "work" are one tag. 1 to TAG_NAME_MAX characters, no control
 * characters. Null otherwise.
 */
export function parseTag(value: unknown): string | null {
  const name = parseName(value, TAG_NAME_MAX)
  return name === null ? null : name.toLowerCase()
}

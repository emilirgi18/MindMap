// Stored values to the words screens show (platform-upgrade spec §5, general-notes
// spec §4). Screens never spell out a stored role or type: the stored values
// change in the data-layer work, and only this file changes with them.

/** A workspace role as shown. Takes today's values and the data-layer ones. */
export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case 'owner':
      return 'Owner'
    case 'dm':
    case 'admin':
      return 'Admin'
    case 'player':
    case 'editor':
      return 'Editor'
    case 'viewer':
      return 'Viewer'
    default:
      return 'Member'
  }
}

/** Who can see a note: `notes.dm_only` today, `notes.restricted` after data-layer. */
export function visibilityLabel(restricted: boolean): string {
  return restricted ? 'Restricted' : 'All members'
}

/** What a restricted note means, for help text beside the switch. */
export const RESTRICTED_HELP = 'Only owners and admins can see it'

/** A workspace's kind: `campaign` today, `shared` after data-layer. */
export function workspaceTypeLabel(type: string | null | undefined): string {
  return type === 'personal' ? 'Personal' : 'Shared'
}

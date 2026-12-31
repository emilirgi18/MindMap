// The stored values for workspace roles and types, listed once (staff file,
// "Enum values"). Shared with client components, so it imports nothing.
//
// Migrations copy these lists into CHECK constraints on Postgres and MySQL;
// roles.contract.test.ts proves the two agree. SQLite has no such CHECKs, so
// the parse functions below are the check there, and everywhere else they
// turn an unknown or retired value (`dm`, `player`, `campaign`) into null.
// Words for screens come from src/lib/labels.ts, never from here.

export const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const
export type Role = (typeof ROLES)[number]

/** The roles a role change can give. The owner keeps that role: ownership doesn't move (spec §7). */
export const ASSIGNABLE_ROLES = ['admin', 'editor', 'viewer'] as const satisfies readonly Role[]
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number]

/** The roles an invite can carry. Admin is given only by a role change. */
export const INVITE_ROLES = ['editor', 'viewer'] as const satisfies readonly Role[]
export type InviteRole = (typeof INVITE_ROLES)[number]
export const DEFAULT_INVITE_ROLE: InviteRole = 'editor'

export const WORKSPACE_TYPES = ['personal', 'shared'] as const
export type WorkspaceType = (typeof WORKSPACE_TYPES)[number]

function parser<T extends string>(values: readonly T[]): (value: unknown) => T | null {
  const known: ReadonlySet<string> = new Set(values)
  return (value) => (typeof value === 'string' && known.has(value) ? (value as T) : null)
}

/** A stored or submitted role, or null when it isn't one. */
export const parseRole: (value: unknown) => Role | null = parser(ROLES)
/** A role a role change may give, or null. */
export const parseAssignableRole: (value: unknown) => AssignableRole | null = parser(ASSIGNABLE_ROLES)
/** A role an invite may carry, or null. */
export const parseInviteRole: (value: unknown) => InviteRole | null = parser(INVITE_ROLES)
/** A stored workspace type, or null. */
export const parseWorkspaceType: (value: unknown) => WorkspaceType | null = parser(WORKSPACE_TYPES)

import 'server-only'

// The start of AuthPort (spec §11). Code asks this module who is signed in;
// which provider answers is an adapter detail. Supabase Auth today; the
// data-layer work can switch the export to another adapter (Better Auth).

export interface CurrentUser {
  id: string
}

export { getCurrentUser } from './currentUser.supabase'

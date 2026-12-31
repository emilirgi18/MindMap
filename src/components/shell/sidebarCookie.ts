// Whether the sidebar is folded to its strip. A plain module (no 'use client'),
// so the workspace layout reads the same name on the server and the first HTML
// is already right.

export const SIDEBAR_COOKIE = 'mm_sidebar'

export function sidebarCookie(folded: boolean): string {
  return `${SIDEBAR_COOKIE}=${folded ? 'folded' : 'full'}; path=/; max-age=31536000; samesite=lax`
}

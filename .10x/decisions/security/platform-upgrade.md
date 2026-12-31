# Security: platform-upgrade

## R1-T5 (2026-12-31): the proxy had never run
- **Finding.** `middleware.ts` (later `proxy.ts`) was at the repo root while the app is in `src/app`. Next only looks next to the `app` folder, so the file never ran, from the initial commit until now. Checked in the build code of Next 14.2.21 and 16.5.3, and in the empty proxy manifest.
- **Exposure: none found.** Every table's RLS calls `is_approved()`, and the doc route checks approval itself. The home page and the workspace layout redirect signed-out users, and the admin layout and admin actions check `ADMIN_USER_ID`. What an unapproved user could reach was the empty workspace shell.
- **Fixed** (ADR-005):
  - The proxy runs from `src/proxy.ts` and verifies the session with `getClaims()`: locally, ES256 key, signature and expiry. It refreshes expired tokens, and the refreshed cookies reach the browser on redirects too.
  - Responses that set auth cookies carry `Cache-Control: private, no-store` (from `@supabase/ssr` 0.12).
  - The workspace layout sends unapproved users to `/pending`.
  - API routes are not redirected; they keep answering 401/403.
- **Checked:**
  - Signed out, every page redirects to `/login?next=…`.
  - A forged ES256 token with a far-future expiry is refused.
  - `next` can't leave the site: the callback only accepts values starting with `/` and puts the site's origin in front.
  - Unit tests cover cookies and headers on every redirect, the admin gate and the layout's approval guard.
- **Accepted:** the proxy trusts a token until it expires (≤1 h) after a sign-out elsewhere. Pages still call `getUser()`, which asks the Auth server.
- **For R1-T6's review:** sign-out and sign-in done by the user; a real token expiry (the proxy should answer with `Set-Cookie`); a top-level route added later must check approval itself (ADR-005).

## R1-T6 (2026-12-31): review
- Report: `.10x/reviews/2026-12-31-platform-upgrade-r1-security-review.md`. No blockers.
- Audit: 4 production findings (1 moderate, 3 high) against 6 on `main` (1 critical, 5 high). All four were already on `main`. The three highs (`prosemirror-view`, `markdown-it`, `linkify-it`) run only in the browser editor, and compatible fixes exist. Recommended as their own small change with an editor re-check.
- S-R1-1 (pre-existing, medium): the live `workspaces` bucket is public, so an image URL works without a session (discovery item 7 confirmed). Needs a private bucket and signed URLs; its own task.
- S-R1-2 (pre-existing, low): the refresh broadcast channel is public. It carries no content.

## R2-T9 (2026-12-31): board and timeline reorders reach other workspaces (S-R2-1, MED, live)
- `reorderKanbanNotes(workspaceId, updates)` and `reorderTimeline(workspaceId, ids)` in `src/lib/actions/kanban.ts` call `assertMember(workspaceId)`, then update `notes` with `createAdminClient()` (service role, no RLS) filtered by `id` only. Nothing ties the note ids, or `reorderKanbanNotes`'s `columnId`, to `workspaceId`.
- Effect: any approved member of any workspace who knows a note's id elsewhere can set that note's `kanban_column_id`, `kanban_position` and `timeline_position`, restricted notes included. No content is read or changed; it scrambles another workspace's board and timeline. Note ids are UUIDs, but they show in URLs and links.
- `moveNoteToColumn` reindexes by id too, but with the RLS client, so it can only touch notes the caller may update anyway.
- Fix: `.eq('workspace_id', workspaceId)` on both updates, and check that `columnId` is a column of `workspaceId` (or null) before writing. Small enough to ship alone to `main`; it doesn't depend on release 2.
- **Fixed and live (2026-12-31):** `aba8a57` on branch `claude/hungry-greider-1a0540`, merged into `main` as `a117767` and pushed. Both service-role updates also match `workspace_id`. Before writing anything, `reorderKanbanNotes` checks that every non-null `columnId` is a `kanban_columns` row of `workspaceId`; if one isn't, it returns `{ error: 'Column not in this workspace' }` and writes nothing (a null column still takes a note off the board). `moveNoteToColumn` gets the same column check, and its position lookup and reindex match `workspace_id`; so does `deleteKanbanColumn`'s unassign. Tests: `src/lib/actions/kanban.test.ts` runs the actions on an in-memory Supabase stand-in (19 tests, 12 fail on the old code). Left as is: within one workspace the service-role reorders can still move a `dm_only` note that a player can't see, given its id (positions only, no content).


## R2-T17 (2026-12-31): release 2 review
Report: `.10x/reviews/2026-12-31-platform-upgrade-r2-security-review.md`. No blockers.
- Release 2 adds no route, no migration and no proxy change. Server code changed only in four action files, and each change narrows what an action does: site admin actions return `{ error }` instead of throwing and say when nothing matched, the site admin can't revoke their own access, `deleteWorkspace` deletes shared workspaces only, `revokeInvite` also matches `workspace_id`, `changeMember` takes only the roles `dm` and `player` and still leaves the rest to RLS, and `setFolderParent` refuses a folder inside itself.
- The diff adds no `dangerouslySetInnerHTML`, `eval` or link `target`; the only new environment read is `ADMIN_USER_ID`, on the server.
- `npm audit --omit=dev`: 0 vulnerabilities. S-R2-1 is fixed and live, and merged into this branch.

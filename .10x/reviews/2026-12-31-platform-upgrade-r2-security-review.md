# Security review: platform-upgrade, release 2 (2026-12-31)
Branch `platform-redesign` at `5a6f2d0`, compared with `main` at `e6567c5`.

Verdict: **no blockers.** Release 2 is a redesign of the screens. It adds no route, migration or proxy change, and the server code it changes now refuses more than before.

## What changed on the server
| File | Change | Effect |
|---|---|---|
| `src/lib/actions/admin.ts` | The admin check returns the caller's id or null; every action returns `{ error }` instead of throwing, and says "Not found" when nothing matched | Same access rule (`ADMIN_USER_ID`, read on the server). Failures show to the admin instead of failing silently |
| | `setUserApproved` refuses to revoke the site admin's own access | The admin can't lock themselves out |
| | `deleteWorkspace` deletes only `type = 'campaign'` rows, then removes the workspace's images (from `main`) | A personal workspace can't be deleted here, and its images are never touched (tested) |
| `src/lib/actions/invites.ts` | `revokeInvite` also matches `workspace_id` and reports what happened | Before, it deleted by id alone and relied on RLS. Now the workspace in the URL must match too |
| `src/lib/actions/members.ts` | `changeMember` (the kit's form) takes the roles `dm` and `player` only; RLS still decides who may change whom | No way to hand out `owner` through this form; a refused change says so |
| `src/lib/actions/folders.ts` | `setFolderParent` refuses a folder inside itself or inside one of its own folders | Stops a loop another tab could otherwise create |

## Checks
- The diff adds no `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `new Function`, and no link with a `target` (the one `target` is the board's drop indicator).
- The only new environment reads are `ADMIN_USER_ID`, both on the server: the admin actions, and the workspace layout, which decides whether the account menu shows the site admin link.
- Sign-in's `next`: `/login?next=//example.com` goes home (checked at R2-T15). The auth callback, unchanged, prefixes the site's own origin.
- `npm audit --omit=dev`: 0 vulnerabilities.
- S-R2-1 (board and timeline reorders reached other workspaces' notes) is fixed, live on `main` since `a117767`, and merged into this branch.

## Still open, not release 2
- The live database has drifted from the migrations (see migration 000009's comment).
- Images of workspaces deleted outside the app stay in storage: an owner's delete through the REST API, and the profile-delete trigger. `scripts/count-orphaned-images.mjs` counts them.

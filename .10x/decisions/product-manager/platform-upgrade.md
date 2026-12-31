# Product Manager: platform-upgrade (2026-12-31)
Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`

## Problem
MindMap looks like generated UI (dark slate, orange everywhere, uppercase labels, mixed icons, looping motion) and still speaks the old tabletop-RPG language (DM, player, DM only, campaign). The user's kit can't be used until the platform is upgraded.

## Who
The nine approved members on production, writing alone and together; the owner, who maintains the app alongside other apps on the same stack.

## Stories
- After release 1, as a member, everything works exactly as before: sign-in, notes, live co-editing, board, timeline, graphs, members, invites, admin.
- After release 2, as a member, every screen is calm and readable in Parchment, with the same features in the same places.
- As a keyboard user, I can reach every control and see where focus is, including moving board cards and tree items.
- As a member of a shared workspace, the roles read as Owner, Admin and Editor, and a hidden note reads as Restricted.
- As a site admin, the admin pages are one click away under "Site admin" in the account menu.
- On a phone, the sidebar folds away and notes stay readable.

## Scope
In: everything in spec §4 and §5. Out: spec §6 (Files page, the viewer role and stored role renames, TipTap 3, dark theme, ESLint, the image-URL fix, timeline dates, new features).

## Success criteria
- Both releases deploy to production without a rollback.
- Release 1: no visible difference in before-and-after screenshots; the `yjs-sync` two-tab checks pass.
- Release 2: `npx ui-contrast` passes; every screen keyboard-reachable with visible focus; the board test pass succeeds; the user approves every screen on the preview at desktop and phone width.
- No member reports lost work or a missing feature after either release.

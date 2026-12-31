# Product Manager: data-layer (2026-12-31)
Spec: `.10x/specs/2026-12-31-data-layer-design.md` (approved by the user, 2026-12-31)

## Problem
- **Sharing:** a workspace can't be shared read-only, and only one person can help the owner run it (one DM).
- **Old names:** the stored names still say campaign, DM and player. Screens hide that through `src/lib/labels.ts`.
- **Behind the scenes:** the database can't move off Supabase, and the access rules are spread across the browser, the pages and the database. That is where every serious security finding came from.

## Who
- **The nine approved members on production.** They write alone and together, and must notice nothing but one new sign-in and the new sharing choices.
- **The owner of the app.** They run it and want to be able to change the database engine later.

## Stories
- **Returning member:** I sign in with Google once after the change and find all my workspaces, notes and roles as they were.
- **Owner, sharing read-only:**
  - I create an invite link as Viewer.
  - The person who joins can read every note I allow, but can't change anything.
- **Owner, delegating:** I make more than one member an Admin. Each admin can see restricted notes and send invites.
- **Owner, managing members:** I change a member's role between Admin, Editor and Viewer, and remove members. Admins can't.
- **Viewer:**
  - I see the workspace as it is: notes, the board, the timeline, the graph, tags and links. Other people's typing shows live.
  - There are no buttons or menus for changes I can't make.
  - Found in planning: a viewer's tab can't send on the live-editing channel, so viewers don't appear in presence or cursors. When their copy has gaps from edits made before they joined, they reload the stored note.
- **Editor:** I see other people's changes to the tree, the board, the timeline and the graph within about 5 s, and my own other tabs at once.
- **Anyone not allowed:** a note I'm not allowed to see behaves as if it doesn't exist.

## Visible changes
- **Sign-in:** the same "Continue with Google" button, now through Better Auth. Everyone is signed out once at the cut-over.
- **Invites:** the invite panel gets a role choice, Editor (default) or Viewer. Today every invite joins as Editor, stored as `player`.
- **Members:** the owner's role menu offers Admin, Editor and Viewer. Several admins are allowed.
- **Viewers get a read-only workspace.** This is a phase 1 addition to spec §7; the server refuses these writes anyway. For a viewer:
  - the note editor is read-only, and the title can't be edited
  - there are no new-note or new-folder controls, and no rename, move, delete or restricted switch
  - tags and links show without add or remove controls
  - the board and timeline can't be dragged or moved by keyboard, and have no column controls
  - there's no image upload.
- **Live updates:** other people's changes to the tree, the board, the timeline and the graph arrive within about 5 s instead of about 1 s. Your own other tabs update at once. Co-editing inside a note stays live.
- **Nothing else changes on screen.** Every role and type is already shown through `labels.ts`, which already knows `admin`, `editor`, `viewer` and `shared`.

## Scope
- **In:** everything in spec §3 to §12, plus the viewer's read-only interface above.
- **Out:** spec §14. That includes the Files page, ownership transfer, admins managing members, other sign-in methods, and running production on MySQL or SQLite.

## Before the cut-over (the user's call)
- Tell the members that they will be signed out once and should sign in again with Google, and when that will happen.
- Pick a quiet time for the 10-minute cut-over.

## Success criteria
- Spec §13. In short:
  - no browser database access
  - contract tests on three engines
  - the per-user before and after lists are equal
  - a viewer can't write, and existing users keep their ids
  - no old role words on screen
  - tests, typecheck, build and the deploy pass.
- The release deploys without a rollback.
- No member reports lost work, a missing note or a changed permission after the release.
- A viewer account, checked on production, sees no write controls and has every write refused.

# PM: general-notes (2026-12-30)
Spec: `.10x/specs/2026-12-30-general-notes-direction.md`

## Problem
MindMap hedges between a campaign tool and a general notes app, so neither job is done sharply. The user chose general-purpose linked notes: a personal notebook plus shared workspaces, edited live.

## Users (weighted equally)
- A person on their own: a private notebook.
- A small group: shared workspaces with roles.

## User stories
1. As a person, I keep a personal notebook that only I can see.
2. As a person, I create a shared workspace and invite people as admin, editor or viewer.
3. As an editor, I edit a note at the same time as others, and none of my edits are lost.
4. As an owner or admin, I mark a note restricted so only owners and admins see it.
5. As a viewer, I can read and follow links but can't change anything.
6. As anyone, I link notes with `[[ ]]`, see backlinks, and explore the graph.
7. As anyone, I browse folders and notes on a Files page like a file explorer, sort them, open them, and move or delete several at once.
8. As anyone, I jump to any note by title or tag with ⌘K.
9. As an existing user, my notes, folders, tags, links and access are the same after the migration.

## Scope decisions (user, 2026-12-30)
- Direction: general-purpose notes; the campaign framing goes.
- Users: personal and groups, equally.
- Roles: owner → owner, dm → admin (several allowed), player → editor, plus a new viewer. DM-only becomes restricted (owner and admin).
- UI: `@emilirgi/ui`; the Parchment palette; Newsreader titles.
- Board drag and drop on React Aria inside MindMap.
- New: the **Files page** as its own page (not a window), at `/workspace/[id]/files[/folderId]`.
- Database: engine-agnostic (Postgres, MySQL or SQLite); spec §11.
- Order: yjs-sync → platform-upgrade → data-layer → kit-screens → files-page.

## Out of scope
Offline, mobile apps, Notion or Obsidian import, public publishing, AI, a dark theme (for now), TipTap 3, and the image-URL fix unless asked.

## Success criteria
See spec §10. The headline ones: no campaign words in the UI; identical per-user access before and after the migration; concurrent edits never lost (tested); viewers can't write; the contrast check passes.

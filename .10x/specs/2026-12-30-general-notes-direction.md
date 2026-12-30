# General notes: direction and plan

**Status:** The strategy, positioning, model mapping, UI direction and sub-project order were approved by the user in chat on 2026-12-30. Each sub-project still gets its own design approval before any code.
**Feature slug:** `general-notes` (umbrella). Sub-project slugs are in §8.

## 1. Why the change
MindMap started as a campaign notebook for tabletop RPG groups (owner, DM and player roles, DM-only notes). It hedged on that ("for campaigns and beyond"), and its tools (kanban, timeline, graph) were general rather than campaign-specific. The user's other app, `~/Documents/DnD-Playsheet`, already serves the table.
Three directions were considered: merge into Playsheet as its campaign notebook (Claude's recommendation), a focused campaign tool, or general-purpose notes. **The user chose general-purpose notes.**

## 2. Positioning
**Linked notes you write alone or together, live.** One place holds your personal notebook and any number of shared workspaces. Notes link with `[[wikilinks]]`, show their backlinks, and add up to a graph you can explore.
- Against Obsidian: multiplayer, in the browser.
- Against Notion: lighter, and built around links.

## 3. Users
Weighted equally (user decision):
- **A person on their own:** a private notebook for capture, links, search and the graph.
- **A small group** (friends, a study group, a small team): shared workspaces edited live, with roles and restricted notes.

Sign-in stays Google only. The admin approval gate stays. Invites stay.

## 4. Model mapping (from the campaign model)
| Today | Becomes | Notes |
|---|---|---|
| `workspaces.type = 'campaign'` | `'shared'` | `'personal'` is unchanged |
| role `owner` | `owner` | unchanged |
| role `dm` (one per workspace, enforced by a trigger) | `admin` | several allowed, so the single-DM trigger goes. Sees restricted notes and manages invites |
| role `player` | `editor` | reads and writes every non-restricted note |
| (new) | `viewer` | read-only: no note, folder, tag, link or board writes |
| `notes.dm_only` | `notes.restricted` | visible only to `owner` and `admin` |

Every existing member keeps exactly the notes and actions they have today. The viewer role is the only new permission. Details go in the `general-model` spec and ADR.

## 5. Features
**Kept:** personal workspace; shared workspaces; invites; members; wikilinks and backlinks (`note_links`); tags; nested folders with soft delete; Board (kanban); Timeline; Graph (2D and 3D); images; live co-editing with presence and cursors; admin pages.

**Added:**
- The `viewer` role, and restricted notes (renamed from DM-only).
- **Files page**: a file-explorer view of folders and notes (§7.3).
- ⌘K jump to any note by title or tag (`CommandPalette`).

**Out of scope:** offline, mobile apps, import from Notion or Obsidian, public publishing, AI features, a dark theme (Parchment is light only for now), and TipTap 3. The image-URL fix (`getPublicUrl` on the private bucket) is out unless the user asks for it.

## 6. UI direction (unslop)
- **Product:** linked notes you write alone or with others, live, with the links between them drawn as a graph.
- **Character:** unhurried, precise, connected.
- **World:** a desk of index cards with pencil lines drawn between them.
- **Moments:** the graph (rust ink lines between notes) and the linked-notes panel under each note. Everything else stays quiet.
- **Signature:** a small rust node dot marks every link to another note: wikilinks in the text, backlinks, linked notes in the tree, and the graph's nodes.

**Palette, Parchment (light).** These are brand variables over the `@emilirgi/ui` role tokens, checked with `npx ui-contrast`:
`--color-bg #f7f4ee`, `--color-surface #fdfbf7`, `--color-ink #1f1b16`, `--color-muted #5e554a`, `--color-action #b4501c`, `--color-action-ink #ffffff`. Lines come from the ink colour at 8 to 12%.
`<html data-theme="light">`.

**Type:** Inter for the interface (`--font-sans`), Newsreader for note and page titles (`--font-display`), JetBrains Mono for counts and meta.

**Audit items to fix** (from the 2026-12-30 unslop audit):
- 10 hard-coded surface hexes, with gray and slate mixed
- orange used 114 times
- 17 uppercase tracked labels
- 26 uses of `text-[10px]`
- bold titles
- italic used for "Empty"
- hand-drawn solid icons at three sizes, plus a `✕` glyph
- `transition-all`, `animate-pulse` and `hover:scale` motion
- a radial glow on the login screen
- trailing periods on short strings

## 7. Components (`@emilirgi/ui`, npm `@emilirgi/ui@^1`)
The kit needs React 19 and Tailwind 4.1 or later, which drives the platform upgrade (§8, step 2).

### 7.1 Shell and screens
- **Shell:** `AppShell` and `AppHeader`: brand, Files, Graph, Board, Timeline, Members, and an account `DropdownMenu`. The sidebar (the `nav` slot) holds the workspace switcher and the notes `Tree`. `CommandPalette` (⌘K) replaces the sidebar search and still matches titles and tags.
- **Note:** a Newsreader title; `Switch` for restricted; the kit's `Toolbar` and `ToggleButton` for formatting; `TagInput`; `ComboBox` for linking a note; `Select` for the board column; `AvatarGroup` for presence; `toast()` for errors.
- **Members, invites, admin:** `MemberList`, `InviteForm`, `InviteList`, `DataTable`.
- **Login and pending:** `AuthLayout` with the Google button; `EmptyState`.
- **Dialogs and loading:** `Dialog`; `Skeleton`; `EmptyState`.

### 7.2 Drag and drop (dnd-kit is removed)
- Note tree: `Tree` with `onReorder`, `allowsDropInto` and `moveTreeItems`. Keyboard moves come with it.
- Timeline order: `ListView` with `onReorder` and `reorderItems`.
- Board: built in MindMap on `react-aria-components` `useDragAndDrop` (the kit's own engine), styled with kit tokens, with a keyboard "Move to column" menu. It covers cards across columns, card order and column order. Its API is shaped so it can later move into the kit as a `Board` part. The kit has no such part today; `ListView` and `Tree` hide `dragAndDropHooks`.

### 7.3 Files page (new)
A page, not a pop-up window. Its address can be shared and bookmarked, Back works, and it opens in a new browser tab when wanted.
- **Routes:** `/workspace/[id]/files` (the workspace root) and `/workspace/[id]/files/[folderId]`. "Files" is the first item in the header nav.
- **Content:** `Breadcrumbs` for the folder path; the current folder's subfolders first, then its notes, in a `DataTable`. Columns: name, modified, links, tags. It sorts by any column.
- **Actions:**
  - Open a folder or note with a click or Enter.
  - Each row has a `DropdownMenu`: rename, move to… (a `Dialog` with a folder `Tree`), and delete. Restricted notes are hidden as the access rules already hide them.
  - Several rows can be selected for a bulk move or delete.
  - New note and new folder in the current folder.
- **Proposed, settled in its own spec:** a List/Grid `SegmentedControl` (grid shows folder and note cards), and dragging rows onto a folder row.

## 8. Sub-projects, in order
Each one goes through design approval, an ADR, a plan, the build, QA and security, and delivery.

| # | Slug | What | Why this order |
|---|---|---|---|
| 1 | `yjs-sync` | Yjs catch-up on connect and saves that can't overwrite each other (§9) | The only item that loses data. It's small and touches only `src/lib/yjs` and the save path |
| 2 | `platform-upgrade` | Next 14.2 → 16.5, React 18 → 19, Tailwind 3.4 → 4, `@supabase/ssr` 0.5 → 0.12, `@emilirgi/ui`, the Parchment theme | Everything after builds on it. Localhost turns Parchment here |
| 3 | `general-model` | The roles and visibility migration (§4), access rules, viewer enforcement, no campaign words in the UI | The model the screens need |
| 4 | `kit-screens` | The unslop passes over every screen on kit parts, including the React Aria board | The visible rebuild |
| 5 | `files-page` | The Files page (§7.3) | New feature. It needs the kit (2) and benefits from the model (3) |

## 9. Yjs sync design (proposed; approve in the `yjs-sync` design)
- **Catch-up on connect:** on every subscribe and re-subscribe to the private `collab:<noteId>` channel, a client broadcasts `sync-step-1` with its state vector. Peers reply with `sync-step-2`, the update it is missing, and send their own state vector so the exchange runs both ways. This also recovers broadcasts dropped during a disconnect. The channel's access rules don't change.
- **Saves that can't overwrite:** a new column, `notes.yjs_version bigint not null default 0`. A save writes `yjs_state` and `body` only where `yjs_version` still matches what the client last saw, and bumps it. On a mismatch, the client fetches the stored state, applies it to its own document (Yjs merges never lose edits), and retries up to 3 times. Only clients with local-origin edits save.
- **Converting a legacy note once:** for a note with a Markdown `body` and no `yjs_state`, each client builds the seed off-screen: a headless editor turns the Markdown into ProseMirror JSON, then `prosemirrorJSONToYDoc` builds the document. A save from version 0 to 1, made only where `yjs_state is null`, decides the winner. Losers load the stored state. No duplicated content.
- **Tests:** Vitest is added. Two-document catch-up, and save-and-retry against a fake store. These are the project's first tests.

## 10. Success criteria
- No "campaign", "DM" or "player" in user-facing copy (grep of `src/`).
- After the `general-model` migration, every existing user can read and write exactly the same set of notes as before (a SQL before/after check per user).
- Two clients editing the same note concurrently both keep every edit after saves (Vitest), and opening a legacy note in two tabs never doubles its content.
- A viewer can't write any row (an access-rule check from a viewer session).
- `npx ui-contrast` passes on the Parchment theme. Every screen can be reached by keyboard and has visible focus.
- `npm run build` passes on Next 16. The production deploy succeeds.

## 11. Open, settled in later specs
- Files page: whether to include the grid view and dragging onto folders (§7.3).
- Whether Timeline keeps a manual order or gains dates.
- A dark twin for Parchment (later).
- The live database has drifted from the migrations (review item 9). Run `supabase db diff` before the `general-model` migration.

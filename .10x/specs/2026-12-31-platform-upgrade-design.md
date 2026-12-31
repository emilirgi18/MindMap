# Platform upgrade and redesign (sub-project 2, `platform-upgrade`)

**Date:** 2026-12-31 · **Status:** design approved in brainstorming, waiting for the user's review of this document
**Parent spec:** `.10x/specs/2026-12-30-general-notes-direction.md` (§6 UI direction, §7 components, §8 order)

## 1. Decisions made in brainstorming (user, 2026-12-31)
1. **Scope: the upgrade plus the full redesign.** The `kit-screens` sub-project is folded into this one. The order becomes `platform-upgrade` → `data-layer` → `files-page`.
2. **Two releases.** Release 1 is the version upgrade with no visible change, shipped and checked on production. Release 2 is the whole redesign, built on a branch with Vercel previews and shipped in one merge, so users never see a half-dark, half-Parchment app.
3. **The upgrade goes one version step at a time,** each step its own commit with tests, `tsc` and the build passing.
4. **The redesign starts with a pilot:** the shell and the note screen are reviewed with the user on a preview before the other screens are built.

## 2. Why
- `@emilirgi/ui` needs React 19 and Tailwind 4.1 or later; MindMap is on React 18 and Tailwind 3.4.
- The target versions are the ones the user's other apps run (`ui-site`, `vercel-web-revamped`, DnD-Playsheet), so one set of habits and fixes applies everywhere.
- The screens carry the unslop audit's findings (parent spec §6): hard-coded slate, gray and orange colours in 46 files (358 slate and orange classes alone), uppercase tracked labels, `text-[10px]`, bold titles, mixed icon sets, looping motion.

## 3. Versions

| Package | Now | Target |
|---|---|---|
| `next` | 14.2.21 | 16.5.x (16.5.3 today) |
| `react`, `react-dom` | 18.3 | 19.3.x |
| `@types/react`, `@types/react-dom` | 18.3 | 19.3.x |
| `tailwindcss` | 3.4 | 4.3.x, with `@tailwindcss/postcss` |
| `@supabase/ssr` | 0.5.2 | 0.12.x |
| `@emilirgi/ui` | none | ^1.0.0 (release 2) |
| `eslint`, `eslint-config-next` | 8.57, 14.2 | removed (no ESLint config exists; Next 16 dropped `next lint`) |

Unchanged, all of them accept React 19: TipTap 2.27, `react-force-graph-2d` and `-3d`, three.js, zustand 4.5, Yjs. TipTap 3 stays out of scope.

## 4. Release 1: the version upgrade, with no visible change

### Steps, one commit each
1. **Next 15 and React 19.**
   - The official codemods make page `params`, `searchParams` and `cookies()` async.
   - The server `createClient()` in `src/lib/supabase/server.ts` becomes async; its 49 calls in 21 files get `await`.
   - React 19 type errors found by `tsc` are fixed.
2. **Next 16.**
   - `middleware.ts` is renamed to `proxy.ts`, keeping the same logic (session refresh, approval and public-route checks).
   - The custom `webpack()` block goes, because Next 16 builds with Turbopack and refuses a webpack config. `three` and `react-force-graph-3d` move to `serverExternalPackages`; the graph already loads only in the browser (`next/dynamic` with `ssr: false`).
   - `experimental.serverComponentsExternalPackages` becomes `serverExternalPackages` (with `pg` and `better-sqlite3`).
   - The `lint` script goes.
3. **Tailwind 4, with `npx @tailwindcss/upgrade`.**
   - `tailwind.config.ts` moves into `src/app/globals.css` as `@theme`. The forms and typography plugins load with `@plugin`.
   - PostCSS switches to `@tailwindcss/postcss`; `autoprefixer` goes.
   - Renamed classes are rewritten (`flex-shrink-0` ×78, `outline-none`, bare `ring`, `blur-sm`). Changed defaults (border colour, ring width) keep today's values.
4. **`@supabase/ssr` 0.12.** The clients already use the `getAll`/`setAll` cookie API it expects.

The kit is **not** installed in release 1: its base styles would change the look.

### Acceptance
- `npm test` (53 tests), `tsc --noEmit` and `next build` pass after every step.
- **Same look:** a screenshot of every screen before and after shows no visible difference at normal size. Any difference that can't be avoided is listed in the QA report.
- The two-tab sync checks from the `yjs-sync` QA report pass again (live typing both ways, saves, a conflict, leaving the page), because the editor runs on a new React.
- By hand on a Vercel preview: Google sign-in, the pending page, accepting an invite, the admin pages, the board, the timeline, and both graphs.

### Shipping
Merge into `main`; Vercel deploys production. No database change, so rolling back is reverting the merge.

**What changes for users:** Tailwind 4 needs Safari 16.4+, Chrome 111+ or Firefox 128+. On older browsers the layout breaks.

## 5. Release 2: every screen on the kit, in Parchment

### Order of work
1. **Pilot:** the theme, the shell and the note screen. The user reviews them on a Vercel preview, and the look is settled there.
2. **The rest,** on the same branch: board, timeline, graph, members and invites, admin, login, pending, invite, dialogs and loading states.
3. **One merge** after the user approves the full preview.

### Theme
- `src/app/globals.css`: `@import 'tailwindcss'`, `@import '@emilirgi/ui/styles.css'`, and `@source` pointing at the kit's `dist`.
- Parchment brand variables over the kit's role tokens, as the parent spec §6 lists them: `--color-bg #f7f4ee`, `--color-surface #fdfbf7`, `--color-ink #1f1b16`, `--color-muted #5e554a`, `--color-action #b4501c`, `--color-action-ink #ffffff`. Lines come from the ink colour at 8 to 12%.
- `<html data-theme="light">`. Parchment is light only for now.
- Fonts with `next/font`: Inter (`--font-sans`), Newsreader (`--font-display`) for note and page titles, JetBrains Mono for counts and meta.
- No hard-coded colour classes remain; screens use the kit's role tokens.

### Shell
- `AppShell` and `AppHeader`: brand, Graph, Board, Timeline, Members, and an account `DropdownMenu` (sign out, and "Site admin" for site admins, as today's Admin link). It's called Site admin so it isn't confused with the workspace role Admin below. Files is added in `files-page`.
- Sidebar (`nav` slot): the workspace switcher and the notes `Tree`. Dragging a note or folder onto a folder (or the top level) moves it there (`allowsDropInto`, `moveTreeItems`), and the keyboard can do the same. The order inside a folder stays as today (notes by last edited, folders by creation): no position is stored for them, and storing one would be a database change. *(Corrected in planning, 2026-12-31.)*
- `CommandPalette` (⌘K) replaces the sidebar search and matches titles and tags.
- At phone width the sidebar collapses behind a menu button.

### Screens (same features as today)
- **Note:**
  - The title in Newsreader. The kit's `Toolbar` and `ToggleButton` for formatting. A `Switch` labelled Restricted (today's DM-only).
  - `TagInput` for tags, `ComboBox` to link a note, `Select` for the board column, `AvatarGroup` for presence.
  - Collaboration cursors and the note text restyled for Parchment.
- **Board:**
  - Built in MindMap on `react-aria-components` `useDragAndDrop` (the kit's engine), styled with kit tokens.
  - Cards move across columns and within a column, and columns reorder. A keyboard "Move to column" menu.
  - Calls today's server actions in `src/lib/actions/kanban.ts`, so the stored positions keep their meaning.
  - Its API is shaped so it can later become a `Board` part in the kit.
- **Timeline:** `ListView` with `onReorder` and `reorderItems`. Manual order, as today.
- **Graph, 2D and 3D:** a light background, rust ink lines between notes, node dots in the signature style. Same data and interactions.
- **Members and invites:** `MemberList`, `InviteForm`, `InviteList`.
- **Admin:** `DataTable` for users, workspaces and invites.
- **Login, pending, invite:** `AuthLayout` with the Google button.
- **Everywhere:** `Dialog` (new workspace, confirmations), `toast()` for errors, `Skeleton` for loading, `EmptyState` for empty lists.

### Signature
A small rust dot marks every link to another note: wikilinks in the text, backlinks, linked notes, and the graph's nodes. Nowhere else.

### Role names on screen
Labels change now; the stored values change in `data-layer` (parent spec §4).

| Stored today | Shown from release 2 |
|---|---|
| `dm` | Admin |
| `player` | Editor |
| `owner` | Owner |
| `notes.dm_only` | Restricted |
| `workspaces.type = 'campaign'` | Shared |

### Removed
`@dnd-kit/*`, `@tailwindcss/forms` (the kit styles form fields), the hand-drawn icons and `✕` glyphs (one icon set at one size and stroke), `transition-all`, `animate-pulse` on things that aren't live, `hover:scale`, and the login screen's radial glow. Every audit item in the parent spec §6 is fixed.

### Acceptance
- Tests, `tsc`, `next build` and `npx ui-contrast` pass.
- Every screen can be reached by keyboard and shows visible focus.
- The board's own pass: card moves within a column and across columns, column reorder, keyboard moves, and a second tab seeing the moves live, as today.
- The two-tab sync checks pass again.
- The user reviews a screenshot of every screen on the preview, at desktop and phone width.

### Shipping
One merge into `main` after the user approves the preview. No database change, so rolling back is reverting the merge.

## 6. Out of scope
The Files page (`files-page`); the role and visibility migration and the viewer role (`data-layer`); TipTap 3; a dark theme; setting up ESLint; the image-URL fix; dates on the timeline; any new feature.

## 7. Risks
| Risk | Mitigation |
|---|---|
| The board changes drag engines and writes positions | Reuse the existing server actions; its own test pass (§5 Acceptance) |
| Tailwind 4 changes defaults and the screens look different in release 1 | The upgrade tool's compatibility styles; screenshot comparison of every screen |
| `proxy.ts` behaves differently from middleware and breaks sign-in or the approval gate | Same logic; sign-in, pending and invite checked by hand on the preview |
| React 19 or Turbopack breaks the editor, Yjs or the graph | The two-tab sync checks and both graphs checked on the preview |
| `data-layer` later changes roles under the redesigned screens | Labels already use the new names; `data-layer` only adds the viewer option |

## 8. Effect on later sub-projects
- `kit-screens` no longer exists as its own sub-project.
- `data-layer` adds the viewer role to the members and invite screens built here, and renames the stored values behind the labels.
- `files-page` builds on the shell and kit from release 2.

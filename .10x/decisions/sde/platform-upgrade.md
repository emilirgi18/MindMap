# SDE: platform-upgrade

## Release 1 (branch `platform-upgrade`)

### R1-T2 Next 15 and React 19 (2026-12-31)
- Versions: next 15.5.31, react and react-dom 19.3.1, @types/react 19.3.4, @types/react-dom 19.3.0. One React copy in the tree, no unmet peers.
- Removed `eslint`, `eslint-config-next` and the `lint` script (`next lint` is gone in 16; ADR-004).
- Ran `@next/codemod@15.5.31 next-async-request-api` on `src` (10 files). Kept its approach (`props.params` awaited) and tidied the output to the repo's style.
- `createClient()` in `src/lib/supabase/server.ts` is now `async` and awaits `cookies()`, replacing the codemod's `UnsafeUnwrappedCookies` cast. All 31 server call sites await it (21 files). The browser client is unchanged.
- React 19 types: `useRef()` needs an initial value (`RouterProgress`, `NoteView`), and `RefObject` now includes `null` (`NoteTree` `FolderRowProps.editInputRef`).
- `next.config.mjs`: `experimental.serverComponentsExternalPackages` became top-level `serverExternalPackages`. The `webpack()` block stays until R1-T3.
- `tsconfig.json`: Next added `target: ES2017`. `next-env.d.ts` now references the generated route types.
- Checks: 53/53 tests, `tsc` clean, `next build` clean. In the browser (test workspace), editing the Ideas note saved through the doc route (PUT 200, "Saved"). The test sentence was then removed. Board, timeline, graph, members, admin and invalid-invite pages render the same as the baseline. No new console or server errors.

### R1-T3 Next 16 (2026-12-31)
- next 16.5.3 (Turbopack is the default for dev and build).
- `@next/codemod@16.5.3 middleware-to-proxy`: `middleware.ts` became `proxy.ts`, and the function `middleware` became `proxy`. Matcher and logic are unchanged. Code comments now say "proxy".
- `webpack()` block removed. **Deviation from the plan:** `three` and `react-force-graph-3d` are *not* in `serverExternalPackages`. Listing the ESM-only `react-force-graph-3d` makes the Turbopack build fail ("ModuleId not found for ident [externals]/react-force-graph-3d"). Both graphs load through `next/dynamic` with `ssr: false`, so they never run on the server and need no entry.
- **Added `yjs` to `serverExternalPackages`.** Without it, Turbopack bundles one Yjs copy into the route-handler layer (doc-route validation) and another into the SSR layer (note page). Both run in one Node process, which logs "Yjs was already imported". The copies never exchanged objects, so nothing broke, but the warning would mislead anyone reading the Vercel logs. With the entry, both layers require the same `node_modules/yjs`, and the warning is gone.
- `tsconfig.json`: Next set `jsx: react-jsx` (mandatory) and added `.next/dev/types/**/*.ts` to `include`.
- Checks: 53/53 tests, `tsc` clean, `next build` clean.
  - Production server (`next start`): signed out, `/` and workspace pages redirect to `/login` (307) and the doc route returns 401. Signed in, the note editor is editable, the 2D linked graph and 3D graph draw (canvas and WebGL), the board and timeline show their cards, and a save on the Ideas test note returned PUT 200 / "Saved" (reverted afterwards).
  - Turbopack dev server: both graphs and the editor work, and the browser console has no errors.
- Not exercised: uploading an image into a note (the browser pane has no file-upload tool). Images are TipTap `<img>` nodes with Supabase public URLs, so the bundler isn't in that path. Cover it in R1-T6.
- Found, not caused by the upgrade: two Three.js versions ship to the browser (top-level `three@0.170.0`, used by `three-forcegraph`, and `three@0.184.0` nested under `3d-force-graph`). Next 16 dev forwards the browser's "Multiple instances of Three.js" warning to the terminal. `src` never imports `three` directly. Fix later (release 2, R2-T12 graph): bump or drop the top-level `three` so one copy remains.
- Next 16 dev writes `AGENTS.md` (agent rules and upgrade reminders) to the repo root on start. Committed at the user's request (2026-12-31), so `next dev` no longer leaves an untracked file. `agentRules: false` in `next.config.mjs` would turn it off.

### R1-T4 Tailwind 4 (2026-12-31)
- tailwindcss 4.3.5 with `@tailwindcss/postcss` 4.3.5; autoprefixer removed (v4 does prefixing). @tailwindcss/typography 0.5.20, @tailwindcss/forms 0.5.11.
- `@tailwindcss/upgrade@4.3.5` renamed classes in 29 files: `flex-shrink-0`→`shrink-0` (78), `rounded`→`rounded-sm` (51; same 4px), `focus:outline-none`/`outline-none`→`outline-hidden` (12), `shadow`→`shadow-sm`, `backdrop-blur-sm`→`backdrop-blur-xs`, `break-words`→`wrap-break-word`, `z-[9999]`→`z-9999`, `-left-[21px]`→`left-[-21px]`. It also added the border-colour compatibility block.
- The tool kept `@config` pointing at `tailwind.config.ts`. Finished the move by hand and deleted that file: `@plugin` for typography and forms, fonts in `@theme inline`, and `.prose { max-width: none }`. Dropped the unused `surface.*` colours and `darkMode: 'class'` (no `dark:` classes).
  - The old `--tw-prose-*` colour overrides were dead in v3, because `prose-invert` comes after `.prose` and overrides the same variables. So only `max-width` carried over, and the editor's colours are unchanged.
- next/font's mono variable was renamed from `--font-mono` to `--font-jetbrains-mono` (`layout.tsx`). In v4 `--font-mono` is the theme variable behind `font-mono`, so the old name would point at itself.
- **Same-look fixes** (spec: no visible difference in release 1):
  - **v3 palette pinned.** v4's OKLCH palette shifts saturated hues; orange-500, the accent, went redder. A temporary `@theme` block pins the 35 shades the app uses (9 families, plus gray-200/500 and blue-600 for the border default and the forms plugin) to their Tailwind 3.4.17 hex values, read from the published package. Release 2 deletes it.
  - **Button cursor.** v4's preflight sets `cursor: default` on buttons, and only 6 of 71 buttons set a pointer themselves, so the v3 rule is back in `@layer base`.
  - **Three classes v3 never generated,** now removed: `bg-orange-500/12` (sidebar active note row and folder drop target) and `w-18` (note loading skeleton). v3 only had opacity steps of 5 and no `w-18`, so these produced no CSS. v4 accepts any value and would have made them appear. Intent for release 2: a tinted active row and drop target (the kit Tree's own states cover this).
- Checked and needing nothing: every `ring` has an explicit width; no opacity utilities, `container` or `dark:` classes; the deprecated `placeholder-{colour}` classes still build in v4.
- Checks: 53/53 tests, `tsc` clean, `next build` clean. Compared every R1-T1 screen on the production build at 1440×900, and spot-checked board and admin users at 390×844. All match apart from data changes (sidebar order follows edit time). Computed styles confirm the v3 values: body `#0f172a`, slate-100 text, orange-400 `#fb923c`, Inter and JetBrains Mono, pointer cursor on buttons, prose `max-width: none`.
- `next-env.d.ts` flips between `.next/dev/types` and `.next/types` depending on whether `next dev` or `next build` ran last, so it keeps showing as modified. Left out of the commits for now; settle it in R1-T6 (Next's own template git-ignores the file).

### R1-T5 `@supabase/ssr` 0.12 (2026-12-31)
- `@supabase/ssr` 0.5.2 → 0.12.7, `@supabase/supabase-js` 2.78 → 2.121 (ssr 0.12.7 needs ≥2.114). The changelog from 0.5 to 0.12 has no break for this code: the cookie API was already `getAll`/`setAll`, and the cookie format is unchanged (`base64-` prefix).
- **Types.** supabase-js 2.121 resolves every query to `never` unless each table type has `Relationships`. Added the foreign keys from the migrations to `database.types.ts` (plus `CompositeTypes`), so embedded selects such as `workspace_members → workspaces` are typed again.
- **Cache headers.** `setAll` now gets `Cache-Control: private, no-store…`, `Expires` and `Pragma` as a second argument. The proxy sets them on the response; the server client's Route Handlers and Server Actions answer POST/PUT, which CDNs don't cache (comment in `server.ts`).
- **The proxy had never run** (ADR-005). Next looks for it next to `app/`, which is `src/`; it sat at the root since the initial commit. Moved to `src/proxy.ts`. Changed with the move:
  - `getClaims()` in place of `getUser()`, and no profile read in the proxy. As written it added about 370 ms per request (board median 616 ms against 246 ms); now 223 ms.
  - Approval check added to the workspace layout, from the profile row it already loads.
  - Redirects carry refreshed cookies and the no-cache headers (they were dropped before).
  - API routes are refreshed but never redirected; the doc route still answers 401 itself.
- **Realtime crash on the board, timeline and graph (from supabase-js 2.121).** realtime-js hands back the open channel when a name is reused. The sidebar's `NoteTree`, both graphs, the board, the timeline and `broadcastRefresh` all opened `workspace-sync-<id>`, so they were sharing one channel. 2.78 silently ignored `postgres_changes` listeners added after it joined; 2.121 throws, which crashed those pages.
  - The bug already existed on `main`. With the sidebar open, the board's, timeline's and 3D graph's database listeners never received anything. Unmounting any view, or `broadcastRefresh` 1.5 s after sending, removed the shared channel and stopped the sidebar's refresh. With the sidebar closed (`NoteTree` unmounted), the live updates did work.
  - Fix: `src/lib/workspaceSync.ts` holds one reference-counted `workspace-sync-<id>` channel per workspace for the refresh broadcast (`onWorkspaceRefresh`, `broadcastRefresh`). An unused channel lingers 3 s for quick remounts, and a new one waits for the old one's leave to finish (removeChannel unregisters only after the server confirms, in 2.78 too). Database listeners moved to per-mount channels (`freshChannelName('kanban-db-<id>')` and so on). `boardSync.ts` re-exports `broadcastRefresh`.
  - Result: the board, timeline and 3D graph now get live database updates with the sidebar open too, as the code intended.
- Tests: 71 (was 53). `src/proxy.test.ts` (8): cookies and cache headers on pass-through and every redirect, removals on the way to `/login`, API routes left alone, admin gate, no database access. `src/lib/workspaceSync.test.ts` (6). `layout.test.ts` (5): approval, profile and membership guards. The proxy and layout tests were each run once against the old code, and fail there.
- Follow-ups:
  - With live updates now on, every note save sends the full row to board, timeline and graph viewers, `yjs_state` included. A publication column list (`alter publication … add table notes (id, title, …)`) would keep those messages small. Release 2 or `data-layer`.
  - The editor's `collab:<noteId>` channel has the same leave timing on a quick A → B → A switch: the old channel can be handed back while it is still leaving. Unchanged from `main`; check in R1-T6.


### R1-T6 verify (2026-12-31)
- No source change. Results are in `.10x/reviews/2026-12-31-platform-upgrade-r1-qa-report.md`.
- `next-env.d.ts` and `tsconfig.tsbuildinfo` are no longer tracked (`.gitignore`), as Next's docs advise: `next dev`, `next build` and `next typegen` rewrite them, so the committed copies kept showing up as changed. New script `npm run typecheck` (`next typegen && tsc --noEmit`) generates the route types a clean checkout needs before `tsc` can run.
- T5's follow-up on the editor channel: a quick note switch (A → B → A in about 1 s) kept the relay working. A switch faster than the channel's leave round trip wasn't reproduced.
- Found, not fixed in release 1: an edit made right before leaving a page is lost when another tab saved in the meantime (QA finding 1). It's in the yjs-sync save loop, which release 1 doesn't touch.

## Release 2 (branch `platform-redesign`, from `main` at `7f544f8`)

### R2-T1 kit foundation (2026-12-31)
- **Packages:** `@emilirgi/ui` 1.0.0, `react-aria-components` ~1.23.0 (one copy, deduped under the kit: `npm ls react-aria-components`), `lucide-react` 1.97. `npm audit --omit=dev`: 0.
- **`globals.css`:** `tailwindcss`, then the kit's `styles.css`, then `theme.css`, then `@source '../../node_modules/@emilirgi/ui/dist'` (without it the kit's parts render unstyled), then the typography plugin.
  - The font variables are set in an unlayered `:root`, so they win over the kit's and Tailwind's `@theme` values: `--font-sans` Inter, `--font-display` Newsreader, `--font-mono` JetBrains Mono. The kit itself has no mono font.
  - Gone: the dark `html, body` colours, `color-scheme: dark`, `prose-invert` on the editor. The kit's base sets the body ground, ink and font.
  - The editor's prose, code, quote, placeholder, scrollbar and cursor-label rules now use role tokens. The real note screen is R2-T6.
- **`theme.css`** (Parchment, checked with `npm run contrast`, which runs `ui-contrast src/app/theme.css`): every pair passes in light and dark. Two values differ from the spec on purpose:
  - `--color-surface-2` is 3.5% ink, not the kit's 5%: at 5% on the warmer surface, success and warning text in a filled card fell to 4.40:1.
  - Five chart colours are 2–3% darker than the kit's (same hues), so they hold 3:1 on the warmer ground. MindMap draws no kit charts; this keeps the check a real gate.
  - Lines are 10% ink (the spec's 8–12% range).
  - The rules are unlayered, so they would also replace the kit's dark values. A `.dark, [data-theme='dark']` block puts the kit's own dark theme back. It is never rendered today: `<html data-theme="light">`.
- **`layout.tsx`:** Newsreader added, `data-theme="light"` in place of `class="dark"`, `<ToastRegion />` in the body, and `Providers` (`providers.tsx`, client) giving the kit `RouterProvider navigate={router.push}`. Description now: "Linked notes you write alone or together, live".
- **`src/components/icons.ts`:** the only icon source. Each icon is a lucide drawing at 16px, stroke 1.5, `aria-hidden`, named by meaning (`BoardIcon`, `RestrictedIcon`, `NewNoteIcon`…). Plain function components, so Server Components can render them.
- **`src/lib/labels.ts`:** `roleLabel` (owner→Owner, dm/admin→Admin, player/editor→Editor, viewer→Viewer, anything else→Member), `visibilityLabel(restricted)` (Restricted / All members), `RESTRICTED_HELP`, `workspaceTypeLabel` (personal→Personal, anything else→Shared). Takes today's stored values and the data-layer ones. 9 tests.
- **Deviation from the plan: `@tailwindcss/forms` removed now, not in T16.** Its blue focus rings and field resets would fight the kit's fields from T2 on. The screens not yet moved show native inputs until their task.
- **Between tasks, on this branch only:** the workspace area's ground is `bg-bg` (was `#0f1117`) and the note title is `text-ink`, so notes stay readable. The top bar, sidebar, toolbar and note panels stay dark until T2 and T6. The v3 palette block stays until T16; its comment says so.
- Checks: 143 tests (was 134), `npm run typecheck` clean, clean `next build`, contrast passes. Production build in the pane, on the test note: body `#f7f4ee` ground, `#1f1b16` ink in Inter, Newsreader and JetBrains Mono variables set, `--color-action #b4501c`, toast region present, title and note text in ink, no console errors. The test note's text is unchanged.

### R2-T2 shell (2026-12-31)
- **New, in `src/components/shell/`:**
  - `WorkspaceShell` (client): the kit's `AppShell` with `AppHeader` (the MindMap wordmark in Newsreader, linking home, and the account menu). The workspace layout stays a Server Component and passes the data down.
  - `WorkspaceSidebar`: the kit's `SideNav` with the workspace switcher as its header and the places (Graph, Board, Timeline, and Members for shared workspaces) as its items, then the notes tree.
  - `WorkspaceSwitcher`: a `MenuTrigger`/`DropdownMenu` with Personal and Shared sections, the role from `labels.ts`, a check on the current workspace, and "New shared workspace". The button's second line says "Personal" or "Shared · Owner".
  - `NewWorkspaceDialog`: the kit's `Dialog` and `TextField`, calling `createCampaignWorkspace` as before.
  - `AccountMenu`: an `Avatar` button; the menu shows the name and email, Site admin (for `ADMIN_USER_ID` only, as the old Admin link) and Sign out.
  - `places.ts` (2 tests) and `sidebarCookie.ts`.
- **Deviation from the spec: the places are in the sidebar, not the header.** The kit's `AppHeader` has no slot for page links. In the sidebar they come with `SideNav`'s keyboard handling and current-page mark, show as icons when the sidebar is folded, and reach phones through the drawer. The header keeps the wordmark, the account menu, and from R2-T5 the ⌘K search. "Kanban" is shown as "Board" (route unchanged). For the user to judge at the pilot (T8); moving them into the header is a small change.
- **Folding:** `AppShell collapsible`. From 1024px a button at the sidebar's foot folds it to a 64px strip (workspace initial, place icons); from 768 to 1023px the strip is fixed and the header's menu button opens the full sidebar; under 768px the sidebar is a drawer only. The choice is kept in the `mm_sidebar` cookie, which the layout reads, so the server's HTML is already folded. This replaces the old open/close button, which wasn't remembered across reloads.
- **A fixed frame:** `h-svh overflow-hidden` on the shell, and `<main>` a flex column that fills the rest, so the editor, board and graph keep scrolling inside themselves as before. The `overflow-hidden` clips a 1px overflow: the kit sizes the sticky sidebar as `100svh - 64px`, while the header is 65px with its line.
- **Drawer and navigation:** a new address closes the drawer (opening a note from the tree). It reacts to the address only: the kit gives `closeNav` a new identity whenever the drawer opens, and the first version, which reacted to that, closed the drawer as soon as it opened.
- **Removed:** `TopBar`, `Sidebar`, the unused old `WorkspaceSwitcher`, `NewWorkspaceModal`, the zustand store (only the sidebar used it) and the `zustand` package. `RouterProgress` is now a 2px bar in the action colour that grows by scaling, without the orange glow.
- **Between tasks:** `NoteTree`'s colours are mapped onto role tokens (sed, ~25 class names) so it reads on the light sidebar; R2-T3 replaces it with the kit's `Tree`. While the phone drawer is open, the tree is mounted twice (column and drawer), each with its own realtime listeners, as the kit renders `nav` in both; the shared refresh channel is reference-counted, so this is safe.
- **Noted for R2-T5:** under 640px the kit's header keeps 12px below the bar for a search row (77px in all), empty until the palette goes there.
- Checks: 145 tests (was 143), type check, clean build, contrast passes, one `react-aria-components`. Production build in the pane, test workspace only:
  - 1440×900: both menus open; the dialog opens with focus in the name field and Create disabled (closed with Escape, nothing created); Sign out not pressed (the user's session).
  - Folding survives a reload (64px). Graph and Board pages fill the frame (graph canvas 1174×792 under its toolbar); no document scroll; the current place is marked.
  - 820×1000: fixed strip, menu button. 390×844: drawer opens, a note tapped in it opens and closes the drawer.
  - First Tab reaches "Skip to content" with a visible ring. No console errors.

### R2-T3 notes tree, part 1 (2026-12-31)
- **New, in `src/components/notes/`:**
  - `NotesTree` (client) replaces `sidebar/NoteTree.tsx` (deleted) inside `WorkspaceSidebar`'s `nav-strip:hidden` wrapper. The kit's `Tree` without its box, with `selectionMode="single"`: the selection follows the address, a note row opens the note, a folder row folds or unfolds it, and the arrow keys, Home/End and typeahead come from React Aria.
  - `noteTree.ts` (8 tests): `buildNoteTree` (folders, then notes, at each level; today's sort kept, notes by last change and folders by creation), `searchNotes` (title or tags, matched tags returned), `folderPath` ("Research / Books") and the `folder:`/`note:` keys.
  - `TreeDialogs.tsx`: `RenameFolderDialog` (Save only for a new, non-empty name) and `ConfirmDeleteDialog` (an alert dialog, focus on Cancel; it says that a folder's contents move to the top level, or that a note leaves for everyone without undo).
- **Rows:** folders start open, as before, and so does each new one; the folder icon opens with it. Restricted notes carry the lock icon and ", restricted" for screen readers, for owners and admins only. Each row has a "More for {name}" button, shown on hover, keyboard focus, the selected row and while open, and always on touch screens.
  - Note menu: Move to (Top level and every folder by its path; where the note is now is disabled), Delete.
  - Folder menu: New note here, New folder inside (opens the parent), Rename, Delete.
- **Header:** a visible "Notes" heading (its id from `useId`, as the drawer draws the sidebar twice) with Refresh, New folder and New note. The search stays as a kit `SearchField` until the command palette (R2-T5); results are a flat list with the matched tags as each row's description.
- **Deviations from the old tree:**
  - Rename and delete go through dialogs instead of the inline name field and inline confirm. Errors show as toasts; before, most were dropped.
  - Notes whose folder was deleted show at the top level. Before, they vanished from the sidebar, because the deleted folder is hidden by RLS while the notes keep its `folder_id`. "Move to → Top level" then clears it.
  - Inside a folder, subfolders now come before notes (before, notes came first).
- **Gap until R2-T4:** the old tree moved notes and folders by dragging. Notes can move with "Move to" now; folders can't be moved into another folder until R2-T4 brings dragging and keyboard moves back. The branch doesn't ship before T18.
- Checks: 153 tests (was 145), type check, clean build, contrast passes, one `react-aria-components`, no palette classes, hex, uppercase, italic or `transition-all` in the new files. Production build in the pane, test workspace only:
  - 1440×900: a note opens from its row and the selection moves; a folder row folds without leaving the page; a row menu opens without changing the selection.
  - In the test workspace: made a folder, renamed it "Archive", moved Weekly plan into it, deleted the folder (Weekly plan came back at the top level), then moved Weekly plan to the top level. The database shows its `folder_id` null again. The deleted folder stays as a soft-deleted row, like every deleted folder.
  - Search "read" finds Reading list; Escape brings the tree back. Keyboard only: Tab into the tree, Home, Right opens Research, Down, Enter opens Reading list.
  - 390×844: the drawer shows the tree with the menu buttons visible; a tapped note opens and closes the drawer; no document scroll. No console errors.

### R2-T4 tree moves (2026-12-31)
- **Moving is the row menu's "Move to", for notes and folders.** Folders now have it too. It leaves out the folder itself and every folder inside it. All folders are listed by their path ("Research / Books"), sorted so nested folders sit under their parents. Where the row is now is disabled. It works the same with mouse, keyboard and touch.
- **Deviation from the plan: no dragging, the user's choice (2026-12-31, "Move to only, for now").** I tried the kit's Tree drag (`onReorder` + `allowsDropInto`). Dropping into folders worked, by mouse handle and by React Aria's keyboard drag, which also leaves out the dragged folder's own subfolders as targets. Two costs made us leave it off:
  - It puts a 28px grip on every row, which cuts names short in the 256px sidebar ("Readi…").
  - A click on a grip opens a menu with "Move up" and "Move down", which do nothing here: no order is stored among siblings.
  - The kit (`@emilirgi/ui` 1.0.0) has no option for either. Drag can come back when the kit gets a mode that only moves rows between levels: no up/down/top/bottom in the grip menu, and ideally the grip only on hover or focus. The old tree's native drag does not carry over, because the kit's Tree owns its drag-and-drop hooks.
- **Moves show at once:** `useOptimistic` over the folders and notes. A move draws immediately and holds until the server action's answer brings the new tree (the action revalidates the layout), or undoes itself if the action fails, with a toast. The folder a row moved into opens.
- **`src/lib/folderNesting.ts`** (`wouldNestInItself`, 3 tests) is shared by the menu and the server. `setFolderParent` now reads the workspace's folders and refuses a move into the folder itself or one inside it ("A folder can't go inside itself or a folder inside it"). Another tab or person may have moved folders since the menu was drawn. A race between two such moves at the same instant is still possible, and the tree below handles the result.
- **Folders stored in a loop** (each inside the other) used to vanish from the sidebar with everything in them. `buildNoteTree` now draws the first of them at the top level, so "Move to → Top level" can untangle them.
- Checks: 156 tests (was 153), type check, clean build, contrast passes, one `react-aria-components`, no palette classes, hex, uppercase, italic or `transition-all` in the changed files. Production build in the pane, test workspace only:
  - With the kit drag on, before the decision: a keyboard drop of Weekly plan on Research moved it, shown at once and kept after the server answered.
  - With drag off: no grips, full names.
  - A new folder moved into Research by its menu with the keyboard. Research's own "Move to" offered only Top level, disabled. Weekly plan's menu listed "Research / New folder".
  - Afterwards I moved Weekly plan back to the top level (the database shows `folder_id` null) and deleted the test folder (a soft-deleted row, like every deleted folder). No console errors.

### R2-T5 search palette (2026-12-31)
- **New, in `src/components/shell/`:**
  - `WorkspacePalette` (client): the kit's `CommandPalette` with a `CommandPaletteTrigger` labelled "Search", in `AppHeader`'s search slot. The layout passes it to `WorkspaceShell` as a new `search` prop.
    - It opens with ⌘K on Apple and Ctrl+K elsewhere, from anywhere in a workspace, the editor included (no TipTap extension here binds that key). Its dialog is named "Search" and its field "Search notes and pages".
    - Under 640px the trigger fills the header's search row, which was empty since R2-T2: 44px tall, without the shortcut hint. The phone header is 121px in all.
  - `palette.ts` (6 tests): `paletteGroups(query, …)` builds the groups and `searchNotes`, moved here from `noteTree.ts`. Matching ignores accents as well as case ("wörk" finds the tag "work"; before, only case was ignored).
  - `placeIcons.tsx`: the place icons, now shared by the sidebar and the palette. `icons.ts` gains `WorkspaceIcon` (lucide `Library`).
- **What it lists.** Empty: "Recent notes" (the 8 latest edited, as the layout sorts them), "Pages" (Graph, Board, Timeline, Members), "Workspaces" (the others) and "Actions" (New note). With a query, every group narrows: notes by title or tag (up to 50, as "Notes"), pages by name ("kanban" finds Board), workspaces by name, and New note by "new", "create" or "add". Empty groups are left out. The palette gets `filter={null}` and the narrowed groups.
- **Deviations from the spec**, which said titles and tags only:
  - Pages, workspaces and New note are in the palette too; they cost nothing and make ⌘K a way to go anywhere.
  - A note found by a tag doesn't say which tag matched. The kit's `CommandItem` has no second line; the old sidebar search showed "Tags: …".
- **Removed:** the tree's search field and its flat results list. `NotesTree` is the tree alone.
- Checks: 160 tests (was 156), type check, clean build, contrast passes, one `react-aria-components`, no palette classes, hex, uppercase, italic or `transition-all` in the changed files. Production build in the pane, test workspace only:
  - 1440×900: Ctrl+K opens it with focus in the field; "kanban" → Board; "wörk" → Weekly plan by its tag; Enter on "weekly" opened Weekly plan, closed the palette, and the tree selected the note.
  - Escape clears the text, then closes, and focus returns to the trigger or the editor. Ctrl+K from inside the editor left the note's text unchanged.
  - 390×844: the search row is filled, a tap opens the palette (364px wide, 44px rows), and there's no document scroll. No console errors.
  - Not pressed: New note, which would create a note. It calls the same action as the tree's New note button.

### R2-T6 note screen (2026-12-31)
- **`NoteView`:** only the markup changed; the loading, saving and leave-flush code (ADR-006) is as it was.
  - The title is Newsreader at `text-h2`, weight 500. The page edge is 16px on phones and 40px from `md` up.
  - Restricted is the kit's `Switch`. Its description is `RESTRICTED_HELP`, given to screen readers by `aria-describedby` and on hover by a `title`. People who can't change it see a quiet "Restricted" with the icon, only when the note is restricted.
  - The linked graph is a kit `ToggleButton` (ghost, sm) with its words. An icon alone didn't say what it opens.
  - The save status is `text-small` muted; "Unsaved" is in the danger colour.
  - The controls row wraps on a phone, so "Saved" goes to a second line when someone else is in the note.
  - The note's text is set to 72ch so lines stay readable (it was the full width). Headings in the text are Newsreader at 500.
  - Image errors are kit toasts ("That image can't go in a note", or "The image could not be uploaded") instead of a red banner. A failed load shows a kit "Try again" button.
  - The panel row's border is `border-line`. The panels themselves are R2-T7.
- **`Toolbar`:** the kit's `Toolbar` with `ToolbarAction`s and icons from `icons.ts`. Arrow keys move along it, and what doesn't fit goes into a "More formatting" menu (seven of fourteen on a 390px phone). Buttons show as pressed when the style is on and put the cursor back in the text.
  - Renamed: "Ordered list" is "Numbered list", "Blockquote" is "Quote", "Horizontal rule" is "Divider".
  - The image picker accepts `IMAGE_TYPES`, now exported from `images.ts`, so it offers exactly what uploads take.
- **`PresenceBar`:** the kit's `AvatarGroup` named "Also in this note", up to 4 `Avatar`s at 32px with a "+N" count. Each ring is the person's cursor colour, so the avatar and the cursor can be matched. The kit's own "+N" is 40px, so the count is drawn here at 32px.
- **Colours for people (`src/lib/yjs/utils.ts`):** eight new `USER_COLORS`, dark enough for surface-coloured name labels (4.5:1 or more; utils.test.ts checks, 2 tests). None is the rust. They live there as data colours, like the graph's. The cursor label text is `--color-surface`. Members' avatars use the same list.
- **Links to other notes (the signature):** a linked note shows as its title in ink with a quiet underline and a small rust dot before it: `LinkDot` (`src/components/LinkDot.tsx`, styled by `.note-dot`), which R2-T7's backlinks and linked notes will use too. A link to a note that doesn't exist yet is muted and dashed, with no dot. Pressing it still makes the note. Links no longer show their `[[ ]]` brackets; the stored text keeps them.
- Checks: 162 tests (was 160), type check, clean build, contrast passes, one `react-aria-components`, no palette classes, hex, uppercase, italic or `transition-all` in the changed files. Production build in the pane, test workspace only:
  - 1440×900: the title is Newsreader 48px/500 and the text column is 727px. Bold on and off showed as pressed and not pressed, left the text unchanged and kept the cursor in the editor.
  - Restricted on Weekly plan turned on (the tree showed "Weekly plan, restricted") and back off.
  - The linked graph opened and closed.
  - 390×844: no document scroll either way, the More menu lists the other seven with their states, and the controls row wraps.
  - Weekly plan's text was the same at the end. No console errors.
  - None of the test notes has a link to another note, and I didn't type into them. So I checked the link look on a sample drawn outside the editor (ink text, rust dot, dashed missing link) and then removed it.
  - Not checked: two people typing at once (cursor labels) and an image upload.
- `LinkDot` came in a second commit, checked by the type check and tests only; it draws the same element the browser check saw.
- Still dark until later tasks: the linked graph panel and the panels under the note (R2-T7).

### R2-T7 note panels (2026-12-31)
- **Linked graph in the inspector, the user's choice (2026-12-31, "just show it like side menu").** The graph moved out of the note page into the kit's inspector, `AppShell`'s right-hand twin of the side menu: a column under the header from 1280px (320px, resizable 280 to 560 with the handle, by pointer, arrow keys or its Narrower/Wider/Reset menu) and a sheet from the side below that.
  - `src/components/shell/shellInspector.tsx`: `ShellInspectorContext` (`show(panel | null)`, `open`, `setOpen`) and `useInspectorIsColumn()` (the kit's 1280px breakpoint). The package doesn't export the kit's own `InspectorContext`, so `WorkspaceShell` controls the inspector (`inspectorOpen`, `onInspectorOpenChange`) and shares it through this context. Pages without a panel have no inspector.
  - `NoteView` gives its `NoteGraphPanel` to the inspector while it is shown. The "Linked graph" button is a kit `Button` with `aria-expanded`, its icon and its words. It stays open from one note to the next.
  - Narrowing the window past 1280px shuts the inspector. Otherwise the column's "open" carried over as an unseen sheet, and the first press only closed it.
  - In a sheet, a tap on a note closes the sheet, so the note shows. The column stays open.
  - The panel shows its own "Linked graph" heading only in the column; the sheet has the title already.
  - Not kept: the inspector's width across reloads. It could go in a cookie like the sidebar's.
- **`NoteGraphPanel`:** a transparent canvas on a `bg-surface` box with a hairline border. Every note is a rust dot, fainter by distance (opacity 1, 0.8, 0.55, 0.35); lines are `line-strong`. Depth is a kit `SegmentedControl` labelled "Links away". With no links, it says "No links yet. Linked notes show here". A `ResizeObserver` sizes the graph, so it follows the column's handle.
  - `src/lib/roleColors.ts` (`readRoleColor`, `withAlpha`, 2 tests) reads the theme's colours for the canvas, which can't use CSS variables. R2-T12's full graph can use it.
  - The graphs' hover label (`.float-tooltip-kap`, from react-force-graph) is drawn as the kit's Tooltip, in globals.css, for R2-T12 too.
- **`NoteLinksPanel`:** "Linked notes" and "Mentioned in" list each note as a link after `LinkDot`. Linked ones have a remove button ("Remove the link to …"). The kit `ComboBox` "Link a note" searches the server as before (title contains, 200ms after typing, up to 8, linked ones left out).
  - The list opens while there is text, saying "Searching" until the results come and "No note by that name" after. With nothing typed it stays shut; otherwise it opened again, empty, after a pick.
  - Adding or removing a link shows at once and undoes itself with a toast if the server refuses. Before, a failure went unnoticed.
- **`TagsPanel`:** the kit `TagInput` labelled "Tags", with every tag in the workspace as suggestions. Tags are still stored trimmed and in lower case ("Review" is kept as "review"). A failed save shows a toast and reloads the stored tags. People who can't edit see the tags as text.
- **`BoardPanel`:** a kit `Select` "Board column" ("Not on the board" and the columns), disabled with "Add a column on the board first" when there are none, and a `Switch` "On the timeline". The positions are worked out as before.
  - Failures now show a toast. A failed column change goes back to the column it had, not the one the page opened with.
  - The debug `console.log` is gone.
- **Layout:** the panels under the note share the text's width (`max-w-note`, a new `--container-note: 72ch` in globals.css, which `.prose` uses too). Links are on the left; tags and the board on the right, at 256px from `md`. On a phone they stack.
  - The kit draws every heading in Newsreader, so the panels' small headings are `font-sans`, to match the field labels.
- **Fixed: the whole page could scroll.** A switch's hidden checkbox (React Aria's `VisuallyHidden`, absolutely positioned) sat inside the note's scroll area, which was not a positioned box, so the hidden checkbox counted toward the page's height. Here it made the page 153px taller than the window, and focusing a field scrolled the page. The scroll area is now `relative`.
- Checks: 164 tests (was 162), type check, clean build, contrast passes, one `react-aria-components`, no palette classes, hex, uppercase, italic or `transition-all` in the changed files. Production build in the pane, test workspace only, and every change undone afterwards (checked in the database, read-only):
  - Weekly plan: added the tag "Review" (stored as "review") and removed it; linked Ideas through the combobox by keyboard (the list closed and the field cleared) and removed the link; moved it from "To do" to "Doing" and back by keyboard (position 0 again).
  - Reading list: timeline off and on (position 1000 again).
  - Inspector at 1440×900: the column opens, resizes from 280 to 384px with the graph following, and the hover label is in the kit's style. At 390×844: the sheet fills the screen, Escape returns focus to the button, a tap on Reading list's dot closed the sheet and opened the note, and narrowing with the column open shuts it.
  - No document scroll at either width after the fix. No console errors.
  - A mistake during the check: a click went to a stale element reference and typed "Review" and Enter into Weekly plan's text, which saved. One undo put the text back exactly, and a reload showed the stored text was the original. Since then each click uses a reference from a fresh search.
  - The link field's full width on phones came last; the type check and tests cover it, not the browser.
- Still open, from before: an open graph doesn't redraw when this tab adds or removes a link, because the refresh signal (`broadcastRefresh`) only reaches other tabs. It redraws on the next note, or when another tab changes links.

### R2-T8 pilot review (2026-12-31)
- **On the local production build, not a Vercel preview (the user's choice).** `mindmap-check`, `next start` on port 3001, in the Browser pane, in the test workspace. Checklist and record: `reviews/2026-12-31-r2-pilot-review.md`.
- **Approved as it is ("Looks good").** The look is settled for R2-T9 to R2-T15: Parchment, Newsreader headings, Inter for the rest, one rust accent, the rust dot only on links to other notes.
- The user changed none of the five open questions, so what is built stays:
  - The places stay in the sidebar, not in the header as the spec says.
  - Search results don't say which tag matched.
  - Links to other notes show without `[[ ]]`.
  - The inspector's width isn't kept across reloads.
  - The same-tab graph refresh is left for later, outside release 2.
- No code changed in this task.

### R2-T9 board, part 1 (2026-12-31)
- **`src/components/board/`**: a generic `Board`, columns and cards in, `onMoveCard` and `onReorderColumns` out, no data access, as the architecture says.
  - Each column is a React Aria `GridList` with its own `useDragAndDrop`, and accepts cards from any column (one drag type for cards, one for columns). Cards drop between cards or, in an empty column, on the column.
  - A column moves by the grip in its header (`useDrag` with a drag button, `useDrop` on the header). React Aria's `useDrop` stops the event, so a column can't be dropped on its cards, only on another column's header.
  - Every card has a More menu: Move up, Move down, Move to (a submenu of the other columns, landing at the end). Every column has one: Move left, Move right, then whatever `columnMenu` adds (R2-T10's rename, colour and delete). With these, nothing needs a pointer, and keyboard dragging works too (Enter on the grip, Tab between places, Enter to drop).
  - Focus follows the move: after a menu move, the card's More button, so the next step is one Enter away; after a drop, the card; after a column move, its More button. React Aria hands focus back to the card's row about 160ms after a menu fades out, so the board watches focus for 600ms and only moves it from nowhere or from that row.
- **`boardMoves.ts`** is plain functions with 15 unit tests: `applyCardMove`, the menus' moves, and which side a dropped column lands on.
- **Deviation:** the Board is controlled. It keeps no copy of the cards, like the kit's ListView; the caller applies `applyCardMove` and saves. A local copy would have to be reconciled with realtime refreshes, and the caller already holds the notes.
- **Done in T9 that the plan had in T10:** `KanbanView` already feeds the Board and saves through the existing server actions (`reorderKanbanNotes`, `reorderKanbanColumns`), with a toast and a reload when a save fails. Without it the Board couldn't be checked on real data. Still R2-T10: column create, rename, colour and delete; the page header (still the old white "Kanban Board", invisible on Parchment); the old "Add column" form; holding realtime refreshes during a drag (`onDraggingChange` is there for it); removing dnd-kit, `KanbanColumn.tsx` and `KanbanCard.tsx` (unused now).
- **Routing:** the workspace shell wraps its tree in React Aria's `RouterProvider` with Next's `router.push`, so a card's link (and any React Aria link) is a client navigation.
- **Found and fixed while checking:**
  - An empty column's drop target was announced as "Drop on No cards". React Aria names it after the list by reference, and a name reached by reference ignores the list's own `aria-labelledby`, so the list now has `aria-label` with the column's name.
  - After a card left a column, the cards left behind still offered the old moves (Move up on a card that was now alone). React Aria keeps a card's rendering while the card object is the same; the list now takes `dependencies` for the board.
  - Focusing a card's button from code while focus was outside its list sent focus to the list's first row. The board focuses the row first, then the button.
- **Checked in the browser** (test workspace, local build): menu moves by keyboard and by pointer, within a column and to another (including to the end of a column that has cards), keyboard drags of cards and columns, a pointer drag between cards, column Move left by keyboard, every move stored after a reload, no console errors. At 375 wide the page doesn't scroll, the board scrolls sideways, grips and menus show without hover, and a card's menu opens on tap with 44px rows.
- **Not checked:** a pointer drag into an empty column. The browser tool's drag doesn't fire the moves in between, so the drop never arrives; the keyboard drop into an empty column and the pointer drop between cards both work, and they share the code. Left for the R2-T10 test pass, with a second tab seeing moves live.
- **Security finding, not fixed here (already in production):** `reorderKanbanNotes` and `reorderTimeline` in `src/lib/actions/kanban.ts` check that the caller is a member of the workspace they pass, then update notes with the service-role client by note id alone. A member of one workspace who knows a note's id in another can change its board column, board position or timeline position. Fix: add `.eq('workspace_id', workspaceId)` to both updates and check that `columnId` belongs to the workspace. Recorded in `decisions/security/platform-upgrade.md` and `status.md`.

### R2-T10 board, part 2 (2026-12-31)
- **Header:** the kit's `PageHeader` in `KanbanView` (the page no longer draws one): "Board", its counts ("2 columns · 2 cards", live), and an Add column button. The button sits in the header, not after the last column, so it stays in view on a wide board. With no columns, the kit's `EmptyState` says how cards get on the board (from a note's Board column field).
- **Columns:** each column's menu gains Rename and Delete (danger) after its moves, behind a separator the Board adds only when there are moves. `ColumnDialogs.tsx` follows the notes tree's dialogs: a name dialog for Add column and Rename column (up to 60 characters), and an alert dialog for Delete that says how many cards leave the board and that the notes stay. Saves are optimistic. On an error, a toast names the column and the change is undone (rename) or the board is fetched again (delete). Success is silent, as elsewhere. A new column is scrolled into view.
- **Colours dropped (the user's choice, 2026-12-31).** The picker and its ten hex colours are gone; nothing shows a column colour. `kanban_columns.color` is left as stored. The plan had only create, rename and delete.
- **Refreshes:** a refresh from another tab fetches the columns as well as the notes, so columns added, renamed, reordered or deleted elsewhere show up; before, only cards did. While a card or column is being dragged, realtime changes and refreshes are held and applied in order when it ends (`board/dragHold.ts`, 4 tests). React Aria calls `onDragEnd` itself when the dragged element unmounts on a drop, so the hold can't stick.
- **Focus:** `useFocusLater` moved to its own file with a watch length. After a delete, focus goes to the next column's More button, or the previous one's, or Add column. The dialog lets go of focus up to a second after Delete (measured), so this watch is 1.5s. After a rename it goes back to the column's More button, and after an add to Add column (React Aria's own restore).
- **Loading:** the kit's `Skeleton` in the board's shape (header, three columns of cards), `aria-busy` with a "Loading the board" line for screen readers.
- **Removed:** `KanbanColumn.tsx` and `KanbanCard.tsx`. dnd-kit stays in `package.json` until R2-T11, as the timeline still uses it.
- **Checked in the browser** (test workspace, local build, two tabs): Add column by keyboard (the dialog, the new column, the counts, focus back on the button); the column menu (Move left, separator, Rename, Delete); Rename (the name filled in, focus back on the column's More button); a card moved into the new column; the second tab showing the new column, the rename and the move without a reload; a drag in the second tab holding the first tab's move until it ended; the delete dialog for a column with a card (Cancel focused, "Its card leaves the board. The notes stay.") and without ("It has no cards."); delete; the header at 375 wide (the button wraps under the title). The test board is back as it started.
- **Not checked:** focus after a delete with the 1.5s watch. The first try, at 600ms, left focus on the page; the pane was hidden for the retry, and a hidden page doesn't finish a dialog's fade-out. Also not checked: the empty board, which needs a workspace without columns, and a pointer drag into an empty column. All three are for T17.
- **Test-tool note:** a tab opened in the background keeps React's streamed page in a hidden `S:0` block until it is shown, so a script sees two boards there. That is the browser, not the board.

### R2-T11 timeline (2026-12-31)
- **Main merged in first** (`c0baa3b`): the S-R2-1 fix and CI. `reorderTimeline` now only matches notes of the workspace passed. The only conflicts were in `.10x`, resolved to main's side.
- **List:** the kit's `ListView` with `onReorder` and `reorderItems`, max 3xl wide under a `PageHeader` ("Timeline", a live "N events"). Each row links to its note and shows a muted position number (aria-hidden; the grid already says "row x of y"), the title with a lock for restricted notes, the excerpt on one line, and up to two tags as small `Badge`s plus "+N", from the `sm` breakpoint. `dependencies={[order]}` makes the numbers redraw after a move.
- **Moves:** drag by the handle, keyboard drag from the handle (Enter, arrows, Enter), or the handle's menu (a click without moving; it lists only moves that go somewhere). The order shows at once and is saved with `reorderTimeline` as before, numbered 0, 1000, 2000. A failed save puts the old order back with a toast ("The timeline could not be reordered"). The kit puts focus back on the moved row's handle.
- **Empty:** the kit's `EmptyState` ("Nothing on the timeline yet") says to use the note's On the timeline switch.
- **Changed from before:** the centre spine and alternating cards are gone: the spec chose `ListView`. The refresh button is gone too, because realtime and refresh broadcasts already keep the list current, as on the board. Tags show from `sm` only: on a phone the title and excerpt get the width.
- **Not done:** no hold during a drag here. The kit's `ListView` doesn't report drag start or end, and a change from elsewhere mid-drag just redraws the list, since the drop is by key. When the focused row is removed from another tab, focus goes to the page start (React Aria).
- **Removed:** `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` (no other users; the lock file only lost their entries).
- **Checked in the browser** (test workspace, local build, pane showing): the header, rows, numbers and tags at 1440; a keyboard drag moved Reading list to the top, saved as 0 and 1000, focus on its handle; the handle's menu ("Move Weekly plan": Move up) moved it back, saved; a second tab switching Ideas on the timeline made it appear live with its lock and "3 events", and switching it off removed it; with both notes switched off, the empty state showed live, and switching them back on in order restored positions 0 and 1000; at 375 wide no sideways scroll, 44px handles, tags hidden. The test data is back as it started.
- **Also closed from R2-T10:** with the pane showing, focus after deleting a column landed on the next column's More button, with its focus ring (the 1.5s watch).
- **Not checked:** a pointer drag. The browser tool's mouse doesn't drive native drag and drop, here or on the board. Left for T17, by hand.

### R2-T12 graph (2026-12-31)
- **Which graphs:** the Graph page is the 3D one (`react-force-graph-3d`). The 2D one is the note's linked graph in the inspector, done in R2-T7. This task only did the page.
- **Canvas:** colours read on mount with `readRoleColor`: dots in `action` (rust), lines in `line-strong` (ink at 50%, which three.js applies as opacity), on a transparent background over the box's `surface`. This matches the linked graph, and the pilot approved that. The spec's "rust ink lines" is read as ink lines with rust dots. The hover label is the kit tooltip style already in globals.css.
- **Page:** the kit's `PageHeader` ("Graph"; "3 notes · 1 link", live through `onCountsChange`; "· the 500 latest edited" at the limit). The graph sits in a `rounded-panel` bordered box under it and follows the box with a `ResizeObserver` rather than the window's resize.
- **Folders:** the generated per-folder hues are gone, because the spec gives every node the signature dot. The legend is now a kit `CheckboxGroup` "Folders" (subfolders indented, plus "No folder") that hides and shows each folder's notes and their links, as before. It sits bottom left over the canvas on `surface` with a hairline: no blur, no shadow.
- **Hint:** the library's own controls hint (10px, slate at 70%) breaks the 12px floor and the colours. `showNavInfo={false}`, and the same words in `text-label text-muted` at the top right: "Drag to turn · scroll to zoom · right-drag to move", or "Drag to turn · pinch to zoom" on touch screens (`pointer-coarse`).
- **Fixed along the way:** the client fetch, at mount, at 2s and on refresh, loaded every note while the page loaded the 500 latest. It now uses the same order and limit, so the counts and the limit note agree.
- **Gone:** the refresh button (realtime and refresh broadcasts already redraw it) and the dark spinner loading page. Loading is now a `Skeleton` header and the empty box saying "Loading the graph".
- **Empty:** with no notes, an `EmptyState` ("No notes yet") over the still-mounted canvas, so a note added elsewhere appears.
- **Checked in the browser** (test workspace, local build, pane showing): rust dots and an ink line at 1440, no console errors; the hover label "Ideas" in the tooltip style; unchecking Research by keyboard hid Reading list and its link, and checking it brought them back; a click on Reading list's dot opened the note; a second tab linking Ideas to Weekly plan changed the count to "2 links" live, and removing the link put it back to "1 link"; at 375 wide no page scroll, the touch hint, and 44px folder rows. The test data is back as it started.
- **Not checked:** the empty workspace and the 500-note limit, which would need other data.

### R2-T13 members and invites (2026-12-31)
- **Page:** the kit's `PageHeader` ("Members"; "{workspace} · N members"), then two sections with `Heading level 2 size card`: People and Invite links. Max 3xl wide, the whole page scrolls.
- **People:** the kit's `MemberList`, with roles in `labels.ts` words: Owner, Admin (`dm`), Editor (`player`). Only the owner edits: a role select with Save, and Remove behind the kit's confirming panel. The owner's row and your own never get controls. The owner's role isn't one the list offers, so it goes in as its label; `MemberList` shows an unknown role as it is. A member without a name shows the email once, as the name. The owner also reads "A workspace has one Admin at a time: giving someone the role makes the current Admin an Editor", which the `enforce_single_dm` trigger does and the old page never said.
- **Action:** `changeMember(workspaceId, state, formData)` in `src/lib/actions/members.ts`, bound and used through `useActionState`. It takes the kit's `intent=role|remove` posts, gives only `dm` or `player`, and asks for the changed rows back: a change that row-level security refused matched nothing, and the list shows "The role could not be changed" or "The member could not be removed" under it. `members.test.ts` has 6 tests. The old `updateMemberRole` and `kickMember` had no other callers and are gone. Who may is still decided by row-level security: the owner, never on their own row.
- **Invite links (deviation from the spec):** the spec named the kit's `InviteForm` and `InviteList`, but they take email addresses and a role and offer Resend. MindMap's invites are single-use links with no email and always join as Editor, and adding email invites would be a new feature, out of scope. So `InvitePanel` lists the links with kit parts. Each row has the path in mono, "Expires in 6 days" (from `Intl.RelativeTimeFormat`; days counted on the server so both renders agree), Copy link (turns into "Copied" for 2s, announced as "Link copied"), and Revoke. "New invite link" makes one. With none, the kit's compact `EmptyState` says "No open invite links". Failures are toasts. `revokeInvite` now returns its error and only matches invites of the workspace passed.
- **Who sees invites:** only the owner and admins, who can make and see them under row-level security. Editors used to see an empty "Invite links" section and now see none.
- **Focus:** after a revoke the row goes when the page refreshes, and focus with it. `useFocusLater` (moved from `board/` to `src/components/`) puts it on the next link's Revoke button, or on New invite link.
- **Checked in the browser** (test workspace, local build, pane showing): the page at 1440 with the one member (Owner, "You", no controls) and the one-Admin note; New invite link made a row "Expires in 7 days"; Copy link showed "Copied" and announced it (it really wrote the link to the system clipboard, then the link was revoked); two links made by keyboard and revoked one after the other, with focus on the remaining Revoke and then on New invite link, with the focus ring; at 375 no sideways scroll, the button under the text, 44px tall. The test workspace has no invites left (0 open, 0 in all).
- **Not checked:** role changes, removals and the Admin or Editor view. The test workspace has only its owner, and making another account isn't allowed here. The unit tests cover the action, and T17 should check them with a second person.


# Senior Engineer: platform-upgrade (2026-12-31)
Plan: `decisions/engineering-manager/platform-upgrade.md` · ADR-004

## Release 1

**R1-T1 baseline.** Routes: `/login`, `/pending`, `/workspace/<id>`, a note, `/kanban`, `/timeline`, `/graph` (2D and 3D), `/members`, `/admin/users`, `/admin/workspaces`, `/admin/invites`, and an invite page. Use the browser pane at 1440×900 and 390×844 against the local dev server. Use a workspace with notes, board columns and timeline entries, without changing anyone's data. Screenshots stay in the session scratchpad; the QA report lists what was compared.

**R1-T2 Next 15 and React 19.**
- `npx @next/codemod@15 next-async-request-api .` first, then `npm i next@15 react@19 react-dom@19 @types/react@19 @types/react-dom@19`.
- ESLint goes in this step rather than T3, because `eslint-config-next@14` would block the install on peers.
- `src/lib/supabase/server.ts`: `export async function createClient()` with `const cookieStore = await cookies()`. Then `tsc` lists every caller missing `await` (49 calls in 21 files). Server actions are already async.
- Pages, layouts and route handlers with `params` (11 files, including the doc route and `auth/callback`) take `params: Promise<…>` and `await` it. The codemod does most of this; `tsc` confirms.
- `next.config.mjs`: `serverExternalPackages: ['pg', 'better-sqlite3']` moves out of `experimental`.
- **Tricky:** `@tiptap/react` under React 19 may warn about `flushSync`; `immediatelyRender: false` is already set. Check the note screen in the browser, not only `tsc`.

**R1-T3 Next 16.**
- `npm i next@16.5`, then `npx @next/codemod@latest middleware-to-proxy .`. That renames the file to `proxy.ts` and the function to `proxy`; the matcher and logic stay.
- Delete the `webpack()` block and add `'three', 'react-force-graph-3d'` to `serverExternalPackages`.
- Keep `experimental.staleTimes` and `images.remotePatterns`, but check `next build` doesn't warn about them.
- **Tricky:** Turbopack resolves differently from webpack. Open both graphs, an image in a note and the editor in dev and in the production build (`next start`) before committing.

**R1-T4 Tailwind 4.**
- `npx @tailwindcss/upgrade` on a clean tree. It writes `@import 'tailwindcss'`, a `@theme` block (fonts) and `@plugin` lines, rewrites renamed classes, and swaps PostCSS to `@tailwindcss/postcss`. Then remove `autoprefixer` and `tailwind.config.ts`.
- The typography overrides (`--tw-prose-*`) move to a `.prose { … }` rule in `globals.css`. The unused `surface.*` colours and `darkMode: 'class'` (no `dark:` classes in use) are dropped.
- Keep the tool's compatibility block (borders default to `gray-200`, rings to 3 px) so release 1 looks the same.
- **Tricky:** preflight changes (button cursor, placeholder colour) and the `ring` and `shadow` scale shift. Compare every baseline screenshot; fix in CSS, not by reverting classes.

**R1-T5 `@supabase/ssr` 0.12.** Bump it, read its changelog for anything between 0.5 and 0.12, and run sign-in, sign-out and the session refresh in the proxy. The clients already use `getAll`/`setAll`.

**R1-T6 verify.**
- Run the `yjs-sync` two-tab checks on the throwaway-note pattern: create, test, trash.
- The preview needs the same env vars as production; it uses the live database, so test only with throwaway notes.
- Sign-in on a preview URL needs that URL in the Supabase redirect list. Adding it changes a setting, so ask the user first, or verify sign-in locally and on production after the merge.

## Release 2

**R2-T1 foundation.**
- `globals.css` in this order:
  1. `@import 'tailwindcss'`
  2. `@import '@emilirgi/ui/styles.css'`
  3. `@source '../../node_modules/@emilirgi/ui/dist'` (the path is relative to `src/app`)
  4. `@plugin '@tailwindcss/typography'`
  5. MindMap's layer: `:root` with the six Parchment variables and the font variables, then the prose and collaboration-cursor rules.
- Fonts: `next/font/google` `Inter`, `Newsreader` and `JetBrains_Mono`, each with a `variable`. Set `--font-sans`, `--font-display` and the mono variable from them in MindMap's layer, which comes after the kit's `@theme`.
- `<html lang="en" data-theme="light">`. Mount `ToastRegion` in the body.
- `labels.ts` exports `roleLabel(role)`, `visibilityLabel(restricted)` and `workspaceTypeLabel(type)`, with tests.

**R2-T2 shell.**
- A `WorkspaceShell` client component wraps `AppShell` with `header={<AppHeader … />}` and `nav={…}`. `src/app/workspace/[workspaceId]/layout.tsx` stays a Server Component that fetches and passes props down, as `TopBar` gets them today.
- Use the kit's own phone pattern (menu button, drawer).

**R2-T3, T4 tree.**
- Map today's folder and note rows to `Tree` items with ids prefixed `folder:` and `note:`.
- Drops onto a folder or the top level call `setNoteFolder` and `setFolderParent` (`src/lib/actions`). Moving a folder into its own descendant is refused before the call.
- No order among siblings is stored (the layout sorts notes by `updated_at` descending and folders by `created_at`), so the tree keeps that sort and offers no reorder within a folder.

**R2-T5 palette.** Data comes from what the layout already loads (titles and tags for the workspace). The palette navigates with `router.push`.

**R2-T6, T7 note.**
- `NoteView` keeps all its sync logic; only the markup and styling change.
- The editor class drops `prose-invert`.
- Cursor labels use `--color-surface` text on each user's colour, and `getUserColor` gets a Parchment-legible palette.
- The rust dot is one small component, `LinkDot`, used by the wikilink extension, backlinks and linked notes.

**R2-T9, T10 board.**
- `Board` keeps a local copy of columns and cards. A drop updates it at once and calls `onMoveCard`. The adapter calls the server action and, on error, restores the server's order with a toast.
- Realtime events arriving while `isDragging` is set are queued and applied on drop end.
- Pure helpers (`moveCard`, `reorderColumns`) carry the unit tests.

**R2-T12 graph.** Read the role colours with `getComputedStyle(document.documentElement)` once on mount. Pass them to `react-force-graph` (`backgroundColor`, `linkColor`, `nodeCanvasObject` for the dot). The 3D view gets a light background and the same colours.

**R2-T16 gates.**
- `grep -rE "(slate|gray|zinc|neutral|stone|orange|amber)-[0-9]" src` is empty.
- `grep -rn "lucide-react" src` matches only in `icons.ts`.
- `npm ls react-aria-components` shows one copy.
- `npx ui-contrast` passes.
- Tab through every screen.

## Where it can go wrong
- `cookies()` called outside a request scope after the change (for example at module top level): `tsc` won't catch it. Grep for module-level `createClient()` calls.
- A Server Component passing a function prop into a kit client part: the build catches it. Keep handlers inside client wrappers.
- Kit `Tree` and `ListView` hide `dragAndDropHooks`. Use their own `onReorder` and drop props, not raw hooks; the board is the only place MindMap calls `useDragAndDrop` directly.

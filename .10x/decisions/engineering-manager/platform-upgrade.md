# Engineering Manager: platform-upgrade (2026-12-31)
ADR: `.10x/adrs/004-platform-upgrade-and-kit-ui.md` · Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`

Every task is half a day or less. Each ends with `npm test`, `npx tsc --noEmit` and, where noted, `npx next build`, and its own commit.

## Release 1: the upgrade, no visible change (about 2 days)
| # | Task | Size | Depends on |
|---|---|---|---|
| R1-T1 | Screenshot baseline: 13 routes at 1440 and 390 wide, on the current code | 1 h | none |
| R1-T2 | Next 15 and React 19: codemod for async `params`, `searchParams`, `cookies()`; await the server `createClient()` (49 calls, 21 files); rename `serverComponentsExternalPackages`; fix React 19 types. Build | ½ day | T1 |
| R1-T3 | Next 16: `middleware.ts` → `proxy.ts`; replace the `webpack()` block with `serverExternalPackages`; drop the `lint` script and ESLint packages. Build with Turbopack | 3 h | T2 |
| R1-T4 | Tailwind 4: the upgrade tool, CSS-first config, `@tailwindcss/postcss`, plugins through `@plugin`, prose variables in CSS. Screenshot comparison and fixes. Build | ½ day | T3 |
| R1-T5 | `@supabase/ssr` 0.12. Build | 1 h | T4 |
| R1-T6 | Verify: two-tab sync checks; on a Vercel preview, sign-in, pending, invite, admin, board, timeline, both graphs; QA notes | 3 h | T5 |
| R1-T7 | Ship: PR, merge on the user's go-ahead, production check | 1 h | T6, user |

## Release 2: every screen on the kit (about 8 days)
| # | Task | Size | Depends on |
|---|---|---|---|
| R2-T1 | Kit foundation: install `@emilirgi/ui`, `react-aria-components` (~1.23), `lucide-react`; `globals.css` with the kit and the Parchment layer; fonts, `data-theme`, `ToastRegion` in the root layout; `icons.ts`; `labels.ts` with tests; `ui-contrast` | ½ day | R1 shipped |
| R2-T2 | Shell: `AppShell`, `AppHeader`, account menu with "Site admin", workspace switcher in the sidebar slot, phone collapse; replaces `TopBar` and `Sidebar` | ½ day | T1 |
| R2-T3 | Notes tree, part 1: the kit `Tree` showing folders and notes, selection, new note and folder, rename and delete actions | ½ day | T2 |
| R2-T4 | Notes tree, part 2: move notes and folders into another folder or the top level by dragging (`allowsDropInto`, `moveTreeItems`) and by keyboard, calling `setNoteFolder` and `setFolderParent`; no reordering among siblings (no stored position) | ½ day | T3 |
| R2-T5 | `CommandPalette` (⌘K) for titles and tags, replacing the sidebar search | 3 h | T2 |
| R2-T6 | Note screen: Newsreader title, kit `Toolbar` and `ToggleButton`, Restricted `Switch`, `AvatarGroup` presence, prose and cursor styles | ½ day | T2 |
| R2-T7 | Note panels: `TagInput`, link `ComboBox` with the rust dot, board `Select` and timeline add, linked graph panel | ½ day | T6 |
| R2-T8 | **Pilot review:** branch preview; the user reviews the shell, tree and note screen at desktop and phone width; adjust | 2 h + user | T4, T5, T7 |
| R2-T9 | Board, part 1: generic `Board` on `useDragAndDrop`, keyboard "Move to column", move logic with unit tests | ½ day | T8 |
| R2-T10 | Board, part 2: `KanbanView` adapter on the server actions, column create, rename and delete, refreshes held during a drag; remove dnd-kit from the board | ½ day | T9 |
| R2-T11 | Timeline on `ListView` with `reorderItems`; remove dnd-kit | 3 h | T8 |
| R2-T12 | Graph 2D and 3D in Parchment: canvas colours from the CSS variables, rust lines and node dots, page chrome | ½ day | T8 |
| R2-T13 | Members and invites: `MemberList`, `InviteForm`, `InviteList`, role words from `labels.ts` | 3 h | T8 |
| R2-T14 | Admin: `DataTable` for users, workspaces and invites; admin navigation | ½ day | T8 |
| R2-T15 | Login, pending and invite on `AuthLayout`; new-workspace `Dialog`; `Skeleton` loading states; empty states; errors as toasts | ½ day | T8 |
| R2-T16 | Clean-up gates: colour grep, icons only from `icons.ts`, hand-drawn icons and `@tailwindcss/forms` removed, motion rules, `ui-contrast`, keyboard pass, unslop checklist | 3 h | T10–T15 |
| R2-T17 | Verify: tests, `tsc`, build, the board test pass, two-tab checks, screenshots of every screen at both widths for the user on the preview | ½ day | T16 |
| R2-T18 | Ship: merge on the user's approval, production check | 1 h | T17, user |

## Sequencing
- Release 1 is a straight line. Release 2 starts only after release 1 is live and checked.
- In release 2, T3 to T7 can go in any order after T2. T9 to T15 wait for the pilot review (T8), then are independent of each other, except T10 after T9.
- Each release lives on its own branch from `main`: `platform-upgrade` (release 1), then `platform-redesign` (release 2), with Vercel previews.

## Risks and unknowns
- **Tailwind 4 visual drift (R1-T4)** is the most likely overrun. Time-box the fixes to the half day; anything left is listed in the QA report for the user.
- **The board (R2-T9, T10)** is the largest behaviour change. If it runs over, it gets a third task rather than squeezing the test pass.
- **The pilot (R2-T8)** may change the look. Later tasks wait for it on purpose.
- Unknown: how much of `NoteTree.tsx` (653 lines, native drag) maps onto the kit `Tree` directly; R2-T3 reports this before T4 starts.
- Found in planning: notes and folders store no position among siblings (notes sort by last edited, folders by creation). The tree keeps that order and only moves items between folders; the spec was corrected.

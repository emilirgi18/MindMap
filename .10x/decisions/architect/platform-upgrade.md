# Architect: platform-upgrade (2026-12-31)
ADR: `.10x/adrs/004-platform-upgrade-and-kit-ui.md` · Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`

## Shape
Two releases on one branch line. Release 1 changes the platform under unchanged screens. Release 2 replaces the UI layer and leaves data access, server actions, the save route and collaboration as they are.

## Components after release 2
| Area | Where | Role |
|---|---|---|
| Root layout | `src/app/layout.tsx` | `<html data-theme="light">`, the three `next/font` families, `ToastRegion` |
| Styles | `src/app/globals.css` | Tailwind, the kit's stylesheet, `@source` for the kit, then MindMap's layer: Parchment variables, prose and cursor styles |
| Shell | `src/components/shell/` | `AppShell` + `AppHeader` (nav, account menu with "Site admin"), sidebar slot with the workspace switcher and the notes `Tree`, `CommandPalette` |
| Board | `src/components/board/` | Generic `Board` on `useDragAndDrop`: columns and cards in, `onMoveCard` and `onReorderColumns` out. No data access |
| Board adapter | `src/components/kanban/KanbanView.tsx` | Calls the kanban server actions; keeps the `postgres_changes` and broadcast refresh; holds refreshes until a drop ends |
| Icons | `src/components/icons.ts` | Kit icons plus `lucide-react` at 16 px, 1.5 stroke |
| Labels | `src/lib/labels.ts` | Stored role and visibility values to screen words |
| Proxy | `proxy.ts` (was `middleware.ts`) | Session refresh, public routes, the approval gate; unchanged logic |

## Data flow
Unchanged. Server Components fetch with the server Supabase client (now awaited). Client components call server actions and `PUT /api/notes/[noteId]/doc`. The board, timeline and graph refresh from Realtime as today. No database change in either release.

## Boundaries
- Screens never use palette colour classes; only the kit's role tokens.
- Screens never spell out stored role values; they go through `labels.ts`.
- The `Board` component knows nothing about notes or Supabase, so it can move into the kit.
- `src/server/**`, `src/lib/collab/**` and the doc route are not touched, apart from the `createClient()` await where they call it.

## Failure modes
| Failure | Effect | Guard |
|---|---|---|
| `proxy.ts` matcher or cookie handling differs | Sign-in loops or the approval gate opens | Same logic and matcher; checked by hand on the preview |
| Turbopack mis-bundles three.js or the graph | Graph page fails | `serverExternalPackages`; graph stays `ssr: false`; checked on the preview |
| Kit base styles override the editor | Note text or cursors look wrong | MindMap's layer last; the note screen is the pilot |
| A Realtime refresh lands mid-drag | A card jumps or a move is lost | Refreshes wait for the drop; the server answer wins |
| A second copy of `react-aria-components` | Drag and drop or focus breaks across parts | Pinned to the kit's range; `npm ls` shows one copy |

# ADR-004: Platform upgrade in version steps, then every screen on `@emilirgi/ui` with a Parchment theme

**Status:** Proposed (follows the spec the user approved on 2026-12-31; waiting for the user's approval of this record)
**Date:** 2026-12-31
**Feature:** platform-upgrade (sub-project 2 of `general-notes`)
**Author:** 10x-Team (Architect + Staff Engineer)

## Context
- MindMap runs Next 14.2, React 18.3 and Tailwind 3.4. The user's kit, `@emilirgi/ui` 1.0, needs React 19 and Tailwind 4.1+. The user's other apps run Next 16.5, React 19 and Tailwind 4.3.
- Production is live with nine members, and dev is prod.
- Every screen hard-codes slate, gray and orange classes (46 files), uses about 40 hand-drawn icon components, and drags with dnd-kit (tree, board, timeline).
- The user chose to fold the redesign into this sub-project and to ship it as two releases (spec §1).
- Facts checked on 2026-12-31:
  - Every kit part the spec names exists in `@emilirgi/ui` 1.0.0. The kit depends on `react-aria-components` ~1.23 and ships 34 icons (arrows, chevrons, close, plus, search, link, file, more, menu and similar), drawn at a 1.5 to 1.75 stroke.
  - The kit's brand mechanism is re-pointing its role variables (`--color-bg`, `--color-surface`, `--color-ink`, `--color-muted`, `--color-action`, `--color-action-ink`) in the app's own CSS, after the kit's stylesheet.
  - TipTap 2.27, `react-force-graph-2d`/`-3d`, zustand 4.5, dnd-kit and `lucide-react` accept React 19.
  - Next 16 builds with Turbopack and refuses a custom `webpack()` config. It renames middleware to proxy and drops `next lint`.
  - The server `createClient()` has 49 calls in 21 files, which must `await` it once `cookies()` is async.

## Decision

### 1. Release 1: upgrade in version steps, with no visible change
- Order, one commit each, with `npm test`, `tsc --noEmit` and `next build` passing after each:
  1. Next 15 and React 19, with the official codemods (async `params`, `searchParams`, `cookies()`). The server `createClient()` becomes `async`.
  2. Next 16: `middleware.ts` becomes `proxy.ts` with the same logic. The `webpack()` block is replaced by `serverExternalPackages: ['pg', 'better-sqlite3', 'three', 'react-force-graph-3d']`. The `lint` script and the ESLint packages go.
  3. Tailwind 4 with `npx @tailwindcss/upgrade`: CSS-first config in `src/app/globals.css`, `@tailwindcss/postcss`, the forms and typography plugins through `@plugin`, and the tool's compatibility styles so changed defaults (border colour, ring width) keep today's look.
  4. `@supabase/ssr` 0.12.
- The kit is not installed in release 1.
- "No visible change" is checked by screenshots of a fixed list of screens before and after, at desktop and phone width.

### 2. Release 2: the kit as the only UI layer
- **Styles:** `globals.css` is `@import 'tailwindcss'`, then `@import '@emilirgi/ui/styles.css'`, then `@source` for the kit's `dist`, then MindMap's own layer: the Parchment brand variables, the note text (prose) styles and the collaboration cursor styles.
- **Theme:** Parchment re-points the kit's role variables on `:root`: `--color-bg #f7f4ee`, `--color-surface #fdfbf7`, `--color-ink #1f1b16`, `--color-muted #5e554a`, `--color-action #b4501c`, `--color-action-ink #ffffff`. `<html data-theme="light">` is fixed: no theme switch and no dark block until a dark twin is designed. `npx ui-contrast` is a release gate.
- **Colours:** screens use role tokens only (`bg-bg`, `bg-surface`, `text-ink`, `text-muted`, `bg-action`, `text-action-ink`, `border-line`). A grep for palette classes (`slate|gray|zinc|neutral|stone|orange|amber`) in `src/` must come back empty.
- **Fonts:** `next/font` loads Inter, Newsreader and JetBrains Mono, and the root layout maps them to `--font-sans`, `--font-display` and the mono variable.
- **Composition:** pages stay Server Components and fetch as today. Interactive kit parts are client components. The kit's `ToastRegion` is mounted once in the root layout.

### 3. The board is built in MindMap on `react-aria-components`
- A generic `Board` component in `src/components/board/` takes columns and cards and reports moves: `onMoveCard(cardId, toColumnId, index)` and `onReorderColumns(order)`. It uses `useDragAndDrop` and offers a keyboard "Move to column" menu. It holds no data access.
- `KanbanView` adapts it to MindMap: it calls the existing server actions (`moveNoteToColumn`, `reorderKanbanNotes`, `reorderKanbanColumns`) and keeps today's `postgres_changes` and broadcast refresh.
- The board shows moves at once and corrects itself from the server's answer. A refresh that arrives while a card is being dragged is applied after the drop.
- `react-aria-components` is a direct dependency pinned to the kit's range (~1.23), and `npm ls react-aria-components` must show one copy.
- The tree uses the kit's `Tree` (`onReorder`, `allowsDropInto`, `moveTreeItems`) and the timeline the kit's `ListView` (`onReorder`, `reorderItems`). dnd-kit is removed.

### 4. Icons
The kit's icons where it has one. For the rest (formatting, folders, the board, timeline and graph views, members, trash), `lucide-react` at 16 px with a 1.5 stroke, re-exported from one module, `src/components/icons.ts`, so screens import icons from one place. The hand-drawn icon components and `✕` glyphs are deleted.

### 5. Role names on screen come from one module
`src/lib/labels.ts` maps stored values to the words on screen: `dm` → Admin, `player` → Editor, `owner` → Owner, `dm_only` → Restricted, `campaign` → Shared. No screen spells out a stored role value. `data-layer` renames the stored values and changes only this module.

## Alternatives considered
| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Jump straight to Next 16 and Tailwind 4 in one commit | Fewer commits | A failed build mixes four upgrades' errors | Harder to find the cause |
| Fresh Next 16 project, code copied in | Clean config | Every file moves; small behaviours get lost | Too much churn for a live app |
| Keep a JS Tailwind config through `@config` | Smaller first diff | Two config styles to maintain; the kit and the user's other apps are CSS-first | Out of step with the kit |
| Upgrade and redesign in one release | Fewer releases | A failure after deploy can't be traced to one of them | The user chose two releases |
| Keep dnd-kit for the board | No board rewrite | Two drag engines, and the kit's keyboard and screen-reader support missing on the board | Spec §7.2 removes dnd-kit |
| Build the `Board` part in the kit first | Reusable at once | Blocks this work on a kit release and its review | Shaped to move into the kit later instead |
| Kit icons only | One source | The kit has no formatting, folder or view icons | Not enough icons |
| Write the role words inline per screen | Nothing new | `data-layer` would have to find every label again | One module is cheaper |
| A light/dark theme switch now | Ready for a dark twin | Doubles visual checks for a theme nobody designed | Parchment is light only (spec §6) |

## Consequences

### Positive
- MindMap matches the kit and the user's other apps, so fixes and habits carry over.
- Each screen is rebuilt once, on parts that already handle keyboard, focus and screen readers.
- Release 1 isolates upgrade problems from design problems.
- Role words and icons each live in one place.

### Negative
- Release 2 touches nearly every component, a large diff to review.
- Older browsers (before Safari 16.4, Chrome 111, Firefox 128) lose the layout.
- `lucide-react` is an extra dependency next to the kit's icons.
- No ESLint until someone sets up a flat config.

### Risks
- **`proxy.ts` breaks sign-in or the approval gate.** Mitigation: same logic, checked by hand on the preview (sign-in, pending, invite).
- **The kit's base styles fight the prose or cursor styles.** Mitigation: MindMap's layer comes after the kit's; the note screen is the pilot.
- **Turbopack or React 19 breaks the editor, Yjs or three.js.** Mitigation: the two-tab sync checks and both graphs on the preview after release 1.
- **Board moves race with live refreshes.** Mitigation: refreshes wait for the drop; the server's answer is the source of truth; its own test pass.

## Dependencies
- Depends on: ADR-003 (the save route and collaboration stay as built), the parent spec §6 and §7.
- Constrains: `data-layer` changes stored role values only through `src/lib/labels.ts` and adds the viewer role to the member screens built here. `files-page` uses this shell, theme and icon module. A later dark twin adds a `[data-theme='dark']` block to MindMap's layer.

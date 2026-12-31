# Staff Engineer: platform-upgrade (2026-12-31)
ADR: `.10x/adrs/004-platform-upgrade-and-kit-ui.md`

## Working rules for release 1
- Codemods first, hand fixes second, one version step per commit. After each: `npm test`, `npx tsc --noEmit`, `npx next build`.
- Stop the dev server before `next build` and restart it afterwards (they share `.next`).
- Every `createClient()` from `@/lib/supabase/server` is awaited; `tsc` finds any that aren't.
- Before the first step, take the screenshot baseline: a fixed list of screens (login, pending, workspace home, note, board, timeline, 2D and 3D graph, members, admin users, workspaces and invites) at 1440 and 390 wide. Compare after the Tailwind step.

## Standards for release 2
- **Colour:** kit role tokens only. Gate: `grep -rE "(slate|gray|zinc|neutral|stone|orange|amber)-[0-9]" src` is empty, and no hex colours outside `globals.css` and the graph's canvas colours, which read the CSS variables.
- **Type:** weights 400 and 500 (600 rarely); sentence case; no uppercase tracked labels; no italic for emphasis; `tabular-nums` for counts; nothing under 12 px.
- **Icons:** only from `src/components/icons.ts`; 16 px, 1.5 stroke; they take the text colour.
- **Motion:** the kit's motion stylesheet; no `transition-all`, no `animate-pulse` on things that aren't live, no `hover:scale`.
- **Copy:** no exclamation marks, no trailing periods on labels and buttons, role words from `labels.ts`.
- **Server and client:** pages stay Server Components; only interactive parts are client components.
- **Dependencies:** `react-aria-components` pinned to the kit's range; `npm ls react-aria-components` shows one copy.

## Tests
- Keep the 53 Vitest tests green.
- Add unit tests for the pure parts: `labels.ts`, and the board's move logic (where a card lands, the order sent to the server).
- Board test pass by hand: within a column, across columns, column reorder, keyboard moves, a second tab sees the moves live.
- The `yjs-sync` two-tab checks run again after each release.

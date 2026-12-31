# QA report: platform-upgrade, release 2 (2026-12-31)
Branch `platform-redesign` at `5a6f2d0` (R2-T1 to R2-T16, with `main` merged in). Every screen on `@emilirgi/ui` 1.0.0 in the Parchment palette. ADR-004.

Verdict: **ready for the user's preview review (R2-T18).** The gates pass, the board's keyboard moves work and reach a second tab live, and every screen is shot at both widths next to the release 1 baseline. Nothing blocks the release. The checks the test tools can't run are listed under "By hand", for the user before or after the merge.

## Merge of `main` (before verifying)
`main` had the workspace image cleanup (`046dcfc`) since release 2 branched. Merged as `5a6f2d0`.
- One conflict, in `deleteWorkspace` (`src/lib/actions/admin.ts`). The result keeps both changes: it returns `{ error: 'Forbidden' }` to a caller who isn't the site admin, deletes only a shared workspace (`type = 'campaign'`), says "Not found" when nothing matched, then removes the workspace's stored images, logs any that stay, and returns `{ images }`.
- `main`'s `deleteWorkspace.test.ts` assumed the old behaviour (a throw, rows without `type`). It now gives its rows `type: 'campaign'`, expects the error result, and adds a test that a personal workspace and its images are never touched. `admin.test.ts` gives its mock client a storage stub and expects `{ images: { removed: 0 } }`.

## Gates
| Gate | Result |
|---|---|
| `npm test` (Vitest) | 28 files, **228 passed** |
| `npm run typecheck` | clean |
| `next build` (16.5.3, Turbopack), from an empty `.next` | passes: 18 routes and the Proxy |
| `npm run contrast` | every pair passes in light and dark |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Palette grep (Tailwind 3 colour classes and hex outside the theme and data-colour modules) | none |
| `lucide-react` imports | `src/components/icons.ts` only |
| `react-aria-components` | one copy (1.23.0) |

## Board (production build, test workspace, two pane tabs, keyboard only)
Tab A made each move; tab B watched.

| Move | A | B, without a reload |
|---|---|---|
| Card menu, Move to: Reading list to To do | Doing shows "No cards"; focus stays on the card's More button | pass |
| Card menu, Move up within To do | focus on the card's row | pass |
| Keyboard drag within a column ("Insert after Weekly plan") | "Drop complete." announced | pass |
| Keyboard drag into the empty column ("Drop on Doing") | "Drop complete." | pass |
| Column menu, Move right on To do | columns Doing, To do; focus stays on the column's More button | pass |
| Keyboard drag of the column back | the Doing header shows the drop outline; "Drop complete." | pass |

No toast and no console error. The board ended as it started (To do: Weekly plan; Doing: Reading list), and a reload's server render had that order.

The timeline's keyboard and menu moves, and a second tab seeing them live, passed at R2-T11 and weren't run again.

## Two tabs on a note
- Weekly plan open in two tabs: each shows the other under "Also in this note", and the page says "Saved".
- Typing checks (live relay, a conflict, leaving the page) weren't run here: typing into notes is left to the user. Release 2 doesn't change the code they test. Under `src/lib/yjs` only the cursor colour list changed. The provider, the save loop, `/api/docs` and `src/server` are as release 1 shipped them (R1-T6 pass, then ADR-006).

## Screens
Shot at 1440×900 and 390×844 on the production build: sign in (plain, and after a failed Google sign-in from an invite link), invite link that can't be used, not found, note, note with the linked graph, board, timeline, graph, members, search, site admin users, workspaces and invites. Phone width adds the sidebar drawer. Two contact sheets put each next to its release 1 shot (session scratchpad, `shots-r2/sheet-desktop.png` and `shots-r2/sheet-phone.png`). They stay out of the repository because the admin pages show real accounts.

- The three phone problems recorded in the baseline are gone. Workspace screens use the full width and the sidebar opens as a drawer. The admin tables scroll inside their own box, and the page doesn't scroll sideways. The graph's legend and hint sit inside the canvas.
- Escape closes the drawer, the linked graph sheet and the search palette, and focus goes back to the button that opened each.
- Waiting for approval: an approved account is sent home, so it can only be seen with an unapproved one (by hand).
- Signed out, every path except `/login` goes to sign-in, so the signed-out not found is the sign-in page; the not-found page was shot signed in.
- Small, not a defect: on the phone, the admin workspaces table wraps a long workspace name over four lines.

## A test quirk, not a bug
A pane tab in the background gets no animation frames. After a reload, React's batched Suspense reveal waits for one, so the page can stay on its `loading.tsx` fallback while the server HTML already holds the page (the hidden segment had the board). Shots were taken after a fresh navigation instead.

## By hand (the test tools can't do these)
- Pointer drags on the board, into an empty column too, and on the timeline: the browser tool can't drive native drag and drop.
- Two people typing at once: cursor labels in the new colours. An image upload, and its error toast.
- A real Google sign-in round trip, and coming back to the page asked for.
- Waiting for approval with an unapproved account. `error.tsx`. A workspace with no notes.
- Members: a role change and a removal, and the Admin and Editor views, with a second account.
- Site admin: focus after a real delete or revoke. This changes live data, so only with the user's go-ahead.
- The graph's folders now share one colour (folder hues dropped, per the spec).

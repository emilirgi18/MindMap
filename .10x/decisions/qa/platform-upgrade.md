# QA: platform-upgrade (2026-12-31)

## Screenshot baseline (R1-T1, done 2026-12-31, on Next 14.2 / React 18 / Tailwind 3.4)
- Taken in the browser pane against the local dev server and the live database, at 1440×900 and 390×844.
- Screens (12): login, pending, invite (bad token), note, note with the 2D linked graph, board, timeline, graph page (3D), members, admin users, admin workspaces, admin invites. Phone width: the same minus the linked graph.
- Images stay out of the repository (the admin screens show members' names and emails). Their paths are listed in the session scratchpad, `baseline-r1.md`.
- **Test workspace:** "Test fixtures (delete later)" (`c6c70775-f682-4997-812d-e3d9c6a879ad`), a shared workspace owned by the pane's test account, created through the app with the user's approval:
  - Weekly plan: heading, bullet list, tags planning and work, board column To do, on the timeline
  - Reading list: in folder Research, numbered list and quote, linked to Weekly plan, tag books, board column Doing, on the timeline
  - Ideas: DM-only
  - Keep it for the release 2 comparisons; the user can delete it afterwards (admin workspaces page).
- `ADMIN_USER_ID` in `.env.local` is set to the pane's test account (user-approved) so the admin pages open locally. Production keeps its own value.

## Found on the current code (not release 1 changes; release 2 fixes them)
- At phone width every workspace screen is squeezed beside a fixed sidebar (the editor shows one letter per line), and the pending page's message is crushed the same way.
- Admin tables are cut off on the right at phone width.
- The 3D graph's legend and hint overlap the canvas edge at phone width.

## Release 1 comparisons
- **R1-T4 Tailwind 4 (2026-12-31):** all 12 baseline screens re-shot on the production build at 1440×900, plus board and admin users at 390×844. No visible difference except data (sidebar order follows last edit). Unavoidable differences: none. Three classes that never rendered in v3 were removed rather than allowed to appear (see `decisions/sde/platform-upgrade.md`).
- **R1-T5 `@supabase/ssr` 0.12 (2026-12-31):**
  - Screens are unchanged: the board, timeline, 3D graph, note and admin users all render. Before the realtime fix the board was a blank browser error page.
  - Signed out, on the production build: pages redirect to `/login?next=…`, which now comes from the proxy. `/pending` and `/login` are open. A doc save gets 401, and a forged token gets `/login`.
  - Signed in: the approval gate passes, two saves through the proxy returned 200, and the Ideas test note was put back.
  - Two tabs: adding Ideas to the board in one tab showed the card in the other without a reload, and removing it took it away again.
  - Not exercised: sign-out and sign-in (the pane holds the user's own session), and a real token expiry. Both are for R1-T6.

- **R1-T6 verify (2026-12-31):** report in `.10x/reviews/2026-12-31-platform-upgrade-r1-qa-report.md`.
  - Every baseline screen re-shot on the production build at both widths and diffed pixel by pixel: content areas identical; only the sidebar order differs (data).
  - Two-tab sync: relay, late joiner, presence, saves, conflict merge, reload, quick note switch and leave-page flush pass.
  - **Fails, pre-existing (yjs-sync):** leaving a page right after typing loses the edit if the other tab saved after this tab's last save. The keepalive save gets a 409, and the retry can't run while the page unloads. Needs its own fix.
  - Image upload works. One test object stays in storage under the test workspace (path in the report).
  - Session refresh with a real expiry: one request 43 s past expiry got a fresh one-hour token from the proxy, with no-store headers.

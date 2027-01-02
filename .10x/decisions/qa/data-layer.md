# QA: data-layer

## DL-T31 The cut-over rehearsal (2027-01-02)
- **Run:** `npm run rehearse:cutover -- --export ~/Backups/mindmap/mindmap-live-2027-01-02.json.gz`, on PGlite in memory, from branch `claude/awesome-shtern-af3bba` (the DL-T31 commit). The export is live's of 2027-01-02 05:27 UTC (DL-T29): 11 tables, 472 rows, 125 notes, 9 users.
- **Result: passed, all 11 steps**, in under 3 seconds, on the first run:

  | Step | What it showed |
  |---|---|
  | load | 11 tables and 472 rows, the same counts as the export |
  | drift | no fix migration; the replay's 3 publication tables taken out, as live has none |
  | baseline | `0001_baseline` recorded as applied |
  | expand | `0002_expand` and `20240101000015` in one transaction |
  | import | 9 Google identities: 9 account rows written, 0 profiles filled |
  | before list | 9 users, 579 readable and 579 editable user-note pairs |
  | switch | `20240101000016` and `0003_switch` in one transaction; 5 roles, 3 workspace types and 2 `restricted` flags changed, nothing else |
  | import again | 0 account rows added; 9 in all |
  | after list | 9 users, 579 and 579: the same as the before list |
  | reverse switch | the expanded catalog back; `0003_switch` forgotten; only the 2 `restricted` flags left changed |
  | before list again | the same as the first |

- **Also on live (DL-T30, read-only):** the trial before list gave the same 579 pairs, and applying the old rules by hand to the export gives the same notes for all 9 users.
- **What it covers:** the migrations and the reverse switch on live's data and live's catalog (less the publication), the account import, and each user's notes under the old rules and the new code, through the switch and back.
- **What it doesn't cover:**
  - Supabase itself: Realtime, Storage, Supabase Auth, and its own `auth.uid()`. The replay's `auth.uid()` is a stub; DL-T30's trial on live showed live's reads the claims the same way.
  - `email_verified`: the export has no `email_confirmed_at`, so on the replay every profile's stays false. The fill is tested on fixtures (DL-T30).
  - The switch's locks and timing on live, and sign-in through Better Auth (DL-T33).
  - Data newer than the export. The rehearsal loads a backup from before the expand only, so it can't run on an export taken after DL-T32.
- **Rehearsal checks proved by deliberate breaks:** see `decisions/sde/data-layer.md` (DL-T31).

## DL-T32 The rehearsal on the pre-expand backup (2027-01-02)
- **Passed all 11 steps** on `~/Backups/mindmap/mindmap-live-2027-01-02-pre-expand.json.gz` (08:16 UTC), minutes before the expand ran on live. The results were the same as DL-T31's run. It is the last backup the rehearsal can load.
- **On live,** before lists before the expand, after it and after the account import gave the same notes for all 9 users: the expand and the import changed nothing for the old site.

## DL-T33 QA, phase 5: not passed yet (2027-01-02)
- **The run:** a production build on SQLite with the seeded accounts and live Realtime, one host per role, two tabs at a time. The report is `reviews/2027-01-02-data-layer-qa-report.md`.
- **Findings:**
  - **QA-1, blocks the cut-over:** `docStore.save` and `seed` don't set `updated_at`, which sorts the tree, search, the graph's limit and "Recent notes". Release 2 had the trigger that `000016` drops.
  - **QA-2, blocks viewers:** a note with no stored document can't be opened by a viewer ("Note not found"). The first conversion needs `note.edit`.
  - **QA-3, blocks viewers, intermittent:** 4 of about 15 full loads as a viewer stayed on "Opening note". The note view never hydrated, and there was no console error. Cause not found.
  - **QA-4, small:** a viewer's board column menu opens empty (`Board.tsx`).
  - **QA-5, small:** a viewer's note says "Saved".
- **Passed:**
  - live typing both ways, in about 100 ms;
  - the tree within 1.7 s and the board within 4.7 s;
  - the viewer's read-only interface, live updates and absence from presence;
  - live Realtime refusing a viewer's send (a probe event);
  - the server refusing a viewer's save;
  - restricted notes hidden, with 404s from their routes;
  - invites with both roles, used and reused;
  - the site admin pages, with revoke and approve;
  - every screen at 1440 and 390 beside release 2.
- **Not run:**
  - the image upload [go-ahead, live Storage];
  - CI on three engines [push];
  - Google sign-in (DL-T16's values);
  - a read-only count on live of the notes with no document [go-ahead].
- **For the next QA run:** the four findings that need code come back as tests. QA-1 as a contract test on every engine. QA-2 and QA-3 each as a viewer's first full load of a note in the browser, several times, with the pane shown.

## DL-T33 recheck after the fixes (2027-01-02)
- **The run:** a production build of the fixes, on the local SQLite data, with the browser pane shown.
- **QA-3 withdrawn:** the test browser, not the app (`decisions/sde/data-layer.md`).
  - In the hidden pane, a reload left the note's part of the page unrevealed (`$~`, `$RB` with 2 entries, no `$RT`), for the viewer and the owner alike.
  - One screenshot released it.
  - With the pane shown, 6 of 6 reloads as a viewer opened.
- **QA-2 passed:**
  - Vic (viewer) opened "Interview: Maya", which had text but no stored document. It showed read-only, with no error, one GET of the doc and no save, and the row stayed without a document.
  - Ola (owner) then opened it, which stored the conversion (version 1), and the viewer listed Ola as present.
  - Ola's first line reached the viewer 3.2 s after typing began: the reopen. The note's text showed once, not twice.
  - Ola's second line arrived live, 100 ms after typing began, and Ola's cursor showed.
  - The viewer made two GETs in all and no PUT.
- **QA-1 passed:** Ola's saves set the note's `updated_at` (09:31:49Z), and it sorts first in the workspace.
- **QA-4 passed:** the viewer's board has 3 columns and 3 cards, with no column menus, card menus or grips. The owner's has 3 of each.
- **QA-5 passed:** no "Saved" on the viewer's note.
- **Still not run:**
  - the image upload [go-ahead, live Storage];
  - Google sign-in (DL-T16's values).

  DL-T33 closed when the upload ran (below).
- **CI, after the push:** CI run 53279224409 on `4888a92`: green. 117 files, 1988 passed and 3 skipped (the same 3 as DL-T9's run), on SQLite, PGlite, Postgres 17 and MySQL 8.4; the boundaries, the type check and `next build` passed too. Its log showed React Aria's drag-handle warning on a viewer's board, which is now fixed (`decisions/sde/data-layer.md`).

## DL-T33: passed (2027-01-02)
- **The last check,** the image upload on live Storage, with the user's go-ahead ("Run the upload test"), on a production build of `a5e9732`:
  - **Before:** the live bucket's folder for the local Atlas workspace (`<ws>/images`, a seed id no live workspace has) held 0 objects.
  - **The upload:** Ola (owner) put a 96×48 PNG (1120 bytes, drawn in the page) into "Interview: Maya" through the toolbar's Insert image picker. The signed upload answered 200, the folder then held that one object (`image/png`, 1120 B), the note showed it at 96×48, and the saved body holds its `/api/images/…` address.
  - **The view:** Vic (viewer) saw it at 96×48 through the image route, with no toolbar and no file picker. Signed out, the route answered 401; a malformed file name, 404.
  - **Removed:** Ola deleted the image from the note, which saved. Then the script removed that one object by name (`qa-images33.ts remove`, 1 removed). The folder is back to 0 objects, a signed read finds none, and the route answers the owner 404.
  - **The board fix in the browser:** the viewer's board had 3 cards, with no handles, menus or draggable cards, and no React Aria warning in the console.
- **DL-T33 passes.** Its plan is done:
  - four roles in two tabs;
  - Yjs, including a viewer (QA-2 fixed);
  - uploads;
  - invites with both roles;
  - admin;
  - the screens at 1440 and 390 against release 2;
  - CI green on three engines (`4888a92`);
  - the rehearsal (DL-T32).
- **Left outside DL-T33:**
  - Google sign-in, which waits for DL-T16's values;
  - `a5e9732` (the board's warning fix) and this record go through CI on the next push.

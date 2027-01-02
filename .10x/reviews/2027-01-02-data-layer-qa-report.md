# QA report: data-layer, DL-T33 (2027-01-02)
Branch `claude/awesome-shtern-af3bba` at `6a6c762` (DL-T1 to DL-T32). ADR-008.

**After the fixes (same day, below):** QA-1, QA-2, QA-4 and QA-5 are fixed and pass in the browser, and QA-3 is withdrawn: the hidden test pane caused it, not the app. CI passed on three engines and the upload passed: **DL-T33 passed.**

Verdict of the first run: **not passed yet.** Three findings block the cut-over (QA-1 to QA-3) and two are small (QA-4, QA-5). Everything else that was run passed: two tabs live both ways, the poller, the viewer's read-only interface, live Realtime refusing a viewer's send, restricted notes, invites with both roles, the site admin pages, and every screen at both widths next to release 2. Not run:
- the image upload, which writes to live Storage [go-ahead];
- CI on three engines, which needs a push [go-ahead];
- Google sign-in, which needs DL-T16's values.

## How it ran
- **The app:** a production build (`next build`, then `next start`) on SQLite (`.local/dev.db`). It was seeded with `seed:local -- --reset --sessions`: six accounts at `example.test` and their dev sessions.
- **Settings:** a launcher in the session scratchpad took only the four Supabase settings (URL, anon key, service role key and JWT secret) from the main checkout's env file, and pinned the database to SQLite.
  - `ADMIN_USER_ID` is the seeded site admin.
  - Google has placeholder values. Better Auth refuses to start without a client: with none, `/login` answers 500 with `[auth] missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET`, as designed.
- **Realtime and the roles:** Realtime is live Supabase, with tokens signed by the local app. Each role has its own host (`localhost`, `127.0.0.1` to `127.0.0.9`), so each keeps its own cookie, and two roles run side by side in two tabs.
- **No live database was touched.** On live Supabase there were only Realtime channels for local note ids, and the probe below, which stores nothing.
- **The browser pane was hidden** for most of the run, so background timers may have run slow; the timings below are upper bounds.

## Findings
| # | Severity | Finding |
|---|---|---|
| QA-1 | blocks the cut-over | Saving a note's text doesn't set `updated_at` |
| QA-2 | blocks viewers | A viewer can't open a note that has no stored document yet |
| QA-3 | withdrawn: the test browser | A viewer's note sometimes never opens on a full page load |
| QA-4 | small | A viewer's board columns have a menu that opens empty |
| QA-5 | small | A viewer's note says "Saved" |

### QA-1 Saving a note's text doesn't set `updated_at`
- **The cause:** `createKyselyDocStore` (`src/server/docs/docStore.ts`) sets `yjs_state`, `body` and `yjs_version` in `save` and `seed`, but not `updated_at`. Release 2 relied on the `notes_set_updated_at` trigger, which `000016` (the switch) drops; the doc store dates from `yjs-sync`, before that. Every other note write sets it (`repos/notes.ts`: "Every write sets `updated_at`").
- **Seen:** the owner and the editor typed into "Welcome to Atlas". It saved (version 1 to 4, with the new lines in `body`), but `updated_at` stayed at the seed's 2026-12-05. The search palette's "Recent notes" lists it last.
- **Effect:** `updated_at` orders the sidebar tree (`listTree`), search (`repos/search.ts`) and the graph's note limit (`repos/links.ts`), as well as "Recent notes". Editing text no longer moves a note up. This is wrong now on SQLite and MySQL, and will be on live once the switch drops the trigger.
- **Fix:** set `updated_at` in `save` and `seed`, with a contract test on every engine.

### QA-2 A viewer can't open a note with no stored document
- **Seen:** the viewer opened "Roadmap", which nobody had opened since the seed (`yjs_state` null, with a body). `NoteView` converts the body and asks the server to store the first document (`PUT /api/notes/<id>/doc` with `seed`). That needs `note.edit`, so it answers 404, and the viewer sees "Note not found" with a Try again that can't succeed.
- **After an editor opened it** (Una, through the invite, below), the document existed and the viewers could read it.
- **On live:** every note that nobody has opened since `yjs-sync` has no document yet, and live will have viewers once invites give that role. How many notes that is, a read-only count on live would tell [go-ahead].
- **Options, for the fix task:**
  - convert every remaining note once at the cut-over, the same conversion the client does, if it runs in Node;
  - show a viewer the stored body, read-only, until a document exists;
  - have the server convert on read.

  Letting a viewer's seed through is not one of them: the server can't check that a seed matches the body, so it would be a write by a viewer.

### QA-3 A viewer's note sometimes never opens on a full page load
- **Seen:** 4 of about 15 full loads of a note as a viewer; none of about 11 as the owner, the editor or the admin.
  - The first two loads on `127.0.0.2` (Vic, "Welcome to Atlas"), one straight after the other.
  - The first load after the invite on `127.0.0.4` (Sam, "Roadmap").
  - One on a dev server (`127.0.0.7:3001`), where Next blocked its dev resources for that host, so it may not count.
- **The stuck page:**
  - The server-rendered header, title and panels show, with "Opening note" where the text goes.
  - The route's loading fallback ("Loading the note") is still in the DOM.
  - The page makes none of the note view's requests (links, tags, board, Realtime token): the note view never hydrated.
  - No console error. An `unhandledrejection` listener, set before a later in-app visit, caught nothing.
- **Not the cause:** a cold cache (a fresh host worked), the viewport (800 px and 1440 px worked), Realtime tokens (every load fetched one) or the stored document (the server sends it).
- **What gets out of it:** in-app navigation always opened the note, and later reloads did.
- **Not reproduced** in dev on `viewer.localhost:3001`.
- **Next step:** a run with the pane shown and React's recoverable errors logged (`onRecoverableError`, or a dev build on an allowed host), then the fix.

### QA-4 A viewer's board columns have a menu that opens empty
- **The cause:** `ColumnHeader` in `src/components/board/Board.tsx` shows the "More for <column>" trigger when `left || right || extra`, but the Move left and Move right items also need `reorderColumns`. A viewer has none, so the menu opens with nothing in it.
- **Fix:** `(reorderColumns && (left || right)) || extra`.
- The cards' drag grips also show for a viewer, disabled: better hidden.

### QA-5 A viewer's note says "Saved"
The header's save status shows for someone who can't save. Hide it when `!canEdit`.

## Checks
| Check | Result |
|---|---|
| Unapproved account | `/pending`, "Waiting for approval", with the account named |
| Owner and editor, two tabs, "Welcome to Atlas" | the owner's line was in the editor's tab when the check ran, with no document reload (over Realtime); the editor's line reached the owner about 100 ms after typing began; the owner's tab lists Eddie Editor as present |
| Tree follows another tab | a new note reached the editor's tree 1.7 s after the owner's click |
| Board follows another tab | a card moved with the menu reached the editor's board 4.7 s after the stamp before the click (polls every 5 s) |
| Viewer's interface | no toolbar, editor read-only (`contenteditable="false"`), no new note or folder, no note menus, no switches, no "Budget"; members page without controls. Except QA-4 and QA-5 |
| Viewer sees edits live | the owner's line reached the viewer about 100 ms after typing began |
| Viewer not in presence | the owner's tab lists nobody while the viewer reads |
| Viewer's token | `read` has 1 topic, `write` none (the editor and owner: 1 each) |
| Live Realtime refuses a viewer's send | a probe event (`qa-probe`, not the app's): the owner's send is acknowledged; the viewer's answers an error; an editor listening on the channel received only the owner's |
| Server refuses a viewer's save | `PUT /api/notes/<id>/doc` as the viewer: 404, version unchanged (4) |
| Restricted note, editor and viewer | missing from the tree and search; its links, tags, doc and token routes answer 404; its address renders the not-found page (status 200, since `loading.tsx` streams; `noindex`), with none of its text |
| Restricted note, admin | all of it 200; editable, with Restricted on |
| New invite link, as a Viewer | made from the members page; the token is `crypto.randomUUID()` |
| Editor link, used by the unapproved account | joined Project Atlas as Editor and was approved; opened the editor |
| The same link again, by another account | "This invite link can't be used", with why |
| Viewer link, used by the site admin | joined as Viewer |
| Site admin pages | users (6), workspaces (2 shared; Atlas with 6 members and 9 notes, the trashed one counted), invites (4, 1 open); the owner is sent home from `/admin` |
| Revoke and approve | revoking is immediate: the account's pages go to `/pending`, the tree and token routes answer 404; approving brings it back |
| Build for QA | `next build` passes (the QA launcher's) |
| Tests, types, boundaries, build | as DL-T31 left them at `fa009ea` (Vitest 1557 passed); DL-T32 and DL-T33 changed no code |
| The rehearsal | passed all 11 steps on the pre-expand backup in DL-T32 |

## Screens
- **Where:** every screen of release 2's sheets at 1440 × 900 and 390 × 844, beside release 2's "After", plus a viewer's note. Two contact sheets in the session scratchpad: `shots-dl33/sheet-desktop.png` and `shots-dl33/sheet-phone.png`.
- **Release 2's admin shots** hold live accounts, so those cells point to release 2's own sheet. Today's admin screens show only the seeded `example.test` accounts.
- **Result:** every screen keeps release 2's layout at both widths, including the phone's drawer, the admin tables scrolling inside their box, and the graph's legend inside the canvas. The phone graph places its nodes a few seconds after the page shows.

## Observed, no action
- Moving a card renumbers the column it lands in, which sets `updated_at` on every card there, so "Roadmap" rose in "Recent notes" when "Launch checklist" joined its column. Release 2's trigger did the same for any update.

## Not run
- **The image upload and view:** the upload writes an object to live Storage under the local workspace's folder, removed afterwards [go-ahead].
- **CI on Postgres 17, MySQL 8.4 and SQLite:** not run since DL-T9; needs a push of the branch, which doesn't deploy [go-ahead].
- **Google sign-in, keeping your workspaces:** needs DL-T16's Google values.
- **A count on live of the notes with no stored document** (QA-2), read-only [go-ahead].

## After the fixes (2027-01-02)
A production build of the fixes, on the same local data, with the browser pane shown this time.

| # | Fix | Recheck |
|---|---|---|
| QA-1 | `docStore` `save` and `seed` set `updated_at`, with a contract test on every engine | the owner's saves set it (09:31:49Z), and the note sorts first |
| QA-2 | a viewer checks for a stored document, or else reads its own conversion, never saved, kept apart from the live channel; it reopens from the stored one a gap's wait after the first edit arrives (`viewerStart.ts`) | "Interview: Maya", with no document: read-only at once, no save; the owner's first line reached the viewer in 3.2 s (the reopen), with the text once, and the second line live in 100 ms |
| QA-3 | none: not the app | React 19.3 reveals a streamed part of the page on the next animation frame, and a hidden pane draws none. The owner got stuck the same way; one screenshot released the page; with the pane shown, 6 of 6 reloads as a viewer opened |
| QA-4 | column moves and drag handles only for someone who can move things | the viewer's board: no column menus, card menus or grips; the owner's: all of them |
| QA-5 | the save status only for someone who can edit | no "Saved" for the viewer |

- **Gates:** types clean, boundaries pass, Vitest 1568 passed (11 new), `next build` passes, and 13 of 13 deliberate breaks caught.
- **CI:** CI run 53279224409 on `4888a92`: green. 117 files, 1988 passed and 3 skipped (the same 3 as DL-T9's run), on SQLite, PGlite, Postgres 17 and MySQL 8.4; the boundaries, the type check and `next build` passed too. Its log showed a React Aria warning for each card on a viewer's board (a card with drag hooks and no handle), fixed afterwards. That fix is local until the next push.
- **The upload (passed):** the image upload on live Storage, with the user's go-ahead ("Run the upload test"), on a production build of `a5e9732`:
  - **Before:** the live bucket's folder for the local Atlas workspace (`<ws>/images`, a seed id no live workspace has) held 0 objects.
  - **The upload:** Ola (owner) put a 96×48 PNG (1120 bytes, drawn in the page) into "Interview: Maya" through the toolbar's Insert image picker. The signed upload answered 200, the folder then held that one object (`image/png`, 1120 B), the note showed it at 96×48, and the saved body holds its `/api/images/…` address.
  - **The view:** Vic (viewer) saw it at 96×48 through the image route, with no toolbar and no file picker. Signed out, the route answered 401; a malformed file name, 404.
  - **Removed:** Ola deleted the image from the note, which saved. Then the script removed that one object by name (`qa-images33.ts remove`, 1 removed). The folder is back to 0 objects, a signed read finds none, and the route answers the owner 404.
  - **The board fix in the browser:** the viewer's board had 3 cards, with no handles, menus or draggable cards, and no React Aria warning in the console.

**Verdict: DL-T33 passed.** Not run: Google sign-in, which waits for DL-T16's values.
- **A read-only count on live** of the notes with no stored document is no longer needed: viewers now open them.

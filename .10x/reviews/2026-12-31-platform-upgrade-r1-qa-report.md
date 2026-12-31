# QA report: platform-upgrade, release 1 (2026-12-31)
Branch `platform-upgrade`, `6b5fd72`..`490870a` plus R1-T6. Next 14.2.21 → 16.5.3, React 18.3.1 → 19.3.1, Tailwind 3.4.19 → 4.3.5, `@supabase/ssr` 0.5.2 → 0.12.7, supabase-js 2.78.0 → 2.121.0. ADR-004, ADR-005.

Verdict: **release 1 is ready to ship.** The screens match the baseline, the two-tab sync works, image upload works and the proxy refreshes a really expired session. One edit-loss bug turned up in the two-tab checks. It predates this release (yjs-sync, ADR-003), and nothing in release 1 changes that code, so it doesn't block the release. It needs its own fix (finding 1).

## Gates
| Gate | Result |
|---|---|
| `npm test` (Vitest) | 9 files, **71 passed** (53 before release 1) |
| `npm run typecheck` (`next typegen && tsc --noEmit`) | clean, from a clean checkout |
| `next build` (16.5.3, Turbopack) | passes; lists `ƒ Proxy (Middleware)` |
| `npm audit --omit=dev` | 4 findings (1 moderate, 3 high), down from 6 on `main` (1 critical, 5 high). None are new to release 1; see the security review |
| Mutation checks | the proxy tests fail on the old proxy, and the layout tests fail without the approval redirect |

## Screens (production build, the pane's own session, test workspace `c6c70775…`)
Re-shot every baseline screen and diffed it pixel by pixel against the R1-T1 baseline (a pixel counts as changed when a channel moves by more than 40 of 255).

| Screen | 1440×900 | 390×844 |
|---|---|---|
| login, pending, invite (bad token) | match (0.08% at full scale: anti-aliasing in the title) | match |
| note, board, timeline, members | content area identical (0%); the sidebar lists Ideas before Weekly plan because Ideas was edited last | content area identical (0%); same sidebar order |
| admin users, workspaces, invites | identical (0%) | match; the tables are still cut off on the right, as in the baseline |
| note with the 2D linked graph | match, same layout | (not in the baseline) |
| graph page (3D) | same 3 nodes and 1 link; positions differ because the layout is a force simulation | same |

Diffs between 0.2% and 1.8% appear only where a shot had to be rescaled to the baseline's size (some baseline shots were taken at half scale). Each of those was compared by eye: same layout, same text, same wrapping.

## Two-tab sync (production build, Ideas test note, two pane tabs)
| Check | Result |
|---|---|
| Live relay, both ways | pass, under 1.5 s |
| A late joiner gets edits the other tab hasn't saved yet | pass, both directions |
| Presence cursor shows the user's name | pass. A closed tab's avatar stays up to the 30 s presence timeout, as designed |
| Saves land | pass; the stored version goes up |
| Typing in both tabs within 2 s | pass: each tab got one 409, merged and saved on retry; both tabs ended identical and "Saved" |
| Reload keeps everything | pass |
| Quick note switch (Ideas → Weekly plan → Ideas in about 1 s) | pass; relay still works afterwards |
| Leave the page right after typing, nobody else saved | pass: the keepalive flush saved the edit |
| Leave the page right after typing, the other tab saved after this tab's last save | **fail**, twice; see finding 1 |

The Ideas note is back to its original text, checked by decoding the stored document (one paragraph, the original sentence, nothing else).

## Image upload
Uploaded an 8×8 PNG through the toolbar's file input in the Ideas note. It went to `workspaces/c6c70775…/images/<uuid>.png`, showed in the editor and loaded, the note saved with the image, and the image was removed from the note afterwards. The object stays in storage; finding 3.

## Session refresh (real expiry, production build)
Moved the only tab to `/favicon.ico`, which the proxy skips and which loads no Supabase client, so nothing else could refresh the session. Waited until the access token was 43 s past expiry, then fetched `/pending` once from that page.
- The response was 200, with `Cache-Control: private, no-cache, no-store, must-revalidate, max-age=0`.
- The auth cookie's expiry moved from 02:52:37 to 03:53:21 UTC, a fresh one-hour token. Server Components can't set cookies, so the proxy set it.
- Right after, a workspace page (the board) opened with 200 and its content, not a redirect. No server errors.
Only times were read from the cookie; no token was printed.

## Findings
1. **An edit made right before leaving a page can be lost if another tab saved in the meantime** (pre-existing, yjs-sync).
   - Steps: open a note in tabs A and B. Type in B and wait for "Saved". Type in A and leave the page within 2 s (navigate away or close it).
   - Result: A's edit isn't stored. It stays only in B's memory, and B saves it only if B makes an edit of its own later. If B closes first, the edit is gone.
   - Cause: A learned of B's edit through the relay, not through a save, so A still holds the old version number. The keepalive save on leaving gets a 409. The merge and retry run in an ordinary request after the response arrives, and the page has already unloaded by then (`saveDoc.ts:123`, only the first attempt is keepalive).
   - The yjs-sync checks left the page only without a save from the other tab in between, so they didn't catch this. Release 1 doesn't touch this code.
   - Possible fixes, which need their own decision: (a) on a version mismatch the server merges the incoming Yjs update into the stored document instead of refusing it (Yjs merges are lossless and order-independent), at least for keepalive saves; (b) when a tab applies a relayed update, it also learns the version that update was saved at, so its own next save starts from it. (a) closes the gap fully; (b) narrows it.
2. **Image URLs are public** (pre-existing; confirms discovery item 7). The `workspaces` bucket is public on the live project (`storage.buckets.public = true`, read-only check), so images load without a session from `/storage/v1/object/public/…`. Anyone with an image's URL can open it; the path holds a random UUID. Recorded in the security review.
3. **Leftover test object:** `workspaces/c6c70775-f682-4997-812d-e3d9c6a879ad/images/ac68921a-91ac-40f0-83b0-fac6432b0837.png` (8×8 orange square), the only object under the test workspace. Deleting the workspace row won't remove it; delete it from Supabase storage when the test workspace goes.

## Not checked here
- Sign-out and sign-in: the pane holds the user's own session. The user does this on the release 1 preview.
- Closing a tab (as opposed to navigating away): the pane doesn't fire `pagehide` on close. Checked in Chrome during yjs-sync.
- The Vercel preview build: in R1-T7, with the pull request.

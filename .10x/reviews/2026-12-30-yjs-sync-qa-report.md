# QA report: yjs-sync (2026-12-30)
Branch `yjs-sync`, ADR-003. Verdict: **passes the automated gates**. The manual two-tab checks wait for migration 000012 and `DATABASE_URL`.

## Gates
| Gate | Result |
|---|---|
| `npm test` (Vitest 5.1.2) | 6 files, **53 passed** |
| `npx tsc --noEmit` | clean |
| `npx next build` (Next 14.2.21) | passes; the route `ƒ /api/notes/[noteId]/doc` is built |
| `next lint` | not run: the repo has no ESLint config |
| Route smoke test on the dev server, no session | bad id **404**, form post **415**, signed out **401**, GET **405**, `Content-Length` 99 MB **413** |

## Coverage by risk
| Risk (from the discovery review, item 6) | Covered by |
|---|---|
| A late joiner misses edits | `CollabProvider.test.ts`: the late joiner gets the edits and sends its own back; three peers converge |
| A reconnect misses edits | `CollabProvider.test.ts`: catch-up runs again after a rejoin, both ways |
| The catch-up exchange never ends | `TransportHub.drain()` throws past a limit; every provider test drains to empty |
| A stale client overwrites newer edits | `saveDoc.test.ts`: two clients that never saw each other save on one version and both edits are kept. `docStore.test.ts`: of two racing saves, exactly one lands |
| A conflict loop | `saveDoc.test.ts`: it gives up after 3 conflicts and saves on the next flush |
| A network blip loses edits | `saveDoc.test.ts`: it retries by itself after a 503, and not after a 404 |
| A legacy note doubles | `saveDoc.test.ts` `seedDoc`: two clients seed at once and the content appears once. `docStore.test.ts`: the second seed gets the winner, and no seed lands over an existing document |
| A remote update marked as unsaved | `saveDoc.test.ts`: `onLocalEdits` ignores `REMOTE` and `STORE` |
| A deleted note gets saved | `docStore.test.ts`: not found |
| Wrong people can save | `notes.test.ts`: the role × restricted matrix, plus non-member, unapproved, deleted and unknown role, against SQLite fixtures |
| Bad input | `saveRequest.test.ts`: 11 malformed bodies → 400, oversized → 413. `validateState.test.ts`: non-Yjs bytes refused |
| Keepalive over the browser cap | `saveDoc.test.ts`: keepalive only under 60 KB |

## Found and fixed during review (commit `4107f67`)
1. A seed or decode error left the page on "Opening note" forever. It now shows the error with Try again.
2. After a failed save, nothing tried again until the next edit. It now retries after 10 s for offline, 429 and 5xx failures.
3. A malformed peer message threw inside the broadcast handler. It is now logged and ignored.
4. The route stored any base64 as `state`, and one bad save could lock everyone out of the note. Yjs now has to load it first.
5. A title save reset the status to "Saved" while the document still had unsaved edits.

## Manual checks (2026-12-30, local dev server against the live database, after 000012)
Run in the browser pane on a throwaway note ("Sync test (delete me)", now in the trash), checking the stored row read-only after each step.

| Check | Result |
|---|---|
| Typing in tab 1 shows in tab 2, and the other way | **Pass**: under 1 s both ways |
| Saves land and survive a reload | **Pass**: both tabs reloaded showing both lines; version 2 |
| Typing in both tabs within the same 2 s | **Pass**: tab 1 got 409, merged, and the retry returned 200; version 4 with all four edits; both tabs identical and "Saved" |
| A late joiner gets edits that were never saved | **Pass**: a new tab loaded version 4 and pulled the unsaved phrase from tab 1 through the catch-up exchange |
| Leaving the page within 1 s of typing | **Pass**: navigating away saved the edit (version 6) |
| Closing a tab within 1 s of typing | **Not confirmed**: closing a tab *in the browser pane* sent no save, and the edit survived only because another open tab had it. A normal navigation does fire the flush, so the pane's tab close most likely skips `pagehide`. **Re-check in a real browser after the deploy** |
| Presence cursor shows the user's name | **Fail → fixed**: it showed "User: <number>". The cursor extension overwrote the name with its empty default. This bug was older than the sync work and is fixed in `NoteView` |
| A departed tab's cursor goes away | **Pass**: gone within 30 s (the presence timeout; page unloads don't run React cleanup) |
| One tab offline while the other types | **Not run**: the pane can't go offline. The unit tests cover catch-up after a rejoin |
| An old-style note opened in two tabs at once | **Not run**: the live database has 0 such notes. The unit tests cover the seed race |
| Image paste saves at once | Not run |

## Still to check after the deploy and 000013
- [x] Closing a tab within 2 s of typing, in Chrome, on the live site after the deploy (`4935abf`): **pass** (user-confirmed; the database shows the note saved through the new route). This also confirms `DATABASE_URL` works on Vercel.
- [x] After 000013 (2026-12-30): as `authenticated`, updating `yjs_state`, `body` or `yjs_version` is refused (42501), while title, board, timeline, folder and lock updates are allowed. Checked in SQL in a transaction that was rolled back, and in the app: a title rename and a route save on a throwaway note (now in the trash) both stored.

## Known limits
- Vercel caps request bodies at 4.5 MB, below the route's own 8 MB limit for `state`. A note whose Yjs state passes about 4.5 MB of base64 stops saving, and the status shows "Unsaved".
- A catch-up message over Supabase's broadcast size limit is dropped. The edits arrive later through saves and reloads (ADR-003 risks).

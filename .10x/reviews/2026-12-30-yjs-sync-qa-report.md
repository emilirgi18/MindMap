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

## Not covered (manual, after 000012 and `DATABASE_URL`)
- [ ] Two tabs on one note, both typing: each sees the other live, "Saved" appears in both, and a reload shows both edits.
- [ ] Tab B offline (DevTools) while A types, B types too, then B goes back online: both converge without a reload.
- [ ] A legacy note (body, no `yjs_state`) opened in two tabs at once: the content appears once.
- [ ] Typing, then closing the tab within 2 s: the edit is there after reopening.
- [ ] Image paste: it saves at once.
- [ ] Presence: a cursor appears for the other tab and disappears quickly when that tab closes.
- [ ] After 000013: a direct `update notes set yjs_state` from the browser console is refused, and title, board, timeline and folder moves still work.

## Known limits
- Vercel caps request bodies at 4.5 MB, below the route's own 8 MB limit for `state`. A note whose Yjs state passes about 4.5 MB of base64 stops saving, and the status shows "Unsaved".
- A catch-up message over Supabase's broadcast size limit is dropped. The edits arrive later through saves and reloads (ADR-003 risks).

# Security review: yjs-sync (2026-12-30)
Scope: `PUT /api/notes/[noteId]/doc`, `src/server/**`, `src/lib/collab/**`, migrations 000012 and 000013. Verdict: **no blocking findings.** One rollout condition: 000013 has to be applied, or browsers can still write `yjs_state` directly and skip the version check.

## Threat model
| Asset | Who | Threat | Control |
|---|---|---|---|
| Note content | a signed-out visitor | read or write a note through the route | `getCurrentUser()` → **401** before parsing or any database access |
| Note content | a signed-in non-member, an unapproved user, or a player on a `dm_only` note | write through the route, which **bypasses RLS** (the table-owner connection) | `loadNoteAccess` + `canEditNote` mirror the notes RLS policies exactly (`is_approved`, membership, `dm_only` → owner or dm, `deleted_at is null`). Deny by default, including unknown roles. A denial is **404**, the same as a missing note, so ids can't be probed. Tested as a matrix on SQLite |
| Note content | a member | overwrite others' edits | version-checked saves; a stale save gets 409 and merges |
| Note availability | a member (or a buggy client) | store a state no client can load | the route refuses a state Yjs can't load (400) |
| Note content | a cross-site page | CSRF using the session cookie | PUT with a JSON `Content-Type` only (415 otherwise), so a cross-site request needs a CORS preflight, which the route never answers. Supabase session cookies are SameSite=Lax |
| The server | anyone | memory or CPU use through large bodies | `Content-Length` checked before reading (413); the parser checks the size again; the Yjs load check runs only after authorization |
| `DATABASE_URL` | — | leaks to the browser | server-only: every `src/server/**` module imports `server-only`, there's no `NEXT_PUBLIC_` prefix, it's documented in `.env.local.example`, and `.env.local` isn't committed |
| The database connection | — | an unverified TLS server | with `DATABASE_CA_CERT` set, TLS is verified (`rejectUnauthorized: true`). Without it, the connection is encrypted but not verified, and a warning is logged once. **Recommend setting it in Vercel.** |
| Live channel | a member | send malformed or spoofed messages | `isCollabMessage` checks the shape; a message that fails to apply is logged and ignored. A member can spoof `from` or flood step-1 messages, but a member can already read and edit the note. The channel's access is unchanged (ADR-001 private channel) |

## Injection
- Every query is a Kysely parameterized query; no raw SQL is built from input.
- `noteId` must match the UUID pattern before use.
- `body` is stored as text and rendered through TipTap and Markdown as before. This change adds no HTML path.

## Findings
| # | Severity | Finding | Status |
|---|---|---|---|
| S1 | Medium | Until 000013 runs, any member can still `update notes set yjs_state` with the anon key, skipping the version check | **Closed** 2026-12-30: 000013 applied after the deploy; `authenticated` is refused (42501) on `yjs_state`, `body` and `yjs_version` |
| S2 | Low | Without `DATABASE_CA_CERT`, the database TLS certificate isn't verified | Open: the user sets it in Vercel (Supabase dashboard → Database → SSL) |
| S3 | Low | The route has no rate limit; a member can make many saves | Accepted: each save is one primary-key UPDATE, and the user base is small groups |
| S4 | Info | The route returns the stored state on 409 | Fine: only to users who pass `canEditNote`, who can already read the note |
| S5 | Info | Stored states only grow for honest clients, but the server doesn't check that a save contains the stored state (a malicious member could save a smaller one) | Accepted: a member can delete content through normal edits anyway. A possible hardening for `data-layer` |
| S6 | Fixed | The route accepted unloadable state | Fixed in `4107f67` |

## Secrets check
- No secrets in the diff: `git diff main...yjs-sync` contains no keys, and `.env.local.example` only has placeholders.
- `.env.local` was not read beyond variable names, and is not committed.

# Security review: data-layer (2027-01-02, DL-T34)
Branch `claude/awesome-shtern-af3bba` at `df148ce`, plus this review's fix. The review covers ADR-008: Better Auth, the scopes and policy, the Realtime tokens, the grants migrations, the export, and the routes and actions. The threat model and the full list of findings are in `decisions/security/data-layer.md`.

Verdict: **no blockers for the cut-over.** One MEDIUM was fixed here. One MEDIUM and one LOW wait on the user.

## Findings
| ID | Severity | Finding | State |
|---|---|---|---|
| S-DL-1 | MEDIUM | `export:live` after the cut-over would copy Better Auth's session tokens, sign-in state, and Google tokens into the backup | Fixed: `src/server/db/liveExport.ts` leaves out `session`, `verification`, and `account`'s token and password columns |
| S-DL-2 | MEDIUM | A collab token lasts 1 hour and can't be revoked. Someone who loses access keeps it, and an editor keeps **sending**, until it ends | Open: proposed a 10-minute token |
| S-DL-3 | LOW | Better Auth's `update-user` accepts a name of any length | Open: proposed an 80-character limit in a hook |
| S-DL-4 | LOW | The collab token is a full `authenticated` JWT. It is safe only while the browser roles hold nothing | Accepted; the rule is in the security `_index` |
| S-DL-5 | LOW | Supabase's default grants on new functions remain | DL-T36 |
| S-DL-6 | LOW | Realtime "Allow public access" is still on, for the old app | DL-T36 [settings go-ahead] |
| S-DL-7 | LOW | The 5-minute session cookie cache | Accepted |
| S-DL-8 | LOW | The revision poll shows members when something changed | Accepted |
| S-DL-9 | LOW | The rate limiter keeps counts in memory | Accepted |
| O-1 to O-3 | LOW | Outside data-layer: a wikilink's stored address, image sources from any site with no CSP, no size limit on the bucket | Follow-ups |

## The fix (S-DL-1)
- `OMITTED_TABLES` lists `public.session` and `public.verification`. `OMITTED_COLUMNS` lists `access_token`, `refresh_token`, `id_token` and `password` on `public.account`. Those tables have no counts in the export either, so the file and the snapshot still agree.
- A restore signs everyone out. The account rows keep the Google account id, provider and user, so each person signs in to the same profile.
- **The test:** `liveExport.test.ts`, "readExport after the cut-over". It runs the real expand on a replay, writes a session, an account with tokens and a password, and a verification row, then reads the export:
  - neither table is in it;
  - the account row keeps its ids;
  - no secret value appears anywhere in the file.
  - On the old code it fails: "expected [ 'public.account', …(13) ] to not include 'public.session'".

## What was checked
| Area | How | Result |
|---|---|---|
| Sessions and cookies | Read `betterAuth.ts` and Better Auth 1.7's defaults | HttpOnly, Lax, and Secure on https. Secret of at least 32 characters. No implicit email linking. `approved` can't be set (contract test) |
| CSRF | Read `next.config.mjs`, `authOptions` and the doc route | Better Auth's origin check is on. Server actions get Next's origin check, with no extra origins. The doc PUT takes JSON only. The GET routes change nothing |
| `next` | Read `safeNext`, `/login`, `GoogleSignIn` and the proxy; ran `git log` for the old callback | Both checks agree (contract test). The `//host` callback was deleted in `cfbff6a` |
| Token claims | Read the signer, `collabTopics`, the route and `000015` | `write` is a subset of `read`. Topics come only for visible notes, at most 5. The answer is `no-store`. Tokens are never logged. The life is S-DL-2 |
| Grants | Read `000015`, `000016`, `000017` and the replay test | After the switch: no policies but the two claim ones, no functions, no triggers, and no table or column grants. S-DL-5 is the one gap |
| Revision | Read `readRevision` | `workspace.view` on the facts query; 404 otherwise |
| Input parsing | Read the routes, the services and the raw SQL | UUID shapes, length limits, the doc size and Yjs checks, type allow-lists; parameters throughout |
| `approved` | Read the scope, the facts query, the pages and the invites | Read from the database on every scope |
| Viewers | Read the policy, the token topics, the doc route and the image upload; DL-T33's browser checks | No write topic, the doc PUT answers 404, and uploads are refused |
| Dependencies | `npm audit --omit=dev`; `npm audit` | 0 in production. 2 moderate, dev-only, build-time; accepted |

## Gates after the fix
- `tsc --noEmit` clean.
- Boundaries: 334 files pass 7 rules.
- Vitest: 117 files, 1569 passed, 1 skipped (1 new).
- `git diff --check` clean.
- `next build` wasn't rerun: the fix is in the export's module, which only the scripts use. CI runs on the next push.

## For DL-T35 (the cut-over)
- `BETTER_AUTH_URL` must be the https production origin. Secure cookies and the trusted origin both depend on it.
- Any export taken after the switch now leaves out the secrets. One taken before it needs nothing left out: those tables are empty, or hold ids only.
- Decide S-DL-2 before the deploy: a token's life can't be shortened for tokens already issued.

## For DL-T36 (the clean-up)
- S-DL-5: revoke the default function grants for `anon` and `authenticated` in `000017`.
- S-DL-6: turn off Realtime's "Allow public access" [settings go-ahead].

## Not run
- Nothing on live. Every check here reads code, migrations and local tests. One live read could confirm the default privileges that `000015` left on live (`pg_default_acl`, `begin read only`), but it needs a go-ahead, and the replay test already covers the migration.

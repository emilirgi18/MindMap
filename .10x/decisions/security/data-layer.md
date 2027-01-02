# Security: data-layer (2027-01-02, DL-T34)
ADR-008. Report: `.10x/reviews/2027-01-02-data-layer-security-review.md`. **No blockers for the cut-over.** S-DL-1, S-DL-2 (both MEDIUM) and S-DL-3 (LOW) are fixed, the last two on the user's go-ahead ("Fix them here"). The rest are LOW: for DL-T35 and DL-T36, or accepted.

## Threat model
- **Assets:**
  - note text (restricted notes included) and images;
  - who belongs to which workspace;
  - sessions and Google tokens;
  - the two signing secrets, `BETTER_AUTH_SECRET` and `SUPABASE_JWT_SECRET`;
  - the one live database.
- **Adversaries, most likely first:**
  - a member who was removed or demoted and wants to keep access;
  - a member of one workspace probing another;
  - a signed-in user who isn't approved;
  - an outside site (CSRF, open redirect);
  - anyone holding the public anon key.
  - Members are invited people, in small groups.
- **Trust boundaries:**
  - the browser to the Next server: actions, GET routes, the doc route, the token route, the image route and `/api/auth`;
  - the browser to Supabase Realtime (the collab token) and to Storage (signed URLs);
  - the server to the database, as the table owner. From the switch on, authorization is the app's alone (ADR-008).

## Findings
| ID | Severity | What | State |
|---|---|---|---|
| S-DL-1 | MEDIUM | `export:live` after the cut-over would have copied Better Auth's secrets into the backup file: `session.token`, `verification.value`, and `account`'s `access_token`, `refresh_token`, `id_token` and `password`. Anyone holding the file could have used the sessions. | **Fixed:** `OMITTED_TABLES` and `OMITTED_COLUMNS` in `src/server/db/liveExport.ts`, with a test on a replay after the real expand. The test fails on the old code. |
| S-DL-2 | MEDIUM | A collab token lasts 1 hour, and nothing can revoke it. An editor who is removed or made a viewer can keep **sending** edits on the notes they hold tokens for until it runs out. The other editors' clients apply those edits and save them. A removed member, or a viewer of a note made restricted, keeps receiving for the same time. The architect's failure table assumed the leak lasts one poll (5 s). | **Fixed:** a token now lasts 10 minutes (`COLLAB_TOKEN_SECONDS = 600`), and the browser renews it 3 minutes before it ends (`RENEW_BEFORE_MS`). A page asks about every 7 minutes, and every renewal checks access again. A test ties the two numbers together. ADR-008 says 1 hour; the spec and the architect's failure table now say 10 minutes. |
| S-DL-3 | LOW | Better Auth's own `/api/auth/update-user` lets a signed-in user set their name to any length, and co-members see it. It also takes `image`, which the app never shows. `approved` is refused, and a test checks that. | **Fixed:** `checkUserUpdate`, in Better Auth's `user.update.before` hook, allows a name of 1 to 80 characters (`PERSON_NAME_MAX`) with no control characters, and stores it trimmed. It allows a picture only as an https address of at most 2048 characters, or none. Anything else gets 400. There are unit tests, and contract tests through the endpoint that fail without the hook. |
| S-DL-4 | LOW | A collab token is a full `authenticated` JWT for the Supabase project, so it also works against PostgREST, GraphQL and the Storage API. After the switch those reach nothing: no grants, no policies, no functions (`supabaseSwitch.contract.test.ts`). So "the browser roles hold nothing" is now a rule everything depends on. Before the switch, a token gives no more than the old app's own session JWT for the same user. | Accepted. The rule is in `_index.md`. |
| S-DL-5 | LOW | `000015` revoked Supabase's default grants on new tables and sequences, but not on functions. A function created in `public` later would be executable by `anon` and `authenticated`. Kysely migrations create none, and the switch drops all 13. | DL-T36: revoke them in `000017`, or add functions to the staff rule. |
| S-DL-6 | LOW | Realtime's "Allow public access" is still on for the old app's public `workspace-sync-*` channels. Anyone with the anon key can join a public channel. The new app joins private `collab:*` channels only. | DL-T36, with a settings go-ahead: turn it off once the old app is gone. |
| S-DL-7 | LOW | The session cookie cache lasts 5 minutes, so a session ended on another device still names its user there for up to 5 minutes. Approval, membership and role come from the database on every scope, so the user gets nothing they don't still have. | Accepted (ADR-008). |
| S-DL-8 | LOW | The revision poll tells members that something changed, restricted notes included (timing only). Non-members get 404. | Accepted (architect trade-offs). |
| S-DL-9 | LOW | Better Auth's rate limiter keeps its counts in memory, one server instance at a time. On Vercel that limits little. There's no password to guess: Google only. | Accepted. |

## Outside data-layer (the editor and storage; existed before it)
- **O-1 LOW:** a wikilink uses its stored address as it is. A crafted note can point one at another site, through a member's Yjs update or pasted HTML with `data-href`. React and Next's router both block `javascript:`. Fix: accept only `/workspace/<id>/note/<id>`.
- **O-2 LOW:** an image's `src` may be any URL, so a crafted note can load a tracking image when someone opens it. The site sends no Content-Security-Policy. Fix: a CSP with `img-src 'self'` plus the storage origin.
- **O-3 LOW:** the images bucket has no `file_size_limit`, so an editor can upload up to the project's global limit. Fix: set one [settings go-ahead].

## Checked and sound
- **Sessions:**
  - Better Auth cookies are HttpOnly and SameSite=Lax, and Secure when `BETTER_AUTH_URL` is https. DL-T35 must set the https origin.
  - The secret must be at least 32 characters.
  - Sign-out ends the session row and clears the cookie.
  - Implicit email linking is off, so a Google account with the same email can't take over an account.
  - `approved` has `input: false`.
- **CSRF:**
  - Better Auth's origin check is on: `disableOriginCheck: false`, and `trustedOrigins` is the site alone.
  - Server actions get Next's Origin and Host check, with no `allowedOrigins`.
  - The doc PUT takes JSON only, and the route never answers a CORS preflight.
  - The GET routes change nothing.
- **The `next` redirect:**
  - `safeNext` runs on `/login` and on `callbackURL`, and Better Auth checks `callbackURL` again. A contract test holds the two checks to the same answers.
  - The old Supabase callback, which accepted `//host`, was deleted in `cfbff6a` (DL-T16).
  - The proxy passes only the path.
  - `errorCallbackURL` is fixed.
- **Tokens:**
  - They are signed on the server only (`server-only`) and never logged.
  - `write` is always a subset of `read`.
  - Topics come only from notes the user can see: `openWorkspace`, `requireVisibleNote`, and `collab.receive` or `collab.send`.
  - A request names 1 to 5 notes, and the answer is `no-store`.
  - The policies read only the claim (`000015`).
- **Grants:**
  - `000015` turns RLS on for `session`, `account` and `verification` and revokes their grants.
  - `000016` drops every policy, function and trigger of the old app and revokes all table and sequence grants. The replay test checks that none are left.
- **The revision:** `readRevision` checks `workspace.view` on the facts query, and answers NotFound otherwise.
- **Input:**
  - `parseId` checks the UUID shape everywhere.
  - Names have length limits.
  - The doc PUT checks the id, JSON, the size before and after reading, and that the state is a loadable Yjs update.
  - Images: a type allow-list in the app and the same one on the bucket; the server makes every name; no upsert.
  - The image route checks the UUID and the name's shape.
  - All queries are Kysely parameters. `sql.raw` appears only in migrations and in the access-check script, on catalog text.
- **`approved`:** every scope reads `profiles.approved` in the facts query, the pages send unapproved users to `/pending`, and redeeming an invite approves (ADR-002).
- **Viewers:**
  - They get no write topic, and the send policy refuses them.
  - The doc PUT needs `note.edit` and answers 404.
  - `image.upload` is refused.
  - DL-T33 checked the screens.
- **The admin:** `ADMIN_USER_ID` alone; when it's unset, nobody is admin. `openSite` answers NotFound to everyone else.
- **Invites:** a v4 token (122 random bits) that lasts 7 days and works once.
- **Dependencies:** `npm audit --omit=dev` finds 0. The full audit finds 2 moderate, in dev-only `@tailwindcss/typography` (`postcss-selector-parser`), which parses only our own CSS at build time. Accepted.

## Limits of the fixes
- **S-DL-2:** a token someone already holds still works until it ends, at most 10 minutes. The browser compares the token's end with its own clock. If that clock runs more than 7 minutes fast, the page asks for a token on every heartbeat (every 25 s), which costs a request each time but keeps working. If the clock runs slow, the channel closes at the real end, and the transport fetches a new token and joins again.
- **S-DL-3:** sign-up still takes the name Google gives. The hook applies to changes only, so a sign-in never fails on a long Google name.

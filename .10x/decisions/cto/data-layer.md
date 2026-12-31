# CTO: data-layer (2026-12-31)
Spec: `.10x/specs/2026-12-31-data-layer-design.md` (approved by the user, 2026-12-31)

## Verdict
Build it now as sub-project 3, in one release (user decision). The work is worth it for three reasons:
- **Authorization moves into one place.** Today it is spread across the browser, the pages, the actions and 39 RLS policies. Every serious finding so far came from that spread:
  - self-approval through a profile update
  - invite tokens readable by any user
  - public broadcast channels
  - the S-R2-1 reorders that reached other workspaces' notes

  One tested policy module, with repositories scoped in SQL, replaces it.
- **Engine-agnostic, as decided on 2026-12-30.** It can't happen while the browser and the pages talk to Supabase directly.
- **The Files page** (sub-project 4) and the new roles need the new model. Rewriting the rules once, in the app, is cheaper than rewriting the RLS policies and then throwing them away.

## Options weighed in brainstorming
| Question | Claude recommended | User chose | Accepted cost |
|---|---|---|---|
| Shipping | Four releases on one spec | **One release** | One large merge and a single cut-over; mitigated by the build order, the PGlite rehearsal and the per-user check |
| Non-Supabase adapters | Interfaces only, Supabase adapters | **Move sign-in to Better Auth now** | Everyone signs in again once; the Google client and Vercel need new settings; Yjs needs server-signed Realtime tokens (spike first) |
| Live updates | Server broadcast on Supabase Realtime | **Polling a workspace revision** | Other people's changes show within about 5 s instead of about 1 s; steady small requests per visible tab |
| Enforcing rules | Scoped repositories | **Scoped repositories** | More SQL in each repository |
| Schema move | Adopt in place | **Adopt in place** | Two migration histories (Kysely for tables, Supabase for platform objects) |
| Client reads | GET routes and actions | **GET routes and actions** | Two entry points (pages and routes) to the same repositories |
| Profiles | A separate app table | **Better Auth's user model on `profiles`** | Better Auth's schema tooling sees app columns; `approved` must stay `input: false` (tested) |
| Member management | Owner only | **Owner only** | Admins can't manage members |
| Rehearsal tools | PGlite | **PGlite**, read-only export for the backup | No standard `pg_dump` backup unless `postgresql-client` is installed later |

## Build or buy
- **Libraries:**
  - Kysely for queries and migrations (parent spec §11).
  - Better Auth 1.7.x for sign-in and sessions. It is free, runs in the app on Kysely, and works on all three engines, so there's no auth service to host or pay for. Building sessions and OAuth by hand isn't worth the risk.
- **Kept on Supabase:** Storage and Realtime, behind interfaces. Each later move (S3/R2, a socket host) is one adapter.
- **No new paid services.** The polling adds function calls on Vercel, which are small at nine members.

## Technology direction
- **Added:**
  - `better-auth` (pinned to 1.7.x)
  - `mysql2` for Kysely's MySQL dialect
  - a UUIDv7 generator
  - a JWT signer for the Realtime token (`jose`, or Node's `crypto`; the architect picks)
  - `@electric-sql/pglite`, dev only, for the drift check and the rehearsal
- **Removed after the cut-over:**
  - `@supabase/ssr`: no server client is left. supabase-js stays for Storage on the server and Realtime in the browser.
  - `npm run types`: the Kysely `Database` type is kept by hand, checked by the contract tests on three engines.
- **Kept:** Next 16.5, React 19.3, Kysely 0.29, Yjs and TipTap 2, and `@emilirgi/ui`.

## Opportunity cost
The Files page waits for this. Accepted: nothing loses data in the meantime, and the Files page needs this model.

## Risks
1. **Realtime may refuse server-signed tokens,** or Supabase may retire the project's legacy JWT secret later. The spike is the first task. Fallbacks: Supabase third-party auth, a Yjs socket host, or keeping Supabase Auth only to mint Realtime tokens. The user chooses.
2. **One release that touches most data paths, on a live app with nine members** (dev is prod). The mitigations:
   - a fixed build order with tests per task
   - a rehearsal on a copy of the live data
   - the per-user check before and after
   - a rehearsed rollback.
3. **Authorization lives only in the app,** and Kysely connects as the table owner. The mitigations:
   - scoped repositories
   - a rule matrix test
   - a CI check that keeps `getDb` inside the data modules.
4. **Better Auth churn:** 1.7 changed how external accounts are identified. Pin 1.7.x, take its schema from its own generator, and test the account import on fixtures.
5. **Polling** shows that something changed, even in a restricted note, but no content. Accepted.

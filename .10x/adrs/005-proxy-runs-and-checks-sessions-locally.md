# ADR-005: The proxy runs from `src/` and checks sessions locally; pages check approval

**Status:** Accepted (user, 2026-12-31: "Yes, start R1-T6", in reply to "Accept ADR-005 and start R1-T6?")
**Date:** 2026-12-31
**Feature:** platform-upgrade (release 1, R1-T5)
**Author:** 10x-Team (Architect + Security + SDE)

## Context
- Next only looks for `middleware.ts` / `proxy.ts` next to the `app` folder, which is `src/`. The file sat at the repo root from the initial commit, so it never ran: not on Next 14 (`main`, checked in the 14.2.21 build code) and not after the rename in R1-T3. The build's proxy manifest was empty, and signed-out redirects came from the pages, without the `?next=` the proxy adds.
- What held without it: the home page and the workspace layout redirect signed-out users, the admin layout checks the admin, every table's RLS calls `is_approved()`, and the doc route checks approval itself. No data was exposed. Two things were missing:
  - Server-side session refresh. Server Components can't write cookies, so a token refreshed while rendering was thrown away. Only the browser client's refresh kept sessions alive.
  - An approval check on workspace pages. An unapproved user could open the workspace shell, but RLS left it empty.
- Moved as written, the proxy added about 370 ms to every request. It made two sequential Supabase round trips, `getUser()` and a profile read: board page median 616 ms against 246 ms without it, measured on the production build.
- The project signs JWTs with an asymmetric ES256 key, published at `/auth/v1/.well-known/jwks.json`. auth-js caches the key per process, so `getClaims()` can verify a token without a network call.

## Decision
- `proxy.ts` moves to `src/proxy.ts`.
- The proxy calls `getClaims()`. It reads the session, refreshes an expired token (the new cookies go out with `@supabase/ssr`'s no-cache headers) and checks the signature locally. Gates: signed out → `/login?next=…`; `/admin` only for `ADMIN_USER_ID`.
- The proxy doesn't read the database. Approval is checked by the home page and the workspace layout, which already load the profile row, and by RLS everywhere.
- Redirects carry over refreshed cookies and no-cache headers.
- API routes get the session refresh but no redirects. They answer 401/403 themselves, and the editor's save code reads those status codes.
- Pages keep calling `getUser()`, which asks the Auth server, before they show anything.

## Alternatives Considered
| Alternative | Pros | Cons | Why Not |
|---|---|---|---|
| Move the proxy as written (`getUser()` + profile read) | Approval checked on every route in one place | +370 ms on every request, including saves and prefetches | A visible slowdown in a release that must not change anything visible |
| Leave the proxy off, add the approval check to the layout | No per-request cost | No server-side refresh. A token refreshed during a render is lost, and the rotated refresh token can end the session | Supabase's SSR guide requires the refresh step; random sign-outs are the known failure |
| Keep the approval check in the proxy and cache it in a cookie | One place for the gate | A signed cookie to design, plus invalidation when the admin revokes approval | More moving parts than checking it where the profile is already loaded |

## Consequences
### Positive
- Sessions refresh on the server, and the refreshed cookies reach the browser, redirects included.
- Board page median 223 ms with the proxy against 246 ms without it: no measurable cost.
- Unapproved users are sent to `/pending` from workspace pages, not left in an empty shell.

### Negative
- Approval is enforced in two pages, not in one gate. A new top-level route outside `/workspace` has to check it itself (RLS still refuses its queries).
- The proxy trusts a token until it expires, up to 1 hour after a sign-out elsewhere. Pages still ask the Auth server, so this only affects the proxy's own redirects.

### Risks
- If the project ever goes back to a symmetric (HS256) secret, `getClaims()` falls back to an Auth server call, which costs about 185 ms per request. Mitigation: the proxy comment says so, and this ADR records the measurement.

## Dependencies
- `@supabase/ssr` 0.12.7 and `@supabase/supabase-js` 2.121 (`getClaims()`, cache headers in `setAll`).
- Constrains release 2: any new top-level page that needs an approved user checks `profiles.approved` itself.

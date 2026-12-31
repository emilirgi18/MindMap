# Security review: platform-upgrade, release 1 (2026-12-31)
Branch `platform-upgrade`, `6b5fd72`..`490870a` plus R1-T6. ADR-004, ADR-005. QA report: `2026-12-31-platform-upgrade-r1-qa-report.md`.

Verdict: **no blockers.** Release 1 adds protection rather than removing any. The proxy runs for the first time, the workspace layout now checks approval, and the upgrade clears the critical Next advisory. What remains in the audit was already on `main`, and none of it is reachable from the server.

## What changed, and what was checked
| Change | Check |
|---|---|
| The proxy now runs (`src/proxy.ts`). Before release 1 it was in the wrong folder and never ran (R1-T5 finding) | Signed out on the production build, every page redirects to `/login?next=…`; `/login` and `/pending` stay open; API routes answer 401 and aren't redirected. Unit tests cover each branch |
| Sessions verified locally with `getClaims()` (ES256 signing key, signature and expiry) | A forged ES256 token with a far-future expiry is refused. Pages still call `getUser()`, which asks the Auth server |
| Expired sessions refreshed in the proxy | Real expiry on the production build: 43 s past expiry, one request got a fresh one-hour token from the proxy, with `private, no-store` on the response. A gated page then opened normally |
| Auth cookies get `Cache-Control: private, no-store` (from `@supabase/ssr` 0.12), redirects included | Unit tests check the headers and cookies on every redirect |
| The workspace layout sends unapproved users to `/pending` | `layout.test.ts`: unapproved, missing profile and non-member cases; the tests fail without the redirect |
| `next` after sign-in | The callback accepts only values starting with `/` and puts the site's origin in front, so it can't leave the site |
| Realtime refactor (`workspaceSync.ts`, per-mount database channels) | The refresh channel has the same name and settings as on `main`, and it carries no content, only a "refresh" signal. Database change listeners are still filtered by RLS on the subscriber's token |
| `database.types.ts` gained `Relationships` | Types only; no runtime effect |
| `next-env.d.ts` and `*.tsbuildinfo` untracked | Generated files; nothing secret in them |

No secrets in the diff: `.env.local` and `.claude/launch.json` aren't tracked.

## Dependency audit (`npm audit --omit=dev`)
`main` has 6 findings (1 critical, 5 high); this branch has 4 (1 moderate, 3 high). The upgrade removed the critical `next` advisory and the `postcss` and `ws` highs.

| Package | Severity | Where it runs | Status |
|---|---|---|---|
| `prosemirror-view` 1.41.8 (< 1.42.3): XSS in paste handling | high | the browser only (editor) | same version on `main`. A compatible fix exists (1.46.0) |
| `markdown-it` 14.1.1 (≤ 14.3.2): quadratic-time parsing | high | the browser only (`tiptap-markdown`, which seeds legacy notes in `NoteView`) | same version on `main`. A compatible fix exists (14.5.0) |
| `linkify-it` 5.0.0 (≤ 5.0.1): quadratic-time scan | high | the browser only, through `markdown-it` | same version on `main`. A compatible fix exists (5.0.5) |
| `baseline-browser-mapping` 2.10.27: crash on invalid input | moderate | build time only, inside Next's bundled `browserslist`, reading the project's own config | same version on `main`, where it was a development dependency; Next 16 now depends on it. A compatible fix exists (2.11.46) |

Development only: `postcss-selector-parser` through `@tailwindcss/typography` (moderate; the only fix is a downgrade) and `fflate` through `@types/three` (moderate). Neither ships to users.

`npm audit fix --omit=dev` would move all four within their semver ranges, along with `prosemirror-model` and `prosemirror-transform`. That changes the editor's libraries, so it isn't folded in silently here. Recommended as its own small change with an editor re-check (paste, images, two-tab sync).

## Findings
- **S-R1-1 (pre-existing, medium): images are public.** The live `workspaces` bucket has `public = true` (read-only check), and the app links images with `getPublicUrl`. Anyone with an image's URL can open it without a session, including images in DM-only notes. The path is `<workspace id>/images/<random uuid>.<ext>`, so a URL can't be guessed, but it doesn't stop working when someone loses access. This confirms discovery item 7. Fixing it means a private bucket and signed URLs, a change to how images are stored in notes. That's for its own task, not release 1.
- **S-R1-2 (pre-existing, low): anyone with the public key can send "refresh" broadcasts** to `workspace-sync-<id>` if they know a workspace id. The worst they can do is make open tabs re-fetch. No data leaves. Unchanged from `main`.
- **Accepted (ADR-005):** after a sign-out elsewhere, the proxy trusts a token until it expires (≤ 1 h). Pages that load data call `getUser()`.
- **Carried forward (ADR-005):** a new top-level route has to check approval itself; the proxy checks only the session and the admin id.

## Not checked here
- Sign-out and sign-in, done by the user on the release 1 preview: after sign-out, a workspace URL should land on `/login`, and signing in again should return to it.
- The Vercel preview build (R1-T7). The Supabase redirect list needs the preview URL added first, which needs the user's approval.

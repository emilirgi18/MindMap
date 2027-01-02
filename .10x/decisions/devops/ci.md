# DevOps: ci (2026-12-31)

GitHub Actions workflow `.github/workflows/ci.yml`, on branch `claude/quizzical-panini-61327f`. Pushed and green on GitHub, then merged into `main` without a pull request as `0f01c7e` (2026-12-31, user: "Merge into main").

## What runs
- One job on `ubuntu-latest`, Node 22, with setup-node's npm cache (`~/.npm`, keyed on `package-lock.json`). Timeout: 15 minutes.
- Steps, in order: `npm ci`, `npm test` (Vitest, 134 tests), `npm run typecheck` (`next typegen && tsc --noEmit`), `npx next build`.
- Actions: `actions/checkout@v7` (with `persist-credentials: false`) and `actions/setup-node@v7`, pinned to major tags. The token is read-only (`permissions: contents: read`).
- `NEXT_TELEMETRY_DISABLED=1` for the whole job.

## Why on push
- Changes are merged straight into `main` without pull requests, so a `pull_request` trigger would never fire.
- The trigger is `push` on `branches: ['**']`: every branch, `main` included, and no tags. `workflow_dispatch` also allows a manual run.
- Concurrency: a newer push to a branch cancels that branch's older run, except on `main`, where every deployed commit keeps its own result.
- **CI reports; it does not gate the deploy.** Vercel deploys `main` whatever CI says, so a red run on `main` is already live. To catch a problem before production, push the work branch first (Vercel gives it a preview, not production), wait for green, then merge.

## Environment
- **No secrets.** The tests use in-memory SQLite and need none.
- The build passes without any Supabase variables today: only `/login` and `/_not-found` are prerendered, and neither creates a client. Checked again in `data-layer` DL-T28, after `@supabase/ssr` was removed.
- The build step still gets two placeholders, so it doesn't fail once a prerendered page creates a client (supabase-js throws if the URL or key is unset; `@supabase/ssr` is gone since DL-T28):
  - `NEXT_PUBLIC_SUPABASE_URL=https://ci-placeholder.invalid` (`.invalid` is a reserved domain that never resolves)
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-placeholder-anon-key-not-a-secret`
- They are set on the build step only, so the tests run with the same environment as locally.
- **Never** add real keys, `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` or anything from `.env.local` to the workflow or to the repository's secrets. The live database is also the development database, and the repository is public, so run logs are public too.

## Not done, on purpose
- **No `.next/cache` cache.** The build is short (it compiles in about 5 s locally), and the Turbopack cache is about 62 MB. Every push changes the source hash, so saving and restoring it would cost about what it saves. The build's "No build cache found" warning is expected.
- **Tests not run in Vercel's build command.** That would gate production, but Vercel's build environment holds the production `DATABASE_URL` (the live, shared database), and tests must never run where they could reach it.
- **No pre-push hook.** It is easy to skip and is not enforced.

## Checked locally (2026-12-31)
- In a fresh clone of the branch: no `.env.local`, no `node_modules`, no `.next`.
- Run with only `HOME`, `PATH`, `CI=true` and the workflow's variables set, under `set -eo pipefail`, on Node 22.23.1 and npm 10.9.8.
- `npm ci`, `npm test` (134 passed), `npm run typecheck` and `npx next build` all pass.
- Each check fails the run when it should:
  - a failing test: `npm test` exits 1
  - a type error: `typecheck` exits 2
  - a missing import: `next build` exits 1
- The YAML parses, and the repository has Actions enabled with all actions allowed.

## First run on GitHub (2026-12-31)
- Pushed the branch (user: "push the branch and check the first CI run"). The push started run [52898189941](https://github.com/emilirgi18/MindMap/actions/runs/52898189941) on `b1b0c5c`: **success**, with the job taking 52 s.
- Runner: `ubuntu-latest` was Ubuntu 26.04, with Node 22.24.0 and npm 10.9.9. `GITHUB_TOKEN` had only `contents: read` and `metadata: read`.
- Every step ran and passed:
  - `npm ci`: 263 packages in 20 s
  - `npm test`: 15 files, 134 tests passed
  - `typecheck`: passed
  - `next build`: got the two placeholders and produced the same routes as locally
- No warnings or annotations on the run. The only notice is Next's expected "No build cache found".
- npm cache: not found on this first run, then saved (`node-cache-Linux-x64-npm-a8a4…`).
- Vercel built a **Preview** for the pushed branch, not production.
- Second run, [52898490952](https://github.com/emilirgi18/MindMap/actions/runs/52898490952) on `0e1bb6a`: **success** in 38 s.
  - It restored the npm cache on the primary key, so `npm ci` took 11 s instead of 20 s.
  - It didn't save the cache again, since the lockfile hadn't changed.
- **Not seen yet:** a newer push cancelling an older run on a branch. That shows when two pushes land within a minute.

## Shipped (2026-12-31)
- `0f01c7e` (merge) and `86d8d14` (state) were pushed to `main` together (`7f544f8..86d8d14`), so production redeployed once. Before the push, the four checks passed on `86d8d14` in a clean clone.
- CI on `main`: run [52899557781](https://github.com/emilirgi18/MindMap/actions/runs/52899557781) passed in 48 s, with 134 tests.
  - The npm cache was not found, then saved.
  - GitHub doesn't share a branch's cache with `main`, but every branch can use `main`'s.
- Vercel: a Production deployment for `86d8d14` completed 21 s after the push. Vercel creates the GitHub deployment only when the build is done, so it shows a single "success" status.
- Production checked signed out:
  - `/login` gives 200. In the browser it renders "Continue with Google" with no console errors. Its prerendered HTML holds only the title, as in a local build.
  - `/` and `/workspace/…` give 307 to `/login?next=…`.
  - The image route gives 401 on a well-formed path and 404 on a malformed one.
  - Script chunks give 200.
- No app code changed, so there was nothing new to see on production.
- This section was written on 2026-12-31 to go into `main` with the next merge (user: "With the next merge"). That merge (`046dcfc`, workspace image cleanup) went out without it, so it was merged on its own as `71c2d77` the same day, a docs-only deploy (user: "Merge the CI notes branch into main too").

## Rollback
- Delete `.github/workflows/ci.yml`, or disable the workflow in the repository's Actions tab.
- CI only reads the repository. It touches neither production nor the database.

## data-layer DL-T7 (2026-12-31, on `claude/awesome-shtern-af3bba`)
- **Services:** `postgres:17` and `mysql:8.4`, with health checks.
  - The test step gets `TEST_POSTGRES_URL` and `TEST_MYSQL_URL`, at `127.0.0.1`, so the database harness runs every contract test on them too.
  - Their passwords are fixed, public values. The containers exist only for the job, and nothing in them is real.
  - **Still no secrets.**
- **`npm run check:boundaries`** runs after `npm ci`. It checks the import rules against `scripts/boundary-allowlist.json`.
- **`vercel.json`** turns off Vercel deployments for `claude/awesome-shtern-af3bba`: a preview of this branch would run against the live database.
  - Check on the first push that Vercel builds nothing for it.
  - Merged into `main`, the setting is harmless, because it names only this branch.
- **The 15-minute timeout is kept.** The first run shows how long four engines take.
- **First run** (user: "Push and check CI"): `cb7c37f`, the branch's first push, started run [52987004856](https://github.com/emilirgi18/MindMap/actions/runs/52987004856). **Success in 1 min 35 s.**
  - Containers started healthy, and every step passed.
  - **436 tests:** the contract tests ran on SQLite, PGlite, Postgres 17 and MySQL 8.4, against 364 locally on two engines.
  - **The Postgres log** shows one `duplicate key … profiles_email_key` error. That is a test checking the unique email index, not a failure.
  - **Vercel:** no deployment, commit status or check run for the branch. Earlier branch pushes each got a Preview.

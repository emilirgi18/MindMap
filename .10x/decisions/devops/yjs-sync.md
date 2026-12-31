# DevOps: yjs-sync (2026-12-30)

- **How it shipped:** Vercel's Git integration. The pull request got a preview build (the Vercel checks); merging into `main` deployed production. `4935abf` was live about 80 s after the merge.
- **No CI runs the tests.** `npm test` (53 Vitest tests), `npx tsc --noEmit` and `npx next build` were run locally before the merge. Vercel's build catches type and build errors, not test failures.
- **Environment:** `DATABASE_URL` (Supabase transaction pooler, port 6543), server-only, set in Vercel for Production by the user. Written with any `@` in the password as `%40`. `DATABASE_CA_CERT` is not set yet (optional). Node 22+ is required (`engines`).
- **Order used (expand, then contract):** 000012 → merge and deploy → check on production → 000013. Both migrations were applied by script through `DATABASE_URL`, each in one transaction and recorded in `supabase_migrations.schema_migrations`, so `supabase db push` has nothing pending.
- **Rollback:**
  1. `grant update on table public.notes to authenticated;` (undoes 000013; the old code writes `yjs_state` from the browser)
  2. Revert `4935abf` on `main`, or promote the previous production deployment in Vercel.
  3. Leave 000012 in place; the old code never reads `yjs_version`.

# DevOps: index
- [DISCOVERED] No Dockerfile and no deploy config in repo. CI arrives with `ci` (below). `npm run types` (generated Supabase types) was removed in `data-layer` DL-T28; the Kysely `Database` type is kept by hand.
- `yjs-sync` (2026-12-30): shipped through Vercel's Git integration (preview on the PR, production on merge). Tests run only locally; see `yjs-sync.md`.
- Active: [private-images](private-images.md) (code first, then migration 000014 with a go-ahead; rollback order)
- Active: [ci](ci.md) (GitHub Actions on every push, `main` included: `npm ci`, tests, typecheck, build; no secrets, placeholder Supabase values for the build; merged into `main` as `0f01c7e`, 2026-12-31). data-layer DL-T7 adds Postgres 17 and MySQL 8.4 services, the boundary check and `vercel.json`; first run green with 436 tests on four engines, and Vercel built nothing for the branch (see `ci.md`)
- Done: [platform-upgrade](platform-upgrade.md) (release 1 and release 2 merged into `main` without pull requests; release 2 as `577a57e`, 2026-12-31; rollback: revert the merge, no database change)

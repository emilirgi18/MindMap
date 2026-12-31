# DevOps: index
- [DISCOVERED] No Dockerfile and no deploy config in repo. CI arrives with `ci` (below). `npm run types` regenerates DB types from the linked Supabase project.
- `yjs-sync` (2026-12-30): shipped through Vercel's Git integration (preview on the PR, production on merge). Tests run only locally; see `yjs-sync.md`.
- Active: [private-images](private-images.md) (code first, then migration 000014 with a go-ahead; rollback order)
- Active: [ci](ci.md) (GitHub Actions on every push, `main` included: `npm ci`, tests, typecheck, build; no secrets, placeholder Supabase values for the build; branch `claude/quizzical-panini-61327f`, pushed and green, not merged)

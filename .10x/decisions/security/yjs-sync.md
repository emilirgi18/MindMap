# Security: yjs-sync (2026-12-30)
Review: `.10x/reviews/2026-12-30-yjs-sync-security-review.md`.

- **The new trust boundary:** the doc route connects as the table owner and bypasses RLS. `canEditNote` is the only guard and must stay in step with the notes RLS policies until `data-layer` retires RLS reliance. It is tested as a matrix, and a denial answers 404.
- **Closed:** S1. 000013 was applied on 2026-12-30, after the deploy. A signed-in role is refused when it updates `yjs_state`, `body` or `yjs_version` directly (checked as `authenticated` in a transaction that was rolled back).
- **Open:** S2, set `DATABASE_CA_CERT` in Vercel (optional; the connection is encrypted but the certificate is not verified).
- **Accepted:** no rate limit (S3); the server doesn't check that a save contains the stored state (S5).

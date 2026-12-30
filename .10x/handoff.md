# Handoff

**From:** QA + Security (`yjs-sync` verified, 2026-12-30) → **To:** DevOps + SRE (delivery), **waiting on the user**

- QA: `.10x/reviews/2026-12-30-yjs-sync-qa-report.md`. Automated gates pass; the manual two-tab checklist runs after 000012.
- Security: `.10x/reviews/2026-12-30-yjs-sync-security-review.md`. No blockers. S1 (apply 000013) and S2 (`DATABASE_CA_CERT`) are rollout steps.

Rollout, each step only on the user's go-ahead (dev is prod):
1. ~~The user adds `DATABASE_URL` to `.env.local`~~ done. Still to do: add it to the Vercel project (and optionally `DATABASE_CA_CERT`).
2. ~~Apply `20240101000012_notes_yjs_version.sql`~~ done 2026-12-30 (recorded in the migration history).
3. Merge `yjs-sync` and deploy. Run the manual checklist from the QA report.
4. Apply `20240101000013_notes_doc_column_grants.sql`. Check with `\dp public.notes`.

Rollback: revert the deploy. If 000013 is applied, run `grant update on table public.notes to authenticated;` first, because the old code writes `yjs_state` from the browser.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).

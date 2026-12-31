# Security: index
- Approval is admin-only. Every user-writable column must be granted explicitly; RLS alone doesn't restrict columns.
- Realtime broadcast channels that carry content must be private and use `realtime.messages` RLS.
- Active: [security-hardening](security-hardening.md)
- Active: [yjs-sync](yjs-sync.md) (no blockers; S1: apply 000013 after the deploy; S2: set `DATABASE_CA_CERT`)
- Active: [platform-upgrade](platform-upgrade.md) (the proxy had never run; now runs, ADR-005. Release 1 review: no blockers; the live image bucket is public, S-R1-1, since fixed. R2-T9: board and timeline reorders reached other workspaces' notes, S-R2-1, fixed and live. R2-T17 review of release 2: no blockers)
- Approval is checked by the pages that need it (home, workspace layout) and by RLS; the proxy only checks the session and the admin id.
- Active: [editor-deps](editor-deps.md) (production audit at 0; branch `editor-deps`)
- Active: [leave-flush-fix](leave-flush-fix.md) (ADR-006: no blockers; merges only for users who can already save the note)
- Active: [private-images](private-images.md) (ADR-007: no blockers; S-R1-1 closes when 000014 is applied after the deploy)

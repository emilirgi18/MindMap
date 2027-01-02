# QA: data-layer

## DL-T31 The cut-over rehearsal (2027-01-02)
- **Run:** `npm run rehearse:cutover -- --export ~/Backups/mindmap/mindmap-live-2027-01-02.json.gz`, on PGlite in memory, from branch `claude/awesome-shtern-af3bba` (the DL-T31 commit). The export is live's of 2027-01-02 05:27 UTC (DL-T29): 11 tables, 472 rows, 125 notes, 9 users.
- **Result: passed, all 11 steps**, in under 3 seconds, on the first run:

  | Step | What it showed |
  |---|---|
  | load | 11 tables and 472 rows, the same counts as the export |
  | drift | no fix migration; the replay's 3 publication tables taken out, as live has none |
  | baseline | `0001_baseline` recorded as applied |
  | expand | `0002_expand` and `20240101000015` in one transaction |
  | import | 9 Google identities: 9 account rows written, 0 profiles filled |
  | before list | 9 users, 579 readable and 579 editable user-note pairs |
  | switch | `20240101000016` and `0003_switch` in one transaction; 5 roles, 3 workspace types and 2 `restricted` flags changed, nothing else |
  | import again | 0 account rows added; 9 in all |
  | after list | 9 users, 579 and 579: the same as the before list |
  | reverse switch | the expanded catalog back; `0003_switch` forgotten; only the 2 `restricted` flags left changed |
  | before list again | the same as the first |

- **Also on live (DL-T30, read-only):** the trial before list gave the same 579 pairs, and applying the old rules by hand to the export gives the same notes for all 9 users.
- **What it covers:** the migrations and the reverse switch on live's data and live's catalog (less the publication), the account import, and each user's notes under the old rules and the new code, through the switch and back.
- **What it doesn't cover:**
  - Supabase itself: Realtime, Storage, Supabase Auth, and its own `auth.uid()`. The replay's `auth.uid()` is a stub; DL-T30's trial on live showed live's reads the claims the same way.
  - `email_verified`: the export has no `email_confirmed_at`, so on the replay every profile's stays false. The fill is tested on fixtures (DL-T30).
  - The switch's locks and timing on live, and sign-in through Better Auth (DL-T33).
  - Data newer than the export. The rehearsal loads a backup from before the expand only, so it can't run on an export taken after DL-T32.
- **Rehearsal checks proved by deliberate breaks:** see `decisions/sde/data-layer.md` (DL-T31).

## DL-T32 The rehearsal on the pre-expand backup (2027-01-02)
- **Passed all 11 steps** on `~/Backups/mindmap/mindmap-live-2027-01-02-pre-expand.json.gz` (08:16 UTC), minutes before the expand ran on live. The results were the same as DL-T31's run. It is the last backup the rehearsal can load.
- **On live,** before lists before the expand, after it and after the account import gave the same notes for all 9 users: the expand and the import changed nothing for the old site.

# SRE: yjs-sync (2026-12-30)

## What to watch
There's no monitoring or alerting; problems show up in Vercel's function logs or in the browser console.
- Server: `[doc route] save failed` in Vercel's logs means the route answered 500 (database or pooler error).
- Browser: `[collab] save failed` (with the HTTP status), `[collab] save kept conflicting` (3 conflicts in a row), `[collab] ignored a message that could not be applied`.
- For a user, the sign is a note that stays on "Unsaved".

## Runbook: notes stay "Unsaved"
1. Look at Vercel's logs for `PUT /api/notes/<id>/doc`.
   - 500 with a 28P01 code: the password in `DATABASE_URL` is wrong. Fix it in Vercel and redeploy.
   - 500 with a timeout or too many connections: the pooler. Each server instance opens at most 3 connections.
   - 413: the note is larger than Vercel's 4.5 MB request limit. A known limit (QA report); no fix yet.
   - 404 for a note the user can open: `canEditNote` disagrees with the RLS policies. Compare `src/server/policy/notes.ts` with the notes policies.
2. "permission denied for table notes" in the browser: a tab still on the code from before `4935abf`. Reloading fixes it.
3. Edits keep conflicting: the client gives up after 3 conflicts and tries again on the next edit or after 10 s. If it persists, look for a client saving in a loop.
4. Nothing is lost while a tab stays open: the edits live in that tab's document and in every connected peer, and are saved on the next successful save.

## Gaps
- No alert on a rising rate of 500s from the doc route, and no uptime check.
- Saving depends on the Supabase pooler. If it's down, editing still works live between open tabs, but nothing is saved until it's back.

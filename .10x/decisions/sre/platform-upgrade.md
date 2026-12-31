# SRE: platform-upgrade

## Release 2 (2026-12-31)
- No new server path, route or migration, so the monitoring picture is unchanged: Vercel's function logs are the only server-side signal, and errors in the browser aren't collected anywhere.
- Server actions for the site admin, members, invites and folders now return an error the screen shows, instead of throwing. A failure there reaches the user as a message, not as a 500 in the logs.
- `deleteWorkspace` logs `[deleteWorkspace] images left in storage` when it can't remove a deleted workspace's images. `scripts/count-orphaned-images.mjs` counts what stays.
- If a screen breaks on production: revert the release (`decisions/devops/platform-upgrade.md`). To find the cause first, release 2 has one commit per task (R2-T1 to R2-T16) on `platform-redesign`.
- A later candidate, not planned: an error reporter for the browser, since a user's report is the only signal of a client-side failure today.

# Engineering Manager: data-layer (2026-12-31)
ADR: `.10x/adrs/008-portable-data-layer-and-better-auth.md` (accepted) · Spec: `.10x/specs/2026-12-31-data-layer-design.md` · Approach per task: `decisions/senior-engineer/data-layer.md`

## How the work runs
- **Every task is half a day or less** and ends with its own commit, after `npm test` and `npm run typecheck` pass. Tasks that touch pages, routes or config also run `npx next build`.
- **Branch:** `claude/awesome-shtern-af3bba`. One release: nothing reaches `main` until DL-T35.
- **Local work runs on SQLite** (`DATABASE_DIALECT=sqlite` and a gitignored file under `.local/`), seeded by DL-T6. Before the switch, the new code can't run against the live database: it doesn't know the old role values, and it would write Better Auth rows there.
- **Contract tests** run on SQLite and PGlite locally, and on Postgres 17 and MySQL 8.4 in CI.
- **The user's go-ahead is needed at that moment for:**
  - every step that touches the live database, live Storage or the Realtime policies
  - every push
  - every settings change.

  The steps are marked **[go-ahead]**. Steps where the user does something are marked **[user]**.

## Tasks

### A. Proof and foundation (about 3 days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T1 | **Realtime spike.** (a) A token signed with `jose` and the project's JWT secret joins an existing private `collab:` channel under today's policy, and a badly signed token is refused. Find out whether supabase-js's `accessToken` is re-read on reconnect. (b) **[go-ahead]** A temporary claim-based policy on a `spike-` topic prefix: allowed and refused joins; then drop it and check it's gone. Results go in `decisions/sde/data-layer.md`. Stop if it fails | ½ day | **[user]** `SUPABASE_JWT_SECRET` in `.env.local` |
| DL-T2 | **Better Auth schema check.** Install `better-auth@~1.7`. With the `profiles` mapping, generate its schema for postgres, mysql and sqlite, and confirm the Kysely adapter call. Output goes to the scratchpad and feeds DL-T5 | 3 h | T1 passed |
| DL-T3 | **db foundation:** the MySQL dialect (`mysql2`, `FOUND_ROWS`, UTC), value and SQL helpers, `errors.ts`, the `Executor` type, and the full `Database` type for every table | ½ day | none |
| DL-T4 | **Baseline and harness:** `_types.ts`, `0001_baseline`, the migrator and `npm run db:migrate`. The contract harness (SQLite and PGlite always; Postgres and MySQL by environment variable) builds its schema with the real migrations. `DocStore` tests move to it, and `createTestSchema` goes | ½ day | T3 |
| DL-T5 | **Expand, switch and clean-up migrations:**<br>• Kysely `0002_expand`, `0003_switch`, `0004_cleanup`<br>• Supabase `000015_data_layer_expand.sql` (also revokes the browser roles' grants on the new tables, turns RLS on for them, and changes the default privileges), `000016_data_layer_switch.sql`, `000017_data_layer_cleanup.sql`<br>• `supabase/rollback/data_layer_reverse_switch.sql` | ½ day | T2, T4 |
| DL-T6 | **Local SQLite seed** (`scripts/seed-local.ts`): an owner, an admin, an editor, a viewer, an unapproved user and the site admin; two shared workspaces with notes, a restricted note, folders, tags, links, board and timeline. It refuses anything but a SQLite file under `.local/` | 3 h | T5 |
| DL-T7 | **CI and safety:**<br>• Postgres 17 and MySQL 8.4 service containers<br>• the boundary check as a ratchet, with an allowlist of today's offenders that only shrinks<br>• `vercel.json` turns off Vercel deployments for this branch, so a pushed branch never builds against the live database<br>**[go-ahead]** to push the branch | 3 h | T4 |

### B. Rules and data (about 3½ days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T8 | **Roles and policy:** `src/lib/data/roles.ts` and `can()` with every action, plus the table-driven matrix test. `canEditNote` and `canViewWorkspaceFiles` become thin wrappers until DL-T23 | ½ day | T3 |
| DL-T9 | **Scopes and revision:** `openWorkspace`, `writeWorkspace` (which bumps the revision first, taking the workspace's row lock), `openSite`, `readRevision`; tests | 3 h | T5, T8 |
| DL-T10 | **Notes and folders repositories:** the tree list, create, rename, move, restrict and soft delete, plus the folder parent with a cycle check and recursive soft delete; contract tests | ½ day | T9 |
| DL-T11 | **Links, tags and search repositories:** both link ends visible, the graph data, `insertIgnore` for pairs, the workspace's tag names, and title search with escaped LIKE; contract tests | ½ day | T10 |
| DL-T12 | **Board and timeline repositories:** columns, card moves and reorders, and timeline add, remove and reorder. Every id must match the workspace and be visible, or nothing changes (the S-R2-1 regressions); contract tests | ½ day | T10 |
| DL-T13 | **Members, invites and site repositories:**<br>• members: role change, removal and leaving<br>• invites with a role and expiry, list and revoke<br>• site: lists and approval<br>Contract tests | ½ day | T9 |
| DL-T14 | **Services:** `createPersonalWorkspace`, `createSharedWorkspace`, `invites.peek` and `redeem` (with a row lock, except on SQLite), `deleteNote`, `deleteFolder`, `deleteWorkspace` (then `removePrefix`), `deleteAccount`, `setUserApproved`; tests | ½ day | T10–T13 |

### C. Sign-in, storage and Realtime (about 2 days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T15 | **Better Auth instance and AuthPort:** `betterAuth.ts` (the `profiles` mapping, `approved` not writable by requests, UUIDv7, the cookie cache, Google, the sign-up hook), `/api/auth/[...all]`, and `getCurrentUser` and `requireUser`. Tests, including that `approved` can't be set | ½ day | T2, T14 |
| DL-T16 | **Sign-in UI and proxy:**<br>• the Better Auth client in `GoogleSignIn`, and the sign-out action<br>• the proxy checks only the cookie<br>• `auth/callback` is removed, and `/` heals the personal workspace<br>• login and pending pages<br>• a safe `next` that refuses `//host` and `/\host`<br>• dev sessions for the seeded users<br>Then a local Google round trip | ½ day | T15, **[user]** localhost redirect URI, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.local` |
| DL-T17 | **StoragePort, upload and image route:** `storage.supabase.ts`, the `createImageUpload` action, the browser upload with `fetch`, and the image route on the AuthPort and scope. **[go-ahead]** One test upload to live Storage under the test workspace, then remove it | ½ day | T15 |
| DL-T18 | **Realtime tokens and transport:**<br>• `/api/realtime/token`, and the transport using `accessToken` (or `setAuth`)<br>• a provider that never sends for viewers<br>• a viewer reloads the stored document when its copy has gaps<br>Tests over the in-memory hub | ½ day | T1, T15 |

### D. Server entry points (about 2½ days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T19 | **Actions for notes, folders, tags and links,** including the new ones that replace browser writes (`renameNote`, `addTag`, `removeTag`, `addLink`, `removeLink`); tests | ½ day | T14, T15 |
| DL-T20 | **Actions for the board, timeline and workspaces** (`setNoteColumn` for the note's board panel); tests replace `kanban.test.ts` | ½ day | T14, T15 |
| DL-T21 | **Actions for members, invites (with a role), admin and sign-out;** tests replace `members.test.ts`, `admin.test.ts` and `deleteWorkspace.test.ts` | ½ day | T14, T15 |
| DL-T22 | **GET routes:** `revision`, `tree`, `board`, `timeline`, `graph`, `tags`, `notes/search`, and the note's `links`, `tags` and `board`; tests | ½ day | T10–T13, T15 |
| DL-T23 | **Pages and the document route on scopes:** every page under `src/app`, the doc route, and `layout.test.ts`. `currentUser.supabase.ts` and the policy wrappers go | ½ day | T19–T22 |

### E. Client (about 2 days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T24 | **Client data kit:** `fetchJson`, `useWorkspaceRevision` (one poller per workspace per tab, visibility, backoff, BroadcastChannel) and `notifyWorkspaceChanged`; jsdom tests with fake timers | 3 h | T22 |
| DL-T25 | **Board, timeline, graph and tree** on the GET routes and the revision. `postgres_changes`, `workspaceSync.ts` and the broadcast parts of `boardSync.ts` go | ½ day | T24, T20 |
| DL-T26 | **Note panels, wikilink autocomplete, note title and restricted switch, and the palette** on the routes and actions | ½ day | T24, T19 |
| DL-T27 | **The viewer's read-only interface** (spec §7, PM file) through a workspace access context; the invite role choice; the members role menu (Admin, Editor, Viewer; several admins) | ½ day | T25, T26, T21 |
| DL-T28 | **Remove the Supabase leftovers:** `src/lib/supabase/*`, `database.types.ts`, `@supabase/ssr` and `npm run types`. The boundary allowlist ends empty | 2 h | T23, T25–T27 |

### F. Scripts and rehearsal (about 1½ days)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T29 | **Drift check and backup export,** both read-only. Run them on live, with a **[go-ahead]** for the export, which copies member data (emails) to a file outside the repository | ½ day | T5 |
| DL-T30 | **Account import** (a dry run by default) **and the per-user access check** (before: RLS, read-only; after: repositories); tests on fixtures | ½ day | T14, T29 |
| DL-T31 | **Rehearsal on PGlite:** load the export with stub `auth`, `realtime` and `storage` schemas, then run drift fix, baseline, expand, import, before list, switch, import again, after list, compare, reverse switch and compare again. Fix what it finds | ½ day | T29, T30, T5 |

### G. Prepare live, verify, ship (about 2 days and the user's time)
| # | Task | Size | Depends on |
|---|---|---|---|
| DL-T32 | **Prepare live,** compatible steps only:<br>• **[go-ahead]** each of: a drift fix (if any), recording the baseline, expand (Kysely `0002` and `000015` in one transaction), the account import<br>• **[user]** the production Google redirect URI, and the five production variables on Vercel | 2 h + user | T31 |
| DL-T33 | **QA (phase 5),** locally on SQLite with live Realtime: four roles in two tabs, Yjs including a viewer, uploads, invites with both roles, admin; screenshots at 1440 and 390 against release 2; CI green on three engines; the rehearsal passes. QA report | ½ day | T28, T32 |
| DL-T34 | **Security review (phase 5):**<br>• threat model: sessions, CSRF on actions and Better Auth, the `next` redirect, token claims, grants on new tables, the revision leak, input parsing, `approved`, viewers<br>• `npm audit`<br>Report | ½ day | T28, T32 |
| DL-T35 | **Cut-over (phase 6),** with the user at a quiet time:<br>1. before list<br>2. **[go-ahead]** switch<br>3. **[go-ahead]** import again, right after the switch, so nobody who signed up in between is left without an account row (DL-T30)<br>4. **[go-ahead]** `git merge --no-ff` into `main` and push<br>5. watch CI and the deploy<br>6. after list and compare<br>7. production checks<br>Roll back (revert and reverse switch) if the lists differ, sign-in fails or a data path breaks | 2 h + user | T33, T34, **[user]** members told |
| DL-T36 | **Clean-up, three or more days later:**<br>• **[go-ahead]** `0004_cleanup` and `000017`<br>• `labels.ts` drops the old aliases<br>• **[user]** Supabase Auth's Google provider off<br>• **[go-ahead]** merge and push | 1 h + user | T35 |

## Estimate
About 16 working days of build time, plus the user's time at T1, T7, T16, T17, T29, T32, T35 and T36. The critical path is T1 → T2 → T5 → T9 → T10 → T14 → T15 → T19–T23 → T24–T28 → T33 → T35.

Tasks that can run beside the critical path:
- T6, T7 and T8
- T11, T12 and T13 after T10
- T17 and T18 after T15
- the scripts T29–T31 after T5 and T14.

## Risks and how the plan handles them
1. **The spike fails.** T1 comes first and nothing else starts until it passes. The fallbacks (ADR-008) go to the user.
2. **New tables exposed through Supabase's default grants.** Supabase grants every new `public` table to `anon` and `authenticated`, so Better Auth's `session` table would be readable through the REST API with the anon key. `000015` runs in the same transaction as `0002_expand` and closes that: it revokes the grants, turns RLS on and changes the default privileges. The rehearsal and the security review check it.
3. **Viewers can't send on the Yjs channel,** so they can't ask peers for a catch-up. T18 reloads the stored document when the viewer's copy has gaps. Viewers don't appear in presence (PM file).
4. **SQLite can't change a CHECK constraint in place.** Role and type CHECKs exist on Postgres and MySQL only, and the app validates them everywhere (`parseRole`).
5. **A pushed branch would build a Vercel preview against the live database.** T7 turns off deployments for the branch before the first push.
6. **Large single merge.** The order is fixed, each task has its own tests, the rehearsal runs on a copy of live data, and the rollback is rehearsed.
7. **The estimate.** Better Auth and the Realtime token are new here. If T1 or T2 runs over, re-plan before T5.

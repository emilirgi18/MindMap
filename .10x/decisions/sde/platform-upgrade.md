# SDE: platform-upgrade

## Release 1 (branch `platform-upgrade`)

### R1-T2 Next 15 and React 19 (2026-12-31)
- Versions: next 15.5.31, react and react-dom 19.3.1, @types/react 19.3.4, @types/react-dom 19.3.0. One React copy in the tree, no unmet peers.
- Removed `eslint`, `eslint-config-next` and the `lint` script (`next lint` is gone in 16; ADR-004).
- Ran `@next/codemod@15.5.31 next-async-request-api` on `src` (10 files). Kept its approach (`props.params` awaited) and tidied the output to the repo's style.
- `createClient()` in `src/lib/supabase/server.ts` is now `async` and awaits `cookies()`, replacing the codemod's `UnsafeUnwrappedCookies` cast. All 31 server call sites await it (21 files). The browser client is unchanged.
- React 19 types: `useRef()` needs an initial value (`RouterProgress`, `NoteView`), and `RefObject` now includes `null` (`NoteTree` `FolderRowProps.editInputRef`).
- `next.config.mjs`: `experimental.serverComponentsExternalPackages` became top-level `serverExternalPackages`. The `webpack()` block stays until R1-T3.
- `tsconfig.json`: Next added `target: ES2017`. `next-env.d.ts` now references the generated route types.
- Checks: 53/53 tests, `tsc` clean, `next build` clean. In the browser (test workspace), editing the Ideas note saved through the doc route (PUT 200, "Saved"). The test sentence was then removed. Board, timeline, graph, members, admin and invalid-invite pages render the same as the baseline. No new console or server errors.

### R1-T3 Next 16 (2026-12-31)
- next 16.5.3 (Turbopack is the default for dev and build).
- `@next/codemod@16.5.3 middleware-to-proxy`: `middleware.ts` became `proxy.ts`, and the function `middleware` became `proxy`. Matcher and logic are unchanged. Code comments now say "proxy".
- `webpack()` block removed. **Deviation from the plan:** `three` and `react-force-graph-3d` are *not* in `serverExternalPackages`. Listing the ESM-only `react-force-graph-3d` makes the Turbopack build fail ("ModuleId not found for ident [externals]/react-force-graph-3d"). Both graphs load through `next/dynamic` with `ssr: false`, so they never run on the server and need no entry.
- **Added `yjs` to `serverExternalPackages`.** Without it, Turbopack bundles one Yjs copy into the route-handler layer (doc-route validation) and another into the SSR layer (note page). Both run in one Node process, which logs "Yjs was already imported". The copies never exchanged objects, so nothing broke, but the warning would mislead anyone reading the Vercel logs. With the entry, both layers require the same `node_modules/yjs`, and the warning is gone.
- `tsconfig.json`: Next set `jsx: react-jsx` (mandatory) and added `.next/dev/types/**/*.ts` to `include`.
- Checks: 53/53 tests, `tsc` clean, `next build` clean.
  - Production server (`next start`): signed out, `/` and workspace pages redirect to `/login` (307) and the doc route returns 401. Signed in, the note editor is editable, the 2D linked graph and 3D graph draw (canvas and WebGL), the board and timeline show their cards, and a save on the Ideas test note returned PUT 200 / "Saved" (reverted afterwards).
  - Turbopack dev server: both graphs and the editor work, and the browser console has no errors.
- Not exercised: uploading an image into a note (the browser pane has no file-upload tool). Images are TipTap `<img>` nodes with Supabase public URLs, so the bundler isn't in that path. Cover it in R1-T6.
- Found, not caused by the upgrade: two Three.js versions ship to the browser (top-level `three@0.170.0`, used by `three-forcegraph`, and `three@0.184.0` nested under `3d-force-graph`). Next 16 dev forwards the browser's "Multiple instances of Three.js" warning to the terminal. `src` never imports `three` directly. Fix later (release 2, R2-T12 graph): bump or drop the top-level `three` so one copy remains.
- Next 16 dev writes `AGENTS.md` (agent rules and upgrade reminders) to the repo root on start. Committed at the user's request (2026-12-31), so `next dev` no longer leaves an untracked file. `agentRules: false` in `next.config.mjs` would turn it off.

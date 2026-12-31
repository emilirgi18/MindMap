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

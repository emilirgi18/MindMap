# SDE: editor-deps (2026-12-31)
Branch `editor-deps`, cut from `platform-upgrade` (release 1). Closes the dependency findings in `.10x/reviews/2026-12-31-platform-upgrade-r1-security-review.md`.

## What changed
`npm audit fix`, no `--force`. Only `package-lock.json` changed; `package.json` didn't.

| Package | Before | After | Why |
|---|---|---|---|
| `prosemirror-view` | 1.41.8 | 1.46.0 | XSS in paste handling (high) |
| `prosemirror-model` | 1.25.4 | 1.26.0 | required by the new `prosemirror-view` |
| `prosemirror-transform` | 1.12.0 | 1.14.0 | same |
| `markdown-it` | 14.1.1 | 14.5.0 | quadratic-time parsing (high) |
| `linkify-it` | 5.0.0 | 5.0.5 | quadratic-time scan (high) |
| `baseline-browser-mapping` | 2.10.27 | 2.11.46 | crash on invalid input (moderate, build time) |
| `fflate` (dev, via `@types/three`) | 0.8.2 | 0.8.4 | infinite loop on malformed ZIP64 (moderate) |

Each package resolves to one version (`npm ls`). `npm audit --omit=dev`: 0. Left: `postcss-selector-parser` through `@tailwindcss/typography` (dev, build time on our own CSS); its only fix is a forced downgrade of the plugin.

Watch out: `npm audit fix --omit=dev` also removes the development packages from `node_modules` (Vitest disappeared). Run `npm install` afterwards; it leaves the lockfile alone.
Also: a plain `npm audit fix` pinned `typescript` and `@types/node` to exact versions in `package.json` and in the lockfile's root entry. Those pins were reverted (`package.json` unchanged, then `npm install --package-lock-only`), and a clean `npm ci` on the two files was checked, since Vercel's install refuses a lockfile that disagrees with `package.json`.

## Checks
- `npm test` 71 passed, `npm run typecheck` clean, `next build` from an empty `.next` passes.
- Editor on a production build, Ideas test note, real keyboard input:
  - Markdown shortcuts: `## ` makes a heading, `- ` a list, Enter on an empty item leaves the list. The trigger has to arrive by itself; a typing tool that inserts a whole line at once skips input rules, as it did before.
  - Toolbar: Heading 3.
  - Paste: plain text; rich HTML with bold, an image and a `javascript:` link. Bold kept; the image node rendered and loaded with its `onerror` attribute stripped; the link became plain text (the editor has no Link extension). Nothing ran.
  - Two tabs: the second tab opened with everything, its edit reached the first tab within 2 s, and it saved. The stored document has the same seven blocks.
  - The note is back to its original text (version 23).
- Image upload itself was not repeated: it goes through Supabase storage, which this change doesn't touch; inserting the image node was covered by the paste.

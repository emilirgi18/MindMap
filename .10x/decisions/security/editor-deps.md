# Security: editor-deps (2026-12-31)
- Fixes the three high advisories in the browser editor (`prosemirror-view` paste XSS, `markdown-it`, `linkify-it`) and two moderates (`baseline-browser-mapping`, `fflate`) with in-range updates. Details and checks: `decisions/sde/editor-deps.md`.
- `npm audit --omit=dev` reports 0. The remaining development-only moderate (`postcss-selector-parser` via `@tailwindcss/typography`) runs at build time on the project's own CSS.
- Paste check: an `onerror` handler on a pasted image was stripped and a pasted `javascript:` link became plain text.

# CTO: platform-upgrade (2026-12-31)
Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`

## Verdict
Do it now, as the next sub-project. `@emilirgi/ui` needs React 19 and Tailwind 4.1+, and every later screen builds on the kit. The redesign that was `kit-screens` is folded in (user decision), and it ships as two releases: the upgrade with no visible change, then the redesign in one merge.

## Options weighed
| Option | For | Against | Outcome |
|---|---|---|---|
| Upgrade plus a colour swap only | Parchment on localhost soon; small visual risk | Screens touched twice (colours now, layout later) | Claude's recommendation; not chosen |
| Upgrade only | Smallest and safest | Screens stay dark slate and orange until after `data-layer` | Not chosen |
| **Upgrade plus the full redesign** | Each screen is rebuilt once; the visible change lands sooner | A large sub-project; `data-layer` later adds the viewer role to screens built here | **Chosen by the user** |

Shipping: two releases (chosen) over one combined release (a failure can't be traced to the upgrade or the redesign) or screen-by-screen releases (production mixes dark and Parchment screens).

## Build or buy
Reuse the user's own kit rather than building components in MindMap or adopting another library. The one part the kit lacks, a board, is built in MindMap on the kit's own engine (`react-aria-components`) so it can move into the kit later.

## Technology direction
- Next 16.5, React 19.3, Tailwind 4.3, `@supabase/ssr` 0.12, `@emilirgi/ui` 1.0: the versions the user's other apps run.
- Added: `@emilirgi/ui`, `react-aria-components` (pinned to the kit's range so there is one copy), `lucide-react` (icons the kit doesn't ship).
- Removed: `@dnd-kit/*`, `@tailwindcss/forms`, `autoprefixer`, `eslint` and `eslint-config-next`.
- Kept: TipTap 2.27, Yjs, react-force-graph 2D and 3D, zustand 4.5, Supabase.

## Opportunity cost
`data-layer` (the engine-agnostic database work) waits for this. Accepted: nothing loses data meanwhile (`yjs-sync` fixed that), and the redesign is what users see.

## Risks
- **Upgrade breakage on a live app with nine users** (dev is prod). Mitigation: release 1 changes nothing visible, one version step per commit, checked on a Vercel preview before merging.
- **The board rewrite.** Mitigation: same server actions; its own test pass.
- **Size of release 2.** Mitigation: a pilot (shell and note screen) settles the look before the other screens are built.

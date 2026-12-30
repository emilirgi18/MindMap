# CTO: general-notes (2026-12-30)
Spec: `.10x/specs/2026-12-30-general-notes-direction.md`

## Verdict
Reposition MindMap from a tabletop RPG campaign notebook to **general-purpose linked notes**, personal and shared, weighted equally. Decided by the user.

## Options weighed
| Option | For | Against | Outcome |
|---|---|---|---|
| Merge into DnD-Playsheet as its campaign notebook | Same kind of group and the same DM and player roles. One login and one approval queue. Playsheet is already on Next 16, React 19 and Tailwind 4, and lists "shared party notes" as its own P2 | Moving data between Supabase projects; personal non-campaign notes have no home there | Claude's recommendation; not chosen |
| Focused standalone campaign tool | Sharp identity; the redesign fit it as planned | Crowded by Kanka and LegendKeeper; overlaps Playsheet | Not chosen |
| **General-purpose notes** | Serves personal notes and any group. The name MindMap fits | The most crowded market (Notion, Obsidian, Anytype) | **Chosen by the user** |

## Build or buy
Build. The value is owning the tool and its data on the user's own Supabase, with live multiplayer linked notes. Competing on breadth with Notion or Obsidian is not the goal, so scope stays tight (spec §5, out of scope).

## Technology direction
- Keep: Supabase (Postgres with access rules, Auth with Google, Realtime broadcast, Storage), TipTap 2.27 with Yjs, zustand, react-force-graph.
- Move to: Next 16.5, React 19, Tailwind 4, `@supabase/ssr` 0.12. These are the same versions as the user's other apps (`ui-site`, `vercel-web-revamped`, DnD-Playsheet).
- UI: `@emilirgi/ui` (the user's own kit, on React Aria). Drop dnd-kit. The board uses `react-aria-components` drag and drop.
- Not now: TipTap 3, offline, mobile.

## Risks
- **Size.** Mitigation: five sub-projects, each with its own spec, ADR and delivery (spec §8). The data-loss fix goes first.
- **A migration on a drifted live database** ("dev is prod"). Mitigation: back up, run `supabase db diff`, then migrate, with a per-user before/after access check.
- **Yjs correctness.** Mitigation: Vitest tests for catch-up and save-and-retry before shipping.
- **Two TTRPG-style apps with separate identities.** Accepted by the user's choice; revisit if both keep growing toward each other.

## Database: engine-agnostic (user decision, 2026-12-30)
- MindMap must run on Postgres, MySQL 8+ or SQLite. The other two levels considered were any Postgres host behind interfaces (Claude's recommendation) and fully off Supabase now. The rules are in spec §11.
- Query layer: **Kysely** (user decision, 2026-12-30, after a comparison with Prisma). It picks the dialect at runtime, keeps one migration history and runs one test pass across all three engines. Prisma would be the pick for one engine per deployment. Authorization is app-only and deny-by-default. The browser never touches the database. Triggers and RPCs become app services. Auth, storage, events and the Yjs transport sit behind interfaces, with Supabase adapters first.
- Accepted costs: no RLS as a second wall (mitigated with a test for every policy rule); SQL limited to what all three engines support; a socket service is needed later if Supabase Realtime is dropped.
- Benefit: repository tests run on in-memory SQLite, and moving off Supabase becomes a set of adapters.

# CTO: index
- [DISCOVERED] Stack: Next.js 14 App Router + Supabase (Postgres, Auth, Realtime, Storage), TipTap + Yjs, zustand, Tailwind, react-force-graph 2D/3D.
- Product (2026-12-30, user decision): **general-purpose linked notes**, personal and shared. This replaces the earlier tabletop RPG campaign notebook (owner, DM and player roles; DM-only notes).
- Direction: Next 16, React 19, Tailwind 4, with `@emilirgi/ui` (the user's kit). It matches the user's other apps.
- Database (2026-12-30): **engine-agnostic** (Postgres, MySQL or SQLite) through Kysely, with app-only authorization and interfaces for auth, storage, events and collaboration. See [general-notes](general-notes.md).
- Active features: `general-notes` (umbrella: [general-notes](general-notes.md)), `mindmap-core` ([DISCOVERED] baseline)
- Active: [data-layer](data-layer.md) (2026-12-31): one release; Kysely everywhere with scoped repositories, Better Auth on `profiles`, Storage and Realtime kept on Supabase behind interfaces, revision polling. Verdict: build now.
- Active: [platform-upgrade](platform-upgrade.md) (2026-12-31): Next 16.5, React 19.3, Tailwind 4.3, `@supabase/ssr` 0.12 and the kit, plus the full redesign (was `kit-screens`; user decision). Two releases.

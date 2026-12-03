# Documentation Index

| Folder          | Contents                                                                              |
| --------------- | ------------------------------------------------------------------------------------- |
| `architecture/` | How the system is built — architecture, database design, API design, folder structure |
| `product/`      | What we're building — PRD, feature proposals, analytics roadmap, design language      |
| `guides/`       | How we work — coding standards, UI guidelines, security policy, template knowledge    |
| `plans/`        | Feature execution plans with finalized decisions and phase breakdowns                 |
| `quality/`      | Codebase audits, bug trackers, upgrade checklists                                     |
| `superpowers/`  | Agent-generated specs and plans (tooling-managed)                                     |

## Active plans

1. **Shared Spaces & Members** — `plans/SHARED_SPACES_BUILD_PLAN.md` (execution) + `plans/SHARED_SPACES_AND_MEMBERS_PLAN.md` (architecture spec)
2. **Username system** — `plans/USERNAME_SYSTEM_PLAN.md`
3. **Dues (lend/borrow)** — `plans/DUES_FEATURE_PLAN.md`
4. **Dues gaps & shared-space deletion** — `plans/DUES_AND_SPACE_DELETE_GAPS_PLAN.md` (proposed)
5. **Supabase Postgres + Auth migration** — `plans/SUPABASE_POSTGRES_AUTH_MIGRATION_PLAN.md` (Phases 1–6 implemented locally; Phase 7 cutover pending)

## Future plans

6. **Push Notifications** — `plans/PUSH_NOTIFICATIONS_PLAN.md` — Browser push via raw Web Push API (no vendor). Depends on Shared Spaces + in-app notifications being fully built and stable first.

## Key reference docs

- Architecture → `architecture/ARCHITECTURE.md`, `architecture/DATABASE_DESIGN.md`, `architecture/API_DESIGN.md`
- Standards → `guides/CODING_STANDARDS.md`, `guides/UI_GUIDELINES.md`
- Health → `quality/CODEBASE_ISSUES.md` (30-issue audit, all resolved), `quality/BUGS_AND_UPGRADES.md`

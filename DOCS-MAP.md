# Docs map — start here

The single index for every doc in this repo. If you're not sure where something
lives, this is the front door. Files are sorted by **how you use them**, not where
they sit on disk.

> **The one rule:** forward work lives in `TODO.md` (local). What shipped lives in
> the public `/changelog`. Everything else here is reference or history.

---

## Live — open these to do work

| Doc | What it's for |
|---|---|
| `TODO.md` *(local, gitignored)* | The ≤10-item working list. Your real roadmap. Pick one per week. |
| `lib/changelog.ts` → `/changelog` | Public "what shipped." Edit the array, deploy, post to X. |
| `CLAUDE.md` | Project instructions: build rules, vocabulary lock, data model, GTM loop, **Part 19 infra gotchas** (the most useful section in the repo). |
| `DOCS BIG/docs/WORKING-RULES.md` | Engineering discipline. The real rules: verify-before-SQL, pre-composition recon, migration scaffolding, Supabase connection strings. *(Heavy with historical narrative — the rules themselves are short.)* |
| `DORMANT.md` | **The vault map.** What's built-but-hidden (Prove gate, design stages, ideas board, Figma sync…). Read before touching anything you don't recognize — the code is there, just off the UI. |
| `DOCS BIG/PRD.md` | What Lane is — the product definition. |

## Live specs — build against these

| Doc | Surface |
|---|---|
| `DOCS BIG/docs/nav-spec.md` | Left navigation / sidebar |
| `DOCS BIG/docs/onboarding-spec.md` | 3-persona onboarding |
| `DOCS BIG/docs/user-flows-spec.md` | Signup / invite / ownership / leave / remove |
| `DOCS BIG/docs/request-flow.md` | Request lifecycle |

## How-to / setup — short and practical

| Doc | |
|---|---|
| `README.md` | Repo front door (may be stale — verify before trusting) |
| `DOCS BIG/docs/lane-dev-bootstrap.md` | Bring up the dev environment |
| `DOCS BIG/TESTING.md`, `test/sql/README.md`, `e2e/README.md`, `supabase/README.md` | Running tests / SQL / e2e / Supabase |

---

## Reference — true, but check status before relying on it

| Doc | Caveat |
|---|---|
| `DOCS BIG/docs/rls-audit.md` | Findings are real (RLS is currently decorative — superuser bypasses policies). **Status text is stale** ("BLOCKED on #71"). The actual RLS decision is tracked in `TODO.md`, Week 1. |
| `DOCS BIG/docs/rls-rollout-plan.md` | Same — read alongside the RLS decision in TODO. |
| `DOCS BIG/docs/UI_SYSTEM_MIGRATION.md` | shadcn migration — done; reference only. |

---

## Historical — archaeology, not active. Don't work from these.

These document *why* things are the way they are. You'll open them maybe twice a
year. Already shelved away from the working surface — leave them where they are.

- **`DOCS BIG/docs/superpowers/plans/` + `/specs/`** — the planning artifacts for
  features that already shipped (GTM v1, nav redesign, phase-a role collapse,
  multi-org, morning briefing, plane-inspired features, design-token sweep,
  shadcn migration, kf7 preflight). ~15 files, all executed.
- **`DOCS BIG/docs/auth-arc-spec.md`** — auth work, shipped.
- **`DOCS BIG/TODOS.md`** — the *old* todo list. Superseded by `TODO.md`. Mine for
  any missed items, then ignore. Do not treat as a second source of truth.
- **`CHANGELOG.md`** — kept going forward as a real log, but its existing bulk is
  historical narrative. New entries: date + a few human bullets, nothing more.
- **`DOCS BIG/docs/ROADMAP.md`** — **retired.** A 300KB completed-work log + parking
  lot. Forward work moved to `TODO.md`; real bugs were already extracted there.

---

## Code — untouched by any of this

The ~43k lines under `app/`, `lib/`, `components/`, `db/` are the asset. These docs
only *describe* the code; reorganizing them changes nothing that runs. "Dormant"
means a feature is off the UI, **not** deleted — its code stays in the repo, ready
to un-hide when a user asks for it.

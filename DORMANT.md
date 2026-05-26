# Dormant Features

This file inventories code that is **intentionally hidden but preserved** in the Lane repo. Dormant code is not dead code — it ships behind sidebar/route changes for a future release. DO NOT delete entries here without first reading their re-activation notes.

**Rules:**
- Every dormant file MUST appear in this inventory
- Every dormant file MUST have a `@dormant` header comment pointing here
- `test/dormant-imports.test.ts` imports every entry — if it breaks, that means a shared dependency changed and the dormant code needs touch-up before the next re-activation
- Adding new dormant code: add an entry here + add the header + add to the import test, in the same commit

---

## Design stage UI (hidden 2026-05-26 in GTM v1 launch)

**Why hidden:** GTM v1 ships the simplified PM intake loop. The full 5-stage design pipeline (Sense → Frame → Diverge → Converge → Prove) is the post-validation product surface and re-activates when the intake-gate thesis is validated (success criteria in `DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md`).

**Files preserved (do NOT delete):**

| File | What it does | Re-wire when re-activating |
|---|---|---|
| `components/requests/design-phase-panel.tsx` | Top-level design phase orchestrator with stage tabs | Re-import in `components/shell/detail-dock.tsx` (replaces the `<LifecycleActions>` block when `phase === "design"`) |
| `components/requests/sense-panel.tsx` | Stage 1 panel — sensing summary text editor + AI side panel | Imported by design-phase-panel.tsx |
| `components/requests/frame-panel.tsx` | Stage 2 panel — design frame structured form | Imported by design-phase-panel.tsx |
| `components/requests/converge-panel.tsx` | Stage 4 panel — refined design + decision log | Imported by design-phase-panel.tsx |
| `components/requests/prove-gate.tsx` | Stage 5 — three sign-off cards (Designer / PM / Design Head) | Imported by design-phase-panel.tsx and `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` |
| `components/requests/prove-first-time-modal.tsx` | One-time modal explaining the Prove gate to new users | Imported by prove-gate.tsx |
| `components/iterations/iteration-card.tsx` | Stage 3 — single iteration card (Figma link + rationale + comment thread) | Imported by the Diverge stage panel (which itself is dormant inside design-phase-panel.tsx) |

**Route preserved but unlinked:**
- `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` — accessible by direct URL but no sidebar nav entry

**Schema preserved (still written, never read by user-facing UI):**
- `requests.designStage`, `requests.predesignStage`, `requests.kanbanState`, `requests.trackStage` enum columns and their `design_stage` / `kanban_state` enum types remain in the database. The GTM lifecycle writes through them; the dormant UI reads them. No migration is needed for re-activation.

**Re-activation steps when shipping the full product:**
1. Re-add sidebar nav items for Prove (and per-stage routes if those land): see git history of `components/shell/sidebar.tsx` around commit `00ae54f`
2. In `components/shell/detail-dock.tsx`, replace the `<LifecycleActions>` block for `phase === "design"` with `<DesignPhasePanel>` (see header comment in design-phase-panel.tsx for exact props)
3. Re-enable any e2e tests skipped in Phase 11 (search for `// SKIPPED post-GTM design-stage UI removal`)
4. Update CLAUDE.md GTM section to note the full pipeline is live again

---

(future dormant features get added below this line in the same format)

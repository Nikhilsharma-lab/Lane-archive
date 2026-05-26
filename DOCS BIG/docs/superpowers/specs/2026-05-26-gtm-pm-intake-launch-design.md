# Lane GTM v1 — PM Intake Launch

**Date:** 2026-05-26
**Status:** Design locked, pending implementation plan
**Author:** Nikhil Sharma (with Claude Code)
**Estimated effort:** 22-29 hours (~4-5 weeks at 15h/week)

---

## Purpose

Ship the simplest valuable version of Lane to get early user feedback before completing the full design pipeline product. The intake gate (problem-framing AI classifier) is Lane's core differentiator; the rest of the product gets stripped to the minimum needed to close the PM → designer → impact loop.

The full design pipeline (Sense/Frame/Diverge/Converge/Prove, prove gate, iteration cards, weekly digest, etc.) is preserved in the codebase as dormant features that ship over time. This is a **single-product progressive launch**, not a tiered offering.

## Non-goals

- Tiered pricing or feature gating
- Workspace upgrade paths (no Lite vs Pro split)
- Billing infrastructure (deferred)
- Email-based notifications for the new flow (in-app only)
- Refactoring existing role enums (additive only)
- RLS policy cleanup
- Parking lot triage (except deploy blockers and data hygiene)

## User loop

```
PM creates request (intake gate + go-live + impact dates)
   → Design Head (tagged) sees it in workspace, assigns to a designer
   → Designer clicks "Start" (IN PROGRESS), then "Mark done" (DONE)
   → PM clicks "Mark launched" once the feature has shipped with dev (LAUNCHED)
   → PM clicks "Mark impact" with actual result (IMPACT MARKED)
   → If impact_due_date passes without "Mark impact" — "Impact delayed by X days" counter starts ticking
```

State transitions are explicit user actions on buttons in the request detail view. No automatic progression.

Six observable states, mapped onto the existing `requests.phase` model:

| GTM state | `phase` | Additional fields |
|---|---|---|
| CREATED | `predesign` | `designer_owner_id = NULL` |
| ASSIGNED | `predesign` | `designer_owner_id` set |
| IN PROGRESS | `design` | `designStage` unused in GTM UI |
| DONE | `dev` | `kanban_state = 'done'` |
| LAUNCHED | `track` | `launched_at` set, `track_stage = 'measuring'` |
| IMPACT MARKED | `track` | `impact_actual` set, `track_stage = 'complete'` |

No new phase enum values. No migration of the `phase` enum. The simplified lifecycle layers on top of existing infrastructure.

## Architecture decisions

### Roles — additive, not replacement

The existing two-tier role model stays untouched:
- `workspace_members.role` (owner/admin/member/guest) — **permissions**
- `profiles.role` (pm/designer/developer/lead/admin) — **legacy functional role**, used by 62 call sites across actions, AI prompts, sidebar visibility

A new table is added for GTM:

```sql
CREATE TABLE user_functional_tags (
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tag text NOT NULL CHECK (tag IN ('pm', 'design_head', 'lead_designer', 'designer', 'developer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id, tag)
);
```

A user can hold multiple tags per workspace (e.g., both `design_head` and `designer`). Tags drive **new GTM feature routing only**:
- `pm` tag → sees intake form, marks impact
- `design_head` tag → sees unassigned queue, can assign requests
- `designer`, `lead_designer` tags → can be assigned, mark done
- `developer` tag → reserved for future dev-handoff features

Existing features continue to read `profiles.role` unchanged. The two role systems coexist permanently unless a future arc explicitly unifies them — that unification is **out of scope** for GTM and not currently planned.

**RLS:** new table inherits the workspace-scoped read pattern from `workspace_members` (read your own workspace's rows).

### Phases — preserved

No changes to `requests.phase`, `requests.predesign_stage`, `requests.design_stage`, `requests.kanban_state`, or `requests.track_stage`. The new GTM lifecycle reads and writes these existing columns. When the full product ships later, the design-stage UI re-activates against the same schema.

### Schema additions (additive only)

```sql
ALTER TABLE requests
  ADD COLUMN go_live_date timestamptz,
  ADD COLUMN impact_due_date timestamptz,
  ADD COLUMN launched_at timestamptz;
```

All nullable. Existing rows unaffected. No data migration needed.

### Design-stage UI removal (preserved in repo)

Files modified:
- `components/shell/detail-dock.tsx` — replace `<DesignPhasePanel>` render block (around line 278) with a simplified "In progress — mark as done?" UI for `phase === 'design'`
- `components/shell/sidebar.tsx` — remove design-stage nav items
- `app/(dashboard)/dashboard/teams/[slug]/prove/page.tsx` — remove from nav (page can remain accessible by direct URL during GTM)

Files preserved (unimported but not deleted):
- `components/requests/design-phase-panel.tsx`
- `components/requests/sense-panel.tsx`
- `components/requests/frame-panel.tsx`
- `components/requests/converge-panel.tsx`
- `components/requests/prove-gate.tsx`
- `components/requests/prove-first-time-modal.tsx`
- `components/iterations/iteration-card.tsx`

E2e tests affected: 2-4 tests that walk through design stages. Each gets either:
- Skipped with `test.skip()` and a comment pointing to this spec, OR
- Updated to test the simplified flow if it covers a still-relevant code path

### In-app notifications

The existing `notifications` table is used. New notification types added:
- `request_assigned` — fired when Design Head assigns a designer
- `go_live_approaching` — fired 3 days and 1 day before `go_live_date`
- `impact_due_approaching` — fired 3 days and 1 day before `impact_due_date`
- `impact_overdue` — fired daily after `impact_due_date` passes without `impact_actual` being set

A new cron job (`app/api/cron/nudge-dates/route.ts`) runs daily, scans for upcoming/overdue dates, and inserts notification rows. The existing notification bell UI surfaces them. No emails are sent for these notification types.

### Impact delay counter

Calculated derived field, not stored:

```ts
function impactDelayDays(request: Request): number | null {
  if (!request.impact_due_date || request.impact_actual) return null;
  const now = Date.now();
  const due = new Date(request.impact_due_date).getTime();
  return Math.max(0, Math.floor((now - due) / (1000 * 60 * 60 * 24)));
}
```

Displayed in three places:
1. On the request card/row as a red badge: "Impact delayed by 5 days"
2. On the PM's profile page: aggregate "Average impact delay: 3.2 days"
3. In the request detail view header

Visible to the whole workspace. This is intentional accountability for PMs (not surveillance — PMs are the accountable role for impact). Designer-facing surveillance bans in CLAUDE.md still apply unchanged.

### Intake form changes

Existing intake form gets two new fields:
- **Go-live date** (date picker, optional but encouraged): "When do you expect this to ship?"
- **Impact date** (date picker, optional): "When do you expect to have impact data?"

The AI classification flow (problem_framed / solution_specific / hybrid) is preserved unchanged. This is Lane's core differentiator.

## Deploy blockers (must do)

- Provision `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in Vercel production (issue #47)
- Verify `NEXT_PUBLIC_APP_URL` set correctly in Vercel production (issue #44)
- Clean 16 demo/test/QA profiles from production database (parking lot 2026-05-14 bullet h)
- Verify `ANTHROPIC_API_KEY` works in production (resolves #38 if rotation clears the 401)

## What we skip for GTM

- All design stages (UI removed, code preserved)
- Email notifications for the new flow (in-app only)
- Figma sync, iteration management
- Ideas board, voting, AI validation
- Weekly digest, morning briefing crons
- PM calibration scoring (raw delay counter is enough)
- RLS Architectural Cleanup Arc
- Path P (Supabase Management API project-level migration)
- ~200 non-blocker parking lot items

## Effort estimate

| Work item | Hours |
|---|---|
| `user_functional_tags` table + migration + tag picker in onboarding | 3-4 |
| `go_live_date` + `impact_due_date` + `launched_at` schema additions | 1 |
| Intake form: add date pickers, wire to new fields | 2 |
| Simplified request lifecycle UI (assign panel, mark done, mark launched, mark impact) | 4-5 |
| Impact delay counter (calculation + badge + PM profile display) | 2-3 |
| In-app notification cron + UI bell/panel for date approaching/overdue | 4-5 |
| Design-stage UI removal from main flow + e2e test updates | 2-3 |
| Sidebar simplification (remove design-stage nav items) | 1 |
| Deploy blockers (UPSTASH env vars verify, data hygiene cleanup) | 1-2 |
| Smoke testing end-to-end on Lane Dev | 2-3 |
| **Total** | **22-29** |

At 15h/week sustainable pace, plan for **4-5 weeks** to launch. Buffer included for the inevitable surprises in a 245-test codebase.

## Pricing and beta strategy

- **Free during beta** (4-8 weeks from launch)
- **Explicit communication** at signup: "Free during beta. We'll give you 30 days notice before pricing starts and you'll get a founder discount when it does."
- **No billing infrastructure** built for v1 — defer Stripe integration until first paying customer
- **Pricing model TBD** — to be informed by what early users say they'd pay for. Linear's $8/user/month with free tier under 10 users is a reasonable reference point.

## Success criteria

The launch is successful if, within 4 weeks of being live:
1. At least 3 workspaces have created 5+ real requests through the intake gate
2. At least 1 PM has gone end-to-end (request → assign → done → launch → impact marked)
3. At least 1 piece of qualitative feedback indicates the intake gate changed PM behavior (PMs noticing they wrote solution-specific requests and reframing)

Failure to hit these triggers a re-scope before adding more features. We don't ship Sense/Frame/Diverge/Converge/Prove until the intake gate has validated the core thesis.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Removing design-stage UI breaks more code than expected | Tests run after each removal step; if more than 4 e2e tests break, stop and reassess |
| Two role systems (`profiles.role` + `user_functional_tags`) creates confusion | Document clearly in CLAUDE.md; treat `user_functional_tags` as the GTM-only source of truth for new features |
| Impact delay counter feels punitive to PMs | Make copy supportive ("Impact data is overdue") not punishing ("PM is X days late"); make it easy to extend `impact_due_date` |
| Deploy blockers slip past launch | Verify all 4 deploy blockers as the first step of the implementation plan, not the last |
| Production schema drift (issue #64) hits the new schema additions | Use `IF NOT EXISTS` patterns on ALTER TABLE; apply additive migrations via Supabase Studio after verifying production state |

## Open questions

None. All architectural decisions locked during the 2026-05-26 brainstorming session.

## References

- CLAUDE.md Part 1-5 — original 4-phase model the GTM lifecycle maps onto
- CLAUDE.md Part 7 — Role-based visibility table (preserved; not changed by tags)
- CLAUDE.md Part 19 — Infra gotchas (deploy blocker context)
- `docs/ROADMAP.md` parking lot — full list of skipped items
- GitHub issues #47, #44, #38, #64, #78 — deploy blockers and known production drift

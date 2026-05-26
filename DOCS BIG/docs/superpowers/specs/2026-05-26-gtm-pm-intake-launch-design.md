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
- Soft "submit anyway with justification" escape from the intake gate (removed — see AI intake gate section)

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

### AI intake gate — mandatory, hard block + admin override

AI classification runs on **every** request submission. There is no PM-side bypass. The current CLAUDE.md Part 2 spec is amended:

- `problem_framed` → passes the gate, normal triage flow
- `hybrid` → passes the gate after PM accepts/edits the AI-extracted problem statement (the solution portion gets logged separately as context)
- `solution_specific` → **hard-blocked from submission**. PM sees the reframe prompt with the AI's extracted problem (if any) and three actions:
  - **Accept AI rewrite** — replace the description with the AI's reframed version, submit
  - **Edit and resubmit** — rewrite the description manually, AI re-runs on submit
  - **Request admin override** — sends a workspace notification to admins; original description is preserved

The original "Submit anyway with justification" option from CLAUDE.md Part 2 is **removed**. Justification escape valves erode in soft forcing functions; this product's thesis depends on the gate holding.

**Admin override flow:**
- Any workspace admin (workspace_members.role IN ('owner', 'admin')) can view pending override requests in a new sidebar section
- Admin clicks "Approve override," writes a brief reason (required, free text), and the request is submitted with `gate_overridden_by` and `gate_override_reason` fields populated
- The request card displays a visible "Admin override" pill so the workspace sees which requests bypassed the gate
- Audit log entry: `request.gate_overridden` with actor_user_id, target request, reason
- In single-user workspaces (PM is also the admin), the PM can self-approve — but the audit trail and visible pill still appear. This is by design; early users explicitly choose to bypass and we see it in the data.

**Schema additions** (folded into the same migration as `go_live_date` etc):
```sql
ALTER TABLE requests
  ADD COLUMN gate_overridden_by uuid REFERENCES profiles(id),
  ADD COLUMN gate_override_reason text,
  ADD COLUMN gate_override_at timestamptz;

CREATE TABLE gate_override_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requester_user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  original_title text NOT NULL,
  original_description text NOT NULL,
  ai_extracted_problem text,
  ai_classification text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES profiles(id),
  resolution text CHECK (resolution IN ('approved', 'denied', 'withdrawn'))
);
```

**Success metric for the thesis:**
Override rate per workspace tracked in admin analytics. Target: <10% of submissions require override. >30% override rate signals the AI classifier is over-blocking OR PMs aren't internalizing problem-framing — both require reassessment of either the prompt or the product positioning.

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
| `go_live_date` + `impact_due_date` + `launched_at` + gate-override schema additions | 1-2 |
| Intake form: add date pickers, wire to new fields | 2 |
| Hard-block gate UI (remove "submit anyway", add reframe flow + "request override") | 2-3 |
| Admin override flow (sidebar section, approve/deny UI, audit log, visible pill) | 3-4 |
| Simplified request lifecycle UI (assign panel, mark done, mark launched, mark impact) | 4-5 |
| Impact delay counter (calculation + badge + PM profile display) | 2-3 |
| In-app notification cron + UI bell/panel for date approaching/overdue | 4-5 |
| Design-stage UI removal from main flow + e2e test updates | 2-3 |
| Sidebar simplification (remove design-stage nav items) | 1 |
| Deploy blockers (UPSTASH env vars verify, data hygiene cleanup) | 1-2 |
| Smoke testing end-to-end on Lane Dev | 2-3 |
| **Total** | **27-37** |

At 15h/week sustainable pace, plan for **5-6 weeks** to launch. Buffer included for the inevitable surprises in a 245-test codebase.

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
4. **Override rate stays under 30%** across active workspaces (above 30% signals the gate is over-blocking OR PMs aren't internalizing problem-framing — both require reassessment)

Failure to hit these triggers a re-scope before adding more features. We don't ship Sense/Frame/Diverge/Converge/Prove until the intake gate has validated the core thesis.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Removing design-stage UI breaks more code than expected | Tests run after each removal step; if more than 4 e2e tests break, stop and reassess |
| Two role systems (`profiles.role` + `user_functional_tags`) creates confusion | Document clearly in CLAUDE.md; treat `user_functional_tags` as the GTM-only source of truth for new features |
| Impact delay counter feels punitive to PMs | Make copy supportive ("Impact data is overdue") not punishing ("PM is X days late"); make it easy to extend `impact_due_date` |
| Deploy blockers slip past launch | Verify all 4 deploy blockers as the first step of the implementation plan, not the last |
| Production schema drift (issue #64) hits the new schema additions | Use `IF NOT EXISTS` patterns on ALTER TABLE; apply additive migrations via Supabase Studio after verifying production state |
| AI false-positive blocks legitimate problem-framed requests, PM rage-quits | Admin override flow is the escape valve. Monitor override rate weekly; if false-positive complaints cluster, tune the classifier prompt before relaxing the gate. Position 3 → Position 2 downgrade is a 30-min code change if needed. |
| Single-user workspaces self-approve their own overrides, eroding the audit trail's value | Visible "Admin override" pill on the request still appears. Override rate by workspace still tracked. Early-user behavior is observable even when they're bypassing themselves — that data is the point. |
| Admin override request notifications get ignored, PM blocked indefinitely | Surface pending override requests prominently in admin's sidebar with badge count. If override request sits >24h unaddressed, send the admin an in-app reminder. Email escalation deferred to post-GTM. |

## Open questions

None. All architectural decisions locked during the 2026-05-26 brainstorming session.

## References

- CLAUDE.md Part 1-5 — original 4-phase model the GTM lifecycle maps onto
- CLAUDE.md Part 7 — Role-based visibility table (preserved; not changed by tags)
- CLAUDE.md Part 19 — Infra gotchas (deploy blocker context)
- `docs/ROADMAP.md` parking lot — full list of skipped items
- GitHub issues #47, #44, #38, #64, #78 — deploy blockers and known production drift

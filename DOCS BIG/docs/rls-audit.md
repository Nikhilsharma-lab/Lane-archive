# Lane — RLS Audit

**Date:** April 17, 2026 (original) — **April 29, 2026 (#71 discovered)** — **May 5, 2026 (#71 resolved)**
**Item:** 12 (Week 2)
**Status:** ✅ **#71 RESOLVED** — RLS now fires for user paths. Migration backlog below is real defense-in-depth uplift again. See preamble.

---

## ✅ May 5, 2026 — Preamble: #71 resolved, this audit is actionable again

**TL;DR:** Between 2026-04-29 and 2026-05-05, RLS was decorative across all paths because the connection role had `BYPASSRLS=true` (Postgres `postgres` superuser). PR #94 (`6b4e17a1`) restored proper role-swap via `SET LOCAL ROLE authenticated` inside `withDbSession`. The migration backlog in this doc once again represents real defense-in-depth uplift.

### Timeline

| Date | Event | Implication for this doc |
|---|---|---|
| 2026-04-17 | Audit written assuming RLS was load-bearing | Migration plan was correct in principle |
| 2026-04-29 | Session verification discovered #71 — superuser role bypassing all RLS | Backlog became code-organization-only, not security uplift |
| 2026-05-05 | PR #94 merged — `SET LOCAL ROLE authenticated` restored in `withDbSession` | Backlog is security-relevant again; act on it |

### Post-#94 status

- **RLS now fires correctly for user paths.** `withUserDb` / `withUserSession` from `db/user.ts` both set the `app.current_user_id` GUC AND swap to the `authenticated` role inside the transaction. Policies fire as designed.
- **System paths still bypass RLS by design.** Crons, auth bootstrap, background jobs, and other system-level callers continue to use `import { db } from "@/db"` — these don't carry user context and shouldn't be filtered by RLS.
- **The Tier 1 / Tier 2 route migration backlog below is genuine defense-in-depth.** Each migrated user-facing route gains policy enforcement at the database layer, complementing app-code authorization.

### Coverage table correction

The original audit flagged 11 tables as "RLS-uncovered." The 2026-04-29 verification discovered that **8 of those 11 tables are actually covered by migration 0009** (`cycles`, `stickies`, `published_views`, `initiatives`, `notification_preferences`, `activity_log`, `iterations`, `project_members`). The corrected coverage table is inlined below in section "Tables potentially missing RLS — checked April 29, 2026."

### Outstanding gaps (not closed by #94)

| Tracking issue | Scope |
|---|---|
| **#95** (P0) | 3 tables with no RLS at all: `notifications` (high — user-private content), `workspace_members` (high — membership enumeration), `stream_guests` (medium — invite mappings). Pattern: `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` + policies mirroring app-code authorization. |
| **#96** | Lockdown documentation comments on `audit_log` and `waitlist_approvals` (both have RLS enabled with zero policies + `REVOKE UPDATE/DELETE` — intentional service-role-only lockdown, but no SQL comment confirming intent). |
| **#42** | Migrate user-facing `@/db` callers to `withUserDb`/`withUserSession`. 28 files identified below. Lint rule currently at `warn`; flip to `error` after migration completes. |

### How to read this doc going forward

1. Skip to **"Coverage check — corrected"** for the actual table-level policy state as of 2026-04-29.
2. Use **"Route inventory — 28 files on system role"** as the migration backlog for #42.
3. Treat the original "Tier 1 / Tier 2" prioritization as still correct — write paths first, read paths next.

---

## Context

RLS is already enabled on ~20 tables with ~40 policies defined across migrations `0005_brisk_canary.sql` and `0006_alert_rls_tighten.sql`. Policies use a helper function layer (`current_app_user_id()`, `current_app_org_id()`, etc.) whose GUCs are set by `withUserDb` / `withUserSession` from `db/user.ts`.

As of April 19, 2026 (PR #44, lint guardrail), **44 files** reference `@/db` (system role, bypasses all RLS) — 16 more than the original 28 counted in this audit, reflecting drift. Breakdown:

- **5** are docs/plan Markdown files in `docs/` — reference-only, not linted.
- **11** are legitimate system callers (crons, background AI jobs, analytics, digest, figma-sync, onboarding bootstrap, published-view public route) and are allowlisted in `.eslintrc.json`.
- **28** are user-facing `.ts`/`.tsx` files (settings pages, dashboard pages, server actions, nav queries, `/api/nav`, and similar) that should migrate to `withUserDb` / `withUserSession`. Each shows up as an ESLint warning after this PR.

A `no-restricted-imports` ESLint rule now warns on any new `@/db` import outside the allowlist. The rule is intentionally at `warn` level (not `error`) so CI stays green while the 28-file migration backlog is worked down. Migration and rule-upgrade (warn → error) tracked in **Issue #42**. Automated inventory script tracked in **Issue #43**.

---

## Architecture summary

### The two DB paths

| Path | Import | RLS enforced | Use when |
|---|---|---|---|
| System role | `import { db } from "@/db"` | No — bypasses all policies | Crons, auth bootstrap, system-level ops with no user context |
| User session | `withUserDb(userId, fn)` or `withUserSession(userId, fn)` | Yes — GUCs set, policies active | Any route with a known `auth.uid()` operating on user/org-scoped data |

### Helper functions (defined in migration 0005)

| Function | Returns | Used in policies for |
|---|---|---|
| `current_app_user_id()` | Session user ID from GUC | Owner checks, recipient checks |
| `current_app_org_id()` | Session org ID from GUC | Org membership scoping |
| `current_app_role()` | User role from GUC | Privileged-only mutations |
| `is_current_org_member(org_id)` | Boolean | Most table policies |
| `is_current_org_privileged()` | Boolean (lead/admin) | Figma connections, invites, idea validations, weekly digest mutations |
| `can_access_request(request_id)` | Boolean (org + guest check) | All request-child tables |
| `can_access_idea(idea_id)` | Boolean (org check) | Idea-child tables |

### `withUserDb` vs `withUserSession`

| Helper | Scope | Best for |
|---|---|---|
| `withUserDb(userId, fn)` | Transaction-wrapped, short-lived | Pure DB operations — page data fetches, simple mutations |
| `withUserSession(userId, fn)` | Session-level, longer-lived | Routes that also call external APIs (Anthropic, Figma, Resend) |

**Decision rule:** If the route calls any external API (AI triage, Figma sync, email), use `withUserSession`. Otherwise, `withUserDb`.

---

## Route inventory — 28 files on system role

### Classification key

- **MIGRATE** — should use RLS-aware helpers. User context is available and data is org-scoped.
- **KEEP** — legitimate system-role usage. No user context, or pre-auth bootstrap.
- **AMBIGUOUS** — needs further investigation before deciding.

### Dashboard pages (13 files)

| # | File | Classification | Reason | Helper |
|---|---|---|---|---|
| 1 | `app/(dashboard)/layout.tsx` | KEEP | Layout shell — runs before full auth context is available. Fetches nav structure, workspace metadata. Pre-auth bootstrap. | — |
| 2 | `app/(dashboard)/dashboard/page.tsx` | MIGRATE | Dashboard home. User is authenticated. Fetches org-scoped request counts, team data. | `withUserDb` |
| 3 | `app/(dashboard)/dashboard/radar/page.tsx` | MIGRATE | Design Radar. Authenticated, org-scoped. Read-only. | `withUserDb` |
| 4 | `app/(dashboard)/dashboard/inbox/page.tsx` | MIGRATE | Notification inbox. Authenticated, user-scoped. | `withUserDb` |
| 5 | `app/(dashboard)/dashboard/ideas/page.tsx` | MIGRATE | Ideas board. Authenticated, org-scoped. | `withUserDb` |
| 6 | `app/(dashboard)/dashboard/my-requests/page.tsx` | MIGRATE | My requests (just shipped). Authenticated, user-scoped. | `withUserDb` |
| 7 | `app/(dashboard)/dashboard/requests/page.tsx` | MIGRATE | All requests. Authenticated, org-scoped. | `withUserDb` |
| 8 | `app/(dashboard)/dashboard/initiatives/page.tsx` | MIGRATE | Initiatives list. Authenticated, org-scoped. | `withUserDb` |
| 9 | `app/(dashboard)/dashboard/initiatives/[id]/page.tsx` | MIGRATE | Initiative detail. Authenticated, org-scoped. | `withUserDb` |
| 10 | `app/views/[id]/page.tsx` | AMBIGUOUS | Published view — may be public/shared. Needs investigation: does it require auth? If public, keep on system role with explicit scoping. If auth-gated, migrate. | TBD |

### Settings pages (7 files)

| # | File | Classification | Reason | Helper |
|---|---|---|---|---|
| 11 | `app/(settings)/settings/layout.tsx` | KEEP | Settings layout shell — same bootstrap pattern as dashboard layout. | — |
| 12 | `app/(settings)/settings/account/page.tsx` | MIGRATE | User's own account. Authenticated, user-scoped. | `withUserDb` |
| 13 | `app/(settings)/settings/members/page.tsx` | MIGRATE | Org members list. Authenticated, org-scoped, admin-gated. | `withUserDb` |
| 14 | `app/(settings)/settings/workspace/page.tsx` | MIGRATE | Workspace settings. Authenticated, org-scoped, admin-gated. | `withUserDb` |
| 15 | `app/(settings)/settings/projects/page.tsx` | MIGRATE | Projects/teams list. Authenticated, org-scoped. | `withUserDb` |
| 16 | `app/(settings)/settings/integrations/page.tsx` | MIGRATE | Figma integration settings. Authenticated, org-scoped. | `withUserDb` |
| 17 | `app/(settings)/settings/plan/page.tsx` | MIGRATE | Billing/plan. Authenticated, org-scoped, admin-gated. | `withUserDb` |
| 18 | `app/(settings)/settings/danger/page.tsx` | MIGRATE | Danger zone (delete workspace). Authenticated, admin-only. | `withUserDb` |

### API / cron routes (5 files)

| # | File | Classification | Reason | Helper |
|---|---|---|---|---|
| 19 | `app/api/cron/alerts/route.ts` | KEEP | Cron job — no user session. System-level alert detection across all orgs. | — |
| 20 | `app/api/cron/resurface/route.ts` | KEEP | Cron job — resurfaces deferred requests. System-level, cross-org. | — |
| 21 | `app/api/cron/morning-briefing/route.ts` | KEEP | Cron job — generates briefings for all users. System-level. | — |
| 22 | `app/api/nav/route.ts` | KEEP | Nav data endpoint — called by the layout shell. Same bootstrap pattern as the layout. Investigate later whether this can migrate once layout migrates. | — |
| 23 | `app/api/insights/digest/generate/route.ts` | KEEP | Digest generation — cron-adjacent, processes all orgs. | — |

### Lib files (5 files)

| # | File | Classification | Reason | Helper |
|---|---|---|---|---|
| 24 | `lib/alerts/detect.ts` | KEEP | Called by cron/alerts. System-level, no user context. | — |
| 25 | `lib/digest.ts` | KEEP | Called by digest generation. System-level. | — |
| 26 | `lib/queries/nav.ts` | KEEP | Called by /api/nav and layout. Bootstrap-level. | — |
| 27 | `lib/figma/sync.ts` | AMBIGUOUS | Could be called from user-initiated Figma sync (should be RLS-aware) or from a system process. Trace callers before deciding. | TBD |
| 28 | `lib/ai/morning-briefing.ts` | KEEP | Called by cron/morning-briefing. System-level. | — |

### Summary

| Classification | Count | Files |
|---|---|---|
| **MIGRATE** | 17 | #2-9, #12-18, #6 |
| **KEEP** | 9 | #1, #11, #19-23, #24-26, #28 |
| **AMBIGUOUS** | 2 | #10 (published views), #27 (figma sync) |

---

## Migration tiers

### Tier 1 — Migrate first (write paths + sensitive data)

These routes handle mutations or display sensitive org data. Highest risk if authorization is wrong.

| Priority | File | Risk reason |
|---|---|---|
| P1 | `settings/members/page.tsx` | Shows all org members. Admin-gated but no DB-level enforcement. |
| P2 | `settings/workspace/page.tsx` | Workspace configuration. Admin-gated. |
| P3 | `settings/danger/page.tsx` | Delete workspace. Admin-only. |
| P4 | `settings/plan/page.tsx` | Billing data. Admin-gated. |
| P5 | `settings/integrations/page.tsx` | Figma tokens (encrypted, but still org-scoped). |

### Tier 2 — Migrate next (read-only but org-scoped)

These display org data. Lower risk (behind auth middleware) but should be RLS-enforced for defense-in-depth.

| Priority | File |
|---|---|
| P6 | `dashboard/page.tsx` |
| P7 | `dashboard/requests/page.tsx` |
| P8 | `dashboard/my-requests/page.tsx` |
| P9 | `dashboard/ideas/page.tsx` |
| P10 | `dashboard/radar/page.tsx` |
| P11 | `dashboard/inbox/page.tsx` |
| P12 | `dashboard/initiatives/page.tsx` |
| P13 | `dashboard/initiatives/[id]/page.tsx` |
| P14 | `settings/account/page.tsx` |
| P15 | `settings/projects/page.tsx` |

### Tier 3 — Resolve ambiguity, then decide

| File | Investigation needed |
|---|---|
| `app/views/[id]/page.tsx` | Does it require auth? If public, keep on system role with explicit ID-based scoping. If auth-gated, migrate. |
| `lib/figma/sync.ts` | Trace callers. If only called from user-initiated routes, it should receive a user-scoped DB handle from the caller rather than importing its own. |

---

## Policy gap check

### New columns shipped in Week 1

| Column | Table | Covered by existing policy? |
|---|---|---|
| `ai_flagged` | requests | Yes — `requests_org_access` covers all columns via `FOR ALL` on the row |
| `ai_classifier_result` | requests | Yes — same policy |
| `ai_extracted_problem` | requests | Yes — same policy |
| `ai_extracted_solution` | requests | Yes — same policy |
| `intake_justification` | requests | Yes — already existed, same policy |
| `designer_owner_id` | requests | Yes — same policy |

All new columns are on the `requests` table, which has a `FOR ALL` policy checking `is_current_org_member(org_id)`. Column-level changes don't require new policies. No gaps.

### Tables potentially missing RLS — checked April 29, 2026

The 11 tables originally flagged here were verified by `grep -nE "ALTER TABLE.*<tbl>.*ENABLE ROW LEVEL SECURITY|CREATE POLICY .* ON (public\.)?<tbl>"` across `db/migrations/*.sql` and `supabase/migrations/*.sql`. Coverage is better than the original audit assumed:

| Table | RLS | Policy | Source | Status |
|---|---|---|---|---|
| `cycles` | ✅ | ✅ `cycles_org_access` | 0009 | Covered |
| `stickies` | ✅ | ✅ `stickies_org_access` | 0009 | Covered |
| `published_views` | ✅ | ✅ `published_views_org_access` | 0009 | Covered |
| `initiatives` | ✅ | ✅ `initiatives_org_access` | 0009 | Covered |
| `notification_preferences` | ✅ | ✅ `notification_preferences_self_access` | 0009 | Covered |
| `activity_log` | ✅ | ✅ `activity_log_request_access` | 0009 | Covered |
| `iterations` | ✅ | ✅ `iterations_request_access` | 0009 | Covered |
| `project_members` | ✅ | ✅ `project_members_project_org_access` | 0009 | Covered |
| `notifications` | ❌ | ❌ | — | **Gap (high — recipient_id user-private)** |
| `workspace_members` | ❌ | ❌ | — | **Gap (high — workspace membership)** |
| `stream_guests` | ❌ | ❌ | — | **Gap (medium — invite mappings)** |

Two additional tables (added in 0011) have RLS enabled with **zero policies + REVOKE UPDATE/DELETE**, indicating intentional service-role-only lockdown but no comment confirming intent:

| Table | Status |
|---|---|
| `audit_log` | Locked (intentional, undocumented — add comment or `USING (false)` policy) |
| `waitlist_approvals` | Locked (intentional, undocumented — same) |

Plus a meta-finding worth noting: `requests` has **4 stacked SELECT policies that OR together** — `requests_org_access` (0005) + `members_see_team_streams` + `admins_see_all` + `guests_see_invited_streams` (`supabase/migrations/20260412_nav_schema.sql`). Probably intentional (different roles, different paths) but the most complex policy stack in the codebase and worth pinning with a pg-tap test.

**Recommended action (blocked on #71):** After #71's role-model fix lands, ship a single migration that adds policies for the 3 gaps and lockdown comments for the 2 intentionally-locked tables, plus pg-tap tests covering all 5 + the `requests` 4-policy stack.

---

## Migration plan

### Execution approach

Each file migration follows the same mechanical pattern:

1. Replace `import { db } from "@/db"` with the appropriate helper import
2. Wrap the data-fetching logic in `withUserDb(user.id, async (db) => { ... })`
3. Remove manual org-scoping (`WHERE org_id = profile.orgId`) — RLS handles it now
4. Run `npx tsc --noEmit`
5. Test the page/route manually

### Estimated effort

| Scope | Files | Effort | Notes |
|---|---|---|---|
| Tier 1 (settings, write paths) | 5 files | ~2 hours | Higher risk, needs careful testing |
| Tier 2 (dashboard, read-only) | 10 files | ~3 hours | Mechanical, lower risk |
| Tier 3 (ambiguous) | 2 files | ~1 hour | Investigation + decision + possible migration |
| Policy gap check | ~11 tables | ~30 min | Grep + classify + write missing policies if any |
| Documentation cleanup | — | ~30 min | Update db/client.ts comment (28 not 52), close GH #19 |
| **Total** | 17-19 files | **~7 hours** | Across 2 sessions |

### Recommended session split

**Session 1 (~4 hours):** Tier 1 (5 settings files) + policy gap check + documentation. This closes the highest-risk routes and produces the doc. Matches Item 12's original 4-hour budget.

**Session 2 (~3 hours):** Tier 2 (10 dashboard files) + Tier 3 (2 ambiguous files). Can be slotted into Week 3 or 4 slack.

---

## Roadmap updates needed

1. **Item 12 description:** Update from "Write CREATE POLICY SQL statements" to "Migrate 17 routes from system role to RLS-aware helpers. Policy gap check on ~11 tables."
2. **New parking lot item:** "Session 2 of RLS migration — Tier 2 dashboard pages + Tier 3 ambiguous files (~3 hours)"
3. **db/client.ts comment:** Update "~52 routes" to "~28 routes (as of April 17 audit)" after migration work begins.
4. **GitHub issue #19:** Reference this audit doc. Close once all tiers are migrated.

---

## Appendix: Policy patterns reference

For use when writing any new policies during the gap check.

### Pattern A: Org-scoped table with direct `org_id`

```sql
CREATE POLICY "tablename_org_access" ON public.tablename
  FOR ALL USING (public.is_current_org_member(org_id));
```

### Pattern B: Child table scoped via parent request

```sql
CREATE POLICY "tablename_request_access" ON public.tablename
  FOR ALL USING (public.can_access_request(request_id));
```

### Pattern C: Split operations (different rules for read vs write)

```sql
CREATE POLICY "tablename_select" ON public.tablename
  FOR SELECT USING (public.is_current_org_member(org_id));

CREATE POLICY "tablename_mutate" ON public.tablename
  FOR ALL USING (
    public.is_current_org_member(org_id)
    AND public.is_current_org_privileged()
  );
```

### Pattern D: Owner-scoped (user sees only their own rows within org)

```sql
CREATE POLICY "tablename_owner" ON public.tablename
  FOR ALL USING (
    public.is_current_org_member(org_id)
    AND user_id = public.current_app_user_id()
  );
```

---

## Automated inventory

<!-- db-access-inventory:start -->
_Generated by `npm run db:access-inventory`. Do not edit by hand — re-run with `--write` to refresh._

**Totals**

| Category | Count |
|---|---|
| System (allowlisted) | 12 |
| System (needs migration) | 32 |
| User-scoped (`@/db/user`) | 53 |
| **Total callers** | **97** |

### System callers — needs migration to `withUserDb` / `withUserSession`

| # | File |
|---|---|
| 1 | `app/(dashboard)/dashboard/ideas/page.tsx` |
| 2 | `app/(dashboard)/dashboard/inbox/page.tsx` |
| 3 | `app/(dashboard)/dashboard/initiatives/[id]/page.tsx` |
| 4 | `app/(dashboard)/dashboard/initiatives/page.tsx` |
| 5 | `app/(dashboard)/dashboard/page.tsx` |
| 6 | `app/(dashboard)/dashboard/radar/page.tsx` |
| 7 | `app/(dashboard)/dashboard/requests/page.tsx` |
| 8 | `app/(dashboard)/dashboard/submitted/page.tsx` |
| 9 | `app/(dashboard)/dashboard/teams/[slug]/active-requests/page.tsx` |
| 10 | `app/(dashboard)/dashboard/teams/[slug]/commitments/page.tsx` |
| 11 | `app/(onboarding)/onboarding/page.tsx` |
| 12 | `app/(settings)/settings/account/page.tsx` |
| 13 | `app/(settings)/settings/danger/page.tsx` |
| 14 | `app/(settings)/settings/integrations/page.tsx` |
| 15 | `app/(settings)/settings/layout.tsx` |
| 16 | `app/(settings)/settings/members/page.tsx` |
| 17 | `app/(settings)/settings/plan/page.tsx` |
| 18 | `app/(settings)/settings/projects/page.tsx` |
| 19 | `app/(settings)/settings/workspace/page.tsx` |
| 20 | `app/actions/activity-log.ts` |
| 21 | `app/actions/auth.ts` |
| 22 | `app/actions/clear-sample-team.ts` |
| 23 | `app/actions/get-seen-hints.ts` |
| 24 | `app/actions/mark-hint-seen.ts` |
| 25 | `app/actions/onboarding.ts` |
| 26 | `app/actions/published-views.ts` |
| 27 | `app/actions/seed-sample-team.ts` |
| 28 | `app/api/nav/route.ts` |
| 29 | `lib/bootstrap-access.ts` |
| 30 | `lib/queries/nav.ts` |
| 31 | `test/integration/auth.test.ts` |
| 32 | `test/integration/invites.test.ts` |

### System callers — allowlisted (legitimate system paths)

| # | File |
|---|---|
| 1 | `app/api/cron/alerts/route.ts` |
| 2 | `app/api/cron/morning-briefing/route.ts` |
| 3 | `app/api/cron/resurface/route.ts` |
| 4 | `app/api/cron/weekly-digest/route.ts` |
| 5 | `app/views/[id]/page.tsx` |
| 6 | `lib/ai/morning-briefing.ts` |
| 7 | `lib/alerts/detect.ts` |
| 8 | `lib/analytics/track.ts` |
| 9 | `lib/dashboard/shell-data.ts` |
| 10 | `lib/digest.ts` |
| 11 | `lib/figma/sync.ts` |
| 12 | `lib/onboarding/detect-persona.ts` |

### User-scoped callers

| # | File |
|---|---|
| 1 | `app/(dashboard)/dashboard/my-requests/page.tsx` |
| 2 | `app/actions/cycles.ts` |
| 3 | `app/actions/decision-log.ts` |
| 4 | `app/actions/design-stages.ts` |
| 5 | `app/actions/initiatives.ts` |
| 6 | `app/actions/iterations.ts` |
| 7 | `app/actions/notification-preferences.ts` |
| 8 | `app/actions/projects.ts` |
| 9 | `app/actions/requests.ts` |
| 10 | `app/actions/settings.ts` |
| 11 | `app/actions/stickies.ts` |
| 12 | `app/api/digest/route.ts` |
| 13 | `app/api/figma/oauth/callback/route.ts` |
| 14 | `app/api/figma/oauth/connect/route.ts` |
| 15 | `app/api/figma/oauth/disconnect/route.ts` |
| 16 | `app/api/ideas/[id]/validate/route.ts` |
| 17 | `app/api/ideas/[id]/vote/route.ts` |
| 18 | `app/api/ideas/route.ts` |
| 19 | `app/api/insights/design-roi/route.ts` |
| 20 | `app/api/morning-briefing/route.ts` |
| 21 | `app/api/notifications/route.ts` |
| 22 | `app/api/pm/calibration/route.ts` |
| 23 | `app/api/pm/prior-calibrations/route.ts` |
| 24 | `app/api/requests/[id]/activity/route.ts` |
| 25 | `app/api/requests/[id]/advance-phase/route.ts` |
| 26 | `app/api/requests/[id]/assign-recommend/route.ts` |
| 27 | `app/api/requests/[id]/assign/route.ts` |
| 28 | `app/api/requests/[id]/comment/route.ts` |
| 29 | `app/api/requests/[id]/context-brief/route.ts` |
| 30 | `app/api/requests/[id]/enriched/route.ts` |
| 31 | `app/api/requests/[id]/figma-updates/[updateId]/review/route.ts` |
| 32 | `app/api/requests/[id]/figma-updates/route.ts` |
| 33 | `app/api/requests/[id]/handoff-brief/route.ts` |
| 34 | `app/api/requests/[id]/handoff-checklist/route.ts` |
| 35 | `app/api/requests/[id]/impact-record/route.ts` |
| 36 | `app/api/requests/[id]/impact-retrospective/route.ts` |
| 37 | `app/api/requests/[id]/iteration-summary/route.ts` |
| 38 | `app/api/requests/[id]/kanban/route.ts` |
| 39 | `app/api/requests/[id]/nudge/route.ts` |
| 40 | `app/api/requests/[id]/prediction-confidence/route.ts` |
| 41 | `app/api/requests/[id]/toggle-blocked/route.ts` |
| 42 | `app/api/requests/[id]/triage/route.ts` |
| 43 | `app/api/requests/[id]/update/route.ts` |
| 44 | `app/api/requests/[id]/validate/route.ts` |
| 45 | `app/api/requests/preflight/route.ts` |
| 46 | `app/api/requests/route.ts` |
| 47 | `app/api/team/[memberId]/manager/route.ts` |
| 48 | `app/api/views/[id]/pin/route.ts` |
| 49 | `app/api/views/route.ts` |
| 50 | `lib/auth-context.ts` |
| 51 | `lib/notifications.ts` |
| 52 | `test/db-user.test.ts` |
| 53 | `test/user-session-url.test.ts` |

<!-- db-access-inventory:end -->

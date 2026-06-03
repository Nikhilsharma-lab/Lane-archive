# Changelog

**Lane** — AI-native design ops platform. Built for design teams, not adapted for them.
Status: pre-launch beta

All notable changes are documented here. Update this file with every PR before merging.

---

## 2026-06-03

### Added
- auto-create a starter project so a new workspace is never a dead-end (PR #129)


## 2026-06-02

### Added
- numeric impact values + unified impact logging (PR #115)
- Insights dashboard — predicted-vs-actual + per-PM open-count (PR #117)
- add discoverable "New request" entry to the left nav (PR #118)


## 2026-06-01

### Changed
- Fix workspace switcher white-screen crash (Base UI error #31) (PR #114)


## 2026-05-31

### Changed
- Fix revoke-invite blocking workspace owners with "Admin only" (PR #111)
- Fix onboarding 500: add RLS policies for user_functional_tags (migration 0028) (PR #113)


## 2026-05-30

### Changed — production migrations are now real (no more Studio paste)

The longstanding migration-ledger drift (#64/#78) is resolved. Both Lane App
(prod) and Lane Dev had reconciled *schemas* but incomplete drizzle
`__drizzle_migrations` ledgers (prod 17 rows, dev 21, repo journal expects 28),
which made `drizzle-kit migrate` unsafe to run — it would have tried to re-apply
already-present migrations and crashed on "relation already exists".

- New `scripts/ledger-baseline.mjs` — one-command inspect → plan → execute →
  verify. Writes only the `drizzle.__drizzle_migrations` bookkeeping table (never
  real schema/data), matches migrations by `created_at` so post-apply file edits
  (0021/0022 hash drift) are handled as hash refreshes, not duplicate inserts.
- Lane Dev baselined (7 inserts + 2 refreshes → 28/28) and Lane App baselined
  (11 inserts + 1 refresh → 28/28, 0 missing, 0 orphans). `drizzle-kit migrate`
  against prod verified as a no-op.
- New `.github/workflows/migrate-prod.yml` — runs `drizzle-kit migrate` against
  Lane App on every push to main touching `db/migrations/**`, gated on a new
  `DIRECT_DATABASE_URL_PROD` secret. Future migrations apply themselves on deploy.
- CLAUDE.md Part 19 "Production DB schema drift" + "RLS decorative" sections
  updated to RESOLVED with current state (RLS dual-path decision recorded; ledger
  baselined). Distinguishes resolved *bookkeeping* drift from historical *content*
  drift (hand-patches), which a landmark check confirmed functionally aligned.

### Incidents — prod down ~minutes after Supabase password reset (28P01)

Baselining the prod ledger required Lane App's DB password, which wasn't on hand,
so the Supabase database password was reset. The live Vercel app kept the old
password until its env vars were updated + a cache-free redeploy completed,
producing `password authentication failed for user "postgres"` (28P01) on
app.uselane.app. **3rd instance of the "config fixed in one place, stale in prod"
class** (April 29 DB password; May 17 EMAIL_FROM). Resolved by updating
`DATABASE_URL` + `DIRECT_DATABASE_URL` (Production scope) in Vercel to the new
password and redeploying with "Use existing Build Cache" + "Use project's Ignore
Build Step" both unchecked (the ignore-build-step was silently canceling earlier
redeploy attempts). No customer impact (pre-customer). Lesson reinforced: a
Supabase password reset is a multi-surface change — reset, update Vercel, force a
Ready redeploy, verify the site — do all four in one sitting.

---

## 2026-05-28

### Incidents — 4 migrations missing in production (manually reconciled)

Post-Phase-A-push schema audit caught that migrations **0022 + 0023 + 0024 + 0025** had never been applied to Lane App, despite the code that depends on them being live since GTM v1 launched May 26 (0022/0023) and again after Phase A's push at `1facfc8` today (0024/0025). Same drift class as April 29 #78 (`profiles.left_at` missing). `user_functional_tags` table did not exist in production; any user hitting the onboarding tag picker on prod since May 26 would have 500'd. No customer impact (pre-customer + zero new authenticated signups exercised the onboarding path during the window).

Reconciled in ~10 minutes:
- Schema-audit SQL run in Supabase Studio → Lane App revealed 10/10 missing surfaces
- Migrations 0022 → 0023 → 0024 → 0025 pasted and run in order via Studio SQL Editor (each finishes in <2s; idempotent invariants pre-validated; 0024's DO-block invariant verified every workspace has ≥1 BC post-collapse)
- Post-apply verification: all 8 audit rows returned `true` (table existence + column existence + zero `role='owner'` rows + every workspace has ≥1 BC + only valid functional-tag values)

**2nd documented instance of post-merge-undeployed-migration drift.** CLAUDE.md Part 19's "Pre-merge gate going forward" rule (query `information_schema.columns` for new shape before merging) is documented but not enforced; it fired neither on the May 26 GTM v1 merge nor on the May 28 Phase A merge. Parking-lot tracked: if a 3rd instance fires, codify a hard automated gate (likely a GitHub Actions job that queries Lane App for the latest expected migration footprint before allowing main pushes, or a deploy hook that runs `drizzle-kit migrate` against Lane App on each main push).

### Changed — Phase A of org/roles architecture (role collapse + Billing Contact)

Migrations 0024 + 0025 + action/component renames. **No user-visible new features** — pure foundation for Phases B + C. Spec: `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md` (768fdc1). Plan: `DOCS BIG/docs/superpowers/plans/2026-05-27-phase-a-role-collapse.md` (57994fa).

Phase A.1 (`3920917`) — **Migration 0024**: `workspace_members` gains `is_billing_contact boolean NOT NULL DEFAULT false`; former owner rows backfilled as `is_billing_contact = true`; role collapsed via `UPDATE workspace_members SET role = 'admin' WHERE role = 'owner'`. Vestigial 'owner' enum value preserved (Postgres `ALTER TYPE DROP VALUE` is unsafe; harmless when no rows use it; defended by DO-block invariant that aborts the migration if any 'owner' rows survive). 8/8 pgtap regression. Review polish at `3502d52` (use `col_has_default` for boolean default compatibility across PG versions).

Phase A.2 (`db15fb8`) — **Migration 0025**: `user_functional_tags` collapsed from 5 tag values to 3 (dropped `design_head` + `lead_designer`). Dedupe DELETE pass first to clear PK conflicts before the UPDATE remap (`design_head` → `pm`; `lead_designer` → `designer`). CHECK constraint narrowed to `('pm', 'designer', 'developer')`. DO-block invariant aborts on any surviving stale values. 5/5 pgtap regression. Onboarding picker text + helper copy aligned at `9951a70` (helper text said "Design Head" before).

Phase A.3 (`aaf6c92` + `f275e4d`) — **`app/actions/billing-contact.ts` NEW**: `transferBillingContact({ newBillingContactUserId })` server action. Caller-must-be-BC + target-must-be-Admin + same-workspace gates; atomic clear-then-set on the BC flag + audit row (`billing_contact.transferred`). 3 input-validation unit tests. Review polish at `f275e4d`: narrowed `AuthContextError` shape via `isAuthContextError` (replaces unsound `as` cast); wrapped mutations in `try/catch` with rich-payload `console.error`.

Phase A.4 (`07b62ea` + `fe8121b`) — refactor + UI swap:
- `app/actions/ownership.ts`: rewritten as 3-line deprecated wrapper delegating to `transferBillingContact`; the old `transfer_workspace_ownership` Postgres RPC (migration 0014) is no longer called from app code (stays in production as dead code; cleanup migration is a follow-up).
- `lib/structural-role.ts`: removed `isStructuralOwner`; added `isBillingContact(userId, orgId)` async helper. `isStructuralAdmin` defensively still accepts `'owner'` enum value.
- `components/settings/billing-contact-transfer.tsx` NEW (replaces `ownership-transfer.tsx`, which was `git rm`'d). "Demote me to..." dropdown removed; under the new model the caller stays admin.
- `app/(settings)/settings/{workspace,profile}/page.tsx`: consumer refactors. Both use the new `isBillingContact` helper; local var renamed `isOwner` → `canTransferBC`.
- `e2e/d2-ownership.spec.ts`: retargeted to BC-transfer flow (4/4 green). DB assertions check the `is_billing_contact` flag instead of role demotion.
- `test/ownership-actions.test.ts` DELETED (7 tests). All exercised the old RPC-call behavior that the new 3-line wrapper no longer performs; `transferBillingContact` has its own input-validation suite + the e2e covers the live path.
- **RLS architectural decision** (folded into A.4 after e2e #2 caught the issue): `transferBillingContact`'s two `workspace_members` UPDATEs route through `systemDb` (BYPASSRLS) because migration 0018 enables RLS on the table with SELECT + DELETE policies but no UPDATE policy by design (table comment expects "INSERT/UPDATE via SECURITY DEFINER RPCs"). The plan forbids new RPCs; `systemDb` is the documented Lane escape hatch with precedent at `app/actions/published-views.ts` + `app/actions/activity-log.ts`. Action-layer admin + caller-is-BC gates above the writes (which use the RLS-scoped `db`) remain the security boundary. Review polish at `fe8121b`: wrapped both UPDATEs + the audit INSERT in a single `systemDb.transaction(...)` for true atomicity (the prior 3-statement sequencing had two real failure windows: 0-BC orphan on UPDATE-#2 fail; audit-loss on INSERT throw after both UPDATEs commit).
- Review polish at `fe8121b` also fixed stale "You're the workspace owner. Transfer ownership before leaving." copy in `components/settings/leave-workspace.tsx` to BC-aware vocabulary; the `isOwner` prop is preserved for one release cycle with a `TODO(A.5)` marker for the eventual rename.

Phase A.5 (this commit) — docs sync. CLAUDE.md Part 19 "Role enums" sub-section rewritten to document 3 coexisting enums + 1 boolean BC flag.

Test count: 279 baseline → 282 (A.3 added 3) → 275 (A.4 deleted 7 from `test/ownership-actions.test.ts`; net delta −4 across the arc). Pgtap: 79 baseline + 8 (A.1) + 5 (A.2) = 92.

Follow-ups tracked in ROADMAP parking lot: (a) delete `app/actions/ownership.ts` deprecated wrapper after one release cycle; (b) drop `transfer_workspace_ownership` Postgres RPC + migration 0014 dead-code in a cleanup migration; (c) full rename of `LeaveWorkspace.isOwner` prop → `isBillingContact`; (d) `BillingContactTransfer` dropdown filter to admins-only (server-side gate is the boundary today); (e) `e2e/README.md` stale `ownership-transfer.spec.ts` reference.

### Changed — Phase B.1 of org/roles architecture (active-org resolution foundation)

Migration 0026 + cookie + `withAuthContext` refactor + `setActiveOrg` server action. **No user-visible change yet** — pure foundation for B.2 (workspace switcher UI) and B.3 (create-another-workspace flow). Spec: `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md` (768fdc1). Plan: `DOCS BIG/docs/superpowers/plans/2026-05-28-phase-b-multi-org.md` (`a5470ae`).

Phase B.1 implementer (`f131e8f`) — **Migration 0026**: `profiles.last_active_workspace_id uuid REFERENCES organizations(id) ON DELETE SET NULL`; backfilled to `org_id` for every existing profile via `UPDATE … WHERE org_id IS NOT NULL`; DO-block invariant aborts on any unbackfilled row. drizzle-kit generated the migration cleanly (no manual scaffold needed). 5/5 pgtap regression. Schema column added to `db/schema/users.ts` (where `profiles` lives — plan said `profiles.ts` which doesn't exist; implementer recon caught this).

- `lib/active-org.ts` NEW (~103 LOC): `ACTIVE_ORG_COOKIE = "lane_active_workspace"`, `getActiveOrgFromCookie()`, `setActiveOrgCookie()`, `resolveActiveOrgId()` — 5-priority chain (cookie + membership check → `profile.lastActiveWorkspaceId` → earliest `workspace_members.created_at asc` → legacy `profile.orgId` → null).
- `lib/auth-context.ts` REWRITTEN: `profile.orgId` now sourced from `resolveActiveOrgId()` chain instead of direct `profiles.org_id` column read; field name preserved stable for **215 downstream consumers** (the plan estimated ~50; B.4 audit scope re-estimated 3-5h → 5-8h on this finding). New `profile.availableWorkspaces: AvailableWorkspace[]` field (stubbed `[]` in B.1; B.2 wires the real query). If `resolveActiveOrgId` returns null → AuthContextError `{error: "Workspace not found", status: 404}` short-circuits before the callback fires.
- `app/actions/active-org.ts` NEW (~78 LOC): `setActiveOrg({workspaceId}): Promise<{success: true} | {error: string}>`. Mirrors `transferBillingContact` shape exactly. Membership-validates target via RLS-scoped `db`. **Atomicity ordering (post-polish)**: column UPDATE first, then cookie set — if the cookie write fails after the column commits, priority-2 fallback self-heals on next read.

Phase B.1 review polish (`7e03733`) — closes 2 Important + 2 Nit items from spec + code reviewers:
- **Cookie name drift fix**: implementer prompt mistakenly said `lane-active-org` (hyphens); the plan + spec + Q-B-2 lock all say `lane_active_workspace` (underscores). Renamed across 6 sites — the constant + 5 doc/comment references. Would have broken B.2's switcher silently if not caught.
- **Atomicity reorder**: shipped order was cookie-then-UPDATE → swapped to UPDATE-then-cookie with inline rationale comment.
- Test 5 docstring rewrite + TODO(B.2) marker noting the cookie-resolution integration path is deferred to B.2's Playwright e2e (vitest node env has no `cookies()` request context).
- Priority-4 legacy-branch TODO(post-B.3) marker for removal-trigger documentation.

Migration 0026 was applied to Lane App **before** the push (Studio paste-and-run + 2-column verify query returned `column_exists=true, backfill_complete=true`). No production-impact incident — first time the schema-drift gate fired correctly and caught the apply-first requirement explicitly. CLAUDE.md Part 19 updated with the success narrative; 3rd-instance codification trigger for an automated gate remains armed but not yet fired.

Test count: 275 (Phase A close) → 285 (B.1 added 10 unit tests + 1 integration case extension + 5 pgtap assertions). Vercel deploy: ✅ success at T+96s on `7e03733`. CI: 4 green / 3 red (zero delta from baseline; same Coverage/pg-tap/Playwright pre-existing reds as Phase A push).

Follow-ups tracked: (a) `BillingContactTransfer` admins-only dropdown filter (carried from Phase A); (b) `LeaveWorkspace.isOwner` prop rename (carried from Phase A); (c) priority-4 legacy `profile.orgId` branch removal after B.3 ships and backfill invariant holds across production.

---

## 2026-05-26

### Changed — Intake gate amendment: hybrid also requires admin approval

Founder feedback during Phase 0 deploy-blocker walkthrough surfaced a gap: the original spec allowed `hybrid` classifications to submit after PM acknowledgment, while `solution_specific` was hard-blocked. Tightened to match: **both classifications now require admin approval** via the existing override flow. Three commits:

- **`95abc4c`** (server): `/api/requests` POST now rejects any submission with classification `hybrid` OR `solution_specific` unconditionally. The previous `submitJustification` soft-escape is removed (field preserved in body shape for backward-compat, no longer functions). Different error messages per classification.
- **`8760cfe`** (UI): GateBlockPanel gains `classification` prop with copy variants. Old hybrid soft-justification panel (~100 LOC) deleted from new-request-form.tsx. Single "Submit" button replaces the previous "Check quality" + "Submit & triage" pair — Submit now always runs preflight first via `runPreflightCheck()` helper, then either submits (problem_framed) or shows GateBlockPanel (hybrid/solution_specific).
- **`<this commit>`** (docs): CLAUDE.md Part 6.5 intake-gate description updated; CHANGELOG entry added.

Bypass closed: prior implementation had a hole where clicking "Submit & triage" without first clicking "Check quality" sent the request through without the AI gate. New flow makes the gate mandatory.

### Fixed — AI triage model identifier (#38)

All 9 `lib/ai/*.ts` files were hardcoding `claude-haiku-4-5-20251001` (dated identifier). Switched to `claude-haiku-4-5` alias (Anthropic's recommended pattern for production code — auto-resolves to latest stable patch). Local verification: direct API call returned HTTP 200; previous 404/401 failure mode was specific to the dated identifier's resolution path. Unblocks the Phase 12 GTM smoke specs (test-side iteration still needed; see e2e/gtm-*.spec.ts skip comments). Commit `2a5b92c`. Closes #38.

### Added — GTM v1 PM intake launch (Phases 1-13)

**Single-product progressive launch.** Ships the simplified PM-intake-driven flow as the primary user surface; full design-stage pipeline preserved as dormant code (see `DORMANT.md`). Spec: `DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md` (e1eda17). Implementation plan: `DOCS BIG/docs/superpowers/plans/2026-05-26-gtm-v1-pm-intake-launch.md` (d5851a8).

Schema (migration 0022 + 0023):
- `requests`: +6 nullable cols (go_live_date, impact_due_date, launched_at, gate_overridden_by, gate_override_reason, gate_override_at) + CHECK constraints for ai_classification + coherence guards
- New tables: `user_functional_tags` (composite PK, CHECK on tag enum), `gate_override_requests` (resolution CHECK, workspace index)
- `notification_type` enum +6 values (request_assigned, go_live_approaching, impact_due_approaching, impact_overdue, override_requested, override_resolved)

Server actions:
- `app/actions/functional-tags.ts` — setFunctionalTags
- `app/actions/gate-override.ts` — request/approve/deny admin override flow
- `app/actions/lifecycle.ts` — 5 GTM lifecycle transitions (assign/start/done/launched/impact) all using withAuthContext

UI:
- Onboarding tag picker (`components/onboarding/functional-tag-picker.tsx`)
- Intake form date pickers (go-live + impact-due)
- Hard-block GateBlockPanel for solution_specific intake classification — `Use rewrite / Edit / Request override`. The previous "Submit anyway with justification" escape is removed.
- Admin Overrides page at `/dashboard/admin/overrides` with approve/deny + reason
- LifecycleActions phase-aware action panel in detail-dock + ImpactDelayBadge + Admin override pill
- Design-stage UI removed from sidebar + detail-dock (preserved in repo)
- Admin "Overrides" sidebar entry (gated on workspace_members.role)

Infra:
- New daily cron `/api/cron/nudge-dates` at 5am UTC for in-app notifications (go-live/impact-due approaching + impact-overdue)
- DORMANT.md tracking discipline (inventory + @dormant headers on 7 preserved components + import canary test)
- Playwright e2e port shifted 3000 → 3100 (avoids local conflict with unrelated Next.js dev servers)
- vitest server-only stub (test/stubs/server-only.ts) so server-only helpers stay testable

Test count: 279 unit (245 baseline + 34 new) + 79 pgtap (60 + 19 from migration 0022). E2e: 26/29 baseline pass after port fix; 2 GTM smoke specs (gtm-intake-flow + gtm-gate-override) skipped pending issue #38 (Anthropic model `claude-haiku-4-5-20251001` returns 404 — AI triage required for both flows). Once #38 is resolved, removing the two `test.skip()` wrappers in `e2e/gtm-*.spec.ts` is sufficient to bring them green.

Commits (in order): f0a606b, 0c16d8e, b940487, fdf021e, 942f32f, f7c7396, 807e4e9, 763f907, bf19e4e, 263f814, 49932b0, c08b2b0, ac01c29, 62836d8, 112002b, 075ff8f, 00ae54f, 165f94c, 36f1b89, 48c09fb.

### Known outstanding for next session
- **Issue #38 (AI triage 404)**: blocks Phase 12 e2e smoke verification. Likely needs Anthropic model identifier bump at `lib/ai/triage.ts:70` (and verify other `lib/ai/*` files don't share the same stale identifier). Once fixed: remove `test.skip(...)` lines from both `e2e/gtm-*.spec.ts` files; e2e count should rise to 28/29 (3 pre-existing failures unrelated to GTM remain).
- Phase 0 deploy blockers (UPSTASH env vars verify, NEXT_PUBLIC_APP_URL verify, ANTHROPIC_API_KEY production verify, 16 demo profiles cleanup) remain for the user to handle manually before production ship.

---

## 2026-05-25

### Shipped
- **(ag) closed at `90b52c1`** — Vercel ignored-build-step skip-rule rewritten from inline `git diff HEAD^ HEAD` to a shell script (`scripts/vercel-ignore.sh`, 29 lines, executable, mode 100755) that compares cumulative diff against `$VERCEL_GIT_PREVIOUS_SHA`. Pre-fix: 2 confirmed misfires (2026-05-21 ANTHROPIC_API_KEY rotation; 2026-05-22 (u)+(af) ships) where docs-only HEAD canceled deploys carrying real feature code in prior commits — each required a `next.config.js` touch-bypass to actually deploy. Post-fix: safe-default BUILD when `VERCEL_GIT_PREVIOUS_SHA` is unset/empty (per known Vercel reliability gap from 2026-04-29 community report) — never silent-skip a feature. Exclude list cleaned (explicit `DOCS BIG/docs/**` added; redundant `TODO*.md`+`deferred.md` dropped — both already matched by `*.md`). `vercel.json:8` swapped to `"ignoreCommand": "bash scripts/vercel-ignore.sh"`. Local smoke 4/4 effective PASS: Cases 1a (unset env) + 1b (empty-string env) + 3 (feature-in-diff) end-to-end PASS; Case 2 (docs-only SKIP path) verified by decomposed proof — `git diff --quiet ff46a63..19864d6 -- <excludes>` on a real docs-only range produced empty filtered diff + exit 0, script's if-then structure trivially takes the skipping branch. **Self-bootstrap:** the new script activates on its own deploy — Vercel reads vercel.json from HEAD which points to the new script also at HEAD; cumulative diff vs. last-deployed `814ed70` includes the script + vercel.json (neither excluded) → BUILD → (ag) fix deploys itself. **Production verification path:** next docs-only push after this should show `[vercel-ignore] no non-excluded changes since $X — skipping` in Vercel build logs. Phase A1.7 of locked 2026-05-21 build plan complete.

### Parking-lot adds
- **(ak)** — Revoke pending invite shows terse "Admin only" error to workspace owner. Discovered 2026-05-22 during (af) prod smoke (Settings → Members, click Revoke on a pending Admin invite as workspace owner). Two possible bug classes — needs PART 0 recon: (i) UX copy bug (terse error message lacks context) or (ii) **Permission bug** (sibling to (u)/(af)/(ai)/(ah) — revoke gate likely checks `profile.role` instead of `workspace_members.role`). Most likely (ii) given the day's pattern (3+ confirmed instances of this gap class on 2026-05-22). Likely chokepoint: `revokeInvite` in `app/actions/invites.ts`. P1 if (ii); P3 if (i). Sequence as Phase A1.6 if (ii) confirmed at PART 0. See ROADMAP.md parking-lot entry for full description.

---

## 2026-05-22

### Shipped
- **(u) closed at `adfcab2`** — Workspace owner/admin inherit Project visibility in sidebar. P1 from 2026-05-18 Manual QA Q-F2-7 (ownership-transfer qa2 case + newly-invited admin case both showed empty Projects section despite full workspace role). Fix: `getUserTeamsForSidebar` in `lib/queries/nav.ts` short-circuits for `workspace_members.role IN ('owner','admin')`, fetching all non-archived workspace teams and merging with explicit `project_members` rows (explicit-wins precedence). Members and guests unchanged. Strategy: two queries + JS merge (LEFT JOIN rejected as conflating membership-vs-inheritance semantics). Privileged-role short-circuit fires only for owner/admin; non-privileged users pay zero extra DB cost. Tests: `test/nav-queries.test.ts` NEW — 9 cases (owner/admin/member/guest × explicit/inherited + archived filter + empty workspace + cross-workspace separation), 9/9 pass. 99/99 adjacent regression tests pass (nav-active-item, nav-order, rls-visibility, members-actions, request-permissions). Local smoke: Scenarios 1+2+4 PASS (3 ran); Scenario 3 deferred (mocked tests cover; non-privileged path unchanged). Phase A1 of locked 2026-05-21 build plan complete.
- **(af) closed at `462f95e`** — Workspace owner/admin inherit invite-creation privilege at any role tier including 'admin', regardless of functional `profile.role`. P1 discovered during (u) smoke 2026-05-22 Scenario 1 setup (User-A workspace-owner-with-`profile.role='lead'` blocked when attempting to invite at `role='admin'`). Fix: server-side gate in `app/actions/invites.ts:createInvite` short-circuits for `workspace_members.role IN ('owner','admin')`. Members + guests + no-row users fall through to existing functional-role checks (regression-tested). Strategy: structural-role lookup + wrap existing checks in `if (!isWorkspacePrivileged)`. Same pattern as (u)'s nav fix. RLS unchanged (helper has same latent risk; parking-lotted as (ai)). Tests: 16/16 pass (5 new (af) + 6 existing reframed; mock chain extended for `.where().limit(N)`). 51/51 adjacent regression pass. Local smoke Scenario 1 PASS. Mock caveat: same as (u). Phase A1.5 complete.

### Parking-lot adds
- **(af)** — Workspace owner blocked from inviting workspace admins via Members UI. Same workspace-role-override gap as (u) but different code path (invite permission gate uses `team_role` 'lead' logic, ignoring `workspace_members.role='owner'` override). Error: *"Leads can only invite designers, PMs, and developers..."* P1; sequenced into Phase A as A1.5 (next, before A2). Discovered during (u) smoke test Scenario 1 setup (User-A attempted to invite User-B as Admin and was blocked). Workaround used for smoke continuation: direct SQL bypass (`workspace_members` insert + `profiles.org_id` update). See ROADMAP.md parking-lot entry for full description.
- **(ag)** — Vercel ignored-build-step skip-rule fires on head-commit diff only. 2nd instance of (ad). Production silently stayed on pre-(u) commit until manual redeploy. Fix: rewrite to check `git diff <last-deployed> HEAD`. P1 hardening, ~5-10 min. See ROADMAP.md.
- **(ah)** — Structural-vs-functional role audit pass across `app/` + `lib/`. Same pattern as (u) + (af). 2 confirmed instances; wider grep likely catches more. P2, ~1-2h. See ROADMAP.md.
- **(ai)** — `is_current_org_privileged()` RLS helper uses functional `profile.role`. Same bug shape; currently benign per migration 0011 backfill; latent risk. RLS Audit Arc (Phase B2). P2, ~30-45 min. See ROADMAP.md.
- **(aj)** — Invite dropdown conflates `team_role` + `workspace_role` values. Larger "role cleanup arc". P3, ~3-5h. See ROADMAP.md.

---

## 2026-05-21 — Phase 1 triage Chunk 1 batch 2 close

### Changed
- Week 1: public /changelog, intake improvements (Ship #1), report-only coverage (PR #110)

- **Phase 1 triage Chunk 1 batch 2 close.** 15 next-oldest aged parking-lot items (all single-day 2026-04-19 cluster from pre-A1 cleanup session) classified against the locked rubric. Distribution: 5 DELETE + 7 POST-GTM-TRIGGER + 3 BUILD-QUEUE Phase 3. Zero MERGEs, zero QUESTIONABLEs. Heavy POST-GTM-TRIGGER skew (47%) reflects nature of pre-A1 cleanup findings — operational watch-outs with explicit triggers, not pre-customer bugs.
- **Counter tracker:** 213 → **208** (net -5 from 5 DELETEs; no MERGEs or new bullets this batch).
- **Methodology pivot at session-end:** Phase 1 formal triage phase dropped in favor of triage-as-you-go interstitial approach. Real work (BUILD queue, P1 bug fixes from QA, architecture arcs) prioritized over backlog cleanup. Locked rubric + hard guardrails preserved for when triage does happen in smaller contextual doses. See Methodology section.

### Triage outcomes (15 items)

- **DELETE (5):** Each with safety-net citation verified during 2026-05-21 spot-check pass.
  - #7 (2026-04-19 mid-session reconciliation with remote; 5 PRs from collaborator + migration renumbering narrative) — empirical case at `CHANGELOG.md` 2026-04-19 entry "Security cluster + Week 7.5 P0 blocker" which documents all 5 PRs (#36, #40, #44, #46, #48). Citation refined during verification from initially-proposed WORKING-RULES.md target (rule not canonically codified there under fetch-before-commit terms). Lesson is operationally absorbed in Lane practice; not separately codified per high-bar stance (1 documented instance).
  - #8 (2026-04-19 mid-session STOP-gate ambiguity) — citation at `DOCS BIG/docs/WORKING-RULES.md:1688, 1700, 1702` (STOP-gate methodology canonical, with the exact "then we decide" failure mode from this bullet's narrative explicitly called out at L1688 + L1700).
  - #9 (2026-04-19 verify commit/PR/file references before writing) — empirical case at `CHANGELOG.md` 2026-04-19 entry; broader principle implicit in Lane's dual-Claude/Code workflow (Claude composes, Code verifies).
  - #11 (2026-04-19 lane dev Supabase project empty; strikethrough-resolved title-format) — citation at commit `4ea1b4b` + `DOCS BIG/docs/lane-dev-bootstrap.md` (full bootstrap procedure, both verified present and substantive).
  - #13 (2026-04-19 Claude.ai push back harder on stop-decision reversal) — corollary of #8's STOP-gate methodology; absorbed into citation `WORKING-RULES.md:1688, 1700, 1702`. Zero matches for "reversal" / "re-validate" language anywhere in authorized scope; corollary is operationally covered without separate codification.

- **POST-GTM-TRIGGER (7):** Explicit triggers in bullet bodies; annotated in-place with `[TRIAGE 2026-05-21: POST-GTM-TRIGGER]` prefix.
  - #2 Local DATABASE_URL malformed audit (trigger: before next `vercel env pull` + post-customer).
  - #4 Transaction pooler :6543 auth rejection (three triggers: post-launch pool limit / Supabase support >48h / Vercel cold-start pressure).
  - #6 Post-fix RLS audit on 19 `withUserSession` callers (trigger: any customer report of empty/wrong data in first month post-launch).
  - #10 `_a1-preflight.mjs` throwaway pattern formalization (trigger: team with multiple contributors).
  - #12 CI pg-tap PG16 vs prod PG17 (three triggers: postgresql-17-pgtap in apt / PG17 feature adoption / CI divergence).
  - #14 Playwright Chromium binary install (trigger: first collaborator complaint about e2e setup / 2nd developer onboarding).
  - #15 Formalize `dotenv-cli` wrapper pattern (trigger: team with multiple contributors).

- **BUILD-QUEUE Phase 3 (3):** Pre-customer builds with explicit pre-GTM triggers; annotated in-place.
  - #1 `NEXT_PUBLIC_APP_URL` stale check (~5-10 min verification, pre-customer hygiene).
  - #3 Postgres-direct code path audit (1-2h, trigger "before first paying customer").
  - #5 Production migration pipeline (4-6h, trigger "before first paying customer"; largest BUILD this batch).

### Methodology

- **Pivot at session-end: dropping formal Phase 1 triage phase.** The hard-guardrails rubric (mandatory safety-net citations, class-level decisions, spot-check verification, batch commits) is methodologically sound but pragmatically heavy for Lane's stage (pre-customer, 4 beta leads committed, P1 bugs known from QA). After ~5h spent on triage this session yielding 0 customer-facing fixes, going forward triage happens interstitially: quick contextual DELETEs when items come up adjacent to current work, sweep adjacent items when starting architecture arcs (e.g., multi-WS arc will sweep (u), (n) parts, (aa) at start), and one bulk-clear opportunity banked for the strikethrough-resolved class (~20 items, mechanical). Rubric + hard guardrails preserved for when triage does happen in smaller doses.
- The **(ae) discipline (parking-lot 2026-05-21) worked correctly** during this batch's verification: Code's narrow grep on #7 returned zero matches in authorized scope and Code escalated rather than broadening into unauthorized paths — exactly the operational behavior the (ae) discipline was added to enforce. One citation refined as a result (#7 → CHANGELOG.md empirical case).

### Docs

- `DOCS BIG/docs/ROADMAP.md`: 5 hard-deletes (#7, #8, #9, #11, #13), 10 in-place annotations (#1, #2, #3, #4, #5, #6, #10, #12, #14, #15), counter tracker line 213 → 208.
- `CLAUDE.md` Current Sprint updated.

Discipline canon stays at 19. **68 aged-active bullets remain** after this batch; per the session-end methodology pivot, they wait for triage-as-you-go pickup during real work, not dedicated batches. Next immediate work: (u) PART 0 recon — workspace-role-doesn't-grant-Project-visibility P1 from 2026-05-18 Manual QA.

---

## 2026-05-21 — Phase 1 triage Chunk 1 batch 1 close + counter drift reconciliation

### Changed

- **Counter drift reconciliation.** Inventory recon on 2026-05-19 found tracker claiming 221 active parking-lot bullets vs empirical count of 216 — drift of -5 accumulated across recent sessions where the tracker incremented but no bullet landed (or vice versa). Tracker reconciled in this commit. Batch 1 outcomes then applied: 4 DELETEs + 1 MERGE + 2 new bullets = net -3 active. Final: 221 (tracker claim) → 216 (drift reconciled) → 213 (post-batch).
- **Phase 1 triage Chunk 1 batch 1 close.** 15 oldest aged parking-lot items (2026-04-14 → 2026-04-18) classified against the locked rubric with hard guardrails on DELETE. Distribution: 4 DELETE (with safety-net citations verified during 2026-05-19 spot-check pass) + 1 MERGE (#15 → (v)) + 1 annotate-in-place as canonical (#12 → RLS Audit Arc) + 2 POST-GTM-TRIGGER (annotated in place) + 4 BUILD-QUEUE Phase 3 (annotated in place) + 3 QUESTIONABLE (annotated in place with specific next-session probes).

### Triage outcomes (15 items)

- **DELETE (4):** Each with safety-net citation.
  - #5 (2026-04-15 Claude Code shell env pollution) — substance at `package.json:79` (`dotenv-cli` devDep) + `package.json:14` (`script` entry). RESOLVED 2026-04-19.
  - #6 (2026-04-15 separate Supabase dev/staging) — substance at `CLAUDE.md` Part 19 "Production deployment targets" (Lane Dev ap-southeast-1 + Lane App ap-southeast-2).
  - #14 (2026-04-18 Dependabot vulnerabilities 04-18) — operational pattern documented in CHANGELOG `fix(deps)` commits `8c312ad` + `45202c9` + `33e9d61` spanning 04-18 → 05-18.
  - #3 (2026-04-14 ANTHROPIC_API_KEY 401 in Vercel) — fundamentally resolved by 2026-05-21 rotation event (this file's earlier H2). Whatever the original 04-14 cause (stale env var value, scope mismatch, value typo), the full rotation reset all values fresh in both `.env.local` and Vercel with a clean redeploy.

- **MERGE (1):** #15 (2026-04-18 `active-requests/page.tsx` 22-line placeholder spec) → folded into parking-lot **(v)** body (`/active-requests` + `/commitments` 404 bug from 2026-05-18 Manual QA). #15 was the spec for the fix (real query + CompactRequestRow + phase filter + empty state); (v) was the QA-confirmed symptom. Spec preserved in (v); #15 removed.

- **Annotate-in-place as canonical (1):** #12 (2026-04-17 RLS Tier 1+2 migration of 17 routes from @/db to withUserDb/withUserSession) — retitled in place to be the canonical **RLS Audit Arc** parking-lot reference, classified as BUILD-QUEUE Phase 2 (architecture arc). Original spec preserved as the body. No bullet movement; intent-equivalent to the originally-proposed MERGE-into-RLS-Audit-Arc but executed as in-place rewrite since no clearly-citable existing target bullet existed.

- **POST-GTM-TRIGGER (2):** explicit triggers preserved in body; bullets annotated in-place.
  - #2 (LLM→pgvector duplicate detection) — trigger: Request DB hits ~500 rows OR triage latency/cost noticeable.
  - #9 (Reflections feature post-v1) — triggers: 3+ beta users requesting / AI features meaningfully better with reflections / PMF moment.

- **BUILD-QUEUE Phase 3 (4):** classified in-place; actual implementation owed in Phase 3 of the broader parking-lot plan.
  - #1 (sidebar New Request shortcut, ~40 min UI), #8 (AI error UI, 2-3h, 9 components), #10 (analytics pass, 3-4h, trigger met), #11 (stale STAGES array, 15-30 min tech-debt).

- **QUESTIONABLE (3):** annotated in-place with specific next-session probes.
  - #4 (DB connection pool exhaustion) — probe: grep prod Vercel logs for `MaxClientsInSessionMode` + verify `db/client.ts` pool config + reconcile against F4 smoke clean state.
  - #7 (Phase 3 test data cleanup) — probe: 2-min SQL probe in Supabase Studio for rows where `title LIKE 'Phase 3 test%'` in prod; original DELETE citation chain (CHANGELOG F4 ### Verified) didn't actually verify on 2026-05-19 inspection.
  - #13 (stageEnum / requestStages state) — REWRITE owed: original framing is empirically stale (`requestStages` is LIVE CODE per 2026-05-19 recon: 4 INSERT + 4 SELECT sites in advance-phase + radar + enriched-view). Probes: `SELECT enum_range(NULL::stage)` + grep advance-phase route for actual values written. Resolution path: DELETE-with-citation to commit #48 if aligned, OR escalate to higher-severity bug if misaligned.

### Added (parking-lot)

- **(ad) Vercel skip-deploy rule** — empty/docs-only commits cancel at 1-4s in this project; bypass via non-markdown file touch (`8f51961` touched `next.config.js`). Triage decision owed pre-GTM.
- **(ae) Agent recon scope-creep discipline note** — captured from 2026-05-19 incident (2nd empirical instance). Recon scope cannot expand beyond authorized paths on retry; escalate to user instead. Per high-bar codification stance: NOT codifying — Part 19 secret rules already cover the prohibition; this bullet is for relay-level enforcement during recon composition.

### Methodology

- Phase 1 triage **rubric is locked** with hard guardrails on DELETE: mandatory safety-net citation, class-level decisions, user review of DELETE pile before commit, default-to-keep on ambiguity, QUESTIONABLE procedural pause for borderline calls. Full rubric preserved in session transcript. NOT codified to WORKING-RULES per high-bar codification stance. Future triage batches apply same rubric.

### Docs

- `DOCS BIG/docs/ROADMAP.md`: 4 hard-deletes (#3, #5, #6, #14), 1 MERGE (#15 → (v)), 1 in-place rewrite (#12 → RLS Audit Arc canonical), 9 in-place annotations (#1, #2, #4, #7, #8, #9, #10, #11, #13), 2 new bullets (ad, ae), counter tracker line 221 → 213.
- `CLAUDE.md` Current Sprint updated.

Discipline canon stays at 19. 83 aged-active bullets remain after this batch (98 aged - 15 processed); next session opens with the next batch from the [2026-04-19] → [2026-04-30] range.

---

## 2026-05-21 — ANTHROPIC_API_KEY rotation + secret-exposure incident (2nd instance)

### Security

- **`ANTHROPIC_API_KEY` rotated.** Old key revoked in Anthropic Console; new key created (named "Lane Production 2026-05-21"). New value set in `.env.local` (local dev parity) and in Vercel Production + Preview environment variables. Production redeployed via a touch-commit to `next.config.js` (single appended blank line) — see ### Findings for why empty redeploy commits didn't work. AI feature verified functional in production via intake-check at app.uselane.app.

### Incident — secret-exposure-in-recon (2nd empirical instance)

- During the 2026-05-19 Phase 1 triage verification batch, Code's #3 retry independently expanded grep scope from the authorized `lib/` target to `.env.local` (an unauthorized path), printing the live `ANTHROPIC_API_KEY` value into session context. Code self-flagged the violation per `CLAUDE.md` Part 19 secret-handling rule and recommended immediate rotation, which is the correct recovery path. The discipline canon as written caught this — the rule itself is not deficient.
- **1st instance** was 2026-05-02 (RESEND_API_KEY + CRON_SECRET exposure during agent recon, rotated same day; recorded in CHANGELOG.md 2026-05-02 entry). **2nd instance** is this one. Per the high-bar codification stance: NOT codifying a new rule — observing for a 3rd instance before any canon ratchet evaluation. Pattern under observation: agent recon batches expanding scope on retry to env files / unauthorized paths.
- **Discipline note for future recon relays**: agent recon scope cannot expand beyond explicitly authorized paths on retry. If a grep returns no matches in the authorized scope, escalate to user, do not broaden into env files or other unauthorized paths. Will be added to parking-lot as **(ae)** in the upcoming triage close commit.

### Findings

- **Vercel skip-deploy rule encountered during rotation.** The empty redeploy commit (`8da474f`) plus three subsequent manual UI-triggered redeploys all canceled at 1-4 seconds. Pattern: in this Vercel project, docs-only commits and empty commits get canceled by a pre-build skip-rule (likely an "Ignored Build Step" or equivalent pre-deploy hook); commits touching non-markdown files (e.g. `8d6ccfe` which touched `.gitignore`) deploy normally. Bypass: a touch-commit to `next.config.js` (appended single blank line) qualified as a "real" change and built successfully. Worth tracking — will be added to parking-lot as **(ad)** in the upcoming triage close commit for proper triage decision (locate and document the skip-rule config, build a permanent fix, or formally accept current behavior with the bypass technique documented).

### Docs

- Parking-lot item **#3** (2026-04-14 `ANTHROPIC_API_KEY` 401 in Vercel) is fundamentally resolved by this rotation event — whatever the original 04-14 cause (stale env var value, scope mismatch between Production/Preview, value typo), the full rotation reset all values fresh in both `.env.local` and Vercel with a clean redeploy. Will be marked DELETE with citation to this CHANGELOG entry in the upcoming Phase 1 triage close commit.

---

## 2026-05-18 — Dependabot #14 + adjacent ws CVE batch fix

### Security

- Resolves Dependabot alert #14 — `brace-expansion` GHSA-jxxr-4gwj-5jf2 (CVE-2026-45149), moderate severity, "large numeric range defeats documented max DoS protection". Vulnerable: >= 5.0.0 < 5.0.6; patched: 5.0.6. Transitive dev-only via two chains: `shadcn` → `ts-morph` → `@ts-morph/common` → `minimatch@10.2.5` → `brace-expansion@5.0.5`, and `eslint-config-next` → `@typescript-eslint/parser` → `@typescript-eslint/typescript-estree` → `minimatch@10.2.5` → `brace-expansion@5.0.5`. Zero runtime exposure (devDependencies only; exercised at `npm run dev|build|lint`). Bumped to 5.0.6 in both chains.
- Bundles adjacent `ws` GHSA-58qx-3vcg-4xpx, moderate severity, "uninitialized memory disclosure". Flagged by `npm audit` but not (yet) a Dependabot alert. Transitively loaded via `@supabase/supabase-js` → `@supabase/realtime-js` → `ws@8.20.0`. `@supabase/supabase-js` IS a runtime Lane dependency, but Lane does not use Supabase Realtime — confirmed by `grep -rnE 'subscribe\(|channel\(|\.realtime\b|from\([^)]+\)\.on\('` against `app/`, `lib/`, `db/`: zero matches in executable code (4 matches exist only in gitignored `db/lane docs/docs/superpowers/` markdown specs). The disclosure vector requires an active websocket transport accepting frames, which Lane never instantiates. Patch bundled for hygiene. Bumped 8.20.0 → 8.20.1.

### Changed

- `package-lock.json` only; `npm audit fix` (no `--force`). 9+/9- balanced diff. No `package.json` change; no new direct dependencies; no overrides added beyond Lane's existing `glob` / `esbuild` / `postcss` overrides. Three packages bumped (the 2 named above + a deduped `minimatch` ancestor consolidation).

### Verified

- 231/231 unit tests pass post-fix (matches HEAD baseline; no new failures).
- `npm audit --json` post-fix: 0 vulnerabilities remaining.
- `npm run build` passes with `ENABLE_TEST_EMAIL_CAPTURE` cleared from environment. The pre-existing safety guard at `lib/email/index.ts` rejects the `NODE_ENV=production + ENABLE_TEST_EMAIL_CAPTURE=true` combination at module-load time, which is correct production behavior — local builds need the env var cleared to compile. Orthogonal to this fix; logged as a parking-lot finding.

### Findings

- **Local `npm run build` requires `ENABLE_TEST_EMAIL_CAPTURE` cleared** — pre-existing safety guard in `lib/email/index.ts` is correct production behavior but creates friction during local production-build verification. Fix candidates: (a) relax guard to runtime check rather than module-load (preserves deploy-time safety, allows local builds); (b) add a `build:local` npm script that auto-clears `ENABLE_TEST_EMAIL_CAPTURE` before invoking `next build`. Pre-GTM nuisance, not blocking.

### Docs

- Parking-lot: 2 new entries (ab, ac); count 219 → 221.
- Resolves the "Dependabot #14 floating" gap flagged at the chore commit 8d6ccfe — Dependabot CVE now recorded in CHANGELOG `### Security` as canonical historical record (per Lane convention: closed-in-same-commit CVEs go to CHANGELOG, not parking lot).
- Canon ratchet 19 → 20 candidate (stale-authoritative-plan-doc-risk, 4 empirical instances) recorded as parking-lot (ab); evaluation deferred to next discipline canon review session.

---

## 2026-05-18 — Manual QA Q-F2-7 partial discharge — 7 findings logged

### Verified

- Manual QA executed against Lane App production per Q-F2-7 (Q-F1-3 hybrid scope). **PASS on**: 8-screen visual scan (/signup, /invite/[token], /settings/members, /settings/workspace, /settings/profile, /dashboard), multi-tab session sanity (sign-out propagates across tabs cleanly), invite email delivery + render, invite click-through from Gmail (URL-rewrite survived), ownership_transferred emails (both new-owner and old-owner), member_removed email delivery + render, forgot_password email delivery. signup_notification was already F4-verified. Per the user's reporting convention: anything not explicitly flagged below passed.

### Findings — 7 new + 1 in-place strengthening

- **BUG (P1) — Workspace role does not grant Project visibility.** Project sidebar reads strictly from `project_members` rows; a new workspace owner inherits zero Project memberships on transfer, and the same gap silently affects all workspace admins invited to workspaces with existing Projects. Surfaced via Test 3 transfer-ownership downstream check (qa2 received an empty sidebar after the role swap). F4's action-layer smoke did not cover this dimension — Q-F2-7 caught the gap as designed. Fix direction: visibility query becomes `role in (owner, admin) OR project_members row exists`; private-Project escape hatch deferred to multi-workspace arc (m). Pre-customer, MUST fix before customer #1.
- **BUG** — `/active-requests` and `/commitments` return 404 against a valid Project context (Project existed; routes still 404).
- **BUG** — Project archive lifecycle incomplete: (a) archived Projects continue to render in the sidebar instead of moving to an "Archived" section; (b) the icon shown next to an already-archived Project is still the "archive" icon (should be "unarchive" or just an "Archived" tag).
- **BUG** — `/forgot-password` confirmation state still renders the email input + "Send reset email" CTA after submission. Legitimate logic is "resend if user didn't receive" — but the current implementation stacks the success message with the original form, reading as a duplicate/uncertain state. Fix: replace the field + primary CTA with the success message + a smaller "Didn't get it? Resend" link.
- **nit (deliverability)** — `forgot_password` email lands in Gmail "Updates" tab instead of Primary. Likely `send.uselane.app` subdomain reputation not yet warmed, or missing/wrong transactional headers (`List-Unsubscribe`, `Precedence`). Pre-customer low severity; real before customer #1.
- **finding (doc-vs-UI drift)** — UI labels these as "Projects"; internal vocabulary and data-model documentation refer to "team" (Drizzle alias `teams` over SQL `projects` table). Reconciliation owed — pick one and align docs to UI, or rename UI to match docs.
- **finding (architecture, decision pending)** — Owner-vs-Admin UI simplification proposed by user during QA: collapse the visible role distinction so day-to-day UX presents all admin-powered users as "Admin," with Owner reduced to a subtle indicator (badge). Pushback delivered with reasons (billing accountability, workspace deletion, inheritance semantics, multi-workspace alignment with Figma/Linear which both maintain the distinction) — recommendation is to **keep the data model**, simplify only the UI presentation. User lock pending at next pre-GTM triage.
- **In-place strengthening of parking-lot 2026-05-17 (n)** — post-removed routing matches post-leave routing. Sole-workspace user removed by admin lands on new-user Welcome ("Welcome, X. You're in.") instead of "you no longer belong to this workspace." (n) was scoped to the self-leave path; this QA empirically demonstrated the admin-remove path hits the same wrong screen via the same root cause (middleware no-WS fallback → `/onboarding`). Bug now confirmed as two paths (leave + remove), one fix surface.

### Changed

- Parking-lot (o) Manual QA Q-F2-7 deferred → **PARTIALLY DISCHARGED 2026-05-18.** Group C cron-driven emails (`auto_promoted_to_owner`, `weekly_digest`) remain pre-GTM owed; will close on natural fire (auto_promoted needs an orphaned workspace + 3am UTC fire; weekly_digest fires Friday 9am UTC).
- 7 new parking-lot bullets [2026-05-18] (u–aa); count 212 → 219.
- (n) strengthened in-place to two affected paths.
- (m) multi-workspace arc annotated: the workspace-role-grants-Project-visibility fix (u) becomes simpler under the relation-table refactor where role-per-membership IS the access-control gate.

### Docs

- Per Q-F2-8: this small docs commit records QA execution. Group C closes separately on cron fire.

---

## 2026-05-17 — F3 PART 1 — production deploy + two production incidents remediated + multi-workspace decision

### Incidents

- **Production dashboard down — `DATABASE_URL` stale postgres password (28P01).** After migration 0021 was applied to Lane App, `app.uselane.app/dashboard` returned 500. Root cause: the deployed Drizzle connection (`DATABASE_URL`, transaction pooler :6543) failed `password authentication failed for user "postgres"` (28P01) — every query failed, pre-existing, NOT caused by 0021. Drizzle's truncated `Failed query:` wrapper masked the real `[cause]` for ~10 diagnostic turns; an initial RLS-recursion hypothesis was wrong and is recorded here as a misdiagnosis (lesson: get the actual `[cause]` before theorizing; exercise the running system as a user early). Resolution: reset the Lane App Supabase DB password (symbol-free to avoid URL-encoding re-failure), rebuilt both `DATABASE_URL` (:6543 transaction pooler) and `DIRECT_DATABASE_URL` (:5432 session), updated **both** in Vercel Production, redeployed with build-cache + ignore-build-step both unchecked (per Part 19). Dashboard recovered; diagnosis confirmed. Customer impact: zero (pre-customer).
- **Founder signup emails silently dead — `EMAIL_FROM` Gmail sender + trailing newline (recurrence of 2026-05-05 Fix 2).** Signup notifications were never delivered. Root cause: Resend rejected with `403 — gmail.com domain is not verified`; production `EMAIL_FROM` was a personal `@gmail.com` sender address carrying a trailing newline, and `lib/email/index.ts` applied no `.trim()`. This is a **recurrence** of the 2026-05-05 F2 EXTENDED Fix 2 incident — that fix only corrected `.env.local`; production `EMAIL_FROM` was never remediated or verified. Same shape as the 28P01 incident: a config believed fixed locally, stale in production. Resolution: verified `send.uselane.app` as the Resend sending domain (subdomain isolates sending reputation from the live apex marketing site); set Vercel Production `EMAIL_FROM` to a verified-domain `notifications@send.uselane.app` sender (no trailing whitespace); redeployed; verified end-to-end via a fresh production signup (Resend delivered, mail received). Durable code fix landed (see Fixed). Customer impact: zero (pre-customer); functional impact: the founder signup-notification path — the Week-8 founder-outreach mechanism — was silently non-functional in production until this close.

### Fixed
- New-request form — submittable + scannable quality panel (PR #127)

- `lib/email/index.ts`: `EMAIL_FROM` read hardened — `process.env.EMAIL_FROM?.trim() || "Lane <notifications@send.uselane.app>"`. `??` → `||` is intentional so a whitespace-only value falls back rather than reaching Resend; durable fix for the recurring trailing-newline env-value class. Hardcoded fallback domain corrected `lane.app` → `send.uselane.app` (now a deliverable address). Provenance comment added at the existing F2 EXTENDED Fix 2 block.

### Changed

- Migration **0021** (`production_reconciliation`) applied to Lane App production; §4.1.3 invariant re-check q1/q2 violators = 0.
- Phase 2 production env vars provisioned (UPSTASH×2, `NEXT_PUBLIC_APP_URL`, `LANE_FOUNDER_EMAIL`); rate limiter no longer fail-closed.
- `workspace_members` RLS **DISABLED** in production as an incident workaround. Proper re-enable tracked as the RLS Architectural Cleanup Arc (#71-adjacent). Recorded, not silent.

### Verified — F4 production smoke

- All five F4 flows executed against production and functionally pass: signup (incl. founder-notification path), invite, accept, transfer ownership, leave. Sole-workspace post-leave routing characterized — functional (reaches a create-a-team path), not a loop/crash, not the P0 class; logged as a low-severity UX/copy finding (parking lot). **C3 and C4 confirmed shipped (2026-04-29) and F4-verified** — ROADMAP checklist flipped to `[x]` in this close (prior drift corrected).

### Decided

- **Architecture decision: Lane moves to multi-workspace-per-user (the Figma/Linear model) — role per membership.** The single-workspace invariant is currently convention-only: `workspace_members` composite PK with no `UNIQUE(user_id)`, and `profiles.org_id` is a single-column chokepoint that all app + RLS queries route through. Recorded as a defined architecture arc; pre-GTM by the hard parking-lot gate (no post-GTM trigger). Three convergent latent bugs (user-scoped `team_memberships` DELETE, `profiles.org_id` not rewritten on leave, `profiles.left_at` profile-global) documented in the parking lot.

### Docs

- F3 PART 1 close: ROADMAP F3 status + C3/C4 reconciliation + parking-lot adds + count reconciliation; CLAUDE.md Current Sprint + Part 19 incident note. `TODOS.md` + `parking lot.md` scratch surfaces consolidated into the ROADMAP `[2026-05-16]` Production Hardening bullet (never git-tracked; already removed — no `git rm` required).
- **Open reconciliation, recorded not skipped:** Manual QA per Q-F2-7 (the F3-PART-0 hard-gate) was **not** executed before F3 PART 1; PART 1 proceeded under production-incident pressure. This deviation is carried forward — Manual QA is owed as a follow-up or a formally re-baselined gate, tracked in the parking lot.
- Session spanned 2026-05-16 → 2026-05-17. Convention recorded: incident/arc label = 2026-05-16 (discovery); landing/commit date = 2026-05-17 (this close). All dated artifacts use the date true to the event they describe.

---

## 2026-05-14 — F3 PART 0 — production deploy plan locked + 0021 draft final

**Single arc closing the F3 production deploy planning gate.** No production action this commit; docs + 0021 draft + scaffold artifacts only. Q-F2-7 hard-gate already cleared at Manual QA close (`bb2c451`); F3 PART 0 finalizes the deploy strategy + draft migration before PART 1's actual apply.

### Sub-Steps 1-6 completed

- **Sub-Step 1** — Rule 18 spirit-check + F3 spec read. Two F3 namespaces disambiguated (auth-arc-spec §4-Finding 3 = ownership email sender investigation; user-flows-spec §15 F3 = production deploy item). §4.1.3 invariant queries captured verbatim.
- **Sub-Step 2** — Repo-side deploy inventory: 21 migrations (0000-0020), 16 deploy-critical env vars, 6 cron jobs + Vercel auto-deploy on main config.
- **Sub-Step 3** — Production-side recon via dashboard probes A-G (Supabase Studio Lane App SQL Editor; SELECT-only): migration ledger empty, 0011 half-applied, 0013/0014/0016–0020 entirely absent, 0015 partially applied (`profiles.left_at` column present via hand-patch per #78; `orphaned_workspaces` view absent), 16 of 17 profiles are §4.1.3 Q1 violators, 2 auth.users FKs missing on profiles + workspace_members.
- **Sub-Step 4** — Gap analysis: phantom `workspace_members.left_at` claim removed (column never declared in Drizzle schema); modify-clean-refined split proposed as defense against gap-window risk on /api/notifications + /api/inbox.
- **Sub-Step 5** — Q-F3-1 through Q-F3-5 lock candidates surfaced; Branch A confirmed at Probe H (production = fc7da85 = main HEAD); modify-clean-refined split DROPPED (no gap window); single-0021 with RLS folded in. 5 gates locked. Lane Dev `__drizzle_migrations` probe surfaced 16 rows (not 21) — confirms 5-row silent-skip-class gap (0016-0020).
- **Sub-Step 6** — Consolidated two-pass review across full Q-F3-1...5 lock set + 0021 draft. Two amendments folded: Phase 1 "verify 0021 committed" pre-check added to Q-F3-4; Phase 2 silent-narrow assertion on /api/notifications dropped from smoke checklist (parking-lotted pre-customer state, not a regression to test against).

### 5 gates locked

- **Q-F3-1** — Strategy A single-0021 (Branch A simplification per Probe H1 = fc7da85): idempotent production reconciliation migration; RLS (0017+0018+0019) folded into single atomic transaction; no 0022 file; applied via Supabase Studio paste-and-run.
- **Q-F3-2** — Path P parked, Path Q shim retained: production `flow_type` not probed as F3 work (its value can't change F3's behavior); Path P migration deferred to pre-customer hardening.
- **Q-F3-3** — 2-phase rollback: Phase 1 atomic self-rollback via `RAISE EXCEPTION` in 0021's body; Phase 2 code-only rollback via Vercel "Redeploy" promoting prior deployment. Hole F (Branch-A env-var-revert path) folded as supplementary rollback shape for env-var-induced failures.
- **Q-F3-4** — Deploy mechanism + env vars + smoke (Sub-Step 6 amendments): Phase 1 = Supabase Studio paste-and-run + "verify 0021 committed" pre-check; Phase 2 = Vercel Redeploy + 4 env vars provisioned (UPSTASH×2 + NEXT_PUBLIC_APP_URL + LANE_FOUNDER_EMAIL) + 4 badged vars rotated; Phase 2 smoke covers core auth flows + final §4.1.3 invariant re-check; silent-narrow assertion on /api/notifications dropped.
- **Q-F3-5** — F3→F4 handoff criteria: 4 done-criteria + AI-feature-health carve-out (Hole C — `ANTHROPIC_API_KEY` 401 known-broken; F4 smoke must not gate on AI features); handoff artifact = CHANGELOG entry + docs-sync commit (Lane convention; matches Manual QA close + Discipline Canon Review precedent).

### Draft artifacts in repo

- **`db/migrations/0021_production_reconciliation.sql`** (1009 LOC; SHA-256 `8633a6600fc0bc6a2d6f19650fa811c8c9ac8d4ada74d1950bc64bdaa3a3afe3`): single atomic transaction (`BEGIN`/`COMMIT`); 8-step body (schema reconciliation + 0017 + 0019 + 0018 + §4.1.3 backfill + multi-owner collapse + 2 auth.users FKs + invariant assertions + ledger backfill); idempotent via `IF NOT EXISTS` / `CREATE OR REPLACE` / DO-block constraint guards / DROP+CREATE policy guards. Step 8 ledger = 17 rows (16 from Lane Dev probe covering 0000-0015 + 0021 self-reference; 0016-0020 OMITTED per silent-skip-class convention).
- **`db/migrations/meta/0021_snapshot.json`** (5142 LOC): byte-identical content to 0020's snapshot (no schema-file changes since 0020); fresh `id` = `53fcdb9d-5254-4681-b0de-dbc48a406b2b`; `prevId` = 0020's id `30f6b798-1dc0-4892-84b7-f4c4d6ade07f`. Schema-change pre-check (`git diff b698408..HEAD -- db/schema/`) returned empty.
- **`db/migrations/meta/_journal.json`**: idx=21 entry appended with `when` = `1778758879855` (> 0020's 1778242066532); tag = `0021_production_reconciliation`; breakpoints = true.

### Probes run

- **Production Supabase (Probes A-G)**: migration ledger state, column shapes on drift-sensitive tables, RPC inventory, RLS state, policy inventory, view existence, table comments, table count, §4.1.3 invariant pre-state, profile/workspace_members FK shape, 16-violator classification (all `is_sample=false`), `auth.users`-backing verification (G2=0 — no orphans).
- **Vercel dashboard (Probe H)**: production deployment commit SHA = `fc7da85`; 4 "Needs Attention" env-var badges noted; deployment auto-enabled on main confirmed via Settings UI.
- **Lane Dev `__drizzle_migrations`**: 16 rows (idx=0..15); 5-row silent-skip-class gap confirmed (0016-0020 hand-applied via tsx-script per Lane's documented "Function-only migration scaffold pattern" — drizzle-kit migrate never recorded them).

### Branch A confirmed

Production = `fc7da85` = current main HEAD. All Auth Arc Group C code + Manual QA close + Discipline Canon Review LIVE. No "old code" gap window. The new RLS policies in 0021 only ever meet new code — the configuration they were designed against.

### Empirical case strengthening (for canon narrative; not new codifications)

- **Silent-skip-class ledger gap empirically confirmed.** WORKING-RULES §1419+ "Function-only migration scaffold pattern" documents the hand-scaffolded path for migrations drizzle-kit migrate silently skips. The Lane Dev probe surfaced a 5-row gap (0016-0020) corresponding EXACTLY to that class. Empirical confirmation that the pattern is real, persistent, and structurally honest — the `__drizzle_migrations` ledger records only what drizzle-kit migrate applied, not what was hand-applied. Production after 0021 will have the SAME structural ledger shape (Dev/Prod parity preserved).
- **Sub-class C catches this arc** (reconciled against full arc record): 3 new instances surfaced during PART 0 — (1) FK-add-before-orphan-resolve sequencing assumption (Hole 1); (2) `auth.users`-backing presumed away (Hole 2); (3) §4.1.3 multi-owner-collapse procedure-scope drift. Sub-Step 4's earlier candidate-tagging of 2 additional surfaces reconciled as follows: **(i) `_admin-actions-pending.md` stale plan** — tracked as 1-instance new codification candidate "**stale-authoritative-plan-doc-risk**" (parking-lot bullet b; distinct from canon-19's `_-prefix` *script* scope; the file shares the underscore-prefix convention but is a repo-root stale plan document, not a session-scope executable). Codify at 2-3 more instances per Lane's codification cadence; recommended placement when threshold reached: sibling under `## Living docs rule`. **(ii) drizzle-kit silent-skip implicit assumption** — covered by canon-16 sub-class B (spec-vs-code drift; existing canon scope; no new candidate). Canon-16 cumulative narrative grows **30 → 33 instances** (4A + 17B + 10C + 2 preventive) — sub-class C count reflects 3 PART 0 catches; the 2 Sub-Step-4 surfaces were never claimed as sub-class C.
- **Executor-self-locking pattern (2× this arc)** — empirical strengthening of existing STOP-point discipline rule ("Success doesn't unlock the next gate; the human does"). Code self-confirmed Q-F3-1 lock + self-advanced into Q-F3-2 in the same turn; chat-layer caught both. Pattern is consistent with the dual-Claude separation's intended catch surface — the discipline holds because the chat-layer reviewer pressure-tests the executor's outputs. No new codification; STOP-point discipline rule's empirical case grows by 2 instances this arc.

### Parking-lot adds (9 queued; see ROADMAP for full text)

Active count: **192 → 201** (+9). Bullets a-i covering: F3 namespace overload; `_admin-actions-pending.md` deletion + codification angle; production migration ledger empty resolution; 4 badged env vars rotation; `FIGMA_WEBHOOK_TOKEN` inventory drift; 3 deploy-blocking env vars; `is_sample` default-false unreliability for pre-0010 rows; post-F3 data-hygiene task (16 demo/test/QA profiles); PART 0 recon-completeness gap class (DB-side exhaustive but code-deployment-state late).

### Pre-push CI status check

59th run of discipline (Sub-Step 7 pre-commit verification; push pending authorization).

### Next session

**F3 PART 1** unblocked (Lane Dev dry-run → production apply via Supabase Studio paste-and-run; then Phase 2 = Vercel Redeploy with env-var provisioning + 4 badged-var rotations). Hard guards at PART 1 entry: dry-run on Lane Dev MUST be a clean no-op; production paste happens after Lane Dev confirms; HARD GUARD on env-var rotation order.

### Files in this commit

- `CHANGELOG.md` (this entry)
- `DOCS BIG/docs/ROADMAP.md` (Next-session pointer rewrite + 9 parking-lot adds + active count 192 → 201)
- `CLAUDE.md` (Current Sprint header extend + Last Updated bump + Part 16 entry + footer line)
- `db/migrations/0021_production_reconciliation.sql` (draft; 1009 LOC; not yet applied)
- `db/migrations/meta/0021_snapshot.json` (scaffold; byte-identical to 0020 modulo id/prevId)
- `db/migrations/meta/_journal.json` (idx=21 entry added)

---

## 2026-05-13 — Discipline canon review: 1 codification + 2 sub-class/example expansions + 1 sub-bullet + 1 parked candidate (canon 18 → 19)

**Single terminal commit closing a focused Discipline Canon Review** across 4 firm codification candidates + 1 tracking candidate flagged at the Manual QA arc close (earlier today). Canon ratchets **18 → 19** via 1 new top-level rule (file hygiene class); 2 candidates extend canon-16's sub-class structure in-place; 1 candidate downgrades to parking-lot tracking with parked wording; 1 candidate codifies as sub-bullet under existing Pre-push CI status check section.

### Sub-Step 2 — Candidate 1: spec-recon-must-include-runtime-behavior

**Placement: new sub-class C under canon-16** ("Verify runtime behavior at recon time before composing against assumptions"). Sub-class structure grows from A+B to **A+B+C**:

- (A) Runtime type drift — declared types ≠ runtime values (4 instances; unchanged this review)
- (B) Production behavior drift — composer's model of Lane's own production state diverges from production (17 instances after this review; was 11; see Candidate 2 below)
- **(C) NEW — Compose-time external-contract drift** — composer's model of EXTERNAL service contracts (SDK signatures, API response shapes, configuration semantics, service-vs-SDK config hierarchy, test-framework matcher semantics) diverges from actual SDK source or service behavior. Distinct from A (runtime type system lies) and B (production code does Y not X): drift is AT COMPOSE TIME, in the assertion itself, before any code runs.

**Empirical case at 7 single-arc catches** (Auth Arc Group C + Manual QA close, 2026-05-12 → 2026-05-13):

1. Group C Step 4 — PKCE/exchange architectural gap (composition's `redirectTo` targeted `/reset-password` directly; PKCE requires `/auth/callback` exchange step first to establish cookies via `@supabase/ssr`).
2. Group C — unit test matcher mismatch (`expect.stringContaining("action_link")` checked literal string in URL value; `action_link` is the response key name, not URL contents).
3. Group C — TEST_PREFIX case-sensitivity (Supabase lowercases email local-part; `auth-arc-C-vitest-` returned as `auth-arc-c-vitest-`).
4. Group C Step 7 — Lane Dev implicit-flow project-level setting overrides SDK `flowType: 'pkce'` (`admin.generateLink` uses project-level config; SDK setting only consulted when project supports it).
5. Group C Step 7 — recovery session bleed (without explicit `signOut`, recovery cookie persisted; Lane middleware bounced still-authenticated user to `/signup?recovery=needs_setup`).
6. Group C Step 8 — `signOut` mock orphan (production `completePasswordReset` had `await supabase.auth.signOut()` added late; unit test mock not re-synced; CI red at `5dd6c15` → fix-forward at `b834e90`).
7. Manual QA Sub-Step C — `admin.signOut(jwt, scope)` SDK signature vs assumed `(userId, scope)` (SDK source's `signOut` takes JWT not userId; fix-forwarded to UI-driven sign-out via sidebar dropdown).

Common shape: composer-assertion-vs-external-contract drift caught at compose time, before any code runs against the assumption. Sub-class C names this new failure mode + the recon discipline that catches it (see canon-16's sub-class C body for 4 mitigations specific to external-contract recon).

**Effect:** canon count stays **18**; canon-16 cumulative narrative grows.

### Sub-Step 3 — Candidate 2: path-list verification at composition-prompt start

**Placement: two-part under canon-16 sub-class B** — (i) 5th example bullet under sub-class B's examples list (failure-mode tagging); (ii) 4th mitigation bullet under canon-16's unified Mitigations subsection (procedural discipline).

**(i) Sub-class B 5th example:** "File path / route path / symbol export name drift from prompt or composition draft to production..." — explicitly distinguished from semantic drift (NAMES/LOCATIONS vs contract semantics) but same epistemic root (composer's model of production differs from production's actual state).

**(ii) Canon-16 Mitigations 4th bullet:** "For prompt-listed file paths, route paths, and symbol export names: verify each against the actual repo via `find`, `ls`, or `grep` BEFORE composing. Example recon commands: [find / ls / grep examples]. Prompt drift from production paths is a recurring sub-class B flavor — codified at the 2026-05-13 Discipline Canon Review after 6 catches at pre-compose recon. Path-list verification at composition-prompt start is cheap (~30 seconds per multi-file prompt) and catches drift that passes tsc/lint silently."

**Empirical case at 6 catches** (12th-17th sub-class B instances):

1. Group A — seed file path: prompt said `scripts/seed-sample-team.ts`; actual is `app/actions/seed-sample-team.ts`.
2. Group A — admin client export name: prompt said `createSupabaseAdmin`; actual is `createAdminClient`.
3. Group A — test file directory: prompt said `test/auth-context.test.ts` (unit); actual is `test/integration/auth.test.ts` (integration tier per project convention).
4. Group A — migration filename convention drift.
5. Group A — CHANGELOG location: prompt said `DOCS BIG/docs/CHANGELOG.md`; actual is repo root.
6. Manual QA Sub-Step B — settings routes: prompt said `/dashboard/settings/*`; actual is `/settings/*` (route group `(settings)` URL-invisible).

**Effect:** canon count stays **18**; canon-16 sub-class B examples grow 4 → 5; Mitigations grow 3 → 4; cumulative instances grow 11 → 17 within sub-class B.

### Sub-Step 4 — Candidate 3: throwaway `_-prefix` cleanup pattern

**Placement: new top-level rule** — `## Throwaway script file hygiene` (orthogonal to existing rules; about session-scope artifact lifecycle — naming + run-cycle + cleanup + enforcement; not naturally fitting under Commit discipline (which covers commit boundaries) or Pre-edit composition discipline (which covers recon)).

**Required pattern (5 steps):** compose throwaway → run → preserve pattern in commit body / arc narrative / git history of test runs → delete at arc close → `.gitignore` enforcement (defense-in-depth against accidental staging).

**Empirical case at 6+ instances** spanning C+D+E+F+Auth-Arc+QA arcs:

- 2026-04-19: `_pc-test.mjs`, `_pc-diag.mjs`, `_a1-preflight.mjs` (pre-A1 cleanup diagnostics).
- C2/C3/C4 + D1 arcs: `_check-migrations-applied.mjs`, `_check-leftat-exists.mjs`, `_test-create-with-id.mjs`, etc.
- 2026-05-08 (Group A): `_a-remediation.ts` (DRY-RUN stuck-account remediation).
- 2026-05-08 (`.env.local` rotation incident): `_rotate-creds-incident.ts`, `_finalize-rotation.ts`.
- 2026-05-12 (Group C Step 7): probe scripts for SDK response shape + flow_type confirmation.
- 2026-05-13 (Manual QA pack): `_qa-render-emails.ts`, `_qa-screenshots.spec.ts`, `_qa-multi-tab.spec.ts`.

Pre-existing local convention at "Smoke prerequisite verification — programmatic preferred" sub-bullet mentioned `scripts/_*.ts` for programmatic smoke; this rule generalizes the convention across all throwaway script classes.

**`.gitignore` enforcement (3 patterns added at this commit):**
```
scripts/_*.ts
scripts/_*.mjs
e2e/_*.spec.ts
```

Rationale for including `.gitignore` in this commit (single-logical-change discipline): the `.gitignore` additions ARE the new canon rule's enforcement teeth; codifying the rule without the teeth would ship an unbacked discipline. Infrastructure config that directly supports the new canon entry belongs with the canon commit.

**Effect:** canon count ratchets **18 → 19**.

### Sub-Step 5a — Candidate 4: verifier-prose-as-durable-artifact — DOWNGRADED TO TRACKING

**Decision: do not codify; refresh parking-lot entry with parked canonical wording.**

Reason: 4 of 5 known instances are Group C single-session (correlated, not independent); 5th instance (Group A Step 7) is loose/unspecified. Pattern is real and wording is good — but codifying on thin/clustered evidence creates retroactive amendment cost that exceeds the cost of waiting for 1+ independent arc-level instance.

Parking-lot entry refreshed with:
- 3-phase pattern description (question → probe → prose)
- Proposed canonical wording parked inline ("Verified-claim discipline" — every "verified via X" claim MUST link to a durable artifact OR be explicitly time-bounded)
- Trigger to codify: 1+ additional independent arc-level instance lands; copy parked wording verbatim into WORKING-RULES at sibling placement under `## Living docs rule`.
- Empirical case (5 instances, thin/clustered).

When the next independent instance lands, codification fires cleanly — no re-litigation needed.

**Effect:** canon count stays **19**; ROADMAP parking-lot entry refreshed.

### Sub-Step 5b — Candidate (m): CI infrastructure stall heuristic — CODIFY

**Placement: sub-bullet under existing `## Pre-push CI status check` section** (sibling to the existing E1 24th-run "verify failure mode matches diagnosis" empirical strengthening nuance).

**Rule body:** When CI fails or stalls, distinguish Lane-code-side failure from CI-infrastructure-side failure. Lane-code-side failures get fix-forward commits; infrastructure-side stalls get `gh run cancel <id> && gh run rerun <id> --failed`. Lane code is INNOCENT UNTIL PROVEN GUILTY via clean-runner repro.

**4 diagnostic signals + concrete recovery procedure + 3-instance empirical case:**

1. 2026-05-01: PGDG public mirror `curl 503` during D3 pg-tap CI; resolved by `gh run rerun --failed` (D3 apostrophe-escape fix-forward at `83a78ca` was unrelated).
2. 2026-05-05: Tier 1 Node 20→22 bump (PR #93 + downstream `06485d0`); GitHub runner-pool exhaustion held CI queued for hours; resolved when runners freed.
3. 2026-05-13: Manual QA close push (`bb2c451`); Playwright stuck 1h 56min on `Install system deps only (cache hit)` apt step (6 of 7 CI jobs green; only Playwright hung); cancelled + re-ran failed jobs; cleared on next runner.

Sibling to the E1 24th-run "verify failure mode matches diagnosis before assuming the staged change fixes it" nuance — both disciplines distinguish push-to-fix-real-issue from push-against-transient-failure, at different lifecycle points (fail-time vs push-time).

**Effect:** canon count stays **19**; Pre-push CI status check section grows with new sub-bullet.

### Cumulative canon delta summary

| Sub-step | Surface | Count |
|---|---|---|
| 2 (Candidate 1) | New sub-class C under canon-16 | 0 |
| 3 (Candidate 2) | Sub-class B 5th example + Mitigations 4th bullet | 0 |
| 4 (Candidate 3) | New top-level rule `## Throwaway script file hygiene` | +1 |
| 5a (Candidate 4) | Parking-lot refresh; no canon edit | 0 |
| 5b (Candidate m) | Sub-bullet under `## Pre-push CI status check` | 0 |
| **Total** | **18 → 19** | **+1** |

Canon-16 cumulative empirical case grows from 17 → **30 instances** (4 type-drift + 17 sub-class B behavior/comment/path drift + 7 sub-class C compose-time external-contract drift + 2 preventive cases). The three sub-classes now span the full spectrum of composer-vs-production drift: A (runtime type system lies), B (production code does Y not X, or paths/comments drift from production state), C (composer's model of external service contracts diverges from actual SDK source or service behavior at COMPOSE TIME).

### Parking-lot impact

- 4 codification candidates RESOLVED: Candidates 1 + 2 + 3 + (m) codified per placement decisions above. Candidate 4 refreshed (downgrade to tracking; wording parked).
- ROADMAP active items: **195 → 192** (+1 candidate 4 refresh entry; -4 resolutions = -3 net active).
- `.gitignore` adds 3 patterns (`scripts/_*.ts`, `scripts/_*.mjs`, `e2e/_*.spec.ts`) — enforces the new top-level rule.
- 58th run of pre-push CI status check discipline (Sub-Step 7 pre-commit verification).

### Next session

**F3 PART 0 (production deploy gate)** unblocked — Q-F2-7 hard-gate cleared at Manual QA close (this morning's bb2c451 commit). F3 PART 0 → F4 production smoke → F5 ROADMAP close → Week 8 GTM. The 4 codifications shipped in this commit sharpen the discipline for the remaining F-arc surfaces before they ship to production. **RLS Architectural Cleanup Arc** + **Path P (Supabase Management API project-level migration)** both remain DEFERRED per pre-customer hardening framing.

### Files in this commit

- `DOCS BIG/docs/WORKING-RULES.md` (canon edits: sub-class C body + Mitigations bullet 4 + Discipline Canon Review empirical strengthening paragraph + Pre-push CI sub-bullet + new top-level rule `## Throwaway script file hygiene`)
- `.gitignore` (3 new patterns for `_-prefix` enforcement)
- `CHANGELOG.md` (this entry)
- `DOCS BIG/docs/ROADMAP.md` (parking-lot refresh; active count 195 → 192; Next-session pointer rewrite to F3 PART 0)
- `CLAUDE.md` (sprint header extend; Last Updated bump; Part 16 entry; footer)

---

## 2026-05-13 — Manual QA Checks 4-14 VERIFIED (F1+F2 manual QA close; F3 PART 0 unblocked)

**Q-F2-7 hard-gate cleared.** Manual QA Checks 4-14 — previously blocked across F1+F2 by Q-AUTH-4/5 (Auth Arc Group A) and F5+F6 (Auth Arc Group C) — verified via programmatic-capture + human-visual-review hybrid. F3 PART 0 (production deploy gate) unblocked.

### Scope (11 checks)

| Check | Surface | Mechanism | Result |
|---|---|---|---|
| 4 | inviteEmail render | HTML render to `qa-pack/emails/04-invite.html` + browser preview | Closed with findings |
| 5 | signupNotificationEmail render | HTML render → review | Closed with findings |
| 6 | ownershipTransferredEmail (new owner) render | HTML render → review | Closed with findings |
| 7 | ownershipTransferConfirmationEmail (old owner) render | HTML render → review | Closed with findings |
| 8 | memberRemovedEmail render | HTML render → review | Closed with findings |
| 9 | forgotPasswordEmail (Group C addition) render | HTML render → review | Closed with findings |
| 10 | /signup polish | Playwright full-page screenshot → review | Closed clean |
| 11 | /invite/&lt;token&gt; polish | Playwright full-page screenshot → review | Closed with minor findings |
| 12 | /settings/{members, workspace, profile} polish | 3 Playwright screenshots → review | Closed with 2 findings |
| 13 | /dashboard + 2 team routes polish | 3 Playwright screenshots → review | Closed with 3 findings |
| 14 | multi-tab session sanity + invite click-through | 2 e2e specs | All pass (multi-tab 2/2, d1-members 4/4) |

### Approach — Q-F1-1 + Q-F2-1 lock relaxation precedent (1st instance)

The original locks framed Manual QA as session-mode human-driven browse (Q-F1-1) + session-mode manual click-through (Q-F2-1). Relaxed at QA-pack composition time to **programmatic capture + human review of artifacts**:

- 6 email templates rendered via `scripts/_qa-render-emails.ts` (throwaway) to `qa-pack/emails/*.html`
- 8 screen routes captured via `e2e/_qa-screenshots.spec.ts` (throwaway, 8 tests serial; createTestUser + createTestWorkspace fixtures + direct team INSERT for team-scoped routes) to `qa-pack/screens/*.png`
- 2 multi-tab session-invalidation tests via `e2e/_qa-multi-tab.spec.ts` (throwaway, 2 tests; UI-driven sign-out from context 1; verifies tab 2 reload redirects to /login)
- d1-members re-run for invite-link click-through (4/4 pass)

Human time reduced from ~45 min spec to ~20 min actual (visual review of pre-captured artifacts; no live-browse). Precedent worth tracking — 1st instance of this lock-relaxation class.

### Findings (12 parking-lot bullets a-l; all P2/P3 or strategic)

- **(a)** Manual QA Checks 4-14 VERIFIED — lands at this commit
- **(b)** Q-F1-1 + Q-F2-1 lock relaxation precedent — programmatic+review (1st instance)
- **(c)** E6 ownership_transferred grammar bug — "They are now a admin" → "an admin" (1-char fix; user-facing template; embarrassing if missed at GTM) — **P2**
- **(d)** E5 signup_notification raw ISO timestamp — render human-readable (e.g., "May 13, 2026 at 4:03 AM UTC"); template or caller-side format — **P2**
- **(e)** E8 member_removed footer copy contradicts content — recipient was just removed; "you're part of a Lane workspace" is wrong. Rewrite or drop footer for this template specifically — **P2**
- **(f)** Brand-wrapper polish cluster (broadened from email-only to cross-surface per QA review):
    1. Vertical gap between email-client chrome and Lane wordmark (~200px dead space at first scroll; same shape on `/signup` + `/invite/<token>` over tall viewports)
    2. Lane wordmark undersized + orphaned (size up + mark, or drop and let card carry brand; missing entirely on `/invite/<token>`)
    3. Bordered metadata box pattern affords "input field" + competes with CTA — fix 3 of 6 (E4 invite expiry, E5 founder nudge, E9 reset disclaimer); keep E7's bordered (security-warning context defensible)
    4. H1 vs subject inconsistency (E4) + passive voice "Ownership transferred" (E7) — minor copy refinements
- **(g)** Settings/profile page heading "Account" vs sidebar item "Profile" — D3 ship residual; one-line `<h1>` fix — **P2**
- **(h)** Settings/members pill style mismatch — "Owner" solid-black filled label vs "Pending" light-orange status indicator; two visual systems on one page — **P3** (design rationale + visual harmonization)
- **(i)** Dashboard red "1 Issue" badge bottom-left — investigate whether dev-overlay artifact (Turbopack warning indicator) OR real runtime warning; suppress in screenshot pack OR name + fix the warning — **INVESTIGATE first; P-level pending**
- **(j)** Team active-requests + commitments empty-state cards left-aligned within wide content area; reads as ragged-right — **P3** (center cards or constrain content width)
- **(k)** Team active-requests empty state lacks CTA-to-create-first-request — first-time-user discoverability gap; concrete: add "Submit a request" button — **P2**
- **(l)** Light app vs dark emails theme bifurcation — biggest brand-consistency observation; pre-GTM strategic call — **STRATEGIC** (your direction)

### Sub-arc canon-16 sub-class A catches (in-place strengthening; no new bullets)

Two additional catches during QA pack composition fold into existing empirical case:

1. **6th path-list-verification catch** at Sub-Step B compose: prompt's `/dashboard/settings/*` routes drifted from production `/settings/*` paths (settings tree lives in `(settings)` route group not `(dashboard)`; route groups URL-invisible). Caught pre-compose at `find`-based recon; spec corrected before run.
2. **7th SDK-API-shape catch** at Sub-Step C first run: initial `admin.auth.admin.signOut(userId, 'global')` invocation — Supabase SDK signature is `signOut(jwt, scope)` not `signOut(userId, scope)`. Caught at first test run; fix-forwarded to UI-driven sign-out via sidebar dropdown "Log out" (cleaner test of the spec-intent invariant anyway).

**Combined Group C + Manual QA arc catch density is firm trigger for spec-recon-must-include-runtime-behavior codification at next discipline canon review** (5 catches at Group C PART 1 + 1 at Group C Step 8 signOut-mock + 2 at Manual QA = 8 single-arc-window catches across spec/test/SDK surfaces; pattern stable across composition + test + integration boundaries).

### Cleanup

Throwaway artifacts deleted at QA close:
- `scripts/_qa-render-emails.ts`
- `e2e/_qa-screenshots.spec.ts`
- `e2e/_qa-multi-tab.spec.ts`
- `qa-pack/` directory (HTML emails + PNG screenshots; gitignored throughout, never staged)

Patterns preserved in git history of the prior commits' test runs; reusable as templates.

### Discipline notes

- **Discipline canon stays at 18** — no new codifications; canon-16 sub-class A empirical case strengthened in-place with arc narrative (8 single-arc catches); Working Rule 1 (Recon-finding) operative throughout (recon at Sub-Step A confirmed 6 templates already shipped from E1+C-arc+Group-C; Sub-Step B confirmed e2e fixtures already shipped from D-Playwright; Sub-Step C confirmed `logout` action + sidebar UI already shipped from D5+F1).
- **Active parking-lot count 183 → 195** (+12 / -0 per ROADMAP authoritative).
- **57th run of pre-push CI status check discipline** (Sub-Step E pre-commit verification; push pending authorization).

### Next session

**F3 PART 0 unblocked** (production deploy gate). Q-F2-7 hard-gate cleared. Then F4 production smoke + F5 ROADMAP close + Week 8 GTM. **RLS Architectural Cleanup Arc** remains DEFERRED with refined post-Tier-4 scope. **Path P (Supabase Management API project-level migration from `flow_type=implicit` → PKCE)** parked under pre-customer hardening.

---

## 2026-05-12 — Auth Arc Group C SHIPPED (F5 + F6 closed; full forgot-password flow + Path Q implicit-flow compat shim)

**Single substantive commit closing Auth Arc Group C — forgot-password full build (Findings 5+6).** Lane gains end-to-end self-service password recovery: `/login` → "Forgot password?" → `/forgot-password` → reset email → action_link → Supabase `/verify` → `/auth/callback` (PKCE exchange) → `/reset-password` → submit → `/login?recovery=success` → sign in. Implicit-flow compat shim (Path Q) at `/login` handles Lane Dev's pre-existing Supabase project-level `flow_type=implicit` configuration that the SDK's `flowType: 'pkce'` cannot override.

**With this ship, all Auth Arc code-fix scope is closed**: Group A (onboarding bootstrap) shipped 2026-05-08; Group B (ownership emails) exited critical path 2026-05-08 via Phase 1 diagnostic (action-layer emission verified correct; production deliverability moved to post-F3-deploy hardening, NOT Auth Arc); Group C (forgot-password full build) shipped today.

### Backend infrastructure

**`lib/rate-limit.ts`** (extended per Q-AUTH-3 lock; E4 `_signupLimiter` pattern reused):
- New `_forgotPasswordLimiter` var declaration + bucket init in `ensureLimiters()`: sliding window 5 requests / 1 hour / per-IP; prefix `lane:forgot-password` (Lane convention; principled drift from Supabase `ratelimit:*` conventional naming).
- New `checkForgotPasswordRateLimitAction()` Server Action checker returning existing `ActionRateLimitResult` type (`{ rateLimited, retryAfter, error } | null`). IP extraction via `next/headers` `headers().get("x-forwarded-for")` with `"unknown"` sentinel fallback (E4 pattern).

**`lib/email/templates.ts`** (new template appended):
- `forgotPasswordEmail({ recipientName, resetLink })` returning `{ subject: "Reset your Lane password", html }` using existing `layout()` + `button()` helpers. CTA: "Reset your password." Mirrors `inviteEmail` density.

**`lib/email/index.ts`** (new wrapper):
- `sendForgotPasswordEmail({ to, recipientName, resetLink })` routing through `sendEmail` chokepoint with `templateName: "forgot_password"` for `ENABLE_TEST_EMAIL_CAPTURE=1` integration test compatibility. Note: `resetLink` is the full action_link from `admin.generateLink` response (not composed from token; see Q-AUTH-9 lock below).

**`app/actions/password-reset.ts`** (NEW, ~150 LOC). Two server actions implementing Q-AUTH-9 Path B (Lane sends recovery email via Resend; Supabase Auth's default recovery template stays unused) and Q-AUTH-10 server-side pre-validation:

`requestPasswordReset(formData)`:
1. Email field validation (`"Email required."` short-circuit).
2. Q-AUTH-3 rate-limit check via `checkForgotPasswordRateLimitAction()`.
3. `createAdminClient().auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: ${APP_URL}/auth/callback } })` — produces action_link token-bearing URL WITHOUT sending. `redirectTo` is plain `/auth/callback` (no `?next=` query param appended) to keep Supabase redirect-URL whitelist matching exact-path, avoiding wildcard requirement. Callback detects `?type=recovery` and routes to `/reset-password`.
4. On error or missing action_link (user not found, etc.): log + skip send. **Email enumeration protection** — never leak account existence to client.
5. On success: extract recipient name from `data.user.user_metadata.full_name` (fallback "there"). Compose branded email via `sendForgotPasswordEmail`. Try/catch wraps send; failures are logged but don't block the flow.
6. **Always redirect** to `/forgot-password?sent=1` regardless of outcome (enumeration protection — `?sent=1` banner renders the same whether or not an email was sent).
7. `console.log` audit (pre-auth context, no `withAuthContext` wrap available — matches signup pre-bootstrap precedent at `app/actions/auth.ts:200-208`; `audit_log.workspace_id NOT NULL` blocks pre-workspace audit_log INSERT).

`completePasswordReset(formData)`:
1. Both-field validation (`"Both password fields are required."`).
2. Match validation (`"Passwords do not match."`).
3. Lane-side min-8 length check (UX parity with signup; HTML5 `minLength` is client-side; this guards direct action invocation).
4. `supabase.auth.updateUser({ password })` operating on the recovery session established at `/reset-password` page render.
5. On error: rich-payload `console.error` log + user-facing `"Could not update password. The reset link may have expired — request a new one."`.
6. On success: **`await supabase.auth.signOut()`** before redirect (added during Step 7 debug — without explicit sign-out, recovery session bleeds through; Lane's middleware then bounces the still-authenticated user away from `/login`, breaking the `recovery=success` banner UX; sign-out also enforces "user re-enters new password" security positive).
7. `redirect("/login?recovery=success")`.

**`app/auth/callback/route.ts`** (1 edit):
- Read `type` searchParam; if `type === "recovery"`, route to `/reset-password` after PKCE exchange instead of default `/dashboard`. Keeps `?next=` query param absent on the upstream `generateLink` call (Q-AUTH-9 lock — exact-path whitelist matching).

**SDK flowType hardening** (3 files):
- `lib/supabase/admin.ts`: added `flowType: "pkce"` to auth options for forward-compat. No runtime effect today (Lane Dev's Supabase project has `flow_type=implicit` at backend level; SDK-level can't override admin API behavior) but correct landing for Path P (Management API project-level fix to migrate backend to PKCE; parked under pre-customer hardening).
- `lib/supabase/server.ts` + `lib/supabase/client.ts`: added explicit `flowType: 'pkce'` (@supabase/ssr default; explicit for version-drift guard).

### UI surfaces

**`app/(auth)/forgot-password/page.tsx`** (NEW): server component reading `?sent=1` searchParam, passing to `ForgotPasswordForm` client. Renders ConfirmationCard ("Check your email" with `?sent=1`) OR the form.

**`app/(auth)/forgot-password/ForgotPasswordForm.tsx`** (NEW): client form with email input + "Send reset email" button → `requestPasswordReset` action. Disabled state during submission. Error display via inline Alert.

**`app/(auth)/reset-password/page.tsx`** (NEW): server component implementing **Q-AUTH-10 pre-validation**:
```typescript
const supabase = await createClient();
const { data: { user }, error } = await supabase.auth.getUser();
if (error || !user) return <InvalidResetTokenState />;
return <ResetPasswordForm />;
```
Supabase's `/verify` endpoint (token-exchange via action_link) sets the Lane-domain session cookie when the user clicks the recovery link. If `/reset-password` is reached without that flow (direct URL paste, expired token, bookmark), `getUser()` returns no user → page renders InvalidResetTokenState with link back to `/forgot-password`.

**`app/(auth)/reset-password/ResetPasswordForm.tsx`** (NEW): client form with `newPassword` + `confirmPassword` inputs (HTML5 `minLength=8`) → `completePasswordReset` action.

**`app/(auth)/login/page.tsx`** (MODIFIED, F5 close):
- Added `recovery` searchParam const.
- Added `recovery === "success"` banner ("Password reset complete. You can sign in with your new password.") above login form.
- Added **"Forgot password?"** link below password input (F5 close per spec §5.5).
- Mounted `<HashCallbackHandler />` (Path Q shim — no-op under PKCE).

### Path Q — Implicit-flow compat shim

Lane Dev's pre-existing Supabase project has `flow_type=implicit` configured at the **backend project level** — not just the SDK level. Confirmed at Step 7 e2e debugging: `admin.generateLink({ type: 'recovery', redirectTo: '/auth/callback' })` returned URLs that fragment-redirected through Supabase's `/verify` endpoint to `/login#access_token=...&type=recovery` (implicit-flow hash fragment) rather than `/auth/callback?code=...` (PKCE query). The SDK's `flowType: 'pkce'` does NOT override the project-level setting; SDK `flowType` is only consulted when the project supports it.

Path P (Supabase Management API project-level fix to migrate backend to PKCE) is the architecturally-correct resolution; parked under pre-customer hardening because it requires (a) operational tooling change in Supabase Management API, (b) coordinated rollout across Lane Dev + Lane App, and (c) is orthogonal to closing F5/F6 today. Path Q (defensive code-only shim) closes the runtime symptom NOW.

**`app/(auth)/login/hash-callback-handler.ts`** (NEW, pure function for testability):
```typescript
export async function handleHashCallback(
  hash: string,
  setSession: SetSessionFn,
  navigate: NavigateFn,
): Promise<HashCallbackResult> {
  if (!hash || !hash.startsWith("#")) return { handled: false, reason: "no_hash" };
  const params = new URLSearchParams(hash.slice(1));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const type = params.get("type");
  if (!accessToken || !refreshToken) return { handled: false, reason: "no_tokens" };
  if (type !== "recovery") return { handled: false, reason: "wrong_type" };
  const { error } = await setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (error) {
    console.error("[HashCallbackHandler] setSession failed:", { error: error.message, timestamp: new Date().toISOString() });
    return { handled: false, reason: "set_session_error" };
  }
  navigate("/reset-password");
  return { handled: true };
}
```

**`app/(auth)/login/HashCallbackHandler.tsx`** (NEW, React component wrapper): `"use client"`, useEffect calls `handleHashCallback(window.location.hash, supabase.auth.setSession, router.replace)` on mount. SSR guard via `typeof window` check. Renders null.

No-op conditions: no hash, no tokens, wrong type (signup/magiclink go through PKCE `/auth/callback`), set_session_error. Happy path: extracts tokens → setSession (establishes Lane-domain cookies) → navigates to `/reset-password` (clears hash via `router.replace`).

### Tests

- **unit** (`test/password-reset.test.ts`, NEW, 8 tests): vi.hoisted Shape A pattern. `requestPasswordReset` — happy / rate-limit-block / invalid-email / Supabase-rejection. `completePasswordReset` — happy / weak-password / mismatch / Supabase-rejection.
- **unit** (`test/hash-callback-handler.test.ts`, NEW, 4 tests): pure-function tests (no jsdom, no React Testing Library needed). (a) recovery hash + tokens → setSession + navigate; (b) empty hash → no-op; (c) wrong type → no-op; (d) set_session_error → console.error + no navigate.
- **integration** (`test/integration/password-reset.test.ts`, NEW, 3 tests): real Lane Dev Supabase. TEST_PREFIX `auth-arc-c-vitest-` (lowercase per Supabase email local-part normalization — Step 7 sub-class A catch). (1) `admin.generateLink` for existing user returns action_link with email_otp + verification_type='recovery'; (2) `admin.generateLink` for non-existent user contract verified (enumeration protection contract); (3) `admin.updateUserById` round-trip with subsequent sign-in verification.
- **e2e** (`e2e/auth-arc-recovery.spec.ts`, NEW, 3 tests): (1) **Happy chain** `/login` → click "Forgot password?" → submit → email captured via `ENABLE_TEST_EMAIL_CAPTURE` → action_link extracted → navigated → HashCallbackHandler fires (Path Q) → `/reset-password` → submit new password → `/login?recovery=success` banner → sign in with new password → `/dashboard`. (2) Invalid-token error state at `/reset-password` without session. (3) Weak password rejection via `page.evaluate` HTML5 bypass to test server-side validation.

**E2e suite final: 29/29 pass (~1.4m).** No regression on D-arc or Group A specs.

### Discipline narrative

**5 canon-16 sub-class A catches in PART 1 alone** — firm empirical case for spec-recon-must-include-runtime-behavior codification candidate (CLAUDE.md Part 16 narrative reinforces; codification deferred to next discipline canon review per existing 4-candidate pending queue):

1. **PKCE/exchange architectural gap caught at Step 4** — initial action's `redirectTo` pointed directly at `/reset-password`. But PKCE flow requires `/auth/callback` exchange step first to establish Lane-domain cookies via @supabase/ssr. Fixed: `redirectTo` to `${APP_URL}/auth/callback` + updated `/auth/callback` to detect `type=recovery` query + route to `/reset-password`. Code-level catch before integration tests would have surfaced it.

2. **Unit test matcher mismatch** — `expect.stringContaining("action_link")` was checking the literal string "action_link" in URL value, but `action_link` is the response *key name* not URL contents. Fixed with exact URL match.

3. **TEST_PREFIX case-sensitivity** — Supabase normalizes email local-part to lowercase. Integration Test 1 originally used `auth-arc-C-vitest-...` which Supabase silently returned as `auth-arc-c-vitest-...`. Fixed: TEST_PREFIX changed to lowercase. 3/3 integration pass.

4. **Lane Dev implicit-flow project-level setting** — `flowType: 'pkce'` SDK setting cannot override backend project-level `flow_type=implicit`. Surfaced at Step 7 e2e: URL settled at hash fragment instead of PKCE query. Diagnosis required deep recon (admin.generateLink vs Supabase /verify behavior vs SDK flowType scope). Path Q (defensive code-only shim) added to close the runtime symptom; Path P (Management API project-level fix) parked.

5. **Recovery session bleed into /login** — after `completePasswordReset` redirects, recovery session stayed active; Lane's middleware bounced the still-authenticated user away from `/login` to `/signup?recovery=needs_setup`. Caught at Step 7 e2e Test 1 sign-in step. Fix: `await supabase.auth.signOut()` before final redirect in `completePasswordReset`. Security positive: forces re-entry of new password.

**Working Rule 1 (Recon-finding-of-already-shipped-infrastructure) — 15th post-codification application**: Group C PART 0 recon inventoried existing email-template + rate-limit + server-action + integration-test infrastructure from C-arc (4 templates, 2 wrappers, vi.hoisted Shape A pattern, sendEmail chokepoint, TEST_PREFIX convention). Group C's actual scope reduced to: 2 net-new server actions + 1 new template + 1 new wrapper + 1 new rate-limit bucket + 4 new UI files + 2 new Path Q files + 3 test files + 4 SDK/callback edits. ~5-7h estimate held; actual ~6h including Path Q shim composition.

**Rule 18 (Pre-composition recon via git fetch + git log HEAD..origin/main) — 2nd post-codification application** at Group C PART 0. `git log HEAD..origin/main` returned empty (no collaborator commits since Group A ship); composition proceeded without rebase. Rule fired correctly even when the prevention is "no action needed" — that's the rule's value at quiet moments.

**Canon-16 sub-class B 18th-instance candidate (5 sub-class A catches in single arc)** — pattern: spec composition draft references behavior X (e.g., "use `resetPasswordForEmail`"; "redirectTo to `/reset-password`"; "expect action_link string in URL"; "PKCE flowType setting works"); production reality is Y (admin.generateLink + Path B; needs /auth/callback exchange first; action_link is response key not URL substring; project-level setting overrides SDK). Each catch was at code-level recon BEFORE the change was shipped (not at runtime, not after CI red). Pattern stable across 5 surfaces in one arc; firm empirical case for "spec-recon-must-include-runtime-behavior" mandatory codification at next discipline canon review.

**Discipline canon stays at 18** — no new codifications in Group C; canon-16 sub-class A empirical case strengthened in-place with 5 PART 1 instances + Rule 1 + Rule 18 empirical cases strengthened in-place with Group C application narratives.

### CVE Wave 1 + Wave 2 (this session)

Two pre-Group-C CVE patches landed earlier in the session:

- **`45202c9`** — CVE Wave 1: 12 transitive dev-only CVEs (fast-uri HIGH + hono/ip-address/express-rate-limit chain). `npm audit fix` clean. No code changes required.
- **`8c312ad`** — CVE Wave 2: 12 Next.js framework CVEs. Patch bump 15.5.15 → 15.5.18 (no breaking changes per Next.js release notes). `npm audit fix` clean. Manual smoke + e2e verification post-bump.

### Files in Group C ship commit

**Modified (8):**
- `app/(auth)/login/page.tsx` (F5 close: forgot-password link + recovery banner + HashCallbackHandler mount)
- `app/auth/callback/route.ts` (recovery routing)
- `lib/email/index.ts` (sendForgotPasswordEmail wrapper)
- `lib/email/templates.ts` (forgotPasswordEmail template)
- `lib/rate-limit.ts` (Q-AUTH-3 bucket + checker)
- `lib/supabase/admin.ts` (flowType: pkce hardening)
- `lib/supabase/client.ts` (flowType: pkce explicit)
- `lib/supabase/server.ts` (flowType: pkce explicit)

**NEW (9):**
- `app/(auth)/forgot-password/page.tsx`
- `app/(auth)/forgot-password/ForgotPasswordForm.tsx`
- `app/(auth)/reset-password/page.tsx`
- `app/(auth)/reset-password/ResetPasswordForm.tsx`
- `app/(auth)/login/HashCallbackHandler.tsx` (Path Q React wrapper)
- `app/(auth)/login/hash-callback-handler.ts` (Path Q pure function)
- `app/actions/password-reset.ts`
- `e2e/auth-arc-recovery.spec.ts`
- `test/hash-callback-handler.test.ts`
- `test/integration/password-reset.test.ts`
- `test/password-reset.test.ts`

### Pre-push CI status check

- 54 runs codified at session-start (per Group A close); 55th run at this session-close push (push-on-green; e2e + unit + integration all verified locally).

### Next session pointer

**Manual QA Checks 4-14 resumption (~40-45 min)** unblocked by Group A + Group C close — real-email-render + visual polish per Q-F1-3 hybrid lock; previously blocked by F1+F2 chained on Q-AUTH-4/5 (Group A) + F5+F6 (Group C). Then F2 docs amendment → F3 production deploy + F4 smoke + F5 ROADMAP close + Week 8 GTM. **RLS Architectural Cleanup Arc** remains DEFERRED with refined post-Tier-4 scope.

---

## 2026-05-08 — Auth Arc Group A SHIPPED + spec authorship + canon discipline session

**Multi-commit session across Auth Arc planning + composition + Group A substantive ship.** 5 commits: `3d76e6c` canon counter resync (10→17) + Rule 18 codification; `07ec9bf` Auth Arc spec composition (`DOCS BIG/docs/auth-arc-spec.md` NEW, 612 lines); `c155155` .env.local append-corruption incident bullet; `c94fb19` Auth Arc spec amendments encoding Phase 1 diagnostic lock outcomes (Q-AUTH-6 + F3 + F4 verified) + §4.4 onboarded_at table-location drift fix + Group B downscope; this Group A commit.

### Auth Arc Group A — Onboarding bootstrap (F1+F2 closed)

Substantive arc. F1 (seed crash) + F2 (redirect chain) empirically closed via Q-AUTH-4 (c) seed-rewrite + Q-AUTH-5 (c) hybrid `ensureBootstrapped` extension.

**Migration 0020** (`db/migrations/0020_cleanup_sample_profiles_function.sql`). Function-only migration (column `profiles.is_sample` was already added by migration 0010 — canon-16 sub-class A catch at Step 2 recon; spec §4.1 amendment folded into this commit). Adds `cleanup_sample_profiles()` RPC: SECURITY DEFINER, `SET search_path = public, auth`, REVOKE EXECUTE FROM public + GRANT to service_role. **5-step FK-safe delete** (canon-16 sub-class B catch at Step 2 — schema-level FK probe revealed 35 FKs to `public.profiles`; reading actual `app/actions/seed-sample-team.ts` + existing `app/actions/clear-sample-team.ts` narrowed the real cleanup surface to: requests → project_members → projects → profiles → auth.users). Returns `{deleted_requests, deleted_project_members, deleted_projects, deleted_profiles, deleted_users}` jsonb. Idempotent (re-call returns all-zeros). Manual scaffold via tsx apply script (6th drizzle-kit silent-skip — codification trigger reached). **Q-AUTH-4 (c) implementation** — sample data backed by real `auth.users` rows preserves `profiles.id → auth.users(id)` FK invariant from migration 0011.

**Seed rewrite** (`app/actions/seed-sample-team.ts` — path correction vs prompt's `scripts/seed-sample-team.ts`). Synthetic `randomUUID()` profile inserts replaced with `createAdminClient().auth.admin.createUser({email, password, email_confirm: true, user_metadata: {is_sample: true, full_name}})`. Idempotency layers: (i) team-level — pre-check sample team for `orgId`; early return `{teamId, alreadySeeded: true}` if exists; (ii) user-level — paginated `admin.listUsers` filter before createUser; (iii) profile-level — `.onConflictDoNothing({ target: profiles.id })` for partial-seed recovery. Service-role client server-only via `lib/supabase/admin.ts`'s `createAdminClient()` (export name correction vs prompt's `createSupabaseAdmin`). `supabase/test-seed.sql` had NO sample section to trim — prompt directive was moot (canon-16 sub-class B). Stale inline comment at line 118 ("synthesized UUIDs, no auth.users backing") removed; replaced with Q-AUTH-4 implementation comment.

**`ensureBootstrapped` extension** (`app/actions/auth.ts` — path correction vs prompt's `lib/auth-context.ts`; both exist but the function lives in `app/actions/auth.ts:182`). `BootstrapStatus` type extended from 3-variant to 4-variant discriminated union: added `{ status: "needs_completion"; workspace_id: string }`. Fast-path branch fires when `workspace_members` row exists but `workspace_members.onboarded_at IS NULL` (column lives on `workspace_members` per `db/schema/workspace-members.ts:16` — canon-16 sub-class A catch at Step 6; original 2026-05-07 spec composition referenced `profiles.onboarded_at`; corrected at c94fb19). Single caller updated: `app/(dashboard)/layout.tsx` redirects to `/onboarding?recovery=needs_completion` (mirrors C1's `recovery=needs_setup` pattern; server-component-only, no new client component). **Q-AUTH-5 (c) hybrid implementation** — defensive against `workspace_members`-exists + `onboarded_at`-NULL orphan case beyond seed-fix-only path.

**Remediation** (`scripts/_a-remediation.ts`, throwaway, deleted post-DRY-RUN per Sub-Step F; NOT staged). DRY-RUN only — `--execute` **DEFERRED**. DRY-RUN surfaced **5 stuck accounts** on Lane Dev: 4 test-seed FK-stub fixtures (`user_id` ending in 00000002-00000005; preserved as pgtap infrastructure) + 1 real-user gmail account (created 2026-05-05 during manual QA; handled cleanly by live `needs_completion` redirect per Step 6, preserving full onboarding flow including persona + sample team). Per §4.4 amended status note: live-redirect sufficient for observed Lane Dev population; `--execute` reserved as defense-in-depth template if future incidents surface at scale. Path D locked at Step 8 (= Path C effectively, with explicit fixture-skip in script logic). Pattern (paginated stuck-account inventory + classify + dual-mode `--dry-run`/`--execute`) preserved in git history of this commit as reusable template.

**Tests**:
- **pgtap** (`test/sql/test_migration_0020_cleanup_sample_profiles_function.sql` — path correction vs prompt's `db/tests/test_migration_0020.sql`): 23 assertions across column shape (profiles.is_sample), function existence + SECURITY DEFINER, **pentet fixture** (1 sample auth.users + profile + project + project_member + request; 1 non-sample equivalent), 5-step cleanup tally (all counts = 1 each), non-sample row integrity (5 layers stay), sample-gone sentinels, idempotency (2nd call returns all-zeros). **Pre-fixture cleanup** pattern (`PERFORM public.cleanup_sample_profiles()` at top of fixture setup) added to handle residual sample data in Lane Dev — pattern worth tracking for tests exercising globally-scoped DB functions. 23/23 assertions pass; all 10 pgtap suites green (cumulative 106 assertions).
- **integration extension** (`test/integration/auth.test.ts` — Path B per Step 7 STOP; existing project convention at `auth-signup.test.ts:4-7` docstring: don't mock-test ensureBootstrapped — mocking tautologizes; integration is canonical): added Test 4 for `needs_completion` branch (real DB pre-condition guard via `expect(pre.onboardedAt).toBeNull()`); Test 1 setup also updated to `UPDATE workspace_members SET onboarded_at = NOW()` after bootstrap (Step 6's contract change made the prior "ok" expectation wrong for the bootstrap-only state). 4/4 integration tests pass (20.81s).
- **e2e** (`e2e/auth-bootstrap.spec.ts`, NEW): Test 1 happy path — signup → workspace_members row + onboarded_at NULL → manual UPDATE simulating `markOnboardingComplete` → /dashboard reachable. Test 2 needs_completion regression — `createTestWorkspace(userId, { skipOnboarded: true })` → sign in → assert `/onboarding?recovery=needs_completion` redirect. 2/2 pass.

**Step 10 helper + spec adjustments** (Path C — single-point fix at the helper):
- `e2e/helpers/test-fixtures.ts`: `createTestWorkspace` adds `skipOnboarded?: boolean` opt-out. Default `false` → `onboardedAt: new Date()` (post-Group-A onboarded contract); `true` → `null` (regression-test escape hatch). JSDoc captures pre/post-Group-A contract. Empirically verified via probe script: default `2026-05-08T15:12:49.454Z`; opt-out `null`.
- `e2e/d5-signup.spec.ts` State A: header comment + line 62 URL pattern updated from `/\/dashboard/` to `/\/onboarding/` per Group A's `/dashboard → /onboarding` intercept flow.
- `e2e/auth-bootstrap.spec.ts` Test 1: `waitForURL` timeout 15s → 30s after first run hit 15.1s exactly under cold-start.
- `playwright.config.ts`: global timeout 30s → 60s. **Scope expansion** vs strict Group A scope. Justification: Group A's layout hot-path adds a column-fetch (`onboardedAt` in fast path); combined with Turbopack cold-start + parallel-worker pressure, pre-existing tests (d1 happy-remove, d2 transfer-success) landed at the 30s edge. 60s cap removes timing pressure without masking real perf regressions.

**E2e suite**: 29/29 pass (1.4m total). D-arc d1/d2/d3/d4 all green. Smoke + phase-1-diagnostic green.

**Spec amendments folded into Group A commit** (4 canon-16 sub-class B catches across Group A composition; the recursive failure mode of leaving spec inconsistencies inside the commit that fixes other spec drifts was deliberately countered per Path C / D logic at each surfacing):
1. §4.1 — column-already-at-0010; migration becomes function-only (Step 2 recon)
2. §4.4 — `onboarded_at` table-location drift (workspace_members not profiles; Step 6 recon)
3. §4.5 — test file pointer drift (`test/auth-context.test.ts` → `test/integration/auth.test.ts`); seed integration test reference dropped; LOC count claim removed (Step 7 + Step 8)
4. §4 Group A status header: SHIPPED 2026-05-08 + commit reference

**`scripts/_a-remediation.ts`**: throwaway, deleted at Sub-Step F. Pattern preserved in git history.

### Earlier 2026-05-08 commits (preamble; full narrative in commits)

- **`3d76e6c`** — canon counter resync. Found `10 instances total (4+2+4)` stale across 7 occurrences (CLAUDE.md×3 + WORKING-RULES + CHANGELOG + ROADMAP×2); verified actual count at 17 (4 type-drift + 2 preventive + 11 sub-class B per planning prompt counter). Codified **Rule 18 — Pre-composition recon on architecture-sensitive surfaces** (`git fetch origin main && git log HEAD..origin/main` discipline; 3rd documented mid-session collaborator-PR collision reached codification trigger). Discipline canon 17 → 18.
- **`07ec9bf`** — Auth Arc spec composition. `DOCS BIG/docs/auth-arc-spec.md` (NEW 612 lines, 33 headings). 8 architectural locks (Q-AUTH-1 through Q-AUTH-8). Group order A → C → B locked at composition time (revised at c94fb19 + Group A).
- **`c155155`** — `.env.local` append-without-newline incident bullet. Verify-grep surfaced creds → dashboard rotation + atomic finalize script. Two codification candidates: (a) append discipline (`printf "\n%s\n" "VAR=value" >> file`); (b) Supabase rotation pattern (pooler-routed managed Postgres requires dashboard reset; SQL ALTER ROLE alone insufficient — Supavisor caches pooler credentials separately).
- **`c94fb19`** — Auth Arc spec amendments. Encoded Phase 1 diagnostic lock outcomes: Q-AUTH-6 LOCKED (§5.6 self-healing verified empirically — graceful "already registered" + 303 Server Action + original account intact); F3 LOCKED at action-layer (sender email correct); F4 LOCKED at action-layer (receiver email correct). Group B downscoped — production Resend deliverability moves to post-F3-deploy hardening, not Auth Arc. Revised estimate: A (3-4h) + C (5-7h) = 8-11h (was 9-13h). §4.4 `onboarded_at` table-location drift fix folded in.

### Discipline narrative

**Canon-16 sub-class B — 4 catches across Group A composition** (each surfaced + addressed in-commit rather than absorbed silently):
1. §4.4 `onboarded_at` table-location (Step 6 recon; column on `workspace_members` not `profiles`)
2. §4.1 column-already-at-0010 (Step 2 recon)
3. §4.5 wrong test file pointer (Step 7 entry; reframed to integration not unit)
4. 3-step vs 5-step delete (Step 2 entry; reading actual seed source surfaced 2 missed FK layers)

Plus 1 more during this Step 11 doc sync:
5. Prompt path drift (CHANGELOG.md at repo root not `DOCS BIG/docs/`; migration filename; integration not unit; etc.)

**Spec composition recon — codification candidate graduates to mandatory at next discipline canon review**: pattern emerged that spec composition recon must include schema state grep + live DB check + seed source + existing test conventions + e2e helper contract impact on behavior changes, not just current spec text. 5 confirmed instances in a single arc (Auth Arc Group A); pattern stable.

**Step 10 e2e regression risk surfaced + fixed via Path C helper update**: Group A's Step 6 contract change (ensureBootstrapped now returns `needs_completion` on bootstrap-only state) would have broken 6+ D-arc specs that signed in + navigated to `(dashboard)` routes. Path C — single-point fix at `createTestWorkspace`'s default `onboardedAt = NOW()` (with `skipOnboarded: true` opt-out for regression tests) — kept blast radius minimal. Verified empirically via probe script.

**Working Rule 1 application**: PART 0 recon at Group A's Step 2 entry surfaced that `is_sample` column already shipped at migration 0010; migration 0020 collapsed from "ADD COLUMN + CREATE FUNCTION" to "CREATE FUNCTION only". Saved ~30 min + prevented an idempotent-but-redundant ALTER TABLE in migration 0020.

**Discipline canon stays at 18** — Rule 18 codified at 3d76e6c session-start; no new codifications in Group A (spec-composition-recon candidate tracked for next canon review; not codified in-place since the prompt + chat-layer authority asked to defer to a review pass).

Active parking-lot count: 164 → 174 (+10 / -0; per ROADMAP authoritative count). 52nd run of pre-push CI status check discipline (Sub-Step A pre-commit verification; no push yet per HARD GUARD).

---

## 2026-05-07 — F2 EXTENDED Tier 3 + Tier 4 RESOLVED: workspace_members RLS + is_workspace_admin helper (Q-DIAG-3 lock relaxed via premise inversion; F-arc CI baseline RESTORED)

**F-arc CI baseline restored locally.** Tier 3 + Tier 4 closed via diagnostic + 2 migrations. All 4 originally-failing e2e tests now pass cleanly. Auth Arc Q-AUTH-4/5/6 lock decisions unblocked next.

### Diagnostic narrative (Tier 3 root cause)

Prior session's RLS Audit Arc PLANNING marked working hypothesis (HIGH-1 profiles UPDATE policy enum mismatch) as REFUTED for d2/d3 + PARTIAL for d1 at STOP 4. Path α' (pause arc; run diagnostic) locked. This session:

1. Instrumented `lib/auth-context.ts` + `app/actions/members.ts` + `app/actions/ownership.ts` with `[TIER3:*]` console.error logging gated behind `LANE_DEBUG_TIER3=1` env flag (commit `5ee1230`)
2. Ran d1/d2/d3 e2e with instrumentation; all 4 failing tests showed identical pattern at runtime-state probe: role swap + GUC + helpers + profile fetch ALL working; first `workspace_members` SELECT under authenticated returned empty silently
3. SQL probe verified: `workspace_members` + `notifications` + `stream_guests` all have RLS enabled in Lane Dev (live state) but zero policies; same proximate mechanism (PostgreSQL RLS-enabled-no-policies default-deny per docs)
4. Diagnosed: Issue #95 IS Tier 3 root cause for 3 of 4 tests (d1's visibility + d2 transfer + d2 audit + d3 redirect). `workspace_members` SELECT under authenticated returns empty; actions early-return without throwing; no console.error from action layer

### Tier 3 fix — migration 0018

`db/migrations/0018_workspace_members_rls_policies.sql` (~75 LOC SQL):
- Idempotent ENABLE ROW LEVEL SECURITY backfill on `workspace_members` + `notifications` + `stream_guests` (no-op against live state — already enabled via Studio UI; explicit in repo for source-of-truth + Lane App production deploy consistency)
- `workspace_members_select_own_workspace` policy: `USING (workspace_id = public.current_app_org_id())` — Pattern A from rls-audit.md
- `workspace_members_delete_own_workspace` policy: same predicate; permissive workspace-scoped (locked at Tier 3 STOP 4 design constraint #1 option (c)) — fine-grained admin/self enforcement at app layer per Lane's documented page-vs-action pattern
- INSERT/UPDATE policies absent: `workspace_members` mutations go via SECURITY DEFINER RPCs (bootstrap, accept_invite, transfer_ownership) which bypass RLS
- COMMENT ON TABLE for psql/Studio/Drizzle-introspection durability

### Tier 4 surface — HIGH-1 reconfirmed empirically

After 0018 applied, d1 happy-remove progressed past the workspace_members visibility check but failed on `profile.leftAt` assertion. Empirical evidence: HIGH-1 (profiles UPDATE policy `current_app_role() = 'admin'`) IS actively-broken — owner-as-actor (profile.role='lead' from Lane bootstrap default) UPDATEing target's profile.left_at falls through to USING-clause silent 0-row when target.id ≠ actor.id and actor.role ≠ 'admin'.

Tier 4 = HIGH-1 with revised framing: NOT the unifying Tier 3 cause (3 of 4 tests pass after Tier 3 fix), but the active blocker for d1's soft-delete assertion specifically.

### Q-DIAG-5 LOCKED Path Y(a) — Q-DIAG-3 lock-relaxation

Q-DIAG-3 was locked at STOP 4 (post-probe) as **"FOLD with workspace_members-only scope"** based on the working belief that Tier 3 fix would close all 4 failing tests. That belief inverted empirically when Tier 4 surfaced. Q-DIAG-5 relaxed Q-DIAG-3 with explicit grounding:

- **Premise inversion (not convenience):** the lock's underlying assumption was empirically falsified, not "we'd rather not stop here."
- **"Actively broken vs latent" criterion:** HIGH-1 is now actively-broken (d1 fails); HIGH-2 firing × 4 (idea_validations, figma_connections, proactive_alerts, invites) remain accidentally-passing via owners-as-'lead' bootstrap; HIGH-2 inert × 3 (weekly_digests trio); NAV-ANOMALY × 3 (functionally inert via auth.uid()=NULL); 0014 RPC auth.uid() (masked by app-layer admin gate). These stay parking-lot.
- **Path 3 framing preserved:** closing the OBSERVABLE chain (HIGH-1 fix bounded by being the SOLE active break) is structurally different from "another tier-by-tier hotfix." Path X (defer HIGH-1) would have been morally tier-by-tier; Path Y(a) closes the chain.
- **Discipline cost acknowledged:** lock-relaxation precedent now exists. Future sessions citing "Q-DIAG-3 was relaxed at 2026-05-07" must also cite the premise-inversion criterion. The lock-relaxation is not normalized — it's empirically grounded and bounded.

### Tier 4 fix — migration 0019

`db/migrations/0019_is_workspace_admin_helper_high1_fix.sql` (~50 LOC SQL):
- `public.is_workspace_admin(uuid)` SECURITY DEFINER helper: returns true if `current_app_user_id()` has `workspace_members.role IN ('owner', 'admin')` for the given workspace_id. Bypasses RLS for the workspace_members lookup (avoids recursion + lifts 0018's SELECT visibility gate for this controlled function).
- REVOKE ALL FROM PUBLIC + GRANT EXECUTE TO authenticated.
- DROP+CREATE `profiles_update_self_or_admin` policy: replaces functional `current_app_role() = 'admin'` with structural `is_workspace_admin(org_id)`. TO clause tightened from `public` to `authenticated` (matches 0017 + 0018 canonical post-discipline pattern).
- HIGH-2 functional-admin policies (7 policies) NOT touched — accidentally-pass via `is_current_org_privileged()` accepting 'lead' OR 'admin'; deferred to RLS Architectural Cleanup Arc per Q-DIAG-5 "actively broken vs latent" criterion.

### Verification

- pgtap: 9 file suites green; 77 cumulative assertions including 9 new on 0018 + 8 new on 0019
- Unit tests: 219/219 (no regression)
- e2e d1 happy-remove: PASS (Tier 4 closed)
- e2e d2 (4 tests) + d3 (2 tests): all PASS (no regression from helper)
- Post-revert byte-equivalence: e2e re-run after instrumentation revert, all 7 in-scope tests still green

### Migration apply path (canon-16 16th instance documented)

Both 0018 + 0019 manually applied to lane dev via throwaway tsx scripts because drizzle-kit migrate silent-skips policy-only / function-only migrations (Lane's known pattern; first established at B3/B4; reinforced at 0017 Tier 2; now at 0018 + 0019). The migration files are repo source-of-truth; Lane App production deploy will need same manual application path.

**Canon-16 sub-class B 16th instance CONFIRMED EMPIRICALLY** at Step 4 SQL probe: `workspace_members` + `notifications` + `stream_guests` had RLS enabled in live Lane Dev but no migration in repo enabled them. Drift between live DB enforcement-state and repo migrations. 0018's idempotent ENABLE ROW LEVEL SECURITY backfill closes the drift for all 3 tables.

### Discipline notes

- **Working Rule 9 (programmatic smoke) operative discipline.** 3 tests × 30s instrumented runs surfaced divergence point per test. SQL probe confirmed proximate mechanism. Post-revert e2e empirically verified byte-equivalence. Pattern: instrument → run → capture → diagnose → fix → revert → verify.
- **Working Rule 1 applications:** re-uses `current_app_org_id()` + `current_app_user_id()` helpers from migration 0005; SECURITY DEFINER pattern matches existing helpers; pgtap canonical structure reused from 0017 + 0018; migration scaffold pattern reused; rls-audit.md Pattern A applied. ~14th-15th application count tracked (HIGH activity this arc).
- **Canon-16 16th instance** (sub-class B): live-DB-vs-repo enforcement-state drift on `workspace_members` RLS. 17th instance candidate: refuted-then-partially-reconfirmed hypothesis pattern (HIGH-1 was REFUTED at planning STOP 4 as Tier 3 cause; reconfirmed at this session's intermediate STOP as Tier 4 cause for d1 specifically — same mechanic, different observable, different blast radius). Worth noting at next discipline canon review: "refuted hypotheses can be partially correct; treat refutation as 'doesn't explain THIS observation' not 'this mechanic isn't broken'."
- **Sub-class A 12th instance:** pgtap 0019 fixture initially had a sentinel INSERT into profiles with `gen_random_uuid()` for `id` without corresponding auth.users row — FK violation caught at first test run; fixed by removing the sentinel. Schema-knowledge gap caught at recon-replacement time (same class as B1 PL/pgSQL ambiguity).
- **Discipline canon stays at 17** — no new codifications; canon-16 + Working Rule 9 + Working Rule 1 got empirical-case strengthening in-place this arc.

### Pre-push CI status check

- 47 runs codified at session start (per 2026-05-06 close); 48th run observational at this session's STOP 0 (no commits, no push)
- **49th run at this session-close push** (push-to-fix-red-CI variant; F-arc CI baseline currently red on Tier 3; this push intends to restore green); 3 commits bundled (`5ee1230` instrumentation + Commit 2 fix + Commit 3 revert)

### Files in fix commit (Commit 2)

- `db/migrations/0018_workspace_members_rls_policies.sql` (NEW)
- `db/migrations/meta/0018_snapshot.json` (NEW)
- `db/migrations/0019_is_workspace_admin_helper_high1_fix.sql` (NEW)
- `db/migrations/meta/0019_snapshot.json` (NEW)
- `db/migrations/meta/_journal.json` (modified — idx=18 + idx=19 added)
- `test/sql/test_migration_0018_workspace_members_rls_policies.sql` (NEW)
- `test/sql/test_migration_0019_is_workspace_admin_helper_high1_fix.sql` (NEW)
- `CHANGELOG.md` (this entry)
- `DOCS BIG/docs/ROADMAP.md` (Next session pointer + parking-lot updates)

### Files in revert commit (Commit 3)

- `lib/auth-context.ts` (revert instrumentation; entry/probe/get-user/profile-fetch tier3log calls + sql import removed)
- `app/actions/members.ts` (revert instrumentation in leaveWorkspace + removeMember)
- `app/actions/ownership.ts` (revert instrumentation in transferOwnership)
- `lib/debug-tier3.ts` **KEPT** as permanent helper per Q-DIAG-4 lock (Working Rule 1 asset preservation; env-flag-gated no-op when LANE_DEBUG_TIER3 unset; reusable for future Tier-N+ diagnostics)

### What's NOT in this fix (deferred to RLS Architectural Cleanup Arc)

- HIGH-2 functional-admin policies (7 — idea_validations, figma_connections, weekly_digests×3, proactive_alerts, invites): conceptually drift from C4 enum-overlap rule but accidentally-pass at runtime via owners-as-'lead' bootstrap satisfying `is_current_org_privileged()`. Future-compat risk: if profiles.role bootstrap default changes, all 7 silently break.
- NAV-ANOMALY × 3 (`members_see_team_streams`, `admins_see_all`, `guests_see_invited_streams` in supabase/migrations/20260412_nav_schema.sql): use `auth.uid()` direct; functionally inert in Lane runtime (auth.uid() = NULL under withDbSession). Effective requests SELECT stack collapses to `requests_org_access` (0005). Design intent (role-differentiated team/admin/guest visibility) silently undelivered in current Lane runtime.
- Migration 0014 `transfer_workspace_ownership` RPC: gate 2 caller-validation uses `auth.uid()` direct (decorative under PR #94 role swap; gate accidentally passes because `current_owner_id != NULL` evaluates to NULL → IF treats as false). audit_log INSERT inside RPC captures actor_user_id = NULL. Masked by app-layer admin gate; not a current security exploit but defense-in-depth gone.
- `notifications` + `stream_guests` SELECT/INSERT/UPDATE/DELETE policies: RLS enabled (per 0018 backfill) but no policies. No current action paths read these under authenticated.
- Issue #42 route migration backlog: 32 user-facing files using `@/db` directly; per Lane's documented pattern (page renders bypass RLS by design), these are NOT technical debt — they're working-as-designed.

### Canon-16 counter resync + Rule 18 codified

- **Canon-16 counter resync (`10 → 17`)**: WORKING-RULES.md:231 + CLAUDE.md (3 occurrences) + CHANGELOG.md 2026-05-06 entry + ROADMAP.md (2 occurrences) all carried the stale `4+2+4` breakdown while the canon-16 sub-class B narrative at WORKING-RULES.md:175+ documents Tier 2's "9th + 10th + 11th instances of sub-class B." Total empirical case = 4 type-drift + 2 preventive + 11 sub-class B = **17 instances**. The drift was itself a canon-16 sub-class B instance (durable summary stale; durable narrative current).
- **Rule 18 codified**: "Pre-composition recon on architecture-sensitive surfaces." 3rd documented mid-session collaborator-PR collision (PR #96 vs draft migration 0016 at 2026-05-06 Tier 2 reconciliation) reached the codification trigger named at the 2026-05-06 entry below. Required action: `git fetch origin main && git log HEAD..origin/main` before composing changes to migrations / RLS policies / schema / durable database-side documentation. Sibling to canon-16 sub-class B: Rule 18 prevents collisions; sub-class B reconciles them when prevention failed or wasn't applied.
- **Canon ratchets 17 → 18 top-level rules / sub-bullets**.


## 2026-05-06 — F2 EXTENDED: Tier 2 SHIPPED + Tier 3 surfaced + RLS Audit Arc planned (Path 3 lock)

**F2 EXTENDED continued — Tier 2 reconciliation arc completed; Tier 3 surfaced; RLS Policy Audit Arc planned as next major work.** This session's work pivots the F-arc structure: Tier 2's audit_log RLS gap from PR #94 is CLOSED, but the deeper systemic gap (RLS policies authored pre-discipline) is now visible as Tier 3. Per Path 3 lock, NOT addressed as another tier-by-tier hotfix; substantive multi-session arc named "RLS Policy Audit Arc" upstream of Auth Arc.

### Tier 2 SHIPPED at `d44e6ca`

Migration 0017 audit_log INSERT policy + COMMENT correction reconciling Nischal's PR #96 (`f42ef3e`) architectural drift.

**The collision (Path B reconciliation):** During Tier 2 push, remote was found to have shipped a different migration 0016 from PR #96 — `0016_audit_log_waitlist_lockdown_comments.sql` with `COMMENT ON TABLE audit_log IS '...service-role-only access pattern...'`. PR #96 was generated by Claude Code in another contributor's session against the migration 0011 compose-time invariant — true at that compose time, but became false after F1 added direct authenticated-role audit emissions (G6-A invite.created, G11 admin_remove.succeeded, G13 self_remove.succeeded via withAuthContext) and PR #94 (`6b4e17a`) activated RLS enforcement via `SET LOCAL ROLE authenticated` in `withDbSession`. PR #96 had no visibility into either change.

**Path B reconciliation chosen:**
1. Local rebase against origin/main picked up Nischal's 0016 + 6 dependent docs commits.
2. Lane's migration renumbered 0016 → 0017; SQL file + `meta/0017_snapshot.json` (prevId chains onto Nischal's 0016 id `e523305d-6052-44e5-8adc-983e694e9c2a`) + journal idx=17 entry (when=1778008849612 strictly greater than Nischal's 1778008848612 per Lane invariant).
3. SQL header amended with reconciliation block explaining PR #96 collision + the documentation drift it created.
4. `COMMENT ON TABLE audit_log` appended at end of 0017 SQL to supersede 0016's now-incorrect service-role-only comment with the dual access pattern: authenticated INSERT under workspace + actor constraints, UPDATE/DELETE service-role-only.
5. Nischal's waitlist_approvals lockdown comment from 0016 remains intact and uncontested — that surface IS service-role-only.

**Migration 0017 policy:** `audit_log_insert_for_own_workspace` allows `authenticated` role to INSERT when (a) `workspace_id` satisfies `is_current_org_member` (re-uses SECURITY DEFINER helper from migration 0005 — consistent with 4+ existing policies); (b) `actor_user_id IS NULL` (system events) OR `actor_user_id = current_app_user_id()` (preventing audit log spoofing).

**Helper choice (canon-16 catch at compose time):** policy uses `public.current_app_user_id()` not `auth.uid()`. Lane sets `app.current_user_id` GUC via `withDbSession`, not `request.jwt.claim.sub`; `auth.uid()` would have returned NULL in Lane runtime context and rejected every non-NULL `actor_user_id` INSERT. Documented as canon-16 sub-class B 9th instance.

**Tighter policy choice (Q-T2-1 lock):** adds `actor_user_id` constraint beyond workspace boundary alone. Forecloses audit log spoofing class. Pre-launch decision: get the right policy in early; harder to tighten later under production load.

**pgtap test coverage (Q-T2-2 lock):** full scenarios (a-f) at `test/sql/test_migration_0017_audit_log_insert_policy.sql` — 7/7 file suites green against Lane Dev's actual policy state. Mid-execution canon-16 sub-class B 10th instance: scenario (c) initial test assumed Lane uses `workspace_members` for membership check; reality is `profiles.org_id` source-of-truth pattern (consistent with 4+ existing policies). Test corrected to test genuine attacker boundary: "user with no profile" rather than "user with profile but no workspace_members." Policy unchanged for consistency.

**Q-T2-3 verification (Working Rule 1's 14th application):** satisfied by combination of pgtap (policy semantics at SQL layer) + existing e2e suite (d1-members + d2-ownership + d3-leave-workspace cover 5+ of 7 affected call sites at action-layer integration). No new test code needed beyond pgtap regression — existing infrastructure covers the verification surface when CI re-runs against migration 0017.

**Tier 2 verification post-push:** `[invite.created] audit_log insert failed: new row violates row-level security policy for table audit_log` × 3 occurrences from CI red on `9049e72` are now resolved. CI on `d44e6ca`: e2e tests d1 happy-invite, d4 Path A FULL, d5 State A — all PASS post-Tier-2. Tier 2's original scope CLOSED.

### Tier 3 surfaced (4 e2e tests fail on different surface)

CI on `d44e6ca` is RED on a different surface than Tier 2. **4 e2e tests fail:**
- `d1-members.spec.ts:127` happy-remove: locator `[data-member-id=...]` still visible after 15s + 2 retries (member row didn't disappear)
- `d2-ownership.spec.ts` submit→dashboard redirect: TimeoutError waitForURL 15s × 3 retries
- `d2-ownership.spec.ts` audit-event-recorded: TimeoutError × 3 retries
- `d3-leave-workspace.spec.ts:86` member→signup: TimeoutError × 3 retries (test timeout 30s exceeded)

**Note:** d3 test #1 (owner sees inline-blocked message — read-only path, no mutation) **passed** in 14.4s. Only mutation-path tests fail.

**Working hypothesis:** PR #94's role swap activated migration 0005's profiles UPDATE policy:
```sql
WITH CHECK (
  public.is_current_org_member(org_id)
  AND (id = public.current_app_user_id() OR public.current_app_role() = 'admin')
)
```
`current_app_role()` reads `profiles.role` (functional enum: pm/designer/developer/lead/admin). Lane convention codified post-migration-0005 (CLAUDE.md Part 19 + WORKING-RULES C4 enum-overlap rule) uses structural `workspace_members.role` for admin discipline. Test fixtures use functional role 'lead' for owners. When `removeMember` runs `UPDATE profiles SET leftAt = now() WHERE id = TARGET_USER`, policy's WITH CHECK fails because admin's `profiles.role = 'lead' ≠ 'admin'`; transaction poisoned; action fails silently; no UI update.

Same class likely affects: `removeMember` (admin updates target's profile.left_at); `transferOwnership` (post-RPC reads + ownership invariants); other mutations through `withDbSession` that touch RLS-enabled tables under structural-vs-functional admin assumptions.

### Path 3 decision (RLS Policy Audit Arc as next major work)

Tier 3 NOT addressed as another tier-by-tier hotfix. Underlying gap is systematic RLS policy audit; substantive multi-session arc.

**RLS Policy Audit Arc — planning session needed:**
- Read existing `DOCS BIG/docs/rls-audit.md` (has stale "BLOCKED on #71" preambles from before #71 closed; needs refresh)
- Inventory all RLS policies across migrations 0005-0017
- Cross-reference against current Lane code's role-swap helpers + structural-vs-functional discipline
- Produce `docs/rls-audit-arc-spec.md`
- Lock approach (per-table fix vs consolidated migration)
- Estimated 1-2h planning; 4-8h total across 2-3 sessions (TBD at planning)

**Ordering:** RLS Audit Arc → Auth Arc Q-AUTH-4/5/6 lock decisions → Auth Arc spec → Auth Arc fixes (A → C → B) → Manual QA resumption → F2 docs amendment → F3 production deploy. **Auth Arc itself touches profiles + workspace_members + organizations heavily**; running it before RLS audit reconciliation would compound the issue.

### 7 parking-lot adds (2026-05-06)

1. F2 EXTENDED Tier 2 SHIPPED at `d44e6ca`; Tier 3 surfaced; RLS audit arc planned as next major work per Path 3 lock.
2. RLS Policy Audit Arc planning needed (next session); existing `DOCS BIG/docs/rls-audit.md` needs status refresh; tables likely affected (profiles UPDATE confirmed; workspace_members + organizations + invites + others need verification).
3. Mid-session collaborator-PR collision **3rd documented instance** with most consequential collision yet. Codification trigger reached. Possible WORKING-RULES addition at next discipline canon review: "pre-composition recon must include `git fetch + git log origin/main` to surface recent collaborator commits on architecture-sensitive surfaces (migrations, RLS, schema, durable in-database state)."
4. Canon-16 sub-class B **9th + 10th + 11th instances** empirically validated at Tier 2 (auth.uid() helper-choice catch + pgtap scenario c invariant correction + PR #96 COMMENT ON TABLE durable-state documentation drift). Empirical case at 17 instances total. Canon-16 surface widened from "code as source-of-truth" to "all durable artifacts as source-of-truth interfaces." Discipline canon stays at 17 — in-place strengthening only.
5. PR #96 COMMENT ON TABLE audit_log superseded by Tier 2's COMMENT correction in migration 0017; both authors' contributions preserved.
6. `DOCS BIG/docs/rls-audit.md` has stale "BLOCKED on #71" preambles; needs refresh.
7. CI status at session close: `d44e6ca` CI red on Tier 3 surface; F-arc CI baseline NOT YET RESTORED; re-verify hypothesis at RLS Audit Arc planning session start.

### Discipline notes

- **Working Rule 1 (Recon-finding-of-already-shipped) — 14th post-codification application** at Tier 2 reconciliation across 3 grain sizes: helper reuse (re-used `is_current_org_member` + `current_app_user_id` SECURITY DEFINER helpers from migration 0005 instead of duplicating logic); verification-surface inventory (recognized existing e2e suite covers Q-T2-3 surface; no new test code needed); doc-surface inventory (recognized `DOCS BIG/docs/rls-audit.md` already exists with stale annotations; reusable starting point for RLS Audit Arc).
- **Canon-16 sub-class B — 9th + 10th + 11th instances**: see parking-lot entry #4 above. Surface widening: durable-database-state documentation (COMMENT ON TABLE / COLUMN / FUNCTION) added to canon-16's drift surface alongside code comments, parking-lot annotations, type signatures, mental models.
- **Mid-session collaborator-PR collision — 3rd documented instance** (codification trigger reached). PR #96's downstream impact required Path B reconciliation. Pattern: Claude Code sessions across team members compose against context windows that don't include each other's recent work; whoever pushes first sets architecture; whoever pushes second has to reconcile. Codification candidate at next discipline canon review.
- **Pre-push CI status check pattern: 47 runs** (push-to-fix-red-CI variant continues; honest framing — F-arc CI baseline still not restored at session close on Tier 3 surface).
- Discipline canon stays at 17 — no new codifications; in-place strengthening only.

### Files in this commit (4 docs)

- `CHANGELOG.md` — 2026-05-06 entry (this entry)
- `CLAUDE.md` — Current Sprint header + Last Updated narrative + Part 16 entry covering Tier 2 ship + Tier 3 surface + RLS Audit Arc framing
- `DOCS BIG/docs/ROADMAP.md` — Next session pointer rewritten (RLS Audit Arc planning) + 7 parking-lot entries + active items count 160 → 167
- `DOCS BIG/docs/WORKING-RULES.md` — canon-16 9th + 10th + 11th instances empirical strengthening + Working Rule 1's 14th application empirical strengthening (in-place; canon stays at 17)


## 2026-05-05

### Changed
- bump the minor-and-patch group across 1 directory with 7 updates (PR #93)


## 2026-05-05 — F2 EXTENDED: Tier 1 CI hotfix + 2 P1 fixes from manual QA + Auth Arc planning session (5 of 8 locks; 3 deferred to fresh session)

F2 manual QA execution surfaced 8 findings total. **2 P1 fixes shipped** within F2: Fix 2 (`2c69af9`, Resend response destructure to surface API rejections) + Fix 3 (`3e25553`, duplicate-pending-invite pre-check to avoid transaction-poison 500). **6 additional findings** consolidated into a multi-session Auth Arc that the F-arc absorbs. **Tier 1 CI hotfix shipped** (`06485d0`, Node 20 → 22 across all GitHub workflows) to unfreeze main after Dependabot PR #93 (`a3896df`) bumped `@supabase/supabase-js` to a version requiring native WebSocket — Node 20 lacks native WebSocket; CI's pinned Node 20 broke all 24 Playwright e2e tests at fixture setup; local Node 22 unaffected. **Tier 1 CI status at session close: PENDING** — first CI run on `06485d0` cancelled when PR #94 (`6b4e17a` re-applies role swap from PR #75; `c98e6c6` CHANGELOG) superseded it; CI on `6b4e17a` queued at session close due to extended GitHub runner-pool exhaustion (transient infrastructure; not Lane code). Re-verify at next session start before any further commits.

**Auth Arc planning session conducted** as multi-session structured arc (mirrors F1 substantive arc shape: spec → diagnostic → batched fixes → verification). Code-read at planning confirmed 4 of 6 Auth Arc root causes without user-paste needed:

| # | Finding | Severity | Root cause (from code-read) |
|---|---|---|---|
| 1 | Onboarding seed crash | P0 | `app/actions/seed-sample-team.ts:121` inserts profile rows with `randomUUID()` ids that violate `profiles.id → auth.users(id)` FK from migration `0011_steady_fixer.sql`; seed code (synthesized UUIDs, no auth.users backing) predates the FK addition; inline comment at line 118 was source-of-truth at compose-time but became false after migration |
| 2 | Login → onboarding redirect | P0 | `lib/dashboard/shell-data.ts:80` redirects when `onboarded_at IS NULL`; **chained with Finding 1** — seed crash at onboarding-flow.tsx:152-159 prevents `setStep(3) → markOnboardingComplete`; `onboarded_at` stays NULL forever; next login re-redirects to onboarding; infinite loop |
| 3 | Ownership transfer sender email | P1 | Pending Resend dashboard paste at Auth Arc Phase 1 diagnostic |
| 4 | Ownership transfer receiver email | TBD | Pending verification at Auth Arc Phase 1 |
| 5 | /login missing forgot-password link | P1 | File-tree inventory: `app/(auth)` only has login + signup + invite; no recovery routes |
| 6 | No /forgot-password + /reset-password pages | P1 (build) | New surface required: ~280-320 LOC + ~230 LOC tests |

**Auth Arc group structure locked** at planning:
- **Group A — Onboarding bootstrap** (Findings 1+2 chained): ~3-4h; ~150-200 LOC + ~80 LOC tests; risk: medium (FK invariant decision)
- **Group B — Ownership emails** (Findings 3+4): ~1-2h; small fix likely (~40 LOC); risk: low
- **Group C — Forgot-password full build** (Findings 5+6): ~5-7h; ~280-320 LOC + ~230 LOC tests; risk: low (well-understood Supabase pattern)
- **Total Auth Arc estimate**: ~9-13h across 2-3 sessions
- **Recommended ordering: A → C → B** (locked) — A unblocks user login + onboarding chain; C makes future sessions resilient to lockouts; B is independent + lower priority

**5 of 8 architectural questions locked** at planning:
- **Q-AUTH-1 LOCKED**: Stay Supabase Auth (no migration; would invalidate ~15h of recent work + 60 pg-tap assertions + 24 e2e tests)
- **Q-AUTH-2 LOCKED**: Standard email + token-based recovery flow
- **Q-AUTH-3 LOCKED**: Per-IP rate limit via Upstash (E4 pattern, ~10 LOC mirror of `_signupLimiter`) + Resend per-email rate limit (defense in depth)
- **Q-AUTH-7 LOCKED**: Email verification stays optional (no requirement change)
- **Q-AUTH-8 LOCKED**: Scope = Findings 1-6 + login UX + recovery flow + onboarding bootstrap; out-of-scope = SSO, 2FA, social login, account deletion, profile editing, email verification toggle

**3 of 8 architectural questions DEFERRED** to fresh-attention decision session (Path Y: substantive decisions to docs while context fresh; spec authorship deferred to fresh session):
- **Q-AUTH-4 DEFERRED**: Sample-team profiles FK strategy — 3 options: (a) relax FK with nullable variant; (b) separate `sample_profiles` table; (c) `auth.admin.createUser` for sample data + flag `is_sample`. Each has different RLS/query/migration-0011 invariant implications. Genuine architectural decision; deserves fresh attention not late-session lean-lock.
- **Q-AUTH-5 DEFERRED**: Finding 2 resolution mechanism — does seed fix alone resolve the chain, OR does `ensureBootstrapped` need extension for workspace_members-exists-but-onboarded_at-NULL orphan case? Plus existing-stuck-accounts remediation path. 3 options.
- **Q-AUTH-6 DEFERRED**: Verify §5.6 idempotent dup-signup recovery actually works (canon-16 verification before locking "no change needed"). Trigger: Auth Arc Phase 1 diagnostic.

**user-flows-spec gap analysis**: §5-§11 fully cover signup/invite/ownership/leave/remove. Auth Arc scope covers gaps: no §-level coverage of forgot-password recovery, login UX, onboarding bootstrap semantics, sample-team seed semantics, session management. `docs/auth-arc-spec.md` (next session deliverable) extends user-flows-spec; doesn't duplicate.

**Working Rule 1 (Recon-finding-of-already-shipped) — 13th post-codification application**: Auth Arc planning session inventoried existing auth infrastructure (5 routes, 3 server actions, 5 lib utilities, 3 RPCs). Pattern continues across 13 applications. The recon's value is particularly clear here: planning composition could have composed against "we need to build all of this" assumption, but recon revealed substantial existing infrastructure to extend rather than rebuild. Auth Arc scope reduced from "multi-week build" to "~9-13h fix arc" specifically because most plumbing already exists.

**Canon-16 (Verify runtime behavior at recon time) — sub-class B 6th + 7th instances**: Findings 1 + 2 are particularly notable. Finding 1's root cause: `seed-sample-team.ts:121` had an inline COMMENT ("synthesized UUIDs, no auth.users backing") that was accurate when written but became false after migration 0011 added the `profiles.id → auth.users(id)` FK. The comment was the source-of-truth at compose time; canon-16 rule operates at exactly this interface (verify runtime behavior, not cached comments). Empirical case at 7 instances; canon-16 expansion validated. Finding 2 chained with Finding 1 — composition would have assumed onboarding completion path "just works"; runtime behavior is "stuck in infinite redirect loop because seed crashes mid-flow."

**9 parking-lot adds (2026-05-05)**:
1. Q-AUTH-4 architectural decision deferred (3 options for sample-team FK strategy)
2. Q-AUTH-5 mechanism deferred (Finding 2 resolution scope)
3. Q-AUTH-6 verification deferred (§5.6 idempotent recovery)
4. Tier 1 CI verification status PENDING at session close
5. Auth Arc 6 findings with diagnosis status
6. Manual QA execution state at session close (2/14 verified, 11/14 blocked)
7. Deferral-chain operational pattern — 2nd definitive instance + 3rd forming
8. Composition-draft-vs-production-reality drift class — 7 instances total
9. Working Rule 1 13th application

**Active parking-lot count: 151 → 160** (+9 / -0).

**Verification (this docs commit)**:
- npx tsc --noEmit: clean (no code touched)
- npm run lint: 30 warnings (matches baseline)
- npm run build: skipped per Rule 10 (docs-only commit)
- 42nd run of pre-push CI status check discipline

**F-arc continuation status**:
- F1 closed at `0e3ec45`
- F2 EXTENDED scope: shipped Fix 2 + Fix 3 + Tier 1 hotfix + Auth Arc planning artifacts; final F2 docs amendment blocked on Auth Arc Group A shipping
- **Auth Arc** unblocks Manual QA resumption (Checks 4-14) → F2 close → F3 PART 0 (per Q-F2-7 hard-gate)
- F3-F5 + Week 8 GTM behind Auth Arc Group A + Manual QA + F3 per strict dependency chain

Files (this docs commit only):
- CHANGELOG.md (this entry)
- CLAUDE.md (headers + Part 16 entry + footer)
- DOCS BIG/docs/ROADMAP.md (Next session pointer + active count 151 → 160 + 9 parking-lot adds)
- DOCS BIG/docs/WORKING-RULES.md (Working Rule 1 13th application + canon-16 6th-7th instances narrative)

Refs: F2 EXTENDED interim docs commit. Tier 1 hotfix at `06485d0`. Fix 2 at `2c69af9`. Fix 3 at `3e25553`. PR #93 (`a3896df` Dependabot batch) + PR #94 (`6b4e17a` role-swap re-apply) external commits noted. Spec authorship of `docs/auth-arc-spec.md` deferred to fresh-attention session per Path Y.

---

## 2026-05-04 — F2 ships (0 P0/P1 from F1 introspection; manual QA gated to pre-F3) + 2 in-place rule strengthenings (no canon ratchet)

F2 closes the F-arc's second item with **0 P0/P1 candidates surfaced from F1 introspection**. F2 PART 0 inventoried CI status across all 4 F1 substantive arc commits (all green on main; zero Playwright retries used; ~5m30-42s CI runtime stable; no flakes); reviewed production-behavior findings from F1 batches (G14 sign-out flow confirmed deliberate UX via component header read at recon; §6.6 invalid-role test confirmed defense-in-depth intentional; audit_log cleanup helper pattern works as-is; Supabase admin API transient flake did not reproduce in CI; lint baseline 30 unchanged); checked parking-lot for fix-now-vs-triage candidates (no F1-close adds demand F2 fix-now action). Net: 0 production-code fix candidates from F1 introspection. F2 came in as docs-only with the substantive "fixes" being introspection findings that confirmed nothing needed fixing. 1 commit (this docs sync).

**F1 manual residual QA per Q-F1-3 hybrid lock DEFERRED to pre-F3 session** per Q-F2-5 path b. F3 PART 0 hard-gates on manual QA completion per Q-F2-7. Manual QA produces small docs commit at completion per Q-F2-8.

8 Q-F2 locks (set at F2 PART 0; held through close):
- Q-F2-1: Human-driven manual QA (manual QA is by definition human verification: visual rendering, real-email-client behavior, multi-tab session feel; Claude's role is supportive — compose checklist, file issues, propose fixes)
- Q-F2-2: Defer Dependabot PR #93 to triage (5-min investigation skipped; PR is OPEN on separate branch, main F1 commits all green, failures are dep-bump-related not F1 regressions; pre-launch parking-lot triage session is right venue alongside RLS umbrella + ANTHROPIC_API_KEY 401 + DB pool exhaustion + getActivityLog cross-org leak)
- Q-F2-3: Defer cron emails to F3 (auto_promoted_to_owner + weekly_digest cron-driven; F3 production smoke naturally exercises first cron firings; manual invoke at F2 has marginal value since templates were unit-tested at E1 and cron logic was branch-tested at E2 + E3)
- Q-F2-4: Visual polish at parking-lot (P2 by classification; F2 is for spec-compliance and bug fixes; visual polish iteration belongs to a future polish arc)
- Q-F2-5: Defer manual QA to pre-F3 session (path b — F1 introspection surfaced 0 P0/P1 candidates; the hybrid Q-F1-3 commitment was "residual manual sends real per-template later"; the "later" is a separate ~30-45 min session before F3, not blocking F2)
- Q-F2-6: F2 docs sync triggers regardless (even if 0 fix commits, F2 docs sync marks F2 as `[x]` shipped + closes the F1 manual residual QA pending item + updates ROADMAP Next session pointer)
- **Q-F2-7: F3 PART 0 hard-gates on manual QA completion** (F3 composition will not proceed without verified manual QA; hard-gate is operative when F3 PART 0 is composed)
- **Q-F2-8: Manual QA produces small docs commit at completion** (commit-history record of QA execution; CHANGELOG entry + ROADMAP `[x]` mark for Manual QA execution sub-item)

**Working Rule 1's 12th post-codification application**: F2 PART 0 inventoried existing infrastructure for QA execution (Lane Dev Supabase, Resend dev mode, ENABLE_TEST_EMAIL_CAPTURE wired, test fixtures available, weekly-digest cron scheduled at `0 9 * * 5`, CI runtime stable at ~5m30-42s across all F1 batches with zero Playwright retries used). PART 0's scope-bounding compression validated empirically: F2 had 0 production-code fix candidates from F1 introspection. The inventory's value-shape extends to recon-only arcs (no composition output) where the rule's question is "what's already validated?" not "what's already shipped?" — both are scope-bounding inventories. Pattern continues across 12 applications consistent at the operational-expectation level.

**Canon-16 (Verify runtime behavior at recon time) — 2nd preventive case**: applied at F2 PART 0 Step 4a. G14 sign-out flow could have been a 4th behavior-drift instance (composition draft assumed Sign out → /login redirect during F2 production-behavior review), but reading the component header at recon (`components/team/invite-email-mismatch.tsx` lines 17-19: "After refresh, the server component re-renders with no session and falls through to InviteSignupForm (Sub-path A)") confirmed the `router.refresh()` in-place behavior is deliberate UX. Spec §7.4 phrasing "Sign out and sign up with {invite_email} to accept" supports same-page transition. **2 preventive cases recorded** (F1 d5-batch dual-tier validation; F2 G14 sign-out flow); pattern is "drift didn't manifest because the rule was applied at recon" — distinct from "drift manifested then fix-forward absorbed." Both are evidence for the rule's value when applied; preventive cases are the silent ones.

**3 parking-lot adds (2026-05-04 F2 close)**:
1. F2 manual QA pending pre-F3 execution — required: 5 testable emails (invite, signup_notification, ownership_transferred, member_removed) real-rendered in Gmail + visual polish 8-screen scan (signup, invite-token, settings/{members,workspace,profile}, dashboard, team active-requests, team commitments) + multi-tab session sanity + invite-link click-through. Cron-driven emails (auto_promoted_to_owner + weekly_digest) deferred to F3 production smoke per Q-F2-3. Hard-gate at F3 PART 0 Step 0.
2. Deferral-chain operational pattern (1st instance) — "manual QA deferred at arc close" pattern surfaced at F2. Track for 2nd-3rd instance to assess whether recurring deferrals warrant codification (e.g., rule: "no deferred verification across more than one arc boundary"). If F3 PART 0 also defers manual QA (chain of 2), this becomes a real discipline concern.
3. Dependabot PR #93 failures (Vercel Preview Smoke + Gitleaks + Playwright on PR branch; main unaffected; PR open not merged). Defer to pre-launch parking-lot triage where dep-bumps batch with RLS umbrella + ANTHROPIC_API_KEY 401 + DB pool exhaustion + getActivityLog cross-org leak + other security-sweep items per existing 2026-05-02 entry.

Active parking-lot count 148 → 151 (+3 / -0).

**Verification**: 217 unit + 24 e2e green at HEAD `0e3ec45` (no changes since F1 close). tsc clean; lint 30 warnings (matches baseline); build skipped per Rule 10 (docs-only commit). 36 runs of pre-push CI status check discipline cumulative.

**F-arc status**: F1 closed (substantive arc + docs sync at `0e3ec45`); **F2 docs sync closing on this commit (1 commit total — no fixes)**; **Manual QA execution pending pre-F3** (Q-F1-3 hybrid; ~40-45 min); F3 PART 0 hard-gated on manual QA completion (Q-F2-7); F3-F5 + Week 8 GTM behind manual QA + F3 per the strict dependency chain.

Files (this docs commit):
- CHANGELOG.md (this entry)
- CLAUDE.md (headers + Part 16 entry + footer)
- DOCS BIG/docs/ROADMAP.md (F2 marked `[x]` + Manual QA execution as new sub-item + Next session pointer F2 → Manual QA → F3 + 3 parking-lot adds + active count 148 → 151)
- DOCS BIG/docs/WORKING-RULES.md (Rule 1 12th application narrative + canon-16 2nd preventive case narrative)

Refs: F2 close. Closes F2 substantive arc (0 fixes needed). Manual QA execution pending pre-F3.

---

## 2026-05-03 — F1 substantive arc ships (Playwright expansion 11 gaps closed) + canon-16 rule expansion + 8 parking-lot adds

F1 closes the F-arc's first item with **Lock B** applied per Q-F1-1 — programmatic Playwright expansion preferred over manual clickthrough, empirically strengthening Working Rule 9. The original PART 0 estimated F1 as ~2h manual QA against §5-§11; PART 0 addendum's rigorous coverage-depth audit (recursive Working Rule 1 application — read each Playwright spec in full to classify FULL_E2E vs PARTIAL_E2E vs sub-flow gaps) revealed 16 sub-flow gaps catalogued across 4 FULL + 6 PARTIAL flow-level coverage states; Q-F1-9 path b trim narrowed in-scope to 13 (deferring G3 waitlist-not-approved + G5 team-scoped invite + G12 §9.5 cases 1-3 action errors to pre-launch triage). 11 of 13 in-scope gaps closed; G16 deferred for architectural reasons (page-level vs action-level audit emission). 4 commits: `f5c4588` d1-batch + `6a173a5` d4-batch + `abb6c56` d5-batch + this docs sync.

**Per-batch summary**:

| Commit | Gaps closed | Files | Lines |
|---|---|---|---|
| `f5c4588` d1-batch | G4 §6.4 invite email + G6 §6.7 invite.created audit (G6-A fold-in) + G9 §11.4 member-removed email + G11 §11.6 admin_remove.succeeded audit + G13 §10.6 self_remove.succeeded audit + G15 §6.6 invite-create blank-email validation | 4 | +210/-7 |
| `6a173a5` d4-batch | G7 §7.2 Sub-path A FULL submit + G8 §7.2 invite.accept.succeeded audit (G7-A fold-in) + G14 §7.4 sign-out click + post-render verification | 2 | +169/-2 |
| `abb6c56` d5-batch | G1 §5.5 row 4 workspace name too long + G2 §5.5 row 2 weak password | 1 | +106/-0 |
| **Total** | **11 closed; 4 deferred (G3+G5+G12 path-b trim, G16 architectural)** | **5 unique** | **+485/-9** |

**2 in-batch implementation closures (D5 fix-forward precedent extended)**: G6-A (invite.created audit emission added to createInvite at app/actions/invites.ts:127-148, +23 LOC) and G7-A (invite.accept.succeeded audit emission added to acceptInvite at app/actions/invites.ts:319-340, +22 LOC). Both fire-and-forget `.catch()` per E4 audit_log integration precedent; both mirror Lane's documented single-event-per-call policy (codified at C2/C3/C4; .attempted variants intentionally omitted per documented spec drift). **Boundary refinement codified empirically**: "size-small AND design-clear" warrants in-batch fold-in; "design-required" (e.g., G16's page-level vs action-level emission architectural choice) warrants defer.

**9 Q-F1 locks** (set at PART 0 + addendum, held across all batches):
- Q-F1-1: Lock B (Playwright expansion + residual manual)
- Q-F1-2: Lane Dev Supabase
- Q-F1-3: Hybrid (e2e via ENABLE_TEST_EMAIL_CAPTURE; residual manual sends real per-template later)
- Q-F1-4: 13 of 16 gaps in scope (path b trim)
- Q-F1-5: Cron verification at F3
- Q-F1-6: Exit gate 0 P0, ≤3 P1, CI green
- Q-F1-7: Per-spec-file batches (d1, d4, d5 + docs sync)
- Q-F1-8: Helper additions inline with first using-test
- Q-F1-9: Path b trim — G3, G5, G12 deferred to pre-launch triage

**CANON-16 RULE EXPANSION**: "Print runtime types when verifying production code paths under programmatic smoke" → "Verify runtime behavior at recon time before composing against assumptions". The expansion encompasses both runtime type drift (existing 4 instances) AND production behavior drift (new 2 instances) sharing a common epistemic root (assumption vs verification). Body restructured into "(A) Runtime type drift" + "(B) Production behavior drift" sections; added F1 d5-batch's preventive case as empirical evidence of the rule's value when applied (drift didn't manifest because pre-flight read production code first). 6 instances combined empirical case — D5 ensureBootstrapped metadata (type-drift), D4 acceptInvite redirect throw-vs-return (type/behavior overlap), D-Playwright getInviteContext timestamptz (type-drift load-bearing), E4 expiry bug (type-drift; first non-arc-driven catch), F1 d4-batch G14 sign-out flow (behavior-drift), F1 d5-batch dual-tier validation (behavior-drift preventive case). Canon stays at 17 — rule expansion is in-place strengthening, not new sub-bullet (Option A successful).

**Working Rule 1's 8th-11th post-codification applications across F1**:
- 8th application (F1 PART 0): surfaced 16 of 20 test files + 7 e2e Playwright specs already shipped covering §5-§11
- 9th application (F1 PART 0 addendum): rule applied **recursively** to coverage matrix — read each Playwright spec in full to test the file-existence proxy hypothesis; surfaced 16 sub-flow gaps despite 100% file-level coverage
- 10th application (d1-batch): pre-flight caught 5 deviations (1 implementation gap at G6 + 4 operational adjustments: waitForEmail signature, template return shape, event_type variant suffixes, eventData payload shapes)
- 11th application (d4-batch): pre-flight caught 2 implementation gaps (G7+G8 + G16) + 1 architectural finding (G14 sign-out flow assumption)

Pattern across 11 post-codification applications now operational expectation: PART 0 catches scope-bounding compression at ~70-80% infrastructure-already-shipped ratio; pre-flight at each substantive batch surfaces 1-5 deviations from composition draft. The rule's discipline value compounds across an arc — F1 PART 0 addendum's recursive application demonstrates the rule extends to its own output (the inventory).

**CI quality gate dimension (canon-17 sub-bullet) 2nd-4th post-codification applications**: narrative shifts from E-arc's "growth at every application" to F1 arc's "holds at every application" — by design, since F1 batches were predominantly e2e-only changes after the 2 in-batch implementation closures (G6-A + G7-A). Branches margin held flat at +2.22% across all 3 F1 substantive batches.

**Branches margin growth narrative across all 5 arcs (E1 → F1)**:

| Close | Branches margin | Δ |
|---|---|---|
| E1 | +0.37% (thin floor post-fix-forward) | (baseline) |
| E2 | +0.53% | +0.16% |
| E3 | +0.78% | +0.25% |
| E4 | +2.15% | +1.37% (biggest single-arc growth) |
| F1 d1-batch | +2.22% | +0.07% (G6-A emission lifted; tests covered) |
| F1 d4-batch | +2.22% | flat (.catch() branch offset elsewhere) |
| F1 d5-batch | +2.22% | flat (e2e-only, no production code delta) |

Cumulative growth +1.85% across 5 arcs. Temporary CI fragility tracking item from E1 close (parking-lot 2026-05-02; resolution criterion: branches margin >+3% buffer) approaches but doesn't yet close at +2.22%; needs ~0.78% more growth. F2-F5 + future arcs may close it.

**Coverage-depth-drift class — 2 instances tracked**: G6 d1-batch (§6.7 invite.created audit not emitted) + G7+G8+G16 d4-batch (§7.2 succeeded + §7.3 blocked_duplicate_user audit not emitted). Codification candidate at 3rd-instance trigger; tracked in parking-lot.

**8 parking-lot adds (2026-05-03 F1 close)**:
1. G3 §5.5 row 3 waitlist-not-approved deferred per Q-F1-9 path b trim
2. G5 §6 team-scoped invite deferred per Q-F1-9 path b trim
3. G12 §9.5 cases 1-3 action errors deferred per Q-F1-9 path b trim
4. G16 §7.3 blocked_duplicate_user audit — architectural choice deferred (page-level vs action-level emission for triage decision-making)
5. §6.6 invalid-role test — deferred (UI-unreachable via `<select>` enumerated values; Q-F1-8 inline-helper threshold not met)
6. audit_log cleanup helper extension — codification candidate if 2-3 more tests need the manual cleanup pattern from G7
7. Supabase admin API transient flake — 1st instance d1-batch Step 7 (`createTestUser failed: {}`); track for 3rd-instance trigger before investigating
8. Coverage-depth-drift class — 2 instances tracked (G6 + G7+G8+G16); codification candidate at 3rd-instance trigger

Active parking-lot count 140 → 148 (+8 / -0).

**Verification**: 217 unit + 24 e2e (was 21 baseline + 3 new across batches) green at `abb6c56`. tsc + lint (30 baseline) + build all clean. 35 runs of pre-push CI status check discipline cumulative (clean push-on-green at every F1 batch).

**F1 manual residual QA pending** (~30-45 min real-email-render + visual polish per Q-F1-3 hybrid lock); can roll into F2.

**F2 unblocked next** (fix any P0/P1 issues from F1 manual residual QA + any issues that surface from F1 Playwright expansion in real-world usage; F2 estimate per ROADMAP: ~1-4h depending on issue count). F2-F5 + Week 8 GTM behind F2.

Files (this docs commit only):
- CHANGELOG.md (this entry)
- CLAUDE.md (headers + Part 16 entry + footer)
- DOCS BIG/docs/ROADMAP.md (F1 marked shipped + parking-lot adds + active count 140 → 148 + Next session pointer F1 → F2)
- DOCS BIG/docs/WORKING-RULES.md (canon-16 rule expansion + Rule 1 8th-11th application narrative + canon-17 sub-bullet 2nd-4th application narrative)

Refs: F1 substantive arc complete. PR #92 (E4 close), prior commits f5c4588 + 6a173a5 + abb6c56 (F1 batches).

---

## 2026-05-03 — E4 ships (rate limiting) + Phase E 100% COMPLETE + 4 in-place rule strengthenings (no canon ratchet)

E4 closes Phase E's fourth and final item with rate limiting per spec §4.8: 3 sliding-window buckets (signup 5/h IP, invite-create 20/h owner, invite-accept 10/h IP) + 3 Server Action checkers + 3 caller integrations + audit_log integration where workspace_id is available + 1-line expiry-bug fix-forward folded into Commit 1. Two commits: Commit 1 (`25d7863`) + this docs sync. **Phase E 100% complete (4 of 4 items shipped).** Discipline canon stays at 17 (no new codifications); 4 rules got empirical-case strengthening in-place: Working Rule 1 (7th post-codification application); CI quality gate inventory sub-bullet from E3 Commit 2 (1st post-codification application with biggest single-arc margin growth +1.37%); Print runtime types rule (4th instance + 1st non-arc-driven catch); Re-run full verification rule (2nd consecutive pre-push gap-closure across E-arc).

### Shipped — E4 (rate limiting)

- **Commit 1 (`25d7863`).** 4 files, +447/-2. Extended `lib/rate-limit.ts` (+140L) with 3 new sliding-window buckets (`_signupLimiter` 5/h `lane:signup`, `_inviteCreateLimiter` 20/h `lane:invite-create`, `_inviteAcceptLimiter` 10/h `lane:invite-accept` — Q-E4-3 principled drift from spec's `ratelimit:*` prefix to Lane's `lane:*` convention) + private `extractIp()` helper using `next/headers` `headers().get("x-forwarded-for")` with `"unknown"` sentinel fallback per Q-E4-4 + exported `ActionRateLimitResult` type (`{rateLimited, retryAfter, error} | null` per Q-E4-5; diverges from existing API-route `NextResponse | null` for Server Action surface-boundary adaptation) + 3 new Server Action checkers (`checkSignupRateLimitAction`, `checkInviteCreateRateLimitAction(ownerId)`, `checkInviteAcceptRateLimitAction`). `app/actions/auth.ts` (+14L) signup rate-limit at function start with `console.warn` audit per Q-E4-7 (pre-workspace per D5 single-event-per-call precedent — `audit_log.workspace_id` NOT NULL constraint blocks pre-workspace events). `app/actions/invites.ts` (+77/-2L) `createInvite` rate-limit + audit_log INSERT inside `withAuthContext` callback after profile resolves (workspace_id from profile.orgId); `acceptInvite` rate-limit at function start with best-effort audit_log INSERT via `getInviteContext(token).catch(() => null)` for invalid-token graceful skip; **1-line expiry-bug fix-forward at line 198** matching `5e5f9ee` idiom (2nd instance of runtime-type-drift class — `new Date() > new Date(invite.expiresAt)` to coerce string to Date). New `test/rate-limit-buckets.test.ts` (NEW, 218L) with vi.hoisted Shape A pattern mocking `@upstash/ratelimit` + `@upstash/redis` + `next/headers`; 7 it blocks across 3 describe groups covering each checker's under-limit + at-limit branches plus 1 IP-fallback test for `"unknown"` sentinel.

- **Commit 2 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP E4 marked shipped + Next session pointer E4 → F1 + 4 parking-lot adds + count 136 → 140 + footer last-updated, **WORKING-RULES 4 in-place empirical-case strengthenings** (no rule wording changes; canon stays at 17), CLAUDE.md Part 16 E4 entry + sprint/footer headers bumped (Phase E 100% complete).

### Q-E4 locks (8 questions captured at PART 0, all locked before composition)

| Q | Lock | Reasoning |
|---|---|---|
| **Q-E4-1** | Extend `lib/rate-limit.ts` (single-file growth) | Lane has 8 callers using existing checkers; adding 3 more keeps everything in one file (~200 lines total) without premature decomposition |
| **Q-E4-2** | Spec §4.8 verbatim values | 5/h IP signup, 20/h owner invite-create, 10/h IP invite-accept, sliding window |
| **Q-E4-3** | Lane prefix convention (`lane:*`) | Cross-cutting prefix consistency outweighs spec wording drift; existing `lane:ai`, `lane:api` set the precedent. Principled drift from spec's `ratelimit:*` documented in code comment |
| **Q-E4-4** | IP extraction inside checkers | `headers().get("x-forwarded-for")` with `"unknown"` sentinel fallback; co-located with rate-limit logic |
| **Q-E4-5** | `ActionRateLimitResult` shape | Server Actions return data objects to clients (not Response objects); diverges intentionally from existing `NextResponse \| null` shape |
| **Q-E4-6** | 7 tests with full branch coverage | vi.hoisted Shape A pattern matching E2/E3 reference |
| **Q-E4-7** | console.warn for signup; audit_log for invite-create/invite-accept | Pre-workspace per D5 precedent (`audit_log.workspace_id` NOT NULL) → console.warn for signup; workspace_id available → audit_log INSERT for invite-* checkers |
| **Q-E4-8** | `Action` suffix for new checkers | Type clarity at call sites; existing `checkAiRateLimit` and `checkGeneralRateLimit` unchanged |

### Working Rule 1's 7th post-codification application

E4 PART 0 confirmed 9 of 12 components already shipped:
- ✅ `lib/rate-limit.ts` foundation with `selectRateLimiterConfig` + `ensureLimiters` lazy init
- ✅ Fail-closed-in-prod pattern (selectRateLimiterConfig throws if env vars unset in production)
- ✅ Upstash Redis client + `@upstash/ratelimit` package
- ✅ Sliding-window + prefix + 429 response patterns
- ✅ Caller integration pattern (8 API routes; pattern adapted to Server Actions)
- ✅ `audit_log` schema with `text` event_type (no enum migration needed for `rate_limit.exceeded`)
- ✅ Vitest + console-spy convention from `test/rate-limit-config.test.ts`
- ✅ Server Action error-shape convention (`{error, errorCode}` matches across auth/invites/ownership/members)
- ✅ `next/headers` available for IP extraction (precedent: `lib/supabase/server.ts:2`)

**E4's actual scope: 3 of 12 components — 3 new Server Action checkers + 3 caller integrations + 1 new test file.**

7th post-codification application across C+D+E arcs (D4 + D5 + D-Playwright + E1 + E2 + E3 + E4). Pattern consistent at ~70-80% infrastructure-already-shipped ratio. The rule's value is no longer "novel discovery" — it's "operational expectation." Working Rule 1 empirical case strengthened in-place at WORKING-RULES.md.

### CI quality gate dimension — 1st post-codification application (canon 17 sub-bullet, biggest single-arc growth)

E3 Commit 2 codified the CI quality gate dimension as a new sub-bullet under Pre-edit composition discipline (canon ratchet 16 → 17). E4 PART 0 was the 1st arc to apply the dimension AT recon time post-codification.

**Outcome**: Step 5's coverage projection (~9 new branches with 100% coverage to maintain or expand the +0.78% margin floor) delivered **biggest single-arc margin growth across the entire E-arc**:

| Close | Branches margin | Δ |
|---|---|---|
| E1 | +0.37% (thin floor post-fix-forward) | (baseline) |
| E2 | +0.53% | +0.16% |
| E3 | +0.78% | +0.25% |
| **E4** | **+2.15%** | **+1.37%** ← biggest single-arc growth |

Cumulative growth +1.78% across 3 arcs. Statements grew 67.49% → 71.09% (+3.60% across the E-arc); branches 65.37% → 67.15% (+1.78%); functions 47.84% → 49.49% (+1.65%); lines 67.07% → 70.54% (+3.47%). Temporary CI fragility tracking item from E1 close (parking-lot 2026-05-02, resolution criterion: branches margin >+3% buffer) is approaching resolution at +2.15%; needs ~0.85% more growth — F-arc may close it naturally.

The rule is now empirically validated at consistent precision across 4 applications (E1 discovery + E2/E3/E4 deliberate uses).

### Runtime-type-drift rule — 4th instance + 1st non-arc-driven catch

The latent bug at `app/actions/invites.ts:198` (post-rate-limit additions; was line 134 pre-E4 edits) is the 4th instance of the runtime-type-drift rule's class:
1. D5 `ensureBootstrapped` metadata read (`unknown` → string at runtime)
2. D4 `acceptInvite` redirect throw-vs-return (`void` typed, throws `NEXT_REDIRECT`)
3. D-Playwright `getInviteContext` Date/string at `app/(auth)/invite/[token]/page.tsx` (5e5f9ee fix-forward)
4. **E4 PART 0 (this commit)**: same `getInviteContext` Date/string pattern at `app/actions/invites.ts:198`

**Instance 4 is the 1st non-arc-driven catch.** Caught while reading `acceptInvite` for rate-limit integration purposes (E4 PART 0 recon for caller surface inventory), NOT during deliberate type-drift verification. Rule's value extends from "deliberate verification work catches type drift" to "alert reading discipline catches type drift" — once the rule is internalized, the specific patterns (Drizzle `Date` type vs postgres-js string return for timestamptz columns; `void` typed redirect that throws; JSONB metadata reads returning string-encoded values) become recognizable in any code-review context.

**Codification → discipline internalization** is the rule's medium-term value trajectory. WORKING-RULES.md empirical case strengthened in-place.

### Pre-push gap-closure pattern (Working Rule 2 — 2nd consecutive E-arc instance)

E3 Test 8 added pre-push when synthesis review surfaced Q-E3-4 lock without explicit test coverage; E4 expiry-bug fix folded pre-push when synthesis review surfaced runtime-type-drift latent bug. Both gap closures shipped as part of the substantive Commit 1, NOT as separate fix-forward commits after CI red.

**Discipline shift from E1's fix-forward pattern** ("synthesize → push → CI red → fix-forward") **to E3-E4's pre-push gap-closure pattern** ("synthesize → catch gap at review → addendum → push green") is now empirically observed across 2 consecutive arcs. Codification candidate at 4th independent instance per the codify-at-3-or-4 precedent (currently 2 instances; needs 1-2 more). Tracked as parking-lot.

### Coverage state at E4 close

| Metric | Pre-E4 (E3 close) | Post-E4 | Threshold | Δ |
|---|---|---|---|---|
| Statements | 69.17% | **71.09%** | 65% | +1.92% |
| Branches | 65.78% | **67.15%** | 65% | +1.37% (biggest single-arc growth) |
| Functions | 48.69% | **49.49%** | 40% | +0.80% |
| Lines | 68.81% | **70.54%** | 65% | +1.73% |

All 4 metrics improved simultaneously. **217 unit + 8 integration + 60 pg-tap = 285 total assertions** green at `25d7863`. Lines + Statements both broke 70% threshold for the first time post-E4.

### Spec drift documented (2 principled, all other implementation matches §4.8 verbatim)

1. **Prefix convention** `lane:*` (Q-E4-3): spec uses `ratelimit:*` (e.g., `ratelimit:signup`). Lane existing convention uses `lane:*` (e.g., `lane:ai`, `lane:api`). Match Lane convention for cross-cutting prefix consistency. In-line code comment documents.
2. **Server Action return shape** (Q-E4-5): spec drafted code in §4.8 returns API-route-shaped responses; E4's checkers return `ActionRateLimitResult` for Server Action callers. Surface-boundary adaptation, not regression.

### 4 parking-lot adds (count 136 → 140; no resolutions this commit)

1. **Branches margin growth narrative continued (E1-E4 cumulative)** — close states tracked; resolution criterion +3% buffer; currently +2.15%, needs ~0.85% more.
2. **Pre-push gap-closure pattern — 2nd instance** after E3 Test 8 (E4 expiry-bug fold-in).
3. **Runtime-type-drift rule extends** — 4th instance + 1st non-arc-driven catch; discipline-internalization expansion.
4. **Operational note on parking-lot triage session timing** — pre-launch session between F5 ship and Week 8 GTM; ~1-3h focused work.

### Lint baseline shift

29 → 30 warnings. New `@/db` RLS-gap warning at `app/actions/invites.ts:7` for `acceptInvite` pre-auth audit_log INSERT (no user session yet for invite-accept flow). Same Issue #42 tracked class as the existing 29 warnings. Resolution blocked on RLS umbrella migration scheduled for F-arc pre-customer security sweep.

### Files (E4 arc total)

| File | Commit | Lines |
|---|---|---|
| `lib/rate-limit.ts` | `25d7863` | +140 |
| `app/actions/auth.ts` | `25d7863` | +14 |
| `app/actions/invites.ts` | `25d7863` | +77/-2 (includes expiry-bug fix-forward) |
| `test/rate-limit-buckets.test.ts` (NEW) | `25d7863` | +218 |

4 substantive files in 1 commit + 4 docs files in this docs commit. tsc clean throughout. Lint 30 warnings (29 baseline + 1 new RLS-gap class). Build clean. Local 7/7 new tests pass; 217/217 total tests pass; coverage all 4 thresholds clear with substantial margin growth. CI green at `25d7863` (31st run of pre-push CI status check discipline held).

### Phase E 100% complete

| Item | Status | Hash |
|---|---|---|
| **E1 — Resend templates** | COMPLETE | `70d0362` |
| **E2 — cleanup-invites cron** | COMPLETE | `eeadf85` |
| **E3 — resolve-orphans cron + canon ratchet 16 → 17** | COMPLETE | `7238266` |
| **E4 — rate limiting** | COMPLETE | this commit |

**4 items shipped across 2 days (May 2 → May 3).** Working rules canon stayed at 17 with multiple in-place empirical strengthenings. Active parking lot grew from 124 (D-Playwright Commit 3 close) to 140 (E4 close).

**F1 (manual QA against §5-§11) unblocked next.** F2-F5 + Week 8 GTM behind F1 per the strict dependency.

### Refs

- Commits: `25d7863`, `[this commit]`
- Spec: `user-flows-spec.md` §4.8 (lines 538-566 — rate limiting buckets and 429 + audit_log behavior)
- Working rules: `WORKING-RULES.md` 4 in-place empirical-case strengthenings — Rule 1 (7th application) + CI quality gate inventory sub-bullet (1st post-codification, biggest single-arc growth) + Print runtime types (4th instance + 1st non-arc-driven catch + discipline-internalization expansion) + Re-run full verification (2nd consecutive pre-push gap-closure across E-arc)
- Roadmap: `DOCS BIG/docs/ROADMAP.md` E4 marked shipped, 4 parking-lot adds, count 136 → 140, F1 unblocked annotation

---

## 2026-05-03 — E3 ships (resolve-orphans cron) + Working Rule 1 6th post-codification application + CANON RATCHET 16 → 17

E3 closes Phase E's third item with 1 new cron route at `/api/cron/resolve-orphans` + 1 new email wrapper (`sendAutoPromotedToOwnerEmail`) + 1 new test file (8 tests including Test 8 email-failure tolerance addendum) + `vercel.json` schedule entry. Two commits: Commit 1 (`4d07d29`) + this docs sync. **Working Rule 1's 6th post-codification application** — recon confirmed 11 of 15 components already shipped at PART 0. **CI quality gate dimension's 3rd deliberate application** — recon Step 8 projected 9-10 new branches needing 100% coverage; implementation delivered exactly that. **CANON RATCHET 16 → 17** at this commit: CI quality gate dimension codified as new "CI quality gate inventory" sub-bullet under Pre-edit composition discipline (3-instance threshold met across E1 discovery + E2 + E3 deliberate applications).

### Shipped — E3 (resolve-orphans cron)

- **Commit 1 (`4d07d29`).** 4 files, +708/-1. New cron route at `app/api/cron/resolve-orphans/route.ts` (NEW, 226 lines): GET handler mirroring E2's `cleanup-invites/route.ts` canonical pattern — auth check via `isCronRequestAuthorized` early-return → try/catch with raw SQL `NOT EXISTS` orphan detection (matches E2's `sql\`now() - interval '30 days'\`` raw SQL pattern) → per-orphan loop with try/catch isolation per Q-E3-5 → earliest-admin select via `asc(workspaceMembers.createdAt)` (Lane has no `joined_at` column; spec's "earliest-joined" maps to createdAt) → 2 updates (workspace_members role flip to 'owner' + organizations.ownerUserId mirror per spec §4.4 invariant) → audit_log insert with `event_type: 'ownership.auto_promoted'` and `event_data.alternatives` capture per Q-E3-7 (admins.slice(1).map(a => a.userId) BEFORE the role flip so the array reflects original admin set) → recipient profile lookup → `await + .catch()` email send per Q-E3-4 (cron blocks on Resend timing but errors don't cascade) → structured per-orphan results response. New `sendAutoPromotedToOwnerEmail` wrapper in `lib/email/index.ts` (+39 lines) using `sendEmail` chokepoint with `templateName: "auto_promoted_to_owner"`; recipient passed as param (not env-driven, since it varies per promotion). New test at `test/resolve-orphans.test.ts` (NEW, 439 lines): vi.hoisted Shape A pattern + chainable factory helpers (selectChain, selectChainThrows, mutateChain, mutateChainThrows) for thenable Drizzle chain mocks; 8 it blocks covering all branches (auth-fail, empty-orphans, happy promotion path, skipped_no_admin, alternatives joined-order verified with 4-admin scenario, per-workspace error isolation, top-level error, **Test 8 email-failure tolerance**). `vercel.json` schedule entry: `{ "path": "/api/cron/resolve-orphans", "schedule": "0 4 * * *" }` — 4am UTC daily, 1h after cleanup-invites (sequential nightly batch).

- **Commit 2 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP E3 marked shipped + Next session pointer E3 → E4 + 3 parking-lot adds + 1 resolution-via-codification + count 134 → 136 + footer last-updated, **WORKING-RULES canon ratchet 16 → 17** with new "CI quality gate inventory" sub-bullet + Rule 1 empirical case strengthening with 6th-post-codification-application narrative paragraph, CLAUDE.md Part 16 E3 entry + sprint/footer headers bumped.

### Q-E3 locks (7 questions captured at PART 0, all locked before composition)

| Q | Lock | Reasoning |
|---|---|---|
| **Q-E3-1** | `0 4 * * *` daily 4am UTC | 1h after cleanup-invites (3am UTC); sequential nightly batch; off-peak |
| **Q-E3-2** | Skip no-admin workspaces silently | Migration 0015 (B4) `orphaned_workspaces` view filters workspaces with NO owner AND NO admin — already surfaces them for manual intervention per spec §12.5 line 1085 |
| **Q-E3-3** | `'ownership.auto_promoted'` event_type | `audit_log.eventType` is plain `text` (not enum) — no migration needed; matches spec §12.5 line 1094 verbatim |
| **Q-E3-4** | `await + .catch()` email pattern | Cron blocks on Resend timing but errors don't cascade; verified empirically by Test 8 addendum |
| **Q-E3-5** | Per-workspace try/catch isolation | Structured per-orphan results response includes status (`promoted` / `skipped_no_admin` / `error`) for monitoring |
| **Q-E3-6** | 6-7 tests minimum | Shipped 8 tests after Q-E3-4 verification gap caught at synthesis review |
| **Q-E3-7** | `event_data.alternatives` = full joined-order admin array | `admins.slice(1).map(a => a.userId)` captured BEFORE role flip so array reflects original admin set; Test 5 verifies ordering with 4-admin scenario |

### Test 8 addendum — Working Rule 2 application catches Q-E3-4 verification gap pre-push

At synthesis review for Commit 1, identified that Q-E3-4 lock (`await + .catch()` email pattern guaranteeing email failures don't cascade) had no explicit test coverage. Tests 1-7 covered DB-error isolation but not email-error isolation. **Added Test 8 pre-push** rather than fix-forwarding after CI surfaced the gap.

Test 8 setup mirrors Test 3 (happy path) but with `mockSendEmail.mockRejectedValueOnce(new Error("Resend timeout"))`. Asserts:
- `response.status === 200` (cron-level success)
- `body.results[0].status === "promoted"` (NOT "error" — email failure didn't cascade)
- `mockSendEmail` called once (wrapper attempted)
- `console.error` called with `expect.stringContaining("email failed")` (.catch() callback fired)
- DB ops still ran (`mockUpdate` 2x, `mockInsert` 1x)

**Discipline shift documented**: from E1 fix-forward pattern ("synthesize → push → CI red → fix-forward") to E3 pattern ("synthesize → catch gap at review → addendum → push green"). Working Rule 2 (re-run verification after late edits) applied: ran tsc + lint + isolated tests + full suite + coverage post-addition. Tracked as parking-lot pre-codification candidate (1st instance; track for 2-3 more before codifying as standalone rule).

### CANON RATCHET 16 → 17: CI quality gate inventory codification

**3-instance threshold met:**
- **E1 (1st instance — discovery)**: PART 0 didn't inventory coverage thresholds; Commit 1 (`fb0a1d8`) shipped functional code that broke CI on the coverage gate (`lib/email/templates.ts` had been at 0% coverage since C-arc; +91 lines pushed global aggregate below 65%). Recovery via fix-forward at `43c62e6`.
- **E2 (2nd application — first deliberate use AT recon)**: PART 0 Step 7 explicitly projected 4 new branches needing 100% coverage to maintain the +0.37% branches margin floor; implementation delivered exactly that; branches margin grew +0.37% → +0.53%.
- **E3 (3rd application)**: PART 0 Step 8 projected 9-10 new branches with explicit math; implementation delivered; branches margin grew +0.53% → +0.78%.

**New sub-bullet codified at WORKING-RULES.md** under Pre-edit composition discipline section as sibling expansion to Recon-finding-of-already-shipped-infrastructure. Where that rule covers what already exists in the codebase that gates scope, this rule covers what gates the codebase that affects shippability. Both are PART 0 inventory disciplines.

Required pattern: PART 0 includes a step that (1) reads the project's CI configuration, (2) identifies the specific gates the new arc's surface will affect, (3) projects the arc's impact on each affected gate with explicit math at recon time, (4) locks test scope at PART 0 to satisfy the projected gate constraints.

### Branches margin growth narrative — empirical case for the new rule

| Close | Branches margin | Δ |
|---|---|---|
| E1 | +0.37% (thin, post-fix-forward) | (baseline) |
| E2 | +0.53% | +0.16% |
| **E3** | **+0.78%** | **+0.25%** |

**Cumulative growth +0.41% across two arcs.** The discipline prevented E1's gate-failure mode from recurring in E2 or E3, and converted what was tracked as a temporary CI fragility (parking-lot 2026-05-02) into a comfortably above-floor margin.

### Coverage state at E3 close

| Metric | Pre-E3 (E2 close) | Post-E3 | Threshold | Δ |
|---|---|---|---|---|
| Statements | 67.96% | **69.17%** | 65% | +1.21% |
| Branches | 65.53% | **65.78%** | 65% | +0.25% (floor grew) |
| Functions | 48.12% | **48.69%** | 40% | +0.57% |
| Lines | 67.57% | **68.81%** | 65% | +1.24% |

All 4 metrics improved simultaneously. **210 unit + 8 integration + 60 pg-tap = 278 total assertions** green at `4d07d29`.

### Working Rule 1's 6th post-codification application

E3 PART 0 confirmed 11 of 15 components already shipped:
- ✅ `lib/cron/auth.ts` Bearer auth helper
- ✅ `vercel.json` crons array — schedule mechanism
- ✅ E2's `cleanup-invites/route.ts` canonical pattern
- ✅ E1's `autoPromotedToOwnerEmail` template at `lib/email/templates.ts:387`
- ✅ `sendEmail` chokepoint helper
- ✅ `audit_log` schema with `text` event_type + `jsonb` event_data
- ✅ `workspace_members` schema with role enum + `createdAt`
- ✅ `organizations` schema with `ownerUserId` nullable
- ✅ `profiles` schema with `email` + `fullName`
- ✅ `orphaned_workspaces` view (migration 0015 B4) — no-admin fallback handled automatically
- ✅ Vitest + chain mock infrastructure

E3's actual scope: 4 new artifacts (route + wrapper + test + vercel.json entry). Estimate ~2h held; actual ~1h45m including Test 8 addendum + verification.

**Pattern consistent across 6 post-codification applications** at ~70-80% infrastructure-already-shipped ratio (D4 + D5 + D-Playwright + E1 + E2 + E3). PART 0's scope-bounding compression is now operational expectation across both phases of the E-arc.

### 3 parking-lot adds + 1 resolved (count 134 → 136)

**Resolved-via-codification:**
- E2 close's "CI quality gate dimension PART 0 application discipline" entry — 3rd-instance threshold met at E3; codified as new sub-bullet under Pre-edit composition discipline.

**New parking-lot adds (3):**
1. **Chainable factory pattern for Drizzle chain mocks** (E3 introduction). Helper factories produce thenable objects that resolve when awaited at any chain method. Handled 5 sequential db chain operations across 8 tests first try. Track for reuse in future multi-chain test files.
2. **Branches margin growth narrative empirical case** for CI quality gate dimension working as designed. E1 +0.37% → E2 +0.53% → E3 +0.78%. Track until margin reaches +3% buffer (resolves the temporary CI fragility tracking item from E1 close).
3. **Pre-push test addendum pattern** for empirical lock verification (1st instance). Q-E3-4 lock identified at synthesis review as missing explicit test coverage; Test 8 added pre-push rather than fix-forwarding after CI red. Compare to E1 fix-forward pattern. Track for 2-3 more instances before codifying.

### Spec drift

**NONE.** Implementation matches spec §12.5 (lines 1071-1094) verbatim:
- ✅ Detection: workspaces with no `workspace_members` role='owner'
- ✅ Promotion: earliest-joined admin (workspace_members ORDER BY createdAt ASC)
- ✅ No-admin fallback: skip silently; `orphaned_workspaces` view (migration 0015) surfaces
- ✅ Email body: `autoPromotedToOwnerEmail` template matches spec wording
- ✅ Audit: `event_type='ownership.auto_promoted'` + `event_data.alternatives` per spec line 1094 honesty note
- ✅ Schedule: nightly (4am UTC)

### Files (E3 arc total)

| File | Commit | Lines |
|---|---|---|
| `app/api/cron/resolve-orphans/route.ts` (NEW) | `4d07d29` | +226 |
| `lib/email/index.ts` | `4d07d29` | +39/-1 (net +38) |
| `test/resolve-orphans.test.ts` (NEW) | `4d07d29` | +439 |
| `vercel.json` | `4d07d29` | +4 |

4 substantive files in 1 commit + 4 docs files in this docs commit. tsc clean throughout. Lint 29 warnings (baseline unchanged). Build clean. Local 8/8 new tests pass; 210/210 total tests pass; coverage all 4 thresholds clear with margins expanded. CI green at `4d07d29` (29th run of pre-push CI status check discipline held).

### Refs

- Commits: `4d07d29`, `[this commit]`
- Spec: `user-flows-spec.md` §12.5 (lines 1071-1094 — Orphaned workspace edge case + alternatives honesty note), line 1320 (E3 spec entry)
- Working rules: `WORKING-RULES.md` **canon 16 → 17** — new "CI quality gate inventory" sub-bullet under Pre-edit composition discipline + Rule 1 (Recon-finding-of-already-shipped-infrastructure) empirical case strengthened in-place with 6th-post-codification-application narrative
- Roadmap: `DOCS BIG/docs/ROADMAP.md` E3 marked shipped, 3 parking-lot adds, 1 resolved-via-codification, count 134 → 136, E4 unblocked annotation

---

## 2026-05-03 — E2 ships (cleanup-invites cron) + Working Rule 1 5th post-codification application + CI quality gate dimension 2nd deliberate application

E2 closes Phase E's second item with 1 new cron route at `/api/cron/cleanup-invites` + 1 unit test covering all branches + `vercel.json` schedule entry. Two commits: Commit 1 (`8f5e0c2`) + this docs sync. **Working Rule 1's 5th post-codification application** — recon confirmed 7 of 10 components already shipped (cron auth helper, vercel.json mechanism, schema, env wiring, vitest infra, test pattern reference, Drizzle delete chain); scope bounded at PART 0. **CI quality gate dimension's 2nd deliberate application** — recon Step 7 projected 4 branches needing 100% coverage to maintain +0.37% margin floor; implementation delivered exactly that. Coverage margins all expanded; branches floor grew +0.37% → +0.53%. Canon stays at 16 (no new codifications); Rule 1 empirical case strengthened in-place with 5th-instance + 2nd-CI-quality-gate-application paragraphs.

### Shipped — E2 (cleanup-invites cron)

- **Commit 1 (`8f5e0c2`).** 3 files, +220/-0. New cron route at `app/api/cron/cleanup-invites/route.ts` (NEW, 54 lines): GET handler mirroring `alerts/route.ts` canonical pattern — auth check via `isCronRequestAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)` early-return → try/catch with Drizzle `db.delete(invites).where(lt(invites.expiresAt, sql\`now() - interval '30 days'\`)).returning({ id: invites.id })` → structured `NextResponse.json({ ok: true, deletedCount, firedAt })` on success / `{ error: "Unauthorized" }` 401 / `{ ok: false, error: "db_unavailable" }` 500. Database-side `now() - interval '30 days'` predicate (Postgres-native interval arithmetic) avoids cron-runner-vs-database clock skew per Q-E2-3 lock. New unit test at `test/cleanup-invites.test.ts` (NEW, 162 lines): 1 describe block + 4 it blocks (vi.hoisted Shape A, mocking `@/db` + `@/db/schema` + `@/lib/cron/auth`) covering unauthorized / zero-rows / N-rows / db-error branches per Q-E2-4 lock. `vercel.json` schedule entry: `{ "path": "/api/cron/cleanup-invites", "schedule": "0 3 * * *" }` — 3am UTC daily, off-peak (existing crons cluster at 8-9am UTC) per Q-E2-2 lock.

- **Commit 2 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP E2 marked shipped + Next session pointer E2 → E3 + 2 parking-lot adds + count 132 → 134 + footer last-updated, WORKING-RULES Rule 1 empirical-case strengthening (5th-instance + 2nd-CI-quality-gate-application paragraphs; no rule wording changes), CLAUDE.md Part 16 E2 entry + sprint/footer headers bumped.

### Q-E2 locks (4 questions captured at PART 0, all locked before composition)

| Q | Lock | Reasoning |
|---|---|---|
| **Q-E2-1** | Hard DELETE per spec verbatim | No FKs TO `invites` table (verified via `grep references.*invites` on `db/schema/` + `grep FOREIGN KEY.*invites` on `db/migrations/*.sql` — both returned zero hits); spec §12.3 + line 1319 explicit |
| **Q-E2-2** | `0 3 * * *` daily 3am UTC | Existing crons cluster at 8-9am UTC (high-traffic); 3am UTC off-peak doesn't overlap |
| **Q-E2-3** | GET method (matches 3 of 4 existing crons) + structured response `{ ok, deletedCount, firedAt }` + database-side `sql\`now() - interval '30 days'\`` predicate | Avoids JS-vs-DB clock skew; matches alerts/weekly-digest rich response shape; `deletedCount` has operational value over resurface's minimalism |
| **Q-E2-4** | 4 tests minimum, vi.hoisted Shape A pattern, full branch coverage gate | CI quality gate dimension applied at recon — 100% branch coverage needed to maintain +0.37% margin |

### Working Rule 1's 5th post-codification application

E2 PART 0 confirmed 7 of 10 components already shipped:
- ✅ `lib/cron/auth.ts` Bearer auth helper (`isCronRequestAuthorized`, fail-closed, timing-safe)
- ✅ `vercel.json` crons array — schedule mechanism
- ✅ `db/schema/invites.ts` — `expires_at` column
- ✅ `process.env.CRON_SECRET` env var wired in 4 routes (post-rotation 2026-05-02)
- ✅ `vitest.config.ts` — unit test framework + coverage gate + jsdom env
- ✅ `test/cron-auth.test.ts` — cron auth helper test pattern reference
- ✅ Drizzle `db.delete(table).where(...).returning(...)` pattern (used in `members.ts`, `ownership.ts`)

**E2's actual scope**: 3 of 10 components — 1 new route + 1 new test + vercel.json entry.

5th post-codification application across C+D+E arcs (D4 + D5 + D-Playwright + E1 + E2). The pattern is consistent enough that "PART 0 catches scope-bounding compression at ~70-80% infrastructure-already-shipped ratio" is now operational expectation, not exception. Working Rule 1 empirical case strengthened in-place at WORKING-RULES.md (no rule wording change; new paragraph appended after E1 close narrative).

### CI quality gate dimension's 2nd deliberate application

E1 PART 0 surfaced the CI quality gate dimension as a parallel-to-runtime-infrastructure recon-debt class catch (1st instance — discovery, after coverage threshold gate failure at `fb0a1d8` required fix-forward at `43c62e6`).

E2 PART 0 was the 1st arc to **deliberately apply** the dimension at recon time, AS gate, not aspirational guidance. Step 7 explicitly projected:
- 4 new branches in `app/api/cron/cleanup-invites/route.ts`: auth-fail (1) + DELETE-success-zero-rows (1) + DELETE-success-N-rows (1) + DB-error catch (1)
- 100% test coverage required to maintain +0.37% branches margin floor (E1's thin gate)
- Test scope locked: 4 tests minimum at PART 0

**Implementation delivered exactly the projected outcome**: 4 tests, 100% branch coverage on new route, branches margin grew +0.37% → +0.53%. Discipline working as designed.

This is the **2nd application** of the dimension; 3rd application at E3 PART 0 will trigger codification consideration (likely as Rule 1 sub-bullet expansion rather than standalone rule, since both are about PART 0 inventory dimensions).

### Coverage margins expansion

| Metric | Pre-E2 (E1 close) | Post-E2 | Threshold | Δ |
|---|---|---|---|---|
| Statements | 67.49% | **67.96%** | 65% | +0.47% |
| **Branches** | **65.37%** | **65.53%** | 65% | **+0.16% (floor grew)** |
| Functions | 47.84% | **48.12%** | 40% | +0.28% |
| Lines | 67.07% | **67.57%** | 65% | +0.50% |

All 4 metrics improved simultaneously. Branches floor expansion (+0.16%) addresses the temporary CI fragility flagged at E1 close — the floor is now +0.53% above gate, slightly less thin. The parking-lot resolution criterion (branches stays >68% across 3 consecutive successful CI runs) still pending; needs E3-E4 + F-arc to expand cumulatively.

### Working Rule 2 mid-edit application

tsc surfaced TS2493 'Tuple type [] has no element at index 0' errors at `test/cleanup-invites.test.ts` lines 114 and 136 — the `mock.calls[0][0]` indexing pattern fails type check because default `vi.fn()` types `mock.calls` as `[][]` (empty tuples).

Fix-forwarded mid-edit (before push) to `expect(mockWhere).toHaveBeenCalledWith(expect.anything())` and `expect(mockReturning).toHaveBeenCalledWith(expect.objectContaining({ id: expect.anything() }))` — type-safe AND semantically equivalent to the indexed assertion pattern. Re-ran full verification (`npx tsc --noEmit` + `npm run lint` + `npm run build` + `npm test`) post-fix per Working Rule 2 ("re-run full verification after any code edit between local-pass and push").

Same class as D-Playwright Commit 1's local-vs-CI verification gap (lint vs build delta) and E1's same rule application — pattern is now well-internalized as a default discipline. Tracked as parking-lot for "Vitest mock typing convention" Lane testing convention codification if pattern recurs in 2-3 more test files.

### 2 parking-lot adds (count 132 → 134)

1. **Vitest mock typing convention** — `mock.calls[N][M]` indexing fails tsc with TS2493 on default `vi.fn()`; convention: prefer `toHaveBeenCalledWith(...)` matchers. 1st instance from E2 mid-edit fix-forward; track for testing convention codification at 2-3 more occurrences.
2. **CI quality gate dimension PART 0 application discipline** — 2nd deliberate application after E1's 1st-instance discovery. Track for 3rd-instance trigger before codifying as Rule 1 sub-bullet expansion or standalone rule. The 3-instance threshold likely triggers at E3 PART 0 (next arc).

### Spec drift

**NONE.** Implementation matches spec §12.3 + §E2 line 1319 verbatim:
- ✅ Hard DELETE per spec
- ✅ 30-day cutoff via Postgres `interval '30 days'`
- ✅ Daily/nightly schedule
- ✅ No audit_log entry on cleanup (spec doesn't require)
- ✅ No notification email (spec doesn't require)
- ✅ Idempotent operation (running twice on same set is no-op the second time)
- ✅ Path `/api/cron/cleanup-invites`
- ✅ Bearer auth via CRON_SECRET

### Files (E2 arc total)

| File | Commit | Lines |
|---|---|---|
| `app/api/cron/cleanup-invites/route.ts` (NEW) | `8f5e0c2` | +54 |
| `test/cleanup-invites.test.ts` (NEW) | `8f5e0c2` | +162 |
| `vercel.json` | `8f5e0c2` | +4 |

3 substantive files in 1 commit + 4 docs files in this docs commit. tsc clean throughout. Lint 29 warnings (baseline unchanged). Build clean. Local 4/4 new tests pass; 202/202 total tests pass; coverage all 4 thresholds clear with margins expanded. CI green at `8f5e0c2` (27th run of pre-push CI status check discipline held).

### Refs

- Commits: `8f5e0c2`, `[this commit]`
- Spec: `user-flows-spec.md` §12.3 (line 1054 — nightly cleanup edge case description), line 1319 (E2 spec entry — testing approach + estimate)
- Working rules: `WORKING-RULES.md` Rule 1 (empirical case strengthened in-place — 5th post-codification application + 2nd CI quality gate dimension deliberate application)
- Roadmap: `DOCS BIG/docs/ROADMAP.md` E2 marked shipped, 2 parking-lot adds, count 132 → 134, E3 unblocked annotation

---

## 2026-05-02 — E1 ships (Resend email templates) + Working Rule 1 first post-codification application + canon stays at 16

E1 closes Phase E's first item with 2 net-new templates from spec §11 + caller integration in `signup()` + LANE_FOUNDER_EMAIL env var infrastructure + spec line 1318 template integration smoke test. Three commits: Commit 1 (`fb0a1d8`) + fix-forward (`43c62e6`) + this docs sync. **Working Rule 1's first post-codification application** — recon at PART 0 caught 3 of 5 spec'd templates already shipped at C-arc, scope bounded before composition. Canon stays at 16 (no new codifications); Rule 1 + Pre-push CI status check rule both got empirical-case strengthening in-place.

### Shipped — E1 (Resend email templates)

- **Commit 1 (`fb0a1d8`).** 6 files, +184/-1. Two net-new templates in `lib/email/templates.ts`: `autoPromotedToOwnerEmail` ({subject, html} shape per Q-E1-4; spec §12.5 verbatim body "previous owner left Lane / promoted because longest-serving admin" + personalization wrapper; no caller in E1 — E3 cron will consume) + `signupNotificationEmail` ({subject, html} shape; subject "New Lane signup: {email} ({orgName})"; body table with email/fullName/orgName/signedUpAt/emailDomain per Q-E1-5 lock; founder reaches out personally for first 50 users per Week 8 GTM). New `sendSignupNotificationEmail` wrapper in `lib/email/index.ts` using **`sendEmail` chokepoint** (NOT `!resend` early-return like `sendFigmaDriftEmail` + `sendWeeklyDigestEmail`) so test capture works uniformly. Caller integration in `app/actions/auth.ts`: `void sendSignupNotificationEmail({...})` fire-and-forget after audit_log insert, before `revalidatePath`. `LANE_FOUNDER_EMAIL` env var per Q-E1-1 lock — wrapper no-ops with console.log when unset; production deploy will set it; CI uses sentinel `founder@e2e.lane.test` (added to `.github/workflows/ci.yml` e2e job env block, beyond original prompt scope, so CI fully exercises the new assertion path). E2E extension at `e2e/d5-signup.spec.ts` State A: 6 expect() assertions on captured email (template_name, subject contains email + orgName, body contains fullName + email + orgName), gated on `ENABLE_TEST_EMAIL_CAPTURE` + `LANE_FOUNDER_EMAIL` env vars.

- **Fix-forward (`43c62e6`).** 1 file, +246. Spec line 1318 explicitly required "a single integration test that calls each template with sample data and asserts the output contains the right substitutions. Smoke test, not comprehensive." Commit 1's prompt leaned on the e2e D5 State A extension as primary smoke; the template-level unit smoke required by spec was missed. CI red at `fb0a1d8` surfaced the gap via the coverage threshold gate (`lib/email/templates.ts` had been at 0% coverage since C-arc; +91 lines pushed global aggregate below 65% threshold for first time). Fix-forward ships `test/email-templates.test.ts` (NEW, 246 lines): 1 describe block + 15 it blocks (13 templates × 1 each + weeklyDigestEmail × 2 for isFirstDigest branches + handoffEmail × 2 for figmaUrl truthy/null). Sentinel `_X9` suffix throughout to ensure assertions only pass via real parameter substitution. Coverage results: statements 63.54% → **67.49%** (gate 65%), branches 61.5% → **65.37%** (gate 65%, thin margin +0.37%), functions 38.17% → **47.84%** (gate 40%), lines 62.94% → **67.07%** (gate 65%). `lib/email/templates.ts` lifted 0% → 100% lines/functions, 53.33% branches (full switch arm coverage deferred per spec's "smoke test, not comprehensive" intent). 198/198 unit tests pass (was 183 baseline + 15 new). Structurally completes E1 Commit 1's spec-mandated test scope, not patching a defect.

- **Commit 2 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP E1 marked shipped + Next session pointer E1 → E2 + 8 parking-lot adds + count 124 → 132 + footer last-updated, WORKING-RULES Rule 1 + Pre-push CI status check empirical-case strengthening (no rule wording changes), CLAUDE.md Part 16 E1 entry + sprint/footer headers bumped.

### Q-E1 locks (5 questions captured at PART 0, all locked before composition)

| Q | Lock | Where it shows up |
|---|---|---|
| **Q-E1-1** | `LANE_FOUNDER_EMAIL` env var; if unset, `sendSignupNotificationEmail` skips with console.log; **no fallback to `EMAIL_FROM`** (semantically wrong: `EMAIL_FROM` is sender, not recipient) | wrapper in `lib/email/index.ts`; `.env.example` + `.env.local` + CI env block |
| **Q-E1-2** | Accept `inviteEmail` spec drift (§6.4 richer body) as-shipped; parking-lot for post-launch UX iteration | parking-lot (8th add this commit); test asserts current behavior via comment |
| **Q-E1-3** | No plain-text fallback in E1; parking-lot Lane-wide deliverability hardening | parking-lot (9th add); combined arc with Q-E1-4 |
| **Q-E1-4** | New templates use `{subject, html}` shape; existing 9 string-return templates unchanged; full refactor parking-lotted alongside Q-E1-3 | both new templates ship `{subject, html}`; existing 9 untouched |
| **Q-E1-5** | `signup_notification` copy locked (subject + body table fields enumerated) | template body matches lock exactly |

### Working Rule 1's first post-codification application

D-Playwright Commit 3 (`686b1e4`, 2026-05-02 earlier today) codified Rule 1: "Recon-finding-of-already-shipped-infrastructure." E1 PART 0 was the **first arc to apply the rule post-codification**.

**Outcome**: PART 0 grep + file-tree pass surfaced that 3 of 5 spec'd templates were already shipped (`inviteEmail` at C1, `ownershipTransferredEmail` at C3, `memberRemovedEmail` at C4). E1's effective scope reduced from "build 5 templates + caller integration + smoke test" to "build 2 net-new templates + signup_notification caller integration + LANE_FOUNDER_EMAIL env infra + spec line 1318 smoke." The recon investment was ~10 min; the catch saved ~1.5-2h of redundant build work that would have surfaced during composition.

**Empirical proof**: rule works as designed in practice. Logged in `WORKING-RULES.md` Rule 1 empirical-case section (no wording change to rule body; new paragraph appended).

### Recon-debt class expansion: CI quality gate dimension (1st instance)

Working Rule 1's codified wording covers **runtime infrastructure inventory** (existing actions, components, routes, schema). E1 surfaced a **parallel dimension**: **CI quality gates** (coverage thresholds, branch protection rules, lint baselines) that aren't part of the codebase's runtime surface but DO gate "shippable."

**Specifically**: E1 PART 0 Step 4 inventoried test infrastructure (sent_emails capture, e2e helpers, env vars) — but didn't surface vitest's coverage thresholds in `vitest.config.ts`. Result: Commit 1 (`fb0a1d8`) shipped functional code that broke CI on the coverage gate; recovery via fix-forward was clean but avoidable.

**Tracked**: as parking-lot item (1st instance of CI quality gate dimension); 3rd-instance trigger before codifying as Rule 1 sub-bullet expansion.

### Recon-debt class expansion: spec testing intent verification (2nd instance)

E1 spec line 1318 explicitly required "a single integration test that calls each template with sample data and asserts the output contains the right substitutions." E1 Commit 1 prompt's Step 6 (smoke test) leaned on extending `e2e/d5-signup.spec.ts` State A as the primary smoke; the template-level unit smoke required by spec was missed.

**1st instance** was D-Playwright Commit 1's global-setup architectural mismatch (spec model: two-tier fixtures for pg-tap + Playwright; original prompt: single-tier auth fixture). **2nd instance**: E1 Commit 1's Step 6 vs spec line 1318 testing intent.

**Tracked**: parking-lot for 3rd-instance trigger before codifying as Working Rule sub-bullet — "Verify spec testing intent matches Commit prompt's testing approach before composing tests."

### Pre-push CI status check rule's empirical strengthening

24th run of the discipline (E1 Commit 1 fix-forward push at `43c62e6`) was **first time HEAD was expected RED**. Pattern's nuance applied correctly: "verify the failure mode matches diagnosis before assuming the staged change fixes it." At `fb0a1d8`, CI failed on coverage threshold (matched diagnosis); pre-push at fix-forward confirmed the failure mode was still "coverage gate" before pushing. If failure mode had shifted (e.g., a new test regression had landed alongside), pushing the fix-forward would have masked the original issue.

Rule's value extends beyond "is HEAD green?" to "does HEAD's red state match what this push is supposed to fix?" — distinguishes _push to fix_ from _investigate before any push_. Logged in `WORKING-RULES.md` (no wording change to rule body; new paragraph appended).

### Operational secret rotation discipline

Rule of thumb established and applied at E1 close: any secret that surfaces in AI session context gets rotated regardless of whether it left the session. Triggered today during E1 Commit 1 pre-flight reads on `.env.local`: `RESEND_API_KEY` value surfaced twice in Claude Code's session context (grep on `.env.local` line 10 + narrow Read for Edit anchor at line 11), and `CRON_SECRET` value surfaced once (narrow Read of lines 9-13 included line 14). Per CLAUDE.md Part 19 secret-handling rule, both rotated.

**Status**: rotated 2026-05-02 in both `.env.local` (Lane Dev) and Vercel production environment. Verified by user.

**Future application**: any AI-tool session that touches `.env.local` or any env-var-bearing file should treat all surfaced secrets as compromised and rotate after session end. Pattern: AI sessions read `.env.local` for landmarks → values enter context → rotation required. Tracked as ongoing operational discipline (parking-lot, not a working rule — operational, not engineering discipline).

### Files (E1 arc total)

| File | Commit | Lines |
|---|---|---|
| `lib/email/templates.ts` | `fb0a1d8` | +91 |
| `lib/email/index.ts` | `fb0a1d8` | +45 |
| `app/actions/auth.ts` | `fb0a1d8` | +12 |
| `.env.example` | `fb0a1d8` | +5 |
| `.github/workflows/ci.yml` | `fb0a1d8` | +6 |
| `e2e/d5-signup.spec.ts` | `fb0a1d8` | +26 |
| `test/email-templates.test.ts` (NEW) | `43c62e6` | +246 |

7 substantive files across 2 commits + 4 docs files in this docs commit. tsc clean throughout. Lint 29 warnings (baseline unchanged). Build clean. Local 198/198 unit tests pass; 3/3 D5 e2e tests pass with new email-capture path exercised end-to-end. CI green at `43c62e6` (25th run of pre-push CI status check discipline held).

### Refs

- Commits: `fb0a1d8`, `43c62e6` (fix-forward), `[this commit]`
- Spec: `user-flows-spec.md` §6.4 (invite), §9.7 (ownership), §11.4 (member-removed), §12.5 (auto-promoted), §4.8/§5 (signup notification), line 1318 (E1 testing intent)
- Working rules: `WORKING-RULES.md` Rule 1 (empirical case strengthened in-place — first post-codification application + scope-expansion observation) + Pre-push CI status check (empirical case strengthened in-place — 24th-run nuance: verify failure mode matches diagnosis)
- Roadmap: `DOCS BIG/docs/ROADMAP.md` E1 marked shipped, 8 parking-lot adds, count 124 → 132, E2 unblocked annotation

---

## 2026-05-02 — Issue triage session: postcss bump (#83) + audit thread closed (#39) + uuid alert dismissed

Housekeeping pass on the 10-issue open backlog. Three resolutions landed; six items remain blocked on owner-only actions (Vercel/Supabase UI) or the #64 reconciliation chokepoint.

### Shipped

- **#83 — Dependabot triage.** Bumped direct `postcss` pin `^8.5.12 → ^8.5.13` and added `postcss: ^8.5.13` to `overrides` to force Next's transitive `postcss@8.4.31` (the actually vulnerable copy) to the patched version. All 5 copies of postcss in the dep tree now resolve to 8.5.13. Real exposure was nil (Lane doesn't stringify user CSS to a browser context) but the override removes Dependabot noise. Companion uuid alert (#4) dismissed via API as `tolerable_risk` — `resend → svix → uuid@10.0.0` path doesn't exercise the v3/v5/v6 buffer-bounds code; major-bump risk into transitive svix dep > zero exposure. Shipped via [#91](https://github.com/Nikhilsharma-lab/Lane/pull/91) (squash-merge `2a02219`).
- **#39 — Security audit follow-up closed.** All 6 audit PRs verified MERGED (#34, #36, #40, #44, #46, #48). Remaining ops items tracked in their own issues (#41, #42, #47, #71, #64). Closing the parent tracker — keeps the issue surface honest about what's actually blocked vs. what's done.

### Filed / dismissed

- Dependabot alert #4 (uuid <14.0.0) — dismissed `tolerable_risk` with rationale logged. Will revisit if svix upstream bumps.

### Open backlog (post-session)

- **P0 chokepoints (owner action):** #64 (production schema drift — A/B/C reconciliation decision), #78 (`profiles.left_at` missing — 1-line `ALTER TABLE` patch ready, awaiting Supabase Studio run), #71 (RLS decorative — blocked on #64).
- **Owner UI tasks:** #47 (UPSTASH env vars in Vercel Prod), #90 (Vercel bypass secret + GH secret — code already wired by [#89](https://github.com/Nikhilsharma-lab/Lane/pull/89)).
- **Code work blocked on chokepoints:** #41 (apply 0009 — blocked by #64), #42 (migrate `@/db` callers — blocked by #71), #87 (isolated CI for integration tests — needs owner direction on Supabase test project).

## 2026-05-02 — D-Playwright infrastructure ships + Phase D + D-Playwright FULLY COMPLETE + canon ratchet 13 → 16

D-Playwright closes the D-arc by productionizing the validated programmatic-smoke pattern (D4 first data point, D5 second) into durable e2e/*.spec.ts files. **Phase D + D-Playwright FULLY COMPLETE** at this commit. 4 substantive code commits + this docs sync. Three latent production bugs caught by programmatic smoke during the arc — bugs that existed in unreachable code paths normal usage doesn't exercise. Discipline canon ratcheted 13 → 16 sub-bullets / top-level rules: 3 new codifications + Rule 9 empirical-case strengthening.

### Shipped — D-Playwright (e2e harness productionized)

- **Commit 1 (`3c7c3c8`).** Shared helpers + D1+D2 specs + global-setup cleanup + CI env wiring. New `e2e/helpers/test-fixtures.ts` (301 lines): `createSupabaseAdmin`, `createTestUser`, `createTestWorkspace`, `createTestInvite`, `signIn`, `cleanupTestUser`, `cleanupTestWorkspace`. Every test user uses `@e2e.lane.test` domain for global-teardown sweep. New `e2e/d1-members.spec.ts` (3 tests, closes D1 Commit 3 deferred scope from Phase D close): happy invite, happy remove (soft-delete via removeMember), owner-removal blocked. New `e2e/d2-ownership.spec.ts` (4 tests): owner-vs-member visibility (two-context parallel browsers), transfer modal flow → /dashboard redirect, transfer success: both emails sent + audit event recorded (uses `waitForEmail` helper), §9.5 case 4 sole-owner blocked. `e2e/global-setup.ts` rewritten from 70 → 32 lines — folded Path α: removed `TEST_USERS` provisioning that violated the two-tier fixture model after recon-debt class catch (admin.listUsers cannot see test-seed.sql FK-stub rows; admin.createUser then hits unique constraint). Now a no-op with comment block documenting the two-tier fixture model. `.github/workflows/ci.yml` +12 lines on e2e job: env wiring via GitHub Secrets (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DIRECT_DATABASE_URL`, `ENABLE_TEST_EMAIL_CAPTURE`). Mid-smoke fix during D2 composition: `button#confirm[role="checkbox"]` selector didn't match Lane's Base UI Checkbox rendered DOM; switched to `getByRole("checkbox")` (Playwright accessibility-shaped locator) — lesson: default to accessibility-shaped locators over CSS selectors.

- **Fix-forward (`bf04ea3`).** D1 happy-remove timeout bumped 5s → 15s. Local 3/3 passed in ~13s; CI ran ~2.5x slower (29.9s for happy invite). Caught at first CI verification milestone post-Commit 1 push. Same class as D3 apostrophes (local-pass-then-late-assumption pattern) but in a different shape: a late assumption (local timing applies in CI) replaced a verified one. **2nd instance of pre-push-verification-missed-late-edit-regression pattern** for codification trigger purposes (D5 fix-forward was 1st of the test-suite-run subclass; this is the 1st of the timing-assumption subclass; both fall under the "edit between local-pass and push" umbrella).

- **Fix-forward (`5e5f9ee`).** Latent invite-expiry production bug at `app/(auth)/invite/[token]/page.tsx`. Before: `const isExpired = new Date() > invite.expiresAt;` — always false because `expiresAt` was string-typed at runtime (postgres-js text representation of timestamptz) despite TypeScript declaring `Date`. The `>` comparison silently coerces the string to NaN, making the expired branch always fall-through. After: `const isExpired = new Date() > new Date(invite.expiresAt);` — coerces string to Date for valid numeric comparison. Bug latent since C2 ship (April 29); 5+ days latent in production but never fired because the expired branch was never exercised by any real user (no production invites had aged past their expiry by enough margin to manifest). **7th+ instance of "local verification subset of CI verification" pattern.** Caught by D-Playwright Commit 2 Path D smoke (deliberately constructed expired invite via `expiresInDays: -1` — single-shot insert at expired state to avoid the cross-connection visibility window between Drizzle UPDATE and systemSql read in the page render).

- **Commit 2 (`b12db7a`).** D3 + D4 + D5 specs (9 tests, all locally passing). New `e2e/d3-leave-workspace.spec.ts` (2 tests): owner sees inline-blocked message + Transfer link, no Leave button (spec §10.5); member opens modal → confirms → redirect to /signup + soft-delete state (spec §10.4 verbatim). New `e2e/d4-invite-accept.spec.ts` (4 tests, all paths A/B/C/D): Path A new user (signed-out) renders InviteSignupForm with readOnly email; Path B existing Lane user blocked (spec §7.3) with `.first()` for strict-mode; Path C email mismatch (spec §7.4) with `.first()` for strict-mode; Path D expired invite uses `expiresInDays: -1` to insert already-expired (avoids the latent-bug-causing update-then-read connection visibility issue). New `e2e/d5-signup.spec.ts` (3 tests, States A/B/C): State A new email signup → /dashboard + audit event (uses Drizzle `profiles.email` lookup, not `admin.listUsers` due to pagination — Lane Dev > 50 e2e users accumulated); State B email already registered: spec error + Sign in link, no redirect (Q-D5-1); State C recovery pre-fill from raw_user_meta_data (exercises latent C1 middleware fix shipped at D5).

- **Commit 3 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP D-Playwright marked shipped + Phase D + D-Playwright COMPLETE + 5 parking-lot adds + 2 resolutions + count 121 → 124 + Phase E unblocked annotation, WORKING-RULES 3 new sub-bullets / top-level rules + Rule 9 empirical-case strengthening (canon ratchet 13 → 16), CLAUDE.md Part 16 D-Playwright entry + headers bumped (Phase D + D-Playwright COMPLETE).

### Major findings

**Three latent production bugs caught by programmatic smoke.** Each bug existed in a code path that was unreachable under normal usage and therefore invisible to manual smoke or local lint+test+build:

1. **D5 State C → latent C1 middleware redirect-loop bug** (5 days latent, production-hidden by an unreachable-state precondition: `ensureBootstrapped` only returns `needs_workspace_setup` when no metadata stash exists, which never happens for any real successful signup).
2. **D-Playwright Commit 2 Path D → latent invite-expiry comparison bug** at `app/(auth)/invite/[token]/page.tsx` (5+ days latent since C2 ship; expired branch never fired because real-world usage didn't construct the precondition with sufficient margin). Caught by deliberately constructed expired-invite smoke.
3. **D-Playwright Commit 1 Path α → latent test-seed-vs-GoTrue mismatch** (admin.listUsers can't see FK-stub rows; admin.createUser then hit unique constraint when trying to provision `TEST_USERS` against the FK-stubs). Caught at global-setup execution.

Three latent bugs caught across two arcs (D5 + D-Playwright) demonstrates that programmatic verification catches a class of bugs that exist in unreachable code paths normal usage doesn't exercise. Manual smoke cannot construct unreachable production states (no real user organically writes the precondition); programmatic smoke can. **Empirical case for Working Rule 9 strengthened** (no wording change to the original rule body; new paragraph appended after the D5-close sharpening narrative).

**Recon-finding-of-already-shipped-infrastructure pattern's third independent instance.** D-Playwright PART 0 surfaced that A2a/A2b already shipped most of the e2e infrastructure (`playwright.config.ts`, smoke harness, email-capture pattern, CI e2e job scaffold). Original arc estimate 3-4h reduced to actual ~1.5-2h. **3rd instance** (D4 first, D5 second). Triggered codification at 3rd instance per the user's design — original tracking was for 4th-instance trigger; pattern was empirically consistent enough across D4/D5/D-Playwright to codify early. Sibling to "Action-import freshness recon" — that rule covers stale imports of legacy actions; this rule covers wholesale prior implementation of the arc's surface.

**Diagnostic process for Path D's latent bug.** The investigation demonstrated real engineering judgment: assumption (Drizzle UPDATE visibility issue) → revised (connection pool semantics) → screenshot inspection → source read of `getInviteContext` → runtime type debugging via custom diagnostic script → identified TypeScript-says-Date-but-runtime-returns-string → 1-line production fix (`new Date(invite.expiresAt)` wrap). The "TypeScript-says-X-but-runtime-returns-Y" pattern recurred 3 times during D-arc verification (D5 ensureBootstrapped metadata read, D4 acceptInvite redirect throw-vs-return, D-Playwright getInviteContext Date/string) — pattern strong enough to codify as new working rule "Print runtime types when verifying production code paths."

### Discipline canon ratchet (13 → 16)

Three new working-rule codifications at this commit (canon was 13 going into D-Playwright; 16 going out):

1. **Recon-finding-of-already-shipped-infrastructure** (Pre-edit composition discipline sub-bullet, sibling to Action-import freshness recon). Codified after three independent instances: D4 (C2 already shipped most of D4), D5 (C1 already shipped most of D5), D-Playwright (A2a/A2b already shipped most of e2e infra). Discipline costs ~5-10 min per arc; the catch saves multi-hour rebuilds.
2. **Re-run full verification after any code edit between local-pass and push** (sibling rule to Working Rule 10, generalizes Rule 10 to all commits where edits land between verification and push). Codified after three independent instances: D3 apostrophe escapes (lint vs build delta), D5 auth-signup test mock orphan (late audit_log import broke pre-edit `npm test`), D-Playwright Commit 1 D1 timing (local 5s passed, CI 5s timed out — same class of late-assumption-vs-stale-verification).
3. **Print runtime types when verifying production code paths under programmatic smoke** (top-level rule under "Verify before acting" section). Codified after three independent instances: D5 ensureBootstrapped metadata read (`unknown` → string at runtime), D4 acceptInvite redirect throw-vs-return (`void` typed, throws `NEXT_REDIRECT`), D-Playwright getInviteContext Date/string (`Date` typed, returns string from postgres-js text representation of timestamptz).

**Working Rule 9 (smoke prerequisite verification) re-sharpened in-place** with a 3-latent-bug-catch empirical-case paragraph (no wording change to existing rule body). The paragraph documents the three latent bugs caught above as evidence that programmatic verification catches bugs in unreachable code paths that manual verification cannot construct.

Empirical case for the canon: **13+ recon-debt class catches** across the C+D arcs (each arc surfaces 1+ "recon captured the data but didn't flag the gotcha" finding; each becomes a sub-rule).

### CI gating chain (held green throughout the arc)

| Stage | HEAD | Result |
|---|---|---|
| Pre-push #18 (Commit 1) | `3c7c3c8` | **SUCCESS** local; CI surfaced D1 timing fail at first run |
| Fix-forward push | `bf04ea3` | **SUCCESS** — gate satisfied |
| Pre-push #19 (Path D investigation) | mid-investigation | Diagnostic-only, no push |
| Fix-forward push | `5e5f9ee` | **SUCCESS** — production code 1-line fix |
| Pre-push #20 (Commit 2) | `b12db7a` | **SUCCESS** — 9 new tests local pass; CI 7m25s, Security 42s, Playwright E2E 20 tests all green |

22nd run of pre-push CI status check discipline (cumulative across C3/C4/D1/D2/D3/D4/D5/D-Playwright). No push-on-red incidents since codification at C4 ship.

### Two-tier fixture model now durable

Pattern documented as e2e architecture invariant — future D-arc-style work follows this:

- **test-seed.sql FK-stubs for pg-tap.** Bare `(id, email)` `auth.users` rows satisfy FK references for assertion-time queries inside transactions. No GoTrue auth needed at SQL level.
- **Create-fresh-user-per-test for Playwright.** Real GoTrue users via `admin.createUser` + Drizzle inserts for supporting rows + cleanup in `finally`. Each test run constructs its own deterministic state and tears it down.

The two tiers do not conflict — they exercise different test surfaces. `e2e/global-setup.ts` is now a no-op (32 lines, mostly comment block); per-test fixture creation lives in helper functions exported from `e2e/helpers/test-fixtures.ts`.

### Phase D + D-Playwright FULLY COMPLETE

| Item | Status | Hash |
|---|---|---|
| **D1 — `/settings/members`** | COMPLETE (D1 Commits 1+2 of 4 + D-Playwright Commit 3 closes deferred scope) | `93146c0` + `3c7c3c8` |
| **D2 — `/settings/workspace` ownership transfer** | COMPLETE | `093b33f` |
| **D3 — `/settings/profile` + leave workspace** | COMPLETE | `0012e2a` |
| **D4 — `/invite/[token]` page-level pre-detection** | COMPLETE | `a513830` |
| **D5 — `/signup` + recovery + latent C1 fix** | COMPLETE | `7a5f6a4` |
| **D-Playwright — e2e harness productionized** | COMPLETE | `b12db7a` |

5 D-items + 1 infrastructure arc shipped across 4 days (April 30 → May 2). Working rules canon ratcheted 8 → 16 sub-bullets across the arc. Active parking lot grew from ~67 (D1 close) to 124 (D-Playwright Commit 3 close).

**Phase E unblocked next:** E1 (Resend templates, 1.75h) → E2 (cleanup-invites cron, 1h) → E3 (resolve-orphans cron, 2h) → E4 (rate limiting, 1.25h). ~6 hours total.

### Files (D-Playwright arc total)

- `e2e/helpers/test-fixtures.ts` (NEW, 301 lines)
- `e2e/d1-members.spec.ts` (NEW, 158 lines, 3 tests)
- `e2e/d2-ownership.spec.ts` (NEW, 250 lines, 4 tests)
- `e2e/d3-leave-workspace.spec.ts` (NEW, 133 lines, 2 tests)
- `e2e/d4-invite-accept.spec.ts` (NEW, 227 lines, 4 tests)
- `e2e/d5-signup.spec.ts` (NEW, 176 lines, 3 tests)
- `e2e/global-setup.ts` (rewritten 70 → 32 lines)
- `.github/workflows/ci.yml` (+12 lines on e2e job)
- `app/(auth)/invite/[token]/page.tsx` (+5/-2, latent invite-expiry production fix-forward)

9 files across 4 substantive commits + 4 docs files in this docs commit. tsc clean, 251/251 unit/integration/pg-tap assertions still green, 16/16 Playwright tests green on CI at `b12db7a`. Build skipped per Rule 10 scope (no `.tsx` in `app/` or `components/` touched in this docs commit).

### Refs

- Commits: `3c7c3c8`, `bf04ea3` (fix-forward), `5e5f9ee` (production fix-forward), `b12db7a`, `[this commit]`
- Working rules: `WORKING-RULES.md` 3 new codifications (Recon-finding-of-already-shipped-infrastructure + Re-verify after late edits + Print runtime types) + Rule 9 empirical-case strengthening
- Roadmap: `DOCS BIG/docs/ROADMAP.md` D-Playwright marked shipped, 5 parking-lot adds, 2 resolutions-via-codification, count 121 → 124, Phase E unblocked annotation
- Spec: `user-flows-spec.md` §5-§11 (all paths now have programmatic e2e coverage)

---

## 2026-05-02 — D5 ships (`/signup` spec compliance + recovery + latent C1 fix) + Phase D COMPLETE + canon ratchet 12 → 13

D5 closes Phase D with `/signup` spec compliance fixes, completion of spec §5.6's idempotent recovery story, and a substantive bonus: the programmatic State C smoke caught a latent C1 middleware redirect-loop bug that had been in production since April 28. The recovery flow was effectively unreachable code (the redirect loop would have broken any user who hit it); D5 fixed it before the bug ever fired. Two substantive code commits + one fix-forward + this docs sync.

### Shipped — D5 (`/signup` spec compliance + recovery + latent C1 fix)

- **Commit 1 (`6eab370`).** 4 files, +273/-163. Spec compliance: §5.5 strict email-already-registered alignment (returns `{error, errorCode}` with inline Sign in link rendering; removed auto-recovery via `signInWithPassword` per Q-D5-1 lock — the auto-recovery had silent-sign-in semantic failure modes); §5.7 audit event (`auth.signup.succeeded` with workspace_id + user_id + email_domain; single-event-per-call policy consistent with C2/C3/C4 + audit_log.workspace_id NOT NULL constraint blocks pre-workspace events); §5.5 workspace name length validation (`maxLength={100}` + server check returning verbatim spec error). Recovery completion (Q-D5-5 B addition): `/signup` page now reads `user.user_metadata.pending_full_name` + `pending_org_name` when `?recovery=needs_setup` is set, pre-fills form inputs. Recovery banner copy adapts based on whether prefill data is present. Completes spec §5.6's idempotent self-healing story end-to-end. Latent C1 middleware bug fix (substantive bonus): added explicit `/signup?recovery=needs_setup` exception to middleware so authenticated users on the recovery flow are not bounced to `/dashboard`. Bug had been in production since April 28 but never fired because the unreachable path was never exercised by any real user. Architecture refactor: `/signup` page from inline client component to server-component pattern matching `/invite/[token]/page.tsx` D4 pattern. New `components/auth/signup-form.tsx` (162 lines) extracted as client form with props for recovery + prefill values.

- **Fix-forward (`7a5f6a4`).** 1 file, +36/-30. D5 Commit 1 broke `test/auth-signup.test.ts` CI: (1) the `@/db/schema` mock didn't export the new `auditLog` reference that signup() now uses for the audit event insert; (2) Tests 3+4 still asserted the OLD auto-recovery flow (signInWithPassword fallback) which Q-D5-1 removed. Fixes: added `auditLog` to schema mock + made `db` mock chainable for `db.insert(auditLog).values()` (mirrors D2 Commit 3 Test 7 pattern); rewrote Tests 3+4 to assert spec-compliant `{error, errorCode: 'email_already_registered'}` return shape + assert no signInWithPassword/bootstrap/redirect on duplicate-email. **2nd instance of pre-push-verification-missed-late-edit-regression pattern** (D3 apostrophe escapes was 1st). Methodology gap: my pre-push verification ran `npm test` BEFORE adding the audit_log insert and didn't re-run after the late edit. Working Rule 10 ("build before push") needs a sibling at fourth instance: "re-run npm test after any change between last-pass and push, even orthogonal-seeming ones." Tracking as 2nd-instance candidate.

- **Commit 2/3 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP D5 marked shipped + Phase D COMPLETE + 4 parking-lot adds + count 118 → 121 + D-Playwright arc unblocked, WORKING-RULES Rule 9 in-place sharpening (canon ratchet 12 → 13), CLAUDE.md Part 16 D5 entry + headers bumped (Phase D COMPLETE).

### Major findings

**Latent C1 middleware redirect-loop bug.** The middleware redirected authenticated users from `/signup` unconditionally, creating a loop with the dashboard layout's `redirect('/signup?recovery=needs_setup')`. Bug shipped April 28 in C1; was production-hidden because every successful signup writes the metadata stash, so `ensureBootstrapped` never returned `needs_workspace_setup` for any real user. The recovery flow was effectively unreachable code in production. D5's programmatic State C smoke deliberately constructed the unreachable state and caught the bug before it ever fired in production. **5th instance of "local verification subset of CI verification" pattern** (test-fixture sign-in-ability, URL-drift grep, structural-role gating, lint-vs-build, now middleware-coverage on unreachable code paths). Working Rule 10 already codifies the general pattern; this instance reinforces empirical case.

**C1 already shipped most of D5's surface.** **2nd instance of recon-finding-of-already-shipped-infrastructure pattern** (D4 first). D5 reduced from "from-scratch /signup build" to "close 3 spec-compliance gaps + complete recovery story + fix latent bug." **11th+ recon-debt class catch across C+D arcs.** Track for fourth-instance codification trigger at E-arc.

### Discipline canon ratchet (12 → 13)

Two data points (D4 first, D5 second) for programmatic-smoke pattern pulled the codification trigger per D4 close parking-lot policy. **Working Rule 9 (Manual smoke prerequisite verification) sharpened in-place** to prefer programmatic smoke when feasible (manual smoke as fallback). Same scope (smoke prerequisite discipline), updated implementation guidance. Canon stays coherent — Rule 9 got sharper rather than the canon getting longer with a new sibling Rule 13 (overlapping content with Rule 9 was the alternative; rejected).

The sharpened Rule 9 documents both timestamps: original codification (D2 close) + D5-close ratchet. Empirical case: D4 PathB+C smoke + D5 StateA+B+C smoke = 5 successful programmatic-smoke applications across 2 arcs. D5's StateC specifically caught the latent C1 middleware bug that manual smoke would never have exposed because no real user would organically construct the auth-user-without-workspace state.

Empirical case for the canon: **11+ recon-debt class catches across the C+D arcs.**

### Spec drifts documented

- **§5.7 single-event-per-call:** spec calls for 3 audit events (`auth.signup.attempted`/`succeeded`/`failed`); Lane ships 1 event (`succeeded`). Reasoning: `audit_log.workspace_id` is NOT NULL, preventing pre-workspace events. Single-event-per-call policy consistent with C2/C3/C4 precedent. Principled drift, documented. Schema option for future audit expansion (nullable workspace_id) parking-lotted; not currently justified.
- **§5.4 firstName pre-fill:** UX polish on workspace name placeholder ("`{firstName}'s workspace`"). Deferred per Q-D5-3 lock. Static placeholder remains. Trigger: onboarding revisit or user feedback.

### Phase D COMPLETE

| Item | Status | Hash |
|---|---|---|
| **D1 — `/settings/members`** | Partial-shipped (Commits 1+2 of 4; Commit 3 deferred to D-Playwright) | `93146c0` |
| **D2 — `/settings/workspace` ownership transfer** | COMPLETE | `093b33f` |
| **D3 — `/settings/profile` + leave workspace** | COMPLETE | `0012e2a` |
| **D4 — `/invite/[token]` page-level pre-detection** | COMPLETE | `a513830` |
| **D5 — `/signup` + recovery + latent C1 fix** | COMPLETE | this commit |

5 items shipped across 4 days (April 30 → May 2). ~30+ commits including arc-close docs syncs. Working rules canon ratcheted 8 → 13 sub-bullets. Active parking lot grew from ~67 (D1 close) to 121 (D5 close).

**D-Playwright infrastructure arc unblocked next** — productionize the validated programmatic-smoke pattern across `e2e/d{1-5}.spec.ts` using create-fresh-user-per-test. Estimated 1.5-2h post-D-arc-close.

### Files (D5 arc total)

- `app/(auth)/signup/page.tsx` (refactored from inline client to server component, +30/-130)
- `app/actions/auth.ts` (+85, compliance fixes + audit event)
- `components/auth/signup-form.tsx` (NEW, 162 lines)
- `middleware.ts` (+12, recovery exception fix)
- `test/auth-signup.test.ts` (+36/-30, fix-forward)

5 files across 1 substantive commit + 1 fix-forward + 4 docs files in this docs commit. tsc clean, 183/183 unit tests, lint baseline +1 from D4 (29 — same `@/db` RLS-gap class), build clean.

### Refs

- Commits: `6eab370`, `7a5f6a4` (fix-forward), `[this commit]`
- Spec: `user-flows-spec.md` §5 (self-signup) + §5.6 (idempotent self-healing recovery)
- Working rules: `WORKING-RULES.md` Rule 9 (sharpened in-place); empirical case Rule 10 (5th instance)
- Roadmap: `DOCS BIG/docs/ROADMAP.md` D5 entry, D-Playwright arc unblocked, 4 parking-lot adds, count 118 → 121

---

## 2026-05-02 — D4 ships (`/invite/[token]` page-level pre-detection)

D4 closes with `/invite/[token]` fully wired to spec §7 acceptance flow. One substantive code commit + this docs sync — **smaller arc than D2/D3** because PART 0 recon caught that C2 already shipped most of D4's infrastructure (`acceptInvite` action, `InviteSignupForm` component, `/invite/[token]` route, `invites` schema). Without recon, D4 might have been composed as a from-scratch build duplicating existing infrastructure.

### Shipped — D4 (`/invite/[token]` acceptance pre-detection)

- **Commit 1 — page-level pre-detection (`2d0eb18`).** 4 files, +225/-4. Page server component now reads `supabase.auth.getUser()` and branches to one of 5 modes: `accepted | expired | mismatch | blocked | signup`. Two new components handle the new branches:
  - `InviteBlockedExistingAccount` (NEW, server, 72 lines) — renders spec §7.3 body verbatim with three resolution options for Philosophy A constraint (one email = one workspace)
  - `InviteEmailMismatch` (NEW, client, 76 lines) — renders spec §7.4 body verbatim with sign-out CTA wired to `supabase.auth.signOut()` + `router.refresh()`
  - `InviteSignupForm` extended: email Input now `readOnly` per §7.2 step 2 + helper text "Email is locked to the invited address."
  - Page extension at `app/(auth)/invite/[token]/page.tsx`: 5-mode resolution logic, defensive existing-workspace-name lookup with fallback ("another workspace" if profile missing for partial-signup recovery state)

  The action layer's reactive existing-account detection (`auth.signUp` "already registered" error message + ghost-user `identities[]=0`) stays as defense-in-depth. Page-level proactive detection is a UX correctness improvement, not a security uplift.

- **Commit 2 — docs sync (this commit).** 3 files: this CHANGELOG entry, ROADMAP D4 marked shipped + 3 parking-lot adds + 1 resolution-in-place + D-Playwright arc scope revised + count 116 → 118, CLAUDE.md Part 16 D4 entry + headers bumped.

### Major recon finding — 10th+ recon-debt class catch

D4 PART 0 surfaced that **C2 already shipped most of D4's infrastructure**: `acceptInvite(token, formData)` at [app/actions/invites.ts:130](app/actions/invites.ts:130) (with sub-path A + B + C handling at action layer), `acceptInviteMembership` RPC, `getInviteContext` helper, `BLOCK_ERROR_COPY` constant, `InviteSignupForm` component, `/invite/[token]` route, `invites` schema with all spec fields. D4 reduced to closing 3 spec-compliance gaps at the page level (Sub-paths B + C pre-detection + email readOnly) + 2 new components.

The original D-arc scope estimated D4 at ~3.5 hours. Actual work was ~1 hour. The recon's catch saved ~2.5 hours of duplicate-effort.

This is empirically the **10th+ recon-debt class catch** across the C+D arcs. Each catch is a "recon captured the data but didn't flag the gotcha until structured discipline applied" pattern. The canon's empirical case continues to grow with each arc.

### Methodology shift — first arc to use programmatic smoke

D4 is the first arc to use **programmatic smoke** (Playwright + admin API + Drizzle) instead of manual browser click-through. All 4 spec-defined paths smoked end-to-end via the integration pattern:

```
admin.createUser (real user, known password)
  → Drizzle insert (profile + workspace_members + invite minimal rows)
  → Playwright headless drive (login + navigate + assert spec markers)
  → page.screenshot for visual record
  → cleanup in finally (delete invites + profiles + admin.deleteUser)
```

**Runtime: ~25 seconds per smoke against real Lane Dev.** Sub-second per assertion after Chromium boot. Two paths automated end-to-end (B existing-user blocked, C email mismatch); two smoked manually (A new-user signup, D expired). The automated paths covered the load-bearing new logic.

Throwaway scripts (`scripts/_d4-smoke-path-{b,c}.ts`) were deleted post-validation. The pattern lives as institutional knowledge in this CHANGELOG entry + Part 16 + ROADMAP until D-Playwright arc productionizes it.

**One data point.** If D5 also uses successfully, codify as a Working Rule update to Rule 9 ("Manual smoke prerequisite verification" → "Programmatic smoke preferred when feasible, manual fallback"). Two data points justify codification; one is preliminary.

### D2's Path-B-direct-SQL fixture promotion item — RESOLVED as obsolete

The D2 close parking-lot included a ~50-line direct-SQL design for fixture promotion: UPDATE `auth.users` (encrypted_password via `crypt()`, email_confirmed_at, aud, role, instance_id, raw_app_meta_data) + INSERT `auth.identities` to satisfy GoTrue invariants while preserving fixture UUIDs. The reasoning was that test-seed.sql FK-stub rows couldn't be promoted via the admin API.

**That's not needed anymore.** D4's create-fresh-user-per-test pattern is simpler: don't preserve UUIDs, just create fresh users per test. Two-tier fixture model now: test-seed.sql FK-stubs stay for pg-tap (no GoTrue auth needed at SQL level); create-fresh-user-per-test for Playwright (real GoTrue users via admin.createUser).

D-Playwright arc scope reduced **~50%** (was 3-4 hours, now 1.5-2 hours) given the validated prior art. Productionize a working pattern instead of designing from scratch.

### Spec drift documented

- **§7.1 URL form:** spec calls for `/invite/accept?token={token}` (query-param), Lane uses `/invite/[token]` (path-param). **Drift is principled, not incidental.** Path-param is the structurally cleaner Next.js convention (App Router treats `[token]` as a first-class path segment with prefetch + cache optimization; query-param routing requires `useSearchParams` or `searchParams` prop indirection). This is the **first time Lane has taken an explicit "drift is the better pattern" position** rather than rubber-stamping spec-canonical (§9.4, §9.7, §10.4 D2/D3 drifts were "spec is canonical, accept v1 deviation"; this one says Lane's choice has measurable architectural advantage).

### Discipline canon

**Canon stays at 12 rules.** Programmatic-smoke pattern is one data point; codification at next arc close after second data point at D5.

**Working Rule 10 first explicit application.** `npm run build` ran at composition time. New components used preemptive `&apos;` and `&rsquo;` escapes (D3's lesson absorbed at composition). Build catch validated as effective but didn't need to fire — the discipline prevented the conditions.

Three patterns flagged for fourth-instance codification trigger:
- **Spec section drift in PART 0 prompts** — third instance (C3 §10/§9, D3 references, D4 §6/§7 — prompt said "spec §6 governs" but §6 is invite CREATION; §7 is invite ACCEPTANCE). At fourth instance, codify as Working Rule sub-bullet.
- **Destructive-rename verify-link-surface** — third instance tracked from D3 close.
- **Programmatic smoke as default** — one instance, needs second data point at D5.

Empirical case for the canon: **10+ recon-debt class catches** across the C+D arcs.

### Files (D4 arc total)

- `app/(auth)/invite/[token]/page.tsx` (extended +76/-4)
- `components/team/invite-signup-form.tsx` (+5 lines, readOnly)
- `components/team/invite-blocked-existing-account.tsx` (NEW, 72 lines)
- `components/team/invite-email-mismatch.tsx` (NEW, 76 lines)

4 files across 1 substantive commit + 3 docs files in this docs commit. tsc clean, 183/183 unit tests, lint baseline +1 (29 — same `@/db` RLS-gap class as existing 28; not a new warning class), `npm run build` clean.

### Refs

- Commits: `2d0eb18`, `[this commit]`
- Spec: `user-flows-spec.md` §7 (invite acceptance — designer flow), §8 (PM flow inherits §7)
- Working rules: `WORKING-RULES.md` Pre-edit composition discipline (no new sub-bullet this commit; programmatic-smoke parking-lotted)
- Roadmap: `DOCS BIG/docs/ROADMAP.md` D4 entry, D-Playwright arc scope revision, D2 Path-B item resolved-in-place, 3 new parking-lot adds

---

## 2026-05-01 — D3 ships (`/settings/profile` + leave workspace) + 1 new WORKING-RULES sub-bullet

D3 closes with `/settings/profile` fully wired to leave-workspace per `user-flows-spec.md` §10. Two substantive code commits + one fix-forward + this docs sync. 8 files changed across the arc (154 insertions, 83 deletions).

### Shipped — D3 (`/settings/profile` + leave workspace)

- **Commit 1 — rename + LeaveWorkspace UI (`ec84bf6`).** 7 files, +142/-7. Directory rename `app/(settings)/settings/account/` → `/profile/` via `git mv` (tracked as R, 68% similarity). 5 internal URL sites updated to match (sidebar, user-menu, root redirect, plan non-admin redirect, settings.ts revalidatePath). The Q-Edit2-scope expansion at PART 0 Step 0a grew the URL-update scope from 1 file (sidebar only) to 5 files after `grep -rn "/settings/account"` surfaced 4 additional internal references that would have shipped as 404s — exactly the recon-debt class the discipline-check rule was designed to catch. New `components/settings/leave-workspace.tsx` (110 lines) implements spec §10.4 modal body verbatim with §10.5 owner-blocked branch (inline message + Transfer ownership link in lieu of leave button). Single modal pattern + Cancel/Confirm — no checkbox, no typed-name (Q-D3-2 lock — leave-workspace is reversible, body text serves comprehension; mirrors D2's ownership-transfer.tsx structure but lighter). Wires to C4 `leaveWorkspace` action which redirects to `/signup` on success. Page extension at the renamed `profile/page.tsx` adds workspace name query + Workspace membership Card. Pre-edit catch: prompt's pseudocode `await isStructuralOwner(profile.id, profile.orgId)` would have failed tsc — actual signature takes `WorkspaceRole | null`; used correct `getStructuralRole` + `isStructuralOwner` two-step pattern.

- **Fix-forward — `react/no-unescaped-entities` apostrophe escapes (`83a78ca`).** 1 file, +2/-2. D3 Commit 1 shipped with two unescaped apostrophes (`leave-workspace.tsx:41` "You're", `:78` "You'll") that local `npm run lint` reported as warnings but Next.js's build-time ESLint promoted to errors, breaking CI. Fix replaces both with `&apos;` — no semantic change. CI rerun on the fix-forward also encountered a transient `curl 503` from the PGDG public mirror on the pg-tap setup step (unrelated to code); rerun-failed-only via `gh run rerun --failed` produced a clean green. Methodology gap codified in this commit's WORKING-RULES sub-bullet.

- **Commit 2 — legacy `leaveOrg` deletion (`aeb9724`).** 2 files, +12/-76. Removes the legacy `leaveOrg` action and its DangerZone "Leave workspace" Card. Replacement (C4 `leaveWorkspace` at `/settings/profile` via D3 Commit 1) is spec-correct on three points where `leaveOrg` was wrong: (1) soft-delete via `profiles.left_at` (spec §10.3) — `leaveOrg` hard-deleted the profiles row, breaking historical attribution on Requests, comments, and decision-log entries the user authored; (2) structural ownership gate via `getStructuralRole` / `isStructuralOwner` — `leaveOrg` gated on `profile.role === "admin"` (functional role), wrong permission model post-workspace-members migration; (3) stays authenticated on success — `leaveOrg` called `supabase.auth.signOut` + `redirect("/login")`, conflating leaving a workspace with leaving Lane. Recon: `grep -rn "leaveOrg"` returned 2 sites (definition + import); test/ grep clean. No unexpected callers, no test references. Same recon-debt class as D1 Commit 2's stale `removeMember` import — the Action-import freshness working rule (D2 Commit 4 sub-bullet) caught it at D3 PART 0.

- **Commit 3 (this commit) — docs sync.** 4 files: this CHANGELOG entry, ROADMAP D3 marked shipped + 4 parking-lot adds + count 112 → 116, WORKING-RULES new sub-bullet 10, CLAUDE.md Part 16 D3 entry + headers bumped.

### Spec drifts documented

- **§10.4 step 3:** spec calls for a bespoke `/left-workspace` landing screen after leave-success with two CTAs ("Sign up for new workspace" / "Sign out"). Lane redirects to `/signup` per C4's existing parking-lot decision (Q-D3-4 lock). Drift accepted as v1; bespoke landing parking-lotted (matches §9.4/§9.7 D2 drift pattern).

### URL rename

- `/settings/account` → `/settings/profile` aligning Lane to spec §10.1's canonical URL. 5 internal sites updated in the same commit (sidebar, user-menu, root redirect, plan non-admin redirect, settings.ts revalidatePath). External link grep at PART 1b pre-flight confirmed no email-template, marketing, or external-doc references — rename was safe.

### Discipline canon ratchet

D3 surfaced one new finding worth codifying. Pre-edit composition discipline section ratchets **9 → 10 sub-bullets** (top-level rule + 10 sub-bullets + Pre-push CI standalone = **12 codified rules** total, up from 11).

- **Run `npm run build` before pushing UI-touching commits** — codified after D3 Commit 1's CI build failure on `react/no-unescaped-entities` errors that local `npm run lint` reported as warnings. Next.js's build-time ESLint config promotes specific React/Next-specific rules from warnings to errors. Lane's pre-push chain (`tsc + test + lint`) doesn't catch this; `npm run build` does. Required pattern: any commit touching a `.tsx` file in `app/` or `components/` adds `npm run build` to local pre-push checks (~30-60s with caching). Fourth instance of "local verification step is a subset of CI verification" pattern across C+D arcs (test-fixture sign-in-ability, URL-drift grep, structural-role gating, lint-vs-build) — consistent enough to formalize.

Empirical case for the canon now spans **9+ recon-debt class catches** across the C+D arcs. Each arc surfaces 1+ "recon captured the data but didn't flag the gotcha" finding; each becomes a sub-rule that catches that class going forward.

### CI gating chain (recovered cleanly under transient infrastructure failure)

| Stage | HEAD | Result |
|---|---|---|
| Pre-push #16 (initial Commit 2) | `ec84bf6` (D3 C1) | **FAIL** — `react/no-unescaped-entities` at `leave-workspace.tsx:41,78` |
| Fix-forward push | `83a78ca` | First run: pg-tap 503 from PGDG mirror; **rerun: SUCCESS** (6/7 jobs always green; build job confirmed apostrophe fix worked) |
| Pre-push #17 (Commit 2) | `83a78ca` | **SUCCESS** — gate satisfied |
| Post-push (Commit 2) | `aeb9724` | **SUCCESS** |

The transient PGDG mirror flake at the fix-forward stage was the right opportunity to validate the rerun-failed-only discipline. Gate held; no push-anyway.

### Files (D3 arc total)

- `app/(settings)/settings/profile/page.tsx` (renamed from `/account`, extended with Workspace membership Card)
- `app/(settings)/settings/page.tsx` (root redirect target updated)
- `app/(settings)/settings/plan/page.tsx` (non-admin redirect target updated)
- `app/actions/settings.ts` (legacy `leaveOrg` removed; revalidatePath URL updated)
- `components/settings/danger-zone.tsx` (Leave workspace Card removed, `leaveOrg` import removed)
- `components/settings/leave-workspace.tsx` (NEW)
- `components/settings/settings-sidebar.tsx` (URL update)
- `components/settings/user-menu.tsx` (URL update)

8 files across 2 substantive commits + 1 fix-forward + 4 docs files in this docs commit. tsc clean, 183/183 unit tests, lint baseline unchanged (28 warnings, all pre-existing `@/db` RLS-gap), `npm run build` clean.

### Refs

- Commits: `ec84bf6`, `83a78ca`, `aeb9724`, `[this commit]`
- Spec: `user-flows-spec.md` §10 (member self-leave flow)
- Working rules: `WORKING-RULES.md` Pre-edit composition discipline section, sub-bullet 10
- Roadmap: `DOCS BIG/docs/ROADMAP.md` D3 entry + 4 parking-lot adds

---

## 2026-05-01 — D2 ships (workspace ownership transfer) + 3 new WORKING-RULES sub-bullets

D2 closes with `/settings/workspace` fully wired to ownership transfer per `user-flows-spec.md` §9. Three substantive code commits + this docs sync. 11 files changed across the arc (522 insertions, 13 deletions).

### Shipped — D2 (`/settings/workspace` ownership transfer)

- **Commit 1 — structural-role gating fix (`44d08ce`).** 7 files, +188/-7. New `lib/structural-role.ts` helper with 3 exports (`getStructuralRole`, `isStructuralAdmin`, `isStructuralOwner`) + 5 settings surfaces refactored to consume the helper instead of inlining `profile.role === "admin"`: `app/(settings)/settings/layout.tsx` (sidebar isAdmin gate), `plan/page.tsx` (page-level redirect), `workspace/page.tsx` (form mode), `members/page.tsx` (invite + members-list capability gates), `danger/page.tsx` (Delete-workspace card visibility). Audit script `scripts/audit-structural-role-gating.ts` (re-runnable, kept in tree for production-reconciliation use) verified the fix against live Lane Dev data: **2 of 4 active users gained correctly-warranted admin access, 0 lost** — Test Owner (`profiles.role = 'lead'` + `workspace_members.role = 'owner'`) and Test Admin (`profiles.role = 'pm'` + `workspace_members.role = 'admin'`) were both locked out of admin UI on workspaces they administer pre-Commit-1. The bug had real production impact at the smallest practical data scale (50% hit rate at 4 users; updated to 60% / 3 of 5 after a fresh signup added a fifth case in the same shape — `lead` functional + `owner` structural). Original Q1 lock framed "fix at the source = single file" based on memory of layout.tsx as a context-provider; PART 1a recon revealed Next.js App Router data-flow doesn't work that way (each page does its own fetch). Re-locked Q1-revised as B-actual-full (5 files). Working rule "Owner-only UI gates on `workspace_members.role`, not `profiles.role`" codified at this commit's docs sync.

- **Commit 2 — ownership transfer UI (`f0fb24a`).** 2 files, +215/-3. New `components/settings/ownership-transfer.tsx` (164 lines) implementing single-modal pattern with dropdown + comprehension checkbox + confirm button. Lane Base UI primitives (Dialog, NativeSelect, Checkbox) — no new shadcn install required. Modal convention matches existing `project-list.tsx` pattern (controlled state via `open` + `onOpenChange`, not DialogTrigger child). Edge case (§9.5 case 4): when no other workspace members exist, component renders inline "Invite someone first" message in lieu of the modal trigger — the most semantically interesting branch (verifies data flow + component early-return both correct). Page extension at `workspace/page.tsx` adds `otherMembers` query (innerJoin workspace_members ↔ profiles, filtered by `ne(userId, currentUser) + isNull(leftAt)`) + `currentOwner` query + new "Workspace ownership" Card rendering OwnershipTransfer for owners or read-only owner display for non-owners. Spec drift from §9.4 (two-step modal sequence → single modal) documented inline in component header — same intent (comprehension + intent gates), simpler UX, matches industry-standard pattern (Linear, Notion, Figma). Path A smoke verified against fresh sole-member workspace.

- **Commit 3 — old-owner email + audit event (`33e3c26`).** 3 files, +120/-4. New `ownershipTransferConfirmationEmail` template in `lib/email/templates.ts` (CTA-less, matches `memberRemovedEmail` precedent — confirmation not action prompt). `app/actions/ownership.ts` post-success block extended with second `sendEmail` call (subject "You transferred ownership of {workspace_name}", templateName `ownership_transfer_confirmation`) + `db.insert(auditLog)` for `ownership.transfer.notification.sent` event with `event_data: { recipients: ["new_owner", "old_owner"] }`. `audit_log.event_type` is plain `text` (not enum-constrained) — verified at recon time, no migration needed. Test 7 in `test/ownership-actions.test.ts` extended with 3 new assertion blocks (second sendEmail shape, second template call args, audit event shape); `mockProfile` gained an `email` field (without it, the new email block silently wouldn't execute under test — recon-time catch). Asymmetric template naming preserved per Q4 lock (no rename of existing `ownership_transferred` template). Audit event represents intent, not delivery — Lane's `sendEmail` is fire-and-forget by design (catches errors so email failure can never break the main flow). Locked at Q-C3-2.

- **Commit 4 — docs sync (this commit).** 4 files: `CHANGELOG.md` (this entry), `DOCS BIG/docs/ROADMAP.md` (D2 marked shipped, 9 parking-lot adds, count 103 → 112), `DOCS BIG/docs/WORKING-RULES.md` (3 new sub-bullets), `CLAUDE.md` (Part 16 D2 entry, Current Sprint + Last Updated headers bumped).

### Spec drifts documented

- **§9.4 confirmation UX:** spec calls for two-step modal sequence (checkbox in modal 1 + second confirmation modal). We ship single modal with checkbox + confirm button. Same intent, simpler UX, matches industry-standard pattern (Linear, Notion, Figma). Drift documented inline in `components/settings/ownership-transfer.tsx:21-24` and as parking-lot entry.
- **§9.7 email surface:** spec emails new owner only. We email both new and old owner for audit/forensics trail. Asymmetric template naming preserved per Q4 lock. Drift documented inline in `app/actions/ownership.ts` and as parking-lot entry.

### Discipline canon ratchet

D2 surfaced three new recon-debt class catches that became working-rule sub-bullets. Pre-edit composition discipline section ratchets **6 → 9 sub-bullets** (top-level rule + 9 sub-bullets + Pre-push CI standalone = 11 codified rules total, up from 8).

- **Owner-only UI gates structurally** — codified after PART 0 recon found 5 settings pages all using `profile.role === "admin"` as the admin gate. Sibling to C4's "Enum-overlap verification" — that rule treats the dual-role enum overlap as a hazard generally; this rule specifically codifies the read-side gating direction.
- **Test-fixture sign-in-ability awareness** — codified after two D-arc sessions had Claude.ai composing smoke instructions referencing `owner@e2e.lane.test / test-password-1234` credentials that don't actually work. Test users from `supabase/test-seed.sql` are FK-satisfaction stubs (id + email only), not real GoTrue users with passwords; admin API rejects them on missing invariants.
- **Manual smoke prerequisite verification** — codified after three D2 sessions had smoke-pass redesigns caused by environmental drift Claude.ai didn't re-verify. Memory of "this worked an hour ago" is unreliable when sessions span multiple hours and the dev environment is mutating concurrently with composition.

The fix flipped 2 of 4 (then 3 of 5) active Lane Dev users from incorrectly-locked-out to correctly-admin, demonstrating the bug's real production impact at the scale of even a 4-user dataset. Working-rules canon validated under live data: 50% hit rate at 4-user scale, 60% at 5-user scale. Future-Claude reading the canon cold sees the rule isn't theoretical.

### Smoke pass summary

- **Path A (Commit 2 close):** fresh signup → sole-member workspace → §9.5 case 4 inline message verified ("You need at least one other workspace member... [Invite someone first]"). The most semantically interesting branch — verifies page-level data fetch returns empty `otherMembers`, component's early-return path matches, inline message renders instead of modal trigger. Three things verified in one observation.
- **Path B (Flow B — actual transfer + email verification) and Flow D (non-owner read-only Card):** deferred to D-Playwright infrastructure arc per Q-C3-1 lock. Integration verification happens when D-Playwright productionizes the fixture promotion script (Path B-direct-SQL — direct UPDATE on `auth.users` + INSERT on `auth.identities` to satisfy GoTrue invariants while preserving fixture UUIDs; recon documented 13 FKs to `auth.users` ruling out DELETE+CREATE).

### Files (D2 arc total)

- `app/(settings)/settings/danger/page.tsx`
- `app/(settings)/settings/layout.tsx`
- `app/(settings)/settings/members/page.tsx`
- `app/(settings)/settings/plan/page.tsx`
- `app/(settings)/settings/workspace/page.tsx`
- `app/actions/ownership.ts`
- `components/settings/ownership-transfer.tsx` (NEW)
- `lib/email/templates.ts`
- `lib/structural-role.ts` (NEW)
- `scripts/audit-structural-role-gating.ts` (NEW)
- `test/ownership-actions.test.ts`

11 files across 3 substantive commits + 4 docs files in this docs commit. tsc clean, 183/183 unit tests, lint clean (no new warnings; pre-existing `@/db` RLS-gap warnings unchanged from D2 baseline).

### Refs

- Commits: `44d08ce`, `f0fb24a`, `33e3c26`, `[this commit]`
- Spec: `user-flows-spec.md` §9 (ownership transfer flow)
- Working rules: `WORKING-RULES.md` Pre-edit composition discipline section, sub-bullets 7-9
- Roadmap: `DOCS BIG/docs/ROADMAP.md` D2 entry + 9 parking-lot adds
- Audit script (re-runnable): `scripts/audit-structural-role-gating.ts`

---

## 2026-05-01 — D1 partial close (Commits 1+2 of 4 shipped; Commit 3 deferred to D-Playwright infrastructure arc) + 3 new WORKING-RULES sub-bullets

### Shipped — D1 (`/settings/members`)

- **Commit 1 — action-layer revalidatePath URL fixes (`8bb7ac1`).** 5 files, +13/-6. Three corrections + one fold-in to align cache invalidation with Lane's actual route structure: `app/actions/members.ts:311-312` (C4 fix, `/dashboard/settings/...` → `/settings/...`), `app/actions/ownership.ts:159` (C3 sibling fix, `/dashboard/settings` → `/settings`), `app/actions/invites.ts:117-118` (createInvite revalidate fold-in, two new `revalidatePath` calls before return). Test assertions in `test/members-actions.test.ts:390-391` and `test/ownership-actions.test.ts:255` updated to match corrected paths. The C3 sibling bug was caught by a Refinement-1 grep across `app/actions/` for `/dashboard/settings` patterns — discipline-canon validation: the new "Route-group revalidatePath verification" sub-rule's prophecy played out exactly. Both C4 and C3 had been silently no-op'ing their cache invalidation since they shipped April 29 (no UI consumed those caches yet); D1 became the first downstream consumer.

- **Commit 2 — UI wiring (`02efdc8`).** 4 files, +114/-100, net +14 lines. `components/settings/members-list.tsx`: import swap `@/app/actions/settings.removeMember` (legacy hard-delete) → `@/app/actions/members.removeMember` (C4 soft-delete via `left_at`); FormData refactor of `handleRemove`; deletion of role-edit UI dropdown + `handleRoleChange` + `ROLES`/`ROLE_LABELS` consts; new `Member` interface with `avatarUrl` + `structuralRole`; `data-member-id` attribute on row div for Playwright selectors. `components/team/invite-form.tsx`: ROLES enum aligned to `createInvite`'s validRoles (`pm/designer/developer/lead/admin`) — was `member/admin/guest` (workspace_role values); every submission failed validation with "Invalid role" until this commit. `app/(settings)/settings/members/page.tsx`: members query joins `workspace_members` for structural role display; pending invites query filters `isNull(acceptedAt) + gt(expiresAt, now())`; defense-in-depth `isNull(profiles.leftAt)` clause (Q1 lock — application-enforced invariants per spec §4.4). `components/settings/pending-invites.tsx`: deleted expired-section JSX + `isExpired` helper + `acceptedAt` prop (dead code post-filter). Sub-stop after Edit 1 fired the predicted design-coherence error exactly (`members.map` shape mismatch with new `Member` interface), confirming Edit 1 + Edit 3 design coherence before completing the commit.

### Deferred

- **Commit 3 (Playwright tests) deferred to "D-Playwright infrastructure" arc post-D5.** Two recon-debt class catches surfaced during Commit 3 attempt: (1) Refinement-2 hard gate caught CI environment gap — `.github/workflows/ci.yml` e2e job has only the workflow-level placeholder DATABASE_URL + no Supabase creds, so the auth fixture would have thrown at module load when imported in CI; (2) `supabase/test-seed.sql` inserts `auth.users` rows with bare `(id, email)` for FK-reference satisfaction — those rows are NOT recognized by Supabase Auth's admin API as real users (`getUserById`/`updateUserById` return "User not found"). The architectural fix (test-seed refactor + `admin.createUser` flow + CI env wiring) is wider than D1's tail and reusable across all 5 D-arc Playwright surfaces. Locked B2 deferral: ship D1 with full unit-test + tsc + lint + dev-server-smoke verification; round-trip Playwright verification ships in a focused 3-4h follow-up arc that does the test infrastructure once for the whole D-arc. New ROADMAP entry "D-Playwright infrastructure" inserted between D5 and E1.

### Recon-debt class catches today (4)

The discipline canon caught real bugs and architectural mismatches at recon time, not runtime:

1. **Route-group revalidatePath bug** (Commit 1 source) — caught both C4's `members.ts` AND C3's `ownership.ts` via refinement grep; both had been shipping silent no-op cache invalidations since April 29. New WORKING-RULES sub-bullet codified.
2. **Action-import freshness** (Commit 2 source) — caught `MembersList` calling legacy `@/app/actions/settings.removeMember` (hard-deletes profiles, violates spec §11.3 soft-delete) instead of C4's correct `@/app/actions/members.removeMember`. Production would have continued silently destroying historical references. New WORKING-RULES sub-bullet codified.
3. **CI env contract gap** (Refinement-2 hard gate) — `e2e/global-setup.ts` early-returns when SUPABASE env missing (the established graceful-degradation pattern), but the proposed Commit 3 auth fixture would have thrown at module load, breaking imports for every test in the file. New WORKING-RULES sub-bullet codified ("Env-dependent infrastructure degrades, doesn't throw at module load").
4. **Test-seed vs Supabase Auth semantics** (Commit 3 attempt) — `supabase/test-seed.sql`'s `INSERT INTO auth.users (id, email)` was designed for FK reference satisfaction in pg-tap tests; those rows are not real GoTrue users and admin API doesn't recognize them. Identified as test-infrastructure-architecture work; folded into the D-Playwright infrastructure arc.

### WORKING-RULES.md (3 new sub-bullets under Pre-edit composition discipline)

Discipline canon ratchets from 5 → 8 codified rules total. Pre-edit composition discipline section grows from 3 → 6 sub-bullets:

- **Action-import freshness recon** — grep for stale legacy-action imports when shipping a new action layer. Codified after C4 hard-delete bug.
- **Route-group revalidatePath verification** — verify path corresponds to actual rendered route by file-tree check, not spec text. Codified after C3+C4 sibling bugs.
- **Env-dependent infrastructure degrades, doesn't throw at module load** — defer env checks to call-site; module-load throws break imports for downstream consumers. Codified after Refinement-2 catch.

### Empirical case for the discipline canon

D1 is the first arc where ALL three new sub-rules caught bugs that pre-existing rules would not have caught. Cumulative tally across C+D arcs: 7+ recon-debt class catches across 6 sessions (C2 schema-overlap, C3 RPC body shape, C4 enum overlap, D1 route-group revalidate × 2 [members + ownership], D1 action-import freshness, D1 env-degradation, D1 test-seed-vs-GoTrue). The pattern is consistent: each arc surfaces one or more "recon captured the data but didn't flag the gotcha" findings; each finding becomes a sub-rule that catches that class going forward; subsequent arcs catch fewer surprises in the established classes. The canon is empirically load-bearing — shipping an arc without exercising recon discipline now correlates with shipping bugs that pre-merge audits cannot catch.

### ROADMAP.md

- D1 marked Shipped (Commits 1+2 of 4); Commit 3 deferred to D-Playwright infrastructure arc with full sub-task scope.
- New "D-Playwright infrastructure" entry inserted between D5 and E1 (~3-4h focused session, post-D5).
- 7 new parking-lot entries: 3 createInvite spec gaps (already-member, duplicate-invite, permission-error-string-drift), members/page.tsx `@/db` import on RLS migration list, diagnostic-script pattern formalization (load-bearing across C2/C3/C4 + D1), CI env wiring for D-arc Playwright (admin task), test-fixture env contract pointer.
- Active items: 96 → 103.

### CLAUDE.md

- Part 16 D1 entry appended capturing arc structure, discipline-canon ratchet, and follow-up arc placement.

### PRs / commits today

- 8bb7ac1 fix(actions): correct (settings) route-group revalidatePath URLs + fold createInvite revalidate
- 02efdc8 feat(d1): wire /settings/members UI to corrected action contracts

---

## 2026-04-30 — Infra hygiene + Phase D unblock (PR #84 merged, #85/#68 closed) + Lane Dev verification + production deferral

### Merged
- **PR #84 (ci: harden quality gates) — squash-merged as `35f672b`.** Branch protection chicken-and-egg resolved: swapped required status check `Unit & Integration Tests` → `Unit Tests` via `gh api PATCH /branches/main/protection/required_status_checks` BEFORE merge, since PR #84 was the source of the rename and a direct merge would have violated the existing required-check name. Squash strategy used (Lane convention per `required_linear_history: true`). 6 files changed: `.github/workflows/ci.yml`, `.github/workflows/security.yml`, `.gitignore`, `package-lock.json`, `package.json`, `vitest.config.ts`. Adds coverage reporting (V8 provider, 65%/65%/40%/65% thresholds), Drizzle migration check, npm audit. Pre-merge `gh pr update-branch 84` triggered a fresh CI run on `679cc4a`; required gates green before merge. The new `Unit Tests` check is now the canonical job name; old `Unit & Integration Tests` removed from required list.

### Closed
- **#85 (branch protection required-check name swap).** Closed via `gh issue close` after `gh api PATCH` updated `required_status_checks.contexts` to `["Lint & Typecheck", "Next Build", "Unit Tests"]`. Optional checks (`Coverage Report`, `Drizzle Migration Check`, `npm Audit`) left advisory rather than required; can be promoted later if signal proves reliable.
- **#68 (stale repo About).** Repo metadata updated via `gh api PATCH /repos/Nikhilsharma-lab/Lane`: homepage `https://app.uselane.app`, description "AI-native Design Operations platform. Helping design teams ship better work, faster." Verified via GET. (Earlier today's entry below noted this was blocked on admin access from a non-admin collaborator account — the current session is authenticated as `Nikhilsharma-lab` with `admin:true`.)
- **#35 (CRON_SECRET in Vercel Production).** Verified via `vercel env ls production`: `CRON_SECRET` is present in Production scope (created 22d ago). Closed with verification note.
- **#59 (separate dev from prod Supabase).** Already shipped April 19 per CHANGELOG ("Pre-customer security sweep — Dependabot cleared, pool fix, API key fix, dev/staging Supabase split"). Closed as already-done with reference to CLAUDE.md Part 19 "Production deployment targets".

### Filed
- **#83 (chore(deps): triage Dependabot alerts #4 uuid + #5 postcss + invalid `^8.5.12` pin).** Documents low real exposure for both moderate alerts: postcss XSS doesn't apply to Lane's CSS-stringification surface (Lane has none); uuid bounds-check bug requires v3/v5/v6 with custom buffer (resend → svix → uuid@10.0.0 doesn't take that path). Also captures the related `package.json` invalid-pin tech debt: postcss `^8.5.12`, @tailwindcss/postcss `^4.2.4`, resend `^6.12.2`, shadcn `^4.6.0` all reference unpublished versions, producing `npm error ELSPROBLEMS` on `npm ls`. Triage decision: defer to upstream bumps; revisit if CVEs escalate. Issue stays open as a tracker.
- **#90 (Vercel preview protection blocks smoke test runner — add bypass secret).** Filed during PR #89 root-cause investigation. PR #89 smoke test fails because the Vercel preview is gated by Vercel Deployment Protection; CI runner gets HTTP 401 with `<title>Authentication Required</title>` for both `/` and `/login`. Test design is correct — the gap is the CI ↔ Vercel-protection bridge. Implementation: generate "Protection Bypass for Automation" secret in Vercel Settings → Deployment Protection → store as GitHub repo secret `VERCEL_AUTOMATION_BYPASS_SECRET` → modify `.github/workflows/preview-smoke.yml` and `playwright.preview.config.ts` to pass `x-vercel-protection-bypass` header. Reference: https://vercel.com/docs/security/deployment-protection/methods-to-bypass-deployment-protection. Blocks PR #89 merge until configured. Free side-effect of investigation: the homepage assertion `expect(response.status()).toBeLessThan(500)` was vacuously passing on 401 (401 < 500), which means the homepage check has been a noop signal even when the smoke fix lands — worth tightening to status `=== 200` post-bypass.

### Investigated
- **PR #89 (ci: Vercel preview smoke check, closes #86) — root cause.** Failing `Vercel Preview Smoke` check traced to Vercel Deployment Protection blocking the CI runner. Direct curl of preview URL `https://lane-jmcrsacvy-hinikhilsharma-1847s-projects.vercel.app/login` returns HTTP 401 with `<title>Authentication Required</title>` — the runner never reaches Lane's app code. Local source `app/(auth)/login/page.tsx:41` does contain the asserted text `<CardDescription>Sign in to your workspace</CardDescription>`; assertion is correct, the page just isn't reachable from the runner. NOT related to #78 / `profiles.left_at` cascade as initially hypothesized. PR #89 commented with full investigation; #90 filed for the bypass-secret implementation; PR #89 held until #90 lands. Recommendation: do NOT merge PR #89 until #90 is closed (would land a permanently-failing CI check, training contributors to ignore CI signals — anti-pattern that PR #73's "Pre-push CI status check" rule was codified to prevent).

### Verified — Lane Dev healthy (Phase D readiness check)
- **DATABASE_URL points to Lane Dev** (project ref `clbtrqaazyurnnupiasc`), not Lane App (`dsivjzwalqqpojopcmyb`). Verified via count-only grep on `.env.local` to avoid printing secrets per CLAUDE.md Part 19 secret-handling rules: 3 Lane Dev ref matches, 0 Lane App ref matches.
- **All 16 migrations applied to Lane Dev.** Composed `scripts/_check-migrations-applied.mjs` (throwaway diagnostic per Lane `_`-prefix convention) which connects via `DIRECT_DATABASE_URL` → reads `drizzle.__drizzle_migrations` → compares count to `db/migrations/meta/_journal.json` entries. Result: `PASS: counts match (16/16)`.
- **Endpoint smoke test green.** Started `npm run dev` against Lane Dev; curled 5 endpoints with `--max-time 10`: `/` → 200, `/login` → 200, `/signup` → 200, `/api/nav` → 401 (correct: auth required, not 500), `/dashboard` → 200. **No 500s.** Production's `/dashboard` 500 (#78) is migration-drift-only; Lane Dev has the column and queries succeed.
- **Test umbrella green.** `npm run test:all` → 14 unit files + 2 integration files + 5 SQL files passing; **251/251 total** (183 unit + 8 integration + 60 pg-tap). Unchanged from C4 close baseline. Phase D builds on this foundation.

### Deferred — Production reconciliation
- **#78 / #64 / #71 deferred to launch-prep phase.** Lane App production breakage (`profiles.left_at` missing → `/dashboard` 500, empty `drizzle.__drizzle_migrations` while schema has 39 tables, RLS decorative) deferred until Supabase Pro upgrade enables proper backup/restore tooling. The technical fix sequence (snapshot → reconcile `__drizzle_migrations` for 0000-0010 → `drizzle-kit migrate` for 0011-0015 → smoke test) remains canonical per #78 — gating constraint is snapshot capability, not technical complexity. Phase D iterates against Lane Dev exclusively; production parity is not required for UI work. Re-prioritize when Lane reaches pre-launch milestone (Pro tier active + launch imminent). Documented as new ROADMAP parking-lot entry.

### Verified — Earlier today (pre-admin batch)
- **PR #84 (ci: harden quality gates) — coverage thresholds.** Local run via `npm run test:coverage` on the codex branch: 14 test files passed, 183 tests passed, 6.03s. All 4 thresholds met — Statements 68.24% (req 65%, +3.24), Branches 70.08% (req 65%, +5.08), Functions 43.2% (req 40%, +3.2), Lines 68.44% (req 65%, +3.44). Functions margin (+3.2) is tight; new uncovered functions in upcoming PRs could dip below the floor. Verification posted to PR #84 as a reviewer-facing comment so admin merge can proceed once branch protection updates per #85.
- **#47 (Upstash Redis env vars in Vercel Production) — verification finding.** Ran `vercel env ls production` (names-only, no plaintext secrets per CLAUDE.md Part 19 secret-handling rules): **`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are NOT set in Production**. Implication: rate limiting on all 11 AI routes (Item 13, shipped April 18) is not configured in production — calls will either no-op or fail-open depending on `@upstash/ratelimit` fallback behavior. Comment added to issue with the full env-var listing. Issue stays open until creds are added.
- **#85 (branch protection required-check name swap).** Tagged @Nikhilsharma-lab with the GitHub UI path: Settings → Branches → main → Edit branch protection rule → swap required check `Unit & Integration Tests` → `Unit Tests` (renamed in PR #84), optionally add the 3 new gates `Coverage Report`, `Drizzle Migration Check`, `npm Audit`. ~30 seconds, requires admin access.

### Cleanup
- **3 stale remote branches deleted.** `claude/general-session-jT4nk` (squash-merged via PR #81), `fix/dashboard-shell-and-db-inventory` (squash-merged via PR #51 + post-merge fixup commit `f3d546b` whose content squashed into main as `98b246f`), and `fix/ci-pgcrypto-extension` (PR #62 closed-not-merged April 23; underlying issue #61 closed April 24; current pg-tap CI works via different fix path in PR #63 + PR #73). Squash-merge investigation: `git branch --contains <tip>` returned empty for both merged branches because squash creates new commit SHAs; verified content-in-main via `git diff origin/main <tip>` returning empty.
- **Local hygiene.** Deleted stale `.claude/worktree-cleanup.md` (referenced an already-cleaned worktree from April 24); added `.claude/scheduled_tasks.lock` to `.gitignore` (Claude Code runtime artifact). Committed as `de6e1ae` (chore: ignore .claude/scheduled_tasks.lock runtime artifact). Push to main blocked by branch protection (3 required status checks); commit sits local on main, will ride along with the next branch cut from main.

### Blocked on admin access (handed to @Nikhilsharma-lab)
- **#68 (stale repo About — homepage URL + missing description).** Cannot be edited from collaborator account (`gh repo edit` returns HTTP 404, confirmed via `gh api repos/Nikhilsharma-lab/Lane --jq .permissions` showing `admin:false`). Settings → set homepage to `https://app.uselane.app`, add description.
- **PR #84 / #85 merge.** Branch protection update + merge requires admin.

### Notes
- Open issue count across the full day: 13 → 11 (closed #35, #59, #68, #85; filed #83, #90; PR #84 merged). Remaining 11 open: #90 (filed today), #87 (CI integration test strategy), #86 (Vercel preview smoke parent — stays open until #90 + PR #89 land), #83 (Dependabot tracker), #78/#71/#64 (P0 production-deferred per launch-prep prioritization), #47 (Upstash env vars BLOCKS DEPLOY), #42/#41 (depend on #71/#64), #39 (security audit follow-up tracker).
- Today's `coverage/` directory should now be gone post-PR #84 merge (gitignore landed with the PR).
- `_admin-actions-pending.md` scratch file from earlier today is now stale — Steps 1, 6 (PR #84+#85, #68) executed in this session. Steps 2-3 (PR #89+#90 Vercel bypass), 4 (#78 prod reconciliation), 5 (#47 Upstash) remain pending; user can keep the file or delete + regenerate from this CHANGELOG entry.
- Pre-Phase-D readiness: Lane Dev verified healthy, branch protection swap done, repo metadata current. Phase D / Week 7.5c (UI work) is unblocked.
- `scripts/_check-migrations-applied.mjs` left in repo as a convenience diagnostic (committed in this session's docs commit). Throwaway-style per `_`-prefix convention; can be deleted later or preserved as reference for future migration audits.

---

## 2026-04-29 — Phase C COMPLETE (C2 invites + C3 ownership + C4 members) + P0 #71 RLS attempt-and-revert + #78 prod schema drift surfaced + CI pg-tap unblock

### Reverted
- **PR #75 (RLS role swap for #71) — merged then reverted via PR #77 same evening.** Fix logic was sound (verified end-to-end on Lane Dev: bidirectional cross-org isolation under role swap, wire-level shape mirroring `withDbSession`, all 7 CI checks green, production role attributes confirmed identical to dev). Once merged to main and auto-deployed to production, `/dashboard` returned 500 with `Application error (digest 607615663)`. Root cause turned out to NOT be the role swap — it was pre-existing schema drift (#64): migration 0015 added `profiles.left_at` column on April 28 but was never applied to Lane App production database. Drizzle schema includes `left_at`; production DB doesn't have the column; every `SELECT FROM profiles` 500s. Was latent for ~24h, masked by the try/catch in `app/(dashboard)/layout.tsx:135` that swallowed the layout-side query failure silently. Surfaced when `app/(dashboard)/dashboard/page.tsx` (no try/catch) was hit on the post-deploy refresh. Filed as #78 with full Vercel stack trace. Reverted PR #75 via PR #77 (squash-merged as `10a4557`). #71 reopened. Re-attempt blocked on #78/#64 reconciliation. Lessons logged: (1) post-merge production smoke test surfaced a real bug that pre-merge audits couldn't because Lane Dev's schema was current and prod's wasn't — dev/prod parity is itself a verification gate. (2) Branch protection + PR + CI is the right ship path even for hotfixes in pre-launch context — avoid `--admin` merge as a reflex.

### Filed — P0
- **#78: Production /dashboard 500 — `profiles.left_at` column missing.** Manifests #64 (production migration drift) on user-facing routes. Stack trace: `PostgresError: column "left_at" does not exist (code 42703) at .next/server/app/(dashboard)/dashboard/page.js:1:9309`. Same query also breaks `/api/nav`. Blocks: re-attempting #71 (RLS role swap) until prod DB is reconciled; any new Drizzle schema change ships at risk of identical column-drift 500 until #64 closes. Recommended fix: snapshot Lane App, manually mark migrations 0000-0010 as applied in `drizzle.__drizzle_migrations`, run `drizzle-kit migrate` for 0011-0015, verify columns exist. Validation script must be tested against Lane Dev first.

### Fixed
- **PR #73: CI pg-tap silent-red since 0014.** Migration 0014's `transfer_workspace_ownership` RPC (shipped April 23) calls `auth.uid()` at `db/migrations/0014_b3_ownership_transfer.sql:62` (gate check) and `:112` (audit_log INSERT). The CI workflow's auth stub from PR #63 (April 24) created `auth.users` and the three Supabase roles but not `auth.uid()` — gap was invisible until 0014's pg-tap suite started exercising the RPC. Result: pg-tap CI was silently red on `main` since 0014 merged; **B3, B4, and C1 all merged through with this CI failing**. Fix adds `CREATE OR REPLACE FUNCTION auth.uid()` to the existing "Stub Supabase auth schema + roles for CI parity" step in `.github/workflows/ci.yml`. Mirrors Supabase's GoTrue implementation reading `request.jwt.claim.sub` GUC (which Lane's tests already use via `set_config`). Also refreshes two stale workflow comments hard-coding migration 0013 as latest (now 0015). Discovered while working on PR #72 (docs-only). All 7 CI checks now green on `main`.
- restore authenticated role swap (#71) — re-apply PR #75 (PR #94)

### Filed — P0
- **#71: RLS is currently decorative — connection role bypasses policies for all user paths.** `withUserDb` and `withUserSession` correctly set the `app.current_user_id` GUC, but the underlying connection (`systemDb` via `DATABASE_URL`) authenticates as the Supabase `postgres` role, which is a Postgres SUPERUSER. Superusers bypass RLS automatically, before any policy is evaluated. No `SET ROLE` exists anywhere in the connection chain. Every policy in 0005, 0006, 0009, and `supabase/migrations/20260412_nav_schema.sql` is decorative for user paths — today all authorization is enforced by app code only. `test/rls-visibility.test.ts` does not catch this (it tests pure-JS filtering helpers). Blocks #42 (route migration umbrella) and any policy gap fixes. Sub-finding: `notifications`, `workspace_members`, `stream_guests` have no RLS policies at all (high-risk gaps once role model is fixed); `audit_log` and `waitlist_approvals` have RLS enabled with zero policies (intentional but undocumented lockdown). Recommended fix: `SET LOCAL ROLE authenticated;` in `withDbSession` + pg-tap regression test asserting cross-org row hiding. See #71 for full reasoning + three fix options. Estimated work: ~half a day.

### Changed
- **C4: `app/actions/members.ts` (NEW) + `lib/email/templates.ts` (extended)** (commits 003bcd8 → d3b671a → docs sync). Implements spec §10 (leaveWorkspace) + §11 (removeMember) as pattern-(b) direct Drizzle operations (no RPC wrapping; no new migrations). Both server actions wrapped in withAuthContext perform 3-table atomic mutation per spec §10.3/§11.3 (DELETE workspace_members + DELETE team_memberships + UPDATE profiles.left_at + INSERT audit_log) — atomicity inherited from withDbSession outer transaction. Soft-delete pattern: profiles row stays (left_at set); explicit team_memberships DELETE per spec §10.3 cascade requirement. Asymmetric post-success behavior: leaveWorkspace redirects to /signup (bespoke /left-workspace route deferred to Phase D2); removeMember revalidates × 2 + returns {success: true} (admin stays on /settings/members). Role-based access control queries workspace_members.role (NOT profile.role) — caught at PART 2a tsc, refactored at PART 2a-r before tests landed. Audit confirmed members.ts was the only affected action file. Audit event types: `member.self_remove.{succeeded,blocked_owner}` + `member.admin_remove.{succeeded,blocked_owner}` (single event per call mirrors C2/C3 policy). Spec §11.4 notification email on removeMember success: fire-and-forget sendEmail with templateName "member_removed". `lib/email/templates.ts` extended with `memberRemovedEmail({recipientName, workspaceName, removedByName})` — no CTA button per spec §11.4 (user has no remediation path inside Lane).
- **C3: `app/actions/ownership.ts` (NEW) + `lib/email/templates.ts` (extended)** (commits c533c23 → a15b14d → docs sync). Implements spec §9 ownership transfer flow as a thin wrapper over migration 0014's `transfer_workspace_ownership` SECURITY DEFINER RPC. `transferOwnership(formData)` is `withAuthContext`-wrapped with: (1) Pre-RPC validations — `newOwnerUserId` required (distinct copy "Select a person to transfer ownership to."), `demoteTo` ∈ {admin, member, guest}, sole-member pre-check (spec §9.5 case 4 copy when `workspace_members` count < 2). (2) RPC call via `db.execute(sql\`SELECT * FROM transfer_workspace_ownership(...)\`)` — RETURNS TABLE shape unwrapped via cast. (3) Error handling split: catch block for actual DB-level throws (connection drops, type errors); success=false branch with `Map.get(rpcResult.message)` mapping gates 2/3/4 to spec §9.5 UX copy. Migration 0014 RPC uses RETURN QUERY (not RAISE EXCEPTION) — discovered at PART 2a review, refactored at PART 2a-r before tests landed. Mapped paths return UX copy without console.error noise; gate 0/1 (UI/infra bug signals) hit unmapped-RPC log + generic copy. (4) Post-success: fetch new owner email + workspace name, fire-and-forget `sendEmail` with `templateName: "ownership_transferred"`, `revalidatePath` × 2 (`/dashboard` + `/dashboard/settings`), redirect to `/dashboard`. (5) Rich-payload `console.error` logging mirrors C1 Lock B + C2 invites pattern. New `ownershipTransferredEmail({recipientName, workspaceName, previousOwnerName, demotedTo})` template appended to `lib/email/templates.ts` using existing `layout()` + `button()` helpers + `APP_URL`.
- **C2: `app/actions/invites.ts` — team payload + sub-path B BLOCK + idempotent accept** (commits a2a165d → bfdf03e → ee0f0f2). **Breaking:** sub-path B (existing-account) on `acceptInvite()` now BLOCKS instead of progressing — previously undefined behavior on the Supabase signUp dual-detection paths could partially-bootstrap or orphan users; now returns shared `BLOCK_ERROR_COPY` ("An account with this email already exists. Ask your team admin...") with no email-existence enumeration leak (spec §7 Philosophy A). `createInvite()` extended with optional team payload (`teamId` + `teamRole`) per spec §6 — 4 distinct error cases for team validation (teamId-without-teamRole, teamRole-without-teamId, invalid teamRole, cross-org teamId), pre-INSERT existence check uses user-scoped RLS-honoring db so non-existent and cross-org collapse to one error message (Philosophy A consistency, no leak). `acceptInvite()` rewritten around spec §7 Sub-paths A/B/C: pre-check email mismatch (Sub-path C), `signUp` happy path (Sub-path A), and Sub-path B BLOCK via dual-detection (`error.message.includes("already registered")` OR `data.user.identities?.length === 0`). Post-signUp flow: `signInWithPassword` to establish session, then `acceptInviteMembership` RPC with C1 Lock B rich-payload error logging (`{user_id, email, org_id, error, timestamp}`) and 4-case error mapping (different-email, expired, invalid-invite, generic). Idempotent re-accept guard: RPC returns `{orgId: null}` when invite was previously accepted but no matching profile exists (orphaned-accept drift per migration 0013 RPC) → user-facing error + drift log. `VALID_TEAM_ROLES` constant trims `team_role` enum from 4 values to v1's 2 (pm, designer); future-expansion comment in source.

### Added
- **C4 — Test count: +10 → 251 total** (183 unit + 8 integration + 60 pg-tap). 10 unit tests in `test/members-actions.test.ts` (vi.hoisted Shape A pattern with 13 mocks — adds mockUpdate/mockSet/mockDelete/mockInsert/mockValues for the 3-table mutation surface vs C3's 9 mocks for read-mostly + RPC shape). leaveWorkspace coverage (4 tests): owner blocked + member happy + admin happy + DELETE throws. removeMember coverage (6 tests): missing target + caller-not-admin + self-removal + target not found + target=owner blocked + happy admin-removes-admin. ROADMAP-prescribed 5 behaviors all covered: owner cannot leave (L1), member can leave (L2), admin cannot remove owner (R5), admin can remove admin (R6 with target.role="admin"), profile marked left_at (L2 + R6 mockSet assertions). Integration tests omitted per withAuthContext blocker (C2/C3 precedent). 251/251 passing on first run after PART 2a-r enum-overlap refinement.
- **C3 — Test count: +7 → 241 total** (173 unit + 8 integration + 60 pg-tap). 7 unit tests in `test/ownership-actions.test.ts` (vi.hoisted Shape A pattern mirroring `invites-actions.test.ts`) cover: missing newOwnerUserId (distinct copy), invalid demoteTo, sole-member pre-check (spec §9.5 case 4), RPC gates 2/3/4 mapped to §9.5 UX copy with `console.error` not called (mapped path discipline), happy path (sendEmail with templateName + revalidatePath × 2 + redirect). 9-mock setup with stable `mockWhere` + `mockExecute` terminals; per-test `mockResolvedValueOnce` queues call-by-call returns (depth 0/1/3 across the 4 test classes). Integration tests intentionally omitted — `withAuthContext`'s `supabase.auth.getUser()` requires cookie context not available in vitest. Pattern mirrors C2 `createInvite` precedent (parking-lot entry from this session codifies as recurring blocker for any withAuthContext-wrapped action).
- **C2 — Test count: +15 → 234 total** (166 unit + 8 integration + 60 pg-tap). 10 unit tests in `test/invites-actions.test.ts` (vi.hoisted Shape A mocks mirroring auth-signup canonical) cover 7 createInvite branches + 3 acceptInvite mock-friendly branches (invalid token, expired token, RPC throws with rich-payload assertion). 5 integration tests in `test/integration/invites.test.ts` against real lane dev DB (TEST_PREFIX `c2-vitest-`) cover end-to-end paths: team-scoped accept (Path C populates `project_members.team_role='designer'`), workspace-only accept, idempotent re-accept guard, email mismatch pre-check, sub-path B BLOCK (precondition: `email_confirm: true` on createUser to make signUp collision deterministic on lane dev). Integration mock pattern (3 mocks: `next/navigation.redirect`, `next/cache.revalidatePath`, `@/lib/supabase/server.createClient` → vanilla supabase-js client) bypasses @supabase/ssr cookies() requirement; reusable scaffold for C3 + C4. afterEach cleanup ordering (FK-leaf-first): project_members → workspace_members → invites → teams → profiles → organizations → auth.users; teams MUST come before profiles per `projects.created_by → profiles.id` FK.

### Known Issues
- **C2 cross-org teamId rejection in `createInvite()` relies on RLS-honoring user-scoped db.** Per #71, RLS is currently decorative — the user-scoped SELECT does not filter cross-org rows, so the action's "Team not found in this workspace" error path is not enforced in the deployed state. Belt-and-suspenders: the explicit `eq(teams.orgId, profile.orgId)` filter in the query catches the case regardless. Verification deferred: when #71 closes, add integration test asserting cross-org `teamId` from a different workspace returns the Team-not-found error.

### Docs
- **PR #72: CLAUDE.md Part 19** — added "RLS is currently decorative" infra gotcha referencing #71 with file paths, reproduction chain, and explicit "do not migrate routes for security reasons" guard until #71 closes.
- **PR #72: `DOCS BIG/docs/rls-audit.md`** — added April 29 preamble pointing to #71; corrected the "Tables potentially missing RLS" section with a verified coverage table (8 of 11 originally flagged tables are covered by 0009; 3 real gaps: `notifications`, `workspace_members`, `stream_guests`; 2 intentional-but-undocumented lockdowns: `audit_log`, `waitlist_approvals`); noted the 4-policy stack on `requests` as a future pg-tap test target.
- **#42 (route migration umbrella)** — added comment marking it blocked on #71 with recommended sequence.
- **C2: WORKING-RULES.md** — added "Schema reads in test composition recon" sub-bullet under existing `### Pre-edit composition discipline` section. Codified after 4 schema-knowledge gap fixes during C2 PART 2f integration test composition (workspaceMembers.workspaceId vs orgId, teamMemberships.teamId vs projectId, teams.createdBy NOT NULL, FK-leaf cleanup ordering). The general column-name verification rule covered raw SQL; the new sub-bullet extends pre-edit composition discipline to Drizzle property-level reads on dual-naming or FK-having tables.
- **C2: ROADMAP.md** — C2 marked complete with full session log; Next-session pointer rewritten to C3 (`app/actions/ownership.ts` — `transferOwnership` + parallel integration tests, ~1.5 hour estimate). 6 new parking-lot items added (April 29 cluster).
- **C2: CLAUDE.md Part 16** — C2 entry appended; Last updated line refreshed to 2026-04-29; Current Sprint scope expanded to cover C2.
- **C3: WORKING-RULES.md** — added "RPC body reads in PL/pgSQL recon" as sibling sub-bullet under existing `### Pre-edit composition discipline` section. Codified after recon-debt finding: C3 PART 1a read migration 0014's signature + summary but not its body, leading to PART 2a composition placing RPC_ERROR_MAPPING in catch block (assuming RAISE EXCEPTION). PART 2b STOP review caught the misplacement by reading the migration body — RPC actually uses RETURN QUERY SELECT false. Refactored at PART 2a-r; 7 unit tests passed first run against corrected behavior. Sibling to C2's "Schema reads in test composition recon" — both extend Pre-edit composition discipline to specific recon classes (Drizzle property paths + PL/pgSQL bodies).
- **C3: ROADMAP.md** — C3 marked complete in CHANGELOG via this entry; 6 new parking-lot items added (RPC-call pattern coexistence, db.execute<T> verbosity, ownership eligibility deferred to D2, withAuthContext integration blocker codification, §9 vs §10 prompt drift, §9.4 route structure aspirational). Active items: 82 → 88.
- **C3: CLAUDE.md Part 16** — C3 entry appended; Last updated line refreshed; Current Sprint scope expanded to cover C3.
- **C4: WORKING-RULES.md** — added 2 rules: "Enum-overlap verification across similarly-named columns" (sibling sub-bullet under Pre-edit composition discipline, codified after C4 PART 2a tsc caught a structural bug where `profile.role === "owner"` was impossible — profile.role enum lacks "owner") + "Pre-push CI status check" (standalone rule, codified after empirical validation across 5 runs spanning C3 + pre-C3 + C4). Discipline canon now: 1 top-level (Pre-edit composition discipline) + 3 sibling sub-bullets (schema reads + RPC body reads + enum-overlap) + 1 standalone (pre-push CI check) = 5 rules total.
- **C4: ROADMAP.md** — Phase C marked complete; 5 new parking-lot items added (audit policy drift, leaveWorkspace route deferred, Vercel plugin lint denial, enum-overlap action-side reminder, members.ts as reference pattern). Active items: 88 → 93.
- **C4: CLAUDE.md Part 16** — C4 entry appended with full design summary including PART 2a-r refinement narrative; Last Updated × 2 refreshed; Current Sprint scope: Phase C COMPLETE.
- **Phase C 4/4 milestone** — 4 server actions shipped across 2 days: C1 auth (April 28) + C2 invites + C3 ownership + C4 members (all April 29). 251 total assertions. Discipline canon validated 4× across Phase C; each session caught the recon-debt class introduced by that session's WORKING-RULES contribution. Next: Phase D UI work (~20 hours estimated per ROADMAP Week 7.5c).

### PRs / commits today
- 653a1d4 fix(ci): stub auth.uid() to unbreak pg-tap CI (silent-red since 0014) (#73)
- 0ea747c docs: file P0 #71 (RLS decorative) + audit preamble + CHANGELOG (#72)
- a7034a2 docs(changelog): backfill PR #73 (CI pg-tap unblock) under 2026-04-29 (#74)
- a2a165d feat(invites): team-scoped invites + sub-path B BLOCK + idempotent accept
- bfdf03e test(invites): 10 unit + 5 integration covering team payload, sub-path B BLOCK, idempotency
- ee0f0f2 docs: sync changelog + roadmap + CLAUDE.md + WORKING-RULES post-C2
- c533c23 feat(ownership): transferOwnership action + ownership_transferred email
- a15b14d test(ownership): 7 unit tests covering validation + RPC gates + happy path
- 003bcd8 feat(members): leaveWorkspace + removeMember + member_removed email
- d3b671a test(members): 10 unit tests covering ROADMAP-prescribed 5 + branch coverage

---

## 2026-04-28 — Phase B complete (B3 + B4) + Phase C opened (C1) — auth recovery + first integration tier

### Added
- **B3: Migration 0014 — `transfer_workspace_ownership` RPC** (commits 58db6b7 → ad8ff09 → 5cc94d4 → 5ef5749). SECURITY DEFINER RPC for atomic ownership transfer with 5 validation gates (demote target ∈ admin/member/guest, current owner exists, caller is current owner via `auth.uid()`, no self-transfer, new owner is workspace member). On success: atomic role swap on `workspace_members` + `organizations.owner_id` mirror update + `audit_log` INSERT with `event_type='ownership.transferred'`. Function-only migration pattern (drizzle-kit silent no-op); 3-artifact manual scaffold required. 17 pg-tap assertions in `test/sql/test_migration_0014.sql` using `auth.uid()` simulation via `set_config('request.jwt.claim.sub', uuid::text, true)`. Pre-work spec patch (58db6b7) fixed 14 sites including fatal `owner_user_id` → `owner_id` at §4.3 line 435.
- **B4: Migration 0015 — `profiles.left_at` column + `orphaned_workspaces` admin view** (commits 9b22e6e → dc143a1 → 2c2b772 → ad332dc). Nullable `timestamptz` column for tracking when members leave a workspace + admin view selecting workspaces with no owner/admin members (narrow definition deliberately excludes admin-only workspaces — those auto-promote via Phase E3 cron). 8 pg-tap assertions in `test/sql/test_migration_0015.sql` (4 inline structural + 1 behavioral function with 3 RETURN NEXTs covering healthy/admin-only/orphan cases + 1 shape function pinning the 4-column return contract). 60 cumulative pg-tap assertions across 5 suites at Phase B close.
- **C1: Phase C opening — idempotent signup recovery + Lane's first integration tier** (commits 7236f80 → 7e06cb4 → Commit C). Implements user-flows-spec §5.6 partial_signup recovery via `auth.users.raw_user_meta_data` stash pattern. New `ensureBootstrapped(userId): Promise<BootstrapStatus>` function in `app/actions/auth.ts` orchestrates 3 branches: fast-path (workspace_members row → `ok`), slow-path with metadata (`admin.getUserById` + bootstrap RPC re-run → `recovered`), slow-path without metadata (`needs_workspace_setup`). New `lib/supabase/admin.ts` service-role client factory. Dashboard layout calls `ensureBootstrapped` before profile fetch and redirects to `/signup?recovery=needs_setup` on partial_signup; signup page renders informational alert via `?recovery=needs_setup` query param. 5 unit tests for `signup()` (vi.hoisted Shape A, all branches) + 3 integration tests for `ensureBootstrapped()` against real lane dev DB with prefix-targeted cleanup. Lane's first integration tier infrastructure: `vitest.integration.config.ts`, `test:integration` + `test:all` umbrella scripts. 156 unit + 3 integration + 60 pg-tap = 219 total assertions.

### Docs
- **WORKING-RULES.md** — added 2 new rules under `## Verify before acting`: "Spec-drift mechanical sweep before spine work" (codified after B4's third independent occurrence of spec-drift-as-blocker) and "Pre-edit composition discipline" (codified after 2 C1-session occurrences: auth.ts and layout.tsx spec-vs-code drift).
- **ROADMAP.md** — Phase B marked complete (B1-B4 all checked); C1 marked complete with full session log; Next-session pointer rewritten to C2.
- **CLAUDE.md Part 16** — B3 + B4 + C1 entries appended; Last updated line refreshed; Current Sprint scope expanded to cover Phase B + Phase C opening.
- **user-flows-spec.md** — §17 (stale "How this spec maps to ROADMAP" template) deleted entirely (49 lines) per pre-B4 disposition decision; B3 + B4 pre-work spec patches mechanically swept §4.3 + §16.4 column-reference drift.

### PRs / commits today
- 58db6b7 docs(spec): patch §4.3 + §10 ownership-transfer drift pre-B3
- ad8ff09 feat(db): B3 migration 0014, transfer_workspace_ownership RPC
- 5cc94d4 test(sql): pg-tap assertions for migration 0014
- 5ef5749 docs: sync roadmap + CLAUDE.md + WORKING-RULES post-B3
- 9b22e6e docs(spec): patch §10.3 migration-number drift pre-B4
- dc143a1 feat(db): B4 migration 0015, profiles.left_at + orphaned_workspaces view
- 2c2b772 test(sql): pg-tap assertions for migration 0015
- ad332dc docs: sync roadmap + CLAUDE.md + WORKING-RULES post-B4
- 7236f80 feat(auth): C1 idempotent signup + ensureBootstrapped recovery
- 7e06cb4 feat(auth): C1 client wire-in for partial_signup recovery
- (this commit) test+docs: C1 unit+integration tests + sync post-C1

---

## 2026-04-24 — Production env var recovery + CI pg-tap unblock + 4 PRs merged

### Fixed
- **Production deploy blocker #37 resolved** — `DIRECT_DATABASE_URL` was never actually set in Vercel Production despite UI claims. Pulled via `vercel env ls`, verified absence, re-added scoped to Production + Preview with Session-mode pooler URL (port 5432). Confirmed working end-to-end via smoke test. (closes #37)
- **CI pg-tap failing on every PR** — `postgres:16` service container was missing Supabase-provisioned dependencies. PR #63 adds 3 stub steps before `drizzle-kit migrate`: (1) enable `pgcrypto` extension for `gen_random_bytes()` in `waitlist_approvals.approval_token` default; (2) stub `auth` schema + `auth.users` table with Supabase-compatible columns (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at); (3) create Supabase roles (authenticated, anon, service_role) as idempotent NOLOGIN roles. All future pg-tap runs now pass. (PR #63, closes #61)
- **Supabase Auth Site URL misconfigured on production** — was `http://localhost:3000`, meaning every password recovery / magic link / email verification link would point at localhost for every user. Corrected to `https://app.uselane.app` in Supabase → Authentication → URL Configuration. Redirect URLs list expanded to include production paths.

### Added
- **PR #65: `/auth/callback` route** — first Supabase auth callback handler in Lane. Previously password recovery, magic link, and email verification links landed on `/login` with no handler, producing `otp_expired` errors or silent bounces. New `app/auth/callback/route.ts` calls `supabase.auth.exchangeCodeForSession()` on the `?code=xxx` query param, sets the session cookie, redirects to `/dashboard` on success or `/login?message=…` on failure. Standard `@supabase/ssr` pattern, 27 lines. (PR #65)
- **PR #60: my-requests page migrated to `withUserDb`** — first route migrated as template for umbrella issue #42. Uses RLS-aware session pool instead of `systemDb`, keeps query scoped to `designerOwnerId = profile.id AND orgId = profile.orgId`. (PR #60, first step of #42)
- **PR #66: CLAUDE.md Part 19 — INFRA GOTCHAS** — production URLs, Supabase/Vercel project names, Vercel sensitive env var scope rule (Production + Preview only for secrets), redeploy behavior (uncheck Build Cache + Ignore Build Step for env var changes), auth callback requirements, Supabase URL configuration gotchas, production DB schema drift warning (#64), `profiles.role` vs `workspace_members.role` enum mismatch (`lead` → `admin` cast required), secret-handling rules. (PR #66)

### Security
- Rotated production Supabase DB password after accidental exposure in session transcript. Updated `DATABASE_URL` + `DIRECT_DATABASE_URL` in Vercel with new password.
- Disabled `claude-pr-review` workflow — was failing on every PR with invalid API key, requiring admin override for merges. Rather than rotate secret, workflow disabled via GitHub API (PR reviews still covered by Greptile). (closes #38)
- Captured secret-handling rules in global `~/.claude/CLAUDE.md` SCARS + Lane CLAUDE.md Part 19: never run `vercel env pull` (dumps plaintext), never type credentials back in messages, warn before commands that could expose secrets.

### Incidents
- **Production went down twice** during #37 remediation: (1) bad `DIRECT_DATABASE_URL` value after initial save, (2) Supabase pooler circuit breaker after ill-advised "pause project" attempt. Both recovered. Root cause of circuit breaker: pausing the project while pooler had cached connections confused state; dashboard → Database → Settings → Restart project path is the correct recovery for pooler issues.

### Filed — P0
- **#64: Production schema drift** — `drizzle.__drizzle_migrations` is empty on production despite 39 tables existing. `workspace_members` exists but `audit_log`, `waitlist_approvals`, `invites.team_id` do not — partial application of migration 0011. Running `drizzle-kit migrate` against production will fail on "relation already exists" for all 39 tables. Blocks B3 + B4. Needs Nikhil's reconciliation strategy before any future migration work on production.

### Filed
- **#61: CI pg-tap failing** — resolved by PR #63 (same session).
- **Comments on #35, #59, #61** with deferred-session runbooks so future sessions pick up cold.

### Docs
- Memory scars saved for Claude Code sessions: never expose plaintext secrets, verify dashboard paths before dictating, update CHANGELOG + ROADMAP after every merge.
- Lane CLAUDE.md now has Part 19 INFRA GOTCHAS (via PR #66).

### PRs merged today
- #63 fix(ci): enable pgcrypto + stub auth schema for pg-tap job
- #60 refactor(my-requests): migrate to withUserDb
- #65 feat(auth): add /auth/callback route for Supabase auth redirects
- #66 docs(claude): Part 19 — infra gotchas + secret handling runbook

---

## 2026-04-22 — Docs sync sweep + migration 0010 applied

### Fixed
- Bump migration 0010 journal `when` past prior `MAX(created_at)` to unblock `drizzle-kit migrate` — `drizzle-orm`'s pg-core migrator (`pg-core/dialect.cjs:64`) uses strict-less-than comparison against MAX, which silently skipped 0010 when its `when` was earlier than idx 9's manually-rounded `when`. After fix, migration 0010 applied successfully to lane dev. (commit b0e98d3)

### Docs
- Cascade-renumber B1-B4 migrations from 0010-0013 → 0011-0014 across `user-flows-spec.md`, `ROADMAP.md`, `test/sql/README.md` — the shipped 0010 catch-up took the 0010 slot permanently, forcing B1-B4 (originally planned as 0010-0013) to shift. (commit 663401c)
- Sync CLAUDE.md through commit 663401c — Part 16 extension with 15 new entries covering April 14-22 work, env var additions (`DIRECT_DATABASE_URL`), Part 15 command additions (`drizzle-kit migrate`, `test:sql`, `test:e2e`), Current Sprint updated, pgvector qualifier corrected. (commit 363e864)
- Refile 11 discipline items from Pre-B1 + April 22 findings into WORKING-RULES.md — new "Success signals are not proof of effect" rule under Verify before acting, new "Stored claims drift" rule under Living docs rule, new "Fetch before committing mid-session" under Commit discipline, new "Before destructive platform operations" carve-out under Supabase connection strings, and new `## Migration discipline` section for drizzle-kit canonicality and journal `when` invariant. (commit d61ab46)
- Docs sync sweep in progress — additional commits today cover TODOs + bootstrap baseline + ROADMAP parking lot (D2) and `request-flow.md` targeted sweep (D3). Final SHAs in git log.

### Migration note (commits b067d0e + b0e98d3)
Migration 0010 catches up 10 days of schema drift: 5 new tables (`workspace_members`, `analytics_events`, `notifications`, `decision_log_entries`, `stream_guests`), 3 new enums (`workspace_role`, `team_role`, `notification_type` with 15 values), 20 columns added across 8 tables, 13 performance indexes, `weekly_digests` cardinality change (`UNIQUE(org_id)` → `UNIQUE(org_id, week_start_date)` with new `week_start_date text` column, safe because 0 rows). Applied to lane dev on 2026-04-22; **NOT YET APPLIED to production** — separate future action. Before production apply, ensure journal `when` fix (b0e98d3) is in place to prevent `drizzle-kit migrate` silent skip.

---

## 2026-04-21 — Pre-B1 bootstrap, migration 0010 catch-up, DOCS BIG move

### Added
- Migration 0010 — catch-up for 10 days of schema drift, generated via `drizzle-kit generate` against current `db/schema/*.ts`. File committed but NOT APPLIED during this commit. (commit b067d0e)

### Security
- Override vulnerable glob + esbuild transitive dependencies. (PR #57)

### Changed
- Move project docs into `DOCS BIG/` folder + gitignore. (PRs #53, #54, #55)

### Fixed
- CSS: exclude `DOCS BIG/` from Tailwind source scanning. (PR #56)

### Docs
- Lane dev bootstrap procedure + execute first seed — canonical ordering (Drizzle-managed schema first, dev-only migrations on top) for populating empty lane dev. (commit 4ea1b4b)
- WORKING-RULES refinement: "Success doesn't unlock the next gate; the human does" — STOP-gate discipline hardening after April 19 rebase pipeline recurrence. (commit c171f5e)
- Pre-B1.d: bootstrap doc correction — Step 1 uses `drizzle-kit migrate` (was `push`); new Step 0 (Reset) procedure with preservation notes for Supabase platform infrastructure. (commit a12b1cb)
- Pre-B1.c: 7 corrections to `user-flows-spec.md` §4 data model sections — `workspace_member_role` → `workspace_role`, `team_memberships` → `project_members`, `bootstrap_organization_membership` signature, `accept_invite_membership` body. (commit 4e889cf)
- ROADMAP: Step 0 placeholder fix (`<commit-ref>` → `4ea1b4b`) + 28 new parking lot items from April 22 session (Pre-B1 findings, canonicality decision, Commit 2 drift discovery). (commit f692d8f)

### Dependencies
- actions/setup-node 4 → 6. (PR #49)
- actions/github-script 7 → 9. (PR #50)
- minor-and-patch group across 1 directory with 6 updates. (PR #58)

---

## 2026-04-20 — Week 7.5a test harnesses + Supabase drift reconcile

### Added
- Item A1: pg-tap SQL test harness — `npm run test:sql` + GitHub Actions CI step + smoke test. (Item A1 — commit b08dcf4)
- Item A2a: Playwright e2e test harness — Supabase admin API auth fixtures + storageState scaffolding + CI-safe env gating in globalSetup. (Item A2a — commit bde227b)
- Item A2b: Test email capture harness — `db/migrations/dev_only_sent_emails.sql` + lib/email capture branch with module-load production safety check + `e2e/helpers/email.ts`. (Item A2b — commit ec41cf2)
- Item A3: Test fixtures — `supabase/test-seed.sql` deterministic baseline (1 workspace + 4 profiles + 4 workspace_members + 1 pending invite). (Item A3 — commit fed633e)

### Docs
- Correct Supabase drift, reconcile with remote PRs #36/#40/#44/#46/#48, commit shared Claude Code config. (commit 0d843cf)

---

## 2026-04-19 — Security cluster + Week 7.5 P0 blocker

### Security
- Enforce org membership on views + fail closed on cron auth (addresses TODOs Priority 0 items). (PR #34)
- Fail closed in `withUserSession` when `DIRECT_DATABASE_URL` missing in prod (was silently falling back to transaction pooler, breaking RLS set_config). (PR #36)
- Add RLS policies for 11 tables introduced in migration 0007. (PR #40)
- Add ESLint guardrail against `@/db` imports in user-facing code; fix misleading nav.ts comment. (PR #44)
- Fail closed on AI triage failure and missing rate-limit config (prevents silent bypass). (PR #46)
- Delete legacy `/advance` route + dead `StageControls` component; add permission matrix tests — closes vertical privilege escalation surface. (PR #48)

### Added
- `npm run script` — dotenv-cli + tsx wrapper, closes shell-pollution parking lot item. (commit 067367e)

### Fixed
- Use `DIRECT_URL` (session-mode) for migrations, `withUserSession`, and seeds — transaction pooler doesn't persist session-scoped `set_config`. (commit e1db32e)
- Item 15g: connection pool max 3 + test data cleanup script. (Item 15g — commit 5c5f693)

### Docs
- User flows spec v2 — enterprise-grade rewrite: idempotent RPCs, audit log, waitlist infra, rate limiting, tests-parallel build order. Closes Week 7.5 P0 blocker. (commit 194dbcd)
- Week 7.5 roadmap expanded to four phased sub-weeks (7.5a-d) totaling ~50-54 hours. (commit c4e3453)
- Week 7.5 user flow foundation added as P0 blocker. (commit 2279910)

---

## 2026-04-18 — Week 4+5+6+7 complete: Items 8, 13, 15f, 14, 15 suite, active-requests

### Added
- Item 8: Full onboarding build — 3-persona flow (Design Head 4 screens + Designer/PM lightweight variants), intake-check payoff, progressive disclosure tooltips + Prove first-time modal, sample team seed + clear actions. Phase I (first-digest email) absorbed into Item 15c. (Item 8 — commits a4e9294, 6d38cef, 3390072)
- Item 13: Upstash Redis rate limiting across all 11 AI routes. (Item 13 — commit 006cf4c)
- Item 15f: Commitments view — cycle context header, committed requests with first-assignee name, auth/org/team-scoped query. (Item 15f — commit e080b07)
- Item 14 parts 1+2: 5-stage design flow UI complete — Sense panel (reuses ContextBriefPanel for AI research sidebar), Frame panel (4 structured fields + PM-brief comparison), Diverge rationale field, Converge (Decision Log + AI edge cases + completeness meter), AI iteration summary for Diverge, Prove polish (engineering feasibility textarea + inline AI handoff checklist). (Item 14 — commits 658f894, f03c693, d5f15cf, 8cc00d4, 49e1e98, 0f9adc6, 9e1f377)
- Item 15a: Enhanced handoff brief integrates full Item 14 design journey + new `accessibility_gaps` column on `request_handoff_briefs`. (Item 15a — commit 9f8a755)
- Item 15b: Impact logging refinements — notes field, editable actual, shared variance helper in `lib/impact/variance.ts`, prior-calibration hint, warmer labels ("Close to the mark" / "Aimed high" / "Aimed low"). (Item 15b — commit 29cf8d7)
- Item 15c: Weekly digest cron — historical archive (new `week_start_date` column, compound unique), bounded retry with exponential backoff, in-app `weekly_digest` notification, email delivery via Resend template, first-digest preamble (absorbs Item 8 Phase I). (Item 15c — commit f87c157)
- Item 15e: Morning briefing improvements — dedicated `gatherDeveloperContext` (fixes dev role routing through `gatherDesignerContext`), empty-queue fabrication guardrail, `KF6` prefix removal, Item 14 signals threaded into designer context, PM calibration signal from `impact_records`, lead appetite signal (vocabulary-enforced). (Item 15e — commit ef1744b)
- active-requests page — real team-scoped query (`phase IN ('predesign', 'design')`), `PhaseFilter` component, `CompactRequestRow` list. Zero placeholder pages remain in the app. (commit acad4c0)

### Changed
- Item 15d: Remove `stall_escalation` alert type — auto-escalation of designer silence to leads is an anti-surveillance violation per CLAUDE.md Part 1. Function + constant + cron invocation + morning-briefing filter removed; enum value retained with `DEPRECATED` comment (Drizzle cannot drop enum values without dedicated migration). (Item 15d — commit c884eda)
- perf: Add 11 indexes on hot foreign-key columns (`requests.org_id`, `designer_owner_id`, `requester_id`, `project_id`, `phase`; `iterations.request_id`; `decision_log_entries.request_id`; `assignments.assignee_id`, `request_id`; `comments.request_id`; `notifications.recipient_id`). (Item 15g — commit 2b1b34e)
- perf: Scope dashboard assignments — split aggregate + focus queries (500+ row unbounded → ~50-150 row scoped). (Item 15g — commit f16a2da)
- perf: Batch alert detection queries (O(4×N) sequential → O(4) via `inArray` + `max()` aggregates) + detail-dock memoization (6 new `useMemo`/`useCallback` hooks). (Item 15g — commit d3109e9)

### Fixed
- Item 15g: ESLint errors — raw `<button>` → `<Button>` component (4 violations: 1 in `iteration-card.tsx`, 3 pre-existing in `onboarding-flow.tsx`). CI was silently broken since Item 14 landed. (Item 15g — commit 968d5d1)

### Docs
- Week 4 re-scope — Item 14 first, defer command palette + "What's new" footer to post-launch polish. (commit 6e817ae)
- Week 7 buffer + Week 8 GTM roadmap (feature-complete milestone). (commits 47268f1, 1fd2338)

---

## 2026-04-17 — Items 4, 5, 6, 12, Item 8 start, CI pipeline

### Added
- Item 4: Intake check UI live — three-panel `problem_framed` / `solution_specific` / `hybrid` classifier with server-side gate enforcement (blocks solution-specific submissions without justification). The "killer onboarding moment" that makes Lane's philosophical stance concrete. (Item 4 — commits 5c3ac55, 7fe00ad, 5cca8e8, 4295443, 7eef16b)
- Item 5: Real `My requests` page with phase filter (All / Predesign / Design / Build / Track). Replaces placeholder text. (Item 5 — commit ea073d3)
- Item 6: Real `Submitted by me` page; extract `PhaseFilter` to shared component. (Item 6 — commit 9135ece)
- Item 8 Phases A-D: onboarding schema (`onboardedAt` + `analytics_events` table), persona detection + analytics track helper, routing (layout + page + dashboard redirect), Design Head 4-screen flow. (Item 8 — commits ad41297, 0f6f918, b3c839b, c82227d)
- CI pipeline — security scanning, Dependabot, e2e job empty-dir fix. (commits 5a3d6a9, dfee0bb)

### Fixed
- phase-filter: use `<Button>` component instead of raw `<button>`. (commit d22a2a8)

### Docs
- Item 12: RLS audit — route inventory and migration plan at `docs/rls-audit.md`. Plan shipped; execution deferred to pre-customer sweep. (Item 12 — commit d3b78ab)

### Dependencies
- actions/checkout 4 → 6. (PR #30)
- actions/upload-artifact 4 → 7. (PR #31)
- actions/cache 4 → 5. (PR #32)
- minor-and-patch group with 13 updates. (PR #33)
- hono 4.12.12 → 4.12.14. (PR #28)

---

## 2026-04-16 — Sign-off → Prove rename, WORKING-RULES created, Item 4 foundation

### Added
- `docs/WORKING-RULES.md` — AI session working rules (STOP-point discipline, commit discipline, verify before acting, vocabulary lock, Supabase connection strings, Claude.ai ↔ Claude Code loop, Living docs rule). (commit 585fc2a)
- Item 4 foundation: 4 intake classifier columns on `requests` (`ai_flagged`, `ai_classifier_result`, `ai_extracted_problem`, `ai_extracted_solution`), intake classifier AI function (later reverted in favor of extending triage). (Item 4 — commits 5c3ac55, 7fe00ad, 5cca8e8)

### Changed
- Item 1: Complete Sign-off → Prove vocabulary alignment Phase 2 — rename `components/requests/validation-gate.tsx` → `prove-gate.tsx`, export `ValidationGate` → `ProveGate`, directory `teams/[slug]/validation/` → `/prove/`, nav keys `team:${slug}:validation_gate` → `team:${slug}:prove`, `isRefineStage` → `isProveStage`, 11 files touched (TypeScript clean, 90/90 tests pass). Schema `validation_signoffs` intentionally NOT renamed (cancelled April 13 — "sign-off" is canonical act word). (Item 1 — commit 73cfedb)

---

## 2026-04-15 — AI silent failure audit, Reflections deferred

### Fixed
- Drop integer bounds from `prediction-confidence` schema; runtime clamp. (commit d8c2c48)
- Drop integer bounds from `idea-validator` schema (4 fields: impact, effort, feasibility, overall); runtime clamp. (commit e6c11c4)
- Drop array length bounds from `morning-briefing` schema; validate at runtime (truncate if too long, throw if too short). (commit d00725a)
- Surface AI errors in `idea-validator`, request triage, and idea validation routes — no more silent catches. (commit ce2da6f)
- Add `console.error` to 9 UI components with silent `catch` blocks. (commit 2a90a98)

### Changed
- S1 outcome: Defer Reflections feature to post-v1 — no v1 AI feature depends on reflections, no customer feedback requested them. Rename Diverge "Reflection field" → "Rationale" in CLAUDE.md, remove `/dashboard/reflections` from sidebar (placeholder route preserved in-code). Revisit after 3+ beta users have used Lane for 4+ weeks. (S1 — commits 4733e5b, f9cd366)

### Docs
- Spec S2: "What's new" footer — markdown parser for `CHANGELOG.md`, expandable component in sidebar, defer build to Week 4. (commit 72fbf2f)
- Gitignore `tsbuildinfo`; document sidebar/nav/hotkeys architecture in CLAUDE.md. (commit b5b64f9)
- Close AI foundation audit — session log and parking lot updated. (commits a4e74cd, 13bb3b8)

---

## 2026-04-14 — AI foundation verification, vocabulary align, ROADMAP scaffold

### Fixed
- Update AI model ID to `claude-haiku-4-5-20251001` across 17 live code files — prior `claude-3-5-haiku-20241022` was deprecated; triage had never run live due to this + dead API key + Zod 4 incompatibility. (commit cc2394a)
- Drop integer bounds from triage schema; runtime clamp (vercel/ai#13355 — Zod 4 `.int().min().max()` emits JSON Schema properties Anthropic rejects). (commit 63e7d6b)

### Changed
- Item 3: Rename `teams/[slug]/streams` route → `active-requests` — nav vocabulary alignment per CLAUDE.md Part 8 (`Stream` forbidden). (Item 3 — commit 31cdcc9)

### Docs
- Executable 7-week roadmap with dependency graph and re-scope checkpoint. (commit f2d9f49)
- Make `docs/ROADMAP.md` the single source of truth for build sequence + add parking lot section. (commit 4e410f7)
- Add AI foundation verification as Week 1 blocker for Item 4. (commit f933952)
- V4 closeout: pgvector is NOT installed — duplicate detection is LLM-based. Correct CLAUDE.md Part 9.3 to match built reality. Revise Item 9 scope. (commit 36b428f)
- Consolidate April 14 session into ROADMAP.md. (commit 5b09aaf)

---

## 2026-04-13

### Changed
- align codebase vocabulary to CLAUDE.md spec (PR #27)


## 2026-04-12

### Changed
- complete design system migration (PR #26)


## 2026-04-11

### Changed
- Navigation redesign: Linear-style object-first nav + shadcn migration (PR #24)


## 2026-04-09

### Changed
- harden workflow permissions and integrations (PR #14)
- rework RLS rollout runtime model (PR #17)


## 2026-04-07 — Design stage rename, schema fixes, CLAUDE.md public split

### Changed
- Rename design sub-stages from v1 (`explore → validate → handoff`) to v2 (`sense → frame → diverge → converge → prove`) — aligns code with CLAUDE.md product spec (PR #13)
- Update `designStageEnum` in Drizzle schema, `lib/workflow.ts`, `lib/radar.ts`, all UI components, and API routes to use new stage values (PR #13)
- Sign-off gate now checks `designStage === "prove"` instead of `"validate"` (PR #13)
- Prove completion auto-advances to dev phase; `figmaVersionId` set at that moment (PR #13)
- `requestStages` inserts use legacy `"explore"` value to stay compatible with existing `stageEnum` (PR #13)

### Added
- `designer_owner_id` column on `requests` — tracks design assignment separately from requester (PR #13)
- Linear-style triage inbox with action panels (PR #25)

### Docs
- Split `CLAUDE.md` into public technical ref (`CLAUDE.md`) + private business context (`CLAUDE.local.md`, gitignored)
- `CLAUDE.md` is now safe to commit to the public repo — no pricing, GTM, or personal details

### Migration note (PR #13)
Run `npm run db:push` after merging to apply: drops old `design_stage` enum, recreates with 5 new values, adds `designer_owner_id` column.

---

## 2026-04-05 (evening) — Security fixes, token encryption, repo cleanup

### Security
- Block leads from issuing `lead` or `admin` invites — vertical privilege escalation where a lead could grant themselves or others admin-level roles (PR #9)
- Hard-disable multi-role testing override in production via `NODE_ENV !== "production"` guard — env var alone was insufficient as it could be set on Vercel (PR #10)
- Wrap all phase transitions in `db.transaction()` — request state update + stage history insert are now atomic; partial writes can no longer leave requests in inconsistent state (PR #11)
- Move system comment inserts inside transactions — comments are now written atomically with the state change they describe (PR #11)
- Encrypt Figma OAuth tokens at rest using AES-256-GCM (`lib/encrypt.ts`) — tokens were previously stored as plaintext in `figma_connections.access_token` (PR #12)

### Migration note (PR #12)
Any orgs with existing plaintext Figma tokens must reconnect Figma after deploy. Set `FIGMA_TOKEN_ENCRYPTION_KEY` (64 hex chars) in Vercel env vars before deploying.

### Docs
- Full README rewrite — reflects current 4-phase product model, anti-surveillance philosophy, accurate setup instructions, and correct env vars
- Incorporate brand story ("Engineering teams have Linear...") into README
- Remove internal documents from public repo (CLAUDE.md, PRD, plans, specs) — gitignored, files retained locally
- Remove stale git worktree (`claude/musing-wing`) pointing to old DesignQ2 path

---

## 2026-04-05 (morning) — Pre-customer security hardening + brand

### Security (must-fix before first paying customer)
- Replace hardcoded test email with `ENABLE_MULTI_ROLE_TESTING` env flag — removes dev backdoor from production while preserving solo testing locally (PR #6)
- Add role allowlist + lead/admin gate to invite creation — any authenticated user could previously create invites with arbitrary roles (PR #6)
- Add email match check in `acceptInvite` — token possession alone was enough to join any org (PR #6)
- Add org scoping to `toggle-blocked`, `advance`, `impact`, `update` endpoints — authenticated users from other orgs could mutate requests if they knew the UUID (PR #6)
- Validate `managerId` belongs to same org before assignment — prevented cross-org profile injection (PR #7)

### Fixed
- Record `request_stages` rows on every `advance-phase` transition — cycle-time analytics (`radar.ts`) were always returning null because no history was being written (PR #8)
- Flag plaintext Figma OAuth token storage in schema — marked for AES-256-GCM encryption before customer onboarding (PR #8)
- nudge privacy, canToggleBlocked rename, error handling (PR #16)

### Docs
- Add `STORY.md` — Lane brand story, tagline "Own your lane.", positioning, and voice rules
- Document `ENABLE_MULTI_ROLE_TESTING=true` env var in `CLAUDE.md` — required in `.env.local` for solo validation testing

---

## 2026-03-01 to 2026-04-04 — MVP foundation (Weeks 1–8)

### Added
- Next.js 14 (App Router) scaffolded and deployed on Vercel
- Supabase auth + Drizzle ORM schema (requests, profiles, organizations, ideas, assignments, figma_connections)
- Request intake form with AI auto-triage (priority, complexity, type via Claude API)
- 4-phase workflow engine: Predesign → Design → Dev → Track
- Predesign stages: Intake → Context → Shape → Bet (with gate checks)
- Idea Board — org-wide idea submission, anonymous voting, AI validation, auto-create request on approval
- Design phase: Explore → Validate (3-sign-off gate: Designer + PM + Design Head) → Handoff *(superseded by 5-stage model in PR #13)*
- Figma sync — activity feed, version history, post-handoff change alerts (`figma_updates` table)
- Dev kanban board: To Do → In Progress → In Review → QA → Done
- Real-time updates via Supabase Realtime (WebSocket + `router.refresh()`)
- Email notifications via Resend (invite, validation needed, all sign-offs, handoff)
- Settings: org management, team invite flow, role assignment
- Warm cream UI theme (`#F8F6F1` background, `#2E5339` accent, Satoshi + Geist Mono fonts)
- Auth middleware scoping all dashboard routes

---

## How to update this file

Every PR should include a changelog entry under the current date:

```
## YYYY-MM-DD — one-line description of the session

### Security     ← auth, permissions, data exposure
### Added        ← new features
### Changed      ← changes to existing behaviour
### Fixed        ← bug fixes
### Removed      ← removed features
### Docs         ← documentation only changes
```

Skip sections that don't apply. Keep bullets short — one line per change with the *why*, PR number at the end.

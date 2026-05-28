# Phase B Implementation Plan — Multi-org capability + workspace switcher

**Spec:** `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md` (768fdc1, amended at f0dd868)
**Phase A close commit:** `1facfc8` (2026-05-28); production migrations 0022-0025 applied same day; drift event documented at `a88295d`.
**Phase A plan (template reference):** `DOCS BIG/docs/superpowers/plans/2026-05-27-phase-a-role-collapse.md`
**Phase B builds on:** Phase A's role collapse (`workspace_members.role` = admin/member/guest only; `is_billing_contact` flag per workspace; `user_functional_tags` narrowed to pm/designer/developer).
**Phase B unblocks:** Phase C (permissions matrix enforcement).

**Estimated effort:** ~17-25h across 6 sub-phases (~3 weeks of session time matching Phase A's pace).

---

## Phase B locks

Six architectural decisions surfaced during plan-write. Each is captured here verbatim so implementer subagents at execution time don't re-deliberate.

### Q-B-1: URL routing for multi-org context — flat URLs + cookie

Spec risk #3 (line 423) left this for Phase B planning. Two options:

| Option | Mechanism | Cost |
|---|---|---|
| **(A) Flat URLs + cookie** | `/dashboard/...` stays; active org from cookie | ~0h URL refactor; ~1h cookie helper + middleware integration |
| (B) Nested URLs | `/dashboard/[orgSlug]/...` per route | ~6-10h to move ~40 route files; breaks every existing bookmark; harder shareable-link semantics |

**Locked: Option A.** Matches Linear + Vercel patterns; Lane has too many existing routes to renest without major churn. Cookie-driven context is invisible to URLs but visible in the workspace switcher.

### Q-B-2: Active-org storage mechanism — cookie (primary) + DB column (fallback)

Cookie is request-scoped, fast, no DB lookup needed inside `withAuthContext`. But cookies don't survive logout, device-switch, or cookie-clear. Need a fallback so a user logging in on a fresh device lands somewhere sensible.

**Locked:**
- **Primary:** `lane_active_workspace` cookie, set on login + switch, scoped to `app.uselane.app`, `httpOnly + sameSite=Lax`.
- **Fallback:** new column `profiles.last_active_workspace_id uuid` (FK → organizations.id, nullable, ON DELETE SET NULL). Updated atomically when the cookie is set. Read at login when cookie is absent.
- **Fallback-of-fallback:** if both are missing, pick the user's first workspace_members row by `joined_at ASC` (or `created_at ASC`).

### Q-B-3: Signup behavior — unchanged (auto-creates first org)

Phase A's `bootstrap_organization_membership` RPC still runs on fresh signup → creates the first org with caller as Admin + BC. Phase B's "+ Create another workspace" is an additive flow, not a replacement.

### Q-B-4: Switcher location — top-left of sidebar (above the main nav)

Spec line 193 says "persistent UI element (top-left dropdown)". Lane's existing sidebar has the workspace name + user menu near the top. The switcher replaces the static workspace-name display with a dropdown trigger.

### Q-B-5: Notification feed — single inbox, per-item workspace label

Spec line 208 prescribes this directly. Implementation: notification query stops filtering by `workspace_id = activeWorkspaceId` and instead queries `WHERE user_id = currentUser ORDER BY created_at DESC`. Each notification row renders a small workspace badge (color + initials) before the message text.

### Q-B-6: Onboarding wizard — extend, don't fork (mandatory functional-role pick stays)

Phase A made functional-role pick mandatory (commit `9951a70` polish). For a user creating their 2nd workspace via "+ Create another workspace", the same wizard runs in the new workspace's context — they re-pick functional roles for THAT workspace (a designer in workspace A might be PM in workspace B). No code branching.

---

## Sub-phase structure

| Sub-phase | Scope | Estimated effort | Blocks |
|---|---|---|---|
| **B.1** | Active-org resolution (migration 0026 + cookie + `withAuthContext` refactor) | 5-7h | B.2 |
| **B.2** | Workspace switcher UI (`userOrgs` query + dropdown component) | 4-6h | B.3 |
| **B.3** | "Create another workspace" flow + multi-org explainer modal | 3-4h | B.4 |
| **B.4** | Org-isolation audit (refactor every `profile.orgId` consumer) | 3-5h | B.5 |
| **B.5** | Multi-org notification feed | 2-3h | B.6 |
| **B.6** | Docs sync + push | 30-45 min | — |
| **Total** |  | **~17-25h** | — |

Each sub-phase below lists tasks with file paths and acceptance criteria. Code snippets, full SQL, and component bodies are composed at execution time by implementer subagents that read the spec + this plan + current code state (avoids the spec-becomes-stale problem).

---

## Phase B.1 — Active-org resolution (~5-7h)

The foundation. Without this, every subsequent sub-phase has nothing to bind to. Locks Q-B-1 + Q-B-2 in code.

### Task 1.1 — Migration 0026: profiles.last_active_workspace_id

**Files:**
- Create: `db/migrations/0026_active_workspace_fallback.sql`
- Create: `db/migrations/meta/0026_snapshot.json` (manual scaffold per WORKING-RULES §1419 if drizzle-kit silently no-ops on the column-only change — verify after running `npx drizzle-kit generate`)
- Update: `db/migrations/meta/_journal.json` (idx=26 entry)
- Modify: `db/schema/profiles.ts` (add Drizzle column definition)

**Migration body:**
1. `ALTER TABLE profiles ADD COLUMN last_active_workspace_id uuid REFERENCES organizations(id) ON DELETE SET NULL;`
2. Backfill: `UPDATE profiles SET last_active_workspace_id = org_id WHERE last_active_workspace_id IS NULL AND org_id IS NOT NULL;`
3. DO-block invariant: every non-NULL `org_id` row should now have `last_active_workspace_id` set (sanity check; aborts migration if violated).

**Validation:** `npx drizzle-kit generate` produces the migration; `npm run test:sql` passes; `db:push` against Lane Dev applies cleanly; pre-apply audit + post-apply audit confirm the column exists + backfill populated.

### Task 1.2 — Cookie helper (`lib/active-org.ts`)

**Files:**
- Create: `lib/active-org.ts`

**Exports:**
- `ACTIVE_ORG_COOKIE = 'lane_active_workspace'` constant
- `getActiveOrgFromCookie(): Promise<string | null>` — server-only, reads via `next/headers` `cookies()`
- `setActiveOrgCookie(orgId: string): Promise<void>` — server-only, calls `cookies().set(...)` with `httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 60*60*24*365` (1y)
- `resolveActiveOrgId({userId, profileOrgId, lastActiveWorkspaceId}): Promise<string | null>` — pure logic: cookie > lastActiveWorkspaceId > earliest workspace_members.created_at > profileOrgId

**Tests:** 4-5 unit tests in `test/active-org.test.ts` (vi.hoisted Shape A; cookies + db mocked) covering the resolution priority chain.

### Task 1.3 — `withAuthContext` refactor

**Files:**
- Modify: `lib/auth-context.ts`

**Change shape:**
The injected `profile` object currently has `orgId` from `profiles.org_id`. After Phase B.1, populate `profile.orgId` from `resolveActiveOrgId(...)` instead. **All ~50 downstream consumers continue to work unchanged** because the field name stays `profile.orgId` — only its source-of-truth shifts from "primary org column" to "active-org-from-cookie".

For safety: if `resolveActiveOrgId` returns NULL (truly orphaned user), `withAuthContext` returns the existing `AuthContextError` shape with status 403 (or whatever the existing no-org branch returns — re-use, don't invent).

**Add:** `profile.availableWorkspaces: Array<{id, name, slug, role}>` populated from a `userOrgs(userId)` helper (new in Task 2.1; for B.1 stub with empty array — B.2 wires the real query).

**Tests:** Extend `test/auth-context.test.ts` with 3 new cases: (a) cookie present → uses cookie, (b) cookie missing → uses lastActiveWorkspaceId, (c) both missing → uses earliest workspace_members row.

### Task 1.4 — `setActiveOrg` server action

**Files:**
- Create: `app/actions/active-org.ts`

**Shape:**
- `setActiveOrg({workspaceId: string}): Promise<{success: true} | {error: string}>`
- Wrapped in `withAuthContext` for caller authentication
- Validates caller is a member of `workspaceId` (query `workspace_members` for `(user_id, workspace_id)` row); rejects with "You are not a member of this workspace." otherwise
- Atomically: sets the cookie + updates `profiles.last_active_workspace_id` (single statement under withAuthContext's user-scoped tx)
- `revalidatePath('/dashboard', 'layout')` to re-render with new context

**Tests:** 4 input-validation unit tests (empty input + non-member workspace + happy + auth missing).

### Task 1.5 — pgtap + integration tests

**Files:**
- Create: `test/sql/test_migration_0026.sql` (4-6 assertions: column exists; FK enforced; backfill complete; SET NULL on workspace delete)
- Extend: `test/integration/auth.test.ts` with a B.1 case ("user with 2 workspaces, cookie set to workspace B, withAuthContext returns profile with orgId = B")

### Task 1.6 — Commit + push

```
git add db/migrations/0026_* db/migrations/meta/_journal.json db/schema/profiles.ts \
        lib/active-org.ts lib/auth-context.ts app/actions/active-org.ts \
        test/active-org.test.ts test/sql/test_migration_0026.sql test/integration/auth.test.ts
git commit -m "feat(multi-org): Phase B.1 — active-org resolution (migration 0026 + cookie + withAuthContext refactor)"
```

**Pre-push gate:** `npx tsc --noEmit && npm test && npm run test:sql && ENABLE_TEST_EMAIL_CAPTURE= npm run build`.

**Post-push:** apply migration 0026 to Lane App via Supabase Studio (paste-and-run pattern per Phase A close). Run the post-apply audit query (column exists + backfill populated). **DO NOT skip this step** — Part 19 records this as a 2nd-instance class.

---

## Phase B.2 — Workspace switcher UI (~4-6h)

### Task 2.1 — `userOrgs` query helper

**Files:**
- Create: `lib/queries/user-orgs.ts`

**Exports:**
- `userOrgs(userId: string): Promise<Array<{id, name, slug, role, isBillingContact, joinedAt}>>` — server-only, queries `workspace_members JOIN organizations` filtered by `user_id = userId AND profiles.left_at IS NULL`
- Ordered by `workspace_members.created_at ASC`

**Wire into `withAuthContext`:** replace the Task 1.3 stub with a real call so `profile.availableWorkspaces` is populated.

### Task 2.2 — `WorkspaceSwitcher` component

**Files:**
- Create: `components/shell/workspace-switcher.tsx`

**Shape:**
- Client component (`"use client"`) — uses `setActiveOrg` action via `useTransition`
- Renders a dropdown trigger (current workspace name + chevron icon)
- Dropdown lists `profile.availableWorkspaces` with each workspace name + role pill (admin/member/guest)
- Click on a workspace = call `setActiveOrg({workspaceId})` → on success, page re-renders via `revalidatePath` from the action
- Bottom of dropdown: "+ Create another workspace" CTA (wires up in Phase B.3)
- Uses Lane's existing Base UI primitives (Dialog or DropdownMenu from `components/ui/`)

### Task 2.3 — Mount in sidebar

**Files:**
- Modify: `components/shell/sidebar.tsx`

**Change:** replace the static workspace-name display at the top of the sidebar with `<WorkspaceSwitcher />`. Pass `currentWorkspaceName` + `availableWorkspaces` as props (or read from a server-component parent that already has the data).

**Visual contract:** the dropdown trigger should match the existing workspace-name styling (no jarring visual change for single-workspace users).

### Task 2.4 — e2e: workspace switch

**Files:**
- Create: `e2e/b2-workspace-switch.spec.ts`

**Tests:**
1. User with 1 workspace: sees workspace name as static label (or single-item dropdown — designer call)
2. User with 2 workspaces: sees dropdown; clicking the other workspace navigates to `/dashboard` with new active-org cookie; dashboard renders Org B's data (verify by request count or workspace name)
3. Sole-member workspace + switch to a workspace they were removed from (left_at set) → should NOT appear in switcher options

**Test fixtures:** extend `e2e/helpers/test-fixtures.ts` with `createSecondTestWorkspace({userId})` helper (parallel to `createTestWorkspace` but adds the existing user as Admin of a new workspace).

### Task 2.5 — Commit + push

```
git commit -m "feat(multi-org): Phase B.2 — workspace switcher UI (userOrgs query + sidebar dropdown)"
```

Pre-push gate as B.1.

---

## Phase B.3 — "Create another workspace" flow (~3-4h)

### Task 3.1 — `createAnotherWorkspace` server action

**Files:**
- Create: `app/actions/create-another-workspace.ts`

**Shape:**
- Input: `{workspaceName: string, workspaceSlug?: string}` (slug auto-derived if missing per Lane convention)
- Reuses existing `bootstrap_organization_membership` RPC from migration 0011 (creates org + makes caller Admin + BC)
- Wraps in `withAuthContext`
- Post-success: calls `setActiveOrg({workspaceId: newOrgId})` to flip the cookie
- Redirects to `/onboarding?recovery=needs_completion` (Phase A's `ensureBootstrapped` already handles this branch by routing through the onboarding wizard for the new workspace)

**Tests:** 5 unit tests (empty input + duplicate slug + RPC failure + happy + auth missing).

### Task 3.2 — One-time multi-org explainer modal

**Files:**
- Create: `components/shell/multi-org-modal.tsx`
- Modify: `components/shell/workspace-switcher.tsx` (mount the modal as a child)

**Shape:**
- Client component; tracks "seen" state via cookie `lane_seen_multi_org_explainer` (no DB write needed — pure UX state)
- Fires when user clicks "+ Create another workspace" for the first time
- Body text per spec line 196-198:
  > Each workspace is fully isolated — separate members, requests, billing, settings. Agencies use multiple workspaces for client work. Most people only ever need one.
- Single "Got it, create new workspace" CTA → sets the seen cookie + dismisses + opens the new-workspace form

### Task 3.3 — New-workspace form

**Files:**
- Create: `components/shell/create-workspace-form.tsx`
- Modify: `components/shell/multi-org-modal.tsx` to render this form after the explainer dismisses (or as a separate modal step)

**Shape:** simple form with workspace name input + submit → calls `createAnotherWorkspace` action → on success the redirect handles the rest.

### Task 3.4 — Onboarding hardening for 2nd-workspace case

**Files:**
- Review: `app/onboarding/onboarding-flow.tsx`
- Review: `lib/auth-context.ts` `ensureBootstrapped` (Phase A's added `needs_completion` branch)

**Goal:** verify that a user landing at `/onboarding?recovery=needs_completion` for their 2nd workspace gets the full functional-role picker + first-team prompt for that workspace, without state-bleed from their 1st workspace. The picker reads/writes `user_functional_tags` scoped to the active workspace (Phase A.2 cleanup made this clean) — verify the active workspace is the new one when this fires.

**No code changes expected** if Phase A's bootstrap path is clean. If state bleed found: scope is a follow-up bug fix in B.3, not a separate task.

### Task 3.5 — e2e: create-another-workspace flow

**Files:**
- Create: `e2e/b3-create-workspace.spec.ts`

**Tests:**
1. Single-workspace user clicks "+ Create another workspace" → sees explainer modal → dismisses → fills form → submits → lands at onboarding for new workspace → completes → lands at new workspace's dashboard
2. Explainer modal does NOT appear on 2nd "+ Create another workspace" click (cookie persists)

### Task 3.6 — Commit + push

```
git commit -m "feat(multi-org): Phase B.3 — create-another-workspace flow + one-time explainer modal"
```

---

## Phase B.4 — Org-isolation audit (~5-8h — scope grew at B.1 recon)

Per spec risk #4, the biggest Phase B risk. Most existing code reads `profile.orgId` and queries scoped to that — these continue to work because `profile.orgId` now sources from the active-org cookie (Task 1.3). The audit catches sites that:

(a) Cache `orgId` at module load (none expected, but verify)
(b) Hold an orgId across a workspace switch in the same browser tab without revalidation (React Query / SWR state)
(c) Query without an org scope at all (cross-org leak — bugs that hide today because every user has one org)
(d) Write rows with hardcoded orgId from somewhere stale

**B.1 recon update (2026-05-28):** the original ~3-5h estimate assumed ~50 `profile.orgId` consumers based on a quick grep at plan-write time. The B.1 implementer's actual recon found **215 grep matches across `app/`, `lib/`, and `components/`**. Most are likely safe (pattern (a) and (b) above are dominant; the cookie-resolution shift inherits correctness for those). But Task 4.1's classify-pass cost scales linearly with the consumer count — re-estimating B.4 at **5-8h** (low/high bound expanded; high case assumes ≥1 cross-org leak surface requiring a refactor). Effort table at the bottom of this plan is updated accordingly.

### Task 4.1 — Grep + classify

**Files:**
- Create: throwaway `scripts/_b4-org-isolation-audit.ts` (deleted at sub-phase close per `## Throwaway script file hygiene` canon)

**Behavior:**
- Greps for `profile.orgId`, `profile?.orgId`, `org_id` (DB column name in raw SQL), `orgId:` (object literal binding)
- Classifies each hit into: SAFE (uses withAuthContext's injected profile, no caching), REVIEW (caches or holds across requests), or FIX (queries without org scope, hardcoded values)
- Outputs a triage table to stdout

**Acceptance:** ~50 SAFE hits expected; <10 REVIEW + FIX combined. If FIX > 5, pause and re-scope — Phase B.4 may need to split.

### Task 4.2 — Refactor FIX-classified sites

**Files:** (TBD per audit results)

For each FIX site:
- Inject `profile.orgId` from `withAuthContext` if missing
- Verify the query scopes to the active org
- Add a regression test if not covered by existing tests

### Task 4.3 — Cross-org leak e2e test

**Files:**
- Create: `e2e/b4-cross-org-isolation.spec.ts`

**Test:**
- Create user with 2 workspaces (A + B)
- Create a request in workspace A
- Switch to workspace B (via switcher)
- Verify: dashboard shows 0 requests; navigating to `/dashboard/requests/<A-id>` returns 404 or "not found"; API `GET /api/requests/<A-id>` returns 404 / unauthorized

### Task 4.4 — RLS verification (conditional)

**If issue #71 (RLS-decorative status) is RESOLVED by Phase B.4 start:** add a pgtap suite that asserts cross-org SELECT/UPDATE/DELETE all fail under a non-superuser role for both `workspace_members` and `requests` tables.

**If issue #71 is still OPEN:** skip RLS verification; app-layer isolation (Task 4.3 e2e) is the safety net. Add a parking-lot note that B.4's RLS gap closes when #71 closes.

### Task 4.5 — Commit + push

```
git commit -m "feat(multi-org): Phase B.4 — org-isolation audit + cross-org regression test"
```

---

## Phase B.5 — Multi-org notification feed (~2-3h)

### Task 5.1 — Notification query refactor

**Files:**
- Modify: `lib/queries/notifications.ts` (or equivalent — verify path during execution)

**Change:** the existing query `WHERE user_id = X AND workspace_id = activeOrg` becomes `WHERE user_id = X ORDER BY created_at DESC`. Drop the org scope.

### Task 5.2 — Per-item workspace label

**Files:**
- Modify: notification list component (probably `components/notifications/notification-list.tsx` or similar)

**Change:** each notification row renders a small workspace badge before the message text. Badge shows workspace name + a color derived from the workspace id (deterministic — same workspace = same color).

### Task 5.3 — Click → switches active workspace

**Files:**
- Modify: notification click handler

**Change:** clicking a notification row whose `workspace_id !== activeOrgId` calls `setActiveOrg({workspaceId: notification.workspace_id})` FIRST, then navigates to the notification's target URL. The user lands at the right context.

### Task 5.4 — e2e test

**Files:**
- Create: `e2e/b5-multi-org-notifications.spec.ts`

**Test:**
- User in workspace A; receives a notification in workspace B (created via fixture)
- Notification feed shows both workspaces' notifications in chronological order
- Each notification has the right workspace badge
- Clicking the B-notification switches active workspace + navigates correctly

### Task 5.5 — Commit + push

```
git commit -m "feat(multi-org): Phase B.5 — multi-org notification feed (single inbox + per-item workspace label)"
```

---

## Phase B.6 — Docs sync + push (~30-45 min)

### Task 6.1 — CLAUDE.md updates

**Files:**
- Modify: `CLAUDE.md`

**Changes:**
- Part 19 "Role enums — three coexisting systems": add a 5th bullet documenting `profiles.last_active_workspace_id` + the cookie pattern (active-org resolution chain)
- Part 12 (Project structure): add `lib/active-org.ts` + `app/actions/active-org.ts` + `app/actions/create-another-workspace.ts` + `components/shell/workspace-switcher.tsx` + `components/shell/multi-org-modal.tsx` to the relevant sections
- Part 19 "Production DB schema drift": add migration 0026 to the apply checklist; flag it for the pre-merge gate
- Architectural notes section: add a sub-section on "Active-org resolution" explaining the cookie + DB fallback pattern

### Task 6.2 — CHANGELOG entry

**Files:**
- Modify: `CHANGELOG.md`

**Content:** new entry under today's date heading (or new heading if rolling forward), summarizing Phase B.1-B.5 ship with per-sub-phase narrative + commit SHAs + test count delta + follow-up items.

### Task 6.3 — Final Lane Dev smoke

Quick manual or scripted smoke against Lane Dev:
- Create a 2nd workspace for the test user
- Switch between them via the sidebar
- Verify isolated data per org
- Submit a notification cross-org and verify the feed

### Task 6.4 — Commit + push (final Phase B commit)

```
git commit -m "docs(multi-org): Phase B close — CLAUDE.md + CHANGELOG sync"
git push origin main
```

**Post-push:**
- Apply migration 0026 to Lane App via Supabase Studio (paste-and-run; the Part 19 gate fires here)
- Re-run audit query to verify column + backfill
- Production smoke (deferred to post-Phase-C per user direction)

---

## Done criteria

Phase B is complete when:

1. All 6 sub-phases (B.1 through B.6) committed and pushed
2. CI green on the final commit (or only the pre-existing F-arc red baseline carrying over — no Phase B-introduced reds)
3. Migration 0026 applied to Lane App (post-deploy audit confirms column exists + backfill populated)
4. A user with 2 workspaces can:
   - See both in the sidebar switcher
   - Switch between them with one click
   - See isolated data per workspace
   - See a unified notification feed with workspace labels
   - Click a notification from workspace B to switch to B + land on the right surface
5. A single-workspace user sees zero behavior change (the switcher still renders but as a single-item dropdown or static label per Q-B-4 designer call)
6. New-workspace flow works end-to-end: explainer modal → form → onboarding → dashboard
7. Cross-org leak e2e test passes
8. `CLAUDE.md` + `CHANGELOG.md` reflect the new active-org architecture

---

## Spec coverage check

| Spec requirement | Implementing sub-phase / task |
|---|---|
| Workspace switcher UI (spec §183-198) | B.2 (Tasks 2.1-2.4) |
| `userOrgs` query (spec §394) | B.2 (Task 2.1) |
| "+ Create another workspace" flow (spec §201-203) | B.3 (Tasks 3.1, 3.3, 3.5) |
| One-time multi-org modal (spec §195-198) | B.3 (Task 3.2) |
| Org-isolation audit (spec §394, risk #4 at §425) | B.4 (Tasks 4.1-4.4) |
| Mandatory functional-role pick on 2nd workspace (spec §316) | B.3 (Task 3.4 verification) |
| Multi-org notification feed (spec §208) | B.5 (Tasks 5.1-5.4) |
| URL routing decision (risk #3 at §423) | Locked at Q-B-1 (flat URLs + cookie) |
| Active-org storage decision | Locked at Q-B-2 (cookie + last_active_workspace_id column) |
| Signup behavior unchanged | Locked at Q-B-3 |
| Org isolation guarantees (spec §205-210) | B.4 (Task 4.3 cross-org e2e) + B.4 (Task 4.4 RLS, conditional on #71) |

All Phase B spec requirements covered.

---

## Risk callouts (surface to implementer at each sub-phase)

1. **Migration 0026 apply gate (B.1 close).** Per CLAUDE.md Part 19 + the May 28 drift incident, EVERY migration must be applied to Lane App before the PR/push lands. Do not skip the Supabase Studio paste-and-run + post-apply audit step. The Phase A close incident documented this as the 2nd instance; a 3rd instance triggers automated-gate codification.

2. **`withAuthContext` refactor blast radius (B.1 Task 1.3).** ~50 downstream consumers of `profile.orgId`. The semantic shift (from "primary org column" to "active-org from cookie") is invisible at call sites — BUT every existing test that mocks `profile.orgId` is now mocking the wrong thing semantically. Existing tests should still PASS (mocks return any orgId string), but the meaning shifted. Add a paragraph to the file's header comment so future readers understand.

3. **B.4 org-isolation audit could explode scope.** If the audit surfaces >5 FIX-classified sites, pause and re-scope. Likely indicates a deeper issue (cached state, React Query keys, SWR keys missing org dep, route-level prefetch caches). Each fix that requires changing data-fetching architecture is its own 1-2h task.

4. **Issue #71 (RLS decorative) interaction.** B.4 e2e covers app-layer cross-org isolation. If #71 is still open at B.4 time, defense-in-depth is missing — a bug in app-layer (e.g., a future refactor that drops an org scope) would silently leak data. Highest-confidence fix is to close #71 first, but its scope is non-trivial (3 options listed in #71). Recommendation: track #71 alongside B.4 close; if not resolved by B.6, parking-lot it as "Phase B's RLS defense-in-depth gap" for the next architecture review.

5. **Cookie behavior on subdomain / multi-device.** The active-org cookie is scoped to `app.uselane.app` (`sameSite=Lax`). Users on `app-staging.uselane.app` or `localhost:3000` get separate cookies (correct isolation). A user logging in on a fresh device has no cookie → falls back to `profiles.last_active_workspace_id` (Task 1.4 update). Verify this works in B.2 e2e + B.4 cross-org test.

6. **Workspace switcher UX for single-workspace users.** Spec doesn't prescribe whether single-workspace users see a dropdown that's empty-on-click or just a static label. Designer call required at B.2. Recommend: render as a static label (no dropdown chrome) when `availableWorkspaces.length === 1`; reveal dropdown affordance the moment a 2nd workspace exists. Same UX restraint as Lane's other progressive-disclosure patterns.

7. **B.5 notification UI overhaul scope creep.** Once we render workspace labels per notification, the notification UI becomes denser. Resist the urge to redesign — keep B.5 to "add badge before text" + "click-switches-workspace". Notification UI polish is post-Phase-C.

---

## Estimated effort breakdown

| Sub-phase | Tasks | Estimate (low) | Estimate (high) |
|---|---|---|---|
| B.1 Active-org resolution | 6 | 5h | 7h |
| B.2 Workspace switcher UI | 5 | 4h | 6h |
| B.3 Create-another-workspace flow | 6 | 3h | 4h |
| B.4 Org-isolation audit | 5 | 5h | 8h |
| B.5 Multi-org notification feed | 5 | 2h | 3h |
| B.6 Docs sync + push | 4 | 30 min | 45 min |
| **Total** | **31 tasks** | **~19h** | **~28h** |

**Effort re-estimate note:** B.4's range expanded from 3-5h to 5-8h after the B.1 implementer recon (2026-05-28) found 215 `profile.orgId` grep-matches across the codebase vs the original ~50 estimate. Total range shifted from 17-25h to 19-28h. B.1 actual landed inside the original 5-7h estimate (~1.5h from "Start B.1 now" to "live in production"); other sub-phases' estimates remain unchanged pending their own recon.

Per Phase A precedent, actual will likely come in at 75-90% of high estimate if implementer-subagent pattern continues working cleanly. Add 1-2h buffer for migration apply + audit cycles per sub-phase that ships a migration (B.1 only).

---

## References

- Spec: `DOCS BIG/docs/superpowers/specs/2026-05-27-org-roles-architecture-design.md`
- Spec amendment: commit `f0dd868` (invite scope — folds into Phase C, not B)
- Phase A plan template: `DOCS BIG/docs/superpowers/plans/2026-05-27-phase-a-role-collapse.md`
- Phase A close commit: `1facfc8` (2026-05-28)
- Phase A drift incident docs: commit `a88295d` (2026-05-28)
- CLAUDE.md Part 19 (infra gotchas): production schema drift + RLS-decorative #71 + Pre-merge gate
- WORKING-RULES.md canon-16 (verify runtime behavior) + canon-19 (enum overlap)

---

## Out-of-scope for Phase B (deferred to Phase C)

- Permissions matrix enforcement (spec §252-292)
- Dev tag UI (spec §403-413)
- Invite scope amendment fold-in (spec §431-435; commit f0dd868)
- CLAUDE.md Part 7 "Role-based visibility table" replacement with the new matrix
- Removal of CLAUDE.md Part 19's "three coexisting systems" sub-section (success criterion #5 at spec §447 — requires functional-role unification post-Phase-C)
- BillingContactTransfer dropdown filter to admins-only (Phase A.4 nit; cosmetic)
- LeaveWorkspace.isOwner → isBillingContact prop rename (Phase A.4 nit)
- delete legacy `app/actions/ownership.ts` wrapper + drop `transfer_workspace_ownership` RPC after one release cycle (Phase A.4 follow-up)

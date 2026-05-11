# Auth Arc — Specification

**Status:** Active (Group A shipped 2026-05-08; Group C pending)
**Composed:** 2026-05-07
**Parent:** `DOCS BIG/docs/user-flows-spec.md` (this spec extends §5-§11)
**Estimate:** ~8-11h across 2-3 sessions (Group A shipped 2026-05-08; Group B exited critical path post-Phase-1 diagnostic, 2026-05-08)
**Group order locked:** C (Group A shipped 2026-05-08; Group B exited critical path 2026-05-08)

> This spec extends `user-flows-spec.md` (§5-§11). It covers gaps in
> Lane's auth surface that user-flows-spec did not address: onboarding
> bootstrap reliability, password recovery, and ownership-email
> investigation. Where surfaces overlap, this spec cross-references
> rather than duplicates.
>
> If this spec and `user-flows-spec.md` disagree on an extension target,
> this spec wins for the extension; user-flows-spec stays canonical for
> the upstream surface.

---

## 1. Scope

Per Q-AUTH-8 lock: scope = Findings 1-6 + login UX (forgot-password
link) + recovery flow (forgot/reset routes + actions) + onboarding
bootstrap (sample-team FK reconciliation + `ensureBootstrapped`
extension + stuck-account remediation).

Out of scope: SSO, 2FA, social login, account deletion, profile editing,
email verification toggle. Each is rationaled in §9.

`user-flows-spec.md` §5-§11 covers the upstream signup, invite,
ownership, and member surfaces. This spec extends those at specific
points (notably §5 + §9.7) and adds new surfaces (`/forgot-password` +
`/reset-password`) without modifying the parent spec.

---

## 2. Findings (6)

| # | Severity | Surface | Root cause (code-read confirmed) | Status |
|---|---|---|---|---|
| F1 | P0 | onboarding seed | `app/actions/seed-sample-team.ts:121` violates `profiles.id → auth.users.id` FK from migration 0011 (synthesized UUIDs, no auth.users backing) | Diagnosed 2026-05-05 |
| F2 | P0 | login → onboarding loop | Seed crash at `onboarding-flow.tsx:152` prevents `markOnboardingComplete`; `onboarded_at` stays NULL; next login redirects to `/onboarding`; loop | Diagnosed (chained on F1) |
| F3 | P1 | ownership email (sender) | Resend dashboard observation pending | Pending Phase 1 |
| F4 | P1 | ownership email (receiver) | Resend dashboard observation pending | Pending Phase 1 |
| F5 | P1 | login UX | `app/(auth)/login/page.tsx` has no recovery link (file-read confirmed); blocks self-service for forgotten passwords | Diagnosed 2026-05-05 |
| F6 | P1 | recovery routes | `/forgot-password` + `/reset-password` routes do not exist (file-tree confirmed) | Diagnosed 2026-05-05 |

For full diagnosis narrative including the canon-16 sub-class B finding
on F1's stale inline comment ("synthesized UUIDs, no auth.users backing"
— source-of-truth at compose time, became false after migration 0011
added the FK), see CHANGELOG 2026-05-05 entry.

---

## 3. Architectural locks (8)

| # | Lock | State | One-line decision |
|---|---|---|---|
| Q-AUTH-1 | Auth provider | LOCKED 2026-05-05 | Stay on Supabase Auth (migration would invalidate ~15h C-arc work + 60 pgtap + 24 e2e) |
| Q-AUTH-2 | Recovery mechanism | LOCKED 2026-05-05 | Standard email + token recovery via Supabase `resetPasswordForEmail` + `updateUser` |
| Q-AUTH-3 | Rate limit shape | LOCKED 2026-05-05 | Per-IP Upstash bucket (mirror of E4 `_signupLimiter`) + Resend per-email as defense-in-depth |
| Q-AUTH-4 | Sample-team FK strategy | **LOCKED 2026-05-07** | See narrative below |
| Q-AUTH-5 | Finding 2 resolution mechanism | **LOCKED 2026-05-07** | See narrative below |
| Q-AUTH-6 | §5.6 dup-signup verification | **LOCKED 2026-05-07** | See narrative below |
| Q-AUTH-7 | Email verification | LOCKED 2026-05-05 | Stays optional; no enforcement at signup |
| Q-AUTH-8 | Scope boundary | LOCKED 2026-05-05 | F1-F6 + login UX + recovery + onboarding bootstrap; out-of-scope listed in §9 |

### Q-AUTH-4 narrative (sample-team FK strategy)

**LOCKED option (c)**: `auth.admin.createUser` for sample profiles +
`is_sample` flag column on `profiles` table.

Migration adds the column (nullable boolean, default `false`). Seed
code creates real `auth.users` entries via the service-role admin
client at `lib/supabase/admin.ts`. `is_sample = true` gates sample rows
out of analytics, billing, and quota counts at the application layer.

The FK invariant from migration 0011 (`profiles.id → auth.users.id`) is
preserved — every profile has a real auth.users backing.

Sample cleanup path: SECURITY DEFINER RPC that deletes `is_sample =
true` profiles + their `auth.users` rows. Ordering: profiles first (FK
leaf), then `auth.users` via admin API. The RPC is invoked by the
existing `clear-sample-team` server action.

**Rationale**: option (a) "relax FK with nullable variant" weakens
migration 0011's structural invariant for the entire table. Option (b)
"separate `sample_profiles` table" duplicates schema and breaks query
parity with real profiles. Option (c) preserves the FK + adds a
single-column gate; minimum schema impact, maximum runtime parity.

### Q-AUTH-5 narrative (Finding 2 resolution mechanism)

**LOCKED option (c) hybrid**: 3-part remediation.

1. **Q-AUTH-4 seed fix closes the chain for new signups.** Once sample
   seed creates real auth.users, the F1 → F2 chain breaks at the source.
   New signups will not infinite-loop.

2. **One-shot remediation SQL script** identifies + clears stuck
   accounts. Probe predicate: `onboarded_at IS NULL AND EXISTS (SELECT
   1 FROM workspace_members WHERE user_id = profiles.id)`. Per stuck
   account, manual decision: if user is recoverable (real activity,
   real email pattern), set `onboarded_at = NOW()` and let them
   resume. If test detritus (e2e fixture pattern, zero activity),
   hard-delete via admin API. Run once at Group A ship; expected
   count low (<20 based on Lane Dev sample size).

3. **`ensureBootstrapped` extension**: add a defensive branch for
   "workspace_members exists + onboarded_at NULL". Returns a new status
   `"needs_completion"` (alongside existing `"ok"`, `"recovered"`,
   `"needs_workspace_setup"`). Future regressions surface visibly via
   this status rather than silently infinite-looping.

**Empirically narrowed at Group A composition (2026-05-08):** with §4.3
`needs_completion` verified at Step 7 integration, (ii) one-shot
remediation became defense-in-depth rather than required for the
observed Lane Dev population; `--execute` deferred. The 1 real-user
case in Lane Dev's stuck-account inventory will be handled cleanly via
the live `needs_completion` redirect on next login, preserving full
onboarding flow (persona + sample team) rather than skipping it.

### Q-AUTH-6 narrative (§5.6 dup-signup verification)

**LOCKED**: verify at Phase 1 diagnostic (verifies `user-flows-spec.md`
§5.6 idempotent self-healing path).

Default expectation: §5.6 idempotent dup-signup recovery works
end-to-end as documented. Test: sign up with already-registered email;
observe Supabase Auth response + Lane action layer behavior.

Branches:
- If recovery path works end-to-end → no code change. Spec section
  reads "verified working at Phase 1 diagnostic, no change required."
  §5.6 stays canonical.
- If recovery fails → scope addition triggered. New Q-AUTH-9+ locks
  composed for the gap surface; estimate adjustment + Group A scope
  expansion.

This lock IS a canon-16 sub-class B verify-before-lock application:
§5.6 documents an idempotent self-healing path; canon-16 sub-class B
says runtime behavior may have drifted from that documentation;
verification at diagnostic time is the correct discipline.

**Phase 1 diagnostic outcome (2026-05-08):** §5.6 self-healing verified
empirically. /signup with already-registered email returns graceful
BLOCK ("An account with this email already exists. Sign in") + 303
Server Action response; original account intact; no infinite loop.
Lock holds: no Auth Arc code change required.

---

## 4. Group A — Onboarding bootstrap (Findings 1+2)

> **Status (2026-05-08):** SHIPPED. Migration 0020 `cleanup_sample_profiles` + admin.createUser seed rewrite + ensureBootstrapped `needs_completion` branch + integration test extension + e2e regression spec. F1 (seed crash) + F2 (redirect chain) closed empirically. See CHANGELOG 2026-05-08 entry for implementation details + canon-16 sub-class B catches × 5 across composition + spec amendments folded in-commit.

**Estimate:** ~3-4h. ~150-200 LOC + ~80 LOC tests.

### 4.1 Migration: profiles.is_sample column

New migration (number TBD at compose time per Rule 18 fetch — verify
`db/migrations/meta/_journal.json` `idx` chain before composing).
Function-only-style schema addition:

```sql
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_sample boolean DEFAULT false;

COMMENT ON COLUMN public.profiles.is_sample IS
  'True for sample-team seed rows. Gates row out of analytics,
   billing, quota counts at application layer.';
```

Backfill: existing rows pick up `false` via the `DEFAULT` clause on
column add. pgtap regression should assert existing rows are `false`,
not silently `true`, and that `NOT NULL` is NOT applied (nullable false
is intentional — historical sample rows from pre-migration may exist).

drizzle-kit silent-skip pattern applies (column-only ALTER on
existing table is detected; `ADD COLUMN IF NOT EXISTS` keeps idempotent
behavior on Lane App reconciliation).

pgtap: 1 file with assertions for column type, nullability, default,
plus `clear_sample_team_rpc` shape (see §4.5). Mirror the canonical
0017/0018/0019 pgtap structure.

### 4.2 Seed rewrite: auth.admin.createUser pattern

Rewrite `app/actions/seed-sample-team.ts` to use `lib/supabase/admin.ts`
service-role client:

```typescript
const supabaseAdmin = createSupabaseAdmin();
const { data, error } = await supabaseAdmin.auth.admin.createUser({
  email: sampleEmail,
  email_confirm: true,
  user_metadata: { is_sample: true },
});
if (error) {
  console.error("[seedSampleTeam] admin.createUser failed:", {
    actor_user_id: profile.id,
    sample_email: sampleEmail,
    error: error.message,
    timestamp: new Date().toISOString(),
  });
  return { error: "Sample team seed failed; please retry." };
}
const userId = data.user.id;

await db.insert(profiles).values({
  id: userId,
  email: sampleEmail,
  isSample: true,
  // ... rest of sample profile shape
});
```

Replaces the previous `randomUUID()` pattern (synthesized UUIDs violate
the FK from migration 0011). Each sample profile gets a real
`auth.users` backing.

Pattern reuse: `createSupabaseAdmin()` + admin API surfacing mirrors
C1's `ensureBootstrapped` recovery slow-path. The stale inline comment
at line 118 ("synthesized UUIDs, no auth.users backing") is removed and
replaced with a comment that documents the new pattern + cites this
spec section.

### 4.3 ensureBootstrapped extension: needs_completion branch

Extend `lib/auth-context.ts` (verify exact location at compose time per
Rule 18) with a 4th status:

```typescript
type BootstrapStatus =
  | { status: "ok" }
  | { status: "recovered"; workspace_id: string }
  | { status: "needs_workspace_setup" }
  | { status: "needs_completion"; workspace_id: string }; // NEW
```

Logic: between the workspace_members existence check and the metadata
stash check (the existing two-branch path from C1), add:

```typescript
if (workspaceMember && !profile.onboarded_at) {
  return {
    status: "needs_completion",
    workspace_id: workspaceMember.workspace_id,
  };
}
```

Caller (`app/(dashboard)/layout.tsx`) handles `needs_completion` by
redirecting to `/onboarding?recovery=needs_completion` with a banner
alert (mirrors the C1 `recovery=needs_setup` pattern at `/signup`).

This branch is defensive; once Q-AUTH-4 lands, no new signups should
reach it. Existence of `needs_completion` rows post-fix indicates either
remediation gap (caught by §4.4 script) or new regression (caught
visibly rather than via infinite-loop).

### 4.4 One-shot remediation script (existing stuck accounts)

> **Note:** original spec composition (2026-05-07) referenced
> `profiles.onboarded_at`; the column actually lives on
> `workspace_members` per `db/schema/workspace-members.ts:16`. Spec
> amended 2026-05-08.

> **Status (2026-05-08):** remediation script DRY-RUN at Group A
> composition surfaced that `ensureBootstrapped`'s `needs_completion`
> live-redirect (§4.3) is sufficient for the 1 real-user case in Lane
> Dev; `--execute` deferred. Test-seed FK-stubs preserved as pgtap
> infrastructure. Remediation pattern (paginated stuck-account +
> classify + dual-mode `--dry-run`/`--execute`) shipped as throwaway
> at `scripts/_a-remediation.ts` and deleted at Group A close;
> referenced in CHANGELOG narrative as a reusable template if future
> incidents surface at scale.

New script: `scripts/auth-arc-remediate-stuck-accounts.ts`.

Probe SQL:

```sql
-- Stuck-account inventory (Group A remediation script target)
SELECT wm.user_id, wm.workspace_id, wm.onboarded_at
FROM workspace_members wm
WHERE wm.onboarded_at IS NULL
  AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = wm.user_id);
```

Output: list of stuck accounts. Per-row manual decision (script gated
behind `--dry-run` flag for safety; spot-check `audit_log` for
last-activity heuristics outside the probe):

- **Recoverable**: real email pattern + recent `audit_log` activity.
  Action: `UPDATE workspace_members SET onboarded_at = NOW() WHERE
  user_id = ? AND workspace_id = ?`.
- **Test detritus**: e2e fixture pattern (`@e2e.lane.test`,
  `c2-vitest-`, `auth-arc-A-vitest-`, etc.) or zero `audit_log`
  activity. Action: `await supabaseAdmin.auth.admin.deleteUser(id)`
  (cascades to profiles + workspace_members via FK).

Audit log entry per remediation: `event_type =
'auth_arc.stuck_account.remediated'`, `event_data = { decision,
user_id, workspace_id, action }`. Run once at Group A ship; archive
script post-run as a parking-lot artifact.

### 4.5 Test surface (unit + integration + e2e)

- **pgtap** (1 file, ~30 assertions): column shape, default,
  nullability, `clear_sample_team_rpc` behavior, FK preservation on
  `is_sample` rows.
- **integration extension** (`test/integration/auth.test.ts`, +1 test
  for `needs_completion`; Test 1 also updated to set onboarded_at):
  `ensureBootstrapped` 4 branches covered against real DB. Per project
  convention (auth-signup.test.ts docstring), this function is
  integration-tested — mocking would tautologize. Spec amended
  2026-05-08 (canon-16 sub-class B catch — original 2026-05-07
  composition referenced `test/auth-context.test.ts` which doesn't
  exist; integration is the canonical venue).
- **e2e** (`e2e/auth-arc-onboarding.spec.ts`, ~3 tests): full signup →
  onboarding flow; recovery via `needs_completion` redirect; sample-team
  round-trip.

Integration test extension covers the 4 `ensureBootstrapped` branches;
pgtap covers migration 0020 + cleanup function. Tests use FK-leaf-first
cleanup discipline (workspace_members → profiles → auth.users via admin
API); mirrors C2/C3 patterns. Note: a dedicated `test/integration/seed-
sample-team.test.ts` was originally specced (2026-05-07) but dropped
2026-05-08 — the seed rewrite is exercised by the existing seed flow +
e2e regression at §4.5 e2e bullet; a dedicated integration test would
tautologize the same way ensureBootstrapped's mocked unit test would
have.

---

## 5. Group C — Forgot-password full build (Findings 5+6)

**Estimate:** ~5-7h. ~280-320 LOC + ~230 LOC tests.

### 5.1 Routes: /forgot-password + /reset-password

Two new App Router routes under `app/(auth)/`:

- `forgot-password/page.tsx`: server component rendering
  `<ForgotPasswordForm />` client component. Form has email input +
  submit. On submit, calls `requestPasswordReset(formData)` action.
  `?sent=1` searchParam renders a confirmation banner above the form
  ("If your account exists, we sent you a reset email.").
- `reset-password/page.tsx`: server component reading
  `?token=...&type=recovery` from `searchParams`. If token absent or
  invalid, render error state with link back to `/forgot-password`.
  Otherwise render `<ResetPasswordForm />` client component with
  new-password input + confirm input. On submit, calls
  `completePasswordReset(formData)` action.

Both pages mirror `/signup` and `/login` styling for visual
consistency. Server-component-then-extract-client-form pattern matches
D5's `/signup` refactor.

### 5.2 Server actions: requestPasswordReset + completePasswordReset

New file: `app/actions/password-reset.ts`. Two server actions, mirror
C-arc patterns:

```typescript
export async function requestPasswordReset(formData: FormData) {
  const email = formData.get("email") as string | null;
  if (!email) return { error: "Email required." };

  // Q-AUTH-3 rate limit (see §5.4)
  const rateLimit = await checkForgotPasswordRateLimitAction();
  if (rateLimit) return rateLimit;

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/reset-password`,
  });

  // Audit log (best-effort; pre-auth, no workspace context)
  console.log("[password_reset.requested]", { email, error: error?.message });

  // Always return success (no user-enumeration leak)
  redirect("/forgot-password?sent=1");
}

export async function completePasswordReset(formData: FormData) {
  const newPassword = formData.get("newPassword") as string | null;
  if (!newPassword) return { error: "New password required." };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) {
    console.error("[completePasswordReset] updateUser failed:", {
      error: error.message,
      timestamp: new Date().toISOString(),
    });
    return { error: "Could not update password. The link may have expired." };
  }

  redirect("/login?recovery=success");
}
```

Both actions follow Lane patterns: rich-payload `console.error` on
failure, redirect on success outside of any wrapping, structured return
shape on error. `requestPasswordReset` returns success regardless of
email existence (no enumeration). The Supabase call is a no-op for
unknown emails by design.

### 5.3 Email templates (Resend, follows E1 pattern)

New template in `lib/email/templates.ts`:
`forgotPasswordEmail({ recipientName, resetLink })`. Uses existing
`layout()` + `button()` helpers. CTA: "Reset your password." Mirrors
`inviteEmail` shape in structure and copy density.

New wrapper in `lib/email/index.ts`:
`sendForgotPasswordEmail({ to, recipientName, resetToken })`. Composes
`resetLink` from `APP_URL + /reset-password?token=...&type=recovery`.
Uses `sendEmail` chokepoint with `templateName: "forgot_password"` for
test capture compatibility.

Note: Supabase Auth's `resetPasswordForEmail` sends its own templated
email by default. Lane's choices: (a) override via Supabase Auth email
templates UI to point at Lane's branded template; (b) disable Supabase
template + send Lane's template directly via `sendEmail`. Group C
locks **(a)** at composition time — keeps Supabase as the email
authority + adds Lane branding via Supabase's template editor. Avoids
divergent send paths.

### 5.4 Rate limit (Q-AUTH-3 per-IP + Resend per-email)

Extend `lib/rate-limit.ts` with a new bucket `_forgotPasswordLimiter`
mirroring E4's `_signupLimiter` shape (sliding window: 5 requests per
1 hour per-IP). Per Q-AUTH-3 lock.

New Server Action checker:
`checkForgotPasswordRateLimitAction()` returning the existing
`ActionRateLimitResult` type (`{ rateLimited, retryAfter, error } |
null`). Pattern reuse from E4.

Resend per-email is defense-in-depth — Resend's API natively
rate-limits per-recipient and surfaces rejection as `error` in the
destructured response (E1 fix-forward pattern). Lane logs but does not
block on Resend rate failures; the IP-level gate is the primary
control.

### 5.5 /login link addition + recovery banner

Edit `app/(auth)/login/page.tsx`:

1. Add "Forgot password?" link below the password input, linking to
   `/forgot-password`.
2. Read `searchParams.recovery` server-side. When `recovery=success`,
   render an informational banner above the login form ("Password
   reset complete. You can sign in with your new password."). Pattern
   mirrors C1's `/signup?recovery=needs_setup` banner.

Edit affects ~15-20 LOC on the page + ~5 LOC for the banner component
extraction (or inline if banner is one-off). Server-component pattern
matches D5's `/signup` refactor; no new client component needed for the
banner.

### 5.6 Test surface

- **vitest unit** (`test/password-reset.test.ts`, ~8 tests): vi.hoisted
  Shape A pattern; `requestPasswordReset` happy path + rate-limit-block
  + invalid-email + Supabase rejection; `completePasswordReset` happy
  path + invalid-token + weak-password + Supabase rejection.
- **integration** (`test/integration/password-reset.test.ts`, ~3
  tests): real Supabase Auth flow against Lane Dev with TEST_PREFIX
  `auth-arc-C-vitest-`; FK-leaf-first cleanup.
- **e2e** (`e2e/auth-arc-recovery.spec.ts`, ~3 tests): /login →
  /forgot-password → email → /reset-password → /login?recovery=success
  full chain. Uses `e2e/helpers/test-fixtures.ts` `waitForEmail` helper
  with `ENABLE_TEST_EMAIL_CAPTURE=1`.

Cumulative ~230 LOC tests.

---

## 6. Group B — Ownership emails (Findings 3+4) — DOWNSCOPED

**Status as of 2026-05-08 Phase 1 diagnostic:** Group B exits the Auth
Arc code-fix critical path.

Phase 1 diagnostic verified action-layer email emission is correct in
dev:

- F3 (sender): subject "You transferred ownership of <workspace>",
  template `ownership_transfer_confirmation`, recipient = old owner.
  Verified via `sent_emails` capture.
- F4 (receiver): subject "You're now the owner of <workspace>",
  template `ownership_transferred`, recipient = new owner.

Original P1/TBD findings were "pending Resend dashboard paste" —
production deliverability concerns, not code-layer concerns. With dev
emission verified, no Auth Arc code change is required for F3 or F4.

**Outstanding (post-F3-deploy):** spot-check production Resend
dashboard after F3 production deploy lands. If production Resend shows
actual delivery failures, scope a separate fix (likely
config/deliverability rather than code). Tracked under pre-customer
hardening, not Auth Arc.

---

## 7. Phase 1 diagnostic plan

### 7.1 Q-AUTH-6 verification — user-flows-spec.md §5.6 idempotent dup-signup recovery — VERIFIED 2026-05-08

**Outcome:** §5.6 self-healing path verified empirically. /signup
submission with already-registered email returned graceful BLOCK + 303
Server Action response within 3033ms; visible error verbatim "An
account with this email already exists. Sign in"; post-submit URL
stayed at `/signup` (no problematic redirect); original account sign-in
succeeded post-test. **Lock holds: no Auth Arc code change.**

Test plan + pass/fail criteria documented at original composition
(2026-05-07); preserved in git history at commit `07ec9bf`.

### 7.2 F3 sender email observation (Resend dashboard) — VERIFIED 2026-05-08

**Outcome:** action-layer emission correct. Dev `sent_emails` capture
confirmed: subject "You transferred ownership of <workspace>",
`template_name = ownership_transfer_confirmation`, recipient = old
owner. Body HTML rendered as expected (Lane branded dark-theme
template). **Lock at action-layer: no Auth Arc code change.**
Production Resend deliverability spot-check deferred to post-F3-deploy
hardening (see §6 Outstanding).

Test plan documented at original composition (2026-05-07); preserved
in git history at commit `07ec9bf`.

### 7.3 F4 receiver email observation — VERIFIED 2026-05-08

**Outcome:** action-layer emission correct. Dev `sent_emails` capture
confirmed: subject "You're now the owner of <workspace>",
`template_name = ownership_transferred`, recipient = new owner. Both
F3 and F4 fired from a single transfer event ~292ms apart. **Lock at
action-layer: no Auth Arc code change.** Production Resend
deliverability spot-check deferred to post-F3-deploy hardening (see §6
Outstanding).

Test plan documented at original composition (2026-05-07); preserved
in git history at commit `07ec9bf`.

### 7.4 Diagnostic outputs

Each diagnostic produces:

- **Q-AUTH-6**: pass → spec §3 Q-AUTH-6 narrative annotated "verified
  working at Phase 1, no change required." Fail → scope addition + new
  Q-AUTH-9+ lock + Group A scope expansion.
- **F3 + F4**: cause classification → Group B fix scope locked →
  composition session unblocked.

All outputs land in CHANGELOG entry for the Phase 1 diagnostic session,
gated behind a STOP for human review before Group A composition begins.

---

## 8. Test surface (cumulative)

| Group | pgtap | vitest unit | integration | e2e | LOC |
|---|---|---|---|---|---|
| A | 1 file (~30 assertions) | ~5 tests | ~3 tests | ~3 tests | ~80 |
| C | — | ~8 tests | ~3 tests | ~3 tests | ~230 |
| B | DOWNSCOPED (exits Auth Arc scope post-Phase-1 diagnostic 2026-05-08) | — | — | — | 0 |
| **Total** | **1 file** | **~13 tests** | **~6 tests** | **~6 tests** | **~310 LOC** |

All test additions follow Lane conventions:

- pgtap: `test/sql/test_*.sql` mirroring 0011/0017/0018/0019 shapes.
- vitest unit: `test/*.test.ts` with vi.hoisted Shape A pattern.
- integration: `test/integration/*.test.ts` with TEST_PREFIX +
  FK-leaf-first cleanup discipline.
- e2e: `e2e/*.spec.ts` with `e2e/helpers/test-fixtures.ts` fixtures +
  `@e2e.lane.test` domain.

Coverage projection per Group C composition: branches floor expected
to grow ~+0.5% (mirrors E2's gate-floor growth pattern); statements +
lines proportional. CI quality gate inventory per canon-17 sub-bullet
applies at each Group ship.

---

## 9. Out of scope

Per Q-AUTH-8. Each item briefly rationaled to anchor against future
scope creep:

- **SSO** — would require enterprise tier + provider matrix (Google
  Workspace, Okta, Azure AD); separate spec arc post-launch.
- **2FA** — useful but not blocking pre-launch; user opt-in mechanism +
  recovery codes is its own design surface.
- **Social login** (Google / Apple / GitHub) — competes with Q-AUTH-7
  email verification design; pick one direction post-launch.
- **Account deletion** — has GDPR + audit_log retention + cross-table
  CASCADE ramifications; full spec deferred.
- **Profile editing** — `/settings/profile` exists from D3 but doesn't
  allow email change; full spec for email change is separate (interacts
  with Philosophy A's "one email = one user").
- **Email verification toggle** — Q-AUTH-7 keeps verification optional;
  toggling becomes a feature flag + UI surface; defer.

If a Group A/B/C composition surfaces work in any of these areas, halt
+ raise as new Q-AUTH-9+ before extending scope.

---

## 10. Cross-references

- `user-flows-spec.md` §5 (self-signup, incl. §5.6 idempotent
  self-healing) — Auth Arc Group A extends; §5.6 = Q-AUTH-6
  verification target
- `user-flows-spec.md` §6-§8 (invite creation + acceptance) — no Auth
  Arc impact
- `user-flows-spec.md` §9.7 (ownership transfer — notification to new
  owner) — verified at Phase 1 diagnostic 2026-05-08; Group B
  downscoped, no Auth Arc fix required
- `user-flows-spec.md` §10-§11 (leave + remove) — out of Auth Arc scope
  per Q-AUTH-8
- `user-flows-spec.md` §12.1 (dup signup edge case) — Q-AUTH-6 context
  cross-reference
- `user-flows-spec.md` §13 (error states + messaging) — Auth Arc adds
  forgot-password copy
- `user-flows-spec.md` §14 (test matrix) — Auth Arc adds entries across
  Groups A/C/B
- `WORKING-RULES.md` Rule 18 — applies at every Group ship composition
  (architecture-sensitive surface)
- `WORKING-RULES.md` canon-16 sub-class B — Q-AUTH-6 lock IS a
  verify-before-lock application against §5.6

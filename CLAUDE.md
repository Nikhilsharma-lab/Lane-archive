# Lane — Technical & Product Reference

**Status:** Pre-launch, live GTM
**Current Sprint:** Week 7.5 User Flow Foundation — Phase B complete (migrations 0011-0015), Phase C COMPLETE, Phase D + D-Playwright FULLY COMPLETE, Phase E 100% COMPLETE, F1 SUBSTANTIVE ARC SHIPPED, F2 EXTENDED IN PROGRESS (extended scope: 2 P1 fixes shipped + Tier 1 CI hotfix + Tier 2 audit_log RLS policy + Tier 3 surfaced + RLS Audit Arc planned). **AUTH ARC FULLY SHIPPED 2026-05-12** — all code-fix scope closed across Groups A (2026-05-08; F1+F2) + B (exited critical path 2026-05-08; F3+F4 verified correct at action-layer) + C (2026-05-12; F5+F6). Group C closes Findings 5+6 via Q-AUTH-9 Path B (Lane sends recovery email via Resend; `admin.generateLink` produces action_link without sending) + Q-AUTH-10 server-side session pre-validation at `/reset-password` + Path Q implicit-flow compat shim at `/login` (defensive against Lane Dev's backend `flow_type=implicit` configuration that SDK `flowType: 'pkce'` cannot override; Path P Management API project-level migration parked under pre-customer hardening) + explicit `signOut` before `/login?recovery=success` redirect (prevents recovery-session bleed into middleware). 29/29 e2e green; 8 + 4 unit + 3 integration tests added. 5 canon-16 sub-class A catches across Group C PART 1 composition (PKCE/exchange architectural gap; matcher mismatch; TEST_PREFIX case-sensitivity; implicit-flow SDK-vs-project-level scope; recovery-session-bleed) — **firm empirical case for spec-recon-must-include-runtime-behavior codification candidate at next discipline canon review**. **Manual QA Checks 4-14 resumption unblocked next** (~40-45 min); then F2 docs amendment → F3 production deploy + F4 smoke + F5 ROADMAP close + Week 8 GTM. **Discipline canon stays at 18** (Rule 18 codified at 3d76e6c session-start 2026-05-08; no new codifications in Group A or Group C; spec-composition-recon candidate tracked for next canon review with firm empirical case post-Group-C).
**Last Updated:** May 12, 2026 — **Auth Arc Group C SHIPPED** (F5+F6 closed; full forgot-password flow + Path Q implicit-flow compat shim). Single substantive commit closing Group C; 17 files (8 modified + 9 new). Backend infra: `lib/rate-limit.ts` extended with `_forgotPasswordLimiter` (5/h/IP, `lane:forgot-password` prefix per Q-AUTH-3) + `checkForgotPasswordRateLimitAction()`; `lib/email/templates.ts` `forgotPasswordEmail()` template; `lib/email/index.ts` `sendForgotPasswordEmail()` wrapper through sendEmail chokepoint; `app/actions/password-reset.ts` NEW with `requestPasswordReset` (Q-AUTH-9 Path B: `admin.generateLink({type:'recovery'})` without sending → composed Lane-branded email → sendForgotPasswordEmail → always-redirect `/forgot-password?sent=1` for enumeration protection) + `completePasswordReset` (validates → `supabase.auth.updateUser({password})` → **explicit `await supabase.auth.signOut()`** before redirect → `/login?recovery=success`). UI: `/forgot-password` (server + client) + `/reset-password` (server-component pre-validation per Q-AUTH-10 via `supabase.auth.getUser()` + client form); `/login` extended with recovery banner + forgot-password link + `<HashCallbackHandler />` mount. Path Q (defensive code-only implicit-flow shim): `hash-callback-handler.ts` pure function (DI'd setSession + navigate; portable + testable; reads `window.location.hash` for `#access_token=...&type=recovery` + setSession + router.replace `/reset-password`) + `HashCallbackHandler.tsx` React wrapper. Tests: 8 unit (`test/password-reset.test.ts` vi.hoisted Shape A) + 4 unit (`test/hash-callback-handler.test.ts` pure-function tests across all branches a+b+c+d) + 3 integration (`test/integration/password-reset.test.ts` real Lane Dev; TEST_PREFIX `auth-arc-c-vitest-` lowercase per Supabase normalization) + 3 e2e (`e2e/auth-arc-recovery.spec.ts` happy chain + invalid-token + weak-password). SDK hardening: `lib/supabase/{admin,client,server}.ts` added explicit `flowType: 'pkce'` (forward-compat for Path P landing; no-op runtime today). `app/auth/callback/route.ts` added `type === "recovery"` routing to `/reset-password`. **5 canon-16 sub-class A catches across PART 1 composition** (PKCE/exchange architectural gap caught at Step 4 — initial composition's `redirectTo` pointed at `/reset-password` directly; PKCE flow requires `/auth/callback` exchange step first to establish Lane-domain cookies via @supabase/ssr; unit test matcher mismatch — `expect.stringContaining("action_link")` checking literal string vs response key name; TEST_PREFIX case-sensitivity — Supabase lowercases email local-part; Lane Dev implicit-flow project-level setting — `flowType: 'pkce'` SDK setting cannot override backend `flow_type=implicit` project-level config; recovery session bleed — without explicit signOut, recovery cookie persists into /login redirect, Lane middleware bounces still-authenticated user to /signup?recovery=needs_setup). **Firm empirical case for spec-recon-must-include-runtime-behavior codification candidate (5 catches in single arc; pattern stable)** — mandatory codification at next discipline canon review per existing 4-candidate pending queue convention. **Working Rule 1 (Recon-finding-of-already-shipped-infrastructure) — 15th post-codification application**: Group C PART 0 inventoried E1+C-arc email-template + rate-limit + server-action + integration-test infrastructure; Group C scope reduced from "from-scratch /forgot-password + /reset-password build" estimate to "extend existing patterns + close 2 spec gaps + add Path Q shim." ~5-7h estimate held; actual ~6h including Path Q. **Rule 18 — 2nd post-codification application**: `git log HEAD..origin/main` returned empty at Group C PART 0 (no collaborator commits since Group A); composition proceeded without rebase. Rule fired correctly at quiet moment — value is "no action needed" verification, not just collision resolution. **Discipline canon stays at 18** — no new codifications; canon-16 sub-class A empirical case strengthened in-place with 5 PART 1 instances; Rule 1 + Rule 18 empirical cases strengthened in-place with Group C application narratives. **CVE Wave 1 + Wave 2 patched earlier this session** (`45202c9` + `8c312ad`): 12 transitive dev-only CVEs (fast-uri + hono chain) + 12 Next.js framework CVEs (patch bump 15.5.15 → 15.5.18). `npm audit fix` clean both waves. Active parking-lot count 176 → 183 (+7 / -0 per ROADMAP authoritative): Path P Management API migration; spec-recon-must-include-runtime-behavior firm codification candidate; Path Q implicit-flow compat shim durable test surface; throwaway _-prefix script cleanup codification trigger reached; verifier-prose-as-durable-artifact codification candidate 4th-instance; path-list verification before multi-file composition codification candidate 5 catches; Group C ship narrative documents 18th-instance candidate pattern strength. 55th run of pre-push CI status check discipline (Step 8 pre-commit verification; push-on-green expected; e2e + unit + integration all verified locally). With this ship, **all Auth Arc code-fix scope is closed** (Group A 2026-05-08 + Group B exited critical path 2026-05-08 + Group C 2026-05-12). **Manual QA Checks 4-14 resumption unblocked next** (~40-45 min); previous blockers (F1+F2 chained on Q-AUTH-4/5 via Group A; F5+F6 via Group C) all closed. Then F2 docs amendment → F3 production deploy + F4 smoke + F5 ROADMAP close + Week 8 GTM. **Prior May 8 narrative preserved below for archaeology — that framing of "Group C unblocked next" is superseded by today's Group C ship.** Original May 8: **Auth Arc Group A SHIPPED** (F1+F2 closed; single commit combining Steps 2-8 + 10 + doc sync; Steps 9 + 12 deferred/collapsed). Migration 0020 cleanup_sample_profiles RPC + admin.createUser seed rewrite + ensureBootstrapped `needs_completion` branch + e2e regression spec. 5 commits this 2026-05-08 session: `3d76e6c` canon counter resync (10→17) + Rule 18 codification; `07ec9bf` Auth Arc spec composition (NEW 612 lines); `c155155` .env.local incident bullet (Supavisor pooler rotation wall); `c94fb19` Auth Arc spec amendments (Phase 1 diagnostic locks: Q-AUTH-6 + F3 + F4 verified; Group B downscope); this Group A commit. **Discipline canon 18** (Rule 18 codified at 3d76e6c). **Spec composition canon-16 sub-class B catches × 5 across Group A**: (1) §4.4 onboarded_at on workspace_members not profiles; (2) §4.1 column-already-at-0010; (3) §4.5 wrong test file pointer (integration not unit per project convention); (4) e2e helper contract impact (createTestWorkspace default would break 6+ D-arc specs); (5) Step 11 prompt path drift (CHANGELOG at repo root; multiple file paths). Pattern stable enough to graduate "spec composition recon" from soft candidate to mandatory codification at next discipline canon review. Active parking-lot count 164 → 174 (+10 / -0 per ROADMAP authoritative). 52nd run of pre-push CI status check discipline (Sub-Step A pre-commit verification; no push yet per HARD GUARD). **Prior May 6 narrative preserved below for archaeology — that framing of "Tier 2 SHIPPED + Tier 3 surfaced + RLS Audit Arc planned" is preserved; this commit's Auth Arc Group A ship is downstream of Tier 4 resolution at 2026-05-07.** Original May 6: 2 commits this session: Tier 2 reconciliation (`d44e6ca` migration 0017 audit_log INSERT policy + COMMENT correction superseding PR #96; Path B rebase + renumber 0016 → 0017 + COMMENT amendment; 4 files +5475/-1) + this docs commit. **Tier 2 closed on original scope** — audit_log RLS gap from PR #94 CLOSED; pgtap 7/7 file suites green; e2e d1 happy-invite + d4 Path A FULL + d5 State A all PASS post-Tier-2; previously-failing `[invite.created] audit_log insert failed` × 3 from CI red on `9049e72` resolved. **Tier 3 OPEN**: 4 e2e tests fail (d1-members happy-remove, d2-ownership submit-redirect + audit-event-recorded, d3-leave-workspace member→signup) on hypothesized migration 0005-era profiles UPDATE policy enum mismatch — uses functional `current_app_role() = 'admin'` but Lane convention codified post-0005 uses structural `workspace_members.role` for admin discipline; test fixtures use functional 'lead' for owners; UPDATE policy on profiles rejects admin-on-target updates; transaction poisoned; action fails silently; no UI update. d3 owner-blocked test (read-only path) passes confirming Tier 2 audit_log fix worked; only mutation-path tests fail. **Path 3 lock**: NOT another tier-by-tier hotfix; substantive multi-session **RLS Policy Audit Arc** with planning session (~1-2h) producing `docs/rls-audit-arc-spec.md` + policy inventory + approach lock; total arc estimated 4-8h across 2-3 sessions. Auth Arc Q-AUTH-4/5/6 lock decisions + Auth Arc spec + Auth Arc fixes are now DOWNSTREAM of RLS Audit Arc work because Auth Arc touches profiles + workspace_members + organizations heavily; running it before RLS audit reconciliation would compound the issue. **Working Rule 1 — 14th post-codification application**: Tier 2 reconciliation surfaced the rule at 3 grain sizes simultaneously (helper reuse: re-used `is_current_org_member` + `current_app_user_id` SECURITY DEFINER from migration 0005; verification-surface inventory: existing e2e suite covers Q-T2-3 surface so no new test code; doc-surface inventory: existing `DOCS BIG/docs/rls-audit.md` reusable as RLS Audit Arc starting point with status refresh). **Canon-16 sub-class B — 9th + 10th + 11th instances**: 9th = auth.uid() vs current_app_user_id() helper-choice catch at compose time (Supabase convention vs Lane runtime GUC; would have rejected every non-NULL actor_user_id INSERT); 10th = pgtap scenario (c) invariant assumption corrected (workspace_members vs profile.org_id source-of-truth for membership; consistency with 4+ existing migration 0005 policies preserved); 11th = PR #96 COMMENT ON TABLE audit_log durable-database-state documentation drift (compose-time-true at migration 0011, became false after F1 emissions + PR #94 role-swap activation; Tier 2's COMMENT correction supersedes it). Canon-16 surface widened from "code as source-of-truth" to "all durable artifacts as source-of-truth interfaces" — including durable database-side documentation (COMMENT ON TABLE/COLUMN/FUNCTION) that future readers and tools (psql \d+, Supabase Studio, Drizzle introspection) treat as authoritative. Empirical case at 17 instances total. **Mid-session collaborator-PR collision — 3rd documented instance with most consequential collision yet (codification trigger reached)**. 1st: April 19 pre-A1 5-PR reconciliation. 2nd: PR #94 downstream impact requiring Tier 2. 3rd: PR #96 collision with this session's draft migration 0016 (different SQL filenames; same `_journal.json idx=16` slot; semantically opposed COMMENT vs POLICY architectural choices). Pattern: Claude Code sessions across team members compose against context windows that don't include each other's recent work; whoever pushes first sets architecture; whoever pushes second has to reconcile. Architecture-sensitive surfaces (migrations, RLS policies, schema, durable in-database state) are particularly affected. Possible WORKING-RULES addition at next discipline canon review: "pre-composition recon must include `git fetch + git log origin/main` to surface recent collaborator commits on architecture-sensitive surfaces." **Discipline canon stays at 17** — no new codifications; canon-16 (Verify runtime behavior at recon time) empirical case strengthened in-place with 9th + 10th + 11th instances narrative + surface widening to durable-state documentation; Working Rule 1 (Recon-finding) empirical case strengthened in-place with 14th post-codification application narrative across 3 grain sizes. Active parking-lot count 160 → 167 (+7 / -0): F2 EXTENDED Tier 2 ship + Tier 3 surface narrative; RLS Audit Arc planning needed; mid-session collab-PR collision 3rd instance + codification candidate; canon-16 9th + 10th + 11th instances narrative; PR #96 COMMENT supersession; rls-audit.md status-refresh need; CI red on Tier 3 surface at session close. 47th run of pre-push CI status check discipline (push-to-fix-red-CI variant continues; honest framing — F-arc CI baseline still not restored). 4 commits this session: 2 substantive (Tier 2 push at `d44e6ca` + this docs commit). Original F2 EXTENDED narrative (May 5) preserved below for archaeology — that framing of "Tier 1 hotfix + 2 P1 fixes + Auth Arc planning" is now extended by the Tier 2 + Tier 3 + RLS Audit Arc framing captured in this entry.

**Original (May 5) narrative preserved below — superseded by May 6 narrative above:** F2 EXTENDED interim docs commit (Tier 1 CI hotfix + 2 P1 fixes from manual QA + Auth Arc planning session, 5 of 8 locks; 3 deferred to fresh session). 4 commits this session: Fix 2 (`2c69af9` Resend response destructure to surface API rejections) + Fix 3 (`3e25553` duplicate-pending-invite pre-check to avoid transaction-poison 500) + Tier 1 hotfix (`06485d0` Node 20 → 22 across all GitHub workflows; transient external runner-pool exhaustion blocking clean CI verification at session close — re-verify next session) + this docs commit. **F2 manual QA execution surfaced 8 findings**: Fix 2 + Fix 3 closed within F2; **6 additional findings consolidated into Auth Arc** multi-session structured arc. **Auth Arc planning session conducted** — code-read confirmed 4 of 6 root causes without user-paste needed. Findings 1+2 P0 chained: seed-sample-team.ts:121 violates `profiles.id → auth.users(id)` FK from migration 0011 (inline comment "synthesized UUIDs, no auth.users backing" was source-of-truth at compose time but became false after migration); seed crash prevents `markOnboardingComplete`; `onboarded_at` stays NULL; next login redirects to onboarding; infinite loop. Findings 5+6 P1: forgot-password full build needed (no /forgot-password, /reset-password routes exist; /login has no recovery link). Findings 3+4: pending Resend dashboard paste at Auth Arc Phase 1 diagnostic. **Group structure locked**: A (onboarding bootstrap, ~3-4h) → C (forgot-password full build, ~5-7h) → B (ownership emails, ~1-2h); total ~9-13h across 2-3 sessions. **5 of 8 Q-AUTH locks**: Q-AUTH-1 stay Supabase; Q-AUTH-2 standard email + token recovery; Q-AUTH-3 per-IP + Resend per-email rate limit; Q-AUTH-7 email verification stays optional; Q-AUTH-8 scope = Findings 1-6 + login UX + recovery + onboarding bootstrap; out-of-scope SSO/2FA/social/deletion/profile-editing. **3 deferred** (Path Y): Q-AUTH-4 sample-team FK strategy (3 architectural options); Q-AUTH-5 Finding 2 resolution mechanism; Q-AUTH-6 §5.6 verification. **Working Rule 1 — 13th post-codification application**: auth surface inventory revealed substantial already-shipped infrastructure (5 routes, 3 server actions, 5 lib utilities, 3 RPCs); Auth Arc scope reduced from "multi-week build" to "~9-13h fix arc" specifically because most plumbing already exists. **Canon-16 sub-class B — 6th + 7th instances**: F2 manual QA's Findings 1+2 added; particularly notable case at seed-sample-team.ts where the inline COMMENT was source-of-truth at compose time but became false after migration 0011 added FK; canon-16 operates at exactly this interface. 7 instances total of composition-draft-vs-production-reality drift; canon-16 expansion validated by empirical case. **Discipline canon stays at 17** — no new codifications; in-place strengthening only. Active parking-lot count 151 → 160 (+9 / -0): Q-AUTH-4/5/6 deferrals + Tier 1 CI status PENDING + Auth Arc 6 findings status + Manual QA execution state (2/14 verified; 11/14 blocked by Auth Arc Group A) + deferral-chain operational pattern (2nd definitive + 3rd forming) + composition-draft-vs-production-reality drift class (7 instances) + Working Rule 1 13th application. **F-arc continuation**: F1 closed at `0e3ec45`; F2 EXTENDED scope shipped Fix 2 + Fix 3 + Tier 1 hotfix + Auth Arc planning artifacts; final F2 docs amendment blocked on Auth Arc Group A shipping; Manual QA resumption blocked on Group A; F3 PART 0 hard-gated on Manual QA per Q-F2-7. **Spec authorship of `docs/auth-arc-spec.md` deferred to fresh-attention session per Path Y** (substantive decisions captured to docs while context fresh; spec composition deserves fresh attention not late-session lean-locks). 42nd run of pre-push CI status check discipline; status pending at session close (NOT push-on-red because no code change in this docs commit). Original F2 close narrative (May 4) preserved below for archaeology — that framing of "0 P0/P1 from F1 introspection; docs-only" is now superseded by the F2 EXTENDED narrative (manual QA execution surfaced 2 P1 fixes + 6 findings into Auth Arc). The May 4 close was structurally premature; F2 EXTENDED captures what actually happened. **8 Q-F2 locks** (Q-F2-1 human-driven manual QA; Q-F2-2 defer Dependabot PR #93 to triage; Q-F2-3 defer cron emails to F3; Q-F2-4 visual polish at parking-lot; Q-F2-5 defer manual QA to pre-F3; Q-F2-6 F2 docs sync triggers regardless; **Q-F2-7 F3 PART 0 hard-gates on manual QA completion**; **Q-F2-8 manual QA produces small docs commit at completion**). **Working Rule 1's 12th post-codification application** — F2 PART 0 inventoried QA-execution infrastructure (Lane Dev Supabase, Resend dev mode, ENABLE_TEST_EMAIL_CAPTURE wired, weekly-digest cron `0 9 * * 5`, CI runtime stable, zero Playwright retries across all F1 batches). Pattern continues across 12 applications consistent at operational-expectation level. **Canon-16 (Verify runtime behavior at recon time) — 2nd preventive case** at F2 PART 0 Step 4a (G14 sign-out flow could have been 4th behavior-drift instance but pre-flight component-header read confirmed deliberate UX; pattern is "drift didn't manifest because the rule was applied at recon" — distinct from "drift manifested then fix-forward absorbed"). 2 preventive cases recorded (F1 d5-batch dual-tier validation; F2 G14 sign-out flow). 36 runs of pre-push CI status check discipline (clean push-on-green at every F1 batch + this F2 docs sync). Active parking-lot count 148 → 151 (+3 / -0): F2 manual QA pending pre-F3 execution + deferral-chain operational pattern 1st instance + Dependabot PR #93 dep-bump failures defer to triage. **Discipline canon stays at 17** — no new codifications; Working Rule 1 + canon-16 got empirical-case strengthening in-place. F2 effort came in at ~1h actual (PART 0 + docs sync; no fixes needed; estimate was right-sized given empirical empty fix scope). **F-arc status**: F1 closed; F2 closed at 0 fixes; **Manual QA execution pending pre-F3** (Q-F1-3 hybrid; ~40-45 min); F3 PART 0 hard-gated on manual QA completion. Original F1 narrative preserved below for archaeology — 4 commits f5c4588 d1-batch (4 files +210/-7: G4 invite email + G6-A invite.created emission + G6 audit + G9 member-removed email + G11 admin_remove.succeeded audit + G13 self_remove.succeeded audit + G15 invite-create blank-email validation), 6a173a5 d4-batch (2 files +169/-2: G7 §7.2 FULL submit + G7-A invite.accept.succeeded emission + G8 audit + G14 sign-out + post-render verification), abb6c56 d5-batch (1 file +106: State D G1 workspace-name + State E G2 weak-password), 0e3ec45 F1 docs sync (canon-16 rule expansion + Working Rule 1's 8th-11th + canon-17 sub-bullet's 2nd-4th post-codification applications). 4 commits: `f5c4588` d1-batch (4 files +210/-7: G4 invite email + G6-A invite.created emission + G6 audit + G9 member-removed email + G11 admin_remove.succeeded audit + G13 self_remove.succeeded audit + G15 invite-create blank-email validation), `6a173a5` d4-batch (2 files +169/-2: G7 §7.2 FULL submit + G7-A invite.accept.succeeded emission + G8 audit + G14 sign-out + post-render verification), `abb6c56` d5-batch (1 file +106: State D G1 workspace-name + State E G2 weak-password) + this docs commit. **Working Rule 1's 8th-11th post-codification applications across F1** — including 9th application's recursive use at PART 0 addendum (rule applied to its own coverage matrix output; the recursive application is the rule's own validation: when the inventory itself is a hypothesis, re-recon with depth tests it). **CI quality gate dimension's 2nd-4th post-codification applications** — narrative shifts from E-arc growth pattern to F1 hold-at-projection pattern; branches margin held flat at +2.22% across all 3 F1 substantive batches (e2e-only changes don't move unit-test-driven coverage measurements; rule's value extends from "drives growth" to "drives accurate projection of growth or hold under specific arc scope shape"). **2 in-batch implementation closures** (G6-A invite.created + G7-A invite.accept.succeeded audit emissions) per D5 fix-forward precedent; boundary refinement codified empirically: "size-small AND design-clear" warrants fold-in; "design-required" (G16's page-vs-action emission architectural choice) warrants defer. **CANON-16 RULE EXPANSION**: heading rewritten "Print runtime types..." → "Verify runtime behavior at recon time before composing against assumptions"; body restructured into "(A) Runtime type drift" + "(B) Production behavior drift" sections; 6 instances combined empirical case (4 type-drift + 2 behavior-drift, with 1 type/behavior overlap on D4 redirect). 217 unit + 24 e2e green across all F1 batches; 0 unit test additions (e2e-only after the 2 implementation closures). **Discipline canon stays at 17** — canon-16 expansion is in-place strengthening, not new sub-bullet (Option A successful). Active parking-lot count 140 → 148 (+8 / -0): G3+G5+G12 path-b-trim deferrals + G16 architectural deferral + §6.6 invalid-role test deferral + audit_log cleanup helper extension candidate + Supabase admin API transient flake 1st instance + coverage-depth-drift class 2 instances (G6 + G7+G8+G16; codification candidate at 3rd-instance trigger). 35 runs of pre-push CI status check discipline (clean push-on-green at every F1 batch). **Branches margin growth narrative across all 5 arcs (E1 → F1 close)**: E1 +0.37% → E2 +0.53% → E3 +0.78% → E4 +2.15% → F1 d1 +2.22% → F1 d4 +2.22% → F1 d5 +2.22% (cumulative +1.85%; resolution criterion >+3% buffer approaches but doesn't yet close). **Spec drift NONE for F1** — all event_type strings + eventData shapes match documented C2/C3/C4 single-event-per-call drift policy. **F1 manual residual QA pending** (~30-45 min real-email-render + visual polish per Q-F1-3 hybrid lock; can roll into F2). **F2 unblocked next.**

> Business context, pricing, GTM, and founder details are in CLAUDE.local.md (gitignored).
> For a chronological record of what shipped and when, see CHANGELOG.md.

---

## Spec files — read these first

Before touching navigation, sidebar, onboarding, empty states, or request intake, read the relevant spec file. If a spec and a prompt disagree, the spec wins. If a spec and this CLAUDE.md disagree on vocabulary, CLAUDE.md wins — the specs are aligned to it.

- **`docs/nav-spec.md`** — left navigation architecture, three-zone sidebar, role-aware ordering, badge hierarchy, empty/overflow states, workspace switcher, keyboard navigation, guest flow, team creation
- **`docs/onboarding-spec.md`** — three-persona onboarding (Design Head / Designer / PM), intake check UI that aligns to Part 2 Stage 1, progressive disclosure moments, sample team flow, weekly digest introduction

### Vocabulary lock (applies to all UI, copy, labels, empty states)

These terms are canonical and must not be renamed or substituted:
- **Request** — the primary unit of design work (never "Stream," "Ticket," "Issue," "Task")
- **Predesign / Design / Build / Track** — the four phases (Part 1)
- **Sense / Frame / Diverge / Converge / Prove** — the five design stages (Part 3)
- **Intake** — the sidebar item and stage name (never "Intake queue")
- **Prove** — the three-sign-off gate (never "Sign-off," "Validation gate")
- **Commitments** — cycle-committed work (never "Betting table," "Bet cycle")
- **Ideas** — the upstream pool (never "Idea board")
- **Reflection** — the designer's own written thinking (never "Status update"). *Feature deferred to post-v1 per April 15 S1 outcome; vocabulary preserved for future reconsideration.*
- **weekly digest** — the Friday AI summary

### Sidebar non-negotiables

The left sidebar must never contain items with these labels:
- Projects, Streams, Cycles (as top-level), Requests (as top-level), Issues, Tickets, Tasks
- Team (as top-level), Insights or Radar (unless user role is owner/admin)
- "Sign-off," "Validation gate," "Betting table," "Bet cycle"
- Any item containing "bet," "betting," "stream," or "queue" (as suffix)

See `nav-spec.md` section 13 for the full forbidden list.

### Onboarding non-negotiables

- **No tour libraries.** Intro.js, Shepherd, Driver.js, and equivalents are banned.
- **Inline empty states only.** Teach concepts at the moment the user encounters them, not in sequential tours.
- **Teach one concept in the first 60 seconds:** Requests moving through the four phases. Do not explain Prove, Commitments, Ideas, or the five design stages until the user reaches them naturally.
- **Intake check aligns to Part 2 Stage 1.** The classifier returns `problem_framed | solution_specific | hybrid`. Do not invent new classification values.

---
## CRITICAL BUILD RULES

### NEVER Build These (Anti-Surveillance Principles)

These are hard constraints. No exceptions, no "admin toggle," no "optional feature."

```
❌ NEVER: Individual utilization percentages visible to leads
❌ NEVER: "Last active" or "last seen" timestamps anywhere
❌ NEVER: Individual activity feeds visible to anyone except the individual
❌ NEVER: Per-designer speed comparisons or velocity rankings
❌ NEVER: Time-per-task tracking or timers
❌ NEVER: Mouse/click/Figma activity frequency tracking
❌ NEVER: Automatic escalation of designer silence to leads
❌ NEVER: "Overdue" labels on design work
❌ NEVER: Leaderboards ranking individual designers
❌ NEVER: Notifications to leads when a designer hasn't posted a reflection
```

### ALWAYS Build These

```
✅ ALWAYS: AI nudges go to the designer PRIVATELY first
✅ ALWAYS: Leads see TEAM health signals, not individual surveillance
✅ ALWAYS: Designers set their own capacity preferences
✅ ALWAYS: Reflections are the designer's own words, not forced status updates
✅ ALWAYS: Every AI recommendation includes reasoning (no black boxes)
✅ ALWAYS: Every AI suggestion is override-able by humans
✅ ALWAYS: The intake gate blocks solution-specific requests
✅ ALWAYS: Impact is measured at the PM level, not the designer level
```

---

## Part 1: THE 4-PHASE MODEL

```
PHASE 1: PREDESIGN      (PM + Org)       → Decide WHAT to work on
PHASE 2: DESIGN         (Designers)      → Explore and solve the problem
PHASE 3: BUILD          (Developers)     → Build and ship
PHASE 4: IMPACT         (PMs)            → Measure what happened
```

### Detailed Stage Flow

```
INTAKE GATE → CONTEXT → SHAPE → BET → [SENSE → FRAME → DIVERGE → CONVERGE → PROVE] → BUILD → IMPACT
                                        └───────── Design Phase (non-linear) ─────────┘
```

---

## Part 2: PHASE 1 — PREDESIGN (PM + Org)

### Stage 1: INTAKE GATE

**The single most important feature:** Requests MUST be problem-framed. Solution-specific requests are blocked.

**AI Classification Logic:**

```
INPUT: PM's request text

CLASSIFY AS:
  "problem_framed"     → passes gate, proceeds to triage
  "solution_specific"  → BLOCKED, PM sees reframe prompt
  "hybrid"             → AI extracts problem, flags solution, PM reframes

SIGNALS FOR "solution_specific":
  - Contains UI element names without problem context ("add a button", "change the color")
  - Describes implementation ("make it like Stripe", "add a sidebar")
  - No user problem or business metric mentioned
  - Starts with "Can we..." + UI change

SIGNALS FOR "problem_framed":
  - Describes user behavior or business gap
  - References data, metrics, or research
  - Asks "why" something is happening
  - Identifies a pain point without prescribing a solution

SIGNALS FOR "hybrid":
  - Contains both a problem AND a proposed solution
  - AI extracts the problem portion, flags the solution portion
```

**When blocked, show:**
```
"This looks like a solution, not a problem. Lane works best when
designers understand the WHY before the WHAT."

Problem detected: [AI's extraction]
Your proposed solution: [what they wrote]

[Accept AI rewrite] [Edit myself] [Submit anyway with justification]
```

**After passing gate, AI generates:**
- Priority (P0-P3) with reasoning
- Complexity (S/M/L/XL) with reasoning
- Type (New feature / Iteration / Bug fix / Research needed)
- Duplicate check (semantic search)
- Assignment recommendation (capacity + skills + context-switching)
- Request quality score

### Stage 2: CONTEXT

Living document attached to request:
- User research, analytics, past decisions (AI auto-links)
- Competitor data, technical constraints, stakeholder requirements
- AI generates structured design brief

### Stage 3: SHAPE

Define direction without final UI:
- Solution direction (rough), constraints, risks, appetite, open questions
- Non-linear — can loop back to Context
- AI calibrates appetite against historical data

### Stage 4: BET

Design Head decides per cycle:
- **Bet** → moves to Design Phase
- **Kill** → archived with reason
- **Defer** → auto-resurfaced by AI after N cycles

### IDEA BOARD (Parallel)

- Anyone submits ideas, org votes anonymously
- 1-week voting period
- Top ideas → AI + Design Head validate → auto-create request if approved

---

## Part 3: PHASE 2 — DESIGN (5 Scientific Stages)

**These stages are non-linear. Designers move between them freely.**
**No due dates. Appetites (time budgets) apply to the entire phase, not individual stages.**
**When Reflections ship, progress will be captured through them, not status updates.** *(Reflections deferred to post-v1 per April 15 S1 outcome.)*

### Stage 2a: SENSE

**Purpose:** Deep understanding before proposing anything.

**Designer produces:** Sensing Summary — insights, reframes, questions
**Exit signal:** Designer feels ready to frame the problem
**AI behavior:** Surfaces related research, past decisions. Does NOT rush.

**Build spec:**
- Read-only view of all context, research, and past related work
- "Sensing Summary" text field (rich text, supports images)
- AI sidebar: "Related research", "Past decisions on this area", "Suggested areas to investigate"
- No time warnings. No "days in stage" counters visible to leads.

### Stage 2b: FRAME

**Purpose:** Define what problem is actually being solved.

**Designer produces:** Design Frame — problem articulation, success criteria, constraints
**Exit signal:** Clear problem frame exists
**AI behavior:** Compares designer's frame with PM's original — flags divergence as conversation starter, not error

**Build spec:**
- "Design Frame" structured form: Problem (designer's words), Success criteria, Constraints, Divergence from PM brief (optional)
- AI comparison widget: PM's original problem ↔ Designer's frame, with highlighted differences
- This becomes the north star — referenced in all subsequent stages

### Stage 2c: DIVERGE

**Purpose:** Generate multiple solution directions. Breadth over depth.

**Designer produces:** 2-5+ iterations (Figma links, sketches, descriptions)
**Exit signal:** Multiple directions exist, designer has formed opinions
**AI behavior:** Summarizes iterations for stakeholders. Does NOT rank or rate designs.

**Build spec:**
- Iteration cards: each has Figma link, description, rationale
- "Add Direction" button — creates new iteration
- Rationale field: designer's thinking on why this direction, what tradeoffs they're seeing, what they're learning
- Comment threads per iteration (PM, eng, other designers)
- Version control: every Figma update = new version entry
- AI: "Iteration Summary" button generates stakeholder-friendly overview

### Stage 2d: CONVERGE

**Purpose:** Narrow to refined solution through critique and iteration.

**Designer produces:** Refined design, decision log, edge cases addressed
**Exit signal:** Designer believes ready for Prove
**AI behavior:** Auto-generates missing edge cases, flags accessibility gaps, completeness scoring

**Build spec:**
- "Decision Log" entries: what chosen, what killed, why
- AI edge case generator: "What happens if...?" suggestions
- Completeness meter: % of identified states covered (informational, not a gate)
- Feedback threads continue from Diverge

### Stage 2e: PROVE (Quality Gate)

**Purpose:** Three sign-offs from Designer, PM, and Design Head before dev handoff. This is Lane's one deliberate slow-down — the place where non-linear work becomes intentional.

**Build spec:**
- Three sign-off cards: Designer ✅, PM ✅, Design Head ✅
- Each: Approve / Approve with comments / Request changes
- If rejected: loops back with structured feedback (logged)
- Engineering feasibility review (non-blocking, async)
- AI: auto-generates handoff checklist, conflict detection
- All 3 sign-offs → Figma locked, Dev phase starts automatically

---

## Part 4: PHASE 3 — BUILD

### Handoff

- Figma version LOCKED (version at Prove completion)
- Auto-generated handoff doc: specs, edge cases, accessibility, engineering notes

### Dev Kanban

```
To Do → In Progress → In Review → Design QA → Done
```

- Design QA is REQUIRED — dev cannot ship without designer confirmation
- Post-handoff Figma changes trigger alerts: dev (urgent), PM (FYI), Design Head (FYI)
- Change requests go through mini Shape → Prove loop

---

## Part 5: PHASE 4 — IMPACT

### Measure

- AI prompts PM after configured period: "Time to log actual impact"
- PM enters actual result, system calculates accuracy
- AI generates impact narrative

### PM Calibration

- Rolling accuracy score per PM
- Framed as "calibration" not "scoring"
- Visible to PM + their leads only

---

## Part 6: CORE DATA MODEL

### requests
```typescript
{
  id: string,

  // Workflow
  phase: 'predesign' | 'design' | 'dev' | 'track',
  predesign_stage: 'intake' | 'context' | 'shape' | 'bet',
  design_stage: 'sense' | 'frame' | 'diverge' | 'converge' | 'prove',
  kanban_state: 'todo' | 'in_progress' | 'in_review' | 'qa' | 'done',
  track_stage: 'measuring' | 'complete',

  // Assignment
  designer_owner_id: string | null,   // set at design assignment
  dev_owner_id: string | null,        // set at handoff

  // Figma
  figma_url: string | null,
  figma_version_id: string | null,    // locked at Prove completion
  figma_locked_at: timestamp | null,

  // Impact
  impact_metric: string | null,
  impact_prediction: string | null,
  impact_actual: string | null,
  impact_logged_at: timestamp | null,

  // Timestamps
  created_at: timestamp,
  updated_at: timestamp,
}
```

### validations (Prove gate)
```typescript
{
  id: string,
  request_id: string,
  signer_id: string,
  signer_role: 'designer' | 'pm' | 'design_head',
  decision: 'approved' | 'approved_with_conditions' | 'rejected',
  conditions: string | null,
  signed_at: timestamp,
}
```

---

## Part 7: ROLE-BASED VISIBILITY TABLE

**This is the bible for what each role sees. Reference before building ANY dashboard or view.**

| Data Point | Designer (self) | Designer (peer) | PM | Lead | Admin |
|---|---|---|---|---|---|
| Own work portfolio | ✅ | ❌ | Status only | ✅ (org tree) | ✅ |
| Own reflections | ✅ | ❌ | ❌ | ❌ (unless shared) | ❌ |
| Own capacity preference | ✅ | ❌ | ❌ | ✅ (org tree) | ✅ |
| Team health signals | ❌ | ❌ | ❌ | ✅ (org tree) | ✅ |
| Individual utilization % | ❌ | ❌ | ❌ | ❌ (NEVER) | ❌ (NEVER) |
| "Last active" timestamp | ❌ | ❌ | ❌ | ❌ (NEVER) | ❌ (NEVER) |
| Per-designer speed ranking | ❌ | ❌ | ❌ | ❌ (NEVER) | ❌ (NEVER) |
| Request status (their requests) | N/A | N/A | ✅ | ✅ | ✅ |
| PM accuracy score | N/A | N/A | ✅ (own) | ✅ (org tree) | ✅ |
| PM request quality score | N/A | N/A | ✅ (own) | ✅ (org tree) | ✅ |
| Dev kanban | ✅ | ✅ | ✅ | ✅ | ✅ |
| Impact records | ✅ | ✅ | ✅ | ✅ | ✅ |
| Idea Board | ✅ | ✅ | ✅ | ✅ | ✅ |
| Commitments | View only | View only | View only | ✅ (decide) | ✅ |
| AI morning briefing | ✅ (own) | ❌ | ✅ (own) | ✅ (team) | ✅ |

---

## Part 8: UI LANGUAGE GUIDE

**Use these terms in all UI copy, labels, buttons, and empty states.**

| Instead of... | We say... | Why |
|---|---|---|
| Ticket | Request | Requests come from people with problems |
| Task | Work item | Design isn't a task to check off |
| Overdue | Appetite exceeded | Budgets, not deadlines |
| Due date | Appetite | Design has budgets, not deadlines |
| Status update | Reflection | Designers share thinking *(feature deferred to post-v1 per April 15 S1 outcome; vocabulary preserved)* |
| Sprint | Cycle | Less pressure, same cadence |
| Velocity | Throughput | Output, not speed |
| Assign | Recommend + Approve | AI recommends, humans approve |
| Utilization | Capacity | People have capacity |
| Performance | Health | Teams have health signals |
| Productivity | Impact | Outcomes, not output |
| Activity log | Timeline | Story of the work |
| Backlog | Deferred | Nothing rots |
| Blocked | Needs input | Agency, not helplessness |

**Empty state copy examples:**
- Designer with no work: "You're clear. Time to think, learn, or help a teammate."
- No reflections yet: "When you're ready, share what you're thinking. No rush."
- PM with no active requests: "All clear. Good time to review your impact data."

**AI nudge tone:**
- ✅ "Hey — it's been a while since the checkout flow got some attention. Everything okay? [I'm blocked] [Still thinking] [Forgot to update]"
- ❌ "You haven't updated the checkout flow in 5 days. Please update your status."

---

## Part 9: AI CAPABILITIES

### 1. Intake Gate Classification
Classifies requests as problem_framed / solution_specific / hybrid.
Blocks solution-specific. Suggests reframes. Extracts problems from hybrids.

### 2. Auto-Triage
Priority, complexity, type — all with reasoning. Not dropdowns.

### 3. Duplicate Detection
**Current implementation (April 14):** LLM-based comparison — triage prompt asks Claude to flag semantic overlaps with existing Requests. Results stored as JSON in `requests.potential_duplicates`. Works at small scale.

**Planned replacement:** Real pgvector semantic search — adds pgvector extension to Supabase, generates embeddings on Request creation, uses vector similarity operators (`<=>` cosine distance) for queries. Not yet built. See parking lot in `docs/ROADMAP.md` for trigger conditions.

### 4. Smart Assignment
Capacity + skills + context-switching cost + growth opportunity.
Presents options with reasoning. Lead approves.

### 5. Request Quality Scoring
Completeness, evidence strength, clarity. Builds PM accountability.

### 6. Private Designer Nudges
Contextual, friendly, private. Never escalated to leads automatically.

### 7. Weekly Digest (KILLER FEATURE — BIGGEST MOAT)
Auto-generated every Friday. Narrative format — team health, shipped items, recommendations.

### 8. Morning Briefing
Daily 30-second brief, role-specific. Pushed, not pulled.

### 9. Impact Comparison
Predicted vs. actual, narrative generation, PM calibration.

### 10. Edge Case Generator
"What happens if...?" suggestions during Converge stage.

### 11. Handoff Checklist
Auto-generated from design file analysis. Missing states, accessibility gaps.

### 12. Idea Validation
Scores ideas on impact, effort, feasibility. Recommends approve/reject.

---

## Part 10: FIGMA SYNC (Build Phase)

### Post-Handoff Alert Logic
```typescript
if (request.phase === 'dev' && figma_updated) {
  // Alert: "Design updated post-handoff"
  // dev_reviewed = false
  // Notify: dev (URGENT), PM (FYI), design head (FYI)
  // Dev must confirm review before continuing
}
```

---

## Part 11: TECHNICAL STACK

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 14 (App Router) + TypeScript |
| Database | Supabase (PostgreSQL) |
| ORM | Drizzle ORM (pgvector planned for duplicate detection — see Part 9.3 for current implementation) |
| Auth | Supabase Auth + @supabase/ssr |
| AI | Claude API via Vercel AI SDK |
| Styling | Tailwind CSS + shadcn/ui |
| Hosting | Vercel |
| Cache | Upstash Redis |
| Email | Resend |
| Payments | Stripe (post-beta) |
| Figma | Figma OAuth + on-demand sync |

---

## Part 12: PROJECT STRUCTURE

```
app/
  (auth)/login/
  (auth)/signup/
  (dashboard)/
    dashboard/
    requests/[id]/
    idea-board/
    commitments/
    insights/
    radar/
    dev/
  actions/
  api/
    requests/
    ideas/
    figma/
    insights/
    notifications/
    pm/
    team/

components/
  requests/
  dev-board/
  ideas/
  insights/
  radar/
  shell/
  ui/

db/
  schema/
    users.ts
    requests.ts
    workflow.ts        ← assignments, request_stages
    validation.ts
    figma_connections.ts
    figma_updates.ts
    ideas.ts
    impact_records.ts
    projects.ts

lib/
  ai/
    triage.ts
    context-brief.ts
    handoff-brief.ts
    idea-validator.ts
    prediction-confidence.ts
    impact-retrospective.ts
  figma/
    sync.ts
  supabase/
    client.ts
    server.ts
  workflow.ts          ← stage helpers, DESIGN_STAGES, nextDesignStage
  radar.ts
  encrypt.ts           ← AES-256-GCM for Figma tokens
```

### Architectural notes

**Sidebar and nav split.** Sidebar rendering lives in `components/shell/sidebar.tsx`. The `components/nav/` directory holds nav logic that's distinct from the sidebar shell — team sections (`components/nav/team-section.tsx`) and active-item logic. The `lib/nav/` directory holds nav keys and order constants. When modifying the sidebar's items, edit `components/shell/sidebar.tsx`. When modifying team-scoped nav structure, edit `components/nav/team-section.tsx`. When modifying nav keys or active-item resolution, edit `lib/nav/`.

**Hotkeys.** Keyboard shortcuts are wired in `components/shell/hotkeys-provider.tsx`. When adding or removing sidebar destinations, check whether a corresponding hotkey exists and update both consistently — they were the source of inconsistency during the April 15 S1 deferral.

---

## Part 13: DEVELOPMENT PHILOSOPHY

- **Simplicity > cleverness:** Monolith beats microservices
- **Third-party > custom:** Lean on Supabase, Vercel, Figma API
- **Ship 70%:** Iterate on customer feedback
- **Specs matter:** AI builds to spec; vague specs = vague code
- **Design system** — shadcn/ui preset `b3bZBz3KVM` (base-mira, neutral, hugeicons). All colors use CSS custom properties from `globals.css` — never hardcode hex values. Semantic tokens: `--phase-*`, `--status-*`, `--priority-*`, `--accent-*`, `--notif-*`
- **Type safety:** Let TypeScript catch errors
- **Server components by default**, client only for interactivity
- **Secrets in .env.local** (gitignored)

### Code Conventions

- Use Drizzle ORM for all DB operations
- Use shadcn/ui for all UI components
- Use Tailwind CSS utilities (no custom CSS unless necessary)
- Server actions for mutations, API routes for webhooks
- All AI calls go through lib/ai/ functions
- Git: push to main → auto-deploy to Vercel

---

## Part 14: ENVIRONMENT VARIABLES

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
DATABASE_URL=
DIRECT_DATABASE_URL=   ← session-mode connection for migrations + set_config (bypasses transaction pooler)
ANTHROPIC_API_KEY=
FIGMA_TOKEN_ENCRYPTION_KEY=   ← 64 hex chars (32 bytes), AES-256-GCM

# Dev/test only
ENABLE_MULTI_ROLE_TESTING=true

# Email (Resend)
RESEND_API_KEY=
EMAIL_FROM=
NEXT_PUBLIC_APP_URL=

# Figma OAuth
FIGMA_CLIENT_ID=
FIGMA_CLIENT_SECRET=

# Cron security
CRON_SECRET=
```

---

## Part 15: COMMON COMMANDS

```bash
npm run dev
npm run db:push
npm run db:generate
npm run db:studio
npm run db:seed
npx drizzle-kit migrate         ← applies pending migrations (verify __drizzle_migrations row count incremented afterward; exit 0 alone is not proof of apply)
npm run test:sql
npm run test:e2e
npm run script -- path/to/script.ts
npx tsc --noEmit
npm run build
npm run start
```

### Testing pattern — pg-tap

Lane uses pg-tap for SQL-level assertions on migrations and database
invariants. Tests live under `test/sql/` and run via:

```
npm run test:sql
```

The runner (`scripts/run-sql-tests.mjs`) iterates all `test/sql/*.sql`
files against `DIRECT_DATABASE_URL`. Each file runs in isolation
(wrapped in `BEGIN; ... ROLLBACK;`). Production connection refs are
rejected for safety.

**Assertion pattern for complex multi-statement tests:**

```sql
CREATE OR REPLACE FUNCTION test_NN_name() RETURNS SETOF TEXT
LANGUAGE plpgsql AS $$
DECLARE
  ... vars ...
BEGIN
  ... setup SQL (inserts into auth.users, fixtures, etc.) ...
  RETURN NEXT ok(condition, 'description');
END $$;

SELECT * FROM test_NN_name();
```

For simple single-expression assertions (table/column existence, RLS
state, FK checks, CHECK constraints), use pg-tap's direct helpers:
`has_table`, `has_column`, `col_type_is`, `fk_ok`, `throws_ok`, `is`.

**File-level structure:**

```sql
BEGIN;
SELECT plan(N);   -- must match total assertion count across the file

-- direct assertions (SELECT has_table(...), etc.)
-- and/or function-wrapped assertions (CREATE FUNCTION + SELECT)

SELECT * FROM finish();
ROLLBACK;
```

Functions defined inside the `BEGIN/ROLLBACK` wrapper are
transaction-local and auto-drop at rollback.

(Seed invocation — running `supabase/test-seed.sql` outside of pg-tap
tests — is not covered here; see the parking-lot entry "test-seed.sql
invocation path discoverability" (2026-04-22) for the current
reproducible path and scheduled fix.)

**Canonical example:** `test/sql/test_migration_0011.sql` (19 assertions
across tables, columns, RLS, FKs, CHECK, REVOKE, RPC behavior, and
backfill invariants).

---

## Part 16: WHAT'S BUILT (As of April 23, 2026)

- [x] Next.js 14 scaffolded, Vercel deployed
- [x] Supabase auth + org scoping
- [x] Drizzle ORM schema — v2 design stages (sense→frame→diverge→converge→prove)
- [x] Request intake + AI triage
- [x] 4-phase model (predesign → design → dev → track)
- [x] Prove gate (3 sign-offs → auto-advance to dev)
- [x] Dev kanban
- [x] Figma OAuth + token encryption at rest
- [x] Weekly digest (on-demand)
- [x] Ideas board + voting + AI validation
- [x] Impact records + PM calibration
- [x] Email notifications (Resend — needs env vars to activate)
- [x] Design Radar
- [x] Insights page
- [x] `designerOwnerId` column added to requests
- [x] AI foundation verification + silent failure audit — 4 bugs fixed, 8 AI features verified end-to-end, error surfacing refactored across 13 files (April 14-15)
- [x] Vocabulary cleanup Phase 2 — Sign-off → Prove rename (Item 1), `streams` → `active-requests` route (Item 3) (April 14-16)
- [x] Item 4: Intake check UI — problem_framed / solution_specific / hybrid classifier live (April 16-17)
- [x] Items 5 + 6: Real My requests + Submitted by me pages with phase filters (April 17)
- [x] Item 12: Supabase RLS audit + migration plan (`docs/rls-audit.md`) — execution deferred to pre-customer (April 17)
- [x] Item 8: Full onboarding build — 3-persona flow with intake-check payoff, progressive disclosure, sample team (April 17-18)
- [x] Item 13: Upstash Redis rate limiting across all 11 AI routes (April 18)
- [x] Item 14 parts 1+2: 5-stage design flow UI complete — Sense, Frame, Diverge, Converge, Prove panels (April 18)
- [x] Item 15 suite (15a/b/c/d/e/f/g/h): handoff brief with accessibility gaps, nudge compliance (stall_escalation removed), morning briefing role fix + Item 14 signals, impact refinements, weekly digest cron + email, commitments view, perf + 11 hot-path indexes (April 18)
- [x] active-requests page build — zero placeholder pages remain in the app (April 18)
- [x] Pre-customer security sweep — Dependabot cleared, pool fix, API key fix, dev/staging Supabase split (April 19)
- [x] Week 7.5a test harnesses — A1 pg-tap, A2a/b Playwright + email capture, A3 fixtures (April 19-20)
- [x] Pre-B1 bootstrap + spec corrections — lane dev seeded with Drizzle schema + pgtap + sent_emails, `user-flows-spec.md` §4 aligned (April 20-21)
- [x] Migration 0010 — catch-up for 10 days of schema drift, applied to lane dev (April 21-22)
- [x] drizzle-kit silent-skip fix + docs cascade renumber — B1-B4 migrations shifted 0010-0013 → 0011-0014 (April 22)
- [x] Migration 0011 (B1) — workspace_members foundation: populated from profiles via backfill with multi-owner collapse; audit_log table (append-only, REVOKE UPDATE/DELETE enforcement); waitlist_approvals table with approval_source CHECK; 5 cross-schema FKs to auth.users (profiles.id, workspace_members.user_id, invites.accepted_by, audit_log.actor_user_id, waitlist_approvals.approved_by); idempotent bootstrap_organization_membership and accept_invite_membership RPCs; spec §4.1.1/§4.1.2 check-order fix in accept. Migration 0012 fix-up for PL/pgSQL column-vs-OUT-parameter ambiguity surfaced at first RPC execution; resolved with `profiles.org_id` qualification at 2 sites. 19 pg-tap assertions in test/sql/test_migration_0011.sql, all passing on lane dev (April 22, refactored to RETURNS SETOF TEXT pattern on April 22 in ccdf703).
- [x] Migration 0013 (B2) — invite team scoping: invites.team_id + invites.team_role columns; unique pending partial index on (email, org_id) WHERE accepted_at IS NULL; accept_invite_membership extended with Path C (populate project_members.team_role on team-scoped invites, using SQL column project_id); audit_log event_data Pattern (ii) — includes team_id + team_role keys only on team-scoped accepts. 15 pg-tap assertions in test/sql/test_migration_0013.sql, all passing on lane dev (April 23).
- [x] Migration 0014 (B3) — `transfer_workspace_ownership(target_workspace_id uuid, new_owner_user_id uuid, demote_current_owner_to text DEFAULT 'admin') RETURNS TABLE (success boolean, message text)`: SECURITY DEFINER RPC for atomic ownership transfer. Validation gates in order: gate 0 (demote target ∈ admin/member/guest, added during composition; spec was silent — excludes 'owner' no-op trap), gate 1 (current owner exists), gate 2 (caller is current owner via auth.uid()), gate 3 (no self-transfer), gate 4 (new owner is workspace member). On success: atomic role swap on workspace_members (current owner demoted, new owner promoted) + organizations.owner_id mirror update (invariant #4 per §4.4) + audit_log INSERT with event_type='ownership.transferred' and Pattern (ii) flat snake_case event_data {from_user_id, to_user_id, demoted_to}. Function-only migration — drizzle-kit silently no-ops; required manual 3-artifact scaffold (SQL file + meta/0014_snapshot.json copied from 0013 with fresh UUID id and prevId pointing at 0013's id + meta/_journal.json idx=14 entry with current wall-clock when). 17 pg-tap assertions in test/sql/test_migration_0014.sql using auth.uid() simulation via `set_config('request.jwt.claim.sub', uuid::text, true)`, all passing on lane dev (April 23). Pre-work: spec patches in 58db6b7 fixed 14 sites including fatal `owner_user_id` → `owner_id` at §4.3 line 435.
- [x] Migration 0015 (B4) — `profiles.left_at` timestamptz nullable column for tracking when members leave a workspace + `orphaned_workspaces` admin view (`SELECT id, name, slug, created_at FROM organizations WHERE NOT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = id AND role IN ('owner', 'admin'))`). Narrow definition deliberately excludes admin-only workspaces (cron-promotable per Phase E3 split, not the view's surface — admin-only cases auto-promote to owner via Phase E3 cron, so they shouldn't surface in the orphan view). Function-only migration pattern (drizzle-kit silent no-op for views, identical to B3 RPCs); manual 3-artifact scaffold (SQL file with hand-appended view definition after the ALTER TABLE statement-breakpoint + meta/0015_snapshot.json with regenerated id UUID and prevId pointing at 0014's id + meta/_journal.json idx=15 entry with current wall-clock when satisfying strict-greater invariant). 8 pg-tap assertions in test/sql/test_migration_0015.sql (4 inline structural via has_column/col_is_null/col_type_is/has_view + 1 behavioral function with 3 RETURN NEXTs covering view membership across the 3 cases [healthy/admin-only/orphan] + 1 shape function with 1 bag_eq RETURN NEXT pinning the 4-column return contract against future column-leak regressions). All passing on lane dev (April 28). 60 cumulative pg-tap assertions across 5 suites (smoke + B1 19 + B2 15 + B3 17 + B4 8). Pre-work: spec patches in 9b22e6e mechanically swept §16 sites referencing the left_at column.
- [x] C1 (Phase C opening) — idempotent signup recovery + Lane's first integration test tier (April 28). `app/actions/auth.ts` extended with: (1) `user_metadata` stash on `auth.signUp` (`pending_org_name`, `pending_full_name`) so partial_signup states can be recovered on next dashboard hit per spec §5.6; (2) rich-payload bootstrap-failure logging `{user_id, email, error, timestamp}` for log correlation; (3) new `ensureBootstrapped(userId): Promise<BootstrapStatus>` function with 3 branches — fast-path workspace_members row check → `{status: "ok"}`; slow-path with metadata → `admin.getUserById` + bootstrap RPC re-run from stashed values → `{status: "recovered", workspace_id}`; slow-path without metadata → `{status: "needs_workspace_setup"}` (graceful degrade). New `lib/supabase/admin.ts` service-role client factory (autoRefreshToken/persistSession both false, fail-loud on missing env). Client wire-in: `app/(dashboard)/layout.tsx` calls `ensureBootstrapped` before profile fetch, sets flag inside try-block to dodge redirect-throw swallow, redirects to `/signup?recovery=needs_setup` after try/catch (same deferred-redirect pattern as `needsOnboarding`). `app/(auth)/signup/page.tsx` reads `?recovery=needs_setup` via `useSearchParams`, renders informational alert above form ("Your previous signup didn't complete..."), wraps form in Suspense boundary (Next 14 requirement). Tests: 5 unit tests for `signup()` (`test/auth-signup.test.ts`, vi.hoisted Shape A mocks mirroring db-user.test.ts canonical pattern, all 5 branches covered including bootstrap-failure rich-payload assertion via `console.error` spy) + 3 integration tests for `ensureBootstrapped()` (`test/integration/auth.test.ts` against real lane dev DB, prefix-targeted cleanup via TEST_PREFIX `c1-vitest-` on slug + email, 4-step FK cleanup ordering workspace_members → profiles → organizations → auth.users). New: `vitest.integration.config.ts` (node env, 30s timeout, @ alias), `test:integration` + `test:all` umbrella scripts in `package.json`, integration tier excluded from default `npm test` to keep unit fast. Test count: 156 unit + 3 integration + 60 pg-tap = 219 total assertions. Shipped across 3 commits: 7236f80 (feat server actions) → 7e06cb4 (feat client wire-in) → C (test+docs sync). Free correctness side-effect: separates "no workspace" from "incomplete onboarding" — pre-C1 layout conflated both into `needsOnboarding`. WORKING-RULES adds "Pre-edit composition discipline" rule under `## Verify before acting` after 2 in-session occurrences (auth.ts at PART 2a + layout.tsx at PART 2d).
- [x] C2 (Phase C continued) — invites action layer + sub-path B BLOCK + integration tier extension (April 29). `app/actions/invites.ts` rewritten around: (1) `createInvite()` team payload — optional `teamId` + `teamRole` per spec §6, 4 distinct team-validation error cases (teamId-without-teamRole, teamRole-without-teamId, invalid teamRole, cross-org teamId), pre-INSERT existence check uses user-scoped RLS-honoring db so non-existent + cross-org collapse to one error message (Philosophy A consistency, no leak); `VALID_TEAM_ROLES` const trims `team_role` enum from 4 values to v1's 2 (pm, designer) with future-expansion comment. (2) `acceptInvite()` rewritten around spec §7 Sub-paths A/B/C: Sub-path C pre-check (email mismatch), Sub-path A happy path (no account → signUp → signIn → RPC), and **Sub-path B BLOCK** via dual-detection — `error.message.includes("already registered")` OR `data.user.identities?.length === 0` ghost-user pattern — returning shared `BLOCK_ERROR_COPY` constant. (3) Post-signUp flow: `signInWithPassword` to establish session, then `acceptInviteMembership` RPC with C1 Lock B rich-payload error logging `{user_id, email, org_id, error, timestamp}` and 4-case error mapping (different-email, expired, invalid-invite, generic). (4) Idempotent re-accept guard: RPC returns `{orgId: null}` on orphaned-accept drift (per migration 0013 RPC) → user-facing error + drift log. Tests: 10 unit (`test/invites-actions.test.ts`, vi.hoisted Shape A mirroring auth-signup canonical, 7 createInvite branches + 3 mock-friendly acceptInvite branches with C1 Lock B rich-payload contract verified via console.error spy) + 5 integration (`test/integration/invites.test.ts`, real lane dev DB, TEST_PREFIX `c2-vitest-`, 3-mock pattern bypassing @supabase/ssr cookies() requirement). Integration coverage: team-scoped accept end-to-end (Path C populates `project_members.team_role='designer'`), workspace-only accept (no project_members row), idempotent re-accept guard, email mismatch pre-check, sub-path B BLOCK via `email_confirm: true` precondition. afterEach cleanup ordering FK-leaf-first (7 steps): project_members → workspace_members → invites → teams → profiles → organizations → auth.users — teams MUST run before profiles per `projects.created_by → profiles.id` FK. Test count progression: C1 baseline 219 → C2 +15 → 234 total (166 unit + 8 integration + 60 pg-tap). Free side-effect during composition: 4 Drizzle schema-knowledge gaps surfaced (workspaceMembers.workspaceId vs orgId, teamMemberships.teamId vs projectId, teams.createdBy NOT NULL, FK-leaf cleanup ordering with teams-before-profiles); codified as new "Schema reads in test composition recon" sub-bullet under existing Pre-edit composition discipline rule in WORKING-RULES. Shipped across 3 commits: a2a165d (feat server actions) → bfdf03e (test unit + integration) → C (docs sync).
- [x] C3 (Phase C continued) — workspace ownership transfer action layer + RPC error mapping + WORKING-RULES sub-rule promotion (April 29). `app/actions/ownership.ts` (NEW, ~165 lines) — `transferOwnership(formData)` server action wrapping migration 0014's `transfer_workspace_ownership` SECURITY DEFINER RPC. (1) Pre-RPC validations: `newOwnerUserId` required (distinct copy "Select a person to transfer ownership to."), `demoteTo` ∈ {admin, member, guest} via `VALID_DEMOTE_ROLES` const, sole-member pre-check via `count()` on `workspace_members` (spec §9.5 case 4 copy when count < 2 — action-layer enforcement because RPC's gate-4 fires only on specific user). (2) RPC call via `db.execute(sql\`SELECT * FROM transfer_workspace_ownership(${profile.orgId}::uuid, ${newOwnerUserId}::uuid, ${demoteTo}::text)\`)` — RETURNS TABLE row unwrapped via `(rows as unknown as Array<{success, message}>)[0]` cast. (3) Error handling refactored at PART 2a-r after recon-debt finding: `RPC_ERROR_MAPPING` (now a `Map<string,string>` for O(1) exact-match lookup) lives in success=false branch, not catch block, because migration 0014 RPC uses RETURN QUERY SELECT false (not RAISE EXCEPTION). Gates 2/3/4 surface spec §9.5 UX copy ("Only the current owner can transfer ownership.", "Select a current workspace member.", "Select a different person.") without console.error noise. Gates 0/1 fall through to generic "Something went wrong" + unmapped-RPC log (signals UI/infra bug). Catch block reduced to true DB-level throws (connection drops, type errors). (4) Post-success: fetch `newOwnerProfile` + `workspace`, fire-and-forget `sendEmail` with `templateName: "ownership_transferred"`, `revalidatePath` × 2 (`/dashboard` + `/dashboard/settings`), `redirect("/dashboard")` outside the wrapper to avoid NEXT_REDIRECT throwing inside an in-progress transaction. (5) Rich-payload `console.error` logging mirrors C1 Lock B + C2: `actor_user_id, workspace_id, new_owner_user_id, demote_to, error, timestamp`. `lib/email/templates.ts` extended with `ownershipTransferredEmail({recipientName, workspaceName, previousOwnerName, demotedTo})` using existing `layout()` + `button()` helpers + `APP_URL` — mirrors `inviteEmail` conventions. Tests: 7 unit (`test/ownership-actions.test.ts`, vi.hoisted Shape A mirroring `invites-actions.test.ts`, 9 mocks with stable `mockWhere` + `mockExecute` terminals + per-test `mockResolvedValueOnce` queues — depth 0/1/3 across the 4 test classes). Integration tests omitted per `withAuthContext` cookie blocker (mirrors C2 `createInvite` precedent — codified as parking-lot recurring pattern this session). Test count progression: C2 baseline 234 → C3 +7 → 241 total (173 unit + 8 integration + 60 pg-tap). Free side-effect during composition: 1 Drizzle schema-knowledge gap caught at recon (`organizations.ownerUserId` reads SQL column `owner_id`) — schema-reads sub-rule worked first try, validating C2's contribution. NEW finding caught at PART 2b STOP review: migration 0014 RPC uses RETURN QUERY (not RAISE EXCEPTION) — invalidated initial PART 2a composition. Codified as new "RPC body reads in PL/pgSQL recon" sub-bullet under Pre-edit composition discipline (sibling to C2's "Schema reads in test composition recon"). Shipped across 3 commits: c533c23 (feat) → a15b14d (test) → docs sync (this commit).
- [x] C4 (Phase C close) — workspace member removal action layer + 2 WORKING-RULES additions (April 29). `app/actions/members.ts` (NEW, ~290 lines) — 2 server actions: `leaveWorkspace(formData)` (spec §10) + `removeMember(formData)` (spec §11). Both wrapped in withAuthContext, both perform 3-table atomic mutation per spec §10.3/§11.3 (DELETE workspace_members + DELETE team_memberships + UPDATE profiles.left_at + INSERT audit_log) inheriting atomicity from withDbSession outer transaction. (1) Pattern (b) direct Drizzle (no RPC wrapping, no new migrations) confirmed via PART 0 grep — leave_workspace/remove_member RPCs absent from migrations. (2) Soft-delete pattern: profiles row stays (left_at timestamp set, B4 0015 column); UI renders "(no longer on team)" marker. project_members CASCADE to profiles unused since profiles row preserved — explicit team_memberships DELETE per spec §10.3. (3) Asymmetric post-success: leaveWorkspace revalidates /signup + redirects /signup (bespoke /left-workspace route deferred to Phase D2 per parking-lot); removeMember revalidates × 2 (`/dashboard/settings/members` + `/dashboard/settings`) + returns `{success: true}` for admin staying on `/settings/members` to remove more. (4) **Critical PART 2a-r refinement**: TSC caught structural bug at line 52 — `if (profile.role === "owner")` was impossible (profiles.role enum lacks "owner"; only workspace_members.role has it). Refactored both functions to query workspace_members.role via `callerMembership` SELECT + defensive null check + ADMIN_OR_OWNER check on callerMembership.role. PART 2c audit confirmed members.ts was the only affected action file (other actions compare profile.role to values in profiles.role enum — safe). Codified as new "Enum-overlap verification across similarly-named columns" sub-bullet under Pre-edit composition discipline (sibling to C2's "Schema reads" + C3's "RPC body reads"). (5) Audit event types (single event per call, mirrors C2/C3 policy): `member.self_remove.{succeeded,blocked_owner}` + `member.admin_remove.{succeeded,blocked_owner}`. Spec §11.4 notification email via fire-and-forget sendEmail with templateName "member_removed". `lib/email/templates.ts` extended with `memberRemovedEmail({recipientName, workspaceName, removedByName})` — no CTA button per spec §11.4. (6) `WORKING-RULES.md` 2nd addition this session: "Pre-push CI status check" standalone rule codified after empirical validation across 5 runs spanning C3 + pre-C3 + C4 — caveat noted: PR #73 silent-red pg-tap CI since April 23 would have been caught. Tests: 10 unit (`test/members-actions.test.ts`, vi.hoisted Shape A with 13 mocks; mockWhere + mockValues stable terminals; chain wiring for SELECT/UPDATE/DELETE/INSERT in beforeEach). Integration omitted per withAuthContext blocker (mirrors C2/C3 precedent). Test count progression: C3 baseline 241 → C4 +10 → 251 total (183 unit + 8 integration + 60 pg-tap). Discipline canon validated 3rd time at C4: 0 schema-reads gaps caught at recon (clean from start), 1 enum-overlap bug caught at PART 2a tsc, 0 runtime surprises after refinement. **Phase C COMPLETE: 4/4 actions shipped (C1 auth + C2 invites + C3 ownership + C4 members)**. Shipped across 3 commits: 003bcd8 (feat) → d3b671a (test) → docs sync (this commit).

- [x] **D1 — `/settings/members` page (2026-04-30 → 2026-05-01)**. Phase D's first item. `/settings/members` wired to corrected action contracts: `removeMember` (C4 soft-delete, replacing legacy hard-delete from `@/app/actions/settings`), `createInvite` (with role enum aligned to action validRoles), members query joined to `workspace_members` for structural role display, pending invites filtered to active only. Industry-standard role display: workspace permissions page edits structural role only (`workspace_members.role`: owner/admin/member/guest) via promote/demote actions. Functional role (`profiles.role`: pm/designer/developer/lead/admin) is self-edited from `/settings/profile` in D3, never from this surface — role-edit dropdown UI removed. Arc shipped 3 of 4 commits: **Commit 1 (`8bb7ac1`)** action-layer revalidatePath URL fixes (3 actions, including a C3 sibling bug at `ownership.ts:159` caught by refinement-1 grep — both C3 and C4 had been silently no-op'ing cache invalidation since April 29 because `(settings)` route group is URL-invisible per Next.js convention; the pages they revalidated didn't exist). **Commit 2 (`02efdc8`)** UI wiring (4 edits): import swap to canonical C4 removeMember (the legacy `@/app/actions/settings.removeMember` does a hard-delete that violates spec §11.3), FormData refactor of handleRemove, role-edit UI removal, members query innerJoin + isNull(leftAt) for defense-in-depth per spec §4.4 application-enforced invariants, pending-invites filter at page level (`isNull(acceptedAt) + gt(expiresAt, now())`), expired-section dead code removal, ROLES enum alignment in InviteForm (was `member/admin/guest` workspace_role values, fail every submission with "Invalid role"; now `pm/designer/developer/lead/admin` matching createInvite's validRoles). Sub-stop after Edit 1 fired the predicted design-coherence error exactly. **Commit 3 deferred** to "D-Playwright infrastructure" arc post-D5 after recon-debt class catch (test-seed.sql inserts bare `(id, email)` auth.users rows for FK-reference satisfaction; those rows are NOT recognized by Supabase Auth's admin API as real users — `getUserById`/`updateUserById` return "User not found"). The architectural fix is wider than D1's tail and reusable across all 5 D-arc Playwright surfaces; ships in a focused 3-4h follow-up arc. **D1 Commit 3 closed by D-Playwright Commit 1** (`3c7c3c8`, see entry below) — `e2e/d1-members.spec.ts` (3 tests: happy invite, happy remove via soft-delete, owner-removal blocked) productionized as part of the e2e harness arc. **Commit 4 (this commit)** docs sync. Discipline canon ratcheted **5 → 8** working-rule sub-bullets under Pre-edit composition discipline. Three new rules codified from D1 surface findings: **Action-import freshness recon** (catches stale legacy-action imports when new canonical action ships), **Route-group revalidatePath verification** (catches wrong paths via file-tree check, not spec text — action-layer unit tests don't exercise revalidatePath semantically so wrong paths pass tsc/lint/tests until a UI consumer renders), **Env-dependent infrastructure degrades, doesn't throw at module load** (test fixtures, rate limiters, email senders defer env checks to call-site; module-load throws break imports for all downstream consumers). Empirical case for the canon: 7+ recon-debt class catches across C+D arcs (C2 schema overlap, C3 RPC body shape, C4 enum overlap, D1 route-group revalidate × 2 [members + ownership sibling], D1 action-import freshness, D1 env-degradation, D1 test-seed-vs-GoTrue). Each arc surfaces one or more "recon captured the data but didn't flag the gotcha" findings; each finding becomes a sub-rule that catches that class going forward. Parking lot grew by 7 entries (active count 96 → 103). New arc "D-Playwright infrastructure" inserted between D5 and E1 in Week 7.5c roadmap, scoped 3-4 hours, covering test infrastructure for all 5 D-items at once: refactor `supabase/test-seed.sql` to drop `auth.users` INSERT block (verify 60 pg-tap assertions still pass post-refactor), `e2e/global-setup.ts` admin.createUser flow with explicit user_id, `e2e/fixtures/auth.ts` cookie-injection (with login-via-UI fallback per established hard-cut rule), spec files for D1-D5, `.github/workflows/ci.yml` e2e job env wiring via GitHub Secrets.

- [x] **Auth Arc Group C — Forgot-password full build (2026-05-12; closes F5+F6)**. Substantive single-commit arc executing Auth Arc spec §5 (Q-AUTH-9 Path B Lane-Resend recovery email + Q-AUTH-10 server-side session pre-validation). With this ship, **all Auth Arc code-fix scope is closed** (Group A 2026-05-08 + Group B exited critical path 2026-05-08 + Group C 2026-05-12). F5 (no forgot-password link on `/login`) + F6 (no `/forgot-password` + `/reset-password` routes) empirically closed. **Backend infrastructure**: `lib/rate-limit.ts` extended with `_forgotPasswordLimiter` (5/h/IP per Q-AUTH-3 lock; `lane:forgot-password` prefix; E4 `_signupLimiter` pattern reused) + `checkForgotPasswordRateLimitAction()` Server Action checker returning `ActionRateLimitResult`. `lib/email/templates.ts` `forgotPasswordEmail({recipientName, resetLink})` template using existing `layout()` + `button()` helpers. `lib/email/index.ts` `sendForgotPasswordEmail({to, recipientName, resetLink})` wrapper routing through sendEmail chokepoint with `templateName: "forgot_password"`. **`app/actions/password-reset.ts`** (NEW, ~150 LOC): `requestPasswordReset` calls `createAdminClient().auth.admin.generateLink({type:'recovery', email, options:{redirectTo: ${APP_URL}/auth/callback}})` per Q-AUTH-9 Path B (produces token-bearing action_link WITHOUT sending; Supabase's default recovery template stays unused; Lane composes branded email + pushes through Resend); on user-not-found or admin-error: logs + skips send + redirects to `/forgot-password?sent=1` (email enumeration protection); on success: extracts recipient name from `user_metadata.full_name` + sends via `sendForgotPasswordEmail` + redirects. `completePasswordReset` validates newPassword/confirmPassword + Lane-side min-8 → `supabase.auth.updateUser({password})` operating on session established at `/reset-password` page load → **explicit `await supabase.auth.signOut()`** before final redirect (Step 7 debug fix — without sign-out, recovery session bleeds; Lane middleware bounces still-authenticated user away from `/login`, breaking `recovery=success` banner; sign-out also enforces re-entry of new password as security positive) → `redirect("/login?recovery=success")`. **`app/auth/callback/route.ts`** extended with `type === "recovery"` routing to `/reset-password` after PKCE exchange. `redirectTo` on `generateLink` is plain `/auth/callback` (no `?next=` query param appended) — keeps Supabase redirect-URL whitelist matching exact-path, avoids wildcard requirement. **SDK hardening** (3 files): `lib/supabase/{admin,client,server}.ts` added explicit `flowType: 'pkce'` for forward-compat (no runtime effect today against Lane Dev's backend `flow_type=implicit` but correct landing for Path P Management API project-level migration). **UI surfaces** (4 NEW + 1 modified): `app/(auth)/forgot-password/page.tsx` server component reading `?sent=1` + `app/(auth)/forgot-password/ForgotPasswordForm.tsx` client form → `requestPasswordReset` action. `app/(auth)/reset-password/page.tsx` server component implementing **Q-AUTH-10 pre-validation** via `supabase.auth.getUser()` — if no user (no recovery session cookie set by Supabase /verify), renders InvalidResetTokenState; otherwise renders form. `app/(auth)/reset-password/ResetPasswordForm.tsx` client form with newPassword + confirmPassword (HTML5 `minLength=8`) → `completePasswordReset` action. `app/(auth)/login/page.tsx` modified to add recovery searchParam const + `recovery === "success"` banner + "Forgot password?" link below password input + `<HashCallbackHandler />` mount. **Path Q implicit-flow compat shim** (defensive against Lane Dev's pre-existing backend `flow_type=implicit` Supabase project configuration that SDK-level `flowType: 'pkce'` cannot override; confirmed empirically at Step 7 e2e when `admin.generateLink` returned URLs fragment-redirecting to `/login#access_token=...&type=recovery` instead of `/auth/callback?code=...`; Path P Management API project-level fix to migrate backend parked under pre-customer hardening): `app/(auth)/login/hash-callback-handler.ts` (NEW pure function for testability — DI'd setSession + navigate; no React, no window globals) parses hash fragment + branches on recovery type + setSession + navigate to `/reset-password`; returns discriminated union `HashCallbackResult` for tests + future telemetry. `app/(auth)/login/HashCallbackHandler.tsx` (NEW React component wrapper) `"use client"` + useEffect calls `handleHashCallback(window.location.hash, supabase.auth.setSession, router.replace)` on mount with SSR guard; renders null. **Tests**: 8 unit (`test/password-reset.test.ts` vi.hoisted Shape A: requestPasswordReset happy/rate-limit/invalid-email/Supabase-rejection + completePasswordReset happy/weak-password/mismatch/Supabase-rejection); 4 unit (`test/hash-callback-handler.test.ts` pure-function tests across all branches a recovery hash+tokens → setSession+navigate / b empty hash → no-op / c wrong type → no-op / d setSession error → console.error+no-navigate; no jsdom env needed); 3 integration (`test/integration/password-reset.test.ts` real Lane Dev Supabase; TEST_PREFIX `auth-arc-c-vitest-` lowercase per Supabase email local-part normalization — Step 7 sub-class A catch; tests admin.generateLink for existing user + admin.generateLink for non-existent user enumeration-protection contract + admin.updateUserById round-trip with subsequent sign-in verification); 3 e2e (`e2e/auth-arc-recovery.spec.ts` happy chain `/login` → click forgot-password → submit → email captured via `ENABLE_TEST_EMAIL_CAPTURE` → action_link extracted → HashCallbackHandler fires Path Q → `/reset-password` → submit → `/login?recovery=success` banner → sign in with new password → `/dashboard`; invalid-token error state at `/reset-password` without session; weak-password rejection via `page.evaluate` HTML5 bypass to test server-side validation). **E2e suite final: 29/29 pass (~1.4m)**; no regression on D-arc or Group A specs. **5 canon-16 sub-class A catches across PART 1 composition — firm empirical case for spec-recon-must-include-runtime-behavior codification candidate** (5 instances in single arc is pattern strength, not type expansion; reinforced at Step 8 per user directive): (1) PKCE/exchange architectural gap caught at Step 4 — initial composition's `redirectTo` pointed directly at `/reset-password`; PKCE flow requires `/auth/callback` exchange step first to establish Lane-domain cookies via @supabase/ssr; code-level catch BEFORE integration tests would have surfaced it. (2) Unit test matcher mismatch — `expect.stringContaining("action_link")` was checking the literal string "action_link" in URL value but action_link is the response *key name* not URL contents; fixed with exact URL match. (3) TEST_PREFIX case-sensitivity — Supabase normalizes email local-part to lowercase; Integration Test 1 originally used `auth-arc-C-vitest-...` which Supabase silently returned as lowercase; fixed via TEST_PREFIX change. (4) Lane Dev implicit-flow project-level setting — `flowType: 'pkce'` SDK setting cannot override backend project-level `flow_type=implicit`; surfaced at Step 7 e2e when URL settled at hash fragment; diagnosis required deep recon (admin.generateLink vs Supabase /verify behavior vs SDK flowType scope); Path Q defensive shim added to close runtime symptom + Path P Management API project-level fix parked under pre-customer hardening. (5) Recovery session bleed into /login — after `completePasswordReset` redirects, recovery session stayed active; Lane's middleware bounced still-authenticated user away from `/login` to `/signup?recovery=needs_setup`; caught at Step 7 e2e Test 1 sign-in step; fix: `await supabase.auth.signOut()` before final redirect; security positive — forces re-entry of new password. **Working Rule 1 (Recon-finding-of-already-shipped-infrastructure) — 15th post-codification application**: Group C PART 0 inventoried existing email-template + rate-limit + server-action + integration-test infrastructure from C-arc + E1 (4 existing templates, 2 wrappers, vi.hoisted Shape A pattern, sendEmail chokepoint, TEST_PREFIX convention, ActionRateLimitResult type, sliding-window pattern, IP extraction helper); Group C scope reduced from "from-scratch forgot-password build" estimate to "extend existing patterns + close 2 spec gaps + add Path Q shim." Pattern continues across 15 applications operationally consistent. ~5-7h estimate held; actual ~6h including Path Q. **Rule 18 (Pre-composition recon via `git fetch + git log HEAD..origin/main`) — 2nd post-codification application** at Group C PART 0: command returned empty (no collaborator commits since Group A ship at `b698408`); composition proceeded without rebase. Rule fired correctly even when prevention is "no action needed" — that's the rule's value at quiet moments (distinct from collision-resolution mode at codification trigger). **CVE Wave 1 + Wave 2 patched earlier this session**: `45202c9` (CVE Wave 1 — 12 transitive dev-only CVEs: fast-uri HIGH + hono/ip-address/express-rate-limit chain; npm audit fix clean) + `8c312ad` (CVE Wave 2 — 12 Next.js framework CVEs; patch bump 15.5.15 → 15.5.18; npm audit fix clean). **Discipline canon stays at 18** — no new codifications in Group C; canon-16 sub-class A empirical case strengthened in-place with 5 PART 1 instances; Rule 1 + Rule 18 empirical cases strengthened in-place with Group C application narratives. **Active parking-lot count 176 → 183 (+7 / -0 per ROADMAP authoritative)**: Path P Supabase Management API project-level migration; spec-recon-must-include-runtime-behavior firm codification candidate after 5 single-arc catches; Path Q implicit-flow compat shim durable test surface narrative; throwaway _-prefix script cleanup codification trigger reached at 3+ instances; verifier-prose-as-durable-artifact codification candidate 4th-instance trigger reached; path-list verification before multi-file composition codification candidate 5 catches across Group A; Group C ship narrative documents 18th-instance candidate pattern strength. 55th run of pre-push CI status check discipline (Step 8 pre-commit verification; push-on-green expected; e2e + unit + integration all verified locally). **Manual QA Checks 4-14 resumption unblocked next** (~40-45 min); previously blocked by F1+F2 chained on Q-AUTH-4/5 (Group A) + F5+F6 (Group C); all closed. Then F2 docs amendment → F3 production deploy + F4 smoke + F5 ROADMAP close + Week 8 GTM.

- [x] **Auth Arc Group A — Onboarding bootstrap (2026-05-08; closes F1+F2)**. Substantive multi-step arc executing Auth Arc spec §4 (Q-AUTH-4 (c) sample-team FK preservation + Q-AUTH-5 (c) hybrid stuck-account remediation). **Single commit** combining Steps 2-8 + 10 + doc sync (Steps 9 + 12 deferred/collapsed). F1 (seed crash at `app/actions/seed-sample-team.ts:121` violating `profiles.id → auth.users(id)` FK from migration 0011) + F2 (`/dashboard` ↔ `/onboarding` infinite-loop chained on F1) empirically closed. **Migration 0020** (`db/migrations/0020_cleanup_sample_profiles_function.sql`): SECURITY DEFINER `cleanup_sample_profiles()` RPC with 5-step FK-safe delete (requests → project_members → projects → profiles → auth.users); column `profiles.is_sample` already existed since migration 0010 (canon-16 sub-class B catch at Step 2 recon — original 2026-05-07 spec composition referenced it as net-new; corrected in-commit). Function-only migration (6th silent-skip; codification trigger reached for `apply-migration` helper); manual scaffold via tsx apply script + manual snapshot + journal entry. **Seed rewrite** (`app/actions/seed-sample-team.ts`): synthetic `randomUUID()` profile id replaced with `createAdminClient().auth.admin.createUser({email, password, email_confirm: true, user_metadata})`; 3-layer idempotency (team + user + profile); service-role client server-only. `supabase/test-seed.sql` had no sample section (canon-16 sub-class B; prompt directive moot). **`ensureBootstrapped` extension** (`app/actions/auth.ts:182` — NOT `lib/auth-context.ts` per prompt path drift; both files exist but the function lives in actions/auth.ts): `BootstrapStatus` extended from 3-variant to 4-variant discriminated union with `{ status: "needs_completion"; workspace_id: string }`. Branch fires when `workspace_members` row exists + `workspace_members.onboarded_at IS NULL` (column on workspace_members not profiles — canon-16 sub-class B catch at Step 6 recon). Single caller `app/(dashboard)/layout.tsx` redirects to `/onboarding?recovery=needs_completion` (mirrors C1's `recovery=needs_setup`). **Tests**: pgtap `test/sql/test_migration_0020_cleanup_sample_profiles_function.sql` 23/23 assertions (pentet fixture + 5-step cleanup + non-sample integrity + idempotency); integration `test/integration/auth.test.ts` extended with Test 4 needs_completion branch + Test 1 setup adjusted for new contract (4/4 integration green per Path B Step 7 — existing project convention "don't mock ensureBootstrapped; integration is canonical" per `auth-signup.test.ts:4-7` docstring); e2e `e2e/auth-bootstrap.spec.ts` NEW (Test 1 happy path with markOnboardingComplete simulation; Test 2 needs_completion regression). **Helper update Path C**: `e2e/helpers/test-fixtures.ts` `createTestWorkspace` adds `skipOnboarded?: boolean` opt-out (default `false` → `onboardedAt: new Date()`; `true` → `null`). Empirically verified via probe script. `e2e/d5-signup.spec.ts` State A URL pattern updated `/dashboard` → `/onboarding` for the new layout intercept flow. `playwright.config.ts` global timeout 30s → 60s (scope expansion justified by Group A's layout column-fetch + cold-start pressure exposing pre-existing edge cases). **Remediation script** (`scripts/_a-remediation.ts`, throwaway, deleted at Sub-Step F; NOT staged): DRY-RUN only — `--execute` DEFERRED per §4.4 amended status. Dry-run cleared Lane Dev: 5 stuck accounts (4 test-seed FK-stub fixtures preserved as pgtap infrastructure + 1 real-user gmail case handled by live needs_completion redirect, preserving full onboarding flow). Path D locked at Step 8 (preserve test-seed fixtures + skip --execute on real-user case). Pattern (paginated stuck-account + classify + dual-mode `--dry-run`/`--execute`) preserved in git history as reusable template; 3rd instance of throwaway `_-prefix` pattern (codification trigger may be reached). **29/29 e2e tests pass** (1.4m); D-arc d1/d2/d3/d4 all green; smoke + phase-1-diagnostic green. **Spec amendments folded in-commit** (4 canon-16 sub-class B catches across Group A, all fold-corrected per Path D logic): §4.1 column-already-at-0010; §4.4 `onboarded_at` table-location drift; §4.5 wrong test file pointer + drop seed integration test + drop LOC count; §4 Group A status SHIPPED 2026-05-08. **Working Rule 1 application** at Step 2 PART 0 recon (column already at 0010 → migration 0020 collapsed from "ADD COLUMN + CREATE FUNCTION" to "CREATE FUNCTION only"; saved ~30 min + prevented redundant idempotent ALTER TABLE). **Discipline canon stays at 18** — Rule 18 codified at 3d76e6c session-start; no new codifications in Group A; spec-composition-recon graduates from soft candidate to mandatory codification at next discipline canon review (5 confirmed instances in a single arc; pattern stable). **Active parking-lot count 164 → 174 (+10 / -0 per ROADMAP authoritative)**. 52nd run of pre-push CI status check discipline (Sub-Step A pre-commit verification; no push yet per HARD GUARD). **Group C — forgot-password full build (Findings 5+6, ~5-7h) unblocked next**; Manual QA Checks 4-14 resumption → F2 docs amendment → F3 production deploy chain unblocked.

- [x] **F2 EXTENDED — Tier 2 audit_log RLS policy SHIPPED + Tier 3 surfaced + RLS Audit Arc planned (2026-05-06)**. F-arc's continuation work; substantive arc structure shift. **Tier 2 SHIPPED at `d44e6ca`** — migration 0017 audit_log INSERT policy + COMMENT correction reconciling Nischal's PR #96 architectural drift via Path B. Original audit_log RLS gap from PR #94 (the role swap to `authenticated` activated RLS on audit_log; table had RLS enabled with zero policies per migration 0011 line 60; 7 audit emission call sites in withAuthContext-wrapped server actions hit "new row violates row-level security policy for table audit_log" + transaction poisoning) CLOSED. CI red on `9049e72` (`[invite.created] audit_log insert failed` × 3 occurrences) resolved on `d44e6ca` — e2e d1 happy-invite + d4 Path A FULL + d5 State A all PASS post-Tier-2; pgtap 7/7 file suites green including new `test_migration_0017_audit_log_insert_policy.sql` (6/6 scenarios a-f). **Mid-push collision detected** with PR #96 (Nischal, `f42ef3e`): Nischal's migration 0016 (`0016_audit_log_waitlist_lockdown_comments.sql`) shipped two `COMMENT ON TABLE` statements documenting audit_log + waitlist_approvals as service-role-only, generated against the migration 0011 compose-time invariant which became false after F1 emissions + PR #94 role-swap activation. PR #96 was generated by Claude Code in another contributor's session without visibility into F1 or PR #94. **Path B reconciliation chosen**: (1) local rebase against origin/main picked up Nischal's 0016 + 6 dependent docs commits; (2) Lane's migration renumbered 0016 → 0017 with `meta/0017_snapshot.json` chaining onto Nischal's 0016 id `e523305d-6052-44e5-8adc-983e694e9c2a` + journal idx=17 entry (when=1778008849612 strictly greater than Nischal's 1778008848612 per Lane invariant); (3) SQL header amended with reconciliation block; (4) `COMMENT ON TABLE audit_log` appended at end of 0017 SQL to supersede 0016's now-incorrect service-role-only comment with the dual access pattern (authenticated INSERT under workspace + actor constraints; UPDATE/DELETE service-role-only); (5) Nischal's waitlist_approvals lockdown comment from 0016 stays intact and uncontested. **Migration 0017 policy** (Q-T2-1 lock — tighter variant): `audit_log_insert_for_own_workspace` allows authenticated role to INSERT when workspace_id satisfies `is_current_org_member` (re-uses SECURITY DEFINER from migration 0005, consistent with 4+ existing policies) AND (`actor_user_id IS NULL` for system events OR `actor_user_id = current_app_user_id()` preventing audit log spoofing). Helper choice canon-16 catch at compose time: uses `public.current_app_user_id()` not `auth.uid()` because Lane sets `app.current_user_id` GUC via `withDbSession`, not `request.jwt.claim.sub`. **Tier 3 surfaced post-Tier-2-push**: CI on `d44e6ca` is RED on a different surface than Tier 2. **4 e2e tests fail**: d1-members `happy-remove` (member row stays visible after 15s + 2 retries), d2-ownership `submit-redirect` + `audit-event-recorded` (TimeoutError waitForURL × 3 retries each), d3-leave-workspace `member→signup` (TimeoutError + test timeout 30s × 2 retries). d3 owner-blocked test (read-only path) PASSES — confirming Tier 2 audit_log fix worked; only mutation-path tests fail. **Working hypothesis**: PR #94's role swap activated migration 0005's profiles UPDATE policy with `WITH CHECK (is_current_org_member(org_id) AND (id = current_app_user_id() OR current_app_role() = 'admin'))`. `current_app_role()` reads `profiles.role` (functional enum: pm/designer/developer/lead/admin). Lane convention codified post-migration-0005 (Part 19 + WORKING-RULES C4 enum-overlap rule) uses structural `workspace_members.role` for admin discipline. Test fixtures use functional 'lead' for owners. When `removeMember` runs `UPDATE profiles SET leftAt = now() WHERE id = TARGET_USER`, policy's WITH CHECK fails because admin's `profiles.role = 'lead' ≠ 'admin'`; transaction poisoned; action fails silently; no UI update. Same class likely affects `transferOwnership` post-RPC reads + other mutations. **Per Path 3 lock (2026-05-06)**: NOT addressed as another tier-by-tier hotfix. Underlying gap is systematic RLS policy audit; substantive multi-session arc named **"RLS Policy Audit Arc"**. RLS Audit Arc planning session needed: read existing `DOCS BIG/docs/rls-audit.md` (has stale "BLOCKED on #71" preambles from before #71 closed via PR #94; needs refresh as first step); inventory all RLS policies across migrations 0005-0017; cross-reference against current Lane code's role-swap helpers + structural-vs-functional discipline; produce `docs/rls-audit-arc-spec.md`; lock approach (per-table fix vs consolidated migration). Estimated 1-2h planning; total RLS Audit Arc 4-8h across 2-3 sessions (TBD at planning). **Auth Arc Q-AUTH-4/5/6 lock decisions + Auth Arc spec authorship + Auth Arc fix groups (A → C → B) + Manual QA resumption + F2 docs amendment + F3 production deploy are now DOWNSTREAM of RLS Audit Arc work** — Auth Arc itself touches profiles + workspace_members + organizations heavily; running it before RLS audit reconciliation would compound the issue. F-arc CI baseline NOT YET RESTORED at session close; current red is Tier 3 surface, not Tier 2 (Tier 2 closed). **Working Rule 1 — 14th post-codification application** at Tier 2 reconciliation across 3 grain sizes simultaneously: (a) helper reuse — re-used `is_current_org_member` + `current_app_user_id` SECURITY DEFINER helpers from migration 0005 instead of duplicating logic (migration 0017 is 88 LOC; duplicated-helper variant would have been 200+ LOC and inconsistent with 4+ existing policies); (b) verification-surface inventory — recognized that existing e2e suite (d1-members + d2-ownership + d3-leave-workspace) already covers 5+ of 7 affected audit_log call sites at action-layer integration; Q-T2-3 satisfied by combining pgtap (policy semantics) with existing e2e (action-layer integration); no new test code beyond pgtap regression; (c) doc-surface inventory — recognized that `DOCS BIG/docs/rls-audit.md` already exists with `BLOCKED on #71` preambles, suggesting an intended-but-incomplete RLS audit reusable as the RLS Audit Arc starting point. Pattern continues across 14 applications operationally consistent. Application also extends rule's grain-size: a single arc applied the discipline at three distinct interfaces (helper-level, test-suite-level, doc-surface-level). **Canon-16 sub-class B — 9th + 10th + 11th instances**: 9th = auth.uid() vs current_app_user_id() helper-choice catch at compose time (Supabase convention vs Lane runtime GUC; auth.uid() would have returned NULL in Lane runtime and rejected every non-NULL actor_user_id INSERT; substituted current_app_user_id() which reads GUC first, falls back to JWT claim, covering both contexts); 10th = pgtap scenario (c) invariant assumption corrected (test initially assumed Lane uses workspace_members for membership check; reality is profile.org_id source-of-truth pattern; test corrected to test "user with no profile" boundary; policy unchanged for consistency with 4+ existing policies); 11th = PR #96 COMMENT ON TABLE audit_log durable-database-state documentation drift (compose-time-true at migration 0011, became false after F1 + PR #94; Tier 2's COMMENT correction supersedes it). **Canon-16 surface widened from "code as source-of-truth" to "all durable artifacts as source-of-truth interfaces"** — including durable database-side documentation (COMMENT ON TABLE/COLUMN/FUNCTION) that future readers and tools (psql \d+, Supabase Studio, Drizzle introspection) treat as authoritative. Empirical case at 17 instances total. **Mid-session collaborator-PR collision — 3rd documented instance with most consequential collision yet (codification trigger reached)**. 1st: April 19 pre-A1 5-PR reconciliation. 2nd: PR #94 downstream impact requiring Tier 2 fix. 3rd: PR #96 collision with this session's draft migration 0016. Pattern: Claude Code sessions across team members compose against context windows that don't include each other's recent work; whoever pushes first sets architecture; whoever pushes second has to reconcile. Architecture-sensitive surfaces (migrations, RLS policies, schema, durable in-database state) are particularly affected. Possible WORKING-RULES addition at next discipline canon review: "pre-composition recon must include `git fetch + git log origin/main` to surface recent collaborator commits on architecture-sensitive surfaces." **Discipline canon stays at 17** — no new codifications; Working Rule 1 + canon-16 got empirical-case strengthening in-place. 7 parking-lot adds (count 160 → 167): F2 EXTENDED Tier 2 ship + Tier 3 surface narrative; RLS Audit Arc planning needed; mid-session collab-PR collision 3rd instance + codification candidate; canon-16 9th + 10th + 11th instances narrative + surface widening; PR #96 COMMENT supersession; rls-audit.md status-refresh need; CI red on Tier 3 surface at session close. **F-arc continuation status**: F1 closed; F2 EXTENDED scope shipped 2 P1 fixes (May 5) + Tier 1 CI hotfix (May 5) + Auth Arc planning (May 5) + Tier 2 reconciliation (May 6); Tier 3 surface OPEN; RLS Audit Arc planned as next major work. 2 commits this session: `d44e6ca` Tier 2 substantive (4 files +5475/-1: migration 0017 + meta + journal + pgtap) + this docs commit. 47th run of pre-push CI status check discipline (push-to-fix-red-CI variant continues; honest framing — F-arc CI baseline still not restored at session close). **RLS Audit Arc planning → docs/rls-audit-arc-spec.md → policy fixes → e2e green → Auth Arc Q-AUTH-4/5/6 → Auth Arc spec → Auth Arc fixes (A → C → B) → Manual QA resumption → F2 docs amendment → F3 PART 0** chain.

- [x] **F2 EXTENDED — manual QA findings + Tier 1 CI hotfix + Auth Arc planning (2026-05-05)**. F-arc's second item, extended scope. F2's original "0 P0/P1; docs-only" close framing (May 4) was structurally premature; manual QA execution on May 5 surfaced 8 findings: 2 P1 fixes shipped within F2 + 6 additional findings consolidated into a multi-session Auth Arc + 1 Tier 1 CI hotfix. **Fix 2 shipped at `2c69af9`** — Resend response destructure to surface API rejections. Root cause: `lib/email/index.ts:110` awaited `resend.emails.send()` without destructuring SDK v3+'s `{data, error}` return shape; Resend doesn't throw on validation errors (invalid from domain, rate limit, blocked recipient) — returns `{data: null, error: {...}}`. The previous try/catch only caught network/client exceptions; API-validation rejections were swallowed silently. Bug surfaced when 4 email-triggering actions succeeded in UI but Resend dashboard showed zero entries. Compound cause: `EMAIL_FROM=hi.nikhilsharma@gmail.com` (Gmail address violates Resend sender policy — Resend requires verified custom domain as 'from') + this silent rejection swallow at the chokepoint. Fix: destructure `{error}` from response; log explicit error block when error non-null; preserve try/catch for network/client exceptions. EMAIL_FROM updated to `Lane <notifications@uselane.app>` (.env.local user-side change; gitignored). End-to-end verified across all 3 surfaces (dev terminal clean; Resend dashboard entry visible; Gmail inbox received). **Fix 3 shipped at `3e25553`** — duplicate-pending-invite pre-check to avoid transaction-poison 500. Root cause: `app/actions/invites.ts` attempted INSERT without checking for existing pending row first; partial unique index `invites_unique_pending_per_email_org` from migration 0013 caught duplicate at DB level, but the constraint violation aborted the Postgres transaction; outer try/catch caught the error and returned `{error: "Failed to create invite"}`, but `withDbSession` transaction wrapper at `db/user.ts:67` then attempted COMMIT on the aborted transaction, which Postgres rejected, rethrowing the original PostgresError past the action layer to React's error boundary — surfacing as a 500 to the user instead of the friendly inline error. Fix: query for existing pending invite (matching the partial unique index condition: same email + org + acceptedAt IS NULL) before INSERT. If found, return structured user-facing error with friendly copy. INSERT proceeds only when no pending invite exists. Pre-check happens before any state-changing operation; no transaction context to poison. **Tier 1 hotfix shipped at `06485d0`** — CI Node 20 → 22 across all GitHub workflows (9 occurrences across 3 files: ci.yml, preview-smoke.yml, security.yml). Hotfix to unfreeze main after Dependabot PR #93 (`a3896df`) bumped `@supabase/supabase-js` to a version requiring native WebSocket; Node 20 lacks native WebSocket; all 24 Playwright e2e tests crashed at fixture setup (createTestUser → createSupabaseAdmin → createClient) on CI; local unaffected because dev runs Node 22.22.1. Local Node 22 + post-Dependabot dependency tree verified clean: npm ci (992 packages) + tsc --noEmit + npm test (218/218) + npm run build all green. **Tier 1 CI status at session close: PENDING** — first CI run on `06485d0` cancelled when PR #94 (`6b4e17a`) superseded it; CI on `6b4e17a` queued at session close due to extended GitHub runner-pool exhaustion (transient infrastructure; not Lane code). Re-verify at next session start before any further commits. **Auth Arc planning session conducted** as multi-session structured arc (mirrors F1 substantive arc shape: spec → diagnostic → batched fixes → verification). Code-read at planning confirmed 4 of 6 Auth Arc root causes without user-paste needed. **Findings 1+2 P0 chained**: seed-sample-team.ts:121 inserts profile rows with randomUUID() ids that violate profiles.id → auth.users(id) FK from migration 0011_steady_fixer.sql; seed code (synthesized UUIDs, no auth.users backing) predates the FK addition; inline comment at line 118 was source-of-truth at compose time but became false after migration. shell-data.ts:80 redirects when onboarded_at IS NULL; chained with Finding 1 — seed crash at onboarding-flow.tsx:152-159 prevents setStep(3) → markOnboardingComplete; onboarded_at stays NULL; next login re-redirects to onboarding; infinite loop. **Findings 5+6 P1**: /login missing forgot-password link confirmed via login/page.tsx read; no /forgot-password or /reset-password routes exist (file-tree inventory). **Findings 3+4**: pending Resend dashboard paste at Auth Arc Phase 1 diagnostic. **Group structure locked**: A (onboarding bootstrap, Findings 1+2, ~3-4h, ~150-200 LOC + ~80 LOC tests) → C (forgot-password full build, Findings 5+6, ~5-7h, ~280-320 LOC + ~230 LOC tests) → B (ownership emails, Findings 3+4, ~1-2h, ~40 LOC); total ~9-13h across 2-3 sessions. Ordering rationale: A unblocks user login + onboarding chain (immediate end-of-pain); C makes future sessions resilient to lockouts; B is independent + lower priority. **5 of 8 Q-AUTH locks**: Q-AUTH-1 stay Supabase Auth (no migration; would invalidate ~15h of recent work + 60 pg-tap assertions + 24 e2e tests); Q-AUTH-2 standard email + token-based recovery (Supabase Auth's built-in `resetPasswordForEmail()` + `updateUser()`); Q-AUTH-3 per-IP rate limit via Upstash (E4 pattern, ~10 LOC mirror of `_signupLimiter`) + Resend per-email rate limit (defense in depth); Q-AUTH-7 email verification stays optional; Q-AUTH-8 scope = Findings 1-6 + login UX + recovery flow + onboarding bootstrap; out-of-scope = SSO, 2FA, social login, account deletion, profile editing, email verification toggle. **3 deferred to fresh-attention decision session per Path Y**: Q-AUTH-4 sample-team profiles FK strategy (3 architectural options: relax FK with nullable variant, separate sample_profiles table, or auth.admin.createUser with is_sample flag — each has different RLS/query/migration-0011 invariant implications); Q-AUTH-5 Finding 2 resolution mechanism (seed-fix-only vs ensureBootstrapped extension vs hybrid; plus existing-stuck-accounts remediation path); Q-AUTH-6 §5.6 idempotent dup-signup recovery verification (canon-16 verification before locking "no change needed"). **user-flows-spec gap analysis**: §5-§11 fully cover signup/invite/ownership/leave/remove. Auth Arc scope covers gaps: forgot-password recovery, login UX, onboarding bootstrap semantics, sample-team seed semantics, session management. `docs/auth-arc-spec.md` (next session deliverable) extends user-flows-spec; doesn't duplicate. Spec authorship deferred to fresh session per Path Y. **Working Rule 1 — 13th post-codification application**: Auth Arc planning inventoried existing auth infrastructure (5 routes /login + /signup + /invite/[token] + /auth/callback + /onboarding; 3 server actions auth + invites + onboarding + seed-sample-team + clear-sample-team; 5 lib utilities auth-context + bootstrap-access + supabase/{server,client,admin} + dashboard/shell-data; 3 RPCs bootstrap_organization_membership + accept_invite_membership + transfer_workspace_ownership). Pattern continues across 13 applications. The recon's value is particularly clear here: planning composition could have composed against "we need to build all of this" assumption; recon revealed substantial existing infrastructure to extend rather than rebuild. Auth Arc scope reduced from "multi-week build" to "~9-13h fix arc" specifically because most plumbing already exists. **Canon-16 (Verify runtime behavior at recon time) — sub-class B 6th + 7th instances**: F2 manual QA's Findings 1+2 are particularly notable. Finding 1's root cause: seed-sample-team.ts:121 had an inline COMMENT that was accurate when written but became false after migration 0011 added the profiles.id → auth.users(id) FK. The comment was the source-of-truth at compose time; canon-16 rule operates at exactly this interface (verify runtime behavior, not cached comments). Empirical case at 7 instances; canon-16 expansion validated. **Discipline canon stays at 17** — no new codifications; Working Rule 1 + canon-16 got empirical-case strengthening in-place. 9 parking-lot adds (count 151 → 160): Q-AUTH-4/5/6 deferrals + Tier 1 CI verification status PENDING + Auth Arc 6 findings with diagnosis status + Manual QA execution state at session close (2/14 fully verified — Checks 1, 2 — though 2 surfaced P0; 1/14 partial — Check 3 sender missing; 11/14 not executed — Checks 4-14 blocked by Auth Arc Group A) + deferral-chain operational pattern 2nd definitive instance + 3rd forming + composition-draft-vs-production-reality drift class 7 instances total + Working Rule 1 13th application. **F-arc continuation status**: F1 closed at `0e3ec45`; F2 EXTENDED scope shipped Fix 2 + Fix 3 + Tier 1 hotfix + Auth Arc planning artifacts; final F2 docs amendment blocked on Auth Arc Group A shipping (changes F2 narrative from "0 P0/P1; docs-only" to "2 P1 fixes + 6 findings into Auth Arc + manual QA partial-execution"); Auth Arc unblocks Manual QA resumption (Checks 4-14) → F2 close → F3 PART 0 (per Q-F2-7 hard-gate); F3-F5 + Week 8 GTM behind Auth Arc Group A + Manual QA + F3 per strict dependency chain. 4 commits this session: `2c69af9` Fix 2 + `3e25553` Fix 3 + `06485d0` Tier 1 hotfix + this docs commit. PR #93 (`a3896df` Dependabot batch) + PR #94 (`6b4e17a` role-swap re-apply at #75) external commits noted. 42nd run of pre-push CI status check discipline; status pending at session close (NOT push-on-red because no code change in this docs commit). Spec authorship of `docs/auth-arc-spec.md` deferred to fresh-attention session per Path Y. **Auth Arc planning continuation → docs/auth-arc-spec.md → Phase 1 diagnostic → Group A → Manual QA resumption → F3 PART 0** chain.

- [x] **F2 — Manual residual QA + issue triage close (2026-05-04)**. F-arc's second item; **0 P0/P1 candidates surfaced from F1 introspection**. F2 came in as docs-only with the substantive "fixes" being introspection findings that confirmed nothing needed fixing. 1 commit (this docs sync). F2 PART 0 inventoried CI status across all 4 F1 substantive arc commits (`f5c4588` d1-batch + `6a173a5` d4-batch + `abb6c56` d5-batch + `0e3ec45` F1 docs sync — all green on main; zero Playwright retries used across all 4 batches; ~5m30-42s CI runtime stable; no flakes; Playwright job at attempt 1 across all runs). Reviewed production-behavior findings from F1 batches: **G14 sign-out flow** confirmed deliberate UX via component header read at recon (`components/team/invite-email-mismatch.tsx` lines 17-19 documents fall-through to InviteSignupForm; spec §7.4 phrasing "Sign out and sign up with {invite_email} to accept" supports same-page transition); **§6.6 invalid-role test** confirmed defense-in-depth intentional (UI `<select>` enumerated values prevents invalid-role submission by design); **audit_log cleanup helper extension** pattern works as-is in d4-batch G7 test; **Supabase admin API transient flake** (1st instance d1-batch Step 7 LOCALLY) did NOT reproduce in CI; **lint baseline 29 → 30 shift** blocked on RLS umbrella migration scheduled for F-arc pre-customer security sweep. Parking-lot review for fix-now-vs-triage candidates: G3+G5+G12+G16 (4 F1 deferrals) all triage; §6.6 + audit_log cleanup + Supabase flake + coverage-depth-drift + branches margin all triage or tracking-only. **Net production-behavior fix candidates: 0.** Manual QA per Q-F1-3 hybrid lock DEFERRED to pre-F3 session per Q-F2-5 path b. **F1 manual residual QA pending** (~40-45 min: 5 testable emails real-rendered in Gmail — invite + signup_notification + ownership_transferred + member_removed; cron-driven emails (auto_promoted_to_owner + weekly_digest) deferred to F3 production smoke per Q-F2-3 + visual polish 8-screen scan + multi-tab session sanity + invite-link click-through). **Q-F2-7 hard-gate**: F3 PART 0 hard-gates on manual QA completion (F3 composition will not proceed without verified ~40-45 min QA completion). **Q-F2-8**: Manual QA produces small docs commit at completion (commit-history record of QA execution; CHANGELOG entry + ROADMAP `[x]` mark for Manual QA execution sub-item). 8 Q-F2 locks set at PART 0; held through close. **Working Rule 1's 12th post-codification application** — F2 PART 0 inventoried existing infrastructure for QA execution (Lane Dev Supabase, Resend dev mode, ENABLE_TEST_EMAIL_CAPTURE wired, test fixtures available, weekly-digest cron scheduled at `0 9 * * 5`, CI runtime stable). PART 0's scope-bounding compression validated empirically: F2 had 0 production-code fix candidates from F1 introspection. The inventory's value-shape extends to recon-only arcs (no composition output) where the rule's question is "what's already validated?" not "what's already shipped?" — both are scope-bounding inventories. **Canon-16 (Verify runtime behavior at recon time) — 2nd preventive case**: applied at F2 PART 0 Step 4a. G14 sign-out flow could have been a 4th behavior-drift instance but reading the component header at recon confirmed the `router.refresh()` in-place behavior is deliberate UX. **2 preventive cases recorded** (F1 d5-batch dual-tier validation; F2 G14 sign-out flow); pattern is "drift didn't manifest because the rule was applied at recon" — distinct from "drift manifested then fix-forward absorbed." Both are evidence; preventive cases are the silent ones. **3 parking-lot adds** (count 148 → 151): F2 manual QA pending pre-F3 execution (hard-gate at F3 PART 0); deferral-chain operational pattern 1st instance ("manual QA deferred at arc close" — track for 2nd-3rd instance to assess whether recurring deferrals warrant codification); Dependabot PR #93 failures defer to pre-launch triage where dep-bumps batch with RLS umbrella + ANTHROPIC_API_KEY 401 + DB pool exhaustion + getActivityLog cross-org leak. **Discipline canon stays at 17** — Working Rule 1 + canon-16 got empirical-case strengthening in-place; no new codifications. 36 runs of pre-push CI status check discipline (clean push-on-green at every F1 batch + this F2 docs sync). Spec drift NONE for F2 — no production code touched. F2 effort came in at ~1h actual (PART 0 + docs sync; no fixes needed; estimate was right-sized given empirical empty fix scope). Files (this docs commit): CHANGELOG.md + CLAUDE.md + DOCS BIG/docs/ROADMAP.md + DOCS BIG/docs/WORKING-RULES.md. **Manual QA execution → F3 PART 0** unblocked next.

- [x] **F1 substantive arc — Playwright expansion (2026-05-03)**. F-arc's first item; **Lock B applied** per Q-F1-1 (programmatic Playwright expansion preferred over manual clickthrough — empirical strengthening of Working Rule 9). 11 of 13 in-scope gaps closed across 3 substantive batches + this docs sync (4 commits total). Original PART 0 estimated F1 as ~2h manual QA against §5-§11; **PART 0 addendum's rigorous coverage-depth audit** (recursive Working Rule 1 application — read each Playwright spec in full to classify FULL_E2E vs PARTIAL_E2E vs sub-flow gaps) revealed 16 sub-flow gaps catalogued across 4 FULL + 6 PARTIAL flow-level coverage states. Q-F1-9 path b trim narrowed in-scope to 13 (deferring G3 waitlist-not-approved + G5 team-scoped invite + G12 §9.5 cases 1-3 action errors to pre-launch triage); G16 deferred for architectural reasons (page-level vs action-level audit emission for §7.3 invite.accept.blocked_duplicate_user). 4 commits: **`f5c4588` d1-batch** (4 files, +210/-7: app/actions/invites.ts +23 G6-A invite.created emission per §6.7 + e2e/d1-members.spec.ts G4 invite email content + G6 audit + G9 member-removed email + G11 admin_remove.succeeded audit + G15 invite-create blank-email validation + e2e/d3-leave-workspace.spec.ts G13 self_remove.succeeded audit + test/invites-actions.test.ts mock + assertion updates for new audit row); **`6a173a5` d4-batch** (2 files, +169/-2: app/actions/invites.ts +22 G7-A invite.accept.succeeded emission per §7.2 + e2e/d4-invite-accept.spec.ts G7 §7.2 FULL submit (form submit + 4 DB writes verification + post-submit /dashboard redirect) + G8 audit + G14 sign-out click + post-render verification + G16 deferral comment block); **`abb6c56` d5-batch** (1 file, +106: e2e/d5-signup.spec.ts State D G1 workspace name too long via DOM-evaluate bypass of HTML5 maxLength + State E G2 weak password via HTML5 validity.tooShort assertion); **this docs commit** (4 files: CHANGELOG + CLAUDE + ROADMAP + WORKING-RULES). **2 in-batch implementation closures** (G6-A + G7-A) per D5 fix-forward precedent; boundary refinement codified empirically: "size-small AND design-clear" warrants in-batch fold-in (~5-22 LOC single-emission-site additions); "design-required" warrants defer (G16's page-vs-action emission architectural choice). Both emissions use fire-and-forget `.catch()` per E4 audit_log integration precedent; both mirror Lane's documented single-event-per-call policy (codified at C2/C3/C4; .attempted variants intentionally omitted). **9 Q-F1 locks** (set at PART 0 + addendum, held across all batches): Q-F1-1 Lock B; Q-F1-2 Lane Dev Supabase; Q-F1-3 hybrid (e2e via ENABLE_TEST_EMAIL_CAPTURE); Q-F1-4 13 of 16 gaps in scope (path b trim); Q-F1-5 cron verification at F3; Q-F1-6 exit gate 0 P0/≤3 P1/CI green; Q-F1-7 per-spec-file batches; Q-F1-8 helper additions inline with first using-test; Q-F1-9 path b trim. **CANON-16 RULE EXPANSION** (this docs commit): heading rewritten "Print runtime types when verifying production code paths under programmatic smoke" → "Verify runtime behavior at recon time before composing against assumptions"; body restructured into "(A) Runtime type drift" + "(B) Production behavior drift" sections; **6 instances combined empirical case** across D-arc + E-arc + F1-arc (D5 metadata type-drift; D4 redirect type/behavior overlap; D-Playwright timestamptz type-drift load-bearing; E4 expiry-bug type-drift first non-arc-driven catch; F1 d4 G14 sign-out flow behavior-drift; F1 d5 dual-tier validation behavior-drift preventive case where pre-flight read prevented drift from manifesting). Canon stays at 17 — expansion is in-place strengthening, not new sub-bullet (Option A successful per the boundary criterion: rewording reads naturally without diluting actionability). **Working Rule 1's 8th-11th post-codification applications across F1**: 8th (F1 PART 0 — surfaced 16 of 20 test files + 7 e2e Playwright specs already shipped); 9th (F1 PART 0 addendum — recursive Rule 1 applied to coverage matrix, the rule's own validation when the inventory itself is a hypothesis); 10th (d1-batch — pre-flight caught 5 deviations: 1 implementation gap at G6 + 4 operational adjustments); 11th (d4-batch — pre-flight caught 2 implementation gaps + 1 architectural finding at G14 sign-out flow). Pattern across 11 post-codification applications now operational expectation. **CI quality gate dimension's 2nd-4th post-codification applications**: narrative shifts from E-arc's "growth at every application" (E1 +0.37% → E4 +2.15%) to F1 arc's "holds at every application" by design — F1 batches were predominantly e2e-only changes after the 2 in-batch implementation closures; e2e changes don't move unit-test-driven coverage measurements. Branches margin held flat at +2.22% across all 3 F1 substantive batches; rule's value extends from "drives growth" to "drives accurate projection of growth or hold under specific arc scope shape." **Branches margin growth narrative across all 5 arcs (E1 → F1 close)**: E1 +0.37% (thin floor post-fix-forward) → E2 +0.53% (+0.16%) → E3 +0.78% (+0.25%) → E4 +2.15% (+1.37% biggest single-arc growth) → F1 d1-batch +2.22% (+0.07% G6-A emission lifted) → F1 d4-batch +2.22% (flat — .catch branch offset) → F1 d5-batch +2.22% (flat — e2e-only). Cumulative +1.85% across 5 arcs. Resolution criterion >+3% buffer approaches but doesn't yet close at +2.22%; needs ~0.78% more growth — F2-F5 + future arcs may close it. **Coverage-depth-drift class — 2 instances tracked**: G6 d1-batch (§6.7 invite.created audit not emitted) + G7+G8+G16 d4-batch (§7.2 succeeded + §7.3 blocked_duplicate_user audits not emitted). Codification candidate at 3rd-instance trigger; tracked in parking-lot. **Composition-draft-vs-production-reality drift — 3rd instance** (G14 sign-out flow assumption — composition draft assumed redirect to /login; production reality is `supabase.auth.signOut() + router.refresh()` in place). Now subsumed under canon-16's behavior-drift sub-class via the rule expansion. **Working Rule 9 empirical strengthening**: Lock B's operationalization confirmed — once test infrastructure exists and pre-flight catches deviations, programmatic expansion is materially preferred over manual clickthrough for spec-compliance verification. ~6h actual vs original ~2h estimate; the +4h was spent on 11 e2e gaps + 2 implementation gap closures with comprehensive durable coverage. 217 unit + 24 e2e green at every batch; 35 runs of pre-push CI status check discipline cumulatively (clean push-on-green at every F1 batch — no push-on-red incidents since codification at C4 ship). **Discipline canon stays at 17** — canon-16 expansion is in-place strengthening; Working Rule 1 + canon-17 sub-bullet got empirical-case strengthening with F1 application narratives (no rule wording changes). 8 parking-lot adds (count 140 → 148): G3+G5+G12 path-b-trim deferrals + G16 architectural deferral + §6.6 invalid-role test deferral + audit_log cleanup helper extension candidate + Supabase admin API transient flake 1st instance + coverage-depth-drift class 2 instances (codification candidate). Spec drift NONE for F1 — all event_type strings + eventData shapes match documented C2/C3/C4 single-event-per-call drift policy. **F1 manual residual QA pending** (~30-45 min real-email-render + visual polish per Q-F1-3 hybrid lock; can roll into F2). **F2 (fix any P0/P1 issues from F1 manual residual QA + real-world Playwright surface; ~1-4h depending on issue count) unblocked next.** F3-F5 + Week 8 GTM behind F2.

- [x] **E4 — Rate limiting (2026-05-03) + Phase E 100% complete**. Phase E's fourth and final item; **7th post-codification application of Working Rule 1** + **1st post-codification application of canon-17 sub-bullet (CI quality gate inventory)** + **4th instance of runtime-type-drift rule with 1st non-arc-driven catch** + **2nd consecutive E-arc pre-push gap-closure**. Extended `lib/rate-limit.ts` (+140L) with 3 new sliding-window buckets per spec §4.8 (`_signupLimiter` 5/h IP, `_inviteCreateLimiter` 20/h owner, `_inviteAcceptLimiter` 10/h IP) + private `extractIp()` helper using `next/headers` `headers().get("x-forwarded-for")` with `"unknown"` sentinel + exported `ActionRateLimitResult` type ({rateLimited, retryAfter, error} | null per Q-E4-5; diverges intentionally from existing API-route NextResponse | null) + 3 new Server Action checkers (`checkSignupRateLimitAction`, `checkInviteCreateRateLimitAction(ownerId)`, `checkInviteAcceptRateLimitAction`). `app/actions/auth.ts` (+14L) signup rate-limit at function start with `console.warn` audit per Q-E4-7 (pre-workspace per D5 single-event-per-call precedent). `app/actions/invites.ts` (+77/-2L) `createInvite` rate-limit + audit_log INSERT inside withAuthContext callback (workspace_id from profile.orgId); `acceptInvite` rate-limit at function start with best-effort audit_log INSERT via `getInviteContext(token).catch(() => null)` for invalid-token graceful skip; **1-line expiry-bug fix-forward at line 198** matching `5e5f9ee` idiom (2nd instance of runtime-type-drift class — `new Date() > new Date(invite.expiresAt)` to coerce string to Date). New `test/rate-limit-buckets.test.ts` (NEW, 218L) — vi.hoisted Shape A pattern mocking @upstash/ratelimit + @upstash/redis + next/headers; 7 it blocks across 3 describe groups covering each checker's under-limit + at-limit branches + 1 IP-fallback test for "unknown" sentinel. **PART 0 recon confirmed 9 of 12 components already shipped** (lib/rate-limit.ts foundation with selectRateLimiterConfig + ensureLimiters lazy init, fail-closed-in-prod pattern, Upstash Redis client, sliding-window + prefix + 429 response patterns, caller integration pattern adapted from API routes, audit_log schema with text event_type, vitest + console-spy convention from test/rate-limit-config.test.ts, Server Action error-shape convention, next/headers IP extraction). E4's actual scope: 3 new checkers + 3 caller integrations + 1 new test. Estimate ~1h25m; actual ~1h45m including expiry-bug addendum. **CI quality gate dimension's 1st post-codification application** (canon 17 sub-bullet codified at E3 Commit 2): recon Step 5 projected ~9 new branches; implementation delivered **biggest single-arc margin growth across the E-arc**: branches 65.78% → 67.15% (+1.37%, vs E2 +0.16% / E3 +0.25%); statements 69.17% → 71.09% (+1.92%); functions 48.69% → 49.49% (+0.80%); lines 68.81% → 70.54% (+1.73%). Lines + Statements both broke 70% threshold for first time. **Branches margin growth narrative across the E-arc**: E1 +0.37% → E2 +0.53% → E3 +0.78% → E4 +2.15% (cumulative +1.78% across 3 arcs). Temporary CI fragility tracking item from E1 close (parking-lot 2026-05-02, resolution criterion: branches margin >+3% buffer) approaches resolution at +2.15%; needs ~0.85% more growth — F-arc may close it naturally. 8 Q-E4 locks all set at PART 0: (Q-E4-1) extend `lib/rate-limit.ts` single-file growth; (Q-E4-2) spec §4.8 verbatim values; (Q-E4-3) Lane prefix convention `lane:*` — principled drift from spec's `ratelimit:*` for cross-cutting consistency; (Q-E4-4) IP extraction inside checkers via `headers()` with "unknown" fallback; (Q-E4-5) Server Action return shape `ActionRateLimitResult` — surface-boundary adaptation; (Q-E4-6) 7 tests with full branch coverage; (Q-E4-7) console.warn for signup pre-workspace + audit_log INSERT for invite-create/invite-accept; (Q-E4-8) `Action` suffix for new checkers — type clarity at call sites. **Runtime-type-drift rule's 4th instance + 1st non-arc-driven catch**: latent bug at `app/actions/invites.ts:198` caught while reading acceptInvite for rate-limit integration, NOT during deliberate type-drift verification. Rule's value extends from "deliberate verification work catches type drift" to "alert reading discipline catches type drift" — once the rule is internalized, the specific patterns (Drizzle Date type vs postgres-js string return for timestamptz; void typed redirect that throws; JSONB metadata reads returning string-encoded values) become recognizable in any code-review context. Codification → discipline internalization is the rule's medium-term value trajectory. **Working Rule 2 application — 2nd consecutive E-arc pre-push gap-closure** (E3 Test 8 + E4 expiry fix-forward): both gap closures shipped as part of substantive Commit 1, NOT as separate fix-forward commits after CI red. Discipline shift from E1's fix-forward pattern to E3-E4's pre-push gap-closure pattern empirically observed across 2 consecutive arcs; codification candidate at 4th independent instance per codify-at-3-or-4 precedent (currently 2; needs 1-2 more). Arc shipped 2 commits: **Commit 1 (`25d7863`)** 4 files +447/-2 lines, all 7 new tests passing in CI green on first push (no fix-forward needed). **Commit 2 (this commit)** docs sync + 4 in-place rule strengthenings. **Discipline canon stays at 17** — no new codifications; Rule 1 + canon-17 sub-bullet + Print runtime types + Re-run full verification all got empirical-case strengthening in-place. 31 runs of pre-push CI status check discipline cumulatively (no push-on-red incidents since codification at C4 ship). 4 parking-lot adds (count 136 → 140): branches margin growth narrative; pre-push gap-closure pattern 2nd instance; runtime-type-drift rule extends to alert-reading-discipline; operational note on parking-lot triage session timing pre-launch. Lint baseline shifted 29 → 30 (new `@/db` RLS-gap warning at invites.ts:7 for pre-auth audit_log INSERT; same Issue #42 tracked class). Spec drifts documented (both principled): `lane:*` prefix convention vs spec's `ratelimit:*` (Q-E4-3) + Server Action `ActionRateLimitResult` return shape vs API-route `NextResponse | null` (Q-E4-5). All other implementation matches §4.8 verbatim. **Phase E 100% complete (4 of 4 items shipped across 2 days, May 2 → May 3)**: E1 (Resend templates) + E2 (cleanup-invites cron) + E3 (resolve-orphans cron + canon ratchet 16 → 17) + E4 (rate limiting). **F1 (manual QA against §5-§11 on dev environment) unblocked next; ~2h estimate**. F2-F5 + Week 8 GTM behind F1 per the strict dependency. Pre-launch parking-lot triage session (~1-3h focused work) scheduled between F5 ship and Week 8 GTM.

- [x] **E3 — `/api/cron/resolve-orphans` (2026-05-03)**. Phase E's third item; **6th post-codification application of Working Rule 1** + **3rd deliberate application of CI quality gate dimension** + **CANON RATCHET 16 → 17** at this commit's WORKING-RULES.md edit. New `app/api/cron/resolve-orphans/route.ts` (226L) mirrors E2's `cleanup-invites/route.ts` canonical pattern with substantively richer logic: GET handler with `isCronRequestAuthorized` early-return → try/catch with raw SQL `NOT EXISTS` orphan detection (matches E2's `sql\`...\`` pattern) → per-orphan loop with try/catch isolation per Q-E3-5 → earliest-admin select via `asc(workspaceMembers.createdAt)` (Lane has no `joined_at` column; spec's "earliest-joined" maps to createdAt) → 2 updates (workspace_members role flip + organizations.ownerUserId mirror per spec §4.4 invariant) → audit_log insert with `event_type: 'ownership.auto_promoted'` and `event_data.alternatives` per Q-E3-7 (admins.slice(1) BEFORE the role flip so the array reflects original admin set) → recipient profile lookup → `await + .catch()` email send per Q-E3-4 (cron blocks on Resend timing but errors don't cascade) → structured per-orphan results response. New `sendAutoPromotedToOwnerEmail` wrapper in `lib/email/index.ts` (+39L) using `sendEmail` chokepoint with `templateName: "auto_promoted_to_owner"`; recipient passed as param (not env-driven). New `test/resolve-orphans.test.ts` (439L) — vi.hoisted Shape A pattern + chainable factory helpers (selectChain, selectChainThrows, mutateChain, mutateChainThrows) for thenable Drizzle chain mocks across 5 sequential db chains; 8 it blocks covering all branches. `vercel.json` schedule entry `0 4 * * *` (daily 4am UTC, 1h after cleanup-invites for sequential nightly batch). **PART 0 recon confirmed 11 of 15 components already shipped** (cron auth helper, vercel.json mechanism, E2's cleanup-invites pattern, E1's autoPromotedToOwnerEmail template, sendEmail chokepoint, audit_log schema with text event_type, workspace_members + organizations + profiles schemas, B4's `orphaned_workspaces` view at migration 0015 handling no-admin fallback automatically, vitest infrastructure, LANE_FOUNDER_EMAIL env var). E3's actual scope: 1 new route + 1 new wrapper + 1 new test + vercel.json entry. Estimate ~2h held; actual ~1h45m including Test 8 addendum + CI verification. **CI quality gate dimension's 3rd deliberate application**: recon Step 8 projected 9-10 new branches with explicit math (~7-8 in cron route + ~2 in wrapper); implementation delivered. **Coverage margins all expanded**: statements 67.96% → 69.17% (+1.21%), branches 65.53% → 65.78% (+0.25% — thin-margin floor grew), functions 48.12% → 48.69% (+0.57%), lines 67.57% → 68.81% (+1.24%). 7 Q-E3 locks all set at PART 0: (Q-E3-1) `0 4 * * *` daily 4am UTC; (Q-E3-2) skip no-admin workspaces silently — orphaned_workspaces view surfaces them for manual intervention per spec §12.5; (Q-E3-3) `'ownership.auto_promoted'` event_type plain text in audit_log, no enum migration; (Q-E3-4) await + .catch() email pattern verified empirically by Test 8 addendum; (Q-E3-5) per-workspace try/catch isolation; (Q-E3-6) 6-7 tests minimum + Test 8 = 8 total; (Q-E3-7) event_data.alternatives = full joined-order admin array verified by Test 5 with 4-admin scenario. **Working Rule 2 application**: Test 8 added pre-push at synthesis review when Q-E3-4 verification gap was identified (mockSendEmail.mockRejectedValueOnce → response.status === 200 + results[0].status === "promoted" + console.error logged); discipline shift from E1 fix-forward pattern (synthesize → catch gap at review → addendum → push green vs synthesize → push → CI red → fix-forward). Re-ran full verification post-addition. **CANON RATCHET 16 → 17**: CI quality gate dimension codified at this commit's WORKING-RULES.md edit as new "CI quality gate inventory" sub-bullet under Pre-edit composition discipline. 3-instance threshold met (E1 discovery + E2 + E3 deliberate applications). Empirical pattern — branches margin growth E1 +0.37% → E2 +0.53% → E3 +0.78% across 2 arcs (cumulative +0.41% growth) validates the rule's value: prevented E1's gate-failure mode from recurring. Sibling expansion to Recon-finding-of-already-shipped-infrastructure: where that rule covers what already exists in the codebase that gates scope, this rule covers what gates the codebase that affects shippability. Both are PART 0 inventory disciplines. **Working Rule 1 empirical case also strengthened in-place** with 6th-post-codification-application paragraph (no rule wording change). 29 runs of pre-push CI status check discipline cumulatively (no push-on-red incidents since codification at C4 ship). 3 parking-lot adds + 1 resolved-via-codification (count 134 → 136): chainable factory pattern for Drizzle chain mocks (1st instance, track for reuse); branches margin growth narrative empirical case (track until +3% buffer reaches resolution criterion); pre-push test addendum pattern (1st instance, track for 2-3 more before codifying); E2-close "CI quality gate dimension PART 0 application discipline" entry resolved by canon ratchet. Spec drift NONE — clean implementation match against §12.5 (lines 1071-1094) including alternatives capture per spec line 1094 honesty note. **E4 (rate limiting per spec §4.8 — signup, invite-create, invite-accept endpoints; existing `lib/rate-limit.ts` per session memory has `checkAiRateLimit` + `checkGeneralRateLimit`; E4 PART 0 will inventory whether spec calls for new buckets or extends existing) unblocked next; ~1.25h estimate.**

- [x] **E2 — `/api/cron/cleanup-invites` (2026-05-03)**. Phase E's second item; **5th post-codification application of Working Rule 1** + **2nd deliberate application of CI quality gate dimension** at PART 0. New `app/api/cron/cleanup-invites/route.ts` (54L) mirrors `alerts/route.ts` canonical pattern: GET handler with `isCronRequestAuthorized(req.headers.get("authorization"), process.env.CRON_SECRET)` early-return → try/catch with `db.delete(invites).where(lt(invites.expiresAt, sql\`now() - interval '30 days'\`)).returning({ id: invites.id })` → structured `NextResponse.json({ ok, deletedCount, firedAt })` on success / 401 / 500 db_unavailable. Database-side `now() - interval '30 days'` predicate (Postgres-native interval arithmetic) avoids cron-runner-vs-database clock skew per Q-E2-3 lock. Schedule entry `0 3 * * *` (daily 3am UTC, off-peak from existing 8-9am UTC cluster). New `test/cleanup-invites.test.ts` (162L) — vi.hoisted Shape A pattern, 4 it blocks covering all branches (unauthorized / zero-rows / N-rows / db-error), full branch coverage gate per Q-E2-4 lock. **PART 0 recon confirmed 7 of 10 components already shipped** (cron auth helper, vercel.json mechanism, schema, env wiring, vitest infra, cron-auth test pattern reference, Drizzle delete chain pattern). E2's actual scope: 1 new route + 1 new test + vercel.json entry. Estimate ~1h held. **CI quality gate dimension's 2nd deliberate application**: recon Step 7 explicitly projected 4 new branches needing 100% coverage to maintain +0.37% margin floor; implementation delivered exactly that. **Coverage margins all expanded**: statements 67.49% → 67.96% (+0.47%), branches 65.37% → 65.53% (+0.16% — thin-margin floor grew), functions 47.84% → 48.12% (+0.28%), lines 67.07% → 67.57% (+0.50%). 4 Q-E2 locks all set at PART 0: (Q-E2-1) hard DELETE per spec verbatim, no FKs TO invites verified; (Q-E2-2) `0 3 * * *` daily 3am UTC; (Q-E2-3) GET method matching 3 of 4 existing crons + structured response shape + database-side predicate; (Q-E2-4) 4 tests minimum vi.hoisted Shape A with full branch coverage gate. **Working Rule 2 mid-edit application**: tsc surfaced TS2493 'Tuple type [] has no element at index 0' errors on `mock.calls[N][M]` indexing pattern (default `vi.fn()` types `mock.calls` as `[][]`); fix-forwarded to `toHaveBeenCalledWith(expect.anything())` and `toHaveBeenCalledWith(expect.objectContaining({...}))` matchers — type-safe AND semantically equivalent. Re-ran full verification post-fix per Rule 2. Arc shipped 2 commits: **Commit 1 (`8f5e0c2`)** 3 files +220 lines, all 4 new tests passing in CI green on first push. **Commit 2 (this commit)** docs sync. **Discipline canon stays at 16** — no new codifications; Rule 1 empirical case strengthened in-place with 5th-instance + 2nd-CI-quality-gate-application paragraphs. 27 runs of pre-push CI status check discipline cumulatively (no push-on-red incidents since codification at C4 ship; 26th run was first time HEAD was expected GREEN AND was indeed green — default-expectation restoration after E1 fix-forward's RED-then-fix exception). 2 parking-lot adds (count 132 → 134): vitest mock typing convention via toHaveBeenCalledWith matchers (1st instance from E2 mid-edit fix-forward; track for 2-3 more occurrences) + CI quality gate dimension PART 0 application discipline (2nd application; track for 3rd-instance trigger before codification — likely as Rule 1 sub-bullet expansion). Spec drift NONE — clean implementation match against §12.3 + line 1319 (hard DELETE, 30-day cutoff, daily nightly schedule, no audit_log entry, no notification email, idempotent). **E3 (resolve-orphans cron — auto-promote earliest-joined admin in owner-less workspaces; consumes E1's `autoPromotedToOwnerEmail` template) unblocked next; ~2h estimate.**

- [x] **E1 — Resend email templates (2026-05-02)**. Phase E's first item; first arc to apply Working Rule 1 post-codification. `lib/email/templates.ts` gains 2 net-new templates (`autoPromotedToOwnerEmail` per spec §12.5 + `signupNotificationEmail` per spec §4.8/§5 / Q-E1-5 lock); `lib/email/index.ts` gains `sendSignupNotificationEmail` wrapper using **`sendEmail` chokepoint** (deliberate choice over the `!resend` early-return drift in `sendFigmaDriftEmail` + `sendWeeklyDigestEmail` so test capture works uniformly); `app/actions/auth.ts` gains a fire-and-forget `void sendSignupNotificationEmail(...)` call after audit_log insert, before `revalidatePath` + `redirect`. **Working Rule 1's first post-codification application** caught 3 of 5 spec'd templates already shipped at C-arc (`inviteEmail` at C1, `ownershipTransferredEmail` at C3, `memberRemovedEmail` at C4) — E1's effective scope reduced from "build 5 templates" to "build 2 net-new + caller integration + smoke test" (~10 min recon cost, ~1.5-2h saved). 5 Q-E1 locks captured at PART 0 before composition: (Q-E1-1) `LANE_FOUNDER_EMAIL` env var with no fallback to `EMAIL_FROM` (semantically wrong: EMAIL_FROM is sender, not recipient); (Q-E1-2) `inviteEmail` spec drift §6.4 accepted-as-shipped, parking-lotted; (Q-E1-3) plain-text fallback Lane-wide hardening parking-lotted (industry standard `text + html`); (Q-E1-4) new templates use `{subject, html}` shape, existing 9 string-return templates unchanged, full refactor parking-lotted alongside Q-E1-3; (Q-E1-5) `signup_notification` copy locked. Arc shipped 3 commits: **Commit 1 (`fb0a1d8`)** 6 files, +184/-1 — templates + wrapper + caller integration + `.env.example` placeholder + `.env.local` value (gitignored) + `.github/workflows/ci.yml` CI sentinel `founder@e2e.lane.test` (beyond original prompt scope so CI fully exercises the new assertion path) + `e2e/d5-signup.spec.ts` State A extension with 6 expect() assertions on captured email. **Fix-forward (`43c62e6`)** 1 file, +246 — `test/email-templates.test.ts` (NEW): 1 describe block + 15 it blocks (13 templates × 1 each + weeklyDigestEmail × 2 for isFirstDigest branches + handoffEmail × 2 for figmaUrl truthy/null); sentinel `_X9` suffix throughout; spec line 1318 testing intent honored. **Commit 2 (this commit)** docs sync. **Recon-debt class expansion: CI quality gate dimension (1st surfacing).** Working Rule 1's codified wording covers runtime infrastructure inventory; E1 surfaced a parallel dimension — CI quality gates (coverage thresholds, branch protection, lint baselines) that gate "shippable" but aren't part of the codebase's runtime surface. E1 PART 0 inventoried test infrastructure but didn't surface vitest's coverage thresholds in `vitest.config.ts`; Commit 1 shipped functional code that broke CI on the coverage gate (`lib/email/templates.ts` had been at 0% coverage since C-arc; +91 lines pushed global aggregate below 65% threshold for first time). Fix-forward at `43c62e6` (`test/email-templates.test.ts`) lifted templates.ts to 100% lines/functions, 53.33% branches; restored global aggregate to 67.49%/65.37%/47.84%/67.07% above 65/65/40/65 gates. Tracked for 3rd-instance trigger before codifying as Rule 1 sub-bullet expansion. **Recon-debt class expansion: spec testing intent vs Commit prompt testing approach (2nd instance, generalizing from D-Playwright Commit 1's global-setup architectural mismatch).** Spec line 1318 explicitly required "a single integration test that calls each template with sample data and asserts the output contains the right substitutions"; E1 Commit 1 prompt's Step 6 leaned on e2e D5 State A extension as primary smoke; template-level unit smoke required by spec was missed. Tracked for 3rd-instance trigger. **Pre-push CI status check rule strengthened (24th-run nuance, in-place).** First time HEAD was expected RED — at fix-forward push, discipline applied "verify failure mode matches diagnosis before assuming the push fixes it" (CI failed on coverage gate at fb0a1d8 = matched diagnosis; pushed fix-forward; would have surfaced if failure had shifted). 25 runs of discipline cumulatively (no push-on-red incidents since codification at C4 ship). **Branches coverage margin thin at +0.37% above 65% threshold post-E1.** Statements +2.49 / Functions +7.84 / Lines +2.07 are comfortable; branches at 65.37% is fragile. Tracked as temporary CI fragility until buffer grows past ~3% through proportional test coverage in E2-E4 + F-arc. **Operational secret rotation discipline established and applied.** During E1 Commit 1 pre-flight reads on `.env.local`, `RESEND_API_KEY` value surfaced twice in Claude Code session context (line 10 grep + Edit anchor read at line 11) and `CRON_SECRET` value surfaced once. Per CLAUDE.md Part 19, both rotated 2026-05-02 in both `.env.local` (Lane Dev) and Vercel production environment per user verification. Future application: any AI-tool session that touches `.env.local` or any env-var-bearing file should treat all surfaced secrets as compromised and rotate after session end. Tracked as ongoing operational discipline (parking-lot, not a working rule). 14+ recon-debt class catches across C+D+E arcs. **Discipline canon stays at 16** — Rule 1 + Pre-push CI status check rule both got empirical-case strengthening in-place (no rule wording changes); first arc to demonstrate canon's value through actual application rather than post-finding codification. Active parking-lot count 124 → 132 (+8 / -0). Files shipped: `lib/email/templates.ts` (+91), `lib/email/index.ts` (+45), `app/actions/auth.ts` (+12), `.env.example` (+5), `.github/workflows/ci.yml` (+6), `e2e/d5-signup.spec.ts` (+26), `test/email-templates.test.ts` (NEW 246L). **Phase E item 1/4 complete.** E2 (cleanup-invites cron — single new route + SQL query + test, ~1h estimate) unblocked next.

- [x] **D-Playwright infrastructure — e2e harness productionized (2026-05-02)**. The arc that closes Phase D end-to-end. Productionizes the validated programmatic-smoke pattern (D4 first data point, D5 second) into durable `e2e/d{1-5}.spec.ts` files. **Phase D + D-Playwright FULLY COMPLETE at this commit.** Arc shipped 4 commits: **Commit 1 (`3c7c3c8`)** shared `e2e/helpers/test-fixtures.ts` (NEW, 301 lines) exporting createSupabaseAdmin / createTestUser / createTestWorkspace / createTestInvite / signIn / cleanupTestUser / cleanupTestWorkspace — every test user uses `@e2e.lane.test` domain for global-teardown sweep. New `e2e/d1-members.spec.ts` (158 lines, 3 tests) closes D1 Commit 3 deferred scope: happy invite (owner creates invite → row in DB), happy remove (admin soft-deletes member via C4 removeMember → workspace_members deleted + profiles.left_at set), owner-removal blocked (Remove button hidden on own row per members-list.tsx:89 condition). New `e2e/d2-ownership.spec.ts` (250 lines, 4 tests): owner-vs-member visibility (two-context parallel browsers test); transfer modal flow → /dashboard redirect; transfer success: both emails sent + audit event recorded (uses `waitForEmail` helper); §9.5 case 4 sole-owner blocked. `e2e/global-setup.ts` rewritten from 70 → 32 lines — folded Path α from D1's deferred Commit 3: removed `TEST_USERS` provisioning that violated the two-tier fixture model after recon-debt class catch (admin.listUsers can't see test-seed.sql FK-stub rows; admin.createUser then hits unique constraint when trying to provision against the FK-stubs). Now a no-op with comment block documenting the two-tier fixture model. `.github/workflows/ci.yml` +12 lines on e2e job: env wiring via GitHub Secrets (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, DIRECT_DATABASE_URL, ENABLE_TEST_EMAIL_CAPTURE). Mid-smoke fix during D2 composition: `button#confirm[role="checkbox"]` selector didn't match Lane's Base UI Checkbox rendered DOM; switched to `getByRole("checkbox")` (Playwright accessibility-shaped locator) — lesson: default to accessibility-shaped locators over CSS selectors. **Fix-forward (`bf04ea3`)** D1 happy-remove timeout 5s → 15s. Local 3/3 passed in ~13s; CI ran ~2.5x slower (29.9s for happy invite). Caught at first CI verification milestone post-Commit 1 push. Same class as D3 apostrophes (local-pass-then-late-assumption pattern) but in a different shape: a late assumption (local timing applies in CI) replaced a verified one. **Fix-forward (`5e5f9ee`)** **LATENT PRODUCTION BUG FIX** at `app/(auth)/invite/[token]/page.tsx`. Before: `const isExpired = new Date() > invite.expiresAt;` — always false because `expiresAt` was string-typed at runtime (postgres-js text representation of timestamptz) despite TypeScript declaring `Date`. The `>` comparison silently coerces the string to NaN, making the expired branch always fall-through. After: `const isExpired = new Date() > new Date(invite.expiresAt);` — coerces string to Date for valid numeric comparison. Bug latent since C2 ship (April 29); 5+ days latent in production but never fired because the expired branch was never exercised by any real user (no production invites had aged past their expiry by enough margin to manifest). **7th+ instance of "local verification subset of CI verification" pattern.** Caught by D-Playwright Commit 2 Path D smoke (deliberately constructed expired invite via `expiresInDays: -1` — single-shot insert at expired state to avoid the cross-connection visibility window between Drizzle UPDATE and systemSql read in the page render). Diagnostic process demonstrated real engineering judgment: assumption (Drizzle UPDATE visibility issue) → revised (connection pool semantics) → screenshot inspection → source read of `getInviteContext` → runtime type debugging via custom diagnostic script → identified TypeScript-says-Date-but-runtime-returns-string → 1-line production fix. **Commit 2 (`b12db7a`)** D3 + D4 + D5 specs (9 tests). New `e2e/d3-leave-workspace.spec.ts` (133 lines, 2 tests): owner sees inline-blocked message + Transfer link, no Leave button (spec §10.5); member opens modal → confirms → redirect to /signup + soft-delete state (spec §10.4 verbatim). New `e2e/d4-invite-accept.spec.ts` (227 lines, 4 tests, all paths A/B/C/D): Path A new user (signed-out) renders InviteSignupForm with readOnly email; Path B existing Lane user blocked (spec §7.3) with `.first()` for strict-mode (PartingTitle + body paragraph contain same text); Path C email mismatch (spec §7.4) with `.first()` for strict-mode; Path D expired invite uses `expiresInDays: -1` to insert already-expired (avoids the latent-bug-causing update-then-read connection visibility issue). New `e2e/d5-signup.spec.ts` (176 lines, 3 tests, States A/B/C): State A new email signup → /dashboard + audit event (uses Drizzle `profiles.email` lookup, not `admin.listUsers` due to pagination — Lane Dev > 50 e2e users accumulated); State B email already registered: spec error + Sign in link, no redirect (Q-D5-1); State C recovery pre-fill from raw_user_meta_data (exercises latent C1 middleware fix shipped at D5). **Commit 3 (this commit) — docs sync.** 4 files. **5 distinct catches at smoke validated the productionizing arc**: strict-mode locator violations (×2 at D4 Path B + Path C, fixed via `.first()`), update-then-read connection visibility (D4 Path D switched from insert+update to single-shot `expiresInDays: -1`), latent invite-expired production bug (`5e5f9ee` 1-line fix), admin.listUsers pagination (D5 State A switched to Drizzle `profiles.email` lookup), input names mismatch (caught pre-compose: prompt used `full_name`/`workspace_name`; actual SignupForm uses `fullName`/`orgName`). All 16 D-Playwright tests + pre-existing harness smoke = 20 Playwright tests green on CI at b12db7a (CI 7m25s, Security 42s, Playwright E2E 20 tests). **Two-tier fixture model now durable**: test-seed.sql FK-stubs stay for pg-tap (no GoTrue auth needed at SQL level — bare (id, email) auth.users rows satisfy FK references for assertion-time queries inside transactions); create-fresh-user-per-test for Playwright (real GoTrue users via admin.createUser + Drizzle inserts for supporting rows + cleanup in finally). The two tiers do not conflict — they exercise different test surfaces. e2e/global-setup.ts is a no-op with documenting comment block; per-test fixture creation lives in helper functions exported from e2e/helpers/test-fixtures.ts. **Three latent production bugs caught by programmatic smoke during the arc**: (a) D5 State C → latent C1 middleware redirect-loop bug (5 days latent, production-hidden by unreachable-state precondition); (b) D-Playwright Path D → latent invite-expiry comparison bug (5+ days latent since C2; expired branch never fired in production); (c) D-Playwright Path α → latent test-seed-vs-GoTrue mismatch (admin.listUsers can't see FK-stubs; never fired because no path tried admin API lookup). Three latent bugs across two arcs (D5 + D-Playwright) demonstrate that programmatic verification catches bugs in unreachable code paths normal usage doesn't exercise. **Discipline canon ratcheted 13 → 16** sub-bullets / top-level rules: 3 new codifications + Rule 9 empirical-case strengthening. **Recon-finding-of-already-shipped-infrastructure** sub-bullet under Pre-edit composition discipline (codified after 3rd independent instance: D4, D5, D-Playwright — A2a/A2b already shipped most of e2e infrastructure, original 3-4h estimate reduced to actual 1.5-2h). **Re-run full verification after any code edit between local-pass and push** sibling rule to Working Rule 10 (codified after 3rd instance: D3 apostrophes lint-vs-build, D5 auth-signup test mock orphan, D-Playwright Commit 1 D1 timing). **Print runtime types when verifying production code paths under programmatic smoke** top-level rule under "Verify before acting" section (codified after 3rd instance: D5 ensureBootstrapped metadata `unknown` → string, D4 acceptInvite redirect `void` → throws NEXT_REDIRECT, D-Playwright getInviteContext `Date` → string from postgres-js timestamptz). **Working Rule 9 re-sharpened in-place** with 3-latent-bug-catch empirical-case paragraph (no wording change to existing rule body). **22nd run of pre-push CI status check discipline** (no push-on-red incidents since codification at C4 ship). Empirical case for the canon: 13+ recon-debt class catches across C+D arcs. Active parking-lot count 121 → 124 (+5 added: 3 pointer entries for new rule codifications + 2 substantive entries for three-latent-bugs narrative + two-tier fixture model durability; -2 resolved-via-codification: D4-discovered "recon-finding-of-already-shipped-infrastructure" 4th-trigger candidate codified at 3rd instance; D5-fix-forward "pre-push verification re-run discipline gap" 2nd-instance candidate codified at 3rd instance). **Phase D + D-Playwright FULLY COMPLETE.** D-arc shipped 5 items + 1 infrastructure arc across 4 days (April 30 → May 2). Working rules canon ratcheted 8 → 16 sub-bullets across the entire D-arc (D1 added 3, D2 added 3, D3 added 1, D4 added 0, D5 sharpened 1 in-place, D-Playwright added 3 + sharpened 1). Active count 67 → 124. **Phase E (E1-E4 supporting infrastructure: Resend templates, cleanup-invites cron, resolve-orphans cron, rate limiting; ~6h total) unblocked next.** Files shipped across D-Playwright arc (9 substantive files + 4 docs files): e2e/helpers/test-fixtures.ts (NEW 301L), e2e/d1-members.spec.ts (NEW 158L), e2e/d2-ownership.spec.ts (NEW 250L), e2e/d3-leave-workspace.spec.ts (NEW 133L), e2e/d4-invite-accept.spec.ts (NEW 227L), e2e/d5-signup.spec.ts (NEW 176L), e2e/global-setup.ts (rewrote 70 → 32L), .github/workflows/ci.yml (+12L on e2e job), app/(auth)/invite/[token]/page.tsx (+5/-2 latent bug fix-forward).

- [x] **D5 — `/signup` spec compliance + recovery completion + latent C1 fix (2026-05-02)**. Phase D's fifth and final item; **Phase D COMPLETE after D5 close**. `/signup` gains spec compliance fixes (§5.5 strict email-already-registered alignment + §5.7 audit event + §5.5 workspace name length validation) and completes spec §5.6's idempotent recovery story by reading `raw_user_meta_data` on the recovery render path and pre-filling form inputs. Recovery flow now end-to-end working — previously the page was reachable but the form was empty, forcing users to re-type stashed data. Spec drift documented for §5.7: spec calls for 3 audit events (`auth.signup.attempted`/`succeeded`/`failed`); Lane ships 1 (`succeeded`) due to `audit_log.workspace_id` NOT NULL constraint preventing pre-workspace events. Single-event-per-call policy consistent with C2/C3/C4. **Major bonus: programmatic State C smoke caught a latent C1 middleware redirect-loop bug** that had been in production since April 28. The middleware redirected authenticated users from `/signup` unconditionally, creating a loop with the dashboard layout's `redirect('/signup?recovery=needs_setup')`. Bug was production-hidden because the unreachable path was never exercised by any real user (every successful signup writes the metadata stash, so `ensureBootstrapped` never returned `needs_workspace_setup` for any real user). D5's programmatic smoke deliberately constructed the unreachable auth-user-without-workspace state and caught the bug before it ever fired in production. **5th instance of "local verification subset of CI verification" pattern** (test-fixture sign-in-ability, URL-drift grep, structural-role gating, lint-vs-build, now middleware-coverage on unreachable code paths). Working Rule 10 already codifies the general pattern; this instance reinforces empirical case. **Major recon finding:** C1 already shipped most of D5's surface (`signup()` action, `ensureBootstrapped`, `/signup` route, recovery banner). D5 reduced from "from-scratch /signup build" estimate to "close 3 spec-compliance gaps + complete recovery story + fix latent bug." **2nd instance of recon-finding-of-already-shipped-infrastructure pattern** (D4 first); track for fourth-instance codification trigger at E-arc. **11+ recon-debt class catches across C+D arcs.** Architecture: `/signup` page refactored from inline client component to server-component pattern matching `/invite/[token]/page.tsx` D4 pattern (server reads searchParams + session metadata; client `SignupForm` extracted to new `components/auth/signup-form.tsx` 162 lines with props for recovery + prefill values). Middleware fix: added explicit recovery-flow exception so authenticated users hitting `/signup?recovery=needs_setup` are not bounced to `/dashboard`. Programmatic smoke methodology: D5 is the **second arc to use programmatic smoke** (D4 first). Two data points triggered canon codification per D4 close parking-lot policy. **Working Rule 9 sharpened in-place to prefer programmatic smoke when feasible (manual smoke as fallback)** — same scope (smoke prerequisite discipline), updated implementation guidance. Canon ratcheted **12 → 13 via in-place sub-rule sharpening** (not a new sub-bullet — sharpening keeps the canon coherent and the existing instance of the rule isn't lost). Codification timestamp now: D2 Commit 4 original + D5 close ratchet. Pre-push gate caught fix-forward: D5 Commit 1 (`6eab370`) shipped with broken tests because pre-push verification ran `npm test` BEFORE adding the audit_log insert and didn't re-run after the late edit (auditLog mock in `test/auth-signup.test.ts` missing the new export; Tests 3+4 still asserted Q-D5-1's removed auto-recovery behavior). Fix-forward (`7a5f6a4`) repaired test mocks + rewrote Tests 3+4 to assert spec-compliant returns. **2nd instance of pre-push-verification-missed-late-edit-regression pattern** (D3 apostrophe escapes was 1st instance). Tracking as 2nd-instance candidate for fourth-instance codification trigger (parking-lotted at this commit). Arc shipped 3 commits: **Commit 1 (`6eab370`)** spec compliance + recovery pre-fill + middleware fix; **Fix-forward (`7a5f6a4`)** test mock repair + Tests 3+4 update; **Commit 2/3 (this commit)** docs sync + Rule 9 ratchet. **Phase D summary:** 5 items shipped across 4 days (April 30 → May 2). Discipline canon ratcheted 8 → 13 working-rule sub-bullets across the arc (D2 added 3, D3 added 1, D4 added 0, D5 sharpened 1 in-place). 11+ recon-debt class catches. Active count 67 → 121. **D-Playwright infrastructure arc unblocked next** — productionize validated programmatic-smoke pattern across `e2e/d{1-5}.spec.ts`; estimated 1.5-2h.

- [x] **D4 — `/invite/[token]` page-level pre-detection (2026-05-02)**. Phase D's fourth item. `/invite/[token]` page now reads session at server-component render time and branches to one of 5 modes (`accepted | expired | mismatch | blocked | signup`). Two new components handle the pre-detection branches: `InviteBlockedExistingAccount` (server, 72 lines, spec §7.3 body verbatim with three resolution options for Philosophy A constraint) + `InviteEmailMismatch` (client, 76 lines, spec §7.4 body with sign-out CTA via `supabase.auth.signOut()` + `router.refresh()`). Email Input on `InviteSignupForm` now `readOnly` per spec §7.2 step 2. The action layer's reactive existing-account detection (`auth.signUp` error message + ghost-user `identities[]=0`) stays as defense-in-depth; page-level proactive detection improves UX (user sees the right branch before form submission) without weakening server-side validation. **Major PART 0 finding:** C2 already shipped most of D4's infrastructure (`acceptInvite` action, `InviteSignupForm` component, `/invite/[token]` route, `invites` schema). D4 reduced from "from-scratch build" estimate to "close 3 spec-compliance gaps at the page level." Without recon, D4 might have been composed as a duplicate-effort build (~6+ hour wasted-effort risk). Recon-debt class catch, 10th+ across C+D arcs. **Methodology shift — first arc to use programmatic smoke** instead of manual browser click-through. Pattern: `admin.createUser` (real user, known password) → Drizzle insert (profile + workspace_members + invite minimal rows) → Playwright headless drive (login + navigate + assert spec markers) → cleanup in finally (delete invites + profiles + admin.deleteUser). Runtime: ~25 seconds per smoke against real Lane Dev. All 4 paths (A new-user, B existing-blocked, C email-mismatch, D expired) verified end-to-end. Throwaway scripts deleted post-validation; pattern is institutional knowledge here + ROADMAP + CHANGELOG until D-Playwright arc productionizes it. **D2's Path-B-direct-SQL fixture-promotion parking-lot item now obsolete** — the original ~50-line direct-SQL design (UPDATE auth.users encrypted_password + INSERT auth.identities, preserving fixture UUIDs) is no longer needed. Simpler approach: don't preserve UUIDs; create fresh users per test. Two-tier fixture model: test-seed.sql FK-stubs stay for pg-tap (no GoTrue auth needed), create-fresh-user-per-test for Playwright. **D-Playwright arc scope reduced ~50%** (was 3-4h, now 1.5-2h) given the validated prior art — productionize a working pattern instead of designing from scratch. Arc shipped 1 substantive commit + 1 docs sync: **Commit 1 (`2d0eb18`)** page-level pre-detection of B + C + readOnly fix + 2 new components; **Commit 2 (this commit)** docs sync. Spec drift documented for §7.1: spec calls for `/invite/accept?token=...` (query-param URL), Lane uses `/invite/[token]` (path-param). Path-param is structurally cleaner Next.js convention (App Router treats `[token]` as a first-class path segment with prefetch + cache optimization; query-param routing requires `useSearchParams` or `searchParams` prop indirection). **First time Lane has taken an explicit "drift is the better pattern" position rather than rubber-stamping spec-canonical** — Q-D4-1 lock. Discipline canon stays at **12 rules**. Programmatic-smoke pattern parking-lotted as one data point; codification at next arc close if D5 also uses successfully (two data points justify rule update to Rule 9 "Manual smoke prerequisite verification" → "Programmatic smoke preferred when feasible, manual fallback"). Three patterns flagged for fourth-instance codification trigger: spec section drift in PART 0 prompts (3 instances now — C3, D3, D4); destructive-rename verify-link-surface (3 instances tracked from D3 close); programmatic-smoke pattern (1 instance, needs D5 second). Parking lot grew by 3 entries + 1 resolved (D2 Path-B obsolete, marked resolved-in-place per Lane convention). Active count 116 → 118. **Working Rule 10 first explicit application** — `npm run build` ran at composition time; new components used preemptive `&apos;` escapes; no fix-forward needed. Rule's catch-effect validated: didn't fire because the discipline prevented the conditions. Empirical case for the canon now spans 10+ recon-debt class catches across C+D arcs.

- [x] **D3 — `/settings/profile` + leave workspace (2026-05-01)**. Phase D's third item. `/settings/profile` (renamed from `/settings/account` to align with spec §10.1) gains a "Workspace membership" Card with the `LeaveWorkspace` component. Owner-blocked branch (spec §10.5) renders an inline message + "Transfer ownership" link to `/settings/workspace`. Non-owner branch renders a destructive button that opens a confirmation modal with verbatim spec §10.4 body text and Cancel/Confirm actions. Wires to C4 `leaveWorkspace` action which redirects to `/signup` on success. DangerZone cleanup landed in Commit 2: removed the legacy "Leave workspace" Card (now lives at `/settings/profile` per spec), removed `leaveOrg` import, deleted the legacy action body. Three documented bugs in the legacy action eliminated: hard-delete of profiles row instead of soft-delete via `left_at`, wrong permission gate (`profile.role` functional vs `workspace_members.role` structural), wrong post-success destination (`/login` after `signOut` vs `/signup` staying authenticated). The action-import freshness working rule (D2 Commit 4 sub-bullet) caught this at D3 PART 0 recon — same recon-debt class as D1 Commit 2's stale `removeMember`. URL rename (Q-D3-3 lock): expanded from 1 file (sidebar) to 5 files at PART 0 Step 0a after grep surfaced 4 additional internal references that would have shipped as 404s (`app/actions/settings.ts:28` revalidatePath, `plan/page.tsx:16` non-admin redirect, `settings/page.tsx:4` root redirect, `user-menu.tsx:43` user dropdown link). Arc shipped 3 of 3 commits + 1 fix-forward: **Commit 1 (`ec84bf6`)** rename + new `components/settings/leave-workspace.tsx` (110 lines, mirrors D2's `ownership-transfer.tsx` structure but lighter — no dropdown, no checkbox per Q-D3-2 lock; spec body text serves comprehension) + page extension with Workspace membership Card. Pre-edit catch at composition: prompt's pseudocode `await isStructuralOwner(profile.id, profile.orgId)` would have failed tsc — `isStructuralOwner` takes `WorkspaceRole | null`, not `(userId, orgId)`; used correct `getStructuralRole` + `isStructuralOwner` two-step pattern. **Fix-forward (`83a78ca`)** apostrophe escapes (`'` → `&apos;`) at lines 41 and 78 of `leave-workspace.tsx` after CI's `next build` step failed `react/no-unescaped-entities` — local `npm run lint` reported them as warnings (Lane's pre-push chain `tsc + test + lint` missed the divergence), CI's stricter build-time ESLint config promoted them to errors. **Commit 2 (`aeb9724`)** legacy cleanup: removed `leaveOrg` from `app/actions/settings.ts` (preserved comment marking the deletion + replacement pointer); removed Leave workspace Card + state + handler + import from `components/settings/danger-zone.tsx`. **Commit 3 (this commit)** docs sync. CI flakiness encountered at fix-forward push: pg-tap SQL Tests job failed once on transient `curl 503` from PGDG public mirror; disciplined response was `gh run rerun --failed`, gate held; rerun went green. Smoke pass: Path A (sole-member workspace) hits §10.5 owner-blocked branch (verifies inline message + transfer link); happy-path smoke (non-owner leaves successfully → redirect to `/signup`) deferred to D-Playwright infrastructure arc per Q-C3-1 precedent. 1 spec drift documented (§10.4 step 3 bespoke `/left-workspace` landing deferred to `/signup` redirect per Q-D3-4 lock — matches §9.4/§9.7 D2 drift pattern). Discipline canon ratcheted **11 → 12** working-rule sub-bullets under Pre-edit composition discipline. One new rule from D3 surface findings: **Run `npm run build` before pushing UI-touching commits** — Lane's pre-push chain (`tsc + test + lint`) doesn't catch what CI's `next build` does because Next.js's build-time ESLint config promotes specific rules (`react/no-unescaped-entities`) from warnings to errors. Empirical case for the canon now spans **9+ recon-debt class catches** across C+D arcs. The lint-vs-build divergence is the **fourth instance** of "local verification step is a subset of CI verification" surfaced across the arc (test-fixture sign-in-ability, URL-drift grep, structural-role gating, lint-vs-build) — pattern is consistent enough to formalize. Parking lot grew by 4 entries (active count 112 → 116). Two unresolved 3rd-instance codification candidates flagged in parking lot for future 4th-instance triggers: spec drift inheritance gap (PART 0 should escalate spec-vs-prior-decision conflicts as explicit Q-* not silent inheritance) + destructive-rename verify-link-surface pattern (D1, D2 audit-as-evidence, D3 twin Step 0a grep).

- [x] **D2 — `/settings/workspace` ownership transfer (2026-05-01)**. Phase D's second item. `/settings/workspace` gains a "Workspace ownership" Card with transfer UI (single-modal pattern + dropdown + checkbox + confirm button). Wires to C3 `transferOwnership` action which redirects to `/dashboard` on success. Both new owner and old owner receive emails; asymmetric naming preserved per Q4 lock (`ownership_transferred` for new owner, `ownership_transfer_confirmation` for old owner — no rename of existing template). Audit event `ownership.transfer.notification.sent` fires once per transfer recording the recipient list (Q-C3-2 lock — represents intent, not delivery, since Lane's `sendEmail` is fire-and-forget by design). Arc shipped 4 of 4 commits: **Commit 1 (`44d08ce`)** structural-role gating fix across the entire settings tree (5 files: `layout.tsx` + `plan/page.tsx` + `workspace/page.tsx` + `members/page.tsx` + `danger/page.tsx`) consuming new `lib/structural-role.ts` helper (3 exports: `getStructuralRole`, `isStructuralAdmin`, `isStructuralOwner`). The Q1-revised lock expanded D2 from "single-page fix" to "5-file fix at the source" once recon revealed the data-flow architecture (each Next.js App Router page does its own profile fetch — there is no canonical "single source"). Audit script `scripts/audit-structural-role-gating.ts` (re-runnable, kept in tree as production-reconciliation artifact) verified the fix against live Lane Dev data: 50% hit rate at 4-user scale (Test Owner + Test Admin both locked out of admin UI on workspaces they administer); updated to 60% at 5-user scale after Path A signup added a 5th case (Nikhil's fresh signup with `profiles.role = 'lead'` + `workspace_members.role = 'owner'` — exactly the failure mode the rule was codified against, observable on real production-shape data at the smallest practical scale). **Commit 2 (`f0fb24a`)** ownership transfer UI: new `components/settings/ownership-transfer.tsx` (164 lines) with single-modal pattern using Lane's Base UI primitives (Dialog, NativeSelect, Checkbox — no new shadcn install required). Modal convention matches existing Lane `project-list.tsx` pattern (controlled state, not DialogTrigger child). Spec drift from §9.4 (two-step modal sequence) documented inline in component header — ships single modal matching Linear/Notion/Figma industry-standard pattern. Edge case (§9.5 case 4): when no other workspace members exist, component renders inline "Invite someone first" message in lieu of the modal trigger. Page extension at `workspace/page.tsx` adds `otherMembers` query (`innerJoin` workspace_members ↔ profiles, filtered by `ne(userId, currentUser) + isNull(leftAt)`) + `currentOwner` query + new `Card` rendering OwnershipTransfer for owners or read-only owner display for non-owners. **Commit 3 (`33e3c26`)** old-owner confirmation email + audit event: new `ownershipTransferConfirmationEmail` template in `lib/email/templates.ts` (CTA-less per `memberRemovedEmail` precedent — confirmation not action prompt). Action's post-success block extended with second `sendEmail` call (subject "You transferred ownership of {workspace_name}", templateName "ownership_transfer_confirmation") + `db.insert(auditLog)` for `ownership.transfer.notification.sent` event. `audit_log.event_type` is plain `text` (not enum-constrained) — verified at recon time, no migration needed. Test 7 in `test/ownership-actions.test.ts` extended with 3 new assertion blocks (second sendEmail shape, second template call args, audit event shape); `mockProfile` gained an `email` field (without it, the new email block silently wouldn't execute under test — recon-time catch). Test count unchanged at 183 unit (Test 7 expanded within count, no new test added). **Commit 4 (this commit)** docs sync. Smoke pass: Path A (fresh signup, sole-member workspace, §9.5 case 4 inline message verified) shipped at Commit 2; Flow B + Flow D deferred to D-Playwright infrastructure arc per Q-C3-1 lock when fixture promotion script productionizes (Path B-direct-SQL ~50 lines: direct UPDATE on `auth.users` + INSERT on `auth.identities` to satisfy GoTrue's invariants while preserving fixture UUIDs — recon documented 13 FKs to `auth.users` ruling out DELETE+CREATE due to CASCADE wipe of public-schema fixture state). Discipline canon ratcheted **8 → 11** working-rule sub-bullets under Pre-edit composition discipline. Three new rules codified from D2 surface findings: **Owner-only UI gates structurally** (any UI gating on "admin"/"owner" must read `workspace_members.role` not `profiles.role`; helper `lib/structural-role.ts` is canonical), **Test-fixture sign-in-ability awareness** (test-seed.sql users are FK-stub rows, not real GoTrue users; can't sign in; choose explicitly between fresh signup, dev account, or defer to fixture-promotion infrastructure), **Manual smoke prerequisite verification** (verify environmental state at the moment instructions are issued, don't rely on session-earlier verifications — three D2 sessions had smoke-pass redesigns from environmental drift). Empirical case for the canon now spans 8+ recon-debt class catches across C+D arcs (each arc surfaces 1+ "recon captured the data but didn't flag the gotcha" finding; each becomes a sub-rule). Parking lot grew by 9 entries (active count 103 → 112). 2 spec drifts documented (§9.4 single-modal vs two-step, §9.7 dual-email vs new-owner-only). Q1 scope-revision case study: original Q1 lock framed "fix at the source = single file" based on memory of layout.tsx as a context-provider; PART 1a recon revealed the App Router data-flow doesn't work that way (each page does own fetch). Re-locked as Q1-revised B-actual-full (5 files). Fix-once-correctly principle preserved; 1 hour additional scope; future settings pages benefit from the helper without re-deriving the pattern.

---
### Known drift and deferred work (resolve in follow-up sessions)

Identified during the April 13 alignment session. Each item is deliberately deferred, not forgotten.

**Vocabulary drift (in progress — phased rename):**

The Prove stage has accumulated mixed vocabulary: "Sign-off," "Validation gate," and "Prove" all refer to overlapping concepts. The canonical rule, locked during the April 13 session:

- **"Prove"** is the stage name (Phase 2 stage 2e, per Part 3).
- **"Sign-off"** is the canonical term for the act of approving a Request at the Prove stage. It is used in labels, copy, AI prompts, emails, notifications, function names, and database columns. It stays.
- **"Validation gate"** as a user-facing label is forbidden — replace with "Prove" wherever it appears as a string the user sees.

**What is being renamed (phased):**
- **Phase 1 (labels + docs):** User-visible strings in sidebar, page headings, comments, and CLAUDE.md. Status: **shipped April 13 evening.**
- **Stage enum fix (P0 bug):** `DESIGN_STAGES` array and all `designStage` comparisons aligned to current DB enum. 11 files fixed. Status: **shipped April 13 evening.**

**Phase 2 scope (shipped April 16 in commit 73cfedb — all tasks complete; preserved below for archaeology):**
- Rename `components/requests/validation-gate.tsx` → `prove-gate.tsx`
- Rename export `ValidationGate` → `ProveGate`
- Update all import sites
- Rename `app/(dashboard)/dashboard/teams/[slug]/validation/` directory → `/prove/`
- Update nav keys `team:${slug}:validation_gate` → `team:${slug}:prove` in `lib/nav/active-item.ts` and `lib/nav/order.ts`
- **Stale code identifiers from the stage enum fix** — several variables still use old stage vocabulary despite the underlying logic being correct. Known examples: `isRefineStage` in `components/requests/design-phase-panel.tsx:83`. Grep for `isRefine\|isValidate\|isExplore\|isInterrogate` as identifier prefixes before the Phase 2 session to find the full list.

**What is permanently NOT being renamed (documented as decisions, not drift):**
- **Database schema: `validation_signoffs` table stays.** The table, its Drizzle schema exports (`validationSignoffs`, `ValidationSignoff`, `NewValidationSignoff`), the `signer_role` column, and all related identifiers are **not** being renamed. A schema rename was discussed as a follow-up ("Option A" — rename to `proofs` or similar) but was formally cancelled on April 13. Rationale: "sign-off" is the canonical act word per the vocabulary rule, so the schema is already coherent; the rename would cost 2-3 hours of migration work with zero user-facing benefit; and pre-launch effort is better spent on the intake check UI, onboarding build, and real implementations of placeholder pages. Do not re-open this decision without explicit discussion.
- The `/api/requests/[id]/validate/` API route — internal endpoint, not user-facing.
- Notification enum values `signoff_requested`, `signoff_submitted` — these use "sign-off" which is the canonical act word, so they are correct.
- Function names like `detectSignoffOverdue`, types like `pendingSignoffRoles`, AI prompt text, email templates — all use "sign-off" which stays.
- Historical plan and spec documents under `db/lane docs/docs/superpowers/` — these are artifacts of past sessions, not active references. Do not rewrite them.

**Shipped April 13 evening:**
- Phase 1 of Sign-off → Prove: UI labels renamed from "Validation gate" to "Prove" in sidebar, team page heading, and component comments.
- **Stage enum fix (P0 bug):** `DESIGN_STAGES` array in `lib/workflow.ts` was using old stage names (`explore`, `interrogate`, `validate`, `refine`) that didn't match the database enum (`sense`, `frame`, `diverge`, `converge`, `prove`). Fixed in 11 files. This bug had silently broken Sign-off overdue detection, Design Radar risk panels, the Prove-stage guard in `/api/requests/[id]/advance-phase`, the morning briefing stage filter, and the dashboard home page Prove count. Core phase advancement logic is now aligned with the database schema.

**Deferred features (each is a separate session):**

- **Onboarding build. (STATUS: shipped April 17-18 as Item 8 across 7 phases — Phase A through Phase H. Phase I (first-digest email) absorbed into Item 15c weekly digest cron April 18.)** Full spec is in `docs/onboarding-spec.md`, vocabulary-aligned and ready to execute. Section 11 has the 13-step build order. Includes Design Head full flow (4 screens), Designer/PM lightweight variants, the intake check (the killer moment, aligns to CLAUDE.md Part 2 Stage 1 classifier), five progressive disclosure moments, sample team seed script, instrumentation. Budget a full day of focused work.

- **Real implementations for placeholder pages. (STATUS: shipped April 17 — My requests as Item 5 (commit ea073d3), Submitted by me as Item 6 (commit 9135ece, requester_id column confirmed present from V2). Reflections permanently deferred per April 15 S1 outcome — placeholder route preserved in-code but not surfaced in sidebar.)**

- **Command palette.** Deleted in the alignment session. Re-add when building Zone 3 team sections — wire `cmdk` to search Requests by title via pgvector, add an actions registry, re-add the `⌘K` chord hint to the sidebar search.

- **Drafts and Saved routes.** May not have placeholder pages. Verify and stub if missing.

**Reuse opportunities:**

- **`components/nav/team-section.tsx`** was preserved during cleanup. When building Zone 3 team sections, look at this file first — it may already contain 80% of what's needed.

# Part 17: WHAT'S NEXT (Build Sequence)

**The active build sequence is in `docs/ROADMAP.md`.** That file is the source of truth for what to build next and is updated as work ships. Start every Lane session by opening it.

The roadmap absorbs and sequences everything that was previously listed here as "Immediate," "Steps 2-3," and "Weeks 5-12." The mapping from old Part 17 labels to current roadmap items:

| Original Part 17 item | Roadmap location |
|---|---|
| Migration 0002 (`npm run db:push`) | Week 1 — V1 + Item 11 |
| Supabase RLS policies | Week 2 — Item 12 |
| Upstash Redis rate limiting | Week 3 — Item 13 |
| 5-stage design flow screens | Weeks 5-6 — Item 14 parts 1 and 2 |
| Design Frame creation | Week 5 — Item 14 part 1 |
| Iteration management | Week 6 — Item 14 part 2 |
| Reflection system | **Deferred to post-v1** per April 15 S1 outcome — Item 7-build deferred, Item 14 part 2 Rationale field only |
| Feedback threads | Week 6 — Item 14 part 2 |
| Handoff doc generation improvements | Week 6 — Item 15a |
| Impact logging refinements | Week 7 — Item 15b |
| Weekly AI digest cron | Week 7 — Item 15c |
| Private designer nudges | Week 6 — Item 15d |
| Morning briefing | Weeks 6-7 — Item 15e |
| Commitments view | Week 3 — Item 15f |
| Bug fixes, performance | Weeks 7-8 — Items 15g, 15h |

If you find yourself updating this table, you're probably doing it wrong — update `docs/ROADMAP.md` instead, and keep this table as a read-only cross-reference.

**For anything new that comes up during execution:** add it to the Parking lot section at the bottom of `docs/ROADMAP.md`. Do not add items to this Part 17 section.

## Part 18: WHAT WE'RE NOT BUILDING (MVP)

```
❌ Slack notifications → use Zapier temporarily
❌ Email digest → activity feed in-app is enough
❌ Auto-comment in Figma → low ROI
❌ Detailed Figma change diffs → link to Figma is enough
❌ Version comparison tool → defer 6+ months
❌ Linear integration → Month 3
❌ Figma plugin → defer 6+ months
❌ Mobile app → responsive web only
❌ Individual utilization % → NEVER (anti-surveillance)
❌ Activity frequency tracking → NEVER (anti-surveillance)
❌ Designer speed rankings → NEVER (anti-surveillance)
```

---

**Last updated: May 12, 2026 — Auth Arc Group C SHIPPED (F5+F6 closed; full forgot-password flow + Path Q implicit-flow compat shim). Single substantive commit, 17 files (8 modified + 9 new): backend infra (`lib/rate-limit.ts` + `lib/email/templates.ts` + `lib/email/index.ts` + `app/actions/password-reset.ts` NEW); UI surfaces (`/forgot-password` page+form + `/reset-password` page+form per Q-AUTH-10 server-side session pre-validation + `/login` recovery banner + forgot-password link); Path Q implicit-flow compat shim (`hash-callback-handler.ts` pure function + `HashCallbackHandler.tsx` React wrapper) closing runtime symptom of Lane Dev's backend `flow_type=implicit` configuration that SDK `flowType: 'pkce'` cannot override (Path P Management API project-level migration parked under pre-customer hardening); explicit `signOut` before `/login?recovery=success` redirect prevents recovery-session bleed into middleware; SDK hardening across `lib/supabase/{admin,client,server}.ts` adding `flowType: 'pkce'` for forward-compat; `app/auth/callback/route.ts` extended with `type === "recovery"` routing. 8 + 4 unit + 3 integration + 3 e2e tests added. 29/29 e2e pass. **5 canon-16 sub-class A catches across PART 1 composition — firm empirical case for spec-recon-must-include-runtime-behavior codification candidate at next discipline canon review** (PKCE/exchange architectural gap caught at Step 4 + unit test matcher mismatch + TEST_PREFIX case-sensitivity per Supabase email lowercase normalization + Lane Dev implicit-flow project-level setting overrides SDK + recovery session bleed without explicit signOut). Working Rule 1 15th application (Group C PART 0 inventoried existing infrastructure; scope reduced to extend-not-rebuild). Rule 18 2nd application (`git log HEAD..origin/main` returned empty at Group C PART 0; rule fired correctly at quiet moment). **Discipline canon stays at 18** — no new codifications; canon-16 sub-class A + Rule 1 + Rule 18 empirical cases strengthened in-place. CVE Wave 1 + Wave 2 patched earlier this session (`45202c9` + `8c312ad`): 12 transitive dev-only CVEs + 12 Next.js framework CVEs (patch bump 15.5.15 → 15.5.18); both clean via `npm audit fix`. Active parking-lot count 176 → 183 (+7 / -0). 55th run of pre-push CI status check discipline. **With this ship, all Auth Arc code-fix scope is closed** (Group A 2026-05-08 + Group B exited critical path 2026-05-08 + Group C 2026-05-12). **Manual QA Checks 4-14 resumption unblocked next** (~40-45 min); then F2 docs amendment → F3 production deploy + F4 smoke + F5 ROADMAP close + Week 8 GTM.

**Last updated: May 6, 2026 — F2 EXTENDED Tier 2 audit_log RLS policy SHIPPED at `d44e6ca` + Tier 3 surfaced + RLS Audit Arc planned (Path 3 lock).** 2 commits this session: Tier 2 reconciliation (`d44e6ca` migration 0017 audit_log INSERT policy + COMMENT correction superseding Nischal's PR #96; Path B rebase + renumber 0016 → 0017 + COMMENT amendment; 4 files +5475/-1) + this docs commit (4 files: CHANGELOG + CLAUDE + ROADMAP + WORKING-RULES). **Tier 2 closed on original scope** — audit_log RLS gap from PR #94 CLOSED; pgtap 7/7 file suites green; e2e d1 happy-invite + d4 Path A FULL + d5 State A all PASS post-Tier-2; previously-failing `[invite.created] audit_log insert failed` × 3 from CI red on `9049e72` resolved. **Tier 3 OPEN**: 4 e2e tests fail (d1-members happy-remove, d2-ownership submit-redirect + audit-event-recorded, d3-leave-workspace member→signup) on hypothesized migration 0005-era profiles UPDATE policy enum mismatch (functional `current_app_role() = 'admin'` vs Lane structural `workspace_members.role` discipline codified post-0005). d3 owner-blocked test (read-only path) PASSES — only mutation-path tests fail. **Path 3 lock**: NOT another tier-by-tier hotfix; substantive multi-session **RLS Policy Audit Arc** with planning session (~1-2h) producing `docs/rls-audit-arc-spec.md` + policy inventory + approach lock; total arc estimated 4-8h across 2-3 sessions. Auth Arc Q-AUTH-4/5/6 lock decisions + Auth Arc spec authorship + Auth Arc fix groups + Manual QA resumption + F2 docs amendment + F3 production deploy now DOWNSTREAM of RLS Audit Arc work because Auth Arc touches profiles + workspace_members + organizations heavily. Working Rule 1 14th post-codification application across 3 grain sizes (helper reuse + verification-surface inventory + doc-surface inventory). Canon-16 sub-class B 9th + 10th + 11th instances at Tier 2 (auth.uid() helper-choice catch + pgtap scenario c invariant correction + PR #96 COMMENT ON TABLE durable-state documentation drift); empirical case at 17 instances total; canon-16 surface widened from "code as source-of-truth" to "all durable artifacts as source-of-truth interfaces" including COMMENT ON TABLE/COLUMN/FUNCTION. Mid-session collaborator-PR collision 3rd documented instance (codification trigger reached); possible WORKING-RULES addition at next discipline canon review. **Discipline canon stays at 17** — no new codifications; Working Rule 1 + canon-16 got empirical-case strengthening in-place. Active parking-lot count 160 → 167 (+7 / -0). 47th run of pre-push CI status check discipline (push-to-fix-red-CI variant continues; honest framing — F-arc CI baseline still not restored at session close). **RLS Audit Arc planning → docs/rls-audit-arc-spec.md → policy fixes → e2e green → Auth Arc Q-AUTH-4/5/6 → Auth Arc spec → Auth Arc fixes (A → C → B) → Manual QA resumption → F2 docs amendment → F3 PART 0** chain.

**Last updated: May 5, 2026 — F2 EXTENDED interim docs commit (Tier 1 CI hotfix + 2 P1 fixes from manual QA + Auth Arc planning session, 5 of 8 locks; 3 deferred to fresh session). 4 commits this session: Fix 2 (`2c69af9`) + Fix 3 (`3e25553`) + Tier 1 hotfix (`06485d0`) + this docs commit. F2 manual QA execution surfaced 8 findings; 2 P1 fixes shipped within F2; 6 findings into Auth Arc multi-session structured arc (Group A → C → B; ~9-13h estimate). Working Rule 1 13th application (auth surface inventory). Canon-16 sub-class B 6th + 7th instances (Findings 1+2: seed comment was source-of-truth at compose time but became false after migration 0011 FK addition). Discipline canon stays at 17. Active parking-lot count 151 → 160 (+9 / -0). Tier 1 CI status pending at session close due to GitHub runner-pool exhaustion (transient infrastructure, not Lane code; re-verify next session). Spec authorship of `docs/auth-arc-spec.md` deferred to fresh session per Path Y. **Auth Arc planning continuation → docs/auth-arc-spec.md → Phase 1 diagnostic → Group A → Manual QA resumption → F3 PART 0** chain. F3-F5 + Week 8 GTM behind Auth Arc Group A + manual QA + F3 per strict dependency chain.

**Last updated: May 4, 2026 — F2 SHIPPED (0 P0/P1 candidates from F1 introspection; manual QA per Q-F1-3 hybrid DEFERRED to pre-F3 session per Q-F2-5 path b). 1 commit (this docs sync; no fix commits at F2). 8 Q-F2 locks; **Q-F2-7 F3 PART 0 hard-gates on manual QA completion**; **Q-F2-8 manual QA produces small docs commit at completion**. Working Rule 1's 12th post-codification application — F2 PART 0 inventoried existing QA-execution infrastructure (Lane Dev Supabase + Resend + ENABLE_TEST_EMAIL_CAPTURE + weekly-digest cron + CI runtime stable + zero Playwright retries across all F1 batches). Canon-16 2nd preventive case at F2 PART 0 Step 4a (G14 sign-out flow confirmed deliberate UX via component header read; 2 preventive cases recorded — F1 d5 dual-tier validation + F2 G14 sign-out flow). 36 runs of pre-push CI status check discipline. Active parking-lot count 148 → 151 (+3 / -0): F2 manual QA pending pre-F3 + deferral-chain operational pattern 1st instance + Dependabot PR #93 dep-bump failures defer to triage. Discipline canon stays at 17 — empirical-case strengthening in-place only. **F-arc status**: F1 closed; F2 closed at 0 fixes; **Manual QA execution pending pre-F3** (~40-45 min); F3 PART 0 hard-gated on manual QA completion. F1 SUBSTANTIVE ARC closed at 0e3ec45 (preserved-narrative below). 4 F1 commits: `f5c4588` d1-batch (4 files +210/-7: G4+G6+G9+G11+G13+G15 e2e additions + G6-A invite.created audit emission per §6.7 + invites-actions.test.ts mock updates) + `6a173a5` d4-batch (2 files +169/-2: G7+G8+G14 e2e additions + G7-A invite.accept.succeeded audit emission per §7.2 + G16 deferral comment) + `abb6c56` d5-batch (1 file +106: State D G1 workspace-name + State E G2 weak-password e2e tests) + `0e3ec45` F1 docs sync (canon-16 rule expansion + Working Rule 1's 8th-11th + canon-17 sub-bullet's 2nd-4th post-codification applications). Test count: 217 unit + 24 e2e + 8 integration + 60 pg-tap = **309 total assertions** green at every batch close. **CANON-16 RULE EXPANSION**: heading rewritten "Print runtime types..." → "Verify runtime behavior at recon time before composing against assumptions"; body restructured into "(A) Runtime type drift" + "(B) Production behavior drift" sections; **6 instances combined empirical case** across D-arc + E-arc + F1-arc (4 type-drift instances counted once per class + 2 behavior-drift instances; F1 d5-batch's preventive case where drift didn't manifest because pre-flight read production code first). **Working Rule 1's 8th-11th post-codification applications across F1** — including 9th application's recursive use at PART 0 addendum (rule applied to its own coverage matrix output). **CI quality gate dimension's 2nd-4th post-codification applications** — narrative shifts from E-arc growth pattern to F1 hold-at-projection pattern; branches margin held flat at +2.22% across all 3 F1 substantive batches (e2e-only changes don't move unit-test-driven coverage). **2 in-batch implementation closures** (G6-A invite.created + G7-A invite.accept.succeeded audit emissions) per D5 fix-forward precedent; boundary refinement codified empirically: "size-small AND design-clear" warrants fold-in; "design-required" warrants defer (G16-B). **Discipline canon stays at 17** — canon-16 expansion is in-place strengthening, not new sub-bullet (Option A successful). Active parking-lot count 140 → 148 (+8 / -0): G3+G5+G12 path-b-trim deferrals + G16 architectural deferral + §6.6 invalid-role test deferral + audit_log cleanup helper extension candidate + Supabase admin API transient flake 1st instance + coverage-depth-drift class 2 instances (codification candidate at 3rd-instance trigger). 35 runs of pre-push CI status check discipline (clean push-on-green at every F1 batch). **Branches margin growth narrative across all 5 arcs (E1 → F1 close)**: E1 +0.37% → E2 +0.53% → E3 +0.78% → E4 +2.15% → F1 d1 +2.22% → F1 d4 +2.22% → F1 d5 +2.22% (cumulative +1.85%; resolution criterion >+3% buffer approaches but doesn't yet close at +2.22%). Spec drift NONE for F1 — all event_type strings + eventData shapes match documented C2/C3/C4 single-event-per-call drift policy. Part 16 reflects git main post-F1 close. **F1 manual residual QA pending** (~30-45 min real-email-render + visual polish per Q-F1-3 hybrid lock; can roll into F2). **F2 (fix any P0/P1 issues from F1 manual residual QA + real-world Playwright surface; ~1-4h depending on issue count) unblocked next; F3-F5 + Week 8 GTM behind F2 per the strict dependency.**

## Testing

- Run tests: `npm test`
- Test directory: `test/` (unit + integration), `e2e/` (Playwright)
- See `DOCS BIG/TESTING.md` for full conventions

Test expectations:
- 100% coverage is the goal — tests make vibe coding safe
- When writing new functions, write a corresponding test
- When fixing a bug, write a regression test that would have caught it
- When adding a conditional (if/else, switch), test both paths
- Never commit code that makes existing tests fail

## Part 19: INFRA GOTCHAS (Discovered April 2026)

Things future sessions should know before touching infra. Discovered the hard way.

### Production deployment targets

- **App URL:** `https://app.uselane.app` (Vercel project `lane-app`)
- **Marketing URL:** `https://uselane.app` (Vercel project `lane-website`)
- **Production Supabase:** `Lane App` (AWS ap-southeast-2)
- **Dev Supabase:** `Lane Dev` (AWS ap-southeast-1)

Never confuse these. Every env-var and migration task starts by naming which project you're targeting.

### Vercel env var scope rules

- **Sensitive env vars** (passwords, tokens, secrets — anything with credential content) are **blocked from the Development scope by Vercel**. The UI shows a locked padlock and a tooltip: "Sensitive environment variables cannot be created in the Development environment."
- For sensitive vars (including `DIRECT_DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `ANTHROPIC_API_KEY`, etc.): **Production + Preview only.**
- For non-sensitive vars (`NEXT_PUBLIC_*`, `EMAIL_FROM`, etc.): all three scopes are fine.
- Never tell a user to "check all three" without verifying — doing so on a sensitive var is a visible UI error that damages trust.

### Redeploy behavior — env var changes

When env vars change, a "Redeploy" from Vercel UI requires:
- **UNCHECK "Use existing Build Cache"** — otherwise new values are not picked up
- **UNCHECK "Use project's Ignore Build Step"** — the `vercel.json` ignore command filters deploys where only docs changed, and env-var-only changes (no git commit) get cancelled without this uncheck

Multiple production redeploy attempts may show as "Canceled" in the deployment list — that's the ignore step firing, not a failure. Use the Redeploy modal and uncheck both boxes to force through.

### Supabase Auth callback routing

Lane has `app/auth/callback/route.ts` (added April 2026 per PR #65) to handle Supabase auth redirects: password recovery, magic link, email verification. Before that route existed, all those flows silently broke — the tokens landed in URL fragments on `/login`, which has no handler for them.

If you add a new auth flow (email verification, OAuth, etc.), verify `app/auth/callback/route.ts` handles the code exchange correctly. Don't assume Supabase's client-side helpers do the work — the SSR setup requires a dedicated route.

### Supabase Site URL + Redirect URLs

The Site URL and Redirect URLs in **Supabase → Authentication → URL Configuration** must point at production:
- Site URL: `https://app.uselane.app`
- Redirect URLs (minimum): `https://app.uselane.app/**`, `https://app.uselane.app/auth/callback`, `http://localhost:3000/**` (keep for local dev)

If Site URL is wrong (e.g., stale `http://localhost:3000` on production), every password recovery / magic link email will link to localhost, breaking silently for every user. Check this before shipping any user-facing auth feature.

### Production DB schema drift (open: issue #64, actively breaking — see #78)

As of April 2026, production `drizzle.__drizzle_migrations` is empty. Production has 39 tables but no migration history. Parts of migration 0011 are applied (`workspace_members`) but not others (`audit_log`, `waitlist_approvals`), and 0013/0014/0015 are entirely missing (`invites.team_id`, `transfer_workspace_ownership` RPC, `profiles.left_at`, `orphaned_workspaces` view).

**Do not run `drizzle-kit migrate` against production** without first reconciling. It will fail immediately with "relation already exists" on all 39 tables. Read #64 for reconciliation options before any migration-apply work on production.

**No longer hypothetical — actively manifesting (April 29).** Migration 0015's `profiles.left_at` column was added to the Drizzle schema but never applied to Lane App. Every `db.select().from(profiles)` started 500ing in production with `column "left_at" does not exist (code 42703)`. The dashboard layout's try/catch silently swallowed it for ~24h, but `app/(dashboard)/dashboard/page.tsx` (no try/catch) 500'd as soon as it was hit on a refresh. Filed as #78. Tonight patched by hand: `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS left_at timestamptz`. Other drifted tables (workspace_members extra columns, audit_log, waitlist_approvals, invites.team_id, transfer_workspace_ownership RPC, orphaned_workspaces view) likely produce identical 500s when their respective code paths are hit.

**Pre-merge gate going forward:** any PR that ships a Drizzle schema change (new column, table, or migration file under `db/migrations/`) MUST verify the corresponding migration is applied to Lane App before the PR merges to main. CI runs migrations on a clean stub container — that's necessary but NOT sufficient. The actual production check is: query Lane App's `information_schema.columns` (or `pg_class` for tables) for the new shape, confirm presence. If absent, the PR is not safe to merge — it'll auto-deploy a code/schema mismatch the moment it lands. Do this in Supabase Studio → Lane App → SQL Editor before clicking merge.

**Quick patch pattern when a column is missing on prod:** `ALTER TABLE <table> ADD COLUMN IF NOT EXISTS <column> <type>` — instant for nullable columns, no rewrite. Tonight's patch took <1 second to execute. This is a triage tool to unblock the app, NOT a substitute for proper migration reconciliation. Each patch logged in #64/#78 so the eventual reconciliation knows what's already in prod.

### RLS is currently decorative — connection role bypasses policies (open: issue #71)

`withUserDb` and `withUserSession` correctly set the `app.current_user_id` GUC, but the underlying connection (`systemDb` via `DATABASE_URL`) authenticates as the Supabase `postgres` role, which is a Postgres **SUPERUSER**. Superusers bypass RLS automatically, before any policy fires. No `SET ROLE` exists anywhere in the connection chain (`grep -rnE "SET ROLE|setRole" --include="*.ts" lib/ db/ app/` returns zero hits).

Implication: every policy defined in `0005_brisk_canary.sql`, `0006_alert_rls_tighten.sql`, `0009_rls_coverage_0007.sql`, and `supabase/migrations/20260412_nav_schema.sql` is **decorative** for user-facing paths. Today, all authorization is enforced by app code only. The comment in `db/index.ts:7-11` implying `withUserDb` enforces RLS while `@/db` bypasses is misleading — both bypass.

`test/rls-visibility.test.ts` does not catch this — it tests pure-JS filtering helpers in `lib/nav/visibility.ts`, not database enforcement. There is currently no test in the repo that would fail if every policy were dropped.

**Do not** add new RLS policies, migrate routes from `@/db` to `withUserDb` for security reasons, or close #42 until #71 is resolved — those changes are code-organization only, not security uplift, while the role model is broken. Recommended fix: `SET LOCAL ROLE authenticated;` inside `withDbSession`'s transaction (and equivalent `SET SESSION ROLE` in `withUserSession`), plus a pg-tap regression test that asserts cross-org row hiding under a non-superuser role with the GUC set. See #71 for full reasoning + three fix options.

Sub-finding (also blocked by #71): `notifications`, `workspace_members`, `stream_guests` have no RLS policies at all (high-risk gaps once the role model is fixed). `audit_log` and `waitlist_approvals` have RLS enabled with zero policies — intentional service-role-only lockdown but undocumented; add a comment or explicit `USING (false)` policy for clarity.

### profiles.role vs workspace_members.role enum mismatch

Two distinct enums:
- `profiles.role` → enum `role` with values including `'lead'`
- `workspace_members.role` → enum `workspace_role` with values `('owner', 'admin', 'member', 'guest')` — NO `'lead'`

When inserting `workspace_members` rows manually (e.g., backfilling a missing row), map `lead → admin`. Cast required: `'admin'::workspace_role`. A straight `p.role::text::workspace_role` cast will fail with "invalid input value for enum workspace_role: lead".

### Before giving dashboard click-paths

Always verify Vercel/Supabase UI behavior with CLI or docs before instructing a user. Guessing produces wrong click counts, wrong checkbox combinations, and wrong button labels. Three errors of this kind in one April 2026 session cost visible trust. CLI-first, UI-second.

### CHANGELOG + ROADMAP update workflow

**When to update:**

| Trigger | Action |
|---|---|
| A PR merges to `main` | Add entry under today's date in `CHANGELOG.md`, categorized Added/Fixed/Changed/Security/Docs, with PR number |
| An issue closes (real-world impact) | Add mention to the day's entry with closing reason |
| A production incident happened | Document under `### Incidents` — root cause + resolution |
| A P0 finding is filed (e.g. schema drift) | Note under `### Filed — P0` with issue number + consequences |
| A roadmap item ships or is deferred | Update `DOCS BIG/docs/ROADMAP.md` — check off or add parking-lot note |

**When NOT to update:**

- Opening a PR that hasn't merged yet
- Filing a non-P0 issue
- Internal branch cleanup, worktree housekeeping
- Memory/agent-only changes (scars, preference files)

**At session end, ALWAYS check:**

```bash
git log main --since="1 day ago" --format="%h %s"
gh pr list --repo Nikhilsharma-lab/Lane --state merged --search "merged:>$(date -u +%Y-%m-%d)"
gh issue list --repo Nikhilsharma-lab/Lane --state closed --search "closed:>$(date -u +%Y-%m-%d)"
```

If any of these return work not yet in CHANGELOG — update before closing the session. This is a common workflow for Lane and not optional.

**Format note:** CHANGELOG entries are organized by date (one entry per day of meaningful activity), not by PR. Multiple PRs from the same day go under one date heading.

### Secret-handling rules

These apply to any automated/AI session touching Lane infrastructure.

**Never run commands that dump plaintext secrets:**
- `vercel env pull` — downloads all env values as plaintext (USE `vercel env ls` INSTEAD — names only)
- `cat .env.local` or any `.env*` file
- `psql` queries reading `auth.users.encrypted_password`, token columns, or `*_key`/`*_secret` columns
- `supabase secrets list --plain`
- `printenv` / `env | grep` in shells where production secrets are loaded

If a command *might* expose secrets, STOP and confirm with the user before running.

**Never type a secret back in any message:**
Even if the secret was seen during the session (by legitimate CLI use or accident), it does not belong in output. Instruction phrasing is always "use your password" — never the literal value. This rule covers messages, tool inputs, commit messages, issue bodies, PR descriptions.

**If a secret is exposed accidentally:**
1. Tell the user immediately what was exposed and how
2. Recommend rotation (DB password, API key, JWT, whatever it was)
3. Do not continue using the exposed secret — have the user rotate first, then resume with the new value

**Why this exists:** On 2026-04-24 I ran `vercel env pull` to check `DIRECT_DATABASE_URL`, which dumped the Supabase DB password and service role key into my session context. I then typed the password back in a later message. No external leak happened, but the exposure-then-re-emit pattern is exactly what credential-rotation discipline is designed to prevent. This rule exists so no future session repeats that flow.

## Skill routing

When the user's request matches an available skill, ALWAYS invoke it using the Skill
tool as your FIRST action. Do NOT answer directly, do NOT use other tools first.
The skill has specialized workflows that produce better results than ad-hoc answers.

Key routing rules:
- Product ideas, "is this worth building", brainstorming → invoke office-hours
- Bugs, errors, "why is this broken", 500 errors → invoke investigate
- Ship, deploy, push, create PR → invoke ship
- QA, test the site, find bugs → invoke qa
- Code review, check my diff → invoke review
- Update docs after shipping → invoke document-release
- Weekly retro → invoke retro
- Design system, brand → invoke design-consultation
- Visual audit, design polish → invoke design-review
- Architecture review → invoke plan-eng-review
- Save progress, checkpoint, resume → invoke checkpoint
- Code quality, health check → invoke health

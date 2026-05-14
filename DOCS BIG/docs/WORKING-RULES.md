# Lane — Working Rules for AI Sessions

These rules were developed across the April 14-16, 2026 sessions. They exist because every rule here was learned the hard way — a bug was missed, time was wasted, or a commitment was forgotten because the rule wasn't followed. Any Claude instance working on Lane should follow these.

## Source of truth
- `docs/ROADMAP.md` is the source of truth for what to build next. Every session starts by reading the "Next session" pointer.
- `CLAUDE.md` is the source of truth for vocabulary, architecture, and product philosophy. When in doubt, CLAUDE.md wins.
- `docs/nav-spec.md` and `docs/onboarding-spec.md` are the sources of truth for their respective features.
- This chat is where we think. The files are where decisions live.

## Verify before acting
- Never trust documentation claims about what's "already built." Grep the codebase to confirm.
- Never trust CLAUDE.md's description of how a feature works. Read the actual code.
- Before writing any fix, grep for the full scope of what needs changing. The first grep always misses something.
- Run `npx tsc --noEmit` after every code change. TypeScript catches what grep misses.
- After every rename or refactor, run a verification grep to confirm zero stale references remain.
- **Success signals are not proof of effect.** A command exiting 0, a
  spinner showing "complete", a flag labeled "minor" — none of these
  prove the work achieved its goal. Verify the end state independently,
  not the return code. Examples:
  - Commands succeeding without doing what was intended — always verify
    the outcome against what you actually wanted, not against the tool's
    own success message.
  - `drizzle-kit migrate` exits 0 and prints "migrations applied
    successfully!" even when zero migrations were applied (silent skip
    via journal `when` timestamp comparison). Post-apply DB state
    verification is required, not optional.
  - "Minor, not blocking" flags dismissed without verification have
    caused real bugs (April 22 timestamp-inversion finding). Verify
    first; downgrade to "not blocking" only after verification.
  - Count-based verification can false-positive when a column name
    appears on multiple tables or pre-exists on the target. Use
    `(table_name, column_name)` pair matching, not `IN (list)` counts.
- **Verify runtime behavior at recon time before composing against
  assumptions.** The TypeScript type system silently lies — and so do
  composition drafts written from spec text or memory. When verifying
  what a code path actually does, read the production code at recon
  time before composing tests, edits, or assertions against any
  assumption. Two failure modes share this epistemic root:

  **(A) Runtime type drift** — declared types don't match runtime
  values:
  - `timestamptz` columns return strings via postgres-js (TypeScript
    types declare `Date`); comparisons like `new Date() > columnValue`
    silently coerce the string to NaN, making the branch always
    fall-through.
  - `redirect()` throws `NEXT_REDIRECT` but is typed as `void`; action
    wrappers' catch-blocks can swallow the throw and produce
    "succeeds-but-doesn't-redirect" silent bugs.
  - JSONB metadata reads return string-encoded values that look like
    objects in TypeScript types but require `JSON.parse` at runtime.
  - UUID columns return strings even when typed as branded types or
    `Uuid`; admin SDK calls like `auth.admin.getUserById(uuid)` reject
    string-typed UUIDs that pass tsc.

  **(B) Production behavior drift** — composition assumes one
  behavior; production code does something else:
  - Sign-out / sign-in flows that `router.refresh()` in place instead
    of redirecting to `/login` — pages re-render with no session and
    fall through to a different signed-out branch.
  - Error message wording differs from spec quotation by punctuation
    or article (e.g., "Workspace name is too long." vs spec's "is too
    long" — same semantic intent, divergent string assertion).
  - Validation tiers (HTML5 client-side vs server-side action) shift
    which error path fires for a given test input — e.g., HTML5
    `maxLength={100}` truncates client-side before server validation
    sees the input; HTML5 `minLength={8}` blocks form submit before
    Supabase Auth password policy fires.
  - Audit emissions / events that spec mandates but production action
    code doesn't yet emit — composition tests assert against a row
    that was never written.
  - File path / route path / symbol export name drift from prompt or
    composition draft to production: prompt specifies
    `scripts/seed-sample-team.ts` (composer's mental file model);
    production has the file at `app/actions/seed-sample-team.ts`.
    Or: prompt's `revalidatePath("/dashboard/settings/members")`
    silently no-ops because the route lives in route group
    `(settings)` not `(dashboard)`. Composition references wrong path;
    shape-checks pass at tsc (paths are strings) but write fails at
    apply time, or — worse — silently misfires at runtime when a
    no-op operation succeeds against a non-existent path. Distinct
    from other sub-class B examples in that the drift is about
    NAMES/LOCATIONS, not contract semantics — but same epistemic
    root: composer's model of production differs from production's
    actual state.

  **(C) Compose-time external-contract drift** — composition draft
  (prompt, spec, memory, prior-arc precedent) asserts something about
  external-service contracts (SDK signatures, API response shapes,
  configuration semantics, service-vs-SDK config hierarchy) that
  diverges from the actual SDK source or service behavior. Distinct
  from sub-class A (type system lies at runtime) and sub-class B
  (production code does Y not X): the drift here is at COMPOSE TIME,
  in the assertion itself, before any code runs against the
  assumption.

  Examples:
  - Composition assumes `admin.signOut(userId, scope)` signature; SDK
    source is `signOut(jwt, scope)`. Caught at first test run; correct
    path is UI-driven sign-out (semantically equivalent +
    production-code-aligned).
  - Composition assumes Supabase `flowType: 'pkce'` SDK setting
    overrides backend project-level `flow_type=implicit`. Reality:
    `admin.generateLink` uses project-level config; SDK setting is
    only consulted when the project supports it.
  - Composition assumes `expect.stringContaining("action_link")`
    matches the URL value. Reality: `action_link` is the response
    *key name*, not a URL substring; the URL value is the action_link's
    contents.
  - Composition assumes Supabase preserves email capitalization in
    admin API queries. Reality: Supabase normalizes email local-part
    to lowercase before storage; `auth-arc-C-vitest-...` returns as
    `auth-arc-c-vitest-...` from `admin.listUsers`.
  - Composition draft for password recovery assumes the recovery
    email's action_link redirects directly to `/reset-password`.
    Reality: PKCE requires an `/auth/callback` exchange step first to
    establish session cookies via `@supabase/ssr`.

  Mitigations during recon (sub-class C specific):
  - For SDK signatures and response shapes, open the actual SDK source
    (e.g., `node_modules/@supabase/supabase-js/dist/.../api.d.ts`) and
    read the type signature directly. Don't quote from memory or
    composition prompts.
  - For service configuration (flow types, rate limits, project-level
    settings), read the live state from the service dashboard or via
    admin API at recon, not from SDK config inspection alone.
  - For test-framework assertions about response shape (matchers,
    type guards), verify the actual response payload via a one-off
    probe before locking the matcher — particularly for matchers that
    target "shape" rather than equality.
  - Service-level configuration (project settings, backend defaults)
    takes precedence over SDK-level configuration. When the SDK
    appears to ignore a setting, suspect a hierarchy override; verify
    via dashboard or admin API.

  All three modes hide because the surface signal (type signature, spec
  text, prior-batch precedent, SDK API memory) gives false confidence.
  Only reading the actual production code / service contract at recon
  time exposes the drift before composition.

  Mitigations during recon:
  - Print runtime types of values crossing system boundaries
    (`console.log(typeof x)` on DB reads, framework returns, third-
    party SDK responses).
  - For behavior assumptions: read the actual function body (action,
    page render, component handler) — not the spec wording or prior-
    batch test fixtures.
  - Verify exact error message strings by grep on production code,
    not by quoting spec verbatim into assertions.
  - For prompt-listed file paths, route paths, and symbol export
    names: verify each against the actual repo via `find`, `ls`, or
    `grep` BEFORE composing. Example recon commands:
        find app -type f -name "page.tsx" | grep <route-fragment>
        ls scripts/ app/actions/ | grep <filename-pattern>
        grep -rn "export.*<symbol-name>" lib/ db/
    Prompt drift from production paths is a recurring sub-class B
    flavor — codified at the 2026-05-13 Discipline Canon Review after
    6 catches at pre-compose recon (5 across Auth Arc Group A + 1 at
    Manual QA Sub-Step B). Path-list verification at composition-
    prompt start is cheap (~30 seconds per multi-file prompt) and
    catches drift that passes tsc/lint silently.

  Rule established 2026-05-02 (D-Playwright Commit 3) after three
  independent type-drift instances; expanded 2026-05-03 (F1 close)
  to encompass production behavior drift after three additional
  behavior-drift catches surfaced the shared epistemic root.

  **Six instances combined empirical case** (D-arc + E-arc + F1-arc;
  type-drift counted once per class):
  - D5 `ensureBootstrapped` metadata read — `user.user_metadata
    .pending_org_name` typed as `unknown`; runtime returned a string
    (type-drift class).
  - D4 `acceptInvite` redirect throw-vs-return — `redirect()` typed
    as `void`; throws `NEXT_REDIRECT` at runtime. Action's catch
    accidentally swallowed the throw (type/behavior overlap).
  - D-Playwright `getInviteContext` Date/string — `expiresAt` typed as
    `Date`; runtime returns string from postgres-js. 5+-day-latent
    production bug caught by deliberately constructed expired-invite
    smoke (type-drift class; load-bearing instance).
  - E4 expiry bug at `app/actions/invites.ts:198` — same timestamptz
    class as D-Playwright; caught while reading acceptInvite for rate-
    limit integration (NOT during deliberate type-drift verification).
    First non-arc-driven catch; demonstrates rule's value extending
    from "deliberate verification" to "alert reading discipline."
  - F1 d4-batch G14 sign-out flow — composition draft assumed Sign
    out → /login redirect; production reality is `supabase.auth
    .signOut() + router.refresh()` in place, falling through to
    `InviteSignupForm`. Behavior-drift caught at pre-flight via
    component read (behavior-drift class).
  - F1 d5-batch dual-tier validation — composition draft assumed
    single-tier validation for §5.5 row 2 + row 4; pre-flight read
    revealed HTML5 `maxLength={100}` + `minLength={8}` as first-line
    defenses with server-side as defense-in-depth. Drift didn't
    manifest because pre-flight read production code first
    (behavior-drift class; **preventive case** — empirical evidence
    for the rule's value when applied).

  Rule's medium-term value trajectory: codification → discipline
  internalization. Once the patterns (Drizzle Date type vs postgres-js
  string; `void` typed redirect that throws; client-side HTML5 tier
  vs server-side validation tier; spec-quoted error vs production
  string) become recognizable, alert reading at any recon time
  catches drift before it manifests.

  Empirical case strengthening (F2 close, 2026-05-04): preventive
  application at F2 PART 0 Step 4a. G14 sign-out flow could have been
  a 4th behavior-drift instance (composition draft assumed Sign out →
  /login redirect during F2 production-behavior review), but reading
  the component header at recon (`components/team/invite-email-mismatch.tsx`
  lines 17-19: "After refresh, the server component re-renders with
  no session and falls through to InviteSignupForm (Sub-path A)")
  confirmed the `router.refresh()` in-place behavior is deliberate
  UX. Spec §7.4 phrasing "Sign out and sign up with {invite_email}
  to accept" supports same-page transition. The rule's preventive
  value manifests when applied; track preventive cases as part of
  empirical case alongside drift instances. **2 preventive cases
  recorded** (F1 d5-batch dual-tier validation; F2 G14 sign-out flow);
  pattern is "drift didn't manifest because the rule was applied at
  recon" — distinct from "drift manifested then fix-forward absorbed."
  Both are evidence; preventive cases are the silent ones.

  Empirical case strengthening (F2 EXTENDED Auth Arc planning, 2026-05-05):
  6th + 7th instances of sub-class B (production behavior drift).
  Particularly notable case at Finding 1's root cause: `seed-sample-team.ts:121`
  had an inline COMMENT at line 118 ("synthesized UUIDs, no auth.users
  backing") that was accurate when the seed was originally written, but
  became false after migration `0011_steady_fixer.sql` added the
  `profiles.id → auth.users(id)` FK constraint. **The comment was the
  source-of-truth at compose time; canon-16 rule operates at exactly
  this interface** (verify runtime behavior, not cached comments).
  When recon read the migration's actual FK list AND the seed code,
  the contradiction was immediate. Without canon-16 discipline, the
  Auth Arc Group A fix would have composed against "the seed code
  comments tell me what it does," and would not have caught that the
  underlying FK constraint had silently invalidated those comments.
  Finding 2 is the 7th instance (chained with 6th): composition would
  have assumed onboarding completion path "just works"; runtime
  behavior is "stuck in infinite redirect loop because seed crashes
  mid-flow at line 121, preventing markOnboardingComplete from ever
  firing, leaving onboarded_at NULL forever, triggering
  shell-data.ts:80's redirect on every subsequent login." Empirical
  case at 7 instances total (4 type-drift + 2 preventive cases + 1
  comment-staleness + chained behavior-drift); canon-16 expansion
  validated. The interface where canon-16 operates: anywhere the
  source-of-truth for behavior reasoning is something other than
  the code currently executing in production (specs, comments,
  type signatures, prior tests, mental models).

  Empirical case strengthening (F2 EXTENDED Tier 2, 2026-05-06):
  9th + 10th + 11th instances of sub-class B at the audit_log RLS
  reconciliation arc, all caught at compose time before they could
  manifest:

  **9th instance — auth.uid() vs current_app_user_id() (helper-choice
  drift).** Migration 0016 draft used `auth.uid()` (Supabase
  convention; reads `request.jwt.claim.sub`). Lane's app context
  sets `app.current_user_id` GUC via `withDbSession`, NOT
  `request.jwt.claim.sub`. `auth.uid()` would have returned NULL
  in Lane runtime and rejected every non-NULL `actor_user_id`
  INSERT — silently breaking the policy at runtime even though
  pgtap might pass under a setup that simulated JWT context.
  Catch came at compose time via reading `db/user.ts:74` (`SET
  LOCAL ROLE authenticated` + `select set_config('app.current_user_id'
  ,...)`) — the migration's policy substituted `public.current_app_user_id()`
  which reads GUC first, falls back to JWT claim. Pattern: Supabase
  conventions don't always match Lane's runtime; verify the actual
  identity-resolution path before composing policy WITH CHECK
  predicates.

  **10th instance — pgtap scenario (c) invariant assumption drift.**
  Test scenario (c) initially assumed Lane uses workspace_members
  for membership check (workspace_members.user_id = current AND
  workspace_id = arg). Reality: `is_current_org_member` reads
  `profiles.org_id` of the current user (consistent with 4+
  existing policies in migration 0005). Assumption surfaced when
  pgtap rejected scenario (c)'s initial setup as not matching
  the policy's actual behavior. Test corrected to test the
  genuine attacker boundary: "user with no profile" (orphan auth.users
  row, no profile, no workspace_members) rather than "user with
  profile but no workspace_members." Policy unchanged. Pattern:
  invariant assumptions about WHICH table is the source-of-truth
  for membership/role/identity drift between phases of code; verify
  by reading the function body, not assuming from naming.

  **11th instance — cross-author durable-database-state documentation
  drift (collab-PR collision).** PR #96 (Nischal, commit f42ef3e)
  shipped `COMMENT ON TABLE audit_log IS '...service-role-only
  access pattern...'` based on the migration 0011 compose-time
  invariant (true at that compose time). Became false after F1
  added direct authenticated-role audit emissions and PR #94
  activated RLS enforcement. PR #96 was generated by Claude Code
  in another contributor's session without visibility into F1
  emissions or PR #94 role-swap impact. Notable: this was DURABLE
  in-database-state documentation drift, not just code comment drift
  — once the COMMENT lands in production it persists until amended.
  Tier 2's reconciliation included a `COMMENT ON TABLE audit_log`
  correction in migration 0017 superseding 0016's now-false comment.
  Pattern: source-of-truth claims (whether code comments, table
  comments, parking-lot annotations, or migration headers) drift
  over time when not anchored to runtime verification. The drift
  surface is wider than initially codified: includes durable
  database-side documentation (COMMENT ON TABLE, COMMENT ON COLUMN,
  COMMENT ON FUNCTION) that future readers and tools (psql \d+,
  Supabase Studio, Drizzle introspection) treat as authoritative.

  Empirical case at 17 instances total (4 type-drift + 2 preventive
  cases + 11 sub-class B behavior/comment drift). Canon-16's
  expansion to encompass durable-state documentation drift extends
  the rule's surface from "code as source-of-truth" to "all
  durable artifacts as source-of-truth interfaces."

  Empirical case strengthening (Discipline Canon Review, 2026-05-13):
  sub-class B grew by 6 path-list-drift instances + sub-class C
  newly added with 7 compose-time external-contract drift instances.

  **Sub-class B 12th-17th instances** (path-list drift; Sub-Step 3
  of Discipline Canon Review):
  - 12th — Group A seed file path: prompt said
    `scripts/seed-sample-team.ts`; actual is
    `app/actions/seed-sample-team.ts`.
  - 13th — Group A admin client export name: prompt said
    `createSupabaseAdmin`; actual is `createAdminClient`.
  - 14th — Group A test file directory: prompt said
    `test/auth-context.test.ts` (unit); actual is
    `test/integration/auth.test.ts` (integration tier per project
    convention).
  - 15th — Group A migration filename convention drift.
  - 16th — Group A CHANGELOG location: prompt said
    `DOCS BIG/docs/CHANGELOG.md`; actual is repo root.
  - 17th — Manual QA Sub-Step B settings route prefix: prompt said
    `/dashboard/settings/*`; actual is `/settings/*` (route group
    `(settings)` URL-invisible).

  **Sub-class C 1st-7th instances** (compose-time external-contract
  drift; Sub-Step 2 of Discipline Canon Review; full enumeration in
  this commit's CHANGELOG entry):
  - 1st — Group C Step 4 PKCE/exchange architectural gap (redirectTo
    targeting / cookie-establishment chain).
  - 2nd — Group C unit test matcher mismatch
    (`expect.stringContaining("action_link")` vs response key name).
  - 3rd — Group C TEST_PREFIX case-sensitivity (Supabase email
    local-part lowercase normalization).
  - 4th — Group C Step 7 Lane Dev implicit-flow project-level
    setting overrides SDK `flowType: 'pkce'`.
  - 5th — Group C Step 7 recovery session bleed without explicit
    `signOut` (Lane middleware bounce).
  - 6th — Group C Step 8 `signOut` mock orphan in unit test
    (production-code-edit + mock-shape drift).
  - 7th — Manual QA Sub-Step C `admin.signOut(jwt, scope)` SDK
    signature vs assumed `(userId, scope)`.

  **Empirical case at 30 instances total** (4 type-drift + 17 sub-
  class B behavior/comment/path drift + 7 sub-class C compose-time
  external-contract drift + 2 preventive cases). Canon-16's three
  sub-classes now span the full spectrum of composer-vs-production
  drift: A (runtime type system lies), B (production code does Y
  not X, or paths/comments drift from production state), C
  (composer's model of external service contracts diverges from
  actual SDK source or service behavior at COMPOSE TIME).

### Pre-composition recon on architecture-sensitive surfaces

Before composing changes to migrations, RLS policies, schema, or
durable database-side documentation (COMMENT ON TABLE / COLUMN /
FUNCTION), run `git fetch origin main && git log HEAD..origin/main`
to surface unmerged collaborator commits the current context window
may not include.

Trigger: any Claude Code session composing against a working tree
on an architecture-sensitive surface, where collaborators (other
Claude Code sessions, human engineers, automation) may have landed
work the current session did not see.

Failure mode prevented: mid-session collaborator-PR collision.
Three documented instances:
- April 19 pre-A1 5-PR reconciliation.
- PR #94 downstream impact requiring F2 EXTENDED Tier 2.
- PR #96 collision with draft migration 0016 requiring Path B
  rebase + renumber 0016 → 0017.

Cross-reference: sibling to canon-16 sub-class B. Rule 18 prevents
collisions via pre-composition recon. Canon-16 sub-class B
reconciles them when prevention failed or wasn't applied. Both
belong on the canon; they cover different points in the timeline.

Rule established 2026-05-07 after the 3rd documented collision
(PR #96 vs draft migration 0016 at 2026-05-06 Tier 2
reconciliation) reached the codification trigger.

### Blocker-gated cleanup before spine work

Before starting any spine item (a checklist entry on the active
roadmap), walk the full parking lot and classify each entry as
blocker / partial-blocker / non-blocker against that specific
spine item. A blocker is something that, left unfixed, will cause
the spine item to fail, produce wrong results, or be un-verifiable.
A partial-blocker is a multi-faceted item where some facets block
the spine item and others don't.

Rules:
- Fix all full blockers completely before starting the spine item.
- Fix partial blockers completely too — not just the slice that
  unblocks the current item. Partial fixes create re-discovery
  overhead for every future spine item that hits the same parking
  lot entry.
- Non-blockers stay parked until they become blockers for a later
  item.
- Classification is investigation, not pattern-matching. Don't
  dismiss items as non-blocking based on surface read ("drift is
  bad → fix now"); verify the specific block condition ("does
  Date.now() today exceed prev_max? — yes → no block").
- Docs updates for each cleared or newly discovered parking-lot
  entry land within the same session, bundled per the docs-update
  granularity rule under ## Commit discipline.

Rule established 2026-04-22 after the B1 session's 74-item parking
lot made ad-hoc triage infeasible. Review cadence: re-read at end
of week 4 and adjust if parking lot items are being discovered
faster than they resolve (indicator of under-classification).

### Column-name verification before raw SQL composition

Raw SQL (migrations, RPCs, pg-tap tests, ad-hoc probes) must
reference tables and columns by their SQL identifiers, not by
Drizzle field/var names. The two often match (e.g., `profiles.id`),
but diverge in three known instances where Lane uses a
different Drizzle alias than the SQL table/column name:

- workspaces (Drizzle) = organizations (SQL table)
- teams (Drizzle) = projects (SQL table)
- teamMemberships (Drizzle) = project_members (SQL table)
- Columns: project_members.teamId (Drizzle) = project_id (SQL)

Before composing raw SQL that references any table listed above
(or any table where the author is unsure), query information_schema
for the authoritative identifier reference:

  SELECT table_name, column_name, data_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name IN (...);

Compose SQL against the probe output, not against the Drizzle
schema file. Information_schema reflects the live database state;
Drizzle schema files reflect author intent, which can drift from
the live state between edit-and-generate or between regenerate
cycles.

Observed in: B2 PART 3 (author wrote `project_members (team_id, ...)`
based on the Drizzle field; caught pre-append by manual re-check;
would have failed at test time with "column team_id does not
exist"). Subsequently adopted pre-emptively in B2 PART 5 as
step 5a; caught nothing because the discipline prevented the class.

Rule established 2026-04-23 after two B2 encounters with the same
class of bug.

### Spec-drift mechanical sweep before spine work

Before composing migrations, RPCs, views, or any "spine" raw SQL
that references SQL identifiers (columns, tables, types, functions),
run mechanical greps over `docs/user-flows-spec.md` and any other
authoritative spec docs to catch drift between spec text and live
schema state. The audit covers two classes:

(a) Migration filename references — `\d{4}_\w+\.sql` patterns in
spec text checked against the actual `db/migrations/` directory
listing (catches stale references after migration renumbers).

(b) Bare SQL identifier references — column/table/function names
mentioned in spec text checked against `information_schema` query
results (catches column-rename drift like `owner_user_id` →
`owner_id`, table-rename drift like `organizations` → `workspaces`).

Trigger to run the sweep:
- After every migration renumber.
- After every spec edit that mentions a SQL identifier.
- Before composing any new migration that references
  spec-documented identifiers (as a pre-spine check).
- As a quarterly backstop even without a triggering event.

Without the audit, spec-borrowed SQL composition can silently
fail at first-statement execution with "column does not exist"
or "relation does not exist" errors. Pre-B3 mechanical sweep
caught 14 sites including 1 fatal usage that would have aborted
B3's first ALTER statement.

Observed in: pre-B3 spec patch (commit 58db6b7) caught
`owner_user_id` → `owner_id` drift at spec §4.3 L435 + 13
filename-reference drifts. Pre-B4 spec patch (commit 9b22e6e)
caught left_at column-reference drift via the same mechanical
sweep. Third independent occurrence of spec-drift-as-blocker
triggered codification (per Line 522 parking-lot trigger
condition: counting Line 461 owner_user_id, L517 filename refs,
and B4 left_at as the three triggering occurrences).

Rule established 2026-04-28 after B4's third independent
occurrence of spec-drift-as-blocker.

### Pre-edit composition discipline

When PART 1 composes proposed code bodies for existing files, the
composition step must include a diff against the actual current code.
Composition top-down from spec examples produces drift when the
current code:
  - Implements the same surface differently
  - Has constraints not visible in the spec (try/catch wrapping,
    middleware ordering, framework conventions)
  - Self-heals corner cases the spec example doesn't show

Pattern: each file modification proposal in PART 1b should:
  1. Read the actual current code (already done in PART 1a recon)
  2. Diff the proposed body against the current line-by-line
  3. Call out divergences explicitly in the proposal text
  4. Either revise the proposal to match current code, or call out
     the deviation with rationale before STOP

Cost ~5 min per target file. Upside catches structural mismatch
before edit time rather than mid-PART 2 mid-correction.

Rule established 2026-04-28 (C1 session) after two occurrences
within same session: auth.ts (3 divergences caught at PART 2a)
and layout.tsx (try/catch redirect-swallow caught at PART 2d).

**Schema reads in test composition recon.** Test composition (unit
or integration) often uses Drizzle queries that depend on property
names diverging from SQL columns. The general "Column-name
verification before raw SQL composition" rule above covers raw SQL
but not Drizzle property paths; the "Pre-edit composition
discipline" rule above covers code under modification but not
new test files composed top-down from action specs.

Before composing test bodies that use Drizzle property paths on:
  - tables in the dual-naming list (workspaces/organizations,
    teams/projects, teamMemberships/projectMembers)
  - any FK-having table the author hasn't read recently
  - any table with NOT NULL columns beyond id + timestamps

read the actual `db/schema/<table>.ts` file and capture:
  1. Property names (Drizzle) vs SQL column names — they diverge
     even within the same dual-naming pair (e.g., `workspaceMembers
     .workspaceId` reads `workspace_id`; `teamMemberships.teamId`
     reads `project_id`)
  2. NOT NULL constraints not covered by `.notNull()` chain
     defaults (e.g., `teams.createdBy` NOT NULL — surfaces only
     at INSERT time, invisible to property-name probes)
  3. FK targets relevant to cleanup ordering (e.g., `projects
     .created_by → profiles.id` forces teams cleanup BEFORE
     profiles cleanup in afterEach)

Compose against the schema file output, not against memory or
against the table-name part of the dual-naming entry alone.

Cost: ~5 min per FK-having or dual-named table referenced. Upside:
catches schema-knowledge gaps at composition time rather than at
test-execution time (where each gap = one full red-test cycle).

Rule established 2026-04-29 (C2 session) after 4 schema-knowledge
gap fixes during integration test composition: workspaceMembers
.workspaceId vs orgId (5 occurrences within one file), teamMemberships
.teamId vs projectId, teams.createdBy NOT NULL surfaced at INSERT,
FK-leaf cleanup ordering with teams-before-profiles per projects
.created_by FK. 5 retries during PART 2g triage despite the existing
Pre-edit composition discipline rule being in place — the gaps
were schema-property-level, not code-structure-level.

**RPC body reads in PL/pgSQL recon.** Action-layer wrappers around
SECURITY DEFINER RPCs need exact knowledge of the RPC's error-shape
contract — RAISE EXCEPTION (catch-block branches required) or
RETURN QUERY SELECT false, msg + RETURN (post-call branch with
success=false required). Migration summaries describe the contract
but ambiguously across both shapes; only the PL/pgSQL body is
canonical.

Before composing the action's catch/branch logic against:
  - any SECURITY DEFINER RPC introduced in a recent migration
  - any RPC whose error-shape isn't already documented in working code
  - any RPC where the migration summary uses ambiguous phrasing
    ("returns N error strings", "RPC raises gates")

read the actual `db/migrations/NNNN_*.sql` file and capture:
  1. Error path style — RAISE EXCEPTION (msg propagates via catch) vs
     RETURN QUERY SELECT false, msg + RETURN (msg arrives in result row)
  2. Returned shape on success vs failure (TABLE columns, scalar
     returns)
  3. Side-effect ordering (which DML fires before which RAISE / RETURN)
     — affects whether failures roll back partial state or commit it

Compose against the migration body output, not against memory or
the migration's summary description alone.

Cost: ~5 min per RPC wrapper. Upside: catches behavioral bugs in
error handling that pass tsc + lint but ship dead-code mappings —
exactly what would have shipped if C3's PART 2a review hadn't caught
the misplaced RPC_ERROR_MAPPING in ownership.ts's catch block (where
gate failures don't reach because migration 0014 RPC uses RETURN
QUERY, not RAISE EXCEPTION).

Rule established 2026-04-29 (C3 session) after recon-debt finding:
PART 1a recon read migration 0014's signature + summary contract but
not its body. PART 2a composition placed RPC_ERROR_MAPPING inside
catch block matching a RAISE-style assumption. PART 2b STOP review
caught the divergence by reading the body. Refactor at PART 2a-r
moved mapping to success=false branch with Map.get(); 7 unit tests
passed first run against corrected behavior. Sibling to C2's "Schema
reads in test composition recon" sub-bullet — both extend Pre-edit
composition discipline to specific recon classes (Drizzle property
paths and PL/pgSQL bodies, respectively).

**Enum-overlap verification across similarly-named columns.** When
composing comparisons that cross table boundaries on similarly-named
columns (e.g., both `profiles.role` and `workspace_members.role`
exist), verify the enum value sets overlap before writing the
comparison. Two columns named `role` may have entirely different enum
members ("lead" vs "owner"), making cross-table comparisons either
structurally impossible (tsc-caught) or worse, silently wrong (when
overlap is partial — privilege-escalation risk). The schema-reads
sub-rule captures property names + NOT NULL + FK; this sub-rule
extends it to enum compatibility.

Codified after C4 PART 2a caught a bug where `if (profile.role ===
"owner")` was structurally impossible (profile.role enum lacks
"owner") and `ADMIN_OR_OWNER` check on profile.role was a
privilege-escalation hole. CLAUDE.md Part 19 documents the specific
dual-enum gotcha; this sub-rule generalizes it. Cost: ~3 min per
cross-table role/status comparison. Saves: structurally impossible
comparisons that pass review on shape but fail at tsc, AND silent-bug
paths where partial overlap enables wrong behavior.

**Action-import freshness recon.** When adding or refactoring server
actions (e.g., creating a new action layer like
`app/actions/members.ts`), the existing UI may already import a
same-named action from a legacy module. Stale imports cause silent
wiring bugs — the UI calls the old action; the new canonical action
is unused; tests pass on the new action while the UI exercises the
old one with different semantics.

Before declaring an action layer complete, grep:

```bash
grep -rn "import.*<actionName>" app/ components/ --include="*.tsx"
grep -rn "from \"@/app/actions/<old-module>\"" app/ components/
```

For each match, verify it points to the canonical (new) action, not
a legacy stub. If a legacy action exists with the same name in a
different module, decide explicitly: rename the new one, delete the
legacy stub, or migrate consumers. Don't ship two same-named actions
with different semantics in the codebase simultaneously.

Codified after C4 closed with `members-list.tsx` still calling
`@/app/actions/settings.removeMember` (legacy hard-delete) instead of
the C4 `@/app/actions/members.removeMember` (spec-compliant
soft-delete via `left_at`). Tests passed on the new action;
production would have continued silently destroying historical
references via the old action. Caught in D1 PART 1a recon. Cost:
~2 min grep per new action layer. Saves: silent wiring bugs that
only manifest when a downstream feature finally uses the new action.

**Recon-finding-of-already-shipped-infrastructure.** Recon explicitly
inventories what existing earlier-phase work already provides toward
this arc's surface before estimating arc effort. Many arcs that look
from-scratch are actually "close spec-compliance gaps in already-shipped
surfaces." Estimating arc effort without this inventory consistently
overestimates by 50-200% — the wasted-effort risk is composing a
duplicate build that re-ships infrastructure already in main.

Required pattern: PART 0 recon includes a grep + file-tree pass for
"what existing earlier-phase work already provides toward this arc's
surface" alongside the usual "what does this arc need to build?"
question. The inventory specifically looks for: action-layer functions
named for the surface, components named for the surface, route paths
matching the surface URL, schema/migration coverage of the surface's
tables. If any of these turn up substantial prior implementation,
re-estimate before composing.

Codified after three independent instances:
- D4: C2 already shipped most of D4's infrastructure (`acceptInvite`
  action, `InviteSignupForm` component, `/invite/[token]` route,
  `invites` schema). D4 reduced from "from-scratch build" estimate to
  "close 3 spec-compliance gaps at the page level." Without recon,
  ~6+ hour wasted-effort risk.
- D5: C1 already shipped most of D5's surface (`signup()` action,
  `ensureBootstrapped`, `/signup` route, recovery banner). D5 reduced
  from "from-scratch /signup build" to "close 3 spec-compliance gaps +
  complete recovery story + fix latent bug."
- D-Playwright: A2a/A2b already shipped most of the e2e infrastructure
  (`playwright.config.ts`, smoke harness, email-capture pattern, CI
  e2e job scaffold). D-Playwright arc reduced from 3-4h "build harness
  + tests" to 1.5-2h "compose tests on validated harness."

Each instance had the same shape: arc estimate based on "this is new
surface" framing; PART 0 grep surfaced existing infrastructure that
brought the actual scope to a fraction of the estimate. The discipline
costs ~5-10 min per arc; the catch saves multi-hour rebuilds. Sibling
to "Action-import freshness recon" above — that rule covers stale
imports of legacy actions; this rule covers wholesale prior
implementation of the arc's surface.

Rule established 2026-05-02 (D-Playwright Commit 3) after the third
independent instance.

Empirical case strengthening (E1 close, 2026-05-02): 4th instance,
**first post-codification application**. E1 PART 0 recon found 3 of 5
spec'd templates already shipped (`inviteEmail` at C1, `ownership
TransferredEmail` at C3, `memberRemovedEmail` at C4). E1's scope was
confirmed bounded at recon time (~10 min investment), preventing
1.5-2h of redundant work that would have surfaced during build. The
rule's value: catch "looks-from-scratch but isn't" arcs at PART 0,
before composition starts. Working in practice as designed — the
canon's first post-codification proof of empirical value.

Scope expansion observation (E1 close, 2026-05-02): the rule's
codified wording covers **runtime infrastructure inventory**. E1
surfaced a parallel dimension — **CI quality gates** (coverage
thresholds, lint baselines, branch protection rules) — that PART 0
should also inventory. E1 Commit 1 (`fb0a1d8`) shipped functional
code that broke CI on the coverage threshold gate; the gate wasn't
inventoried at PART 0 because the rule's wording focused on what
exists in the codebase, not what gates the codebase. Recovery via
fix-forward (`43c62e6`) was clean but avoidable. Tracked as parking-
lot item for 3rd-instance trigger before codifying as Rule 1 sub-
bullet expansion.

Empirical case strengthening (E2 close, 2026-05-03): 5th
post-codification application. PART 0 confirmed 7 of 10 components
already shipped (`lib/cron/auth.ts` Bearer auth helper, `vercel.json`
schedule mechanism, `db/schema/invites.ts` with `expires_at` column,
`CRON_SECRET` env wiring post-rotation, vitest infrastructure,
`test/cron-auth.test.ts` test pattern reference, Drizzle delete chain
pattern). E2's actual scope: 1 new route + 1 new test + `vercel.json`
schedule entry. Estimate ~1h held; actual ~45-60 min including push +
CI verification. Pattern is consistent enough across 5 post-codification
applications (D4 + D5 + D-Playwright + E1 + E2) that "PART 0 catches
scope-bounding compression at ~70-80% infrastructure-already-shipped
ratio" is now operational expectation, not exception.

The **CI quality gate dimension** was applied at recon Step 7 (2nd
deliberate application after E1 PART 0's 1st-instance discovery).
Recon explicitly projected 4 branches needing 100% coverage to maintain
the +0.37% margin floor; implementation delivered exactly that.
Branches margin grew +0.37% → +0.53% (+0.16% improvement); all 4
metrics expanded their margins simultaneously. The discipline is
working: PART 0 inventories coverage thresholds AND projects test
coverage impact AS gate, not aspirational guidance. Test scope is
gate-aware at composition time. Track for 3rd-instance trigger before
codifying as Rule 1 sub-bullet expansion or standalone rule.

Empirical case strengthening (E4 close, 2026-05-03): 7th
post-codification application. PART 0 confirmed 9 of 12 components
already shipped (lib/rate-limit.ts foundation with selectRateLimiterConfig
+ ensureLimiters lazy init, fail-closed-in-prod pattern, Upstash Redis
client, sliding-window + prefix + 429 response patterns, caller
integration pattern (API routes adapted to Server Actions),
audit_log schema with text event_type, vitest + console-spy convention
from test/rate-limit-config.test.ts, Server Action error-shape
convention, next/headers IP extraction). E4's actual scope: 3 new
checkers + 3 caller integrations + 1 new test file. Estimate ~1h25m;
actual ~1h45m including expiry-bug addendum. Pattern consistent across
7 applications (D4 + D5 + D-Playwright + E1 + E2 + E3 + E4) at
~70-80% infrastructure-already-shipped ratio. The rule's value is
no longer "novel discovery" — it's "operational expectation."

Empirical case strengthening (E3 close, 2026-05-03): 6th
post-codification application. PART 0 confirmed 11 of 15 components
already shipped (`lib/cron/auth.ts` Bearer auth helper, `vercel.json`
schedule mechanism, E2's `cleanup-invites/route.ts` canonical pattern,
E1's `autoPromotedToOwnerEmail` template, `sendEmail` chokepoint,
`audit_log` schema with `text` event_type — no enum migration needed,
`workspace_members` + `organizations` + `profiles` schemas, B4's
`orphaned_workspaces` view from migration 0015 handling the no-admin
fallback automatically, vitest infrastructure, LANE_FOUNDER_EMAIL env
var). E3's actual scope: 1 new route + 1 new email wrapper + 1 new
test + `vercel.json` schedule entry. Estimate ~2h held; actual ~1h45m
including Test 8 addendum. Pattern is consistent across 6 applications
at ~70-80% infrastructure-already-shipped ratio (D4 + D5 + D-Playwright
+ E1 + E2 + E3). PART 0's scope-bounding compression is now
operational expectation across both phases of the E-arc.

Empirical case strengthening (F1 close, 2026-05-03): 8th-11th
post-codification applications, all within F1 arc. The rule applied
**recursively** at F1 — the original PART 0's coverage matrix was
itself a hypothesis that the PART 0 addendum tested via the same
discipline (read existing test surfaces; verify what each Playwright
spec actually exercises vs what's claimed at file-existence level).

- **8th application (F1 PART 0 — manual QA recon)**: surfaced 16 of 20
  test files + 7 e2e Playwright specs already shipped covering
  §5-§11. Original Option A lean was "manual clickthrough ~2h" given
  comprehensive automated coverage at file-existence level. (Lock B
  pivot at addendum revised this — the file-existence signal was
  insufficient depth proxy; addendum re-recon caught the gap.)
- **9th application (F1 PART 0 addendum — coverage-depth audit)**:
  rule applied recursively to coverage matrix. Read each Playwright
  spec in full to classify FULL_E2E vs PARTIAL_E2E coverage at
  flow-level; surfaced 4 FULL + 6 PARTIAL flows with 16 sub-flow
  gaps catalogued. The recursive application is the rule's own
  validation: when the inventory itself is a hypothesis, re-recon
  with depth tests it. Same epistemic discipline at one level deeper.
- **10th application (F1 d1-batch — invite + member operations)**:
  pre-flight caught 5 deviations (1 implementation gap at G6 +
  4 operational adjustments: waitForEmail signature, template return
  shape, event_type variant suffixes, eventData payload shapes).
  Composition draft would have failed at edit time on all 5;
  recon corrected each before composition.
- **11th application (F1 d4-batch — invite-accept flows)**: pre-flight
  caught 2 implementation gaps (G7+G8 + G16) + 1 architectural
  finding (G14 sign-out flow assumption). G7-A folded into batch
  per "size-small AND design-clear" boundary; G16 deferred per
  "design-required" boundary; G14 verification adapted at
  composition.

Pattern across 11 post-codification applications now operational
expectation: PART 0 catches scope-bounding compression at ~70-80%
infrastructure-already-shipped ratio; pre-flight at each substantive
batch surfaces 1-5 deviations from composition draft. The rule's
discipline value compounds across an arc — F1 PART 0 addendum's
recursive application demonstrates the rule extends to its own
output (the inventory).

Empirical case strengthening (F2 close, 2026-05-04): 12th
post-codification application. F2 PART 0 inventoried existing
infrastructure for QA execution (Lane Dev Supabase, Resend dev mode,
ENABLE_TEST_EMAIL_CAPTURE wired, test fixtures available, weekly-
digest cron scheduled at `0 9 * * 5`, CI runtime stable at ~5m30-42s
across all F1 batches with **zero retries** — `retries: 2` config not
exercised). PART 0's scope-bounding compression validated empirically:
F2 had 0 production-code fix candidates from F1 introspection. The
inventory's value-shape extends to recon-only arcs (no composition
output) where the rule's question is "what's already validated?" not
"what's already shipped?" — both are scope-bounding inventories.
Pattern continues across 12 applications consistent at the operational-
expectation level rather than novel-discovery level.

Empirical case strengthening (F2 EXTENDED Auth Arc planning, 2026-05-05):
13th post-codification application. Auth Arc planning session
inventoried existing auth infrastructure: 5 routes (`/login`,
`/signup`, `/invite/[token]`, `/auth/callback`, `/onboarding`),
3 server actions (auth.ts, invites.ts, onboarding.ts) + 2 sample-data
actions (seed-sample-team, clear-sample-team), 5 lib utilities
(auth-context, bootstrap-access, supabase/{server,client,admin},
dashboard/shell-data), 3 RPCs (bootstrap_organization_membership,
accept_invite_membership, transfer_workspace_ownership). The recon's
value is particularly clear in this application: planning composition
could have composed against a "we need to build all of this"
assumption, but recon revealed substantial existing infrastructure
to extend rather than rebuild. Auth Arc scope reduced from
"multi-week build" to "~9-13h fix arc" specifically because most
plumbing already exists. Pattern continues across 13 applications
operationally consistent. The application also validates the rule's
extension to planning-session contexts (not just fix arcs): the
inventory question shifts from "what's already shipped that we won't
re-ship?" to "what's already shipped that constrains the scope of
what we're about to build?" — both are scope-bounding inventories.

Empirical case strengthening (F2 EXTENDED Tier 2, 2026-05-06):
14th post-codification application across multiple grain sizes at
the audit_log RLS reconciliation arc:

- **Helper reuse** — re-used `is_current_org_member` and
  `current_app_user_id` SECURITY DEFINER helpers from migration
  0005 instead of creating new policy-internal logic. Migration
  0017 is 88 LOC (+ snapshot); a duplicated-helper variant would
  have been 200+ LOC and inconsistent with 4+ existing policies.
- **Verification surface inventory** — recognized that the existing
  e2e suite (`d1-members.spec.ts` + `d2-ownership.spec.ts` +
  `d3-leave-workspace.spec.ts`) already covered 5+ of 7 affected
  audit_log call sites at action-layer integration. Q-T2-3
  satisfied by combining pgtap (policy semantics at SQL layer)
  with existing e2e suite (action-layer integration through full
  app stack); no new test code needed beyond the pgtap regression.
- **Doc surface inventory** — recognized that
  `DOCS BIG/docs/rls-audit.md` already exists with `BLOCKED on #71`
  preambles, suggesting an intended-but-incomplete RLS audit. The
  doc is largely reusable as the RLS Audit Arc starting point;
  status refresh + additions, not from-scratch composition.

Pattern continues across 14 applications operationally consistent.
The application also extends the rule's grain-size: a single arc
applied the discipline at three distinct interfaces (helper-level,
test-suite-level, doc-surface-level). PART 0 inventory + scope
investigation reduces composition scope rather than expanding it,
at every grain size where the question can be asked.

**CI quality gate inventory.** Recon explicitly inventories CI quality
gates in addition to runtime infrastructure. Coverage thresholds,
branch-coverage margins, lint baselines, and any other CI-side gates
that affect what counts as "shippable" are PART 0 disciplines. Project
the new arc's impact on each gate AS gate (i.e., as hard constraint),
not aspirational guidance. Sibling expansion to "Recon-finding-of-
already-shipped-infrastructure" above — where that rule covers what
already exists in the codebase that gates scope, this rule covers what
gates the codebase that affects shippability. Both are PART 0
inventory disciplines.

Required pattern: PART 0 includes a step that
(1) reads the project's CI configuration (`vitest.config.ts` for
coverage thresholds, `.github/workflows/*.yml` for build gates,
`.eslintrc*` for lint rules);
(2) identifies the specific gates the new arc's surface will affect;
(3) projects the arc's impact on each affected gate with explicit
math at recon time (e.g., "+9 new branches; need 100% coverage to
maintain +0.53% margin floor");
(4) locks test scope at PART 0 to satisfy the projected gate
constraints.

Three independent instances, each with measurable consequences:

- **E1 (1st instance — discovery)**: PART 0 didn't inventory coverage
  thresholds; Commit 1 (`fb0a1d8`) shipped functional code that broke
  CI on the coverage gate (`lib/email/templates.ts` had been at 0%
  coverage since C-arc; +91 lines pushed global aggregate below 65%).
  Recovery via fix-forward (`43c62e6`) shipped the spec-mandated
  template integration smoke test, lifting `lib/email/templates.ts`
  to 100% lines/functions and restoring global aggregate above all
  4 thresholds.
- **E2 (2nd application — first deliberate use AT recon)**: PART 0
  Step 7 explicitly projected 4 new branches needing 100% coverage to
  maintain the +0.37% branches margin floor (E1's thin gate).
  Implementation delivered exactly that; branches margin grew
  +0.37% → +0.53% (+0.16% improvement); all 4 metrics expanded
  margins simultaneously.
- **E3 (3rd application)**: PART 0 Step 8 projected 9-10 new branches
  with explicit math (~7-8 in cron route + ~2 in email wrapper).
  Implementation delivered; branches margin grew +0.53% → +0.78%
  (+0.25% improvement); all 4 metrics expanded margins simultaneously.

Empirical pattern — branches margin growth across the E-arc close
states:

| Close | Branches margin | Delta |
|---|---|---|
| E1 | +0.37% (thin) | (baseline post-fix-forward) |
| E2 | +0.53% | +0.16% |
| E3 | +0.78% | +0.25% |

Cumulative growth +0.41% across two arcs validates the rule's value —
it prevented E1's gate-failure mode from recurring in E2 or E3, and
converted what was tracked as a temporary CI fragility (parking-lot
2026-05-02) into a comfortably above-floor margin.

Rule established 2026-05-03 (E3 Commit 2) after three independent
instances + 2-arc empirical validation. Codifies the dimension
parking-lotted at E1 close + tracked through E2 close.

Empirical case strengthening (E4 close, 2026-05-03): **1st post-
codification application**. PART 0 Step 5 projected ~9 new branches
needing 100% coverage to maintain the +0.78% margin floor (E3 close).
Implementation delivered with the **biggest single-arc margin growth**
across the entire E-arc:

| Close | Branches margin | Δ |
|---|---|---|
| E1 | +0.37% (thin floor post-fix-forward) | (baseline) |
| E2 | +0.53% | +0.16% |
| E3 | +0.78% | +0.25% |
| **E4** | **+2.15%** | **+1.37%** ← biggest single-arc growth |

Cumulative growth +1.78% across 3 arcs. Statements grew 67.49% → 71.09%
(+3.60%); branches 65.37% → 67.15% (+1.78%); functions 47.84% → 49.49%
(+1.65%); lines 67.07% → 70.54% (+3.47%). The temporary CI fragility
tracking item from E1 close (parking-lot 2026-05-02, resolution
criterion: branches margin >+3% buffer) is approaching resolution at
+2.15%; needs ~0.85% more growth — F-arc may close it naturally.

The rule is now empirically validated as designed. PART 0 inventory
of CI quality gates → explicit branch math at recon → test scope
locked at composition → 100% branch coverage → margin growth.
Discipline working at consistent precision across 4 applications
(E1 discovery + E2/E3/E4 deliberate uses).

Empirical case strengthening (F1 close, 2026-05-03): **2nd-4th
post-codification applications across F1 substantive batches**. The
narrative shifts from "growth at every application" (E-arc) to
"holds at every application" (F1 arc) — with deliberate reasoning.
F1 batches were predominantly e2e-only changes after the two
in-batch implementation closures (G6-A at d1; G7-A at d4); e2e
changes don't move unit-test-driven coverage measurements, so
margins held flat by design.

| Close | Branches margin | Δ |
|---|---|---|
| E1 | +0.37% (thin floor post-fix-forward) | (baseline) |
| E2 | +0.53% | +0.16% |
| E3 | +0.78% | +0.25% |
| E4 | +2.15% | +1.37% (biggest single-arc growth) |
| F1 d1-batch | +2.22% | +0.07% (G6-A emission lifted; tests covered) |
| F1 d4-batch | +2.22% | flat (.catch() branch offset elsewhere) |
| F1 d5-batch | +2.22% | flat (e2e-only, no production code delta) |

- **2nd application (d1-batch)**: PART 0 + addendum projected
  G6-A audit emission would add 1 branch (.catch fall-through) +
  test coverage of the success path. Implementation: branches grew
  +0.07%; floor lifted to +2.22%.
- **3rd application (d4-batch)**: PART 0 projected G7-A emission
  would add 1 branch with similar offset behavior. Implementation:
  branches held flat at +2.22%; the new .catch() branch's existence
  offset coverage gains in test additions proportionally.
- **4th application (d5-batch)**: PART 0 confirmed e2e-only changes
  expected (no production code delta). Implementation: branches
  held flat at +2.22% as projected.

Cumulative growth +1.85% across 4 arcs (E1 → F1). Resolution
criterion (>+3% buffer) approaches but doesn't yet close at +2.22%;
needs ~0.78% more growth. F2-F5 + future arcs may close it through
substantive production code expansion + proportional test coverage.

Discipline working as designed across 4 post-codification
applications, including the first arc where margin "held flat"
matches projection rather than growing — i.e., the rule's value
extends from "drives growth" to "drives accurate projection of
growth or hold under the specific arc's scope shape."

**Route-group revalidatePath verification.** When introducing the
first `revalidatePath()` call in a server action, verify the path
corresponds to an actual rendered route by checking the file tree —
NOT by reading the spec or assuming a `/dashboard/` prefix. Next.js
App Router route groups (parenthesized directory names like
`app/(settings)/`) are URL-invisible: the `(settings)` segment is
stripped from the URL. A page at
`app/(settings)/settings/members/page.tsx` is served at
`/settings/members`, not `/dashboard/settings/members`.

Before adding `revalidatePath()`, run:

```bash
find app -type f -name "page.tsx" | grep <route-fragment>
```

Compose the URL by reading the file path, stripping `(group)/`
segments, and stripping the leading `app/`. Verify against the
running dev server by hitting the URL.

Action-layer unit tests do not exercise revalidatePath semantically —
they assert the call happens but not against what path. Wrong paths
therefore pass tsc, lint, and tests; the bug surfaces only when a
downstream UI consumer renders against the stale cache.

Codified after C4 shipped `removeMember` with
`revalidatePath("/dashboard/settings/members")` — a route that
doesn't exist. Bug was invisible until D1 became the first consumer.
Refinement-1 grep across `app/actions/` caught a sibling bug in C3
`ownership.ts:159` (transferOwnership had the same wrong-path
pattern). Caught in D1 PART 1a recon by file-tree comparison. Cost:
~30 seconds per new revalidatePath. Saves: silent cache-stale bugs
that go undetected through entire phases.

**Env-dependent infrastructure degrades, doesn't throw at module
load.** Code that depends on environment variables for runtime
behavior — test fixtures, rate limiters, email senders, third-party
clients — must not throw during module evaluation when env is
partial. Module-load throws break imports for every downstream
consumer, including code paths that don't need the missing env,
turning a configuration gap into a complete subsystem outage.

The required pattern: defer env checks to the call site where the
env is actually used. Test fixtures use `test.skip()` semantics or
per-call throws. Email senders no-op (matching Lane's existing
`lib/email/index.ts` pattern with `RESEND_API_KEY`). Rate limiters
fail-closed at request time, not at import time. Third-party clients
lazy-instantiate.

When a call-site throw fires, the error message must name the
missing env var explicitly and point to the parking-lot or issue
tracking the configuration fix. Silent skips are forbidden — they
cause the same silent-failure class as missing tests.

Codified after D1 Commit 3 surfaced an auth fixture that would have
thrown at module load when SUPABASE env was missing in CI, cascading
import failures into every test that imported the fixture, even
tests with `test.skip` guards in place. Caught by the Refinement-2
hard gate before the throw shipped. Pre-existing precedents in Lane:
`lib/email/index.ts` no-ops on missing `RESEND_API_KEY` (good);
`e2e/global-setup.ts` early-returns on missing SUPABASE env (good).
This rule generalizes those patterns into a discipline.

**Owner-only UI gates on `workspace_members.role`, not `profiles.role`.**
Functional role (`profiles.role`: pm/designer/developer/lead/admin) is
metadata about job function. Structural role (`workspace_members.role`:
owner/admin/member/guest) is the source of truth for workspace
permissions. Reading `profile.role` for permission gates is an
enum-overlap bug that breaks the moment a workspace owner has a
non-admin functional role — and in practice every owner whose job
is "designer" or "PM" has exactly that mismatch.

Required pattern: any UI that gates on "admin" or "owner" — sidebar
visibility, page-level redirects, form mode (read-only vs editable),
child component capability props — must call `getStructuralRole(userId, orgId)`
from `@/lib/structural-role` and use `isStructuralAdmin` or
`isStructuralOwner`. Do not inline `profile.role === "admin"` for
permission gates.

Codified after D2 PART 0 recon found 5 settings pages all using
`profile.role === "admin"` as the admin gate. Workspace owners with
`profiles.role = "designer"` or `"pm"` were locked out of admin
features on workspaces they own. Audit against live Lane Dev data
showed 50% hit rate at 4-user scale (2 of 4 active users locked out)
and 60% hit rate at 5-user scale after a fresh signup added a fifth
affected case — the bug had real production impact at the smallest
practical data scale. Sibling to C4's "Enum-overlap verification"
sub-bullet — both treat the dual-`role` enum overlap as a recurring
hazard, this one specifically for the read-side gating direction.

**Test-fixture sign-in-ability awareness.** Test users seeded by
`supabase/test-seed.sql` are FK-satisfaction stubs (id + email only),
not real GoTrue users. They cannot be signed in via `/login` because
GoTrue's admin API rejects them on missing invariants
(`encrypted_password` NULL, `aud` NULL, `instance_id` NULL, no
`auth.identities` row). Manual smoke instructions that ask the user
to sign in as a fixture (e.g., `owner@e2e.lane.test`) will fail.

Required pattern: when designing manual smoke, choose explicitly
between (a) sign up a fresh real account (Lane Dev's bootstrap RPC
creates a real GoTrue user end-to-end), (b) use the user's actual dev
account (whatever they sign in as for development), or (c) defer
smoke to a session that has fixture promotion infrastructure (the
D-Playwright arc's Path B-direct-SQL script productionizes this:
direct UPDATE on `auth.users` + INSERT on `auth.identities` to
satisfy GoTrue's invariants while preserving fixture UUIDs). Do not
assume seed fixtures are sign-in-able.

Codified after two consecutive D-arc sessions had Claude.ai composing
smoke instructions that referenced `owner@e2e.lane.test /
test-password-1234` and similar. The credentials don't work; the
smoke can't run as designed; ~10-15 minutes wasted per occurrence
diagnosing the gap. Recon at the start of D2 Commit 3 surfaced 13
FKs to `auth.users` (CASCADE rules ruled out DELETE+CREATE),
`updateUserById` returns "User not found" on FK-stub UUIDs, and the
`auth.identities` row is missing entirely — direct SQL UPDATE +
INSERT is the viable path, but it's its own focused infrastructure
work rather than a smoke-step add-on.

**Smoke prerequisite verification — programmatic preferred, manual
fallback.** When recommending smoke instructions, verify the
prerequisite environmental state at the moment instructions are
issued — don't rely on memory of session-earlier verifications.

**Prefer programmatic smoke** (Playwright + admin API + Drizzle,
~25-80 seconds per smoke against real Lane Dev) when fixture state
can be reliably constructed programmatically. Programmatic smoke
catches edge-state failures that manual smoke can't reach because
manual smoke can't construct unreachable production states (e.g.,
D5's State C exposed a latent C1 middleware redirect-loop bug by
deliberately creating an auth-user-without-workspace state that no
real user would have organically reached).

Pattern for programmatic smoke:
- Scripts go in `scripts/_*.ts` (throwaway underscore-prefix)
- Use `chromium` from `@playwright/test` for headless drive
- Use `supabase.auth.admin.createUser` for fresh test users
  (real GoTrue users with known passwords; do NOT promote
  test-seed.sql FK-stub fixtures — see "Test-fixture sign-in-ability
  awareness" rule above)
- Use Drizzle `db.insert` / `db.delete` for supporting rows
  (profile, invite, workspace_members) at the new UUIDs
- Cleanup in `finally` blocks: delete invite rows + profile rows +
  `admin.deleteUser`
- Delete the script post-validation; pattern lives in arc commit
  message + Part 16 + this WORKING-RULES rule until D-Playwright
  arc productionizes as durable e2e/*.spec.ts

**Manual smoke is the fallback** when fixtures don't permit
programmatic construction. Specifically: (a) sign-in works (or the
sign-up flow is the smoke entry point), (b) the page route resolves
(no recent code change broke routing), (c) test users exist with
usable credentials (per the test-fixture sign-in-ability rule
above), (d) any external services the smoke exercises are reachable
(Resend, Supabase, etc.). Before issuing a manual smoke checklist,
run a 30-second pre-flight (verify sign-in via dev server, verify
the target page returns 200, verify any required test data is
present in the DB). If any prerequisite fails, recompose the smoke
against the actual current state.

Original codification (D2 close): after three D2 sessions had
smoke-pass redesigns caused by environmental drift Claude.ai
didn't re-verify. Memory of "this worked an hour ago" is unreliable
when sessions span multiple hours and the dev environment is
mutating concurrently with composition.

Sharpened (D5 close, canon ratchet 12 → 13): two independent
successful applications of programmatic smoke (D4 PathB+C, D5
StateA+B+C) demonstrated the pattern works against real fixtures
in <30s per smoke. D5's StateC specifically caught a latent C1
middleware redirect-loop bug that manual smoke would never have
exposed because no real user would organically construct the
auth-user-without-workspace state. Two data points justify
upgrading from "manual smoke is preferred default" to "programmatic
smoke is preferred default; manual is fallback when fixtures
don't permit." Sibling to "Test-fixture sign-in-ability awareness"
above — that rule covers what fixtures CAN'T do (FK-stubs not
sign-in-able); this rule covers what programmatic-smoke CAN do
(create fresh users that ARE sign-in-able + Drizzle-insert
supporting rows + Playwright drive against real dev server).

Re-sharpened (D-Playwright Commit 3, 2026-05-02): three latent
production bugs caught by programmatic smoke across the D-arc, each
in a code path that was unreachable under normal usage and therefore
invisible to manual smoke or local lint+test+build:

- **D5 State C** caught a latent C1 middleware redirect-loop bug
  (5 days latent, production-hidden by an unreachable-state
  precondition: `ensureBootstrapped` only returns
  `needs_workspace_setup` when no metadata stash exists, which never
  happens for any real successful signup).
- **D-Playwright Commit 2 Path D** caught a latent invite-expiry
  comparison bug at `app/(auth)/invite/[token]/page.tsx`. Production
  code did `new Date() > invite.expiresAt` against a string-typed
  `expiresAt`; the `>` coerced the string to NaN, making the expired
  branch always fall through. 5+ days latent since C2 ship — the
  expired branch had never fired in any environment because no real
  user organically encountered it.
- **D-Playwright Commit 1 Path α** caught a latent
  test-seed-vs-GoTrue mismatch (`admin.listUsers` cannot see FK-stub
  rows from `supabase/test-seed.sql`; `admin.createUser` then hit
  `auth.users.email` unique constraint). Latent because no path tried
  to look them up via admin API until `e2e/global-setup.ts`
  attempted to provision `TEST_USERS` against the FK-stubs.

Three latent bugs caught across two arcs (D5 + D-Playwright)
demonstrate that programmatic verification catches a class of bugs
that exist in unreachable code paths normal usage doesn't exercise.
Manual smoke cannot construct unreachable production states (no real
user organically writes the precondition); programmatic smoke can.
Empirical case for the canon: programmatic smoke is now the preferred
default for any spec arc where fixtures permit, with manual smoke
retained as fallback for cases programmatic doesn't yet cover.

**Run `npm run build` before pushing UI-touching commits.** Lane's
pre-push verification chain runs `npx tsc --noEmit`, `npm test`, and
`npm run lint`. None of those exercise Next.js's build-time ESLint
configuration, which promotes specific React/Next-specific rules
(notably `react/no-unescaped-entities`) from warnings to errors.
`npm run lint` reports them as warnings; CI's `next build` step fails
hard.

Required pattern: any commit that touches a `.tsx` file in `app/` or
`components/` adds `npm run build` to the local pre-push checks. The
build runs in 30-60s with caching; the cost is small, the catch is
real. Skip only for commits that touch zero `.tsx` files (pure docs,
pure schema, pure tests).

Codified after D3 Commit 1 (`ec84bf6`) shipped two
`react/no-unescaped-entities` errors in `leave-workspace.tsx` (lines
41 and 78) that local lint reported as warnings. CI caught it at the
`next build` step; fix-forward (`83a78ca`) shipped 2-line apostrophe
escapes (`'` → `&apos;`). Pattern is the fourth instance of "local
verification step is a subset of CI verification" surfaced across
the C+D arcs (test-fixture sign-in-ability, URL-drift grep,
structural-role gating, lint-vs-build). The pattern is consistent
enough to formalize.

**Re-run full verification after any code edit between local-pass and
push.** Late-edit regressions are caught at CI but not at pre-push if
the local verification was run before the edit. Even when the edit
seems orthogonal — adding a test mock, fixing an unrelated lint
warning, tweaking a comment, bumping a timeout — re-running the full
chain (`npm test`, `npm run lint`, plus `npm run build` if any `.tsx`
touched) after the change costs less than the round-trip through CI
red.

Required pattern: when any edit lands between the last-passing
verification run and `git push`, treat the prior verification as
stale. Re-run the full pre-push chain before pushing. The cost is
30-90 seconds; the catch is the difference between green CI on first
push and a fix-forward commit.

This rule generalizes Working Rule 10 (build before push for
UI-touching commits) to all commits where edits land between
verification and push, including non-UI commits and edits that
"feel" orthogonal to the code paths under test.

Codified after three independent instances:
- **D3 apostrophe escapes (`83a78ca`)**: Commit 1's lint passed
  before the apostrophe-bearing edit; build failed after. Although
  the proximate fix was Rule 10 (lint-vs-build), the deeper pattern
  was "edit landed between verification and push without re-run."
- **D5 auth-signup test mock orphan (`7a5f6a4`)**: Commit 1
  (`6eab370`) ran `npm test` BEFORE adding the audit_log insert.
  Tests passed pre-edit. After the late edit, the `auditLog` mock
  was missing the export and Tests 3+4 still asserted the removed
  auto-recovery flow. CI caught it; pre-push didn't, because pre-push
  was run pre-edit.
- **D-Playwright Commit 1 D1 timing (`bf04ea3`)**: Commit 1
  (`3c7c3c8`) local D1 happy-remove passed at 5s timeout. Same class
  in a different shape: a late assumption (local timing applies in
  CI) replaced a verified one (CI is ~2.5x slower than local). CI
  ran 5s timed out; fix-forward bumped timeout to 15s.

Sibling to Working Rule 10. Where Rule 10 says "build before push
for UI-touching commits," this rule says "re-run the entire chain
after any edit between verification and push" — a generalization
that covers Rule 10 plus non-UI edits and assumption-vs-verification
gaps.

Rule established 2026-05-02 (D-Playwright Commit 3) after the third
independent instance.

Empirical case strengthening (E4 close, 2026-05-03): pre-push
gap-closure pattern continues at 2nd consecutive E-arc instance.
E3 Test 8 added pre-push when synthesis review surfaced Q-E3-4 lock
without explicit test coverage; E4 expiry-bug fix folded pre-push
when synthesis review surfaced a side-effect finding (latent runtime-
type-drift bug at app/actions/invites.ts:198 — same class as 5e5f9ee).
Both gap closures shipped as part of the substantive Commit 1, not
as separate fix-forward commits after CI red. Discipline shift from
E1 fix-forward pattern (synthesize → push → CI red → fix-forward) to
E3-E4 pattern (synthesize → catch gap at review → addendum → push
green) is now empirically observed across 2 consecutive arcs;
codification candidate at 4th independent instance per the
codify-at-3-or-4 precedent. Track as parking-lot.

## Pre-push CI status check

Before `git push origin main`, verify the latest CI run on main is
green:

```bash
gh run list --branch=main --limit=1 \
  --json status,conclusion,name,headSha
```

If the latest run is failed/cancelled, surface the failure before
push. Don't push on top of red CI — silent-red on main means future
contributors merge through a broken state without knowing it.

Codified at C4 ship (April 29) after empirical validation across 5
runs: C3 PART 0 recon, pre-C3 extraction PART E.7, C3 push, C4 PART 0
recon, and the C4 push immediately following this commit. Each ran
fast (~1s) with machine-readable JSON output. Critical caveat: PR #73
(April 29) caught a real silent-red CI scenario (pg-tap silently
failing since April 23 due to Migration 0014's auth.uid() not in CI
stub) — the pre-push check would have caught this if the discipline
had existed earlier. B3, B4, and C1 all merged through silent failure

Empirical strengthening (E1 fix-forward, `43c62e6`, 2026-05-02): 24th
run of pattern was the **first time HEAD was expected RED**. Discipline
applied a nuance not visible in earlier runs: "verify the failure
mode matches diagnosis before assuming the staged change fixes it."
At fb0a1d8 (E1 Commit 1) CI failed on the coverage threshold gate —
matching the diagnosis that lib/email/templates.ts had been at 0%
coverage and adding +91 lines pushed the global aggregate below 65%.
Pre-push check at the fix-forward confirmed the failure mode was
still "coverage gate" (not a transient flake or a different test
regression) before authorizing the push. If the failure mode had
shifted (e.g., a new test regression had landed alongside), pushing
the fix-forward would have masked the original issue. Rule's value
extends beyond "is HEAD green?" to "does HEAD's red state match what
this push is supposed to fix?" — distinguishes _push to fix_ from
_investigate before any push_.
before the discipline was codified.

**CI infrastructure stall heuristic — cancel + re-run, not
fix-forward.** When CI fails or stalls, distinguish Lane-code-side
failure (test regression, lint error, build error) from
CI-infrastructure-side failure (GitHub Actions runner-pool
exhaustion, apt-mirror flake, PGDG mirror 503, network timeout,
hung apt-get step). Lane-code-side failures get fix-forward commits;
infrastructure-side stalls get `gh run cancel <id> && gh run rerun
<id> --failed`.

Diagnostic signals for infrastructure-side failure:
- A specific step (apt install, npm ci, action setup) hung
  indefinitely on a previously-working configuration.
- All Lane-code-side jobs (Unit Tests, Lint, Coverage, Build) green;
  one infrastructure-leaning job (Playwright system deps, runner
  setup) stuck or failed mid-step.
- Failure mode is "step duration anomaly" (~2h on a 30-90s step)
  rather than "test assertion failed" or "exit code 1 with
  code-level error".
- Recent dependency bump that altered runner-side requirements
  (Node version, apt package version, action version).

Recovery procedure:
```
gh run cancel <id>     # propagates within ~15 seconds
# wait for cancellation to complete
gh run rerun <id> --failed
# other jobs that were green stay green; only failed/cancelled
# jobs retry on a fresh runner
```

Lane code is INNOCENT UNTIL PROVEN GUILTY via clean-runner repro.
Fix-forwarding Lane code against an infrastructure-side stall ships
a code change that does nothing to address the root cause AND
pollutes the commit history with a misleading "fix" that doesn't.

Three documented instances:
- 2026-05-01: PGDG public mirror `curl 503` during D3 pg-tap CI;
  resolved by `gh run rerun --failed` (transient mirror flake;
  the D3 apostrophe-escape fix-forward at `83a78ca` was unrelated
  to this CI red).
- 2026-05-05: Tier 1 Node 20→22 bump (PR #93 + downstream `06485d0`);
  extended GitHub runner-pool exhaustion held CI queued for hours;
  resolved when runners freed (no code change required).
- 2026-05-13: Manual QA close push (`bb2c451`); Playwright stuck
  1h 56min on `Install system deps only (cache hit)` apt step
  (all other 6 CI jobs green; only Playwright hung); cancelled +
  re-ran failed jobs; cleared on next runner.

Sibling to the "verify failure mode matches diagnosis before
assuming the staged change fixes it" nuance documented at the E1
fix-forward 24th-run empirical strengthening above. Both
disciplines distinguish push-to-fix-real-issue from
push-against-transient-failure. The 24th-run nuance applied at
push-time when CI was already red and a fix was being proposed;
this rule applies at fail-time before any push is even considered.

Rule established 2026-05-13 (Discipline Canon Review at this
commit's SHA) after the 3rd documented infrastructure-side stall
reached the codification threshold.

## Commit discipline
- Claude Code does NOT commit. Every commit is manual after human review.
- Read the full `git diff` before committing. Don't skim.
- One logical change per commit. Don't bundle unrelated fixes.
- Commit messages describe what changed AND why (reference the roadmap item or bug).
- Don't push until the end of the session or until a logical block of work is complete.
- **Fetch before committing mid-session if a collaborator might have
  pushed.** Observed recurrences April 19 (rebase pipeline) and
  April 21 (bootstrap integration). `git fetch origin` is cheap;
  discovering the collision after staging is not. If the local and
  remote branches have diverged, stop and handle as an integration
  scenario — do not rebase or merge without explicit direction.

### Docs-update granularity

Every code change that touches parking-lot state (resolves entry,
adds entry, discovers bug/pattern worth logging) triggers doc
updates within the same session. Granularity: option (b) from the
2026-04-22 decision — code commits land individually, related doc
updates bundle into a session-end docs commit covering all doc
impact from the session.

At session-end, check each of these for applicability and update
any that are affected by the session's changes:
- ROADMAP.md parking lot: strike through resolved entries (with
  resolution commit SHA + one-line explanation), add new entries,
  update active-items count.
- ROADMAP.md checklist: flip [ ] → [x] for completed spine items
  (with actual hours + commit SHA chain).
- Next session pointer (if spine progress changes what's next).
- CLAUDE.md: update Parts 6 (data model), 15 (commands), 16 (what's
  built), 18 (what's not being built) when the code change affects
  any of these.
- WORKING-RULES.md: add any new discipline rule discovered.
- Relevant spec files: patch specs in the same session as code
  that reveals spec bugs or shifts spec scope. Do not commit code
  without the spec patch, or the next reader inherits the bug.
- CHANGELOG.md: add entry if the change is user-visible.

Applicability is not optional — each item requires a deliberate
check, not "I'll remember if it applied." The session-end docs
commit is never deferred to "a future cleanup session." Deferring
is how stored-claims drift enters the record.

## Throwaway script file hygiene

**Throwaway scripts use `_-prefix` and never enter commits.**
Session-scope diagnostic, probe, capture, smoke, and one-shot
remediation scripts go in `scripts/_*.ts`, `scripts/_*.mjs`, or
`e2e/_*.spec.ts` (any `_-prefix` location). The convention signals
"session-scope; delete at session close; never staged."

Required pattern:
1. Compose throwaway at session-scope (e.g.,
   `scripts/_qa-render-emails.ts`).
2. Run it; verify outputs.
3. Preserve the pattern in the substantive commit's body (CHANGELOG
   entry, commit-message body, or arc narrative) and/or the git
   history of the test runs the script enabled.
4. Delete the script from the working tree at arc close.
5. `.gitignore` adds `_-prefix` patterns for hard enforcement
   (defense-in-depth against accidental staging).

Pattern's load-bearing role: throwaway scripts make recon, capture,
smoke, and remediation cheap to compose without inheriting
maintenance burden. Gitignore enforcement prevents the failure mode
where session-scope scripts accidentally accumulate in `main` (each
"I'll clean it up later" instance is a maintenance debt eventually
paid as a cleanup arc).

Empirical case across 6+ instances spanning C+D+E+F+Auth-Arc+QA arcs:
- 2026-04-19: `_pc-test.mjs`, `_pc-diag.mjs`, `_a1-preflight.mjs`
  (pre-A1 cleanup diagnostics).
- C2/C3/C4 + D1 arcs: `_check-migrations-applied.mjs`,
  `_check-leftat-exists.mjs`, `_test-create-with-id.mjs`, etc.
  (recon-discipline probes).
- 2026-05-08 (Auth Arc Group A): `_a-remediation.ts` (DRY-RUN
  stuck-account remediation; deleted post-DRY-RUN per Sub-Step F).
- 2026-05-08 (`.env.local` rotation incident at c155155):
  `_rotate-creds-incident.ts`, `_finalize-rotation.ts` (Supavisor
  pooler rotation wall).
- 2026-05-12 (Auth Arc Group C Step 7): probe scripts for SDK
  response shape + Lane Dev flow_type confirmation; deleted
  post-verify.
- 2026-05-13 (Manual QA pack): `_qa-render-emails.ts`,
  `_qa-screenshots.spec.ts`, `_qa-multi-tab.spec.ts`; deleted at
  QA close.

Pre-existing local convention at "Smoke prerequisite verification
— programmatic preferred, manual fallback" sub-bullet (under
Pre-edit composition discipline) mentions `scripts/_*.ts` for
programmatic smoke; this rule generalizes the convention across
all throwaway script classes (smoke + diagnostic + remediation +
capture + probe).

`.gitignore` enforcement (recommended additions; added at this
commit's SHA):
```
scripts/_*.ts
scripts/_*.mjs
e2e/_*.spec.ts
```

Rule established 2026-05-13 (Discipline Canon Review at this
commit's SHA) after 6+ arc-spanning instances confirmed the
pattern is load-bearing for Lane's recon-and-verification
discipline. Codification formalizes both the naming convention
(`_-prefix`) and the gitignore enforcement (defense-in-depth
against accidental staging).

## Stop-point discipline
- Claude Code prompts include explicit STOP points between steps.
- At each stop, Claude Code shows the diff and waits for "continue."
- Never let Claude Code run multiple steps without review between them.
- If Claude Code skips a step or "defers" something that was in the prompt, call it out immediately.

## Lock commitments immediately
- When a decision is made to do something later, add it to `docs/ROADMAP.md` immediately — not "at the end of the session."
- Parking lot items go in the parking lot section of the roadmap the moment they're identified.
- The "Next session" pointer gets updated before the session ends, every time.

## AI file fixes (Anthropic structured output)
- Zod 4 `.int()` emits safe-integer bounds that Anthropic rejects (vercel/ai#13355).
- Pattern: drop `.int().min().max()` from schema → prepend range info to `.describe()` → add runtime Math.round + clamp after generateObject returns → spread return to preserve other fields.
- Array constraints: drop `.min().max()` → add `.describe()` with count guidance → truncate if too long, throw if too short.
- Runtime clamps are insurance, not patches. The model usually returns clean values.

## Claude Code environment quirk
- Claude Code's host shell exports `ANTHROPIC_BASE_URL=https://api.anthropic.com` (missing `/v1`) and overrides `ANTHROPIC_API_KEY`.
- Any tsx/node scripts that hit Anthropic need: `unset ANTHROPIC_API_KEY ANTHROPIC_BASE_URL &&` prefixed before the command.

## Architecture facts (discovered April 14-16)
- Sidebar rendering: `components/shell/sidebar.tsx` (NOT `components/nav/`)
- Nav logic: `components/nav/team-section.tsx` for team sections, `lib/nav/` for keys and order
- Hotkeys: `components/shell/hotkeys-provider.tsx`
- Request detail: DetailDock side panel (`?dock={id}` URL param), NOT a dedicated `[id]/page.tsx` route
- AI features: all 8 in `lib/ai/`, all verified working against `claude-haiku-4-5-20251001`
- Database: two Supabase projects — `lane dev` (local) and `lane app` (production); see "Supabase connection strings" section below for connection-string details

## Vocabulary lock (from CLAUDE.md)
- Request (never Stream, Ticket, Issue)
- Predesign, Design, Build, Track (the four phases)
- Sense, Frame, Diverge, Converge, Prove (the five design stages)
- Intake (where Requests land)
- Prove (the three-sign-off quality gate, NOT "Validation gate")
- Commitments (cycle-committed work)
- Ideas (upstream pool)
- Rationale (per-direction thinking in Diverge stage, renamed from "Reflection field")
- Reflection — vocabulary preserved but feature deferred to post-v1

## Production status (as of April 16, 2026)
- ANTHROPIC_API_KEY in Vercel returns 401 — needs diagnosis
- Database connection pool exhaustion on multiple endpoints — needs diagnosis
- Both are blockers for real customer use but NOT for local dev work

## Supabase connection strings

Lane uses two Supabase projects for application data:
- `lane dev` (`<lane-dev-ref>`) for local development
- `lane app` (`<lane-app-ref>`) for production

Local dev uses two env vars for the `lane dev` project:

- `DATABASE_URL` — used by app code for runtime queries (Drizzle ORM, Supabase JS). `{ prepare: false }` is required in every `postgres()` call that reads this URL when pointed at a transaction pooler (port 6543).
- `DIRECT_DATABASE_URL` — used by Drizzle Kit migrations, pg-tap tests, and any code that calls `set_config(..., false)` or uses prepared statements directly. This URL must point at a session-mode pooler (port 5432) or a direct Postgres connection. `drizzle.config.ts` and `db/user.ts` fall back to `DATABASE_URL` if `DIRECT_DATABASE_URL` is unset (`process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL!`).

Current workaround (April 19, 2026): both `DATABASE_URL` and `DIRECT_DATABASE_URL` point at the session pooler on port 5432. The transaction pooler on port 6543 rejects auth for `lane dev` for unknown reasons. See ROADMAP parking lot for investigation trigger. When fixed, only `DATABASE_URL` needs to change — `DIRECT_DATABASE_URL` already points at the right place.

**Production rule:** `lane app` DATABASE_URL lives only in Vercel environment variables. It is never copied to `.env.local`, never pasted in chats, never stored in password managers alongside dev credentials. If production DATABASE_URL ever needs to be seen, it is looked up through the Vercel UI and treated as a security event. Nikhil should not know the production DB password from memory.

**After `vercel env pull`:** the pull can overwrite manually-set `DIRECT_DATABASE_URL`. Re-add it after every pull. Consider this a known friction until Vercel supports ignore-patterns for env pull.

**First-time lane dev setup:** see `docs/lane-dev-bootstrap.md` for the canonical ordering (Drizzle-managed schema first, dev-only migrations on top) to populate an empty lane dev project. Applies after creating a fresh Supabase project or a schema reset.

**Before destructive platform operations:** enumerate Supabase
platform infrastructure before dropping, truncating, or resetting
anything. Supabase projects carry auth schema, realtime subscriptions,
storage buckets, cron jobs, and edge functions that are not visible
in `public` schema inspection. A reset that looks clean in Drizzle-
world can silently break platform-level integrations. Dashboard
review (Auth → Providers, Realtime → Inspector, Storage → Buckets,
Database → Extensions, Database → Cron) before irreversible ops.

## Migration discipline

- **"Migrations as canonical" is aspirational from April 22, 2026
  forward.** Prior migrations (pre-0010) were generated against
  partially-drifted schema snapshots; `drizzle-kit generate` diffs
  against the last Drizzle snapshot, not the live DB. Going forward:
  schema files describe intent, migrations describe what shipped,
  database state is authoritative. Discrepancies are resolved by
  writing a catch-up migration, not by editing either source.
- **After `drizzle-kit generate`, verify the new journal entry's
  `when` value exceeds `MAX(when)` across all existing entries.**
  `drizzle-orm`'s migrator skips entries whose `when` is not
  strictly greater than `MAX(created_at)` in
  `drizzle.__drizzle_migrations`. Manually-rounded `when` values
  from past PR integrations can push the max past `Date.now()`,
  causing silent skip. If the new entry's `when` is not greater,
  bump it to current epoch millis before committing.
- For the general principle behind post-apply verification, see
  "Success signals are not proof of effect" under **Verify before
  acting** above.

### Function-only migration scaffold pattern

`drizzle-kit generate` diffs the schema files against the last
Drizzle snapshot to produce migrations. When a migration's only
change is a SQL function (CREATE / CREATE OR REPLACE / DROP
FUNCTION), drizzle-kit produces no output — schema columns are
unchanged, so the diff is empty. Output looks like:

  No schema changes, nothing to migrate 😴

This is silent and produces no files. The migration must be
hand-scaffolded in three artifacts, in this order:

1. `db/migrations/NNNN_<tag>.sql` — the migration body. Hand-written.
2. `db/migrations/meta/NNNN_snapshot.json` — copy of the previous
   snapshot (byte-identical content because schema didn't change),
   but with two metadata fields regenerated:
   - `id` — fresh UUIDv4
   - `prevId` — equal to the previous snapshot's `id` (chain integrity)
3. `db/migrations/meta/_journal.json` — append a new entry with:
   - `idx` — incremented from previous max
   - `version` — same as previous (typically "7")
   - `when` — current epoch millis from `Date.now()`. Verify
     `when > MAX(when)` across all existing entries (see
     "After drizzle-kit generate" rule above).
   - `tag` — matches the SQL filename without extension
   - `breakpoints` — typically `true`

Reusing the previous snapshot's `id` and `prevId` verbatim creates
a latent chain collision that surfaces at the next real
`drizzle-kit generate` (the diff engine sees two snapshots with the
same id and produces incoherent output).

Any structurally-named UUID will do for the new `id` (e.g., output
of `uuidgen` or a JS `crypto.randomUUID()`); the value just needs
to be unique across all snapshot files in the chain.

Verify post-scaffold:
- `npx drizzle-kit migrate` applies the new migration (don't trust
  the exit code; check the new row count in
  `drizzle.__drizzle_migrations`).
- Body verification: query `pg_get_functiondef` for the function
  and grep for expected content (function name, signature, body
  fragments).

Observed in: 0012 fix-up (commit 1724920, B1 RPC ambiguity —
caught reactively after `drizzle-kit generate` produced no file)
and 0014 (commit ad8ff09, B3 transfer_workspace_ownership —
proactive scaffold based on the 0012 lesson).

Rule established 2026-04-23 (B3 session) after the second
occurrence; codified ahead of B4 to prevent the next reactive
catch.

## Claude.ai ↔ Claude Code loop

Lane development uses two Claude surfaces in a disciplined loop:

- **Claude.ai** — strategy, spec work, architectural decisions, review. No filesystem access; reads only the docs Nikhil pastes or uploads as project files.
- **Claude Code** — execution against the real Lane repo. Runs commands, edits files, reports back with reproducible diffs.

The loop:
1. Claude.ai produces a structured Claude Code prompt with explicit STOP points between steps
2. Nikhil pastes the prompt into Claude Code
3. Claude Code executes one step, STOPs, reports
4. Nikhil pastes the report back to Claude.ai
5. Claude.ai reviews, directs the next step (continue / course-correct / rollback)
6. Repeat until the phase is complete

Prompt patterns that work:
- Read required docs first (WORKING-RULES, relevant spec)
- Pre-flight checks that report only, don't fix
- Numbered steps with explicit STOP between each
- Literal STOP markers before irreversible actions — any rebase, commit, push, delete, or destructive SQL must have an explicit "STOP" or "wait for approval" line in the prompt. Implicit stop gates ("then we decide") are ambiguous and have failed in practice
- Success doesn't unlock the next gate; the human does. When a prompt specifies STOPs between steps, those STOPs hold even when each preceding step completes cleanly. "Nothing failed" is not approval. (Two recurrences — April 19 rebase pipeline, April 20 bootstrap Step 3 — both now in the parking lot.)
- "Propose, don't implement" for decisions with real consequences
- Success criteria at the end
- Rollback plan called out separately
- Scoped to one phase only ("do A1, not A2 or A3")

Anti-patterns to avoid:
- Vague prompts ("start Phase A") — Claude Code over-interprets
- No STOP points — Claude Code runs through everything without review
- Decisions buried in implementation ("I just went ahead and...")
- Multi-phase scope in one prompt
- Implicit STOP gates based on clause structure ("then we decide X") — always use an explicit "STOP" marker before the action Claude Code must not take without approval

When Claude Code hits an ambiguity mid-step, it should STOP and ask, not resolve silently. Any report that includes "I just noticed X and fixed it" without explicit approval is a WORKING-RULES violation worth flagging back.

## Living docs rule

Any document referenced as source of truth gets updated when reality changes. Not "at the end of the session," not "when I remember" — immediately when the change happens, in the same commit or an immediate follow-up.

- `docs/ROADMAP.md` — updated at the end of every build step (not phase, step). Check items off with actual hours in parentheses. Parking lot items get added the moment they're identified, not held in chat memory or at session end.

- `docs/user-flows-spec.md` and other specs — updated when implementation reality diverges from spec. If a build step reveals a flaw in the spec design and we fix it differently, the spec gets updated to match the real implementation *before* the commit ships.

- `docs/WORKING-RULES.md` — updated when a new working rule is discovered mid-build. Small follow-up commits, one rule per commit, kept short.

- `CLAUDE.md` — updated rarely. Architecture-level changes only.

- **Stored claims drift even when nothing changes.** A claim written
  on day N is only known-true as of day N; by day N+30 it may be
  stale even if the doc file wasn't touched. Three manifestations:
  - Specs describe intent; reality may have diverged. Event-driven
    updates (on known changes) catch most drift but miss silent
    drift. A quarterly re-verification pass is the backstop.
  - Parking lot items saying "doesn't block X" were true when written;
    before each new work phase that would be blocked, re-verify those
    items don't in fact block.
  - "Last known good" counts and snapshots (table counts, migration
    journal state, RLS policy counts) age out — re-snapshot at the
    start of work that depends on them.

The test of whether this rule is real: does a doc stay true after a session ends? If yes, the rule worked. If no, either the doc got updated and we drifted anyway (rare), or the doc didn't get updated and became fiction (common failure mode). Specs that don't match code are worse than no specs — they mislead future sessions into building on a false picture.

Every Claude Code prompt that produces a code change must end with a "Doc updates required" section listing which docs get updated before the commit lands. Without that section, doc drift is almost guaranteed.

# Lane Org / Roles / Teams Architecture

**Date:** 2026-05-27
**Status:** Design locked, pending implementation plan
**Author:** Nikhil Sharma (with Claude Code)
**Estimated effort:** 30-50h across 3 phases (~5-7 weeks at 15h/week)

---

## Purpose

Replace Lane's current ad-hoc role and workspace model with a unified, simpler architecture that:

1. Supports **multi-org per user** (a user can belong to many orgs — natural fit for agencies, side projects, multi-team contractors).
2. **Merges Owner into Admin** to eliminate the daily friction tax of separation while preserving safety (Billing Contact flag + type-to-confirm deletion).
3. **Drops Lane-defined leadership tiers** ("Design Head", "Lead Designer") because they vary across orgs and don't map cleanly. Keeps only universal job functions: PM / Designer / Dev.
4. Establishes **clear, complete permission rules** captured in a single matrix — so every action in the product has an unambiguous answer to "who can do this?".

This consolidates and supersedes the GTM v1 dual-tag model (`profiles.role` legacy + `user_functional_tags` GTM-only + `workspace_members.role` permissions) into a clean two-layer model: permission role + functional roles.

---

## Non-goals

- **Custom workspace-defined groups** (deferred until any real workspace asks for it; the PM/Designer/Dev triad covers all current use cases).
- **Per-team functional roles** (functional roles are org-scoped — Sara is a Designer in Acme org, full stop; she's not "Designer of the Web team and PM of the Mobile team"). If a future product surface needs this granularity, it'll be additive.
- **Project-level admins** (the `projects.lead_id` column already exists in the schema; this spec doesn't change its semantics — teams have lead designers informally via assignment patterns, not via a structural role).
- **Enterprise-tier compliance features** (SSO, SCIM, audit log exports, designated data controller field) — deferred until we have enterprise customers asking for them.
- **Renaming the workspace_members.role enum values** to better names ("Member" → "User" etc.). Stick with current vocabulary for migration sanity.
- **Multi-org switching UX polish** (this spec defines the data model; the workspace switcher UI is a separate design deliverable).

---

## Entity model

```
USER (auth account + profile)
└─ belongs to one or many ORGs via workspace_members rows

ORG (called "workspace" historically in Lane code)
├─ has 1+ TEAMs (called "projects" in SQL — historical alias)
│   └─ each holds 0+ REQUESTs
├─ has 1+ ADMINs (one designated Billing Contact)
├─ has 0+ MEMBERs
└─ has 0+ GUESTs
```

### Key relationships

- A user is connected to an org via a `workspace_members` row. The row carries:
  - **Permission role** (Admin / Member / Guest) — exactly one
  - **Functional roles** (PM / Designer / Dev) — one or more, required for Admin and Member; Guests don't have functional roles
  - **Billing Contact flag** — only meaningful on Admin rows; exactly one Admin per org is the BC
- Each org has at least one Admin (the creator) and at least one Team (explicit creation during onboarding).
- A request belongs to exactly one team, in exactly one org. Requests can move between teams in the same org but never across orgs.
- Lane does not have an "agency" or "parent" entity. An agency = a user with multiple orgs (one per client). A solo founder with side projects = same model. Lane is org-agnostic.

### Org isolation

Orgs are fully isolated. From inside Org A, you cannot see Org B's:
- members, requests, teams, comments, notifications, billing, settings

A user with memberships in both orgs sees both in their workspace switcher and toggles between them.

---

## Permission roles (structural)

Exactly one per workspace_members row. Required.

### Admin

- Manage members (invite, remove, change roles)
- Manage org settings (name, slug, branding)
- Create / rename / delete teams (delete only if 0 requests)
- Approve intake gate overrides
- Assign any request to any designer in the org
- Edit any request at any phase
- Delete any request
- Mark Start / Done / Launched / Impact on any request
- Move requests between teams freely
- Manage billing (if also the Billing Contact)
- Delete the org (type-to-confirm + email link to Billing Contact)

Multiple Admins allowed per org. No upper limit. Co-founders should both be Admins.

### Member

- See all requests in all teams of the org
- Submit requests (intake form prominence varies by functional role — see below)
- Have requests assigned to them
- Mark progress on their own assigned work
- Mark launched / impact on their own submitted requests
- Comment on any request
- Create teams (any Member, regardless of functional role)
- Cancel their own request before assignment
- @-mention anyone in the org

Member is the default tier. Most people in an org are Members.

### Guest

- See only specific requests they're explicitly invited to (per-request basis)
- Comment on those requests
- No org-wide visibility (can't see other requests, members, teams, settings)
- No functional role (Guests don't do work; they observe)
- No submission, no assignment, no lifecycle actions

For: external clients, contractors, agencies-of-agencies. Most workspaces will have 0 Guests; some will have several.

### Billing Contact flag

A boolean attribute on Admin rows (not a separate role). Exactly one per org. Determines:
- Where Stripe sends invoices and payment failure emails
- Who receives org-deletion confirmation email
- Defaults to the org creator
- Transferable to any other Admin in Settings → Billing

---

## Functional roles (job function)

One or more per workspace_members row. Required for Admin and Member rows. Guests don't have them.

### Why these specific three

- **PM, Designer, Dev are universal job functions.** Every product org has them, regardless of size, structure, or company culture.
- **Lane intentionally does NOT include** seniority labels (Lead, Senior, Junior, Head, Director) because those vary wildly by org. Hierarchy is handled by the permission role (Admin = leadership; Member = practitioner).
- **Lane intentionally does NOT include** specialty labels (UX Researcher, Brand Designer, Frontend Dev, Backend Dev) because the granularity isn't load-bearing for any current feature. If a future product surface needs it, custom workspace-defined groups become the escape valve.

### PM

- Sees intake form as a primary CTA on the dashboard
- Sees "Submitted by me" view as a top-level sidebar item
- Receives in-app notifications for go-live + impact-due dates on their submitted requests
- Has a "PM calibration score" computed from their impact-marking accuracy
- Can assign requests to designers (any designer; dropdown defaults to filter to team members)
- Can reassign their own submitted requests
- Can move their own submitted requests between teams
- Can mark Launched + Impact on their submitted requests

### Designer

- Sees the "Unassigned queue" prominently (filtered to their team(s) by default)
- Can self-claim unassigned requests
- Has requests assigned to them (cannot assign others)
- Marks Start and Done on their assigned requests
- Cannot reassign to peers (must go through Admin or PM)
- Cannot submit requests with intake-prominence (form is available but de-emphasized)

### Dev (coming soon)

- Currently: a label. UI shows Dev tag on the profile.
- Future: dev-handoff features (read-only post-design view, design-spec view, post-handoff Figma change alerts)
- For GTM v1 of this spec: treat Dev exactly like a non-functional label.

### Multi-role behavior

A user can hold multiple functional roles (e.g., founder = PM + Designer). They get the **union** of those roles' capabilities. There is no hierarchy or precedence between functional roles — they stack.

A founder who is **Admin + (PM + Designer + Dev)** gets:
- Admin's full permission set (which already includes everything any functional role can do)
- PM's intake-prominent UI
- Designer's "Unassigned queue" view
- Dev's profile label

Admin's permissions are a superset of any functional role's permissions. So a Member + PM + Designer gets the union of PM and Designer capabilities; an Admin + PM + Designer just has Admin powers (functional roles affect UI surfacing but not permission gates).

### Invite scope (amended 2026-05-27)

The original draft of this spec restricted member invites to Admins only. Per founder amendment 2026-05-27, **any Admin or Member can invite new members**, matching Slack/Notion/Figma conventions. The constraint that closes the privilege-escalation hole:

- **Anyone (Admin + Member, any functional role) can invite at the Member or Guest role.**
- **Only Admins can invite at the Admin role.** Members inviting at Admin role is a server-side rejection (`role: 'admin' not allowed for caller`). Promotion to Admin happens separately via the "Change permission role" action, which is also Admin-only.
- **Guests cannot invite anyone.** Guests are external observers with per-request access; they shouldn't be able to expand the workspace.

This means Member X can invite their teammate without bottlenecking on Admin approval — typical case — but cannot escalate that teammate to Admin-level powers. If they want to hand over the keys, they ask an existing Admin to promote.

Billing implication: paid tiers with per-seat pricing should surface the new-seat cost in the invite form so the inviting Member sees what they're committing the org to. (Phase B or C concern; flagged here for awareness.)

---

## Multi-org model

A user can belong to many orgs simultaneously. Each org membership is independent:
- Different permission role (Admin in Org A, Member in Org B)
- Different functional roles (PM in Org A, Designer in Org B)
- Different team memberships within each
- Fully isolated data

### Workspace switcher

A persistent UI element (top-left dropdown) lists all orgs the user belongs to. Clicking switches the active workspace. URL changes to reflect the active org.

The first time a user clicks "+ Create another workspace" in the switcher, a one-time modal explains the multi-org concept:

> Each workspace is fully isolated — separate members, requests, billing, settings. Agencies use multiple workspaces for client work. Most people only ever need one.

After dismissal, the modal doesn't appear again for that user.

### Creating a new org

Any user can create a new org at any time (from the workspace switcher → "+ Create another workspace"). They become the Admin and Billing Contact of the new org automatically. They go through the same onboarding wizard as a fresh signup (org name + first team + functional role for themselves).

### Org isolation guarantees

- A query for "requests" from inside Org A returns ONLY Org A's requests.
- A user's notification feed shows notifications from ALL their orgs (with org label per item).
- Cross-org search is not supported (each org has its own search index).
- Cross-org @-mention is not supported.

---

## Teams

### Required and explicit

Every org has at least one team. The signup wizard requires the user to create the first team after creating the org. There is no "default" auto-team — the user picks the name and accepts ownership.

Why explicit: the user has thought about how they want to organize work from day 1. Auto-team creates confusion ("wait, where is the team I'm in?").

### Visibility

Any org member (Admin, Member) can see all teams' requests within their org. Team membership is NOT a visibility gate.

### Team membership semantics

Team membership is a SOFT signal, used for:
1. **Default assignment scope** — when an Admin assigns a request in Team X, the dropdown defaults to filtering to Team X's designers. Can toggle "Show all designers" to expand.
2. **Notification scope** — Members of Team X get nudges (go-live approaching, impact-due) for Team X's requests, not other teams'. Reduces noise.

Team membership does NOT restrict:
- What requests you can see (everyone sees all)
- Who you can assign (Admin can assign anyone to anything)
- Who can comment (anyone in the org)

### Moving requests between teams

- Right-click on a request → "Move to team..." → pick destination team.
- **Admin can move any request** between any teams in the org.
- **PM can move their own submitted requests** between teams.
- **Designers and Devs cannot move requests** (would create chaos — requester loses track).

### Team creation, rename, deletion

- **Create**: any Member (regardless of functional role) or Admin can create a team. Naming, color, description.
- **Rename**: Admin only.
- **Delete**: Admin only, and only if the team contains 0 requests. (Move requests to another team first, then delete.)

---

## Permissions matrix

Reading: ✅ = can do; ❌ = cannot; ⚙️ = can with constraint noted in row.

If a user has multiple functional roles, they get the **union** of those rows' permissions. If a user is Admin, they get Admin's full set (which is a superset of any functional role).

| Action | Admin | Member + PM | Member + Designer | Member + Dev | Guest |
|---|---|---|---|---|---|
| **Org & members** ||||||
| Create new org (becomes Admin of it) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Invite new members at Member or Guest role | ✅ | ✅ | ✅ | ✅ | ❌ |
| Invite new members at Admin role | ✅ | ❌ | ❌ | ❌ | ❌ |
| Change another member's permission role | ✅ | ❌ | ❌ | ❌ | ❌ |
| Change another member's functional roles | ✅ | ❌ | ❌ | ❌ | ❌ |
| Change own functional roles | ✅ | ✅ | ✅ | ✅ | ❌ |
| Remove members | ✅ | ❌ | ❌ | ❌ | ❌ |
| Transfer Billing Contact | ⚙️ current BC only | ❌ | ❌ | ❌ | ❌ |
| Delete the org | ✅ type-to-confirm + BC email | ❌ | ❌ | ❌ | ❌ |
| **Teams** ||||||
| Create a team | ✅ | ✅ | ✅ | ✅ | ❌ |
| Rename a team | ✅ | ❌ | ❌ | ❌ | ❌ |
| Delete a team (0 requests only) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Move request between teams | ✅ any | ⚙️ own only | ❌ | ❌ | ❌ |
| **Requests — submission** ||||||
| Submit a request | ✅ | ✅ intake prominent | ✅ intake de-emphasized | ✅ intake de-emphasized | ❌ |
| Request admin override on blocked submission | ✅ | ✅ | ✅ | ✅ | ❌ |
| Approve admin override | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Requests — lifecycle** ||||||
| Assign a request to a designer | ✅ anyone | ✅ any designer; team-filter default | ⚙️ self-claim only | ❌ | ❌ |
| Reassign an already-assigned request | ✅ | ⚙️ own only | ❌ no peer-to-peer | ❌ | ❌ |
| Mark Start (IN PROGRESS) | ✅ any | ❌ | ✅ assigned-to-me only | ❌ | ❌ |
| Mark Done | ✅ any | ❌ | ✅ assigned-to-me only | ❌ | ❌ |
| Mark Launched | ✅ any | ⚙️ own only | ❌ | ❌ | ❌ |
| Mark Impact | ✅ any | ⚙️ own only | ❌ | ❌ | ❌ |
| **Requests — collaboration** ||||||
| View all requests in their org | ✅ | ✅ | ✅ | ✅ | ❌ only invited |
| Comment on a request | ✅ | ✅ | ✅ | ✅ | ✅ only on invited |
| Edit request title/description | ✅ any anytime | ⚙️ own only, before Launched | ❌ | ❌ | ❌ |
| Edit request go-live/impact dates | ✅ any | ✅ own only | ❌ | ❌ | ❌ |
| Cancel own request (before assigned) | N/A | ✅ | ❌ | ❌ | ❌ |
| Delete a request | ✅ any | ❌ | ❌ | ❌ | ❌ |

### Capability inheritance

Admin's permissions are a strict superset. Any feature gated on "any functional role with X" is automatically available to Admin. So `markImpact()` checks "is admin OR is the requester" — Admins can mark impact on any request, not just their own. Same for any other "own only" constraint.

For functional roles, the union rule applies: Member + (PM + Designer) gets ALL the Member+PM rights AND ALL the Member+Designer rights, without conflict.

---

## Education plan

### Principle: progressive disclosure

No tour libraries. No required onboarding tutorials. No "Complete your setup" checklists. Concepts surface at the moment the user encounters them.

Lane's existing onboarding philosophy (CLAUDE.md Part 8, shipped Item 8 in April 2026) applies — extend the same pattern to the new architecture.

### Signup wizard (3 explicit steps)

1. **Create your workspace** — single input: workspace name. (Renamed from "org" for user-facing terminology; "org" is internal.)
2. **Add your first team** — single input: team name. Helper text: "Teams group your work. You can add more later."
3. **What's your role?** — multi-select chips: PM / Designer / Dev. Required, no default. Helper text: "You can pick more than one if you wear multiple hats."

Total: 3 forms, ~60 seconds end-to-end.

### Just-in-time teaching surfaces

| Concept | When taught | How |
|---|---|---|
| Workspace = isolated container | Step 1 of signup wizard | Helper text on the name field |
| Teams = bins for requests | Step 2 of signup wizard | Helper text: "Group your work. You can add more later." |
| Functional role | Step 3 of signup wizard | Required field with chip selector + "You can change later in Settings" |
| Permission role (Admin/Member/Guest) | Only when inviting | Role dropdown in Invite form with hover-tooltip per option |
| Billing Contact | Settings → Billing | Page header: "Billing Contact: Alex (you). Transfer →" |
| Multi-org | First click on "+ Create another workspace" in switcher | One-time modal: 2-sentence explainer, dismissable |
| Custom groups | Deferred (not in this spec) | N/A |
| Intake AI gate | First request submission | GateBlockPanel handles teaching (already shipped) |
| Override request flow | First time blocked | Inline 3-action panel (already shipped) |
| Lifecycle actions (Start/Done/Launched/Impact) | When user has permission to click the button | Button label IS the teaching; no upfront explanation |
| Workspace switcher | First login after creating second org | Tooltip on first appearance: "Switch between your workspaces" |

### What NOT to build

- Multi-step interactive tour (banned)
- "Complete your setup" checklist nag
- In-app tutorial videos
- "What's new" popup on dashboard load
- Feature announcement toasts
- Required learning gate before first action

### Empty states

Every list view has an empty state that teaches its concept. Members page empty: "No teammates yet. Invite people →". Teams page empty: should never appear (signup forced you to create one). Groups page empty: N/A (no groups in this spec). Overrides page empty: "No pending override requests."

---

## Migration plan from GTM v1

The currently-shipped GTM v1 model has three role systems:

| System | Current state | Migration |
|---|---|---|
| `workspace_members.role` (owner / admin / member / guest) | Active | Collapse `owner` → `admin`. Set `billing_contact = true` on the single owner of each org. |
| `profiles.role` (pm / designer / developer / lead / admin — legacy) | Active, 62 call sites | Mark as DEPRECATED. Keep populated for backward-compat. Refactor critical call sites incrementally. |
| `user_functional_tags.tag` (pm / design_head / lead_designer / designer / developer — GTM v1) | Active, just shipped | Collapse `design_head` → `pm`. Collapse `lead_designer` → `designer`. Now the tag set is just (pm / designer / developer). |

### Migration steps (high level)

1. **New migration 0024**: add `is_billing_contact boolean default false` to `workspace_members`. Populate `true` for each org's owner-row. Demote the `owner` enum value to `admin` in `workspace_members.role` (in-place UPDATE, no schema change to the enum).
2. **New migration 0025**: extend `user_functional_tags.tag` CHECK constraint to remove `design_head` and `lead_designer` values. Backfill: UPDATE rows where tag = 'design_head' → 'pm'; UPDATE rows where tag = 'lead_designer' → 'designer'; DELETE duplicate-after-collapse rows.
3. **Refactor `transferOwnership` action** → `transferBillingContact` action. Same shape, narrower scope (just sets the flag).
4. **Update permission checks** to use `is admin? OR has functional role(s) with capability X?` — apply the matrix.
5. **Add `userOrgs` query** to fetch a user's full multi-org membership list.
6. **Build workspace switcher UI** + URL routing for org context.
7. **Update onboarding flow** to enforce the 3-step wizard (org → team → functional role).
8. **Update settings UI** to show Billing Contact + transfer action, remove Owner role display.
9. **Migration of existing data**: in production, for each org, run the SQL backfill (set BC on the owner, collapse functional tags).
10. **Update CLAUDE.md** Part 19 to replace the "two role systems" note with the new model.

---

## Phased implementation (high-level — actual plan via writing-plans skill)

This spec is too big for a single implementation arc. Decompose into 3 phases shippable in order:

### Phase A — Role collapse + Billing Contact (~10-15h, ~2 weeks)

Closes the Owner/Admin merge + functional-tag collapse. No new features, just structural cleanup.

- Migrations 0024 + 0025 (Billing Contact flag, functional tag value collapse)
- Refactor `transferOwnership` → `transferBillingContact`
- Refactor permission checks to use the new matrix (capability-based, not role-name-based)
- Update settings UI (Members + Billing pages)
- Update GTM v1 spec references in CLAUDE.md

**Ships:** simpler permission model. No user-visible new features. Foundation for everything else.

### Phase B — Multi-org capability (~15-25h, ~3 weeks)

Enables a user to belong to many orgs.

- Workspace switcher UI (sidebar + URL routing)
- `userOrgs` query
- "+ Create another workspace" flow with one-time multi-org modal
- Org-isolation audit (any place that assumes `user.org_id` is single; refactor to active-org context)
- Update onboarding wizard to force functional-role selection
- Multi-org notification feed (single inbox, per-item org label)

**Ships:** agencies can use Lane. Solo founders get a side-project capability.

### Phase C — Permissions matrix enforcement + dev tag UI (~5-10h, ~1 week)

Locks down every action in the matrix. Adds the Dev functional role as a label (no feature).

- Audit every server action against the matrix
- Add per-action regression tests (pgtap + integration)
- Surface Dev tag in profile + invite + role-picker UIs
- Update edge-case error messages to be clear and helpful
- Document the matrix in CLAUDE.md Part 7 (replace the old visibility table)

**Ships:** complete permission model, no gaps. Dev label visible (functionality deferred).

---

## Open implementation risks

1. **Production data migration.** Collapsing functional tags + setting Billing Contact requires touching every existing workspace. Risk if production has unexpected role combinations. Mitigation: probe production state before generating migration 0024 + 0025; dry-run on Lane Dev first.

2. **62 call sites of `profiles.role`.** Cannot refactor all in one pass. Plan: deprecate the column (keep populated) and refactor incrementally as features touch each site. New code should use `workspace_members.role` + `user_functional_tags.tag` only.

3. **Workspace switcher URL routing.** Changing every route from `/dashboard/...` to `/dashboard/[orgSlug]/...` is invasive. Alternative: keep URLs flat, use a header or cookie for active-org context. Decide during Phase B planning.

4. **Org-isolation audit.** Any code that assumes a user has exactly one org (`profile.org_id`) will break or silently leak data when users have many. Audit-and-fix is tedious but critical. Likely the biggest risk in Phase B.

5. **Backwards-compat for currently-shipped UIs.** The Settings → Workspace transfer-ownership UI ships today. Replacing it with transfer-Billing-Contact is a copy + behavior change visible to users. Communicate during deploy.

6. **Onboarding regression test gap.** The functional-role picker is mandatory now; any path that skips it (e.g., recovery flows) needs explicit handling. Test the bootstrap path and the invite-accept path.

7. **Invite scope amendment (2026-05-27).** The spec was amended to allow any Admin or Member to invite new members at the Member/Guest role; only Admins can invite at Admin role. Phase C's permissions-matrix enforcement work picks this up:
   - `app/actions/invites.ts` `createInvite` action: drop the Admin-only gate; replace with "is org member? AND if role='admin' is caller Admin?".
   - Invite form UI in `components/team/invite-form.tsx` (currently admin-only render): become member-visible. Admin role option in the role dropdown becomes disabled for non-admin callers with helper text "Only Admins can grant Admin role."
   - Update e2e/d1-members.spec.ts to cover the new shape (Member can invite at Member role; Member inviting at Admin role gets rejected; existing Admin invite flow stays green).
   - Estimated additional Phase C scope: ~1-2h on top of the original Phase C estimate.

---

## Success criteria

The architecture is successful if, within 4 weeks of shipping Phase C:

1. **Onboarding completion rate** at 90%+ (current baseline TBD; instrument during Phase B).
2. **Zero customer-reported "I can't do X because of my role" issues** that aren't intentional gates.
3. **At least one agency-shaped customer** successfully running 3+ orgs.
4. **No production incidents** related to org-isolation leaks.
5. **CLAUDE.md Part 19's "two role systems" note removed.** The architecture is single-truth.

---

## References

- Brainstorm session: 2026-05-27 (this is the canonical record)
- Prior model: `DOCS BIG/docs/superpowers/specs/2026-05-26-gtm-pm-intake-launch-design.md` (GTM v1 — the model this supersedes)
- CLAUDE.md Part 7 — Role-based visibility table (will be replaced by the matrix in this spec)
- CLAUDE.md Part 19 — current "two role systems" coexistence note (to be removed after Phase C)
- Industry references: Linear's role model docs, Vercel's Owner/Member/Viewer pattern, Notion's workspace groups, Figma's Owner/Admin/Editor/Viewer

---

## Open questions for next session

None blocking. All architectural decisions locked in the brainstorm. Implementation plan (Phase A first) is the next deliverable via the writing-plans skill.

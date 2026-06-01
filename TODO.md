# Lane — TODO

> **The MVP loop (the keystone — every "is this in scope?" gets answered here):**
> A PM submits a request → the intake gate forces it to be problem-framed →
> an admin assigns a designer → the designer takes it to **Done**.
>
> The tail (Build → Launched → Impact) needs developers and the Build phase,
> so it's **parked** until that's real. Everything not in this loop is dormant.

**Operating rules**
1. Max ~10 items live in this file. Not in the top 10 → it doesn't exist.
2. Pick ONE thing per week. No new scope mid-week.
3. A session that produced only docs didn't count. Output = a deploy or a bug fix.
4. "Shipped" = deployed to app.uselane.app + clicked through as the user + in the changelog.
5. After a deploy, assume cache/propagation lag — wait ~2-3 min + hard-refresh/incognito
   before concluding a fix didn't work. (Stale bundles fooled us twice.)
6. Read code before editing. Investigate → report → then edit. Never edit blind.

---

## Working style (how the human + Claude collaborate)

- Human is a **non-developer founder**: directs + decides in plain English. Claude
  investigates + codes. Explain things without assuming code fluency.
- Claude manages branches/PRs (fresh branch per fix). Surface "this is ready" in plain English.
- For framework error codes (Base UI #N, minified React), visit the decode link FIRST
  to get the real message — don't theorize from the stack trace.

---

## Week 1 — DONE ✅ (make prod safe + first real user through the loop)

- [x] **Auto-apply migrations on deploy** — `migrate-prod.yml` + `DIRECT_DATABASE_URL_PROD`
      secret. No more Studio paste. Pipeline proven end-to-end.
- [x] **RLS decision** — dual-path model accepted + documented (CLAUDE.md Part 19).
- [x] **Reconcile prod migration drift** — ledger 28/28 on Lane App + Lane Dev.
- [x] **Public /changelog page + /api/changelog** — live; landing-page can fetch it.
- [x] **GitHub Actions unblocked** — repo made public → unlimited free CI.
- [x] **First real signup walkthrough on prod** — surfaced 3 bugs (below); 2 fixed.
- [x] **Onboarding 500 fixed** — RLS policies on `user_functional_tags` (migration 0028).
- [x] **Revoke-invite "Admin only" fixed** — now gates on structural `workspace_members.role`.
- [x] **Workspace-switcher white-screen crash fixed** — Base UI #31; `DropdownMenuLabel`
      needed a `DropdownMenuGroup` wrapper. (PR #114)

---

## Next up (backlog — pull ONE per week; loop-relevant first)

- [ ] **Slow page transitions (perf).** Clicking around the app is sluggish — pages do
      several SEQUENTIAL awaited DB queries (profile → team → requests → assignments…),
      and the DB is in Sydney while the user is in India. Parallelize the independent
      queries (`Promise.all`) and check the Vercel region vs DB region. Real, felt by
      every click. (logged 2026-05-31, via walkthrough)
- [ ] **`/active-requests` + `/commitments` 404 against a valid Project.** Logged 2026-05-18,
      BUT the pages looked fully implemented when checked 2026-05-30 — needs a real repro
      first (may already be resolved). In the core loop.
- [ ] **`/forgot-password` still renders the form after submit.** Replace the field +
      primary CTA with a success message + small "Didn't get it? Resend" link.
- [ ] **Multi-workspace: decide build-or-reverse BEFORE a 2nd user.** Pre-GTM hard fork —
      either build role-per-membership or lock single-workspace with `UNIQUE(user_id)`.
      Don't onboard user #2 until decided. (The switcher's "multi" branch is untested.)
- [ ] **Structural-role gate bug — 4 more sites in `app/actions/settings.ts`.** Same class
      as the revoke-invite fix: `updateOrganization` (L51), `updateMemberRole` (L82),
      `removeMember` (L102), `deleteOrg` (L174) gate on functional `profile.role==="admin"`
      instead of structural `workspace_members.role`. Verify removeMember/updateMemberRole
      aren't legacy dead code first; `deleteOrg` is destructive — test carefully.
- [ ] **Email copy batch** (one PR): ownership "a admin" → "an admin"; signup raw ISO
      timestamp → human-readable; `member_removed` footer contradicts content.
- [ ] `/settings/profile` `<h1>` says "Account" → "Profile".
- [ ] **Preview env missing vars** — `UPSTASH_REDIS_REST_URL/TOKEN` (+ `NEXT_PUBLIC_APP_URL`)
      not set in Vercel Preview scope, so signup/AI flows error on preview deployments
      (prod is fine). Add them so previews are testable.
- [ ] **CI env gap** — pg-tap / Playwright / Preview-Smoke fail in CI for lack of DB creds +
      `VERCEL_AUTOMATION_BYPASS_SECRET`. Wire up or remove so a red check means something.

---

## Ops / non-code follow-ups (not the Lane app repo)

- [ ] Post the Week 1 build-in-public update (X + /changelog). Honest angle: "almost
      restarted, instead fixed the foundation + dogfooded onboarding, found & fixed 3 bugs."
- [ ] `lane-website` repo: `git pull` (local behind), drop in the `Changelog` component
      that fetches `app.uselane.app/api/changelog`.
- [ ] Delete the old paused "Lane Website" Supabase project (waitlist moved to Lane App).

---

## Dormant (built, off the critical path — do not touch until a user asks)

Prove gate · 5 design stages (sense/frame/diverge/converge/prove) · ideas board ·
Figma sync · weekly digest · impact tracking · morning briefing · radar ·
RBAC matrix. See `DORMANT.md`.

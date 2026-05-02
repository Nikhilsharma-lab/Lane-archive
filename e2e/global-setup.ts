// Two-tier fixture model (locked at Phase D close, productionized at
// D-Playwright Commit 1):
//   - pg-tap tier: test-seed.sql FK-stub fixtures (UUID-stable, no
//     GoTrue, public-schema-only). Used by SQL-level test assertions.
//     These rows live in auth.users with bare (id, email) and null
//     GoTrue invariants — invisible to admin.listUsers/getUserById,
//     but referenced by profiles/workspace_members FKs in test seeds.
//   - Playwright tier: create-fresh-user-per-test pattern via
//     e2e/helpers/test-fixtures.ts (real GoTrue users at fresh UUIDs,
//     created via supabase.auth.admin.createUser, cleaned up afterEach
//     + global-teardown blanket sweep of @e2e.lane.test domain).
//
// global-setup.ts is intentionally minimal. Pre-D-Playwright versions
// provisioned a session-shared `owner@e2e.lane.test` here; that
// collided with test-seed's FK-stub at the same email (D2 PART 0
// finding: GoTrue's admin.listUsers can't see FK-stubs, so the
// idempotent delete-then-create dance silently became create-only,
// triggering the auth.users.email unique-constraint violation).
//
// Per-test user/workspace provisioning belongs in
// e2e/helpers/test-fixtures.ts. global-setup stays as a hook for any
// genuine session-shared setup if the need arises later (cross-test
// state, browser warm-up, etc.).

async function globalSetup() {
  // No-op today. The tiered model means session-shared user
  // provisioning is the wrong layer for D-Playwright tests; per-test
  // helpers handle it. Keeping this function as the wired-up hook so
  // playwright.config.ts's globalSetup reference still resolves and
  // future cross-test setup can land here without re-wiring.
}

export default globalSetup;

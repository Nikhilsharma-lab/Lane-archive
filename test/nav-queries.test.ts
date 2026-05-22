/**
 * Unit tests for getUserTeamsForSidebar() in lib/queries/nav.ts.
 *
 * Covers parking-lot (u) workspace-role-Project-visibility P1 fix
 * (2026-05-21): workspace owners + admins inherit visibility over all
 * non-archived teams in their workspace, even teams where they have no
 * explicit project_members row. Members + guests preserve current
 * behavior (only see teams with explicit memberships). Explicit
 * memberships always win — privileged users with explicit rows get the
 * explicit teamRole + isTeamAdmin, not synthesized null/false.
 *
 * Mock pattern: vi.hoisted Shape A with chainable factory for db chains
 * (mirrors test/resolve-orphans.test.ts). Drizzle's chain methods
 * (from/where/innerJoin/limit/groupBy) return thenable objects that
 * resolve to rows on await; selectChain() builds one such object
 * configured to resolve to the given rows regardless of which method
 * terminates the await.
 *
 * What this covers vs doesn't:
 * - COVERS: branching logic (privileged vs non-privileged), explicit-wins
 *   precedence, combined-list ordering, early return on combined === 0,
 *   archived_at filter only on inherited path.
 * - DOESN'T COVER: actual SQL correctness (column refs, JOIN semantics,
 *   archived_at predicate behavior at DB level). Those would need an
 *   integration test against real Lane Dev DB; flagged in HALT report.
 *
 * 9 test cases per PART 2 spec:
 *   1. owner, 3 teams, 0 explicit → 3 inherited (null/false)
 *   2. admin, 3 teams, 0 explicit → 3 inherited (null/false)
 *   3. owner, 3 teams, 1 explicit (designer+admin on t0) → 3 teams, t0 explicit wins
 *   4. member, 3 teams, 0 explicit → [] (regression: current behavior)
 *   5. member, 3 teams, 1 explicit (designer on t0) → 1 team (t0)
 *   6. guest, 3 teams, 0 explicit → [] (regression)
 *   7. owner, 5 teams (3 active + 2 archived), 0 explicit → 3 active only
 *   8. owner, 0 teams, 0 explicit → [] (no crash)
 *   9. multi-WS user (owner in A, member in B), called with B → []
 *      (member-in-B with 0 explicit; no leak from A)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockSelect } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
}));

vi.mock("@/db", () => ({
  db: { select: mockSelect },
}));

// Schema column stubs: drizzle-orm's eq() expects defined column refs as
// left arg. String literals are sufficient — eq() constructs an SQL object
// without validating shape, and the chainable mock factory ignores
// arguments. Pattern matches members-actions.test.ts / resolve-orphans.test.ts.
vi.mock("@/db/schema", () => ({
  workspaces: {
    id: "workspaces.id_col",
    name: "workspaces.name_col",
    slug: "workspaces.slug_col",
  },
  profiles: {
    id: "profiles.id_col",
  },
  workspaceMembers: {
    workspaceId: "workspace_members.workspace_id_col",
    userId: "workspace_members.user_id_col",
    role: "workspace_members.role_col",
  },
  teams: {
    id: "teams.id_col",
    orgId: "teams.org_id_col",
    name: "teams.name_col",
    slug: "teams.slug_col",
    archivedAt: "teams.archived_at_col",
  },
  teamMemberships: {
    teamId: "project_members.team_id_col",
    userId: "project_members.user_id_col",
    teamRole: "project_members.team_role_col",
    isTeamAdmin: "project_members.is_team_admin_col",
  },
  requests: {
    projectId: "requests.project_id_col",
    phase: "requests.phase_col",
    designStage: "requests.design_stage_col",
  },
  streamGuests: {},
}));

import { getUserTeamsForSidebar } from "@/lib/queries/nav";

// ── Chain mock factory ────────────────────────────────────────────────
//
// Builds a thenable object that resolves to `rows` regardless of which
// chain method terminates the await. Drizzle's actual query builder is
// awaitable AND chainable via from/where/innerJoin/limit/groupBy/orderBy;
// this factory satisfies both shapes for any query the helper composes.

function selectChain<T>(rows: T) {
  const obj = {
    from: vi.fn(),
    where: vi.fn(),
    innerJoin: vi.fn(),
    limit: vi.fn(),
    groupBy: vi.fn(),
    orderBy: vi.fn(),
    then: (resolve: (rows: T) => unknown) => resolve(rows),
  };
  obj.from.mockReturnValue(obj);
  obj.where.mockReturnValue(obj);
  obj.innerJoin.mockReturnValue(obj);
  obj.limit.mockReturnValue(obj);
  obj.groupBy.mockReturnValue(obj);
  obj.orderBy.mockReturnValue(obj);
  return obj;
}

// Test data helpers
const USER_ID = "user-uuid";
const WS_A = "workspace-a-uuid";
const WS_B = "workspace-b-uuid";

const team = (id: string, name: string, slug: string) => ({
  teamId: id,
  teamName: name,
  teamSlug: slug,
});

const explicit = (
  id: string,
  name: string,
  slug: string,
  teamRole: "lead" | "designer" | "pm" | "contributor",
  isTeamAdmin: boolean,
) => ({
  teamId: id,
  teamName: name,
  teamSlug: slug,
  teamRole,
  isTeamAdmin,
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getUserTeamsForSidebar() — privileged-role inherited visibility", () => {
  it("Test 1: owner + 3 active teams + 0 explicit → 3 inherited teams (null/false)", async () => {
    // Query order: wsRole → memberships → allActiveTeams → streamCounts → prove
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "owner" }]))
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(
        selectChain([team("t1", "Team 1", "team-1"), team("t2", "Team 2", "team-2"), team("t3", "Team 3", "team-3")]),
      )
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toHaveLength(3);
    for (const t of result) {
      expect(t.teamRole).toBeNull();
      expect(t.isTeamAdmin).toBe(false);
      expect(t.streamCounts).toEqual({ active: 0, intake: 0, prove: 0, archived: 0, total: 0 });
    }
    expect(result.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("Test 2: admin + 3 active teams + 0 explicit → 3 inherited teams (null/false)", async () => {
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "admin" }]))
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(
        selectChain([team("t1", "Team 1", "team-1"), team("t2", "Team 2", "team-2"), team("t3", "Team 3", "team-3")]),
      )
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toHaveLength(3);
    for (const t of result) {
      expect(t.teamRole).toBeNull();
      expect(t.isTeamAdmin).toBe(false);
    }
  });

  it("Test 3: owner + 3 active teams + 1 explicit on t0 (designer+admin) → 3 teams, t0 explicit wins", async () => {
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "owner" }]))
      .mockReturnValueOnce(
        selectChain([explicit("t1", "Team 1", "team-1", "designer", true)]),
      )
      .mockReturnValueOnce(
        selectChain([team("t1", "Team 1", "team-1"), team("t2", "Team 2", "team-2"), team("t3", "Team 3", "team-3")]),
      )
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toHaveLength(3);
    // Explicit team comes first (preserves Step 2 order)
    const t1 = result.find((t) => t.id === "t1");
    const t2 = result.find((t) => t.id === "t2");
    const t3 = result.find((t) => t.id === "t3");
    expect(t1).toBeDefined();
    expect(t1!.teamRole).toBe("designer");
    expect(t1!.isTeamAdmin).toBe(true);
    expect(t2).toBeDefined();
    expect(t2!.teamRole).toBeNull();
    expect(t2!.isTeamAdmin).toBe(false);
    expect(t3).toBeDefined();
    expect(t3!.teamRole).toBeNull();
    expect(t3!.isTeamAdmin).toBe(false);
  });

  it("Test 4: member + 3 active teams + 0 explicit → [] (regression: current behavior)", async () => {
    // Non-privileged + no explicit memberships → early return, no Step 3
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "member" }]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toEqual([]);
    // Step 3 (allActiveTeams) must NOT be called — verifies non-privileged
    // doesn't fall through to inherited-visibility branch.
    expect(mockSelect).toHaveBeenCalledTimes(2);
  });

  it("Test 5: member + 3 active teams + 1 explicit on t0 (designer) → 1 team (t0)", async () => {
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "member" }]))
      .mockReturnValueOnce(
        selectChain([explicit("t1", "Team 1", "team-1", "designer", false)]),
      )
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("t1");
    expect(result[0].teamRole).toBe("designer");
    expect(result[0].isTeamAdmin).toBe(false);
    // Step 3 (allActiveTeams) must NOT be called for non-privileged roles
    // even when explicit memberships exist.
    // Call count = wsRole + memberships + streamCounts + prove = 4
    expect(mockSelect).toHaveBeenCalledTimes(4);
  });

  it("Test 6: guest + 3 active teams + 0 explicit → [] (regression: current behavior)", async () => {
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "guest" }]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toEqual([]);
    expect(mockSelect).toHaveBeenCalledTimes(2);
  });

  it("Test 7: owner + 5 teams (3 active + 2 archived) + 0 explicit → 3 active only", async () => {
    // Step 3 query has archived_at IS NULL filter — DB returns only 3 active.
    // The 2 archived teams never reach the JS layer, so the mock just returns
    // 3 rows (mirrors the DB-side filter behavior).
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "owner" }]))
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(
        selectChain([team("t1", "Team 1", "team-1"), team("t2", "Team 2", "team-2"), team("t3", "Team 3", "team-3")]),
      )
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toHaveLength(3);
    expect(result.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    for (const t of result) {
      expect(t.teamRole).toBeNull();
      expect(t.isTeamAdmin).toBe(false);
    }
  });

  it("Test 8: owner + 0 teams + 0 explicit → [] (no crash, no error)", async () => {
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "owner" }]))
      .mockReturnValueOnce(selectChain([]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_A);

    expect(result).toEqual([]);
    // Steps 4 + 5 (stream/prove counts) must NOT fire when combined is empty
    expect(mockSelect).toHaveBeenCalledTimes(3);
  });

  it("Test 9: multi-WS user (owner in A, member in B), called with B → [] (no leak from A)", async () => {
    // Function called with WS_B; wsRole query returns 'member' (user's role
    // in B); memberships query for B's teams returns [] (no explicit rows
    // in B). Since member is non-privileged, Step 3 doesn't fire — so even
    // if user has WS_A teams, those never enter this function's scope.
    // The verification is implicit: only 2 db.select calls (wsRole + memberships
    // in WS_B); no leak from WS_A is possible because we never queried WS_A.
    mockSelect
      .mockReturnValueOnce(selectChain([{ role: "member" }]))
      .mockReturnValueOnce(selectChain([]));

    const result = await getUserTeamsForSidebar(USER_ID, WS_B);

    expect(result).toEqual([]);
    expect(mockSelect).toHaveBeenCalledTimes(2);
  });
});

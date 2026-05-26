import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSupabaseGetUser, mockChain } = vi.hoisted(() => {
  const mockSupabaseGetUser = vi.fn();
  const mockChain = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    from: vi.fn(),
    where: vi.fn(),
    values: vi.fn(),
    set: vi.fn(),
    returning: vi.fn(),
  };
  return { mockSupabaseGetUser, mockChain };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: (_userId: string, cb: (db: unknown) => unknown) => cb(mockChain),
}));
vi.mock("@/db/schema", () => ({
  gateOverrideRequests: { id: "id", workspaceId: "workspace_id", resolvedAt: "resolved_at" },
  workspaceMembers: { workspaceId: "workspace_id", userId: "user_id", role: "role" },
  notifications: {},
  profiles: { id: "id" },
  requests: { id: "id" },
  auditLog: {},
}));
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(),
  notifyMany: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  requestGateOverride,
  approveGateOverride,
  denyGateOverride,
} from "@/app/actions/gate-override";

describe("requestGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when title is missing", async () => {
    const result = await requestGateOverride({
      title: "",
      description: "x",
      aiExtractedProblem: null,
      aiClassification: "solution_specific",
      reason: "y",
    });
    expect(result).toEqual({ error: "Title, description, and reason are required." });
  });

  it("returns error when not authenticated", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await requestGateOverride({
      title: "t",
      description: "d",
      aiExtractedProblem: null,
      aiClassification: "solution_specific",
      reason: "r",
    });
    // withAuthContext returns { error: "Unauthorized", status: 401 } per
    // lib/auth-context.ts — the action surface to the caller (the form) is
    // unchanged because both shapes satisfy `"error" in result`.
    expect(result).toEqual({ error: "Unauthorized", status: 401 });
  });
});

describe("approveGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when approvalReason missing", async () => {
    const result = await approveGateOverride({
      overrideRequestId: "abc",
      approvalReason: "",
    });
    expect(result).toEqual({ error: "Approval reason is required." });
  });
});

describe("denyGateOverride", () => {
  beforeEach(() => {
    Object.values(mockChain).forEach((fn) => fn.mockReset?.());
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when denyReason missing", async () => {
    const result = await denyGateOverride({
      overrideRequestId: "abc",
      denyReason: "",
    });
    expect(result).toEqual({ error: "Deny reason is required." });
  });
});

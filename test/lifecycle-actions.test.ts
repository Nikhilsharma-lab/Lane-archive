import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSupabaseGetUser } = vi.hoisted(() => ({
  mockSupabaseGetUser: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: vi.fn(),
}));
vi.mock("@/db/schema", () => ({
  requests: { id: "id" },
  profiles: { id: "id" },
  auditLog: {},
  workspaceMembers: { workspaceId: "workspace_id", userId: "user_id", role: "role" },
}));
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  assignRequest,
  markInProgress,
  markDone,
  markLaunched,
  closeRequest,
} from "@/app/actions/lifecycle";

describe("lifecycle actions — unauthenticated", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
  });

  it("assignRequest returns Unauthorized", async () => {
    expect(await assignRequest("r1", "u1")).toEqual({
      error: "Unauthorized",
      status: 401,
    });
  });

  it("markInProgress returns Unauthorized", async () => {
    expect(await markInProgress("r1")).toEqual({
      error: "Unauthorized",
      status: 401,
    });
  });

  it("markDone returns Unauthorized", async () => {
    expect(await markDone("r1")).toEqual({
      error: "Unauthorized",
      status: 401,
    });
  });

  it("markLaunched returns Unauthorized", async () => {
    expect(await markLaunched("r1")).toEqual({
      error: "Unauthorized",
      status: 401,
    });
  });

  it("closeRequest returns Unauthorized", async () => {
    expect(await closeRequest("r1")).toEqual({
      error: "Unauthorized",
      status: 401,
    });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSupabaseGetUser } = vi.hoisted(() => {
  return { mockSupabaseGetUser: vi.fn() };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockSupabaseGetUser } }),
}));
vi.mock("@/db/user", () => ({
  withUserDb: vi.fn(),
}));
vi.mock("@/db/schema", () => ({
  workspaceMembers: {
    workspaceId: "workspace_id",
    userId: "user_id",
    role: "role",
    isBillingContact: "is_billing_contact",
  },
  auditLog: {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { transferBillingContact } from "@/app/actions/billing-contact";

describe("transferBillingContact — input validation", () => {
  beforeEach(() => {
    mockSupabaseGetUser.mockReset();
  });

  it("returns error when newBillingContactUserId is empty string", async () => {
    const result = await transferBillingContact({ newBillingContactUserId: "" });
    expect(result).toEqual({ error: "Pick the new Billing Contact." });
  });

  it("returns error when newBillingContactUserId is whitespace", async () => {
    const result = await transferBillingContact({ newBillingContactUserId: "   " });
    expect(result).toEqual({ error: "Pick the new Billing Contact." });
  });

  it("returns Unauthorized when not authenticated", async () => {
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null } });
    const result = await transferBillingContact({ newBillingContactUserId: "user-1" });
    // Action narrows AuthContextError ({ error, status }) → { error: string }
    // via isAuthContextError unwrap so callers see the public union shape.
    expect(result).toEqual({ error: "Unauthorized" });
  });
});

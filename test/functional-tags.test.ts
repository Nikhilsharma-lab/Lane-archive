import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockSelect, mockWhere } = vi.hoisted(() => {
  const mockWhere = vi.fn();
  const mockFrom = vi.fn(() => ({ where: mockWhere }));
  const mockSelect = vi.fn(() => ({ from: mockFrom }));
  return { mockSelect, mockWhere };
});

vi.mock("@/db", () => ({ db: { select: mockSelect } }));
vi.mock("@/db/schema", () => ({
  userFunctionalTags: { userId: "user_id", workspaceId: "workspace_id", tag: "tag" },
}));

import { getUserTags, hasTag, hasAnyTag } from "@/lib/functional-tags";

describe("functional tags helpers", () => {
  beforeEach(() => {
    mockSelect.mockClear();
    mockWhere.mockClear();
  });

  it("getUserTags returns empty array when no rows", async () => {
    mockWhere.mockResolvedValueOnce([]);
    const tags = await getUserTags("user-1", "ws-1");
    expect(tags).toEqual([]);
  });

  it("getUserTags maps rows to tag strings", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "pm" }, { tag: "design_head" }]);
    const tags = await getUserTags("user-1", "ws-1");
    expect(tags).toEqual(["pm", "design_head"]);
  });

  it("hasTag returns true when tag present", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "pm" }]);
    expect(await hasTag("user-1", "ws-1", "pm")).toBe(true);
  });

  it("hasTag returns false when tag absent", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "designer" }]);
    expect(await hasTag("user-1", "ws-1", "pm")).toBe(false);
  });

  it("hasAnyTag returns true if any requested tag present", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "design_head" }]);
    expect(await hasAnyTag("user-1", "ws-1", ["pm", "design_head"])).toBe(true);
  });

  it("hasAnyTag returns false when no overlap", async () => {
    mockWhere.mockResolvedValueOnce([{ tag: "developer" }]);
    expect(await hasAnyTag("user-1", "ws-1", ["pm", "design_head"])).toBe(false);
  });
});

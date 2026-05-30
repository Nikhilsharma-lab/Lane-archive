import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the AI SDK's generateObject so we test triageRequest's contract —
// prompt assembly + post-processing — without calling the live model.
// The LLM's classification *judgment* can't be unit-tested; the wiring,
// clamping, and field passthrough that the intake gate depends on can.
const { mockGenerateObject } = vi.hoisted(() => ({
  mockGenerateObject: vi.fn(),
}));

vi.mock("ai", () => ({
  generateObject: mockGenerateObject,
}));
vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: (model: string) => ({ model }),
}));

import { triageRequest } from "@/lib/ai/triage";

/** A complete, valid triageSchema object with overridable fields. */
function makeObject(overrides: Record<string, unknown> = {}) {
  return {
    priority: "p2",
    complexity: 3,
    requestType: "feature",
    qualityScore: 75,
    qualityFlags: [],
    summary: "A summary.",
    reasoning: "Some reasoning.",
    suggestions: [],
    potentialDuplicates: [],
    classification: "problem_framed",
    reframedProblem: null,
    extractedSolution: null,
    ...overrides,
  };
}

describe("triageRequest", () => {
  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  it("returns the model's classification unchanged (gate contract)", async () => {
    mockGenerateObject.mockResolvedValue({
      object: makeObject({ classification: "solution_specific", reframedProblem: "Users can't find checkout." }),
    });

    const result = await triageRequest({
      title: "Add a big green button",
      description: "Put a button on the page.",
    });

    expect(result.classification).toBe("solution_specific");
    expect(result.reframedProblem).toBe("Users can't find checkout.");
  });

  it("clamps and rounds out-of-range complexity to 1–5", async () => {
    mockGenerateObject.mockResolvedValue({ object: makeObject({ complexity: 9.7 }) });
    const high = await triageRequest({ title: "t", description: "d" });
    expect(high.complexity).toBe(5);

    mockGenerateObject.mockResolvedValue({ object: makeObject({ complexity: 0 }) });
    const low = await triageRequest({ title: "t", description: "d" });
    expect(low.complexity).toBe(1);

    mockGenerateObject.mockResolvedValue({ object: makeObject({ complexity: 2.4 }) });
    const mid = await triageRequest({ title: "t", description: "d" });
    expect(mid.complexity).toBe(2);
  });

  it("clamps and rounds out-of-range qualityScore to 0–100", async () => {
    mockGenerateObject.mockResolvedValue({ object: makeObject({ qualityScore: 140 }) });
    const high = await triageRequest({ title: "t", description: "d" });
    expect(high.qualityScore).toBe(100);

    mockGenerateObject.mockResolvedValue({ object: makeObject({ qualityScore: -10 }) });
    const low = await triageRequest({ title: "t", description: "d" });
    expect(low.qualityScore).toBe(0);

    mockGenerateObject.mockResolvedValue({ object: makeObject({ qualityScore: 82.6 }) });
    const mid = await triageRequest({ title: "t", description: "d" });
    expect(mid.qualityScore).toBe(83);
  });

  it("leaves in-range complexity and qualityScore untouched", async () => {
    mockGenerateObject.mockResolvedValue({ object: makeObject({ complexity: 3, qualityScore: 75 }) });
    const result = await triageRequest({ title: "t", description: "d" });
    expect(result.complexity).toBe(3);
    expect(result.qualityScore).toBe(75);
  });

  it("threads existing requests into the prompt for duplicate detection", async () => {
    mockGenerateObject.mockResolvedValue({ object: makeObject() });

    await triageRequest({
      title: "Improve onboarding",
      description: "New users drop off.",
      existingRequests: [
        { id: "req-123", title: "Onboarding revamp", description: "Reduce early churn." },
      ],
    });

    const promptArg = mockGenerateObject.mock.calls[0][0].prompt as string;
    expect(promptArg).toContain("req-123");
    expect(promptArg).toContain("Onboarding revamp");
  });

  it("omits the duplicate-detection block when there are no existing requests", async () => {
    mockGenerateObject.mockResolvedValue({ object: makeObject() });

    await triageRequest({ title: "Standalone", description: "First request." });

    const promptArg = mockGenerateObject.mock.calls[0][0].prompt as string;
    expect(promptArg).not.toContain("EXISTING REQUESTS IN THIS WORKSPACE");
  });
});

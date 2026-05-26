"use server";

// Phase 5 stub — replaced by the real implementation in Phase 6.
//
// This file exists so the dynamic `import("@/app/actions/gate-override")`
// in components/requests/new-request-form.tsx type-checks at build time.
// Calling the stub at runtime returns a not-implemented error; the click
// handler surfaces it through the GateBlockPanel error UI.
//
// Phase 6 will replace this with the full implementation:
// - persist the override request to the database (new table)
// - notify admins
// - return success/failure for the form to react to

export type RequestGateOverrideInput = {
  title: string;
  description: string;
  aiExtractedProblem: string | null;
  aiClassification: "problem_framed" | "solution_specific" | "hybrid";
  reason: string;
};

export type RequestGateOverrideResult =
  | { ok: true }
  | { error: string };

export async function requestGateOverride(
  _input: RequestGateOverrideInput
): Promise<RequestGateOverrideResult> {
  // Suppress unused-arg warning for the stub.
  void _input;
  return {
    error: "Admin override is not available yet. Coming in Phase 6.",
  };
}

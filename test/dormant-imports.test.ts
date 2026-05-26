/**
 * Silent-breakage canary for dormant code.
 *
 * Imports every file listed in DORMANT.md. If a shared dependency
 * changes (e.g., a util signature, a schema type) in a way that breaks
 * a dormant component, this test fails immediately — instead of the
 * breakage being discovered months later when re-activating the feature.
 *
 * When adding new dormant code:
 *   1. Add the file to DORMANT.md
 *   2. Add the @dormant header comment
 *   3. Add a `await import(...)` line below
 */

import { describe, it, expect } from "vitest";

describe("dormant code — silent breakage canary", () => {
  it("design-phase-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/design-phase-panel");
    expect(mod).toBeDefined();
  });

  it("sense-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/sense-panel");
    expect(mod).toBeDefined();
  });

  it("frame-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/frame-panel");
    expect(mod).toBeDefined();
  });

  it("converge-panel.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/converge-panel");
    expect(mod).toBeDefined();
  });

  it("prove-gate.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/prove-gate");
    expect(mod).toBeDefined();
  });

  it("prove-first-time-modal.tsx imports cleanly", async () => {
    const mod = await import("@/components/requests/prove-first-time-modal");
    expect(mod).toBeDefined();
  });

  it("iteration-card.tsx imports cleanly", async () => {
    const mod = await import("@/components/iterations/iteration-card");
    expect(mod).toBeDefined();
  });
});

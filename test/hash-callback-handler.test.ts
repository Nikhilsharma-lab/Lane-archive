/**
 * Unit tests for handleHashCallback (Path Q implicit-flow shim).
 *
 * Three branch-coverage tests per Step 7 fix-forward brief:
 *   (a) hash + type=recovery → setSession + navigate /reset-password
 *   (b) hash absent → no-op
 *   (c) hash + wrong type → no-op
 *
 * Plus a 4th covering set_session_error to exercise the rich-payload
 * console.error path. Pure-function design (no React, no window) means
 * no jsdom env or React Testing Library needed.
 */

import { describe, it, expect, vi } from "vitest";
import { handleHashCallback } from "@/app/(auth)/login/hash-callback-handler";

describe("handleHashCallback()", () => {
  it("(a) recovery hash + tokens → setSession + navigate /reset-password", async () => {
    const setSession = vi
      .fn()
      .mockResolvedValue({ error: null });
    const navigate = vi.fn();
    const hash =
      "#access_token=AAA.BBB.CCC&refresh_token=rrr&type=recovery&expires_at=12345&token_type=bearer";

    const result = await handleHashCallback(hash, setSession, navigate);

    expect(setSession).toHaveBeenCalledWith({
      access_token: "AAA.BBB.CCC",
      refresh_token: "rrr",
    });
    expect(navigate).toHaveBeenCalledWith("/reset-password");
    expect(result).toEqual({ handled: true });
  });

  it("(b) empty hash → no-op (no setSession, no navigate)", async () => {
    const setSession = vi.fn();
    const navigate = vi.fn();

    const result = await handleHashCallback("", setSession, navigate);

    expect(setSession).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(result).toEqual({ handled: false, reason: "no_hash" });
  });

  it("(c) hash + wrong type (signup) → no-op (PKCE handles via /auth/callback)", async () => {
    const setSession = vi.fn();
    const navigate = vi.fn();
    const hash = "#access_token=AAA&refresh_token=rrr&type=signup";

    const result = await handleHashCallback(hash, setSession, navigate);

    expect(setSession).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(result).toEqual({ handled: false, reason: "wrong_type" });
  });

  it("(d) setSession rejection → console.error + no navigate", async () => {
    const setSession = vi
      .fn()
      .mockResolvedValue({ error: { message: "JWT expired" } });
    const navigate = vi.fn();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const hash =
      "#access_token=expired&refresh_token=rrr&type=recovery";

    const result = await handleHashCallback(hash, setSession, navigate);

    expect(setSession).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(
      "[HashCallbackHandler] setSession failed:",
      expect.objectContaining({ error: "JWT expired" }),
    );
    expect(result).toEqual({
      handled: false,
      reason: "set_session_error",
    });

    consoleSpy.mockRestore();
  });
});

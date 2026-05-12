/**
 * Auth Arc Group C — Implicit-flow hash-callback handler (Path Q).
 *
 * Defensive shim for Supabase recovery emails that land at /login with
 * an implicit-flow hash fragment (#access_token=...&type=recovery)
 * instead of a PKCE-flow ?code= query. Triggered when Lane Dev (or
 * other older Supabase projects) has backend `flow_type=implicit`
 * configured at the project level, which the SDK's flowType:'pkce'
 * setting cannot override.
 *
 * Path P (Supabase Management API project-level fix to migrate to
 * PKCE backend) is the architecturally-correct resolution; parked
 * under pre-customer hardening. Path Q (this shim) closes the runtime
 * symptom defensively — no-op under PKCE (no hash fragment present),
 * fires under implicit (extracts tokens + establishes Lane-domain
 * session via setSession + navigates to /reset-password).
 *
 * Pure function split for testability: this module is a pure
 * dependency-injected function (no React, no window globals). The
 * React component wrapper is at HashCallbackHandler.tsx, which calls
 * this function in a useEffect with window.location.hash + real
 * createClient.setSession + router.replace.
 */

export type SetSessionParams = {
  access_token: string;
  refresh_token: string;
};

export type SetSessionFn = (
  params: SetSessionParams,
) => Promise<{ error: { message: string } | null }>;

export type NavigateFn = (path: string) => void;

export type HashCallbackResult =
  | { handled: true }
  | {
      handled: false;
      reason: "no_hash" | "no_tokens" | "wrong_type" | "set_session_error";
    };

/**
 * Parse a URL hash fragment + (if it's a recovery-flow session)
 * establish the Lane-domain session + navigate to /reset-password.
 *
 * Returns a discriminated union describing the outcome — useful for
 * tests + future telemetry hooks. The React wrapper ignores the
 * return value (side effects are the contract).
 *
 * No-op conditions (return { handled: false, reason }):
 *   - "no_hash": hash is empty or doesn't start with "#"
 *   - "no_tokens": hash lacks access_token or refresh_token
 *   - "wrong_type": hash type is not "recovery" (other flows route
 *     through /auth/callback PKCE exchange, not this shim)
 *   - "set_session_error": Supabase rejected setSession (e.g., expired
 *     tokens) — logged + bailed
 *
 * Happy path (return { handled: true }):
 *   - setSession({access_token, refresh_token}) succeeds
 *   - navigate("/reset-password") fires (clears hash via router.replace
 *     in the React wrapper)
 */
export async function handleHashCallback(
  hash: string,
  setSession: SetSessionFn,
  navigate: NavigateFn,
): Promise<HashCallbackResult> {
  if (!hash || !hash.startsWith("#")) {
    return { handled: false, reason: "no_hash" };
  }

  const params = new URLSearchParams(hash.slice(1));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const type = params.get("type");

  if (!accessToken || !refreshToken) {
    return { handled: false, reason: "no_tokens" };
  }

  if (type !== "recovery") {
    // Other flow types (signup, magiclink, etc.) go through PKCE
    // exchange at /auth/callback. Implicit-flow recovery is the
    // only case Path Q handles.
    return { handled: false, reason: "wrong_type" };
  }

  const { error } = await setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });

  if (error) {
    console.error("[HashCallbackHandler] setSession failed:", {
      error: error.message,
      timestamp: new Date().toISOString(),
    });
    return { handled: false, reason: "set_session_error" };
  }

  navigate("/reset-password");
  return { handled: true };
}

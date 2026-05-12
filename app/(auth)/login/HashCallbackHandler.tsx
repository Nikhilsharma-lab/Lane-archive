"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { handleHashCallback } from "./hash-callback-handler";

/**
 * React component wrapper for the implicit-flow hash-callback shim.
 * Mounted in /login page — runs once on mount, reads
 * window.location.hash, and routes recovery-type sessions to
 * /reset-password.
 *
 * Renders null (side-effect-only component). See hash-callback-handler.ts
 * for the full pure-function logic + no-op conditions.
 */
export function HashCallbackHandler() {
  const router = useRouter();

  useEffect(() => {
    if (typeof window === "undefined") return; // SSR guard

    const supabase = createClient();
    void handleHashCallback(
      window.location.hash,
      (params) => supabase.auth.setSession(params),
      (path) => router.replace(path),
    );
    // Intentional: this hook fires exactly once on mount. router is
    // stable across renders so excluding it from deps is safe in
    // practice, but listing it satisfies the lint rule.
  }, [router]);

  return null;
}

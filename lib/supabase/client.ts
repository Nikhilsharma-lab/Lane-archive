import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        // Auth Arc Group C §5.3 Path B: explicit PKCE flow. @supabase/ssr
        // defaults to PKCE but making it explicit guards against version
        // drift + ensures any client-initiated auth callback consumes
        // ?code= rather than expecting implicit hash-fragment tokens.
        flowType: "pkce",
      },
    },
  );
}

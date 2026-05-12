import { createClient } from "@supabase/supabase-js";

/**
 * Admin Supabase client — service role key, bypasses RLS.
 *
 * Use ONLY for server-side operations that need to read/write across users
 * (e.g., reading auth.users.user_metadata for partial_signup recovery in
 * ensureBootstrapped()).
 *
 * Never import this from a client component or route that handles user
 * input directly — service role key bypasses all security policies.
 *
 * Pattern mirrors e2e/global-setup.ts which uses the same admin shape.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "Supabase admin client requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
    );
  }
  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      // Auth Arc Group C §5.3 Path B: forces PKCE-flow action_links
      // from admin.generateLink({type:'recovery'}). Default for bare
      // @supabase/supabase-js createClient is 'implicit' (hash-fragment
      // tokens); Lane's /auth/callback uses exchangeCodeForSession which
      // requires PKCE-flow ?code=... query. Without this, recovery
      // emails produce hash-fragment URLs that Lane's server-side
      // callback can't consume — session never gets established at the
      // Lane domain, /reset-password's Q-AUTH-10 session check fails.
      flowType: "pkce",
    },
  });
}

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        // Auth Arc Group C §5.3 Path B: explicit PKCE flow. @supabase/ssr
        // defaults to PKCE but making it explicit guards against version
        // drift + ensures admin.generateLink-bearing redirects route
        // through code-exchange (?code=...) rather than implicit
        // hash-fragment tokens.
        flowType: "pkce",
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server component — cookies set in middleware
          }
        },
      },
    }
  );
}

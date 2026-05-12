import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";
  // Auth Arc Group C: Supabase includes ?type=recovery on the redirect
  // when the link was a recovery action_link (from admin.generateLink
  // type:'recovery'). Route those exchanges to /reset-password
  // regardless of `next` — keeps the action's redirectTo simple (plain
  // /auth/callback, exact-match whitelist) without needing per-flow
  // wildcard whitelist entries in Supabase Auth config.
  const type = searchParams.get("type");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // Recovery flow lands at /reset-password (Q-AUTH-10 page reads
      // the freshly-established session via getUser()).
      if (type === "recovery") {
        return NextResponse.redirect(`${origin}/reset-password`);
      }
      return NextResponse.redirect(`${origin}${next}`);
    }
    return NextResponse.redirect(
      `${origin}/login?message=${encodeURIComponent(
        "Sign-in link is invalid or expired. Request a new one."
      )}`
    );
  }

  return NextResponse.redirect(
    `${origin}/login?message=${encodeURIComponent(
      "Invalid sign-in link."
    )}`
  );
}

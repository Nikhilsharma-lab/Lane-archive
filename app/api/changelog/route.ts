import { NextResponse } from "next/server";
import { changelog } from "@/lib/changelog";

// Public changelog API — single source of truth for both this app's
// /changelog page AND the marketing site (uselane.app, a separate project).
//
// The marketing landing page fetches this endpoint and renders the entries
// itself, so the changelog is edited in exactly one place (lib/changelog.ts)
// and both surfaces stay in sync. No auth: this is public information.
//
// CORS is open (`*`) because the marketing site is served from a different
// origin than app.uselane.app and needs to fetch this from the browser.
// Cached at the edge for an hour — the changelog changes weekly, not per-request.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function GET() {
  return NextResponse.json(
    { entries: changelog },
    {
      headers: {
        ...CORS_HEADERS,
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    },
  );
}

// Preflight support for cross-origin fetches from the marketing site.
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

// `db` is the privileged/system DB path — it bypasses all RLS policies.
// The connection runs as the `postgres` role, which has BYPASSRLS=true.
//
// RLS-enforced alternatives (from db/user.ts):
//   withUserDb(userId, fn)      — transaction-wrapped, for short DB-only operations
//   withUserSession(userId, fn) — session-level, for routes with external API calls (AI, Figma, Resend)
//
// As of issue #71, both withUserDb and withUserSession swap to the
// `authenticated` role inside their session/transaction so RLS policies
// actually fire. Routes that import from `@/db` directly continue to run
// as `postgres` and bypass RLS — authorization for those routes is enforced
// only at the application layer. The route migration backlog (issue #42)
// tracks moving user-facing routes to the RLS-enforced helpers.
import { systemDb } from "./system";

export const db = systemDb;
export * from "./schema";

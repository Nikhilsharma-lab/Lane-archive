#!/usr/bin/env tsx
// One-off audit for D2 Commit 1 verification.
//
// Compares pre-Commit-1 gating (profiles.role === 'admin') vs post-Commit-1
// gating (workspace_members.role IN ('owner', 'admin')) for every active user.
// Surfaces rows where behavior changed so we can verify the change is correct.
//
// Run: npm run script -- scripts/d2-audit.ts
import { db } from "../db";
import { sql } from "drizzle-orm";

async function main() {
  const rows = await db.execute(sql`
    SELECT
      p.full_name,
      p.email,
      p.role::text AS functional_role,
      wm.role::text AS structural_role,
      CASE
        WHEN wm.role IN ('owner', 'admin') THEN 'admin UI visible'
        ELSE 'admin UI hidden'
      END AS post_commit_1_behavior,
      CASE
        WHEN p.role = 'admin' THEN 'admin UI visible'
        ELSE 'admin UI hidden'
      END AS pre_commit_1_behavior
    FROM profiles p
    LEFT JOIN workspace_members wm
      ON wm.user_id = p.id
      AND wm.workspace_id = p.org_id
    WHERE p.left_at IS NULL
    ORDER BY p.full_name
  `);

  const list = rows as unknown as Array<{
    full_name: string;
    email: string;
    functional_role: string;
    structural_role: string | null;
    post_commit_1_behavior: string;
    pre_commit_1_behavior: string;
  }>;

  console.log(`\nTotal active users: ${list.length}\n`);
  console.log("─".repeat(120));
  console.log(
    "FullName".padEnd(28) +
      "Email".padEnd(34) +
      "Func".padEnd(12) +
      "Struct".padEnd(12) +
      "Pre".padEnd(20) +
      "Post"
  );
  console.log("─".repeat(120));

  let unchanged = 0;
  let gainedAdmin = 0;
  let lostAdmin = 0;
  const gainedRows: typeof list = [];
  const lostRows: typeof list = [];

  for (const r of list) {
    const changed = r.pre_commit_1_behavior !== r.post_commit_1_behavior;
    const tag = changed
      ? r.post_commit_1_behavior === "admin UI visible"
        ? "[GAINED]"
        : "[LOST]"
      : "";
    console.log(
      (r.full_name ?? "(null)").padEnd(28) +
        (r.email ?? "").padEnd(34) +
        (r.functional_role ?? "(null)").padEnd(12) +
        (r.structural_role ?? "(NO ROW)").padEnd(12) +
        r.pre_commit_1_behavior.padEnd(20) +
        r.post_commit_1_behavior +
        " " +
        tag
    );
    if (!changed) unchanged++;
    else if (r.post_commit_1_behavior === "admin UI visible") {
      gainedAdmin++;
      gainedRows.push(r);
    } else {
      lostAdmin++;
      lostRows.push(r);
    }
  }

  console.log("─".repeat(120));
  console.log(`\nSummary:`);
  console.log(`  Unchanged (pre = post):    ${unchanged}`);
  console.log(`  Gained admin (pre→post):   ${gainedAdmin}`);
  console.log(`  Lost admin   (pre→post):   ${lostAdmin}`);

  if (gainedAdmin > 0) {
    console.log(
      `\nVerification — every "GAINED" row should have structural_role IN ('owner', 'admin'):`
    );
    for (const r of gainedRows) {
      const ok = r.structural_role === "owner" || r.structural_role === "admin";
      console.log(
        `  ${ok ? "✓" : "✗"} ${r.full_name} (${r.email}): structural=${r.structural_role}`
      );
    }
  }
  if (lostAdmin > 0) {
    console.log(
      `\nVerification — every "LOST" row should have structural_role NOT IN ('owner', 'admin'):`
    );
    for (const r of lostRows) {
      const ok =
        r.structural_role !== "owner" && r.structural_role !== "admin";
      console.log(
        `  ${ok ? "✓" : "✗"} ${r.full_name} (${r.email}): structural=${r.structural_role}`
      );
    }
  }

  console.log("\nDone.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Audit failed:", err);
  process.exit(1);
});

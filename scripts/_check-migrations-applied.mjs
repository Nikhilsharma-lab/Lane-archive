#!/usr/bin/env node
// Throwaway diagnostic — verify drizzle.__drizzle_migrations matches journal.
// Connects to whichever DATABASE_URL is loaded by `npm run script`.
// Usage: npm run script -- scripts/_check-migrations-applied.mjs

import postgres from "postgres";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const journalPath = join(__dirname, "..", "db", "migrations", "meta", "_journal.json");
const journal = JSON.parse(readFileSync(journalPath, "utf-8"));
const expectedTags = journal.entries.map((e) => e.tag);
const expectedCount = expectedTags.length;

const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("FAIL: neither DIRECT_DATABASE_URL nor DATABASE_URL is set");
  process.exit(2);
}

const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 });

try {
  const rows = await sql`
    SELECT hash, created_at
    FROM drizzle.__drizzle_migrations
    ORDER BY created_at ASC
  `;
  const appliedCount = rows.length;

  console.log(`Expected migrations (from _journal.json): ${expectedCount}`);
  console.log(`Applied migrations (drizzle.__drizzle_migrations): ${appliedCount}`);

  if (appliedCount === expectedCount) {
    console.log(`PASS: counts match (${appliedCount}/${expectedCount})`);
  } else {
    console.log(`FAIL: count mismatch — expected ${expectedCount}, applied ${appliedCount}`);
    console.log(`Expected tags:`);
    expectedTags.forEach((t, i) => console.log(`  ${i}: ${t}`));
  }
} catch (err) {
  console.error(`FAIL: query error: ${err.message}`);
  process.exitCode = 3;
} finally {
  await sql.end();
}

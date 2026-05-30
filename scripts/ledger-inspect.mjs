#!/usr/bin/env node
// READ-ONLY ledger inspector. Computes the canonical hash + `when` for every
// migration in _journal.json (exactly as drizzle-orm's migrator does:
// sha256 of the full .sql file contents), then compares against the rows
// currently in drizzle.__drizzle_migrations on whichever DB is loaded.
//
// Writes NOTHING. Safe to run against prod. Use it to see precisely which
// migrations are recorded vs. missing before running the reconcile script.
//
// Usage: npm run script -- scripts/_ledger-inspect.mjs

import crypto from "node:crypto";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, "..", "db", "migrations");
const journal = JSON.parse(
  readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf-8"),
);

// Canonical hash per migrator.js: sha256(full file contents), no normalization.
const expected = journal.entries.map((e) => {
  const sql = readFileSync(join(migrationsDir, `${e.tag}.sql`), "utf-8");
  return {
    idx: e.idx,
    tag: e.tag,
    when: e.when,
    hash: crypto.createHash("sha256").update(sql).digest("hex"),
  };
});

const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("FAIL: neither DIRECT_DATABASE_URL nor DATABASE_URL is set");
  process.exit(2);
}

const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 });

try {
  const rows = await sql`
    SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at ASC
  `;
  const appliedHashes = new Set(rows.map((r) => r.hash));

  console.log(`Journal expects : ${expected.length} migrations (0000–${expected.at(-1).tag})`);
  console.log(`Ledger has      : ${rows.length} rows\n`);

  const missing = expected.filter((e) => !appliedHashes.has(e.hash));
  const present = expected.filter((e) => appliedHashes.has(e.hash));

  console.log(`Recorded correctly (${present.length}):`);
  present.forEach((e) => console.log(`  ✓ ${e.tag}`));

  console.log(`\nMISSING from ledger (${missing.length}) — would be inserted by reconcile:`);
  missing.forEach((e) => console.log(`  ✗ ${e.tag}  (when=${e.when})`));

  // Surface any ledger rows whose hash matches NO known migration file —
  // these would be stale/foreign and worth a human look (not auto-touched).
  const expectedHashes = new Set(expected.map((e) => e.hash));
  const orphanRows = rows.filter((r) => !expectedHashes.has(r.hash));
  if (orphanRows.length) {
    console.log(`\n⚠ Ledger rows matching NO repo migration (${orphanRows.length}) — inspect manually, NOT auto-removed:`);
    orphanRows.forEach((r) => console.log(`  ? hash=${r.hash.slice(0, 12)}… created_at=${r.created_at}`));
  } else {
    console.log(`\nNo orphan ledger rows. Every existing row maps to a known migration.`);
  }
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  process.exitCode = 3;
} finally {
  await sql.end();
}

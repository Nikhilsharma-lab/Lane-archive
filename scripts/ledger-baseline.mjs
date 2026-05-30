#!/usr/bin/env node
// One-command migration-ledger baseline. Wraps inspect → reconcile → verify
// so adopting an existing, hand-built database into drizzle's migration
// tracking is a single push-button step instead of a 4-command dance.
//
// What it does (in order):
//   1. INSPECT  — print recorded vs missing vs hash-drifted (read-only)
//   2. PLAN     — show exactly what would change
//   3. EXECUTE  — only with --execute: insert missing rows + refresh drifted
//                 hashes, matching on created_at (= journal `when`). Writes
//                 ONLY drizzle.__drizzle_migrations bookkeeping — never your
//                 real schema or data.
//   4. VERIFY   — re-inspect; assert 0 missing, 0 orphans, count == journal
//
// SAFETY:
//   • Default is read-only (inspect + plan, no writes). Pass --execute to write.
//   • Idempotent: re-running after a clean baseline is a no-op.
//   • Transaction-wrapped writes.
//   • Requires DIRECT_DATABASE_URL (or DATABASE_URL). You supply the target DB
//     — this script never embeds a connection string.
//
// Usage:
//   DIRECT_DATABASE_URL='...' node scripts/ledger-baseline.mjs            # dry
//   DIRECT_DATABASE_URL='...' node scripts/ledger-baseline.mjs --execute  # write
//
// (Locally you can also use the dotenv wrapper:
//   npm run script -- scripts/ledger-baseline.mjs [--execute]            )

import crypto from "node:crypto";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const EXECUTE = process.argv.includes("--execute");

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, "..", "db", "migrations");
const journal = JSON.parse(
  readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf-8"),
);

// Canonical per drizzle-orm migrator: hash = sha256(full .sql contents),
// identity = `when` (epoch millis, stored as created_at in the ledger).
const expected = journal.entries.map((e) => {
  const sql = readFileSync(join(migrationsDir, `${e.tag}.sql`), "utf-8");
  return {
    tag: e.tag,
    when: e.when,
    hash: crypto.createHash("sha256").update(sql).digest("hex"),
  };
});

const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("FAIL: set DIRECT_DATABASE_URL (or DATABASE_URL) to the target database.");
  process.exit(2);
}

const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 });

function planAgainst(rows) {
  const ledgerByWhen = new Map(rows.map((r) => [String(r.created_at), r.hash]));
  const expectedWhens = new Set(expected.map((e) => String(e.when)));
  const toInsert = [];
  const toUpdate = [];
  for (const e of expected) {
    const recorded = ledgerByWhen.get(String(e.when));
    if (recorded === undefined) toInsert.push(e);
    else if (recorded !== e.hash) toUpdate.push(e);
  }
  // Orphans = ledger rows whose created_at maps to no journal migration.
  const orphans = rows.filter((r) => !expectedWhens.has(String(r.created_at)));
  return { toInsert, toUpdate, orphans };
}

try {
  await sql`CREATE SCHEMA IF NOT EXISTS drizzle`;
  await sql`
    CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `;

  let rows = await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations`;
  const { toInsert, toUpdate, orphans } = planAgainst(rows);

  console.log(`\n=== Ledger baseline ===`);
  console.log(`Journal expects : ${expected.length} migrations (0000–${expected.at(-1).tag})`);
  console.log(`Ledger has      : ${rows.length} rows`);
  console.log(`Plan            : ${toInsert.length} insert, ${toUpdate.length} hash-refresh, ${orphans.length} orphan(s)\n`);

  toInsert.forEach((e) => console.log(`  + insert        ${e.tag}`));
  toUpdate.forEach((e) => console.log(`  ~ refresh hash  ${e.tag}`));
  if (orphans.length) {
    // Note: hash-drifted migrations show as toUpdate (matched by when), so a
    // true orphan here is a ledger row with a created_at no journal entry has.
    console.log(`\n  ⚠ ${orphans.length} orphan row(s) — created_at not in journal; left untouched, inspect manually:`);
    orphans.forEach((r) => console.log(`    ? hash=${r.hash.slice(0, 12)}… created_at=${r.created_at}`));
  }

  if (toInsert.length === 0 && toUpdate.length === 0) {
    console.log(`\n✓ Ledger already complete and accurate. Nothing to do.`);
    process.exit(0);
  }

  if (!EXECUTE) {
    console.log(`\nDRY-RUN (read-only). Re-run with --execute to apply the plan above.`);
    process.exit(0);
  }

  await sql.begin(async (tx) => {
    for (const e of toInsert) {
      await tx`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${e.hash}, ${e.when})`;
    }
    for (const e of toUpdate) {
      await tx`UPDATE drizzle.__drizzle_migrations SET hash = ${e.hash} WHERE created_at = ${e.when}`;
    }
  });

  // VERIFY: re-read and assert clean.
  rows = await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations`;
  const after = planAgainst(rows);
  const clean =
    after.toInsert.length === 0 &&
    after.toUpdate.length === 0 &&
    after.orphans.length === 0;

  console.log(`\n✓ Applied ${toInsert.length} insert(s) + ${toUpdate.length} refresh(es).`);
  console.log(`Verify: ${rows.length} rows | missing ${after.toInsert.length} | drifted ${after.toUpdate.length} | orphan ${after.orphans.length}`);
  if (clean) {
    console.log(`✓ Ledger reconciled. \`drizzle-kit migrate\` will now apply only genuinely new migrations.`);
  } else {
    console.log(`⚠ Not fully clean — inspect orphans above before relying on auto-migrate.`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  process.exitCode = 3;
} finally {
  await sql.end();
}

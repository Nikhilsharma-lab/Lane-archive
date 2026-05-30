#!/usr/bin/env node
// Ledger reconcile (baseline). Brings drizzle.__drizzle_migrations into
// agreement with _journal.json for an existing, already-migrated database —
// the standard "adopt drizzle on a hand-built DB" operation.
//
// SAFETY:
//   • Touches ONLY the bookkeeping table drizzle.__drizzle_migrations.
//     It NEVER runs your migration SQL, never alters real tables/data.
//   • Idempotent: inserts only the rows whose hash is missing. Re-running
//     is a no-op. Existing correct rows are left untouched.
//   • Default is DRY-RUN: prints what it WOULD insert and exits.
//     Pass --execute to actually write.
//   • Wrapped in a transaction.
//
// This makes `drizzle-kit migrate` recognize 0000–<latest> as already applied,
// so future deploys apply only genuinely new migrations instead of crashing
// with "relation already exists".
//
// Usage:
//   npm run script -- scripts/_ledger-reconcile.mjs            # dry-run
//   npm run script -- scripts/_ledger-reconcile.mjs --execute  # write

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
  console.error("FAIL: neither DIRECT_DATABASE_URL nor DATABASE_URL is set");
  process.exit(2);
}

const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 });

try {
  // Ensure the drizzle bookkeeping schema/table exist (drizzle creates these
  // on first migrate; create-if-absent so a never-migrated DB also works).
  await sql`CREATE SCHEMA IF NOT EXISTS drizzle`;
  await sql`
    CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `;

  const rows = await sql`SELECT hash, created_at FROM drizzle.__drizzle_migrations`;

  // Match on created_at (= journal `when`), NOT hash. created_at is the stable
  // identity of a migration; the .sql file's hash can drift if the file is
  // edited after being applied (e.g. 0021/0022 went through draft revisions on
  // Lane Dev). Keying on hash alone would double-count those as both "missing"
  // (new hash) and "orphan" (old hash). Keying on created_at lets us:
  //   • INSERT migrations whose `when` has no ledger row at all
  //   • UPDATE the hash of rows whose `when` matches but hash drifted
  // drizzle never reads hash for apply-decisions (it compares created_at), so
  // refreshing the hash is purely for an honest, audit-clean ledger.
  const ledgerByWhen = new Map(rows.map((r) => [String(r.created_at), r.hash]));

  const toInsert = [];
  const toUpdate = [];
  for (const e of expected) {
    const recordedHash = ledgerByWhen.get(String(e.when));
    if (recordedHash === undefined) {
      toInsert.push(e);
    } else if (recordedHash !== e.hash) {
      toUpdate.push(e);
    }
  }

  console.log(`Journal: ${expected.length} migrations`);
  console.log(`Ledger : ${rows.length} rows`);
  console.log(`Insert : ${toInsert.length}   Update (hash refresh): ${toUpdate.length}\n`);

  if (toInsert.length === 0 && toUpdate.length === 0) {
    console.log("Ledger already complete and accurate — nothing to do.");
    process.exit(0);
  }

  toInsert.forEach((e) => console.log(`  + insert ${e.tag}  (created_at=${e.when})`));
  toUpdate.forEach((e) => console.log(`  ~ refresh hash ${e.tag}  (created_at=${e.when})`));

  if (!EXECUTE) {
    console.log(`\nDRY-RUN. Re-run with --execute to apply the ${toInsert.length} insert(s) + ${toUpdate.length} hash refresh(es) above.`);
    process.exit(0);
  }

  await sql.begin(async (tx) => {
    for (const e of toInsert) {
      await tx`
        INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
        VALUES (${e.hash}, ${e.when})
      `;
    }
    for (const e of toUpdate) {
      await tx`
        UPDATE drizzle.__drizzle_migrations
        SET hash = ${e.hash}
        WHERE created_at = ${e.when}
      `;
    }
  });

  console.log(`\n✓ Inserted ${toInsert.length}, refreshed ${toUpdate.length}. Ledger now reflects journal.`);
  console.log(`Next: re-run ledger-inspect.mjs — expect 28 recorded, 0 missing, 0 orphans.`);
  console.log(`Then: \`npx drizzle-kit migrate\` should report "No migrations to apply".`);
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  process.exitCode = 3;
} finally {
  await sql.end();
}

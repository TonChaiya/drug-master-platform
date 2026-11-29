import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const migrations = new URL("../src/db/migrations/", import.meta.url);
const baseline = new URL("../src/db/baseline/0022.sql", import.meta.url);
const journalHash = "417968a9f032763315240361dfe858dcce16869056c812ef529361b3f8069a5a";
const baselineHash = "b2df37bebbfcc4aac6e0e345e764220e7c94396b46e0ee7b55277b672487d160";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export function isLocalBootstrapDatabase(name) {
  return /^drug_master_platform_(?:architecture_dev|stage07_[a-z0-9_]{1,32})$/.test(name);
}

export async function bootstrapEmptyDatabase(connection, database) {
  const [[target]] = await connection.query(`
    SELECT DATABASE() AS db, VERSION() AS version, DEFAULT_COLLATION_NAME AS collation
    FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()
  `);
  if (!isLocalBootstrapDatabase(database) || target?.db !== database ||
      !/^8\.4\.\d+$/.test(target.version) || target.collation !== "utf8mb4_unicode_ci") {
    throw new Error("BOOTSTRAP_TARGET_REJECTED");
  }

  const filenames = (await readdir(migrations))
    .filter((name) => /^00(?:0[1-9]|1\d|2[0-2])_.+\.sql$/.test(name)).sort();
  const files = await Promise.all(filenames.map(async (filename) =>
    [filename, await readFile(new URL(filename, migrations), "utf8")]
  ));
  const canonical = files.map(([filename, content]) =>
    [filename, sha256(content.replaceAll("\r\n", "\n"))]);
  const sql = (await readFile(baseline, "utf8")).replaceAll("\r\n", "\n");
  if (canonical.length !== 22 || sha256(JSON.stringify(canonical)) !== journalHash ||
      sha256(sql) !== baselineHash) {
    throw new Error("BOOTSTRAP_EVIDENCE_MISMATCH");
  }

  const lock = `dmp:baseline:${sha256(database).slice(0, 48)}`;
  const [[{ acquired }]] = await connection.execute("SELECT GET_LOCK(?, 0) AS acquired", [lock]);
  if (acquired !== 1) throw new Error("BOOTSTRAP_ALREADY_RUNNING");
  try {
    const [[{ occupied }]] = await connection.query(`
      SELECT EXISTS(SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE())
        OR EXISTS(SELECT 1 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE())
        OR EXISTS(SELECT 1 FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()) AS occupied
    `);
    if (occupied) throw new Error("BOOTSTRAP_NONEMPTY");

    await connection.query(sql);
    const [[{ emptyPointer }]] = await connection.query(`
      SELECT COUNT(*) AS emptyPointer FROM tmt_active_dataset
      WHERE singleton_id = 1 AND generation = 0 AND dataset_id IS NULL
    `);
    if (emptyPointer !== 1) throw new Error("BOOTSTRAP_POINTER_INVALID");
    // Match the upgrade runner's exact checkout hashes, including Windows line endings.
    const journal = files.map(([filename, content]) => [filename, sha256(content)]);
    await connection.query("INSERT INTO schema_migrations (filename, content_hash) VALUES ?", [journal]);
    return journal.length;
  } finally {
    await connection.execute("SELECT RELEASE_LOCK(?)", [lock]);
  }
}

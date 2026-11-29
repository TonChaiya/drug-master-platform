import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { test } from "vitest";
import { splitMigrationStatements } from "@/db/migration-0018-guard";
import { assertTmtTransactionBudget, canonicalTmtManifest } from "@/modules/tmt/atomic-dataset";
import { acceptTmtCandidate, processTmtCandidateDelivery, readCandidateOperations } from "@/modules/tmt/candidate-jobs";
import { applyAtomicTmtDelta } from "@/modules/tmt/atomic-publication";
import { activateTmtDataset, tmtTransaction } from "@/modules/tmt/candidate-lifecycle";
import { withTmtReadSnapshot } from "@/modules/tmt/canonical-repository";
import type { TmtSyncSource } from "@/modules/tmt/sync";

const pipe = process.env.TMT_ATOMIC_TEST_PIPE;
const fixture = process.env.TMT_ATOMIC_TEST_DATADIR;
const database = "drug_master_platform_architecture_dev";

test("rejects oversized byte and mutation envelopes independently", () => {
  assert.doesNotThrow(() => assertTmtTransactionBudget(32 * 1024 * 1024, 100_000));
  assert.throws(() => assertTmtTransactionBudget(32 * 1024 * 1024 + 1, 100), /TMT_TRANSACTION_BUDGET_FULL_REQUIRED/);
  assert.throws(() => assertTmtTransactionBudget(1, 100_001), /TMT_TRANSACTION_BUDGET_FULL_REQUIRED/);
});

test.skipIf(!pipe || !fixture)("isolated MySQL 0022: Full, sparse replay, read consistency, publication and rollback", async () => {
  assert.match(pipe!, /^dm_stage03_[a-f0-9]{32}$/);
  const path = await realpath(fixture!);
  const temp = await realpath(tmpdir());
  assert.ok(path.toLowerCase().startsWith((temp + sep + "dm-stage03-").toLowerCase()));
  const settings = { socketPath: "\\\\.\\pipe\\" + pipe, user: "root", timezone: "Z", supportBigNumbers: true, bigNumberStrings: true };
  const server = await mysql.createConnection(settings);
  const savedEnv = { atomic: process.env.TMT_ATOMIC_PUBLICATION_ENABLED, independent: process.env.TMT_INDEPENDENT_DATASET_ENABLED };
  let pool: ReturnType<typeof mysql.createPool> | undefined;
  let owned = false;
  try {
    const [[identity]] = await server.query<RowDataPacket[]>("SELECT @@datadir AS datadir,@@skip_networking AS isolated,VERSION() AS version");
    assert.equal((await realpath(String(identity.datadir))).toLowerCase(), path.toLowerCase());
    assert.equal(Number(identity.isolated), 1);
    assert.match(String(identity.version), /^8\.4\.3\b/);
    owned = true;
    await server.query("CREATE DATABASE " + database + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    const sql = pool = mysql.createPool({ ...settings, database, connectionLimit: 4 });
    const folder = join(process.cwd(), "src/db/migrations");
    const files = (await readdir(folder)).filter((name) => /^00(?:0[1-9]|1[0-9]|2[0-2])_.+\.sql$/.test(name)).sort();
    assert.equal(files.length, 22);
    assert.equal(files.at(-1), "0022_tmt_atomic_publication.sql");
    await sql.query("CREATE TABLE schema_migrations (filename VARCHAR(255) PRIMARY KEY,content_hash CHAR(64) NOT NULL)");
    for (const file of files) {
      const source = await readFile(join(folder, file), "utf8");
      for (const statement of splitMigrationStatements(source)) await sql.query(statement);
      await sql.execute("INSERT INTO schema_migrations VALUES (?,?)", [file, createHash("sha256").update(source).digest("hex")]);
    }
    process.env.TMT_ATOMIC_PUBLICATION_ENABLED = "1";
    process.env.TMT_INDEPENDENT_DATASET_ENABLED = "1";
    const actor = randomUUID(), legacy = randomUUID(), full = randomUUID(), delta = randomUUID();
    const version = "20261128", firstDate = "2013-01-01", nextDate = "2013-01-02", dummyHash = "a".repeat(64);
    await sql.execute("INSERT INTO users (id,username,username_normalized,full_name,position_name,password_hash,role,status) VALUES (?,'atomic-fixture','atomic-fixture','fixture','fixture','no-login','admin','active')", [actor]);
    await sql.execute("INSERT INTO standard_datasets (id,source,state,source_version,content_hash) VALUES (?,'TMT','validated',?,?)", [legacy, version, dummyHash]);
    await sql.execute("INSERT INTO tmt_candidate_acceptances (dataset_id,manifest_hash,assurance,coverage_through,accepted_by) VALUES (?,?,'validated_unverified',?,?)", [legacy, dummyHash, firstDate, actor]);
    await sql.execute("UPDATE tmt_active_dataset SET dataset_id=?,generation=1 WHERE singleton_id=1", [legacy]);
    const tpu = "9000001";
    let incremental = false;
    const source = {
      version: async () => version,
      fetch: async (endpoint: string) => {
        const day = incremental ? nextDate : firstDate;
        const fixtureRows: Record<string, unknown[]> = {
          gpu: [{ gpuid: "764169", fsn: "gpu", changeDate: firstDate }],
          tpu: [{ tpuid: tpu, fsn: incremental ? "updated" : "initial", manufacturer: "fixture", changeDate: day }],
          concept: [{ tmtid: "764169", fsn: "gpu", levelName: "gpu", changeDate: firstDate }, { tmtid: tpu, fsn: "initial", levelName: "tpu", changeDate: firstDate }],
          relationship: [{ concept1: "764169", concept2: tpu, levelName1: "gpu", levelName2: "tpu", changeDate: firstDate }],
          mastertmt: [{ tpucode: tpu, fsn: "product", status: 0, activeingredient: null, strength: null, dosageform: null, contvalue: null, contunit: null, dispunit: null, tradename: null, manufacturer: null }],
          regno: [{ tpuid: tpu, fsn: "a", regno: "1A 50/56", changeDate: firstDate }, { tpuid: tpu, fsn: "a", regno: "1a 50/56", changeDate: firstDate }],
          imagelist: [{ tpuid: tpu, fsn: "a", changeDate: firstDate }, { tpuid: tpu, fsn: incremental ? "b" : "a", changeDate: day }],
        };
        return fixtureRows[endpoint] ?? [];
      },
    } as unknown as TmtSyncSource;
    const dispatch = async () => {};
    const advance = async (id: string) => {
      for (let count = 0; count < 50; count += 1) {
        if (await processTmtCandidateDelivery(sql, id, source, dispatch) === "complete") return;
      }
      assert.fail("Fixture did not finish");
    };
    const now = (day: string) => new Date(day + "T04:00:00Z");
    await assert.rejects(acceptTmtCandidate(sql, { id: delta, actor, mode: "incremental" }, source, dispatch, now(firstDate)), /TMT_CANONICAL_FULL_REQUIRED/);
    await acceptTmtCandidate(sql, { id: full, actor, mode: "full" }, source, dispatch, now(firstDate));
    await advance(full);
    assert.equal((await readCandidateOperations(sql)).jobs.find((job) => job.id === full)?.status, "validated");
    await activateTmtDataset(sql, { actor, datasetId: full, generation: 1, action: "promote", observedVersion: version });
    incremental = true;
    await acceptTmtCandidate(sql, { id: delta, actor, mode: "incremental" }, source, dispatch, now(nextDate));
    await assert.rejects(processTmtCandidateDelivery(sql, delta, source, async () => { throw new Error("dispatch interrupted"); }), /dispatch interrupted/);
    await advance(delta);
    const status = (await readCandidateOperations(sql)).jobs.find((job) => job.id === delta);
    assert.equal(status?.errorCode, null);
    assert.equal(status.status, "validated");
    assert.equal(status.manifestTotal, 15);
    assert.equal(status.written, 2);
    const [[regno]] = await sql.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM tmt_dataset_raw_regno WHERE dataset_id=?", [full]);
    assert.equal(Number(regno.total), 2);
    const readName = async (connection: Pick<typeof sql, "execute">, rootId: string) => {
      const [[row]] = await connection.execute<RowDataPacket[]>("SELECT fsn FROM tmt_dataset_tpu WHERE dataset_id=? AND tpuid=?", [rootId, tpu]);
      return row.fsn;
    };
    await assert.rejects(activateTmtDataset(sql, { actor, datasetId: delta, generation: 1, action: "promote", observedVersion: version }), /TMT_ACTIVE_DATASET_CHANGED/);
    await sql.execute("UPDATE tmt_dataset_tpu SET fsn='tampered' WHERE dataset_id=?", [delta]);
    await assert.rejects(activateTmtDataset(sql, { actor, datasetId: delta, generation: 2, action: "promote", observedVersion: version }), /TMT_CANDIDATE_SEAL_MISMATCH/);
    await sql.execute("UPDATE tmt_dataset_tpu SET fsn='updated' WHERE dataset_id=?", [delta]);
    await withTmtReadSnapshot(sql, async (connection, pinned) => {
      assert.equal(pinned.datasetId, full);
      assert.equal(await readName(connection, pinned.rootId), "initial");
      await activateTmtDataset(sql, { actor, datasetId: delta, generation: 2, action: "promote", observedVersion: version });
      assert.equal(await readName(connection, pinned.rootId), "initial");
    });
    await withTmtReadSnapshot(sql, async (connection, pinned) => {
      assert.equal(pinned.datasetId, delta);
      assert.equal(pinned.rootId, full);
      assert.equal(await readName(connection, pinned.rootId), "updated");
    });
    const reverted = await activateTmtDataset(sql, { actor, datasetId: full, generation: 3, action: "rollback" });
    assert.equal(reverted.generation, 4);
    assert.equal(await readName(sql, full), "initial");
    const [[images]] = await sql.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM tmt_dataset_imagelist WHERE dataset_id=?", [full]);
    assert.equal(Number(images.total), 1);
    const oversized = randomUUID();
    await sql.execute("INSERT INTO standard_datasets (id,source,state,source_version) VALUES (?,'TMT','writing',?)", [oversized, version]);
    const payload = "a".repeat(50_000);
    for (let i = 0; i < 150; i += 25) {
      await sql.query("INSERT INTO tmt_dataset_imagelist (dataset_id,tpuid,change_date,fsn_hash,fsn,source_version,synced_at) VALUES ?",
        [Array.from({ length: 25 }, (_, index) => [oversized, i + index + 1, nextDate, "b".repeat(64), payload, version, now(nextDate)])]);
    }
    const oversizedSeal = await canonicalTmtManifest(sql, oversized);
    await assert.rejects(tmtTransaction(sql, (tx) => applyAtomicTmtDelta(tx, full, oversized, oversizedSeal)), /TMT_TRANSACTION_BUDGET_FULL_REQUIRED/);
    await withTmtReadSnapshot(sql, async (connection, pinned) => {
      assert.equal(pinned.generation, 4);
      assert.equal(await readName(connection, pinned.rootId), "initial");
      const [[count]] = await connection.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM tmt_dataset_imagelist WHERE dataset_id=?", [full]);
      assert.equal(Number(count.total), 1);
    });
  } finally {
    if (savedEnv.atomic === undefined) delete process.env.TMT_ATOMIC_PUBLICATION_ENABLED;
    else process.env.TMT_ATOMIC_PUBLICATION_ENABLED = savedEnv.atomic;
    if (savedEnv.independent === undefined) delete process.env.TMT_INDEPENDENT_DATASET_ENABLED;
    else process.env.TMT_INDEPENDENT_DATASET_ENABLED = savedEnv.independent;
    await pool?.end();
    if (owned) await server.query("SHUTDOWN");
    await server.end();
  }
}, 90_000);

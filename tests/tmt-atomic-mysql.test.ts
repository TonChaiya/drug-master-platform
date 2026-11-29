import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { test, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import * as schema from "@/db/schema";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { searchTmt } from "@/modules/tmt/search";
import { getTmtConceptDetail } from "@/modules/tmt/detail";
import { readStandardDatasetCounts } from "@/modules/standards/versioned-read";
import { facilityOverview } from "@/modules/facilities/queries";
import { facilitySummaries } from "@/modules/admin/queries";
import { readTmtOperations } from "@/modules/tmt/operations";
import { reconcileFromLatestCatalogV2 } from "@/modules/mappings/reconcile-v2";
import { saveV2Mapping } from "@/modules/mappings/v2-service";
import { mappingWorklistV2 } from "@/modules/mappings/v2-worklist";
import { createExport, createExportPreview } from "@/modules/exports/service";
import { splitMigrationStatements } from "@/db/migration-0018-guard";
import { assertTmtTransactionBudget, canonicalTmtManifest } from "@/modules/tmt/atomic-dataset";
import { acceptTmtCandidate, processTmtCandidateDelivery, readCandidateOperations, resumeTmtCandidate } from "@/modules/tmt/candidate-jobs";
import { applyAtomicTmtDelta } from "@/modules/tmt/atomic-publication";
import { activateTmtDataset, tmtTransaction } from "@/modules/tmt/candidate-lifecycle";
import { withTmtReadSnapshot } from "@/modules/tmt/canonical-repository";
import type { TmtSyncSource } from "@/modules/tmt/sync";

const pipe = process.env.TMT_ATOMIC_TEST_PIPE;
const fixture = process.env.TMT_ATOMIC_TEST_DATADIR;
const laragon = process.env.TMT_ARCHITECTURE_LOCAL_FIXTURE === "1";
const database = "drug_master_platform_architecture_dev";

test("rejects oversized byte and mutation envelopes independently", () => {
  assert.doesNotThrow(() => assertTmtTransactionBudget(32 * 1024 * 1024, 100_000));
  assert.throws(() => assertTmtTransactionBudget(32 * 1024 * 1024 + 1, 100), /TMT_TRANSACTION_BUDGET_FULL_REQUIRED/);
  assert.throws(() => assertTmtTransactionBudget(1, 100_001), /TMT_TRANSACTION_BUDGET_FULL_REQUIRED/);
});

test.skipIf(!laragon && (!pipe || !fixture))("isolated MySQL 0022: canonical consumers share the published root and generation", async () => {
  const path = laragon ? undefined : await realpath(fixture!);
  if (path) {
    assert.match(pipe!, /^dm_stage03_[a-f0-9]{32}$/);
    const temp = await realpath(tmpdir());
    assert.ok(path.toLowerCase().startsWith((temp + sep + "dm-stage03-").toLowerCase()));
  }
  const settings = {
    ...(laragon ? { host: "127.0.0.1", port: 3306, database } : { socketPath: "\\\\.\\pipe\\" + pipe }),
    user: "root", timezone: "Z", supportBigNumbers: true, bigNumberStrings: true,
  };
  const previousApp = { pool: globalThis.appDbPool, db: globalThis.appDb };
  const server = await mysql.createConnection(settings);
  const savedEnv = { atomic: process.env.TMT_ATOMIC_PUBLICATION_ENABLED, independent: process.env.TMT_INDEPENDENT_DATASET_ENABLED };
  let pool: ReturnType<typeof mysql.createPool> | undefined;
  let owned = false;
  try {
    const [[identity]] = await server.query<RowDataPacket[]>(
      "SELECT @@datadir AS datadir,@@skip_networking AS isolated,@@port AS port,DATABASE() AS db,VERSION() AS version",
    );
    assert.match(String(identity.version), /^8\.4\.3\b/);
    let initialized = false;
    if (laragon) {
      assert.equal(Number(identity.port), 3306);
      assert.equal(identity.db, database);
      const [tables] = await server.query<RowDataPacket[]>("SHOW TABLES");
      if (tables.length) {
        const [[fixtureOwner]] = await server.query<RowDataPacket[]>(
          "SELECT COUNT(*) AS total FROM users WHERE username='atomic-fixture' AND password_hash='no-login' AND (SELECT COUNT(*) FROM users)=1",
        );
        assert.equal(Number(fixtureOwner.total), 1, "only reuse this test's synthetic architecture schema");
        initialized = true;
      }
    } else {
      assert.equal((await realpath(String(identity.datadir))).toLowerCase(), path!.toLowerCase());
      assert.equal(Number(identity.isolated), 1);
      owned = true;
      await server.query("CREATE DATABASE " + database + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    }
    const sql = pool = mysql.createPool({ ...settings, database, connectionLimit: 12 });
    globalThis.appDbPool = sql;
    const databaseClient = globalThis.appDb = drizzle(sql, { schema, mode: "default" });
    vi.stubEnv("TMT_V2_CATALOG_ENABLED", "1");
    vi.stubEnv("TMT_V2_EXPORT_ENABLED", "1");
    const folder = join(process.cwd(), "src/db/migrations");
    const files = (await readdir(folder)).filter((name) => /^00(?:0[1-9]|1[0-9]|2[0-2])_.+\.sql$/.test(name)).sort();
    assert.equal(files.length, 22);
    assert.equal(files.at(-1), "0022_tmt_atomic_publication.sql");
    if (!initialized) await sql.query("CREATE TABLE schema_migrations (filename VARCHAR(255) PRIMARY KEY,content_hash CHAR(64) NOT NULL)");
    for (const file of files) {
      const source = await readFile(join(folder, file), "utf8");
      const hash = createHash("sha256").update(source).digest("hex");
      if (initialized) {
        const [[record]] = await sql.execute<RowDataPacket[]>("SELECT content_hash FROM schema_migrations WHERE filename=?", [file]);
        assert.equal(record?.content_hash, hash);
      } else {
        for (const statement of splitMigrationStatements(source)) await sql.query(statement);
        await sql.execute("INSERT INTO schema_migrations VALUES (?,?)", [file, hash]);
      }
    }
    process.env.TMT_ATOMIC_PUBLICATION_ENABLED = "1";
    process.env.TMT_INDEPENDENT_DATASET_ENABLED = "1";
    const legacy = randomUUID(), full = randomUUID(), delta = randomUUID();
    const [[head]] = await sql.query<RowDataPacket[]>("SELECT generation FROM tmt_active_dataset WHERE singleton_id=1");
    const generation = Number(head.generation) + 1;
    const actor = initialized
      ? String((await sql.query<RowDataPacket[]>("SELECT id FROM users WHERE username='atomic-fixture'"))[0][0].id) : randomUUID();
    const version = "20261128", firstDate = "2013-01-01", nextDate = "2013-01-02", dummyHash = "a".repeat(64);
    if (!initialized) await sql.execute("INSERT INTO users (id,username,username_normalized,full_name,position_name,password_hash,role,status) VALUES (?,'atomic-fixture','atomic-fixture','fixture','fixture','no-login','admin','active')", [actor]);
    await sql.execute("INSERT INTO standard_datasets (id,source,state,source_version,content_hash) VALUES (?,'TMT','validated',?,?)", [legacy, version, dummyHash]);
    await sql.execute("INSERT INTO tmt_candidate_acceptances (dataset_id,manifest_hash,assurance,coverage_through,accepted_by) VALUES (?,?,'validated_unverified',?,?)", [legacy, dummyHash, firstDate, actor]);
    await sql.execute("UPDATE tmt_active_dataset SET dataset_id=?,generation=? WHERE singleton_id=1", [legacy, generation]);
    const tpu = String(9_000_000 + generation);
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
    await activateTmtDataset(sql, { actor, datasetId: full, generation, action: "promote", observedVersion: version });
    const facilityId = randomUUID(), otherFacility = randomUUID(), tmtDrug = randomUUID(), ttmtDrug = randomUUID(), gpuDrug = randomUUID(), catalogDrug = randomUUID();
    await databaseClient.insert(schema.facilities).values([
      { id: facilityId, facilityCode: `S${String(generation * 2).padStart(4, "0")}`, facilityName: "Stage 04" },
      { id: otherFacility, facilityCode: `S${String(generation * 2 + 1).padStart(4, "0")}`, facilityName: "Other test facility" },
    ]);
    await databaseClient.insert(schema.sourceDrugs).values([
      { id: tmtDrug, facilityId, drugcode: "TMT", drugtype: "01", lastSeenSyncId: randomUUID() },
      { id: ttmtDrug, facilityId, drugcode: "TTMT", drugtype: "10", lastSeenSyncId: randomUUID() },
      { id: gpuDrug, facilityId, drugcode: "GPU", drugtype: "01", lastSeenSyncId: randomUUID() },
      { id: catalogDrug, facilityId, drugcode: "CATALOG", drugtype: "01", lastSeenSyncId: randomUUID() },
    ]);
    const [[beforeTtmt]] = await sql.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM ttmt_products");
    const ttmtImport = randomUUID(), catalog = randomUUID();
    await databaseClient.insert(schema.ttmtImports).values({
      id: ttmtImport, version: `fixture-${generation}`, filename: "fixture.xls", contentHash: createHash("sha256").update(ttmtImport).digest("hex"), rowCount: 1,
      status: "succeeded", importedBy: actor, startedAt: now(firstDate), completedAt: now(firstDate),
    });
    await databaseClient.insert(schema.ttmtProducts).values({
      ttmtcode: tpu, fsn: "independent TTMT", status: "active", sourceVersion: "fixture", sourceImportId: ttmtImport,
    });
    await databaseClient.insert(schema.drugCatalogImports).values({
      id: catalog, facilityId, filename: "catalog.xls", contentHash: createHash("sha256").update(catalog).digest("hex"), rowCount: 3, importedBy: actor,
    });
    await databaseClient.insert(schema.drugCatalogRows).values([
      { id: randomUUID(), importId: catalog, facilityId, sourceRowNumber: 2, hospdrugcode: "TMT", productcat: "1", tmtid: tpu },
      { id: randomUUID(), importId: catalog, facilityId, sourceRowNumber: 3, hospdrugcode: "GPU", productcat: "1", tmtid: "764169" },
      { id: randomUUID(), importId: catalog, facilityId, sourceRowNumber: 4, hospdrugcode: "CATALOG", productcat: "1", tmtid: tpu },
    ]);
    const initialGeneration = `tmt:${generation + 1}:${full}`;
    const mapping = { facilityId, userId: actor, sourceDrugId: tmtDrug, standardSource: "TMT", standardCode: tpu, standardLevel: "tpu" } as const;
    await assert.rejects(saveV2Mapping(mapping), { code: "STANDARD_DATASET_CHANGED" });
    await saveV2Mapping({ ...mapping, expectedGeneration: initialGeneration });
    await saveV2Mapping({ facilityId, userId: actor, sourceDrugId: ttmtDrug, standardSource: "TTMT", standardCode: tpu, standardLevel: "product" });
    const reconciled = await reconcileFromLatestCatalogV2(facilityId, actor);
    assert.equal(reconciled.created, 1, "only the direct TPU catalog row maps automatically");
    assert.equal(reconciled.skippedNoStandard, 1, "never traverse GPU for automatic Mapping");
    const [[manual]] = await sql.execute<RowDataPacket[]>("SELECT source,standard_code FROM drug_mappings WHERE facility_id=? AND source_drug_id=?", [facilityId, tmtDrug]);
    assert.equal(manual.source, "manual");
    assert.equal(manual.standard_code, tpu);
    const oldPreview = await createExportPreview(facilityId, "all-mapped");
    assert.deepEqual(oldPreview.candidates.map((row) => row.standardSource).sort(), ["TMT", "TMT", "TTMT"]);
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
    await assert.rejects(activateTmtDataset(sql, { actor, datasetId: delta, generation, action: "promote", observedVersion: version }), /TMT_ACTIVE_DATASET_CHANGED/);
    await sql.execute("UPDATE tmt_dataset_tpu SET fsn='tampered' WHERE dataset_id=?", [delta]);
    await assert.rejects(activateTmtDataset(sql, { actor, datasetId: delta, generation: generation + 1, action: "promote", observedVersion: version }), /TMT_CANDIDATE_SEAL_MISMATCH/);
    await sql.execute("UPDATE tmt_dataset_tpu SET fsn='updated' WHERE dataset_id=?", [delta]);
    await withTmtReadSnapshot(sql, async (connection, pinned) => {
      assert.equal(pinned.datasetId, full);
      assert.equal(await readName(connection, pinned.rootId), "initial");
      await activateTmtDataset(sql, { actor, datasetId: delta, generation: generation + 1, action: "promote", observedVersion: version });
      assert.equal(await readName(connection, pinned.rootId), "initial");
    });
    await withTmtReadSnapshot(sql, async (connection, pinned) => {
      assert.equal(pinned.datasetId, delta);
      assert.equal(pinned.rootId, full);
      assert.equal(await readName(connection, pinned.rootId), "updated");
    });
    await withTmtConsumerRead(async ({ release, readiness }, snapshotDb, executor) => {
      assert.equal(readiness.ready, true);
      assert.equal(release?.tmtDatasetId, full, "the logical delta ID is not a content scope");
      assert.equal(release?.releaseId, `tmt:${generation + 2}:${delta}`);
      assert.equal(release?.tmtStorage, "canonical");
      const [rows, detail, counts, worklist, admin] = await Promise.all([
        searchTmt(executor, { tmtId: tpu, registration: "1A 50" }, release),
        getTmtConceptDetail(executor, "764169", { graphDepth: 1 }, release),
        readStandardDatasetCounts(executor, release),
        mappingWorklistV2({ facilityId, status: "all", dataset: release }, snapshotDb),
        readTmtOperations(snapshotDb, executor),
      ]);
      assert.equal(rows[0]?.endpointFsn, "updated");
      assert.equal(rows[0]?.mappingEligible, true);
      assert.equal(detail?.relatedTpu[0]?.tmtId, tpu);
      assert.deepEqual(counts, { tmtTotal: 1, ttmtTotal: Number(beforeTtmt.total) + 1 });
      assert.equal(worklist.rows.find((row) => row.drugcode === "TMT")?.standardEligible, true);
      assert.equal(admin.candidateOperations?.materializedRoot, full);
      assert.equal(admin.candidateOperations?.rollbackTarget, full);
    });
    await assert.rejects(saveV2Mapping({ ...mapping, expectedGeneration: initialGeneration }), { code: "STANDARD_DATASET_CHANGED" });
    await assert.rejects(createExport({
      facilityId, facilityCode: `S${String(generation * 2).padStart(4, "0")}`, userId: actor, selection: "all-mapped", previewToken: oldPreview.previewToken,
    }), { code: "EXPORT_PREVIEW_STALE" });
    const overview = await facilityOverview(facilityId);
    const rollup = (await facilitySummaries()).find((row) => row.facilityId === facilityId);
    const fresh = await createExportPreview(facilityId, "all-mapped");
    assert.equal(overview.sourceTotal, 4);
    assert.equal(overview.sourceTotal, overview.mappedTotal + overview.pendingTotal + overview.needsReviewTotal);
    assert.equal(overview.exportReadyTotal, fresh.candidates.length);
    assert.equal(rollup?.exportReadyTotal, overview.exportReadyTotal);
    assert.equal((await mappingWorklistV2({ facilityId: otherFacility })).total, 0);
    assert.deepEqual(fresh.candidates.map((row) => row.standardSource).sort(), ["TMT", "TMT", "TTMT"]);
    assert.deepEqual((await createExportPreview(facilityId, "manual-changes")).candidates.map((row) => row.standardSource).sort(),
      fresh.candidates.map((row) => row.standardSource).sort());
    const [[checkpoints]] = await sql.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM mapping_export_checkpoints WHERE facility_id=?", [facilityId]);
    assert.equal(Number(checkpoints.total), 0, "preview and rejected stale download do not move checkpoints");
    const downloaded = await createExport({
      facilityId, facilityCode: "S0401", userId: actor, selection: "all-mapped", previewToken: fresh.previewToken,
    });
    assert.equal(downloaded.rowCount, 3);
    assert.equal((await createExportPreview(facilityId, "manual-changes")).candidates.length, 0);
    const replay = randomUUID();
    await acceptTmtCandidate(sql, { id: replay, actor, mode: "incremental" }, source, dispatch, now(nextDate));
    // Recover a continuation lost before its first delivery, without reseeding.
    await sql.execute("UPDATE tmt_candidate_jobs SET updated_at=UTC_TIMESTAMP()-INTERVAL 11 MINUTE WHERE dataset_id=?", [replay]);
    await resumeTmtCandidate(sql, replay, actor, source, dispatch);
    await advance(replay);
    const repeat = (await readCandidateOperations(sql)).jobs.find((job) => job.id === replay);
    assert.equal(repeat?.status, "validated");
    assert.equal(repeat?.completed, repeat?.total);
    assert.equal(repeat?.manifestCompleted, 15);
    assert.equal(repeat?.written, 0, "repeat against the published root must stage no unchanged rows");
    const [[staged]] = await sql.execute<RowDataPacket[]>(
      "SELECT (SELECT COUNT(*) FROM tmt_dataset_tpu WHERE dataset_id=?) + (SELECT COUNT(*) FROM tmt_dataset_imagelist WHERE dataset_id=?) AS total",
      [replay, replay],
    );
    assert.equal(Number(staged.total), 0);
    const reverted = await activateTmtDataset(sql, { actor, datasetId: full, generation: generation + 2, action: "rollback" });
    assert.equal(reverted.generation, generation + 3);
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
      assert.equal(pinned.generation, generation + 3);
      assert.equal(await readName(connection, pinned.rootId), "initial");
      const [[count]] = await connection.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM tmt_dataset_imagelist WHERE dataset_id=?", [full]);
      assert.equal(Number(count.total), 1);
    });
    const [[accepted]] = await sql.execute<RowDataPacket[]>("SELECT manifest_hash FROM tmt_candidate_acceptances WHERE dataset_id=?", [full]);
    await sql.execute("UPDATE tmt_candidate_acceptances SET manifest_hash=? WHERE dataset_id=?", ["f".repeat(64), full]);
    try {
      await withTmtConsumerRead(async ({ release, readiness }, _database, executor) => {
        assert.equal(readiness.ready, false);
        assert.equal(release, undefined);
        assert.equal((await readStandardDatasetCounts(executor, release, readiness.ready)).tmtTotal, 0);
      });
      const ttmtOnly = await mappingWorklistV2({ facilityId, drugType: "10", status: "mapped" });
      assert.equal(ttmtOnly.total, 1);
      assert.deepEqual((await createExportPreview(facilityId, "all-mapped")).candidates.map((row) => row.standardSource), ["TTMT"]);
    } finally {
      await sql.execute("UPDATE tmt_candidate_acceptances SET manifest_hash=? WHERE dataset_id=?", [accepted.manifest_hash, full]);
    }
  } finally {
    if (savedEnv.atomic === undefined) delete process.env.TMT_ATOMIC_PUBLICATION_ENABLED;
    else process.env.TMT_ATOMIC_PUBLICATION_ENABLED = savedEnv.atomic;
    if (savedEnv.independent === undefined) delete process.env.TMT_INDEPENDENT_DATASET_ENABLED;
    else process.env.TMT_INDEPENDENT_DATASET_ENABLED = savedEnv.independent;
    vi.unstubAllEnvs();
    globalThis.appDbPool = previousApp.pool;
    globalThis.appDb = previousApp.db;
    await pool?.end();
    if (owned) await server.query("SHUTDOWN");
    await server.end();
  }
}, 90_000);

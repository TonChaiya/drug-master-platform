import { randomUUID } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import { aggregateManifest, inspectLiveTmtDataset, inspectTmtDataset, latestRegNoConflictCount, versionedGpu764169Passed, versionedRegNoConflictDelta, versionedRegNoConflictDigest, versionedTmtInvariantIssues } from "@/modules/standards/dataset-release-mysql";
import type { DatasetManifest } from "@/modules/standards/dataset-release";
import { CANONICAL_TMT_TABLES, TMT_TABLES } from "@/modules/standards/tmt-dataset-tables";
import { candidateMatchesTmtPointer, isInitialTmtPointer, readTmtPointer, type TmtAssurance } from "./candidate-pointer";
import { readTmtV2Readiness } from "./readiness";
import { TMT_UNVERIFIED_REQUIRED_ENDPOINTS } from "./sync";
import { candidatePlanSchema } from "./candidate-plan";
import { partitionHistoricalWindows, TMT_HISTORY_START } from "./windows";

import { assertTmtRetention, canonicalTmtManifest, readCandidateLayout, readMaterializedRoot, tmtCandidateSeal } from "./atomic-dataset";
import { applyAtomicTmtDelta, revertAtomicTmtDelta } from "./atomic-publication";
import { tmtAtomicPublicationEnabled, tmtPreparationTarget } from "./feature";
import { archivedRegNoEvidence } from "./archived-regno-evidence";

export async function tmtTransaction<T>(pool: Pool, work: (tx: PoolConnection) => Promise<T>): Promise<T> {
  const tx = await pool.getConnection();
  try {
    await tx.beginTransaction();
    const result = await work(tx);
    await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally { tx.release(); }
}

export async function requireCandidateAdmin(tx: PoolConnection, actor: string) {
  const [rows] = await tx.execute<RowDataPacket[]>("SELECT id FROM users WHERE id=? AND role='admin' AND status='active' FOR UPDATE", [actor]);
  if (rows.length !== 1) throw new Error("TMT_ADMIN_REQUIRED");
}

export async function auditCandidate(tx: PoolConnection, actor: string, datasetId: string, action: string, evidence: object) {
  await tx.execute("INSERT INTO audit_logs (id,actor_user_id,action,entity_type,entity_id,after_json) VALUES (?,?,?,'standard_dataset',?,?)",
    [randomUUID(), actor, action, datasetId, JSON.stringify(evidence)]);
}

export async function readCandidateInvariantReport(db: Pick<PoolConnection, "query" | "execute">, id: string, baseId?: string) {
  const [structural, gpuPassed, regno] = await Promise.all([
    versionedTmtInvariantIssues(db, id),
    versionedGpu764169Passed(db, id),
    baseId ? versionedRegNoConflictDelta(db, baseId, id) : latestRegNoConflictCount(db, id),
  ]);
  const failures = structural.filter((issue) => issue.count !== 0);
  if (!gpuPassed) failures.push({ name: "gpu_764169_acceptance", count: 1 });
  if (typeof regno === "number") {
    if (regno) failures.push({ name: "latest_regno_conflicts", count: regno });
  } else {
    if (regno.added.length) failures.push({ name: "latest_regno_conflicts_added", count: regno.added.length });
    if (regno.modified.length) failures.push({ name: "latest_regno_conflicts_modified", count: regno.modified.length });
  }
  return { failures, regno };
}

export async function checkCandidateInvariants(tx: Pick<PoolConnection, "query" | "execute">, id: string, baseId?: string, archivedRegNoDigest?: string) {
  const report = await readCandidateInvariantReport(tx, id, baseId);
  const otherFailure = report.failures.some(({ name }) => name !== "latest_regno_conflicts");
  const matchesArchive = archivedRegNoDigest !== undefined && !baseId && !otherFailure
    && await versionedRegNoConflictDigest(tx, id) === archivedRegNoDigest;
  if (archivedRegNoDigest ? !matchesArchive : report.failures.length > 0) throw new Error("TMT_CANDIDATE_INVARIANTS_FAILED");
  return report;
}

async function verifyTmtManifest(tx: PoolConnection, id: string, expected: string, inspect: boolean, tables = TMT_TABLES) {
  const [rows] = await tx.execute<RowDataPacket[]>("SELECT table_name,row_count,content_hash FROM standard_dataset_manifests WHERE dataset_id=?", [id]);
  const stored: DatasetManifest[] = rows.map((row) => ({ tableName: String(row.table_name), rowCount: Number(row.row_count), contentHash: String(row.content_hash) }));
  if (stored.length !== tables.length || tables.some((table) => !stored.some((entry) => entry.tableName === table.targetTable))
    || aggregateManifest(stored) !== expected) throw new Error("TMT_CANDIDATE_MANIFEST_MISMATCH");
  if (inspect && (await inspectTmtDataset(tx, id)).contentHash !== expected) throw new Error("TMT_CANDIDATE_MANIFEST_MISMATCH");
}

/** The 0014 journal row is the same lock acquired by the live CLI writer. */
export async function lockTmtWriter(tx: PoolConnection) {
  const [rows] = await tx.query<RowDataPacket[]>("SELECT filename FROM schema_migrations WHERE filename='0014_tmt_data_model_v2.sql' FOR UPDATE");
  if (rows.length !== 1) throw new Error("TMT_WRITER_LOCK_MISSING");
}

export async function activateTmtDataset(pool: Pool, request: {
  actor: string; datasetId: string; generation: number; action: "bootstrap" | "promote" | "rollback";
  /** For promotion only, a fresh observation obtained from the verified upstream API. */
  observedVersion?: string;
}) {
  return tmtTransaction(pool, async (tx) => {
    await lockTmtWriter(tx);
    const pointer = await readTmtPointer(tx, true);
    if (pointer.generation !== request.generation || pointer.datasetId === request.datasetId) throw new Error("TMT_ACTIVE_DATASET_CHANGED");
    await requireCandidateAdmin(tx, request.actor);
    const [targetRows] = await tx.execute<RowDataPacket[]>(
      "SELECT source,state,source_version,content_hash,tmt_sync_run_id FROM standard_datasets WHERE id=? FOR UPDATE", [request.datasetId],
    );
    const target = targetRows[0];
    if (!target || target.source !== "TMT" || target.state !== "validated" || !/^[0-9a-f]{64}$/.test(target.content_hash)) throw new Error("TMT_CANDIDATE_NOT_VALIDATED");
    const [acceptedRows] = await tx.execute<RowDataPacket[]>(
      "SELECT manifest_hash,assurance FROM tmt_candidate_acceptances WHERE dataset_id=? FOR UPDATE", [request.datasetId],
    );
    const atomic = tmtAtomicPublicationEnabled();
    const layout = atomic ? await readCandidateLayout(tx, request.datasetId) : undefined;
    const root = atomic && pointer.datasetId ? await readMaterializedRoot(tx, pointer.datasetId, pointer.generation) : null;
    let publication: { root: string; undo: string | null; evidence: string; bytes: number; restored?: number } | undefined;
    let assurance: TmtAssurance;
    let coverageThrough: string | undefined;
    if (request.action === "rollback") {
      if (!pointer.datasetId || acceptedRows[0]?.manifest_hash !== target.content_hash) throw new Error("TMT_ROLLBACK_TARGET_NOT_ACCEPTED");
      if (root?.published) {
        const [[head]] = await tx.execute<RowDataPacket[]>("SELECT action,restored_generation FROM tmt_publications WHERE generation=?", [pointer.generation]);
        const [[prior]] = await tx.execute<RowDataPacket[]>("SELECT * FROM tmt_publications WHERE generation=?",
          [head.action === "rollback" ? head.restored_generation : pointer.generation]);
        if (!prior || prior.dataset_id !== pointer.datasetId || prior.previous_dataset_id !== request.datasetId || prior.root_id !== root.id) {
          throw new Error("TMT_ROLLBACK_PREDECESSOR_REQUIRED");
        }
        if (prior.action === "delta") {
          if (prior.root_id !== prior.previous_root_id || typeof prior.undo_dataset_id !== "string") throw new Error("TMT_ROLLBACK_EVIDENCE_INVALID");
          await revertAtomicTmtDelta(tx, root.id, pointer.datasetId, prior.undo_dataset_id, prior.evidence_hash);
        } else if (prior.action !== "full" || prior.undo_dataset_id !== null || await canonicalTmtManifest(tx, root.id) !== prior.evidence_hash) {
          throw new Error("TMT_ROLLBACK_EVIDENCE_INVALID");
        }
        const restored = await readMaterializedRoot(tx, request.datasetId, Number(prior.previous_generation));
        if (restored.id !== prior.previous_root_id) throw new Error("TMT_ROLLBACK_EVIDENCE_INVALID");
        const restoredHash = restored.canonical ? await canonicalTmtManifest(tx, restored.id) : (await inspectTmtDataset(tx, restored.id)).contentHash;
        if (restoredHash !== target.content_hash) throw new Error("TMT_ROLLBACK_MANIFEST_MISMATCH");
        publication = { root: restored.id, undo: null, evidence: prior.evidence_hash, bytes: 0, restored: Number(prior.previous_generation) };
      } else if (layout) throw new Error("TMT_ROLLBACK_PREDECESSOR_REQUIRED");
      assurance = acceptedRows[0].assurance;
      if (assurance !== "verified" && assurance !== "validated_unverified") throw new Error("TMT_POINTER_EVIDENCE_INVALID");
    } else if (request.action === "bootstrap") {
      if (pointer.datasetId || acceptedRows.length !== 0) throw new Error("TMT_BOOTSTRAP_ALREADY_COMPLETE");
      const old = await readTmtV2Readiness(tx);
      if (!old.ready || old.run.id !== target.tmt_sync_run_id || old.run.tmtVersion !== target.source_version) throw new Error("TMT_BOOTSTRAP_EVIDENCE_MISMATCH");
      const [windows] = await tx.execute<RowDataPacket[]>(
        `SELECT endpoint,DATE_FORMAT(window_begin,'%Y-%m-%d') AS begindate,DATE_FORMAT(window_end,'%Y-%m-%d') AS enddate
         FROM tmt_sync_checkpoints WHERE run_id=? AND status='succeeded' ORDER BY endpoint,window_begin,window_end`, [old.run.id],
      );
      coverageThrough = TMT_UNVERIFIED_REQUIRED_ENDPOINTS.map((endpoint) => {
        const actual = windows.filter((window) => window.endpoint === endpoint);
        const through = actual.at(-1)?.enddate;
        if (!through) throw new Error("TMT_BASE_COVERAGE_REQUIRED");
        const expected = partitionHistoricalWindows(TMT_HISTORY_START, through);
        if (actual.length !== expected.length || expected.some((window, index) =>
          actual[index].begindate !== window.begindate || actual[index].enddate !== window.enddate
        )) throw new Error("TMT_BASE_COVERAGE_REQUIRED");
        return String(through);
      }).sort()[0];
      if ((await inspectLiveTmtDataset(tx)).contentHash !== target.content_hash) throw new Error("TMT_BOOTSTRAP_LIVE_DATA_CHANGED");
      assurance = old.assurance;
    } else {
      const [jobs] = await tx.execute<RowDataPacket[]>("SELECT * FROM tmt_candidate_jobs WHERE dataset_id=? FOR UPDATE", [request.datasetId]);
      const job = jobs[0];
      const initial = atomic && tmtPreparationTarget() && isInitialTmtPointer(pointer) && job?.mode === "full";
      if ((!pointer.datasetId && !initial) || acceptedRows.length !== 0) throw new Error("TMT_PROMOTION_REQUIRED");
      if (!job || job.status !== "validated" || !candidateMatchesTmtPointer(pointer, {
        dataset_id: request.datasetId, base_dataset_id: job.base_dataset_id, base_generation: Number(job.base_generation), mode: job.mode,
      })
        || job.version !== target.source_version || request.observedVersion !== job.version) throw new Error("TMT_CANDIDATE_VERSION_OR_BASE_CHANGED");
      const plan = candidatePlanSchema.parse(typeof job.plan === "string" ? JSON.parse(job.plan) : job.plan);
      const archivedRegNo = atomic && layout?.kind === "full" ? archivedRegNoEvidence({
        dataset_id: request.datasetId, base_dataset_id: job.base_dataset_id, base_generation: job.base_generation,
        mode: job.mode, version: job.version,
      }) : undefined;
      coverageThrough = plan[0].window.enddate;
      for (const checkpoint of plan) if (checkpoint.window.enddate > coverageThrough) coverageThrough = checkpoint.window.enddate;
      if (atomic) {
        if ((!root && !initial) || !layout?.patchHash || !/^[0-9a-f]{64}$/.test(layout.patchHash) || layout.kind !== (job.mode === "full" ? "full" : "delta")
          || tmtCandidateSeal({
            dataset_id: request.datasetId, base_dataset_id: job.base_dataset_id, base_generation: job.base_generation,
            version: job.version, mode: job.mode, next_step: job.next_step, plan: job.plan, checkpoint_results: job.checkpoint_results,
          }, layout, target.content_hash, layout.patchHash, archivedRegNo) !== layout.sealHash) {
          throw new Error("TMT_CANDIDATE_SEAL_MISMATCH");
        }
        if (layout.kind === "full") {
          if (layout.patchHash !== target.content_hash || await canonicalTmtManifest(tx, request.datasetId) !== layout.patchHash) {
            throw new Error("TMT_CANDIDATE_SEAL_MISMATCH");
          }
          publication = { root: request.datasetId, undo: null, evidence: layout.patchHash, bytes: 0 };
        } else {
          if (!root?.canonical || layout.baseRootId !== root.id) throw new Error("TMT_CANDIDATE_VERSION_OR_BASE_CHANGED");
          const applied = await applyAtomicTmtDelta(tx, root.id, request.datasetId, layout.patchHash);
          if (await canonicalTmtManifest(tx, root.id) !== target.content_hash) throw new Error("TMT_CANDIDATE_MANIFEST_MISMATCH");
          await assertTmtRetention(tx, applied.bytes);
          publication = { root: root.id, ...applied };
        }
      }
      assurance = archivedRegNo || (job.mode === "incremental" && pointer.assurance === "validated_unverified") ? "validated_unverified" : "verified";
    }
    await verifyTmtManifest(tx, request.datasetId, target.content_hash, request.action === "bootstrap", layout ? CANONICAL_TMT_TABLES : TMT_TABLES);
    if (coverageThrough) await tx.execute(
      "INSERT INTO tmt_candidate_acceptances (dataset_id,manifest_hash,assurance,coverage_through,accepted_by) VALUES (?,?,?,?,?)",
      [request.datasetId, target.content_hash, assurance, coverageThrough, request.actor],
    );
    if (publication) {
      await tx.execute(
        `INSERT INTO tmt_publications (generation,previous_generation,restored_generation,dataset_id,root_id,previous_dataset_id,previous_root_id,
          undo_dataset_id,action,evidence_hash,retained_bytes,actor_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        // Generation zero has no prior dataset. Self IDs satisfy the existing non-null lineage columns.
        [pointer.generation + 1, pointer.generation, publication.restored ?? null, request.datasetId, publication.root, pointer.datasetId ?? request.datasetId,
          root?.id ?? request.datasetId, publication.undo, request.action === "rollback" ? "rollback" : layout!.kind, publication.evidence, publication.bytes, request.actor],
      );
    }
    const [updated] = await tx.execute<ResultSetHeader>(
      "UPDATE tmt_active_dataset SET dataset_id=?,generation=generation+1 WHERE singleton_id=1 AND generation=?",
      [request.datasetId, pointer.generation],
    );
    if (updated.affectedRows !== 1) throw new Error("TMT_ACTIVE_DATASET_CHANGED");
    await auditCandidate(tx, request.actor, request.datasetId, "tmt.dataset_" + request.action, {
      previousDatasetId: pointer.datasetId, generation: pointer.generation + 1, manifestHash: target.content_hash, assurance,
    });
    return { datasetId: request.datasetId, generation: pointer.generation + 1, assurance };
  });
}

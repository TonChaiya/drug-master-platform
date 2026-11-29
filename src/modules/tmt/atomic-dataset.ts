import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { aggregateManifest, inspectTmtDatasetTable, tableColumns } from "@/modules/standards/dataset-release-mysql";
import { CANONICAL_TMT_TABLES, TMT_TABLES, type DatasetTableDefinition } from "@/modules/standards/tmt-dataset-tables";

type Executor = Pick<PoolConnection, "query" | "execute">;
export type TmtCandidateLayout = { kind: "full" | "delta"; baseRootId: string | null; patchHash: string | null; sealHash: string | null };

export const TMT_TRANSACTION_LIMIT = { bytes: 32 * 1024 * 1024, keys: 100_000 };
const RETENTION_LIMIT = 2 * 1024 * 1024 * 1024;
export const tmtIdentifier = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error("TMT_INVALID_IDENTIFIER");
  return `\`${name}\``;
};

export async function readCandidateLayout(executor: Executor, id: string) {
  const [[row]] = await executor.execute<RowDataPacket[]>(
    "SELECT storage_kind,base_root_id,patch_hash,seal_hash FROM tmt_candidate_layouts WHERE dataset_id=?", [id],
  );
  if (!row) return undefined;
  if (row.storage_kind === "full" && row.base_root_id === null) return { kind: "full", baseRootId: null, patchHash: row.patch_hash, sealHash: row.seal_hash } satisfies TmtCandidateLayout;
  if (row.storage_kind === "delta" && typeof row.base_root_id === "string" && row.base_root_id !== id) {
    return { kind: "delta", baseRootId: row.base_root_id, patchHash: row.patch_hash, sealHash: row.seal_hash } satisfies TmtCandidateLayout;
  }
  throw new Error("TMT_CANDIDATE_LAYOUT_INVALID");
}

export function tmtCandidateSeal(job: {
  dataset_id: string; base_dataset_id: string; base_generation: number; version: string; mode: string;
  next_step: number; plan: unknown; checkpoint_results: unknown;
}, layout: TmtCandidateLayout, manifestHash: string, patchHash: string, archivedRegNo?: object) {
  const decode = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
  return createHash("sha256").update(JSON.stringify([
    job.dataset_id, job.base_dataset_id, Number(job.base_generation), job.version, job.mode, Number(job.next_step),
    decode(job.plan), decode(job.checkpoint_results), layout.kind, layout.baseRootId, manifestHash, patchHash,
    ...(archivedRegNo ? [archivedRegNo] : []),
  ])).digest("hex");
}

export async function readMaterializedRoot(executor: Pick<PoolConnection, "query">, datasetId: string, generation: number) {
  const [[row]] = await executor.query<RowDataPacket[]>(
    `SELECT p.dataset_id,p.root_id,l.storage_kind FROM tmt_publications p
     LEFT JOIN tmt_candidate_layouts l ON l.dataset_id=p.root_id WHERE p.generation=?`, [generation],
  );
  if (!row) {
    const [[layout]] = await executor.query<RowDataPacket[]>("SELECT dataset_id FROM tmt_candidate_layouts WHERE dataset_id=?", [datasetId]);
    if (layout) throw new Error("TMT_PUBLICATION_LINEAGE_INVALID");
    return { id: datasetId, canonical: false, published: false };
  }
  if (row.dataset_id !== datasetId || typeof row.root_id !== "string") throw new Error("TMT_PUBLICATION_LINEAGE_INVALID");
  if (row.storage_kind !== null && row.storage_kind !== "full") throw new Error("TMT_PUBLICATION_LINEAGE_INVALID");
  return { id: row.root_id, canonical: row.storage_kind === "full", published: true };
}

export const tmtKeyMatch = (table: DatasetTableDefinition, left: string, right: string) =>
  table.primaryKey.map((key) => `${left}.${tmtIdentifier(key)}=${right}.${tmtIdentifier(key)}`).join(" AND ");

/** Internal validation projection only. Accepted readers never merge staging with a live root. */
export function effectiveCandidateReader(executor: Executor, candidateId: string, rootId: string | null): Executor {
  if (candidateId === rootId) throw new Error("TMT_CANDIDATE_LAYOUT_INVALID");
  const cached = new Map<string, Promise<string[]>>();
  const read = async (method: keyof Executor, sql: string, values: unknown[] = []) => {
    const definitions: string[] = [];
    const args: unknown[] = [];
    for (const [index, table] of CANONICAL_TMT_TABLES.entries()) {
      const name = table.targetTable;
      const prior = TMT_TABLES[index]?.targetTable ?? name;
      const names = name === prior ? name : `(?:${name}|${prior})`;
      const references = new RegExp(`\\b(FROM|JOIN)\\s+\`?${names}\`?(?![a-z0-9_])`, "gi");
      if (!references.test(sql)) continue;
      if (!rootId) {
        if (name !== prior) sql = sql.replace(references, `$1 ${tmtIdentifier(name)}`);
        continue;
      }
      const view = `tmt_effective_${index}`;
      sql = sql.replace(references, `$1 ${view}`);
      const columns = cached.get(name) ?? tableColumns(executor, name);
      cached.set(name, columns);
      const physical = tmtIdentifier(name);
      definitions.push(`${view} AS (
        SELECT s.* FROM ${physical} s WHERE s.dataset_id IN (?,?)
        UNION ALL SELECT ?,${(await columns).map((column) => `b.${tmtIdentifier(column)}`).join(",")}
        FROM ${physical} b WHERE b.dataset_id=? AND NOT EXISTS (
          SELECT 1 FROM ${physical} p WHERE p.dataset_id=? AND ${tmtKeyMatch(table, "p", "b")}
        ))`);
      args.push(rootId, candidateId, candidateId, rootId, candidateId);
    }
    // Keep the prior RegNo conflict rule. Raw identities can now differ only by
    // case/accent, but the validation policy still uses the historical collation.
    sql = sql.replaceAll("COUNT(DISTINCT r.regno)", "COUNT(DISTINCT r.regno COLLATE utf8mb4_unicode_ci)");
    if (definitions.length) {
      const ctes = definitions.join(",");
      sql = /^WITH\s/i.test(sql) ? sql.replace(/^WITH\s+/i, `WITH ${ctes}, `) : `WITH ${ctes} ${sql}`;
    }
    return method === "query" ? executor.query(sql, [...args, ...values]) : executor.execute(sql, [...args, ...values] as string[]);
  };
  return {
    query: ((sql: string, values?: unknown[]) => read("query", sql, values)) as Executor["query"],
    execute: ((sql: string, values?: unknown[]) => read("execute", sql, values)) as Executor["execute"],
  };
}

export async function canonicalTmtManifest(executor: Executor, id: string) {
  const manifests = [];
  for (let index = 0; index < CANONICAL_TMT_TABLES.length; index += 1) {
    manifests.push(await inspectTmtDatasetTable(executor, id, index, CANONICAL_TMT_TABLES));
  }
  return aggregateManifest(manifests);
}

export async function assertTmtRetention(executor: Executor, reservedBytes = 0) {
  const [[row]] = await executor.query<RowDataPacket[]>(`SELECT
    (SELECT COALESCE(SUM(retained_bytes),0) FROM tmt_candidate_layouts) +
    (SELECT COALESCE(SUM(retained_bytes),0) FROM tmt_publications) AS total,
    (SELECT COUNT(*) FROM tmt_candidate_layouts l JOIN tmt_candidate_jobs j ON j.dataset_id=l.dataset_id
      WHERE j.status IN ('failed','stale') AND NOT EXISTS (SELECT 1 FROM tmt_publications p WHERE p.dataset_id=l.dataset_id)) AS failed`);
  const total = Number(row?.total);
  const failed = Number(row?.failed);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(failed) || !Number.isSafeInteger(reservedBytes) || reservedBytes < 0
    || total + reservedBytes > RETENTION_LIMIT || failed >= 8) throw new Error("TMT_RETENTION_ARCHIVE_REQUIRED");
}

export function estimateTmtMutation(rows: number, payloadBytes: number, indexes: number) {
  // Count old and new indexes plus typed undo indexes. The multiplier also covers
  // row/key framing. Stage 05 must calibrate this conservative local envelope on TiDB.
  if ([rows, payloadBytes, indexes].some((n) => !Number.isSafeInteger(n) || n < 0) || indexes < 1 || indexes > 32) {
    throw new Error("TMT_TRANSACTION_ESTIMATE_INVALID");
  }
  return { bytes: (payloadBytes + 512 * rows) * (3 * indexes + 2), keys: rows * (3 * indexes + 1) };
}

export function assertTmtTransactionBudget(bytes: number, keys: number) {
  if (![bytes, keys].every((n) => Number.isSafeInteger(n) && n >= 0) || bytes > TMT_TRANSACTION_LIMIT.bytes || keys > TMT_TRANSACTION_LIMIT.keys) {
    throw new Error("TMT_TRANSACTION_BUDGET_FULL_REQUIRED");
  }
}

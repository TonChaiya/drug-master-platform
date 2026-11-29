import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { readMaterializedRoot } from "./atomic-dataset";
import { readTmtPointer, type TmtAssurance } from "./candidate-pointer";

export type TmtReadSnapshot = {
  datasetId: string;
  rootId: string;
  generation: number;
  assurance: TmtAssurance;
  sourceVersion: string;
  coverageThrough: string;
  storage: "canonical" | "pre_cutover";
};

const tiDbReadTransactions = new WeakMap<Pool, boolean>();

/** All statements of a canonical TMT read use this connection and its pinned root. */
export async function withTmtReadTransaction<T>(
  pool: Pool,
  read: (connection: PoolConnection) => Promise<T>,
): Promise<T> {
  const connection = await pool.getConnection();
  try {
    let tiDb = tiDbReadTransactions.get(pool);
    if (tiDb === undefined) {
      const [[server]] = await connection.query<RowDataPacket[]>("SELECT VERSION() AS version");
      if (typeof server?.version !== "string" || !server.version) throw new Error("TMT_DATABASE_VERSION_UNAVAILABLE");
      tiDb = /-TiDB-/i.test(server.version);
      tiDbReadTransactions.set(pool, tiDb);
    }
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    // TiDB rejects transaction READ ONLY by default. These callbacks issue
    // SELECTs and read the accepted pointer first to pin the RR snapshot.
    if (tiDb) await connection.beginTransaction();
    else await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const value = await read(connection);
    await connection.commit();
    return value;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function withTmtReadSnapshot<T>(
  pool: Pool,
  read: (connection: Pick<PoolConnection, "query" | "execute">, snapshot: TmtReadSnapshot) => Promise<T>,
  expected?: Pick<TmtReadSnapshot, "datasetId" | "generation">,
): Promise<T> {
  return withTmtReadTransaction(pool, async (connection) => {
    const pointer = await readTmtPointer(connection);
    if (!pointer.datasetId || !pointer.assurance || !pointer.coverageThrough) throw new Error("TMT_POINTER_EVIDENCE_INVALID");
    if (expected && (expected.datasetId !== pointer.datasetId || expected.generation !== pointer.generation)) {
      throw new Error("TMT_ACTIVE_DATASET_CHANGED");
    }
    const root = await readMaterializedRoot(connection, pointer.datasetId, pointer.generation);
    const [[dataset]] = await connection.execute<RowDataPacket[]>("SELECT source_version FROM standard_datasets WHERE id=?", [pointer.datasetId]);
    if (typeof dataset?.source_version !== "string") throw new Error("TMT_POINTER_EVIDENCE_INVALID");
    return read(connection, {
      datasetId: pointer.datasetId, rootId: root.id, generation: pointer.generation, assurance: pointer.assurance,
      sourceVersion: dataset.source_version, coverageThrough: pointer.coverageThrough, storage: root.canonical ? "canonical" : "pre_cutover",
    });
  });
}

/** For an existing consumer write transaction, acquire the pointer guard before writing. */
export async function requireTmtWriteGeneration(
  tx: Pick<PoolConnection, "query">,
  expected: Pick<TmtReadSnapshot, "datasetId" | "generation">,
): Promise<void> {
  const pointer = await readTmtPointer(tx, true);
  if (pointer.datasetId !== expected.datasetId || pointer.generation !== expected.generation) {
    throw new Error("TMT_ACTIVE_DATASET_CHANGED");
  }
}

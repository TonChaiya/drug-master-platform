import { createHash, randomUUID } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { tableColumns } from "@/modules/standards/dataset-release-mysql";
import { CANONICAL_TMT_TABLES } from "@/modules/standards/tmt-dataset-tables";
import {
  assertTmtTransactionBudget, canonicalTmtManifest, estimateTmtMutation, tmtIdentifier, tmtKeyMatch,
} from "./atomic-dataset";

const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

async function mutationTables(tx: PoolConnection, root: string, patch: string, undo?: string) {
  let bytes = 1024 * 1024;
  let keys = 512;
  const tables = [];
  for (const definition of CANONICAL_TMT_TABLES) {
    const name = tmtIdentifier(definition.targetTable);
    const match = tmtKeyMatch(definition, "p", "b");
    const columns = (await tableColumns(tx, definition.targetTable)).map(tmtIdentifier);
    const length = (alias: string) => columns.map((column) =>
      "COALESCE(OCTET_LENGTH(CAST(" + alias + "." + column + " AS CHAR)),0)").join("+");
    const [[row]] = await tx.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS total,COALESCE(SUM(" + length("b") + "+" + length(undo ? "u" : "p") + "),0) AS bytes FROM "
      + name + " p LEFT JOIN " + name + " b ON b.dataset_id=? AND " + match
      + (undo ? " LEFT JOIN " + name + " u ON u.dataset_id=? AND " + tmtKeyMatch(definition, "p", "u") : "")
      + " WHERE p.dataset_id=?", undo ? [root, undo, patch] : [root, patch],
    );
    if (Number(row.total) === 0) continue;
    const [[index]] = await tx.execute<RowDataPacket[]>(
      "SELECT COUNT(DISTINCT index_name) AS total FROM information_schema.STATISTICS WHERE table_schema=DATABASE() AND table_name=?",
      [definition.targetTable],
    );
    const estimate = estimateTmtMutation(Number(row.total), Number(row.bytes), Number(index.total));
    bytes += estimate.bytes;
    keys += estimate.keys;
    tables.push({ definition, name, columns });
  }
  assertTmtTransactionBudget(bytes, keys);
  return { tables, bytes };
}

async function copyRows(tx: PoolConnection, table: Awaited<ReturnType<typeof mutationTables>>["tables"][number],
  from: string, to: string, overwrite: boolean) {
  const { name, columns, definition } = table;
  const immutable = definition.primaryKey.map(tmtIdentifier);
  const updates = columns.filter((column) => !immutable.includes(column)).map((column) => column + "=VALUES(" + column + ")");
  await tx.execute("INSERT INTO " + name + " (dataset_id," + columns.join(",") + ") SELECT ?,"
    + columns.map((column) => "s." + column).join(",") + " FROM " + name + " s WHERE s.dataset_id=?"
    + (overwrite ? " ON DUPLICATE KEY UPDATE " + updates.join(",") : ""), [to, from]);
}

export async function applyAtomicTmtDelta(tx: PoolConnection, root: string, patch: string, patchHash: string) {
  if (root === patch || await canonicalTmtManifest(tx, patch) !== patchHash) throw new Error("TMT_CANDIDATE_SEAL_MISMATCH");
  const { tables, bytes } = await mutationTables(tx, root, patch);
  const undo = randomUUID();
  await tx.execute("INSERT INTO standard_datasets (id,source,state,source_version) SELECT ?,'TMT','writing',source_version FROM standard_datasets WHERE id=?", [undo, patch]);
  for (const table of tables) {
    const { name, columns, definition } = table;
    await tx.execute("INSERT INTO " + name + " (dataset_id," + columns.join(",") + ") SELECT ?,"
      + columns.map((column) => "b." + column).join(",") + " FROM " + name + " b JOIN " + name
      + " p ON p.dataset_id=? AND " + tmtKeyMatch(definition, "p", "b") + " WHERE b.dataset_id=?", [undo, patch, root]);
    await copyRows(tx, table, patch, root, true);
  }
  const undoHash = await canonicalTmtManifest(tx, undo);
  await tx.execute("UPDATE standard_datasets SET content_hash=?,completed_at=UTC_TIMESTAMP(3) WHERE id=?", [undoHash, undo]);
  return { undo, evidence: digest(patchHash, undoHash), bytes };
}

export async function revertAtomicTmtDelta(tx: PoolConnection, root: string, patch: string, undo: string, evidence: string) {
  if (new Set([root, patch, undo]).size !== 3 || digest(await canonicalTmtManifest(tx, patch), await canonicalTmtManifest(tx, undo)) !== evidence) {
    throw new Error("TMT_ROLLBACK_EVIDENCE_INVALID");
  }
  const { tables } = await mutationTables(tx, root, patch, undo);
  for (const { definition, name, columns } of tables) {
    const [[row]] = await tx.execute<RowDataPacket[]>("SELECT COUNT(*) AS total FROM " + name + " p LEFT JOIN " + name
      + " b ON b.dataset_id=? AND " + tmtKeyMatch(definition, "p", "b") + " WHERE p.dataset_id=? AND (b.dataset_id IS NULL OR NOT ("
      + columns.map((column) => "CAST(b." + column + " AS BINARY)<=>CAST(p." + column + " AS BINARY)").join(" AND ") + "))", [root, patch]);
    if (Number(row.total) !== 0) throw new Error("TMT_ROLLBACK_AFTER_IMAGE_MISMATCH");
  }
  for (const table of tables) {
    const { definition, name } = table;
    await tx.execute("DELETE b FROM " + name + " b JOIN " + name + " p ON p.dataset_id=? AND " + tmtKeyMatch(definition, "p", "b")
      + " LEFT JOIN " + name + " u ON u.dataset_id=? AND " + tmtKeyMatch(definition, "u", "p")
      + " WHERE b.dataset_id=? AND u.dataset_id IS NULL", [patch, undo, root]);
    await copyRows(tx, table, undo, root, true);
  }
}

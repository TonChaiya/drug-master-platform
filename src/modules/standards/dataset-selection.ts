import { sql, type SQL } from "drizzle-orm";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { dbPool } from "@/db/client";
import { readLockedTmtPointer, readTmtPointer, type TmtAssurance, type TmtPointer } from "@/modules/tmt/candidate-pointer";
import { activeStandardReleaseEnabled, independentTmtDatasetsEnabled, tmtAtomicPublicationEnabled } from "@/modules/tmt/feature";
import { readMaterializedRoot } from "@/modules/tmt/atomic-dataset";
import { readActiveStandardRelease, readLockedActiveStandardRelease } from "./active-release";

export type StandardDatasetSelection = {
  releaseId: string;
  tmtDatasetId: string;
  ttmtDatasetId?: string;
  tmtAssurance?: TmtAssurance;
  tmtStorage?: "canonical" | "pre_cutover";
};

async function independentSelection(pointer: TmtPointer, db: Pick<Pool, "query">): Promise<StandardDatasetSelection | undefined> {
  if (!pointer.datasetId || !pointer.assurance) return undefined;
  const root = tmtAtomicPublicationEnabled() ? await readMaterializedRoot(db, pointer.datasetId, pointer.generation) : null;
  return {
    releaseId: `tmt:${pointer.generation}:${pointer.datasetId}`, tmtDatasetId: root?.id ?? pointer.datasetId,
    tmtAssurance: pointer.assurance, ...(root ? { tmtStorage: root.canonical ? "canonical" : "pre_cutover" } : {}),
  };
}

/** Only these fixed identifiers can enter SQL. */
export function tmtTemporalTable(field: "nlem" | "atc" | "regno", release?: StandardDatasetSelection) {
  return !release ? `tmt_${field}` : release.tmtStorage === "canonical" ? `tmt_dataset_raw_${field}` : `tmt_dataset_${field}`;
}

export async function readStandardDatasetSelection(pool?: Pick<Pool, "query">, includeTmt = true): Promise<StandardDatasetSelection | undefined> {
  if (activeStandardReleaseEnabled()) {
    if (independentTmtDatasetsEnabled()) throw new Error("STANDARD_DATASET_MODES_CONFLICT");
    return readActiveStandardRelease(pool ?? dbPool());
  }
  if (!includeTmt || !independentTmtDatasetsEnabled()) return undefined;
  const db = pool ?? dbPool();
  return independentSelection(await readTmtPointer(db), db);
}

export async function lockStandardDatasetSelection(executor: { execute(query: SQL): Promise<unknown> }, includeTmt = true): Promise<StandardDatasetSelection | undefined> {
  if (activeStandardReleaseEnabled()) {
    if (independentTmtDatasetsEnabled()) throw new Error("STANDARD_DATASET_MODES_CONFLICT");
    return readLockedActiveStandardRelease(executor);
  }
  if (!includeTmt || !independentTmtDatasetsEnabled()) return undefined;
  return independentSelection(await readLockedTmtPointer(executor), {
    query: (async (statement: string, values: unknown[]) => {
      const segments = statement.split("?");
      const query = sql.empty();
      segments.forEach((segment, index) => {
        query.append(sql.raw(segment));
        if (index < values.length) query.append(sql`${values[index]}`);
      });
      return await executor.execute(query) as [RowDataPacket[], unknown];
    }) as Pool["query"],
  });
}

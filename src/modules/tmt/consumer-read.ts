import { drizzle } from "drizzle-orm/mysql2";
import { db, dbPool } from "@/db/client";
import * as schema from "@/db/schema";
import type { Pool } from "mysql2/promise";
import { withTmtReadTransaction } from "./canonical-repository";
import { tmtAtomicPublicationEnabled } from "./feature";
import { readTmtConsumerContext, type TmtConsumerContext } from "./readiness";

/** Native SQL and Drizzle share this connection and repeatable-read snapshot. */
export function withTmtConsumerConnection<T>(
  read: (database: typeof db, executor: Pick<Pool, "query" | "execute">) => Promise<T>,
  includeTmt = true,
): Promise<T> {
  const pool = dbPool();
  return tmtAtomicPublicationEnabled() && includeTmt
    ? withTmtReadTransaction(pool, (connection) => read(drizzle(connection, { schema, mode: "default" }), connection))
    : read(db, pool);
}

export function withTmtConsumerRead<T>(
  read: (context: TmtConsumerContext, database: typeof db, executor: Pick<Pool, "query" | "execute">) => Promise<T>,
  includeTmt = true,
): Promise<T> {
  return withTmtConsumerConnection(async (database, executor) => read(
    includeTmt ? await readTmtConsumerContext(executor) : { readiness: { ready: false, assurance: null } },
    database, executor,
  ), includeTmt);
}

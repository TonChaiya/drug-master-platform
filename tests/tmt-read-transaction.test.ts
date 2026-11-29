import assert from "node:assert/strict";
import type { Pool } from "mysql2/promise";
import { test } from "vitest";
import { withTmtReadTransaction } from "@/modules/tmt/canonical-repository";

for (const { version, start } of [
  { version: "8.4.3", start: "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY" },
  { version: "8.0.11-TiDB-v8.5.3-serverless", start: "BEGIN" },
]) {
  test(`pins repeatable reads on ${version} with an engine-compatible start`, async () => {
    const statements: string[] = [];
    const connection = {
      query: async (sql: string) => { statements.push(sql); return [[{ version }]]; },
      beginTransaction: async () => { statements.push("BEGIN"); },
      commit: async () => { statements.push("COMMIT"); },
      rollback: async () => { statements.push("ROLLBACK"); },
      release: () => { statements.push("RELEASE"); },
    };
    const pool = { getConnection: async () => connection } as unknown as Pool;
    const answer = await withTmtReadTransaction(pool, async (tx) => {
      await tx.query("SELECT generation FROM pointer");
      return 7;
    });
    assert.equal(answer, 7);
    assert.deepEqual(statements, [
      "SELECT VERSION() AS version", "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ", start,
      "SELECT generation FROM pointer", "COMMIT", "RELEASE",
    ]);
    statements.length = 0;
    await assert.rejects(withTmtReadTransaction(pool, async () => { throw new Error("failed read"); }), /failed read/);
    assert.deepEqual(statements, [
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ", start, "ROLLBACK", "RELEASE",
    ]);
  });
}

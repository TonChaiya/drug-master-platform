import assert from "node:assert/strict";
import { test } from "vitest";
import { assertTmtRetention } from "@/modules/tmt/atomic-dataset";

const retention = (total: number, failed: number) => ({
  query: async () => [[{ total, failed }]],
}) as unknown as Parameters<typeof assertTmtRetention>[0];

test("retention blocks intake with eight failed candidates or a reservation beyond 2 GiB", async () => {
  const ceiling = 2 * 1024 ** 3;
  await assertTmtRetention(retention(ceiling - 1, 7), 1);
  await assert.rejects(assertTmtRetention(retention(ceiling - 1, 7), 2), /TMT_RETENTION_ARCHIVE_REQUIRED/);
  await assert.rejects(assertTmtRetention(retention(0, 8)), /TMT_RETENTION_ARCHIVE_REQUIRED/);
});

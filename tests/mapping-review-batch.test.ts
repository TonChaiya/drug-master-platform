import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { REVIEW_BATCH_LIMIT, type ReviewBatchItem } from "@/modules/mappings/review-batch-contract";
import { MappingV2RuleError } from "@/modules/mappings/v2";

const mocks = vi.hoisted(() => ({ context: vi.fn(), save: vi.fn(), worklist: vi.fn(), maintenance: vi.fn(), ready: vi.fn() }));
vi.mock("@/lib/authorization/require-context", () => ({ withFacilityContext: mocks.context }));
vi.mock("@/modules/maintenance/route-guard", () => ({ maintenanceMutationResponse: mocks.maintenance }));
vi.mock("@/modules/mappings/v2-service", () => ({ saveV2Mapping: mocks.save }));
vi.mock("@/modules/mappings/v2-worklist", () => ({ mappingWorklistV2: mocks.worklist }));
vi.mock("@/modules/tmt/readiness", () => ({ requireTmtV2Ready: mocks.ready }));
vi.mock("@/modules/tmt/consumer-read", () => ({
  withTmtConsumerRead: (read: (context: unknown) => unknown) => read({ readiness: { ready: false } }),
}));

import { POST } from "@/app/api/v1/mappings/v2/review/route";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = (n: number): ReviewBatchItem => ({
  sourceDrugId: id(n),
  review: { mappingId: id(n + 200), mappingUpdatedAt: "2026-11-29T00:00:00.000Z", catalogPresent: true, catalogTmtid: null,
    standardSource: "TTMT", standardLevel: "product", standardCode: "EXACT" },
});
const send = (body: object) => POST(new Request("https://example.test/api/v1/mappings/v2/review", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TMT_V2_MAPPING_ENABLED", "1");
  mocks.context.mockResolvedValue({ ok: true, context: { facilityId: id(500), actorUserId: id(501) } });
  mocks.maintenance.mockResolvedValue(null);
  mocks.ready.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

test("filtered review preview uses server facility scope and resolves all 33 matches in one worklist query", async () => {
  const items = Array.from({ length: 33 }, (_, n) => item(n + 1));
  mocks.worklist.mockResolvedValueOnce({ rows: items, total: 33 });
  const response = await send({ action: "preview", query: "thai", drugType: "10" });
  assert.deepEqual(await response.json(), { ok: true, total: 33, items });
  assert.deepEqual(mocks.worklist.mock.calls[0]?.[0], {
    facilityId: id(500), query: "thai", drugType: "10", status: "needs_review", page: 1, pageSize: REVIEW_BATCH_LIMIT,
  });
  assert.equal(mocks.save.mock.calls.length, 0);
  mocks.worklist.mockResolvedValueOnce({ rows: [], total: 101 });
  assert.deepEqual(await (await send({ action: "preview", query: "", drugType: "10" })).json(), { ok: true, total: 101, items: [] });
});

test("rejects unauthorized, maintenance, duplicate, out-of-bound and caller-supplied facility requests", async () => {
  mocks.context.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) });
  assert.equal((await send({ action: "confirm", items: [item(1)] })).status, 401);
  mocks.maintenance.mockResolvedValueOnce(new Response(null, { status: 503 }));
  assert.equal((await send({ action: "confirm", items: [item(1)] })).status, 503);
  for (const body of [
    { action: "confirm", items: [item(1), item(1)] },
    { action: "confirm", items: Array.from({ length: 101 }, (_, n) => item(n + 1)) },
    { action: "confirm", items: [item(1)], facilityId: id(3) },
  ]) assert.equal((await send(body)).status, 400);
  assert.equal(mocks.save.mock.calls.length, 0);
});

test("one batch preserves source identity and independently counts confirmed, skipped and failed rows", async () => {
  mocks.ready.mockRejectedValueOnce(new Error("TMT unavailable"));
  mocks.save.mockResolvedValueOnce({ reviewConfirmed: true })
    .mockRejectedValueOnce(new MappingV2RuleError("MAPPING_REVIEW_CHANGED", "stale"))
    .mockRejectedValueOnce(new Error("database"));
  const tmt = { ...item(4), review: { ...item(4).review!, standardSource: "TMT", standardLevel: "tpu" }, generation: `tmt:1:${id(90)}` };
  const response = await send({ action: "confirm", items: [item(1), item(2), item(3), tmt, { ...item(5), review: null }] });
  assert.deepEqual(await response.json(), { ok: true, confirmed: 1, skipped: 3, failed: 1 });
  assert.equal(mocks.save.mock.calls.length, 3);
  assert.deepEqual(mocks.save.mock.calls[0]?.[0], {
    facilityId: id(500), userId: id(501), sourceDrugId: id(1), confirmReview: true, expectedReview: item(1).review,
    standardSource: "TTMT", standardCode: "EXACT", standardLevel: "product",
  });
});

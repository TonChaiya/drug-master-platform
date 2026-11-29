import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";
import { auditLogs, mappingReviewAcknowledgements } from "@/db/schema";

const mocks = vi.hoisted(() => ({ outside: vi.fn(), transaction: vi.fn(), eligible: vi.fn(), lock: vi.fn() }));
vi.mock("@/db/client", () => ({ db: { select: mocks.outside, transaction: mocks.transaction } }));
vi.mock("@/modules/standards/dataset-selection", () => ({ lockStandardDatasetSelection: mocks.lock }));
vi.mock("@/modules/mappings/v2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/mappings/v2")>()), requireEligibleMappingV2Standard: mocks.eligible,
}));

import { saveV2Mapping, type SaveV2MappingInput } from "@/modules/mappings/v2-service";

const updatedAt = new Date("2026-11-29T01:00:00.000Z");
const mapping = { id: "mapping", updatedAt, source: "manual", standardSource: "TTMT", standardLevel: "product", standardCode: "CODE", productCat: "3" };
const request: SaveV2MappingInput = {
  facilityId: "facility", userId: "actor", sourceDrugId: "drug", standardSource: "TTMT", standardCode: "CODE", standardLevel: "product", confirmReview: true,
  expectedReview: { mappingId: "mapping", mappingUpdatedAt: updatedAt.toISOString(), catalogPresent: true, catalogTmtid: "stale catalog code",
    standardSource: "TTMT", standardCode: "CODE", standardLevel: "product" },
};

function query(rows: unknown[]) {
  const limit = () => Object.assign(Promise.resolve(rows), { for: () => Promise.resolve(rows) });
  return { from: () => ({
    where: () => ({
      orderBy: () => ({ limit }),
      limit,
    }),
  }) };
}

function transaction(catalogTmtid: string | null = "stale catalog code", acknowledgement: unknown[] = []) {
  const select = vi.fn()
    .mockReturnValueOnce(query([{ drugtype: "10", drugcode: "JHCIS" }]))
    .mockReturnValueOnce(query([{ id: "snapshot" }]))
    .mockReturnValueOnce(query([{ tmtid: catalogTmtid }]))
    .mockReturnValueOnce(query([{ id: "history" }]))
    .mockReturnValueOnce(query([mapping]))
    .mockReturnValueOnce(query(acknowledgement));
  const audit = vi.fn();
  const acknowledge = vi.fn();
  const insert = vi.fn((table) => ({
    values: table === auditLogs ? audit : (values: unknown) => ({ onDuplicateKeyUpdate: () => acknowledge(values) }),
  }));
  const update = vi.fn();
  mocks.transaction.mockImplementation((work) => work({ select, insert, update }));
  return { audit, acknowledge, update, insert };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.outside.mockReturnValue(query([{ id: "drug", drugtype: "10", drugcode: "JHCIS" }]));
  mocks.eligible.mockResolvedValue({ source: "TTMT", code: "CODE", level: "product", eligible: true });
});

test("bulk review records the exact acknowledgement and per-mapping audit without touching the mapping", async () => {
  const tx = transaction();
  const result = await saveV2Mapping(request);
  assert.equal(result.reviewConfirmed, true);
  assert.deepEqual(tx.insert.mock.calls.map(([table]) => table), [mappingReviewAcknowledgements, auditLogs]);
  assert.equal(tx.update.mock.calls.length, 0);
  assert.equal(tx.acknowledge.mock.calls[0]?.[0].mappingUpdatedAt, updatedAt);
  assert.equal(tx.audit.mock.calls[0]?.[0].action, "mapping.review_confirmed");
  assert.equal(tx.audit.mock.calls[0]?.[0].entityId, "mapping");
});

test("stale revision, changed catalog, already-reviewed state and ineligible identity never write", async () => {
  let tx = transaction();
  await assert.rejects(saveV2Mapping({ ...request, expectedReview: { ...request.expectedReview!, mappingUpdatedAt: new Date(0).toISOString() } }),
    { code: "MAPPING_REVIEW_CHANGED" });
  assert.equal(tx.insert.mock.calls.length, 0);
  tx = transaction("changed");
  await assert.rejects(saveV2Mapping(request), { code: "MAPPING_REVIEW_CHANGED" });
  assert.equal(tx.insert.mock.calls.length, 0);
  tx = transaction("CODE");
  assert.equal((await saveV2Mapping({ ...request, expectedReview: { ...request.expectedReview!, catalogTmtid: "CODE" } })).reviewNoop, true);
  assert.equal(tx.insert.mock.calls.length, 0);
  tx = transaction("stale catalog code", [{ mappingUpdatedAt: updatedAt, catalogPresent: true, catalogTmtid: "stale catalog code" }]);
  assert.equal((await saveV2Mapping(request)).reviewNoop, true);
  assert.equal(tx.insert.mock.calls.length, 0);
  tx = transaction();
  mocks.eligible.mockRejectedValueOnce(new Error("ineligible"));
  await assert.rejects(saveV2Mapping(request), /ineligible/);
  assert.equal(tx.insert.mock.calls.length, 0);
});

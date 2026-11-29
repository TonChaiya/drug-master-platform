import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { tmtImagePayload } from "@/modules/tmt/image-serving";
import type { ImageRecord } from "@/modules/standards/tmt-parsers";

const mocks = vi.hoisted(() => ({ user: vi.fn(), image: vi.fn(), search: vi.fn() }));
vi.mock("@/modules/auth/session", () => ({ currentUser: mocks.user }));
vi.mock("@/modules/standards/tmt-client", () => ({ fetchImage: mocks.image }));
vi.mock("@/modules/tmt/search", () => ({ searchTmt: mocks.search }));
vi.mock("@/modules/tmt/consumer-read", () => ({
  withTmtConsumerRead: (read: (context: unknown, db: null, executor: null) => unknown) => read({
    release: { releaseId: "tmt:2:fixture", tmtDatasetId: "physical-root" },
    readiness: { ready: true },
  }, null, null),
}));

import { GET } from "@/app/api/v1/tmt-v2/concepts/[id]/images/route";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/BEsAAAAASUVORK5CYII=";
const record: ImageRecord = {
  tpuid: "100", fsn: "fixture", pill: png, pills: png,
  packages: [{
    tppid: "102", fsn: "pack", packLevel: 1, packSize: 20, subpackUnit: "tablet", packUnit: "box",
    images: [{ front: png, back: png, left: png, right: png, top: png, bottom: png }, { left: png }],
  }],
};
const run = (id = "100", generation?: string) =>
  GET(new Request("https://example.test/images", { headers: generation ? { "x-tmt-generation": generation } : {} }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TMT_V2_BROWSER_ENABLED", "1");
  mocks.user.mockResolvedValue({ role: "user" });
  mocks.search.mockResolvedValue([{ tmtId: "100" }]);
  mocks.image.mockResolvedValue([record]);
});
afterEach(() => vi.unstubAllEnvs());

test("images require authorization, exact TPU identity, and a matching supplied generation", async () => {
  mocks.user.mockResolvedValueOnce(null);
  assert.equal((await run()).status, 401);
  assert.equal((await run("not-a-tpu")).status, 400);
  assert.equal((await run("18446744073709551616")).status, 400);
  assert.equal((await run("100", "tmt:1:old")).status, 409);
  mocks.search.mockResolvedValueOnce([]);
  assert.equal((await run()).status, 404);
  assert.equal(mocks.image.mock.calls.length, 0);
});

test("returns pill, pills, pack metadata and all six views for the selected TPUID only", async () => {
  mocks.image.mockResolvedValueOnce([record, { ...record, tpuid: "101" }]);
  const response = await run("100", "tmt:2:fixture");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
  const { images } = await response.json();
  assert.deepEqual(mocks.image.mock.calls, [["100"]]);
  assert.equal(mocks.search.mock.calls[0][2].tmtDatasetId, "physical-root");
  assert.equal(images.length, 1);
  assert.equal(images[0].pill, images[0].pills);
  assert.equal(images[0].packages[0].packSize, 20);
  assert.equal(Object.values(images[0].packages[0].images[0]).filter(Boolean).length, 6);
  assert.equal(images[0].packages[0].images.length, 2);
});

test("does not pass a URL or SVG through and keeps empty, oversized, and timeout responses actionable", async () => {
  assert.deepEqual(tmtImagePayload([{ ...record, pill: "https://invalid.test/logo", pills: "data:image/svg+xml;base64,PHN2Zy8+", packages: [] }], "100"), []);
  mocks.image.mockResolvedValueOnce([]);
  assert.deepEqual(await (await run()).json(), { ok: true, images: [] });
  mocks.image.mockResolvedValueOnce([{ ...record, pill: png + "a".repeat(4_000_000) }].map((item) => ({ ...item, pill: item.pill?.replace("=", "") ?? null })));
  assert.equal((await run()).status, 413);
  mocks.image.mockRejectedValueOnce(new DOMException("provider diagnostic", "TimeoutError"));
  const timeout = await run();
  assert.equal(timeout.status, 504);
  assert.doesNotMatch(await timeout.text(), /provider diagnostic/);
});

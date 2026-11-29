import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, test, vi } from "vitest";
import { TMT_IMAGE_SERVING_BYTES, tmtImageGallery } from "@/modules/tmt/image-serving";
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

const png = (await sharp({ create: { width: 3, height: 2, channels: 3, background: "#541" } }).png().toBuffer()).toString("base64");
const record: ImageRecord = {
  tpuid: "100", fsn: "fixture", pill: png, pills: png,
  packages: [{
    tppid: "102", fsn: "pack", packLevel: 1, packSize: 20, subpackUnit: "tablet", packUnit: "box",
    images: [{ front: png, back: png, left: png, right: png, top: png, bottom: png }, { left: png }],
  }],
};
const run = (id = "100", generation?: string, query?: Record<string, string>) =>
  GET(new Request("https://example.test/images?" + new URLSearchParams(query), { headers: generation ? { "x-tmt-generation": generation } : {} }), { params: Promise.resolve({ id }) });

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
  assert.deepEqual(mocks.image.mock.calls, [["100", fetch, true]]);
  assert.equal(mocks.search.mock.calls[0][2].tmtDatasetId, "physical-root");
  assert.equal(images.length, 1);
  assert.match(images[0].pill, /^0-pill\.[a-f0-9]{32}$/);
  assert.match(images[0].pills, /^0-pills\.[a-f0-9]{32}$/);
  assert.equal(images[0].packages[0].packSize, 20);
  assert.equal(Object.values(images[0].packages[0].images[0]).filter(Boolean).length, 6);
  assert.equal(images[0].packages[0].images.length, 2);
});

test("does not pass a URL or SVG through and keeps empty, oversized, and timeout responses actionable", async () => {
  assert.deepEqual(tmtImageGallery([{ ...record, pill: "https://invalid.test/logo", pills: "data:image/svg+xml;base64,PHN2Zy8+", packages: [] }], "100").images, []);
  mocks.image.mockResolvedValueOnce([]);
  assert.deepEqual(await (await run()).json(), { ok: true, images: [], generation: "tmt:2:fixture" });
  mocks.image.mockRejectedValueOnce(Object.assign(new Error("provider diagnostic"), { code: "TMT_IMAGE_TOO_LARGE" }));
  assert.equal((await run()).status, 413);
  mocks.image.mockRejectedValueOnce(new DOMException("provider diagnostic", "TimeoutError"));
  const timeout = await run();
  assert.equal(timeout.status, 504);
  assert.doesNotMatch(await timeout.text(), /provider diagnostic/);
});

test("selected 108504 views resize with orientation and stream the safe original unchanged", async () => {
  const bytes = await sharp(randomBytes(1800 * 1200 * 3), {
    raw: { width: 1800, height: 1200, channels: 3 },
  }).withMetadata({ orientation: 6 }).png().toBuffer();
  assert.ok(bytes.length > TMT_IMAGE_SERVING_BYTES);
  mocks.image.mockResolvedValue([{ ...record, tpuid: "108504", pill: bytes.toString("base64") }]);
  const gallery = await run("108504");
  const { images, generation } = await gallery.json();
  const photo = images[0].pill;
  assert.equal((await run("108504", undefined, { photo, size: "original" })).status, 409);
  for (const [size, height] of [["thumb", 400], ["preview", 1600]] as const) {
    const result = await run("108504", undefined, { photo, size, generation });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("content-type"), "image/webp");
    const raw = Buffer.from(await result.arrayBuffer());
    assert.ok(raw.length < TMT_IMAGE_SERVING_BYTES);
    const meta = await sharp(raw).metadata();
    assert.equal(meta.height, height);
    assert.equal(meta.width, Math.round(height * 2 / 3));
  }
  const original = await run("108504", undefined, { photo, size: "original", generation });
  assert.equal(original.status, 200);
  assert.equal(original.headers.get("content-type"), "image/png");
  assert.equal(original.headers.get("content-disposition"), "inline");
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
  const invalidOriginal = { photo: photo.slice(0, -32) + "0".repeat(32), size: "original", generation };
  assert.equal((await run("108504", undefined, invalidOriginal)).status, 404);
  assert.equal((await run("108504", undefined, { photo, size: "original", generation: "tmt:1:old" })).status, 409);
  mocks.user.mockResolvedValueOnce(null);
  assert.equal((await run("108504", undefined, { photo, size: "original", generation })).status, 401);
});

test("unsafe originals show a constrained preview notice and corrupt photos do not hide other views", async () => {
  const large = Buffer.concat([Buffer.from(png, "base64"), Buffer.alloc(12 * 1024 * 1024)]).toString("base64");
  const broken = Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString("base64");
  mocks.image.mockResolvedValue([{ ...record, pill: large, pills: broken }]);
  const { images, generation } = await (await run()).json();
  const fallback = await run("100", undefined, { photo: images[0].pill, size: "original", generation });
  assert.match(fallback.headers.get("content-type") ?? "", /text\/html/);
  const notice = await fallback.text();
  assert.match(notice, /1600 พิกเซล/);
  assert.match(notice, /size=preview/);
  assert.equal((await run("100", undefined, { photo: images[0].pills, size: "preview", generation })).status, 502);
  assert.equal((await run("100", undefined, { photo: images[0].packages[0].images[0].front, size: "thumb", generation })).status, 200);
});

import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  rows: vi.fn(),
  write: vi.fn(),
}));

vi.mock("@/lib/authorization/require-context", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/db/client", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: mocks.rows }) }) }),
    insert: () => ({ values: (value: unknown) => ({ onDuplicateKeyUpdate: () => mocks.write(value) }) }),
  },
}));

import { DELETE, GET, PUT } from "@/app/api/v1/coffee-qr/route";
import { readCoffeeQrSource } from "@/modules/admin/coffee-qr";

const route = "http://localhost/api/v1/coffee-qr";
const sample = new URL("../src/modules/admin/coffee-promptpay.jpg", import.meta.url);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue({ ok: true, user: { id: "admin" } });
  mocks.rows.mockResolvedValue([]);
});

test("non-admin writes fail before accessing the setting", async () => {
  mocks.requireAdmin.mockImplementation(async () => ({ ok: false, response: new Response(null, { status: 403 }) }));
  expect((await PUT(new Request(route, { method: "PUT" }))).status).toBe(403);
  expect((await DELETE()).status).toBe(403);
  expect(mocks.rows).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

test("public login can read the QR and deletion hides it from all viewers", async () => {
  const image = await GET();
  expect(image.headers.get("Content-Type")).toBe("image/jpeg");
  expect(image.headers.get("Cache-Control")).toBe("private, no-store");
  expect(Buffer.from(await image.arrayBuffer()).equals(await readFile(sample))).toBe(true);
  expect(await readCoffeeQrSource()).toBe("/api/v1/coffee-qr");

  expect((await DELETE()).status).toBe(200);
  expect(mocks.write).toHaveBeenCalledWith(expect.objectContaining({ valueEncrypted: "", updatedBy: "admin" }));
  mocks.rows.mockResolvedValue([{ value: "", hidden: 1 }]);
  expect(await readCoffeeQrSource()).toBeNull();
  expect((await GET()).status).toBe(404);
});

test("replacement normalizes the supplied image and keeps the encrypted setting bounded", async () => {
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  try {
    const file = new Uint8Array(await readFile(sample));
    const response = await PUT(new Request(route, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: file }));
    expect(response.status).toBe(200);
    const row = mocks.write.mock.calls[0][0];
    expect(row.valueEncrypted.length).toBeLessThan(65535);
    mocks.rows.mockResolvedValue([{ value: row.valueEncrypted }]);
    const image = await GET();
    expect(image.headers.get("Content-Type")).toBe("image/webp");
    const info = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    expect(info.height).toBe(768);
    expect(info.width).toBeLessThan(info.height);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("invalid and oversized payloads leave the saved setting untouched", async () => {
  const invalid = new Request(route, { method: "PUT", headers: { "Content-Type": "image/png" }, body: "not an image" });
  const large = new Request(route, { method: "PUT", headers: { "Content-Type": "image/png" }, body: new Uint8Array(2 * 1024 * 1024 + 1) });
  expect((await PUT(invalid)).status).toBe(400);
  expect((await PUT(large)).status).toBe(413);
  expect(mocks.write).not.toHaveBeenCalled();
});

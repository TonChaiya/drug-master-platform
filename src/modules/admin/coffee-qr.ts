import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/db/client";
import { appSettings } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box";

const KEY = "developer_coffee_qr";
const DELETED = "";
const MAX_STORED_BYTES = 32 * 1024;
const IMAGE_ROUTE = "/api/v1/coffee-qr";

export async function readCoffeeQrSource(): Promise<string | null> {
  const [row] = await db.select({
    hidden: sql<number>`if(${appSettings.valueEncrypted} = '', 1, 0)`,
    updatedAt: appSettings.updatedAt,
  }).from(appSettings).where(eq(appSettings.settingKey, KEY)).limit(1);
  if (!row) return IMAGE_ROUTE;
  return row.hidden ? null : `${IMAGE_ROUTE}?v=${row.updatedAt.getTime()}`;
}

export async function readCoffeeQrImage() {
  const [row] = await db.select({ value: appSettings.valueEncrypted })
    .from(appSettings).where(eq(appSettings.settingKey, KEY)).limit(1);
  if (!row) {
    const bytes = await readFile(join(process.cwd(), "src/modules/admin/coffee-promptpay.jpg"));
    return { bytes, type: "image/jpeg" };
  }
  if (row.value === DELETED) return null;
  return { bytes: Buffer.from(decryptSecret(row.value), "base64"), type: "image/webp" };
}

export async function normalizeCoffeeQr(input: Buffer): Promise<Buffer | null> {
  try {
    const image = sharp(input, { limitInputPixels: 12_000_000, failOn: "error" });
    const { format, pages } = await image.metadata();
    if (!format || !["jpeg", "png", "webp"].includes(format) || (pages ?? 1) !== 1) return null;

    // A single bounded image fits in the existing TEXT setting after encryption.
    const fitted = image.autoOrient().resize({
      width: 768, height: 768, fit: "inside", withoutEnlargement: true,
    }).flatten({ background: "#ffffff" });
    for (const quality of [90, 80]) {
      const result = await fitted.clone().webp({ quality }).toBuffer();
      if (result.byteLength <= MAX_STORED_BYTES) return result;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveCoffeeQr(image: Buffer | null, actorUserId: string) {
  // Keep a tombstone when cleared so the initial bundled image stays hidden.
  const value = image ? encryptSecret(image.toString("base64")) : DELETED;
  const updated = { valueEncrypted: value, updatedBy: actorUserId, updatedAt: new Date() };
  await db.insert(appSettings).values({ settingKey: KEY, ...updated })
    .onDuplicateKeyUpdate({ set: updated });
}

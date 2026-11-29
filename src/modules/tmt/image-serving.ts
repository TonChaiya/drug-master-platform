import { createHash } from "node:crypto";
import sharp from "sharp";
import type { ImageRecord } from "@/modules/standards/tmt-parsers";

export const TMT_IMAGE_SERVING_BYTES = 4_000_000;
const ORIGINAL_BYTES = 12 * 1024 * 1024;
const PIXELS = 25_000_000;
const views = ["front", "back", "left", "right", "top", "bottom"] as const;
type Raster = { format: "jpeg" | "png" | "gif" | "webp"; encoded: string };
export type TmtPhotoSize = "thumb" | "preview" | "original";

export class TmtPhotoError extends Error {
  constructor(readonly code: "TMT_IMAGE_BUSY" | "TMT_IMAGE_TOO_LARGE" | "TMT_IMAGE_INVALID") { super(code); }
}

function raster(value: string | null | undefined): Raster | null {
  const payload = value?.replace(/^data:image\/(jpeg|png|gif|webp);base64,/i, "");
  if (!payload) return null;
  const encoded = /\s/.test(payload) ? payload.replace(/\s+/g, "") : payload;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 === 1) return null;
  const magic = Buffer.from(encoded.slice(0, 16), "base64");
  const format = magic.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "jpeg"
    : magic.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "png"
    : /^GIF8[79]a/.test(magic.toString("ascii", 0, 6)) ? "gif"
    : magic.toString("ascii", 0, 4) === "RIFF" && magic.toString("ascii", 8, 12) === "WEBP" ? "webp"
    : null;
  return format ? { format, encoded } : null;
}

export function tmtImageGallery(records: ImageRecord[], tpuid: string, selected?: string) {
  let photo: Raster | undefined;
  let count = 0;
  const reference = (value: string | null | undefined, position: string) => {
    if (selected && !selected.startsWith(position + ".")) return null;
    const source = raster(value);
    if (!source) return null;
    if (++count > 256) throw new TmtPhotoError("TMT_IMAGE_TOO_LARGE");
    const id = position + "." + createHash("sha256").update(source.encoded).digest("hex").slice(0, 32);
    if (selected === id) photo = source;
    return id;
  };
  const images = records.filter((record) => record.tpuid === tpuid).map((record, i) => ({
    ...record,
    pill: reference(record.pill, `${i}-pill`), pills: reference(record.pills, `${i}-pills`),
    packages: record.packages.map((pack, j) => ({
      ...pack,
      images: pack.images.map((variant, k) => Object.fromEntries(views.map((view) =>
        [view, reference(variant[view], `${i}-${j}-${k}-${view}`)]))),
    })),
  })).filter((record) => record.pill || record.pills || record.packages.some((pack) =>
    pack.images.some((variant) => Object.values(variant).some(Boolean)),
  ));
  return { images, photo };
}

sharp.concurrency(1);
sharp.cache({ memory: 16, files: 0, items: 0 });
let rendering = 0;

export async function renderTmtPhoto(photo: Raster, size: TmtPhotoSize) {
  if (rendering >= 2) throw new TmtPhotoError("TMT_IMAGE_BUSY");
  rendering += 1;
  try {
    const bytes = Buffer.from(photo.encoded, "base64");
    const input = sharp(bytes, { limitInputPixels: PIXELS, failOn: "error" });
    const meta = await input.metadata();
    if (meta.format !== photo.format || !meta.width || !meta.height) throw new TmtPhotoError("TMT_IMAGE_INVALID");
    if (meta.width * (meta.pageHeight ?? meta.height) * (meta.pages ?? 1) > PIXELS) {
      throw new TmtPhotoError("TMT_IMAGE_TOO_LARGE");
    }
    if (size === "original") return bytes.length <= ORIGINAL_BYTES
      ? { bytes, mime: `image/${photo.format}` }
      : { fallback: true as const };
    const edge = size === "thumb" ? 400 : 1600;
    for (const [max, quality] of [[edge, 90], [edge, 78], [Math.floor(edge * 0.75), 82]]) {
      const resized = await input.clone().autoOrient().resize({
        width: max, height: max, fit: "inside", withoutEnlargement: true,
      }).webp({ quality, effort: 2, smartSubsample: true }).timeout({ seconds: 4 }).toBuffer();
      if (resized.length <= TMT_IMAGE_SERVING_BYTES) return { bytes: resized, mime: "image/webp" };
    }
    throw new TmtPhotoError("TMT_IMAGE_TOO_LARGE");
  } finally {
    rendering -= 1;
  }
}

export function streamTmtPhoto(bytes: Uint8Array) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const end = Math.min(offset + 64 * 1024, bytes.length);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
      if (offset === bytes.length) controller.close();
    },
  });
}

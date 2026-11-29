import type { ImageRecord } from "@/modules/standards/tmt-parsers";

// Below Vercel's 4.5 MB response ceiling, including JSON and Base64 overhead.
export const TMT_IMAGE_SERVING_BYTES = 4_000_000;

function rasterDataUrl(value: string | null | undefined): string | null {
  const encoded = value?.replace(/^data:image\/(jpeg|png|gif|webp);base64,/i, "").replace(/\s+/g, "");
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 === 1) return null;
  const bytes = Buffer.from(encoded.slice(0, 24), "base64");
  const mime = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "jpeg"
    : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "png"
    : /^GIF8[79]a/.test(bytes.toString("ascii", 0, 6)) ? "gif"
    : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" ? "webp"
    : null;
  return mime ? `data:image/${mime};base64,${encoded}` : null;
}

export function tmtImagePayload(records: ImageRecord[], tpuid: string): ImageRecord[] {
  return records.filter((record) => record.tpuid === tpuid).map((record) => ({
    ...record,
    pill: rasterDataUrl(record.pill),
    pills: rasterDataUrl(record.pills),
    packages: record.packages.map((entry) => ({
      ...entry,
      images: entry.images.map((view) => ({
        front: rasterDataUrl(view.front), back: rasterDataUrl(view.back),
        left: rasterDataUrl(view.left), right: rasterDataUrl(view.right),
        top: rasterDataUrl(view.top), bottom: rasterDataUrl(view.bottom),
      })),
    })),
  })).filter((record) => record.pill || record.pills || record.packages.some((entry) =>
    entry.images.some((variant) => Object.values(variant).some(Boolean)),
  ));
}

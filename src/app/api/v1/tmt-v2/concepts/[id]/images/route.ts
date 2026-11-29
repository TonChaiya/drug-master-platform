import { z } from "zod";
import { unauthorized } from "@/lib/api-response";
import { currentUser } from "@/modules/auth/session";
import { fetchImage } from "@/modules/standards/tmt-client";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { tmtV2BrowserEnabled } from "@/modules/tmt/feature";
import { TMT_GENERATION_CHANGED, TMT_GENERATION_HEADER } from "@/modules/tmt/generation";
import { renderTmtPhoto, streamTmtPhoto, TMT_IMAGE_SERVING_BYTES, tmtImageGallery } from "@/modules/tmt/image-serving";
import { searchTmt } from "@/modules/tmt/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 40;

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/).refine((id) => id.length < 20 || id <= "18446744073709551615");
const imageQuery = z.object({
  photo: z.string().regex(/^\d{1,6}-(?:pills?|\d{1,6}-\d{1,6}-(?:front|back|left|right|top|bottom))\.[a-f0-9]{32}$/),
  size: z.enum(["thumb", "preview", "original"]),
});
const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function imageError(message: string, status: number, errorCode?: string) {
  return Response.json({ ok: false, message, ...(errorCode ? { errorCode } : {}) }, { status, headers: privateHeaders });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) {
    const response = unauthorized();
    response.headers.set("Cache-Control", privateHeaders["Cache-Control"]);
    return response;
  }
  if (!tmtV2BrowserEnabled()) return imageError("ข้อมูล TMT ยังไม่พร้อมใช้งาน", 503);
  const id = idSchema.safeParse((await context.params).id);
  if (!id.success) return imageError("รหัส TPU ไม่ถูกต้อง", 400);
  const url = new URL(request.url);
  const expected = request.headers.get(TMT_GENERATION_HEADER);
  const generation = url.searchParams.get("generation");
  const selected = url.searchParams.has("photo") || url.searchParams.has("size")
    ? imageQuery.safeParse({ photo: url.searchParams.get("photo"), size: url.searchParams.get("size") }) : null;
  if (selected?.success === false || (generation !== null && (generation.length > 128 || (expected !== null && expected !== generation)))) {
    return imageError("คำขอรูปยาไม่ถูกต้อง", 400);
  }
  try {
    const decision = await withTmtConsumerRead(async ({ release, readiness }, _database, executor) => {
      const pinned = expected ?? generation;
      if ((pinned !== null || selected && release) && pinned !== release?.releaseId) return "stale";
      if (!readiness.ready) return "unavailable";
      const rows = await searchTmt(executor, { tmtId: id.data, level: "tpu", limit: 1 }, release);
      return rows.length ? { generation: release?.releaseId ?? null } : "missing";
    });
    if (decision === "stale") return imageError(TMT_GENERATION_CHANGED, 409, "STANDARD_DATASET_CHANGED");
    if (decision === "unavailable") return imageError("ข้อมูล TMT ยังไม่พร้อมใช้งาน", 503);
    if (decision === "missing") return imageError("ไม่พบรายการ TPU", 404);

    const { images, photo } = tmtImageGallery(await fetchImage(id.data, fetch, true), id.data, selected?.data.photo);
    if (selected) {
      if (!photo) return imageError("ไม่พบรูปนี้ กรุณาเปิดรายการรูปใหม่", 404);
      const result = await renderTmtPhoto(photo, selected.data.size);
      if (result.fallback) {
        const query = new URLSearchParams({ photo: selected.data.photo, size: "preview" });
        if (decision.generation) query.set("generation", decision.generation);
        return new Response(`<!doctype html><html lang="th"><meta charset="utf-8"><title>รูปยา</title><p>รูปต้นฉบับเกินขนาดที่เปิดได้ แสดงรูปตัวอย่างความละเอียดสูงสุดที่รองรับ (ไม่เกิน 1600 พิกเซล)</p><img alt="รูปตัวอย่างยา" src="?${query.toString().replaceAll("&", "&amp;")}"></html>`, {
          headers: { ...privateHeaders, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'" },
        });
      }
      return new Response(streamTmtPhoto(result.bytes), {
        headers: { ...privateHeaders, "Content-Type": result.mime, "Content-Disposition": "inline" },
      });
    }
    const body = JSON.stringify({ ok: true, images, generation: decision.generation });
    if (Buffer.byteLength(body) > TMT_IMAGE_SERVING_BYTES) return imageError("ชุดรูปยามีขนาดเกินกำหนด", 413);
    return new Response(body, {
      headers: { ...privateHeaders, "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "TMT_IMAGE_TOO_LARGE") {
      return imageError(selected ? "รูปนี้มีขนาดเกินกำหนด" : "ชุดรูปยามีขนาดเกินกำหนด", 413);
    }
    if (error instanceof Error && "code" in error && error.code === "TMT_IMAGE_BUSY") return imageError("ระบบกำลังโหลดรูปยา กรุณาลองอีกครั้ง", 503);
    if (error instanceof Error && (["AbortError", "TimeoutError"].includes(error.name)
      || "code" in error && error.code === "TMT_TIMEOUT")) {
      return imageError("โหลดรูปยาเกินเวลา กรุณาลองอีกครั้ง", 504);
    }
    return imageError("โหลดรูปยาไม่สำเร็จ กรุณาลองอีกครั้ง", 502);
  }
}

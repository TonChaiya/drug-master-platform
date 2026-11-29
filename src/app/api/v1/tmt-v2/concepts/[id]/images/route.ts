import { z } from "zod";
import { apiJson, unauthorized } from "@/lib/api-response";
import { currentUser } from "@/modules/auth/session";
import { fetchImage } from "@/modules/standards/tmt-client";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { tmtV2BrowserEnabled } from "@/modules/tmt/feature";
import { TMT_GENERATION_CHANGED, TMT_GENERATION_HEADER } from "@/modules/tmt/generation";
import { TMT_IMAGE_SERVING_BYTES, tmtImagePayload } from "@/modules/tmt/image-serving";
import { searchTmt } from "@/modules/tmt/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/).refine((id) => id.length < 20 || id <= "18446744073709551615");

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return unauthorized();
  if (!tmtV2BrowserEnabled()) return apiJson({ ok: false, message: "ข้อมูล TMT ยังไม่พร้อมใช้งาน" }, 503);
  const id = idSchema.safeParse((await context.params).id);
  if (!id.success) return apiJson({ ok: false, message: "รหัส TPU ไม่ถูกต้อง" }, 400);
  try {
    const decision = await withTmtConsumerRead(async ({ release, readiness }, _database, executor) => {
      const expected = request.headers.get(TMT_GENERATION_HEADER);
      if (expected !== null && expected !== release?.releaseId) return "stale";
      if (!readiness.ready) return "unavailable";
      const rows = await searchTmt(executor, { tmtId: id.data, level: "tpu", limit: 1 }, release);
      return rows.length ? "ok" : "missing";
    });
    if (decision === "stale") return apiJson({ ok: false, errorCode: "STANDARD_DATASET_CHANGED", message: TMT_GENERATION_CHANGED }, 409);
    if (decision === "unavailable") return apiJson({ ok: false, message: "ข้อมูล TMT ยังไม่พร้อมใช้งาน" }, 503);
    if (decision === "missing") return apiJson({ ok: false, message: "ไม่พบรายการ TPU" }, 404);

    const body = JSON.stringify({ ok: true, images: tmtImagePayload(await fetchImage(id.data), id.data) });
    if (Buffer.byteLength(body) > TMT_IMAGE_SERVING_BYTES) return apiJson({ ok: false, message: "ชุดรูปยามีขนาดเกินกำหนด" }, 413);
    return new Response(body, {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "TMT_IMAGE_TOO_LARGE") {
      return apiJson({ ok: false, message: "ชุดรูปยามีขนาดเกินกำหนด" }, 413);
    }
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      return apiJson({ ok: false, message: "โหลดรูปยาเกินเวลา กรุณาลองอีกครั้ง" }, 504);
    }
    return apiJson({ ok: false, message: "โหลดรูปยาไม่สำเร็จ กรุณาลองอีกครั้ง" }, 502);
  }
}

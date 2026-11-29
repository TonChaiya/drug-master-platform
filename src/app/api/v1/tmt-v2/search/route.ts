import { z } from "zod";
import { apiJson, unauthorized } from "@/lib/api-response";
import { currentUser } from "@/modules/auth/session";
import { tmtV2BrowserEnabled } from "@/modules/tmt/feature";
import { searchTmt } from "@/modules/tmt/search";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { TMT_GENERATION_CHANGED, TMT_GENERATION_HEADER } from "@/modules/tmt/generation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const optionalText = z.string().trim().max(120).optional();
const schema = z.object({
  q: optionalText,
  tmtId: z.string().trim().regex(/^\d{1,20}$/).optional(),
  fsn: optionalText,
  genericName: optionalText,
  tradeName: optionalText,
  level: z.enum(["subs", "vtm", "gp", "gpu", "gpp", "tp", "tpu", "tpp"]).optional(),
  status: z.enum(["active", "cancelled", "unknown"]).optional(),
  mappingEligible: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  manufacturer: optionalText,
  registration: optionalText,
  atc: optionalText,
  nlem: optionalText,
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).refine((value) => [
  value.q,
  value.tmtId,
  value.fsn,
  value.genericName,
  value.tradeName,
  value.level,
  value.status,
  value.mappingEligible,
  value.manufacturer,
  value.registration,
  value.atc,
  value.nlem,
].some((item) => item !== undefined && item !== ""));

export async function GET(request: Request) {
  if (!(await currentUser())) return unauthorized();
  if (!tmtV2BrowserEnabled()) {
    return apiJson({ ok: false, errorCode: "TMT_V2_BROWSER_DISABLED", message: "TMT Browser ยังไม่เปิดใช้งาน" }, 503);
  }
  const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return apiJson({ ok: false, errorCode: "INVALID_QUERY", message: "ตัวกรองไม่ถูกต้อง" }, 400);

  try {
    return await withTmtConsumerRead(async ({ release, readiness }, _database, pool) => {
      const expected = request.headers.get(TMT_GENERATION_HEADER);
      if (expected !== null && expected !== release?.releaseId) {
        return apiJson({ ok: false, errorCode: "STANDARD_DATASET_CHANGED", message: TMT_GENERATION_CHANGED }, 409);
      }
      if (!readiness.ready) return apiJson({ ok: false, errorCode: "TMT_V2_NOT_READY", message: "ข้อมูล TMT ยังไม่พร้อมใช้งาน" }, 503);
      const { q, ...filters } = parsed.data;
      const searchFilters = { ...filters, ...(q ? { query: q } : {}) };
      const rows = release ? await searchTmt(pool, searchFilters, release) : await searchTmt(pool, searchFilters);
      return apiJson({ ok: true, rows, count: rows.length, generation: release?.tmtAssurance ? release.releaseId : undefined });
    });
  } catch {
    console.error("tmt_v2.browser_search_failed");
    return apiJson({ ok: false, errorCode: "TMT_V2_SEARCH_FAILED", message: "ค้นหาข้อมูล TMT ไม่สำเร็จ" }, 500);
  }
}

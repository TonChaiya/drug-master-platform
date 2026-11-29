import { z } from "zod";
import { apiJson } from "@/lib/api-response";
import { withFacilityContext } from "@/lib/authorization/require-context";
import { maintenanceMutationResponse } from "@/modules/maintenance/route-guard";
import { MappingRuleError } from "@/modules/mappings/product-category";
import { REVIEW_BATCH_LIMIT, reviewBatchItemSchema, type ReviewBatchResult } from "@/modules/mappings/review-batch-contract";
import { MappingV2RuleError } from "@/modules/mappings/v2";
import { saveV2Mapping } from "@/modules/mappings/v2-service";
import { mappingWorklistV2 } from "@/modules/mappings/v2-worklist";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { tmtV2MappingEnabled } from "@/modules/tmt/feature";
import { requireTmtV2Ready } from "@/modules/tmt/readiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), query: z.string().trim().max(120), drugType: z.enum(["all", "01", "10"]) }).strict(),
  z.object({ action: z.literal("confirm"), items: z.array(reviewBatchItemSchema).min(1).max(REVIEW_BATCH_LIMIT) }).strict(),
]);

export async function POST(request: Request) {
  if (!tmtV2MappingEnabled()) return apiJson({ ok: false, message: "การจับคู่รายการยายังไม่เปิดใช้งาน" }, 503);
  const context = await withFacilityContext();
  if (!context.ok) return context.response;
  const origin = request.headers.get("origin");
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "") || (origin && origin !== new URL(request.url).origin)) {
    return apiJson({ ok: false, message: "คำสั่งต้องมาจากหน้านี้" }, 403);
  }
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiJson({ ok: false, message: "ข้อมูลการยืนยันไม่ถูกต้อง" }, 400);
  const input = parsed.data;
  const { facilityId, actorUserId: userId } = context.context;
  if (input.action === "preview") {
    try {
      return await withTmtConsumerRead(async (tmt, database) => {
        const dataset = input.drugType === "10" ? undefined : tmt.readiness.ready ? tmt.release : null;
        const { rows, total } = await mappingWorklistV2({
          facilityId, query: input.query, drugType: input.drugType, status: "needs_review", page: 1,
          pageSize: REVIEW_BATCH_LIMIT, ...(dataset === undefined ? {} : { dataset }),
        }, database);
        const generation = dataset?.tmtAssurance ? dataset.releaseId : undefined;
        const items = total > REVIEW_BATCH_LIMIT ? [] : rows.map((row) => ({
          sourceDrugId: row.sourceDrugId,
          review: row.review ?? null,
          ...(row.review?.standardSource === "TMT" && generation ? { generation } : {}),
        }));
        if (total <= REVIEW_BATCH_LIMIT && items.length !== total) {
          return apiJson({ ok: false, message: "รายการเปลี่ยนแล้ว กรุณาโหลดใหม่ก่อนยืนยัน" }, 409);
        }
        return apiJson({ ok: true, total, items });
      }, input.drugType !== "10");
    } catch {
      return apiJson({ ok: false, message: "โหลดรายการที่จะยืนยันไม่สำเร็จ" }, 500);
    }
  }

  if (new Set(input.items.map((item) => item.sourceDrugId)).size !== input.items.length) {
    return apiJson({ ok: false, message: "พบรายการยาซ้ำในคำขอ" }, 400);
  }
  const maintenance = await maintenanceMutationResponse();
  if (maintenance) return maintenance;
  const tmtReady = !input.items.some((item) => item.review?.standardSource === "TMT")
    || await requireTmtV2Ready().then(() => true, () => false);
  const result: ReviewBatchResult = { confirmed: 0, skipped: 0, failed: 0 };
  // A transaction per item preserves its audit entry and isolates individual failures.
  for (const { sourceDrugId, review, generation } of input.items) {
    if (!review || (review.standardSource === "TMT" && !tmtReady)) {
      result.skipped += 1;
      continue;
    }
    try {
      const saved = await saveV2Mapping({
        facilityId, userId, sourceDrugId, confirmReview: true, expectedReview: review,
        standardSource: review.standardSource, standardCode: review.standardCode, standardLevel: review.standardLevel,
        ...(review.standardSource === "TMT" && generation ? { expectedGeneration: generation } : {}),
      });
      if (saved.reviewConfirmed) result.confirmed += 1;
      else result.skipped += 1;
    } catch (error) {
      if (error instanceof MappingRuleError || error instanceof MappingV2RuleError) result.skipped += 1;
      else result.failed += 1;
    }
  }
  return apiJson({ ok: true, ...result });
}

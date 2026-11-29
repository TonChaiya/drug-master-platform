import { z } from "zod";
import { TMT_GENERATION_PATTERN } from "@/modules/tmt/generation";

export const REVIEW_BATCH_LIMIT = 100;

export const reviewSnapshotSchema = z.object({
  mappingId: z.uuid(),
  mappingUpdatedAt: z.iso.datetime(),
  catalogPresent: z.boolean(),
  catalogTmtid: z.string().max(64).nullable(),
  standardCode: z.string().min(1).max(64),
}).and(z.discriminatedUnion("standardSource", [
  z.object({ standardSource: z.literal("TMT"), standardLevel: z.literal("tpu") }),
  z.object({ standardSource: z.literal("TTMT"), standardLevel: z.literal("product") }),
]));

export const reviewBatchItemSchema = z.object({
  sourceDrugId: z.uuid(),
  review: reviewSnapshotSchema.nullable(),
  generation: z.string().regex(TMT_GENERATION_PATTERN).optional(),
}).strict();

export type ReviewSnapshot = z.infer<typeof reviewSnapshotSchema>;
export type ReviewBatchItem = z.infer<typeof reviewBatchItemSchema>;
export type ReviewBatchResult = { confirmed: number; skipped: number; failed: number };

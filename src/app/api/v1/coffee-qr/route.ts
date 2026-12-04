import { z } from "zod";
import { apiJson } from "@/lib/api-response";
import { requireAdmin } from "@/lib/authorization/require-context";
import { normalizeCoffeeQr, readCoffeeQrImage, saveCoffeeQr } from "@/modules/admin/coffee-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const imageTypes = z.enum(["image/jpeg", "image/png", "image/webp"]);

async function readUpload(request: Request): Promise<Buffer | null> {
  if (!request.body || Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, bytes);
    bytes += value.byteLength;
    if (bytes > MAX_UPLOAD_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export async function GET() {
  const image = await readCoffeeQrImage();
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!image) return new Response(null, { status: 404, headers });
  return new Response(new Uint8Array(image.bytes), {
    headers: { ...headers, "Content-Type": image.type },
  });
}

export async function PUT(request: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  if (!imageTypes.safeParse(request.headers.get("content-type")).success) {
    return apiJson({ ok: false, message: "รองรับเฉพาะ JPG, PNG และ WebP" }, 415);
  }
  const input = await readUpload(request).catch(() => null);
  if (!input) return apiJson({ ok: false, message: "อัปโหลดไม่สำเร็จ กรุณาใช้ไฟล์ไม่เกิน 2 MB" }, 413);
  const image = await normalizeCoffeeQr(input);
  if (!image) return apiJson({ ok: false, message: "รูปใช้ไม่ได้หรือมีขนาดใหญ่เกินไป ลองใช้รูป QR ที่เล็กลง" }, 400);
  await saveCoffeeQr(image, admin.user.id);
  return apiJson({ ok: true });
}

export async function DELETE() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  await saveCoffeeQr(null, admin.user.id);
  return apiJson({ ok: true });
}

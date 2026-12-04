"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";

export function CoffeeQrPanel({ src }: { src: string | null }) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<"upload" | "delete" | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function update(file?: File) {
    if (file && file.size > 2 * 1024 * 1024) {
      setMessage({ text: "กรุณาใช้ไฟล์ไม่เกิน 2 MB", error: true });
      return;
    }
    setBusy(file ? "upload" : "delete");
    setMessage(null);
    try {
      const response = await fetch("/api/v1/coffee-qr", file
        ? { method: "PUT", headers: { "Content-Type": file.type }, body: file }
        : { method: "DELETE" });
      if (!response.ok) {
        const result: { message?: string } | null = await response.json().catch(() => null);
        setMessage({ text: result?.message ?? "บันทึกการเปลี่ยนแปลงไม่สำเร็จ", error: true });
        setRemoving(false);
        return;
      }
      setRemoving(false);
      setMessage({ text: file ? "บันทึกรูป QR แล้ว" : "ลบรูปและซ่อนปุ่มเลี้ยงกาแฟแล้ว" });
      router.refresh();
    } catch {
      setRemoving(false);
      setMessage({ text: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่", error: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {src ? (
          <Image
            src={src}
            alt="รูป QR เลี้ยงกาแฟปัจจุบัน"
            width={72}
            height={72}
            unoptimized
            className="size-[72px] rounded border border-border bg-white object-contain"
          />
        ) : <p className="type-help">ยังไม่มีรูป QR เลี้ยงกาแฟ</p>}
        <div className="flex flex-wrap gap-2">
          <input
            ref={picker}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void update(file);
            }}
          />
          <Button size="sm" variant="primary" loading={busy === "upload"} disabled={busy !== null} onClick={() => picker.current?.click()}>
            {src ? "เปลี่ยนรูป" : "เพิ่มรูป"}
          </Button>
          {src ? <Button size="sm" disabled={busy !== null} onClick={() => setRemoving(true)}>ลบรูป</Button> : null}
        </div>
      </div>
      <p className="type-help">รองรับ JPG, PNG และ WebP ขนาดไม่เกิน 2 MB</p>
      {message ? <p role={message.error ? "alert" : "status"} className={message.error ? "type-help text-danger" : "type-help"}>{message.text}</p> : null}
      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        onConfirm={() => void update()}
        title="ลบรูป QR เลี้ยงกาแฟ"
        description="ส่วนเลี้ยงกาแฟจะซ่อนทั้งหน้าเข้าสู่ระบบและใต้เมนู"
        confirmLabel="ลบรูป"
        tone="destructive"
        busy={busy === "delete"}
      />
    </div>
  );
}

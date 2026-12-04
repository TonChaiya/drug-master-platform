"use client";

import Image from "next/image";
import { Dialog } from "@/components/ui/dialog";

export function CoffeeQrDialog({ src, open, onClose }: {
  src: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog size="sm" open={open} onClose={onClose} title="เลี้ยงกาแฟผู้พัฒนา" description="ขอบคุณที่ใช้ระบบบริการ">
      {open ? (
        <Image
          src={src}
          alt="QR พร้อมเพย์สำหรับเลี้ยงกาแฟผู้พัฒนา"
          width={1320}
          height={1575}
          unoptimized
          className="mx-auto h-[min(20rem,65dvh)] w-full max-w-80 rounded bg-white object-contain"
        />
      ) : null}
    </Dialog>
  );
}

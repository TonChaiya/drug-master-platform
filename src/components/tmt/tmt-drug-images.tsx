"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ImageRecord } from "@/modules/standards/tmt-parsers";
import { TMT_GENERATION_HEADER } from "@/modules/tmt/generation";

const views = { front: "ด้านหน้า", back: "ด้านหลัง", left: "ด้านซ้าย", right: "ด้านขวา", top: "ด้านบน", bottom: "ด้านล่าง" } as const;

function DrugPhoto({ source, label }: { source: string | null | undefined; label: string }) {
  if (!source) return null;
  return <figure className="min-w-0">
    {/* Authenticated, bounded in-memory data URL served by the TMT image route. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={source} alt={label} className="h-24 max-w-full object-contain" />
    <figcaption className="type-caption">{label}</figcaption>
  </figure>;
}

export function TmtDrugImages({ tpuid, generation }: { tpuid: string; generation?: string }) {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [images, setImages] = useState<ImageRecord[]>();
  const [error, setError] = useState<string>();

  useEffect(() => () => pending.current?.abort(), []);

  async function showImages() {
    if (pending.current || images) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/v1/tmt-v2/concepts/${encodeURIComponent(tpuid)}/images`, {
        signal: controller.signal, headers: generation ? { [TMT_GENERATION_HEADER]: generation } : {},
      });
      const payload = await response.json() as { ok?: boolean; images?: ImageRecord[]; message?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "โหลดรูปยาไม่สำเร็จ");
      setImages(payload.images ?? []);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "โหลดรูปยาไม่สำเร็จ");
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="space-y-2 border-y border-border py-2" aria-label="รูปยา">
    {images ? <Button size="sm" onClick={() => setImages(undefined)}>ปิดรูปยา</Button>
      : <Button size="sm" loading={loading} disabled={loading} onClick={() => void showImages()}>ดูรูปยา</Button>}
    {loading ? <p role="status" className="type-help">กำลังโหลดรูปยา…</p> : null}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    {images?.length === 0 ? <p role="status" className="type-help">ไม่พบรูปยาสำหรับรายการนี้</p> : null}
    {images?.map((record, recordIndex) => <div key={recordIndex} className="space-y-2">
      <div className="flex flex-wrap gap-3"><DrugPhoto source={record.pill} label="ยาเม็ดเดี่ยว" /><DrugPhoto source={record.pills} label="ยาเม็ดหลายเม็ด" /></div>
      {record.packages.map((pack, packIndex) => <div key={`${pack.tppid}:${packIndex}`} className="border-t border-border pt-2">
        <p className="break-words text-sm font-medium">{pack.tppid} {pack.fsn}</p>
        <p className="type-caption">{[pack.packLevel === null ? null : `ระดับ ${pack.packLevel}`, pack.packSize, pack.subpackUnit, pack.packUnit].filter((value) => value != null).join(" · ")}</p>
        {pack.images.map((variant, index) => <div key={index} className="mt-1 flex flex-wrap gap-3" aria-label={`รูปบรรจุภัณฑ์ชุดที่ ${index + 1}`}>
          {Object.entries(views).map(([view, label]) => <DrugPhoto key={view} source={variant[view as keyof typeof views]} label={label} />)}
        </div>)}
      </div>)}
    </div>)}
  </section>;
}

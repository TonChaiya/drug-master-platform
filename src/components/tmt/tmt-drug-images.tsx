"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ImageRecord } from "@/modules/standards/tmt-parsers";
import { TMT_GENERATION_HEADER } from "@/modules/tmt/generation";

const views = { front: "ด้านหน้า", back: "ด้านหลัง", left: "ด้านซ้าย", right: "ด้านขวา", top: "ด้านบน", bottom: "ด้านล่าง" } as const;

function DrugPhoto({ source, label, endpoint, generation, ready, onThumbnailSettled }: {
  source: string; label: string; endpoint: string; generation: string | null;
  ready: boolean; onThumbnailSettled: () => void;
}) {
  const [size, setSize] = useState<"thumb" | "preview">("thumb");
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  function photoUrl(photo: string, size: string) {
    const query = new URLSearchParams({ photo, size });
    if (generation) query.set("generation", generation);
    return `${endpoint}?${query}`;
  }
  function settle(result: "loaded" | "failed") {
    setState(result);
    if (size === "thumb") onThumbnailSettled();
  }
  return <figure className="min-w-0">
    <figcaption className="type-caption">{label}</figcaption>
    {ready ? <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {state !== "failed" && <img key={`${size}:${attempt}`} src={photoUrl(source, size)} alt={label}
        className={size === "thumb" ? "h-24 max-w-full object-contain" : "max-h-[65vh] max-w-full object-contain"}
        onLoad={() => settle("loaded")} onError={() => settle("failed")} />}
      {state === "loading" && <p role="status" className="type-help">กำลังโหลดรูป…</p>}
      {state === "failed" && <p role="alert" className="type-help">เปิดรูปนี้ไม่ได้ ลองใหม่หรือเปิดรายการรูปยาใหม่</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={state === "loading"} onClick={() => {
          setState("loading");
          if (state === "failed") setAttempt(attempt + 1);
          else setSize(size === "thumb" ? "preview" : "thumb");
        }}>{state === "failed" ? "ลองใหม่" : size === "thumb" ? "ดูภาพขยาย" : "กลับไปที่รูปย่อ"}</Button>
        <a className="type-caption underline" href={photoUrl(source, "original")} target="_blank" rel="noopener noreferrer">เปิดรูปต้นฉบับ</a>
      </div>
    </> : null}
  </figure>;
}

function PhotoGallery({ images, generation, endpoint }: {
  images: ImageRecord[]; generation: string | null; endpoint: string;
}) {
  const [nextThumbnail, setNextThumbnail] = useState(0);
  let position = 0;
  function photo(source: string | null | undefined, label: string) {
    if (!source) return null;
    const index = position++;
    return <DrugPhoto key={source} source={source} label={label} endpoint={endpoint} generation={generation}
      ready={index <= nextThumbnail}
      onThumbnailSettled={() => setNextThumbnail((current) => current === index ? current + 1 : current)} />;
  }

  return images.map((record, recordIndex) => <div key={recordIndex} className="space-y-2">
    <div className="flex flex-wrap gap-3">
      {photo(record.pill, "ยาเม็ดเดี่ยว")}
      {photo(record.pills, "ยาเม็ดหลายเม็ด")}
    </div>
    {record.packages.map((pack, packIndex) => <div key={`${pack.tppid}:${packIndex}`} className="border-t border-border pt-2">
      <p className="break-words text-sm font-medium">{pack.tppid} {pack.fsn}</p>
      <p className="type-caption">{[pack.packLevel === null ? null : `ระดับ ${pack.packLevel}`, pack.packSize, pack.subpackUnit, pack.packUnit].filter((value) => value != null).join(" · ")}</p>
      {pack.images.map((variant, index) => <div key={index} className="mt-1 flex flex-wrap gap-3" aria-label={`รูปบรรจุภัณฑ์ชุดที่ ${index + 1}`}>
        {Object.entries(views).map(([view, label]) => photo(variant[view as keyof typeof views], label))}
      </div>)}
    </div>)}
  </div>);
}

export function TmtDrugImages({ tpuid, generation }: { tpuid: string; generation?: string }) {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [gallery, setGallery] = useState<{ images: ImageRecord[]; generation: string | null }>();
  const [error, setError] = useState<string>();
  const endpoint = `/api/v1/tmt-v2/concepts/${encodeURIComponent(tpuid)}/images`;

  useEffect(() => () => pending.current?.abort(), []);

  async function showImages() {
    if (pending.current || gallery) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const response = await fetch(endpoint, {
        signal: controller.signal, headers: generation ? { [TMT_GENERATION_HEADER]: generation } : {},
      });
      const payload = await response.json() as { ok?: boolean; images?: ImageRecord[]; generation?: string | null; message?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "โหลดรูปยาไม่สำเร็จ");
      setGallery({ images: payload.images ?? [], generation: payload.generation ?? null });
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "โหลดรูปยาไม่สำเร็จ");
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="space-y-2 border-y border-border py-2" aria-label="รูปยา">
    {gallery ? <Button size="sm" onClick={() => setGallery(undefined)}>ปิดรูปยา</Button>
      : <Button size="sm" loading={loading} disabled={loading} onClick={() => void showImages()}>ดูรูปยา</Button>}
    {loading ? <p role="status" className="type-help">กำลังโหลดรูปยา…</p> : null}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    {gallery?.images.length === 0 ? <p role="status" className="type-help">ไม่พบรูปยาสำหรับรายการนี้</p> : null}
    {gallery && <PhotoGallery {...gallery} endpoint={endpoint} />}
  </section>;
}

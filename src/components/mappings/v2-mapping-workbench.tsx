"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { EMPTY_STANDARD_FILTERS, StandardFilterInputs, standardFilterValues, type StandardFilterState } from "@/components/standard-search";
import { TmtResultCard } from "@/components/tmt/tmt-result-card";
import { TtmtResultCard, type TtmtResult } from "@/components/ttmt/ttmt-result-card";
import { Alert, Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, FilterBar, SearchInput, SelectInput } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Pagination, Table, TableMessage, TableScroll, TableSkeleton } from "@/components/ui/table";
import { IconCheck, IconClose, IconLink, IconPill, IconRefresh, IconSearch, IconStandards } from "@/components/ui/icons";
import { TMT_GENERATION_HEADER } from "@/modules/tmt/generation";
import type { TmtConceptDetail } from "@/modules/tmt/detail";
import type { TmtSearchResult } from "@/modules/tmt/browser";
import type { V2WorklistRow } from "@/modules/mappings/v2-worklist";
import { REVIEW_BATCH_LIMIT, type ReviewBatchItem, type ReviewBatchResult } from "@/modules/mappings/review-batch-contract";

type Worklist = { rows: V2WorklistRow[]; total: number; page: number; pageSize: number; pageCount: number; generation?: string };
type LifecycleFilter = "all" | "pending" | "needs_review" | "mapped";
type DrugTypeFilter = "all" | "01" | "10";
type StandardSearchStatus = "idle" | "short" | "loading" | "empty" | "ready" | "error";
type RelatedTpuStatus = "idle" | "loading" | "empty" | "ready" | "error";
const EMPTY: Worklist = { rows: [], total: 0, page: 1, pageSize: 30, pageCount: 1 };
const COLUMNS = 8;

export function mappingStandardSearchUrl(source: "TMT" | "TTMT", filters: StandardFilterState): string {
  const params = new URLSearchParams();
  if (source === "TMT") {
    if (filters.code.trim()) params.set("q", filters.code.trim());
    if (filters.registrationNumber.trim()) params.set("registration", filters.registrationNumber.trim());
  } else {
    params.set("source", "TTMT");
    if (filters.code.trim()) params.set("code", filters.code.trim());
    if (filters.registrationNumber.trim()) params.set("registrationNumber", filters.registrationNumber.trim());
  }
  for (const key of ["tradeName", "genericName", "manufacturer"] as const) {
    if (filters[key].trim()) params.set(key, filters[key].trim());
  }
  if (source === "TMT") params.set("limit", "30");
  return `${source === "TMT" ? "/api/v1/tmt-v2/search" : "/api/v1/mappings/v2/standards"}?${params.toString()}`;
}

function statusLabel(status: V2WorklistRow["status"]): string {
  return status === "needs_review" ? "ต้องตรวจสอบ" : status === "mapped" ? "จับคู่แล้ว" : "คงค้าง";
}
function statusTone(status: V2WorklistRow["status"]): "warning" | "success" | "neutral" {
  return status === "needs_review" ? "warning" : status === "mapped" ? "success" : "neutral";
}

function mappingSourceLabel(source: string | null): string | null {
  if (source === "manual") return "ผู้ใช้จับคู่";
  if (source === "drug_catalog") return "Drug Catalog";
  return source;
}

export function MappedStandardSummary({ row }: { row: V2WorklistRow }) {
  if (!row.standardCode) return <Badge tone="warning" dot>ยังไม่จับคู่</Badge>;
  const primaryName = row.standardActiveIngredient ?? row.standardName;
  const sourceLabel = mappingSourceLabel(row.mappingSource);
  return <>
    <div className="border-l-2 border-primary-200 pl-2.5">
      <div className="cell-code text-xxs text-slate-500">{row.standardCode}</div>
      {primaryName || row.standardStrength ? <div className="font-semibold text-ink">{primaryName ?? "—"}{row.standardStrength ? ` · ${row.standardStrength}` : null}</div> : null}
      {row.standardTradeName ? <div className="type-help">{row.standardTradeName}</div> : null}
      {row.standardDosageForm || row.standardManufacturer ? <div className="type-help">{row.standardDosageForm}{row.standardDosageForm && row.standardManufacturer ? " · " : null}{row.standardManufacturer ? <span className="font-medium text-ink">{row.standardManufacturer}</span> : null}</div> : null}
    </div>
    {sourceLabel ? <div className="type-caption mt-1">ที่มา: {sourceLabel}</div> : null}
  </>;
}

export function isCurrentCandidate(row: V2WorklistRow, source: "TMT" | "TTMT", code: string, level: string): boolean {
  return row.standardSource === source && row.standardCode === code && row.standardLevel === level;
}

export function canBrowseRelatedTpu(level: string): boolean {
  return level === "gpu";
}

export function MappingComparisonContext({ row }: { row: V2WorklistRow }) {
  const standardName = row.standardActiveIngredient ?? row.standardName;
  return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <section className="min-w-0 overflow-hidden rounded-lg border border-primary-100 bg-surface">
      <div className="border-b border-primary-100 bg-primary-50/70 px-3 py-1.5 font-medium text-primary-700">รายการยา JHCIS</div>
      <dl className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 p-2.5 text-xs">
        <dt className="type-caption">รหัสยา</dt><dd className="flex min-w-0 flex-wrap items-center gap-2"><span className="cell-code">{row.drugcode}</span><Badge>{row.drugtype === "10" ? "10 · TTMT" : "01 · TMT"}</Badge></dd>
        <dt className="type-caption">ชื่อยา</dt><dd className="min-w-0 break-words font-semibold text-ink">{row.drugname ?? row.drugnamethai ?? "—"}</dd>
        {row.druggenericname ? <><dt className="type-caption">ชื่อสามัญ</dt><dd className="min-w-0 break-words text-ink">{row.druggenericname}</dd></> : null}
      </dl>
    </section>
    <section className="min-w-0 overflow-hidden rounded-lg border border-primary-100 bg-surface">
      <div className="border-b border-primary-100 bg-primary-50/70 px-3 py-1.5 font-medium text-primary-700">มาตรฐานที่จับคู่ปัจจุบัน</div>
      {row.standardCode ? <dl className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 p-2.5 text-xs">
        <dt className="type-caption">แหล่งข้อมูล / ระดับ</dt><dd className="flex flex-wrap gap-1"><Badge tone={row.standardSource === "TMT" ? "info" : "success"}>{row.standardSource}</Badge>{row.standardLevel ? <Badge>{row.standardLevel.toUpperCase()}</Badge> : null}</dd>
        <dt className="type-caption">รหัสมาตรฐาน</dt><dd className="cell-code min-w-0 break-words">{row.standardCode}</dd>
        {standardName || row.standardStrength ? <><dt className="type-caption">ชื่อมาตรฐาน</dt><dd className="min-w-0 break-words font-semibold text-ink">{standardName ?? "—"}{row.standardStrength ? ` · ${row.standardStrength}` : null}</dd></> : null}
        {row.standardTradeName ? <><dt className="type-caption">ชื่อการค้า</dt><dd className="min-w-0 break-words text-ink">{row.standardTradeName}</dd></> : null}
        {row.standardDosageForm || row.standardManufacturer ? <><dt className="type-caption">รูปแบบ / ผู้ผลิต</dt><dd className="min-w-0 break-words text-ink">{row.standardDosageForm}{row.standardDosageForm && row.standardManufacturer ? " · " : null}{row.standardManufacturer}</dd></> : null}
        {row.mappingSource ? <><dt className="type-caption">ที่มา</dt><dd className="min-w-0 break-words text-ink">{mappingSourceLabel(row.mappingSource)}</dd></> : null}
      </dl> : <div className="p-3"><Badge tone="warning" dot>ยังไม่จับคู่</Badge></div>}
    </section>
  </div>;
}

function CandidateResultsPanel({ count, children }: { count: number; children: ReactNode }) {
  return <section className="mt-2 border-y border-primary-100 bg-primary-50/60 p-2" aria-label="ผลการค้นหามาตรฐาน">
    <header className="mb-1.5 flex flex-wrap items-center justify-between gap-2 px-1"><h4 className="flex items-center gap-2 type-card-title text-primary-800"><IconStandards size={16} />ผลการค้นหามาตรฐาน</h4><span className="type-caption tabular-nums">พบ {count.toLocaleString("th-TH")} รายการ</span></header>
    <div className="divide-y divide-primary-100 bg-surface">{children}</div>
  </section>;
}

export function V2MappingWorkbench({ reconcileAvailable }: { reconcileAvailable: boolean }) {
  const { push } = useToast();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<LifecycleFilter>("pending");
  const [drugType, setDrugType] = useState<DrugTypeFilter>("all");
  const [page, setPage] = useState(1);
  const [worklist, setWorklist] = useState<Worklist>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<V2WorklistRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewSelection, setReviewSelection] = useState<Record<string, ReviewBatchItem>>({});
  const [reviewResult, setReviewResult] = useState<ReviewBatchResult | null>(null);
  const [standardFilters, setStandardFilters] = useState<StandardFilterState>(EMPTY_STANDARD_FILTERS);
  const [standardSearchStatus, setStandardSearchStatus] = useState<StandardSearchStatus>("idle");
  const [candidateGeneration, setCandidateGeneration] = useState<string>();
  const [tmtRows, setTmtRows] = useState<TmtSearchResult[]>([]);
  const [ttmtRows, setTtmtRows] = useState<TtmtResult[]>([]);
  const [detail, setDetail] = useState<TmtConceptDetail | null>(null);
  const [detailTargetId, setDetailTargetId] = useState<string | null>(null);
  const [detailStatus, setDetailStatus] = useState<RelatedTpuStatus>("idle");
  const chooserRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);
  const standardRequestIdRef = useRef(0);

  useEffect(() => { chooserRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [selected]);
  const load = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    const params = new URLSearchParams({ status, drugType, page: String(page), pageSize: "30" });
    if (query.trim()) params.set("query", query.trim());
    try {
      const response = await fetch(`/api/v1/mappings/v2/worklist?${params.toString()}`);
      const payload = (await response.json()) as { ok?: boolean; message?: string } & Partial<Worklist>;
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "โหลดรายการยาไม่สำเร็จ");
      if (requestId !== requestIdRef.current) return;
      setFailed(false);
      if (page > (payload.pageCount ?? 1)) setPage(payload.pageCount ?? 1);
      setWorklist({ rows: payload.rows ?? [], total: payload.total ?? 0, page: payload.page ?? 1, pageSize: payload.pageSize ?? 30, pageCount: payload.pageCount ?? 1, generation: payload.generation });
    } catch (error) {
      if (requestId === requestIdRef.current) {
        setFailed(true);
        push("error", error instanceof Error ? error.message : "โหลดรายการยาไม่สำเร็จ");
      }
    } finally { if (requestId === requestIdRef.current) setLoading(false); }
  }, [drugType, page, push, query, status]);
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer); }, [load]);

  function openChooser(row: V2WorklistRow) {
    setCandidateGeneration(undefined);
    setSelected(selected?.sourceDrugId === row.sourceDrugId ? null : row);
    standardRequestIdRef.current += 1;
    setStandardFilters(EMPTY_STANDARD_FILTERS); setStandardSearchStatus("idle"); setTmtRows([]); setTtmtRows([]); setDetail(null); setDetailTargetId(null); setDetailStatus("idle");
  }
  const searchStandards = useCallback(async () => {
    const values = standardFilterValues(standardFilters);
    const requestId = standardRequestIdRef.current + 1;
    standardRequestIdRef.current = requestId;
    if (!selected || values.length === 0) {
      setStandardSearchStatus("idle"); setTmtRows([]); setTtmtRows([]); setDetail(null); setDetailTargetId(null); setDetailStatus("idle");
      return;
    }
    if (values.some((value) => value.length < 2)) {
      setStandardSearchStatus("short"); setTmtRows([]); setTtmtRows([]); setDetail(null); setDetailTargetId(null); setDetailStatus("idle");
      return;
    }
    const source = selected.drugtype === "10" ? "TTMT" : "TMT";
    setStandardSearchStatus("loading");
    setTmtRows([]); setTtmtRows([]); setDetail(null); setDetailTargetId(null); setDetailStatus("idle");
    try {
      const generation = source === "TMT" ? worklist.generation : undefined;
      const response = await fetch(mappingStandardSearchUrl(source, standardFilters), {
        headers: generation ? { [TMT_GENERATION_HEADER]: generation } : {},
      });
      if (source === "TMT") {
        const payload = (await response.json()) as { ok?: boolean; rows?: TmtSearchResult[]; message?: string; generation?: string };
        if (!response.ok || !payload.ok) throw new Error(payload.message ?? "ค้นหา TMT ไม่สำเร็จ");
        if (requestId !== standardRequestIdRef.current) return;
        setCandidateGeneration(payload.generation);
        setTmtRows(payload.rows ?? []); setTtmtRows([]);
        setStandardSearchStatus((payload.rows ?? []).length > 0 ? "ready" : "empty");
      } else {
        const payload = (await response.json()) as { ok?: boolean; rows?: TtmtResult[]; message?: string };
        if (!response.ok || !payload.ok) throw new Error(payload.message ?? "ค้นหา TTMT ไม่สำเร็จ");
        if (requestId !== standardRequestIdRef.current) return;
        setTtmtRows(payload.rows ?? []); setTmtRows([]);
        setStandardSearchStatus((payload.rows ?? []).length > 0 ? "ready" : "empty");
      }
      setDetail(null);
    } catch (error) {
      if (requestId !== standardRequestIdRef.current) return;
      setStandardSearchStatus("error");
      push("error", error instanceof Error ? error.message : "ค้นหามาตรฐานไม่สำเร็จ");
    }
  }, [push, selected, standardFilters, worklist.generation]);
  useEffect(() => { const timer = setTimeout(() => void searchStandards(), 300); return () => clearTimeout(timer); }, [searchStandards]);
  function clearStandardFilters() {
    standardRequestIdRef.current += 1;
    setStandardFilters(EMPTY_STANDARD_FILTERS); setStandardSearchStatus("idle"); setTmtRows([]); setTtmtRows([]); setDetail(null); setDetailTargetId(null); setDetailStatus("idle");
  }
  async function openRelatedTpu(tmtId: string) {
    const requestId = standardRequestIdRef.current;
    setBusy(`detail:${tmtId}`); setDetailTargetId(tmtId); setDetailStatus("loading"); setDetail(null);
    try {
      const response = await fetch(`/api/v1/tmt-v2/concepts/${encodeURIComponent(tmtId)}?depth=1&maxNodes=50`, {
        headers: candidateGeneration ? { [TMT_GENERATION_HEADER]: candidateGeneration } : {},
      });
      const payload = (await response.json()) as { ok?: boolean; detail?: TmtConceptDetail; message?: string };
      if (!response.ok || !payload.ok || !payload.detail) throw new Error(payload.message ?? "โหลด TPU ที่เกี่ยวข้องไม่สำเร็จ");
      if (requestId !== standardRequestIdRef.current) return;
      setDetail(payload.detail); setDetailStatus(payload.detail.relatedTpu.length > 0 ? "ready" : "empty");
    } catch (error) { if (requestId !== standardRequestIdRef.current) return; setDetailStatus("error"); push("error", error instanceof Error ? error.message : "โหลด TPU ที่เกี่ยวข้องไม่สำเร็จ"); }
    finally { setBusy(null); }
  }
  async function save(row: V2WorklistRow, source: "TMT" | "TTMT", code: string, level: string, confirmReview = false) {
    setBusy(row.sourceDrugId);
    try {
      const generation = source === "TMT" ? confirmReview ? worklist.generation : candidateGeneration : undefined;
      const headers = { "Content-Type": "application/json", ...(generation ? { [TMT_GENERATION_HEADER]: generation } : {}) };
      const response = await fetch("/api/v1/mappings/v2", { method: "POST", headers, body: JSON.stringify({ sourceDrugId: row.sourceDrugId, standardSource: source, standardCode: code, standardLevel: level, confirmReview }) });
      const payload = (await response.json()) as { ok?: boolean; message?: string; updateFlag?: string; reviewNoop?: boolean };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "บันทึกการจับคู่ไม่สำเร็จ");
      push("ok", confirmReview ? (payload.reviewNoop ? "รายการนี้ได้รับการยืนยันไว้แล้ว" : `ตรวจสอบและยืนยัน ${row.drugcode} แล้ว`) : `บันทึก ${row.drugcode} → ${code} แล้ว (UPDATEFLAG ${payload.updateFlag ?? "—"})`);
      setSelected(null); setReviewSelection({}); await load();
    } catch (error) { push("error", error instanceof Error ? error.message : "บันทึกการจับคู่ไม่สำเร็จ"); }
    finally { setBusy(null); }
  }
  async function reconcile() {
    setBusy("reconcile");
    try {
      const response = await fetch("/api/v1/mappings/reconcile", { method: "POST" });
      const payload = (await response.json()) as { ok?: boolean; message?: string; created?: number; updated?: number; needsReview?: number; skippedNoStandard?: number; skippedTypeMismatch?: number };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "จับคู่อัตโนมัติไม่สำเร็จ");
      push("ok", `สร้าง ${payload.created?.toLocaleString("th-TH")} · อัปเดต ${payload.updated?.toLocaleString("th-TH")} · ต้องตรวจสอบ ${payload.needsReview?.toLocaleString("th-TH")} · ไม่พบมาตรฐาน ${payload.skippedNoStandard?.toLocaleString("th-TH")} · ชนิดไม่ตรง ${payload.skippedTypeMismatch?.toLocaleString("th-TH")}`);
      setReviewSelection({});
      await load();
    } catch (error) { push("error", error instanceof Error ? error.message : "จับคู่อัตโนมัติไม่สำเร็จ"); }
    finally { setBusy(null); }
  }
  function changeWorklistFilters() {
    requestIdRef.current += 1;
    setLoading(true);
    setReviewSelection({});
    setReviewResult(null);
    setPage(1);
  }
  function resetFilters() { changeWorklistFilters(); setQuery(""); setStatus("pending"); setDrugType("all"); }

  function selectReviewRows(rows: V2WorklistRow[], checked: boolean) {
    const next = { ...reviewSelection };
    for (const row of rows) {
      if (!checked) delete next[row.sourceDrugId];
      else next[row.sourceDrugId] ??= {
        sourceDrugId: row.sourceDrugId, review: row.review ?? null,
        ...(row.review?.standardSource === "TMT" && worklist.generation ? { generation: worklist.generation } : {}),
      };
    }
    if (Object.keys(next).length > REVIEW_BATCH_LIMIT) {
      push("error", `ยืนยันได้ครั้งละไม่เกิน ${REVIEW_BATCH_LIMIT} รายการ`);
      return;
    }
    setReviewSelection(next);
  }

  async function acknowledgeReviews(allMatching: boolean) {
    setBusy("review-batch");
    try {
      const send = (data: object) => fetch("/api/v1/mappings/v2/review", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      let items = Object.values(reviewSelection);
      if (allMatching) {
        const response = await send({ action: "preview", query: query.trim(), drugType });
        const payload = await response.json() as { ok?: boolean; total: number; items: ReviewBatchItem[]; message?: string };
        if (!response.ok || !payload.ok) throw new Error(payload.message ?? "โหลดรายการที่จะยืนยันไม่สำเร็จ");
        if (payload.total > REVIEW_BATCH_LIMIT) {
          throw new Error(`พบ ${payload.total.toLocaleString("th-TH")} รายการ ยืนยันได้ครั้งละไม่เกิน ${REVIEW_BATCH_LIMIT} รายการ กรุณากรองเพิ่มหรือเลือกบางรายการ`);
        }
        items = payload.items;
      }
      if (items.length === 0) {
        await load();
        return;
      }
      const scope = allMatching ? "ทุกหน้าที่ตรงตัวกรอง" : "ที่เลือก";
      if (!window.confirm(`ยืนยันว่าตรวจสอบแล้ว ${items.length.toLocaleString("th-TH")} รายการ${scope}? ระบบจะข้ามรายการที่เปลี่ยนหรือยืนยันไม่ได้`)) return;
      setReviewResult(null);
      const response = await send({ action: "confirm", items });
      const payload = await response.json() as { ok?: boolean; message?: string } & ReviewBatchResult;
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "ยืนยันหลายรายการไม่สำเร็จ");
      setReviewResult({ confirmed: payload.confirmed, skipped: payload.skipped, failed: payload.failed });
      setReviewSelection({});
      setSelected(null);
      await load();
    } catch (error) {
      push("error", error instanceof Error ? error.message : "ยืนยันหลายรายการไม่สำเร็จ");
    } finally { setBusy(null); }
  }

  const filtered = Boolean(query.trim()) || status !== "pending" || drugType !== "all";
  const reviewRows = status === "needs_review" ? worklist.rows.filter((row) => row.status === "needs_review") : [];
  const allPageSelected = reviewRows.length > 0 && reviewRows.every((row) => reviewSelection[row.sourceDrugId]);
  const selectedCount = Object.keys(reviewSelection).length;
  const reviewBlocked = busy !== null || loading || failed;
  return <div className="space-y-3.5">
    <Card><CardBody><FilterBar actions={<><Button size="sm" icon={<IconClose size={13} />} disabled={!filtered || busy === "review-batch"} onClick={resetFilters}>ล้างตัวกรอง</Button>{reconcileAvailable ? <Button size="sm" variant="primary" icon={<IconRefresh size={13} />} loading={busy === "reconcile"} disabled={busy !== null} onClick={() => void reconcile()}>จับคู่อัตโนมัติจาก Drug Catalog</Button> : <span className="type-help max-w-52">จับคู่อัตโนมัติยังไม่พร้อม — ยังจับคู่ด้วยตนเองได้</span>}</>}>
      <Field label="ค้นหารายการยา" htmlFor="mapping-v2-worklist-query" className="min-w-52 flex-1"><SearchInput id="mapping-v2-worklist-query" placeholder="รหัสยา หรือชื่อยา" value={query} autoComplete="off" disabled={busy === "review-batch"} onChange={(event) => { changeWorklistFilters(); setQuery(event.target.value); }} /></Field>
      <Field label="สถานะ" htmlFor="mapping-v2-worklist-status"><SelectInput id="mapping-v2-worklist-status" className="w-32" value={status} disabled={busy === "review-batch"} onChange={(event) => { changeWorklistFilters(); setStatus(event.target.value as LifecycleFilter); }}><option value="pending">คงค้าง</option><option value="needs_review">ต้องตรวจสอบ</option><option value="mapped">จับคู่แล้ว</option><option value="all">ทั้งหมด</option></SelectInput></Field>
      <Field label="ประเภท" htmlFor="mapping-v2-worklist-type"><SelectInput id="mapping-v2-worklist-type" className="w-32" value={drugType} disabled={busy === "review-batch"} onChange={(event) => { changeWorklistFilters(); setDrugType(event.target.value as DrugTypeFilter); }}><option value="all">ทั้งหมด</option><option value="01">01 · TMT</option><option value="10">10 · TTMT</option></SelectInput></Field>
    </FilterBar></CardBody></Card>
    <Card><CardHeader title="รายการยาจาก JHCIS" description="ค้นหา กรอง และจับคู่ด้วยมาตรฐาน TMT/TTMT ตามชนิดยา" actions={<span className="type-caption tabular-nums" role="status" aria-live="polite">{loading ? "กำลังโหลด…" : `${worklist.total.toLocaleString("th-TH")} รายการ`}</span>} /><CardBody flush className="pt-3">
      {status === "needs_review" ? <div className="space-y-2 border-b border-border px-3 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={reviewBlocked || !reviewRows.length} onClick={() => selectReviewRows(reviewRows, !allPageSelected)}>{allPageSelected ? "ยกเลิกเลือกหน้านี้" : "เลือกหน้านี้"}</Button>
          <Button size="sm" disabled={reviewBlocked || selectedCount === 0} variant="primary" onClick={() => void acknowledgeReviews(false)}>ยืนยันที่เลือก ({selectedCount})</Button>
          <Button size="sm" disabled={reviewBlocked || worklist.total === 0} loading={busy === "review-batch"} onClick={() => void acknowledgeReviews(true)}>ยืนยันทุกหน้าที่ตรงตัวกรอง</Button>
          {selectedCount > 0 ? <Button size="sm" variant="ghost" disabled={reviewBlocked} onClick={() => setReviewSelection({})}>ล้างรายการที่เลือก</Button> : null}
        </div>
        {reviewResult ? <p className="type-caption tabular-nums" role="status">ยืนยันแล้ว {reviewResult.confirmed} · ข้าม {reviewResult.skipped} · ไม่สำเร็จ {reviewResult.failed}</p> : null}
      </div> : null}
      {failed ? <ErrorState title="โหลดรายการยาไม่สำเร็จ" description="ระบบดึงรายการยาจากฐานข้อมูลไม่ได้ในขณะนี้ ตัวกรองที่เลือกไว้ยังคงอยู่" onRetry={() => void load()} /> : <TableScroll className="[container-type:inline-size]"><Table><thead><tr><th>รหัสยา JHCIS</th><th>ชื่อยาใน JHCIS</th><th>ชนิด</th><th>มาตรฐานปัจจุบัน</th><th>แหล่ง / ระดับ</th><th>FLAG</th><th>สถานะ</th><th className="w-0">การทำงาน</th></tr></thead>
        {loading && worklist.rows.length === 0 ? <TableSkeleton rows={8} columns={COLUMNS} /> : <tbody>{worklist.rows.length === 0 ? <TableMessage colSpan={COLUMNS}><EmptyState compact icon={filtered ? <IconSearch size={18} /> : <IconPill size={18} />} title={filtered ? "ไม่พบรายการตามตัวกรองนี้" : "ยังไม่มีรายการยาที่คงค้าง"} description={filtered ? "ลองลดเงื่อนไขลง หรือเปลี่ยนสถานะเป็น “ทั้งหมด”" : "รายการยาจะปรากฏหลัง Agent ดึงข้อมูลจาก JHCIS"} action={filtered ? <Button size="sm" icon={<IconClose size={13} />} onClick={resetFilters}>ล้างตัวกรอง</Button> : null} /></TableMessage> : worklist.rows.map((row) => {
          const open = selected?.sourceDrugId === row.sourceDrugId;
          return <Fragment key={row.sourceDrugId}><tr className={open ? "row-selected" : undefined}><td className="cell-code"><div className="flex items-center gap-2">{status === "needs_review" && row.status === "needs_review" ? <input type="checkbox" className="size-5 shrink-0 accent-primary-600" aria-label={`เลือกรายการ ${row.drugcode}`} checked={Boolean(reviewSelection[row.sourceDrugId])} disabled={reviewBlocked} onChange={(event) => selectReviewRows([row], event.target.checked)} /> : null}{row.drugcode}</div></td><td className="max-w-56"><div className="font-medium">{row.drugname ?? row.drugnamethai ?? "—"}</div>{row.druggenericname ? <div className="type-help">{row.druggenericname}</div> : null}</td><td><Badge>{row.drugtype === "10" ? "10 · TTMT" : "01 · TMT"}</Badge></td><td className="max-w-72"><MappedStandardSummary row={row} /></td><td>{row.standardSource ? <div className="flex flex-wrap gap-1"><Badge tone={row.standardSource === "TMT" ? "info" : "success"}>{row.standardSource}</Badge><Badge>{row.standardLevel?.toUpperCase()}</Badge></div> : <span className="type-caption">—</span>}</td><td>{row.updateFlag ? <Badge>{row.updateFlag}</Badge> : <span className="type-caption">—</span>}</td><td className="max-w-56"><Badge tone={statusTone(row.status)} dot>{statusLabel(row.status)}</Badge>{row.statusReason ? <div className="type-help mt-1">{row.statusReason}</div> : null}</td><td><Button size="sm" variant={open ? "secondary" : row.standardCode ? "ghost" : "outline"} icon={open ? <IconClose size={13} /> : <IconLink size={13} />} disabled={busy !== null && busy !== row.sourceDrugId} loading={busy === row.sourceDrugId} onClick={() => openChooser(row)}>{open ? "ปิด" : row.standardCode ? "แก้ไข" : "จับคู่"}</Button></td></tr>
            {open ? <tr className="hover:bg-transparent"><td colSpan={COLUMNS} className="border-b-0 bg-primary-50/40 p-0"><div ref={chooserRef} className="w-full border-y border-primary-200 bg-surface px-3 py-3 sticky left-0 max-w-[100cqw]"><div className="mx-auto w-full max-w-7xl"><div className="flex flex-wrap items-start justify-between gap-2"><div className="flex min-w-0 items-start gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-700"><IconLink size={18} /></span><div className="min-w-0"><h3 className="type-card-title">เลือกมาตรฐานให้ <span className="cell-code">{row.drugcode}</span> — {row.drugname ?? row.drugnamethai ?? ""}</h3><p className="type-help mt-0.5">จับคู่รายการยา JHCIS กับมาตรฐาน {row.drugtype === "10" ? "TTMT" : "TMT"} ที่เหมาะสม</p></div></div><Button size="sm" icon={<IconClose size={13} />} onClick={() => setSelected(null)}>ปิด</Button></div>
              <MappingComparisonContext row={row} />
              {row.status === "needs_review" && row.standardSource && row.standardCode && row.standardLevel ? <Alert tone="warning" className="mt-3" title="รายการนี้ต้องยืนยันหลังตรวจสอบ"><div className="flex flex-wrap items-center justify-between gap-2"><span>{row.statusReason}</span><Button size="sm" variant="primary" disabled={busy !== null} loading={busy === row.sourceDrugId} onClick={() => void save(row, row.standardSource!, row.standardCode!, row.standardLevel!, true)}>บันทึกและยืนยันว่าตรวจสอบแล้ว</Button></div></Alert> : null}
              <div className="mt-2.5 grid gap-2 px-1 sm:grid-cols-2 xl:grid-cols-[minmax(8rem,0.75fr)_minmax(12rem,1.15fr)_minmax(12rem,1.15fr)_minmax(11rem,1fr)_minmax(9rem,0.8fr)_auto] xl:items-end" aria-label="ตัวกรองค้นหามาตรฐาน">
                <StandardFilterInputs
                  filters={standardFilters}
                  idPrefix={`mapping-standard-${row.sourceDrugId}`}
                  onChange={(key, value) => setStandardFilters((current) => ({ ...current, [key]: value }))}
                  onClear={clearStandardFilters}
                />
              </div>
              <p className="type-caption mt-2" role="status" aria-live="polite">
                {standardSearchStatus === "idle" && "พิมพ์อย่างน้อย 2 ตัวอักษรในช่องใดช่องหนึ่งเพื่อค้นหา"}
                {standardSearchStatus === "short" && "ต้องพิมพ์อย่างน้อย 2 ตัวอักษรในทุกช่องที่กรอก"}
                {standardSearchStatus === "loading" && "กำลังค้นหา…"}
                {standardSearchStatus === "empty" && "ไม่พบรายการที่ตรงกับตัวกรอง"}
                {standardSearchStatus === "ready" && `พบ ${(row.drugtype === "10" ? ttmtRows : tmtRows).length.toLocaleString("th-TH")} รายการ`}
              </p>
              {standardSearchStatus === "error" ? <div className="mt-2 rounded-lg border border-border"><ErrorState compact title="ค้นหามาตรฐานไม่สำเร็จ" description="ระบบติดต่อคลังมาตรฐานไม่ได้ ตัวกรองที่กรอกไว้ยังคงอยู่" onRetry={() => void searchStandards()} /></div> : null}
              {standardSearchStatus === "loading" ? <div className="mt-3 grid gap-2 sm:grid-cols-2" role="status" aria-label="กำลังโหลดผลค้นหา"><div className="h-28 animate-pulse rounded-lg bg-slate-100" /><div className="hidden h-28 animate-pulse rounded-lg bg-slate-100 sm:block" /></div> : null}
              {standardSearchStatus === "empty" ? <div className="mt-3 rounded-lg border border-border"><EmptyState compact icon={<IconSearch size={18} />} title="ไม่พบรายการที่ตรงกับตัวกรอง" description="ลองลดจำนวนตัวกรองหรือใช้คำค้นอื่น" /></div> : null}
              {standardSearchStatus === "ready" && (row.drugtype === "01" ? <CandidateResultsPanel count={tmtRows.length}>{tmtRows.map((item) => {
                const current = isCurrentCandidate(row, "TMT", item.tmtId, item.level);
                const detailOpen = detailTargetId === item.tmtId;
                return <Fragment key={item.tmtId}><TmtResultCard comparison current={current} result={{ level: item.level, tmtId: item.tmtId, name: item.endpointFsn ?? item.conceptFsn, activeIngredient: item.activeIngredient, strength: item.strength, dosageForm: item.dosageForm, tradeName: item.tradeName, manufacturer: item.manufacturer, registrationNumber: item.registrationNumber, registrationConflict: item.registrationConflict, status: item.status, mappingEligible: item.mappingEligible, mappingEligibilityReason: item.mappingEligibilityReason }}>{canBrowseRelatedTpu(item.level) ? <Button size="sm" loading={busy === `detail:${item.tmtId}`} disabled={busy !== null && busy !== `detail:${item.tmtId}`} onClick={() => void openRelatedTpu(item.tmtId)}>ดู TPU ที่เกี่ยวข้อง</Button> : null}<Button size="sm" icon={<IconCheck size={13} />} variant={current ? "secondary" : "primary"} disabled={!item.mappingEligible || busy !== null} onClick={() => void save(row, "TMT", item.tmtId, item.level)}>{current ? "เลือกอยู่" : "เลือก"}</Button></TmtResultCard>
                  {detailOpen ? <section className="rounded-md border border-primary-200 bg-primary-50/30 p-2.5" aria-label={`TPU ที่เกี่ยวข้องกับ GPU ${item.tmtId}`}><h5 className="type-card-title">TPU ที่เกี่ยวข้องกับ GPU <span className="cell-code">{item.tmtId}</span></h5>
                    {detailStatus === "loading" ? <p className="type-help mt-2" role="status">กำลังโหลด TPU ที่เกี่ยวข้อง…</p> : null}
                    {detailStatus === "error" ? <div className="mt-2 rounded-md border border-border bg-surface"><ErrorState compact title="โหลด TPU ที่เกี่ยวข้องไม่สำเร็จ" description="ลองใหม่อีกครั้งโดยข้อมูลการค้นหาเดิมยังคงอยู่" onRetry={() => void openRelatedTpu(item.tmtId)} /></div> : null}
                    {detailStatus === "empty" ? <div className="mt-2 rounded-md border border-border bg-surface"><EmptyState compact title="ไม่พบ TPU ที่เกี่ยวข้อง" description="GPU นี้ยังไม่มีรายการ TPU สำหรับเลือก" /></div> : null}
                    {detailStatus === "ready" && detail ? <div className="mt-2 space-y-1.5">{detail.relatedTpu.map((related) => {
                      const relatedCurrent = isCurrentCandidate(row, "TMT", related.tmtId, "tpu");
                      return <TmtResultCard key={related.tmtId} comparison current={relatedCurrent} result={{ level: "tpu", tmtId: related.tmtId, name: related.endpointFsn ?? related.conceptFsn, tradeName: related.tradeName, manufacturer: related.manufacturer, registrationNumber: related.registrationNumber, registrationConflict: related.registrationConflict, status: related.status, mappingEligible: related.mappingEligible, mappingEligibilityReason: related.mappingEligibilityReason }}><Button size="sm" icon={<IconCheck size={13} />} variant={relatedCurrent ? "secondary" : "primary"} disabled={!related.mappingEligible || busy !== null} onClick={() => void save(row, "TMT", related.tmtId, "tpu")}>{relatedCurrent ? "เลือกอยู่" : "เลือก TPU"}</Button></TmtResultCard>;
                    })}</div> : null}
                  </section> : null}</Fragment>;
              })}</CandidateResultsPanel> : <CandidateResultsPanel count={ttmtRows.length}>{ttmtRows.map((item) => {
                const current = isCurrentCandidate(row, "TTMT", item.code, "product");
                return <TtmtResultCard key={item.code} comparison current={current} result={item}><Button size="sm" icon={<IconCheck size={13} />} variant={current ? "secondary" : "primary"} disabled={!item.active || busy !== null} onClick={() => void save(row, "TTMT", item.code, "product")}>{current ? "เลือกอยู่" : "เลือก"}</Button></TtmtResultCard>;
              })}</CandidateResultsPanel>)}
            </div></div></td></tr> : null}</Fragment>;
        })}</tbody>}</Table></TableScroll>}
    </CardBody><Pagination page={worklist.page} pageCount={worklist.pageCount} total={worklist.total} disabled={loading || busy === "review-batch"} onPageChange={setPage} /></Card>
  </div>;
}

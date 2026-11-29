import { createHash } from "node:crypto";
import tls from "node:tls";
import {
  isTmtCalendarDate,
  parseAtcResponse,
  parseConceptResponse,
  parseGpResponse,
  parseGppResponse,
  parseGpuResponse,
  parseImageListResponse,
  parseImageResponse,
  parseMasterTmtResponse,
  parseNlemResponse,
  parseRegnoResponse,
  parseRelationshipResponse,
  parseSubsResponse,
  parseTokenResponse,
  parseTpResponse,
  parseTppResponse,
  parseTpuResponse,
  parseVersionResponse,
  parseVtmResponse,
  TmtResponseError,
  type AtcRecord,
  type ConceptRecord,
  type GpRecord,
  type GppRecord,
  type GpuRecord,
  type ImageListRecord,
  type ImageRecord,
  type MasterTmtRecord,
  type NlemRecord,
  type RegnoRecord,
  type RelationshipRecord,
  type SubsRecord,
  type TpRecord,
  type TppRecord,
  type TpuRecord,
  type VtmRecord,
} from "./tmt-parsers";
/**
 * TMT API adapter.
 *
 * Credentials come from the admin screen (encrypted in app_settings) and fall
 * back to TMT_API_* environment variables. They are server-only and never
 * appear in any returned value or error message. Token responses are cached in memory for the life of the process —
 * docs/SPEC.md forbids writing them to the function filesystem.
 */

export interface TmtVersionResult {
  ok: boolean;
  tmtVersion: string | null;
  httpStatus: number | null;
  latencyMs: number;
  errorCode: string | null;
  message: string;
}

import { resolveTmtCredentials, type TmtCredentials } from "./tmt-credentials";

type FetchLike = typeof fetch;

export class RemoteResponseError extends Error {
  constructor(
    readonly status: number,
    readonly stage: string,
    readonly retryAfterMs: number | null = null,
    readonly authenticationHandled = false,
  ) {
    super(`TMT ${stage} returned HTTP ${status}`);
  }
}

class InvalidJsonError extends TmtResponseError {}

export { TmtResponseError } from "./tmt-parsers";

function retryAfterMs(response: Response): number | null {
  const value = response.headers.get("Retry-After")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
}

export class TmtApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "TmtApiError";
  }
}

function resultError(startedAt: number, error: unknown): TmtVersionResult {
  const latencyMs = Math.max(0, Date.now() - startedAt);
  if (error instanceof RemoteResponseError) {
    if (error.status === 401 || error.status === 403) {
      return { ok: false, tmtVersion: null, httpStatus: error.status, latencyMs, errorCode: "TMT_AUTH", message: "TMT API ปฏิเสธ credential" };
    }
    if (error.status >= 500) {
      return { ok: false, tmtVersion: null, httpStatus: error.status, latencyMs, errorCode: "TMT_REMOTE_5XX", message: "TMT API ขัดข้องชั่วคราว" };
    }
    return { ok: false, tmtVersion: null, httpStatus: error.status, latencyMs, errorCode: "TMT_REMOTE_HTTP", message: "TMT API ตอบกลับด้วยสถานะที่ไม่สำเร็จ" };
  }
  if (error instanceof InvalidJsonError) {
    return { ok: false, tmtVersion: null, httpStatus: null, latencyMs, errorCode: "TMT_INVALID_JSON", message: "TMT API ส่ง JSON ที่อ่านไม่ได้" };
  }
  if (error instanceof TmtResponseError) {
    return { ok: false, tmtVersion: null, httpStatus: null, latencyMs, errorCode: "TMT_INVALID_RESPONSE", message: "TMT API ส่งข้อมูลไม่ครบตามรูปแบบ" };
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return { ok: false, tmtVersion: null, httpStatus: null, latencyMs, errorCode: "TMT_TIMEOUT", message: "TMT API ตอบกลับเกินเวลาที่กำหนด" };
  }
  return { ok: false, tmtVersion: null, httpStatus: null, latencyMs, errorCode: "TMT_NETWORK", message: "เชื่อมต่อ TMT API ไม่สำเร็จ" };
}

const MAX_IMAGE_RESPONSE_BYTES = 32 * 1024 * 1024;

async function readJson(response: Response, maxBytes?: number): Promise<unknown> {
  try {
    if (maxBytes === undefined) return await response.json();
    const reader = response.body?.getReader();
    if (!reader) throw new InvalidJsonError();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      if (Number(response.headers.get("Content-Length")) > maxBytes) throw imageTooLarge();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) throw imageTooLarge();
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
    } finally {
      void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch (error) {
    if (error instanceof TmtApiError || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) throw error;
    if (error instanceof TypeError) throw new TmtApiError("TMT_NETWORK", "เชื่อมต่อ TMT API ไม่สำเร็จ");
    throw new InvalidJsonError();
  }
}

function imageTooLarge() {
  return new TmtApiError("TMT_IMAGE_TOO_LARGE", "ข้อมูลรูปยามีขนาดเกินกำหนด");
}

function secureBaseUrl(baseUrl: string): string {
  const url = URL.parse(baseUrl);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash
    || !["TLSv1.2", "TLSv1.3"].includes(tls.DEFAULT_MIN_VERSION) || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new TmtApiError("TMT_TLS", "TMT API ต้องใช้ HTTPS พร้อมการตรวจสอบใบรับรอง");
  }
  return url.href.replace(/\/+$/, "");
}

async function postTmt(fetcher: FetchLike, url: string, payload: Record<string, unknown>, signal: AbortSignal, token?: string): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  try {
    return await fetcher(url, { method: "POST", headers, body: JSON.stringify(payload), cache: "no-store", redirect: "manual", signal });
  } catch (error) {
    if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
      throw new TmtApiError("TMT_TIMEOUT", "TMT API ตอบกลับเกินเวลาที่กำหนด");
    }
    const cause = error instanceof Error ? error.cause ?? error : null;
    const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : null;
    if (typeof code === "string" && /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
      throw new TmtApiError("TMT_TLS", "ตรวจสอบ TLS certificate ของ TMT API ไม่สำเร็จ");
    }
    throw new TmtApiError("TMT_NETWORK", "เชื่อมต่อ TMT API ไม่สำเร็จ");
  }
}

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TmtResponseError();
  return value as Record<string, unknown>;
}

interface CachedToken {
  token: string;
  expiresAt: number;
  /** Identifies the credential the token was issued for, so an admin changing
   * the username, password or base URL cannot keep using the old token. */
  fingerprint: string;
}

let cachedToken: CachedToken | null = null;
const pendingTokens = new Map<string, Promise<CachedToken>>();

function fingerprint(credentials: TmtCredentials): string {
  return createHash("sha256").update(`${credentials.baseUrl}
${credentials.username}
${credentials.password}`).digest("hex");
}

async function requireCredentials(): Promise<TmtCredentials> {
  const credentials = await resolveTmtCredentials();
  if (!credentials) throw new TmtApiError("TMT_CONFIG_MISSING", "ยังไม่ได้ตั้งค่า TMT credential ฝั่ง server");
  return credentials;
}

/** Clears the in-memory token cache. Exposed for tests. */
export function resetTmtTokenCache(): void {
  cachedToken = null;
  pendingTokens.clear();
}

function tokenTimestamp(value: string): { instant: number; explicitOffset: boolean } {
  const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:[.:](\d{1,3}))?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (match && isTmtCalendarDate(match[1])) {
    const instant = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${(match[5] ?? "").padEnd(3, "0")}${match[6] ?? "Z"}`);
    if (Number.isFinite(instant)) return { instant, explicitOffset: Boolean(match[6]) };
  }
  throw new TmtResponseError();
}

async function requestToken(fetcher: FetchLike, baseUrl: string, { username, password }: TmtCredentials, identity: string, signal: AbortSignal): Promise<CachedToken> {
  const response = await postTmt(fetcher, `${baseUrl}/token`, { username, password }, AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new RemoteResponseError(response.status, "token", retryAfterMs(response), true);
  }
  const body = parseTokenResponse(await readJson(response));
  const created = tokenTimestamp(body.create);
  const expires = tokenTimestamp(body.expire);
  if (created.explicitOffset !== expires.explicitOffset || expires.instant <= created.instant
    || (expires.explicitOffset && expires.instant <= Date.now())) throw new TmtResponseError();
  // Offset-free timestamps are compared as wall-clock values only. Use this freshly issued token
  // for the current request, but never infer its absolute expiry or cache it for later requests.
  return { token: body.token, expiresAt: expires.explicitOffset ? expires.instant : 0, fingerprint: identity };
}

async function fetchToken(fetcher: FetchLike, baseUrl: string, credentials: TmtCredentials, signal: AbortSignal): Promise<CachedToken> {
  const identity = fingerprint(credentials);
  if (cachedToken?.fingerprint === identity && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken;
  const existing = pendingTokens.get(identity);
  if (existing) return existing;
  const pending = requestToken(fetcher, baseUrl, credentials, identity, signal);
  pendingTokens.set(identity, pending);
  try {
    const result = await pending;
    if (pendingTokens.get(identity) === pending && result.expiresAt > 0) cachedToken = result;
    return result;
  } finally {
    if (pendingTokens.get(identity) === pending) pendingTokens.delete(identity);
  }
}

async function callEndpoint(path: string, payload: Record<string, unknown>, fetcher: FetchLike, providedCredentials?: TmtCredentials): Promise<Record<string, unknown>> {
  const credentials = providedCredentials ?? await requireCredentials();
  const baseUrl = secureBaseUrl(credentials.baseUrl);
  const signal = AbortSignal.timeout(path === "/image" ? 18_000 : 120_000);
  for (const allowRefresh of [true, false]) {
    const token = await fetchToken(fetcher, baseUrl, credentials, signal);
    // The manual specifies the raw token, not a URL-encoded one.
    const response = await postTmt(fetcher, `${baseUrl}${path}`, payload, signal, token.token);
    if (response.ok) return objectValue(await readJson(response, path === "/image" ? MAX_IMAGE_RESPONSE_BYTES : undefined));
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) {
      if (cachedToken === token) cachedToken = null;
      if (allowRefresh) continue;
    }
    throw new RemoteResponseError(response.status, path, retryAfterMs(response), true);
  }
  throw new TmtResponseError();
}

export async function fetchTmtVersion(fetcher: FetchLike = fetch): Promise<TmtVersionResult> {
  const startedAt = Date.now();
  try {
    const { tmtVersion } = parseVersionResponse(await callEndpoint("/version", {}, fetcher));
    return {
      ok: true,
      tmtVersion,
      httpStatus: 200,
      latencyMs: Math.max(0, Date.now() - startedAt),
      errorCode: null,
      message: "เชื่อมต่อ TMT API สำเร็จ",
    };
  } catch (error) {
    if (error instanceof TmtApiError) {
      return { ok: false, tmtVersion: null, httpStatus: null, latencyMs: Math.max(0, Date.now() - startedAt), errorCode: error.code, message: error.message };
    }
    return resultError(startedAt, error);
  }
}

export type {
  AtcRecord,
  ConceptRecord,
  GpRecord,
  GppRecord,
  GpuRecord,
  ImageListRecord,
  ImageRecord,
  MasterTmtRecord,
  NlemRecord,
  RegnoRecord,
  RelationshipRecord,
  SubsRecord,
  TpRecord,
  TppRecord,
  TpuRecord,
  VtmRecord,
};

export interface DateWindow { begindate: string; enddate: string }

async function callWindow(path: string, window: DateWindow, fetcher: FetchLike, credentials?: TmtCredentials) {
  const { begindate, enddate } = window;
  if (!isTmtCalendarDate(begindate) || !isTmtCalendarDate(enddate) || begindate > enddate) {
    throw new TmtApiError("TMT_INVALID_WINDOW", "ช่วงวันที่ TMT ไม่ถูกต้อง");
  }
  return callEndpoint(path, { begindate, enddate }, fetcher, credentials);
}

async function fetchWindow<T>(path: string, window: DateWindow, parser: (body: unknown) => T[], fetcher: FetchLike): Promise<T[]> {
  return parser(await callWindow(path, window, fetcher));
}

export const fetchSubs = (window: DateWindow, fetcher: FetchLike = fetch): Promise<SubsRecord[]> => fetchWindow("/subs", window, parseSubsResponse, fetcher);
export const fetchVtm = (window: DateWindow, fetcher: FetchLike = fetch): Promise<VtmRecord[]> => fetchWindow("/vtm", window, parseVtmResponse, fetcher);
export const fetchGp = (window: DateWindow, fetcher: FetchLike = fetch): Promise<GpRecord[]> => fetchWindow("/gp", window, parseGpResponse, fetcher);
export const fetchGpu = (window: DateWindow, fetcher: FetchLike = fetch): Promise<GpuRecord[]> => fetchWindow("/gpu", window, parseGpuResponse, fetcher);
export const fetchGpp = (window: DateWindow, fetcher: FetchLike = fetch): Promise<GppRecord[]> => fetchWindow("/gpp", window, parseGppResponse, fetcher);
export const fetchTp = (window: DateWindow, fetcher: FetchLike = fetch): Promise<TpRecord[]> => fetchWindow("/tp", window, parseTpResponse, fetcher);
export const fetchTpu = (window: DateWindow, fetcher: FetchLike = fetch): Promise<TpuRecord[]> => fetchWindow("/tpu", window, parseTpuResponse, fetcher);
export const fetchTpp = (window: DateWindow, fetcher: FetchLike = fetch): Promise<TppRecord[]> => fetchWindow("/tpp", window, parseTppResponse, fetcher);
export const fetchImageList = (window: DateWindow, fetcher: FetchLike = fetch): Promise<ImageListRecord[]> => fetchWindow("/imagelist", window, parseImageListResponse, fetcher);
export const fetchNlem = (window: DateWindow, fetcher: FetchLike = fetch): Promise<NlemRecord[]> => fetchWindow("/nlem", window, parseNlemResponse, fetcher);
export const fetchAtc = (window: DateWindow, fetcher: FetchLike = fetch): Promise<AtcRecord[]> => fetchWindow("/atc", window, parseAtcResponse, fetcher);
export const fetchRegno = (window: DateWindow, fetcher: FetchLike = fetch): Promise<RegnoRecord[]> => fetchWindow("/regno", window, parseRegnoResponse, fetcher);
export const fetchMasterTmt = (window: DateWindow, fetcher: FetchLike = fetch): Promise<MasterTmtRecord[]> => fetchWindow("/mastertmt", window, parseMasterTmtResponse, fetcher);
export const fetchConcept = (window: DateWindow, fetcher: FetchLike = fetch): Promise<ConceptRecord[]> => fetchWindow("/concept", window, parseConceptResponse, fetcher);
export const fetchRelationship = (window: DateWindow, fetcher: FetchLike = fetch): Promise<RelationshipRecord[]> => fetchWindow("/relationship", window, parseRelationshipResponse, fetcher);

const pendingImages = new Map<string, Promise<ImageRecord[]>>();
let recentImage: { key: string; records: ImageRecord[]; expiresAt: number } | undefined;
let recentImageTimer: ReturnType<typeof setTimeout> | undefined;

export async function fetchImage(tpuid: string, fetcher: FetchLike = fetch, reuseForGallery = false): Promise<ImageRecord[]> {
  if (!/^\d+$/.test(tpuid)) throw new TmtApiError("TMT_INVALID_TPUID", "รหัส TPU ไม่ถูกต้อง");
  const credentials = await requireCredentials();
  const key = `${fingerprint(credentials)}:${tpuid}`;
  if (reuseForGallery && recentImage?.key === key && recentImage.expiresAt > Date.now()) return recentImage.records;
  const existing = pendingImages.get(key);
  if (existing) return existing;
  if (pendingImages.size >= 2) throw new TmtApiError("TMT_IMAGE_BUSY", "ระบบกำลังโหลดรูปยา กรุณาลองอีกครั้ง");
  const pending = callEndpoint("/image", { tpuid }, fetcher, credentials).then(parseImageResponse);
  pendingImages.set(key, pending);
  try {
    const records = await pending;
    if (reuseForGallery) {
      // One short-lived in-process buffer avoids downloading the entire upstream gallery for each selected view.
      recentImage = { key, records, expiresAt: Date.now() + 30_000 };
      clearTimeout(recentImageTimer);
      recentImageTimer = setTimeout(() => { recentImage = undefined; }, 30_000);
      recentImageTimer.unref();
    }
    return records;
  } finally {
    pendingImages.delete(key);
  }
}

export interface BoundTmtApiClient {
  version(): Promise<string>;
  fetch<E extends keyof typeof windowParsers>(endpoint: E, window: DateWindow): Promise<ReturnType<typeof windowParsers[E]>>;
}

const windowParsers = {
    subs: parseSubsResponse,
    vtm: parseVtmResponse,
    gp: parseGpResponse,
    gpu: parseGpuResponse,
    gpp: parseGppResponse,
    tp: parseTpResponse,
    tpu: parseTpuResponse,
    tpp: parseTppResponse,
    imagelist: parseImageListResponse,
    nlem: parseNlemResponse,
    atc: parseAtcResponse,
    regno: parseRegnoResponse,
    mastertmt: parseMasterTmtResponse,
    concept: parseConceptResponse,
    relationship: parseRelationshipResponse,
};

/** Explicit credentials keep controlled jobs from resolving them through the application DB. */
export function createTmtApiClient(credentials?: TmtCredentials, fetcher: FetchLike = fetch): BoundTmtApiClient {
  return {
    async version() {
      return parseVersionResponse(await callEndpoint("/version", {}, fetcher, credentials)).tmtVersion;
    },
    async fetch<E extends keyof typeof windowParsers>(endpoint: E, window: DateWindow) {
      const parse = windowParsers[endpoint] as (body: unknown) => ReturnType<typeof windowParsers[E]>;
      const body = await callWindow(`/${endpoint}`, window, fetcher, credentials);
      return parse(body);
    },
  };
}

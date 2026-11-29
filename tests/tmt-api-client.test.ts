import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

vi.mock("@/modules/standards/tmt-credentials", () => ({
  resolveTmtCredentials: async () => ({
    baseUrl: "https://tmt-fixture.invalid",
    username: "fixture-user",
    password: "fixture-password",
  }),
}));

import {
  createTmtApiClient,
  fetchAtc,
  fetchConcept,
  fetchGp,
  fetchGpp,
  fetchGpu,
  fetchImage,
  fetchImageList,
  fetchMasterTmt,
  fetchNlem,
  fetchRegno,
  fetchRelationship,
  fetchSubs,
  fetchTp,
  fetchTpp,
  fetchTpu,
  fetchTmtVersion,
  fetchVtm,
  resetTmtTokenCache,
  RemoteResponseError,
  TmtApiError,
  TmtResponseError,
} from "@/modules/standards/tmt-client";
import { runWithRetry } from "@/modules/tmt/retry";
import {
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
} from "@/modules/standards/tmt-parsers";

const dateWindow = { begindate: "2026-01-01", enddate: "2026-12-31" };
const simple = (id: string) => ({ success: "true", data: [{ [id]: 9007199254740993n.toString(), fsn: "  fixture fsn  ", change_date: "2026-01-02" }] });
const trade = (id: string) => ({ success: "true", data: [{ [id]: 123, fsn: " trade fsn ", manufacturer: " maker ", change_date: "2026-01-02" }] });
const record = { tpuid: 123, fsn: "fixture", change_date: "2026-01-02" };
const master = { tpucode: 123, activeingredient: "ingredient", strength: "5 mg", dosageform: "tablet", contvalue: "1", contunit: "tablet", dispunit: "tablet", tradename: "trade", manufacturer: "maker", fsn: "fixture", status: 1 };
const faces = { front: "AA==", back: "AQ==", left: "Ag==", right: "Aw==", top: "BA==", bottom: "BQ==" };
const pack = { tppid: 456, fsn: "pack", pack_level: 1, pack_size: 10, subpack_unit: "tablet", pack_unit: "blister", images: [faces, { ...faces, front: "Bg==" }] };
const image = { tpuid: 123, fsn: "fixture", pill: "AA==", pills: "AQ==", pack: [pack, { ...pack, tppid: 789, pack_level: 2, pack_size: 100 }] };
const data = (row: object) => ({ success: "true", data: [row] });
const offsetFreeToken = { success: "true", create: "2026-11-29 14:17:15:507", expire: "2026-11-30 14:17:15:507", token: "fixture+token/=" };
const explicitToken = { ...offsetFreeToken, create: "2026-01-01T00:00:00+07:00", expire: "2099-01-01T00:00:00+07:00" };
const credentials = { baseUrl: "https://tmt-fixture.invalid/api", username: "fixture", password: "synthetic" };
const mockFetch = (fn: (url: string, init?: RequestInit) => Response | Promise<Response>) =>
  vi.fn(async (input: string | URL | Request, init?: RequestInit) => fn(String(input), init));

afterEach(() => {
  resetTmtTokenCache();
  vi.unstubAllEnvs();
});

test("all level parsers preserve exact identifier strings and trim required text", () => {
  const cases = [
    [parseSubsResponse, simple("subsid"), "subsid"],
    [parseVtmResponse, simple("vtmid"), "vtmid"],
    [parseGpResponse, simple("gpid"), "gpid"],
    [parseGpuResponse, simple("gpuid"), "gpuid"],
    [parseGppResponse, simple("gppid"), "gppid"],
  ] as const;

  for (const [parse, fixture, id] of cases) {
    const row = parse(fixture)[0];
    assert.equal((row as unknown as Record<string, string> | undefined)?.[id], "9007199254740993");
    assert.equal(row?.fsn, "fixture fsn");
    assert.equal(row?.changeDate, "2026-01-02");
  }
});

test("successful version has no window and application failure stops before credentials are used as a bearer", async () => {
  const fetcher = mockFetch((url, init) => {
    if (url.endsWith("/token")) return Response.json(explicitToken);
    assert.equal(url, `${credentials.baseUrl}/version`);
    assert.deepEqual(JSON.parse(String(init?.body)), {});
    return Response.json({ success: "true", tmt_version: "20261129" });
  });
  assert.equal(await createTmtApiClient(credentials, fetcher).version(), "20261129");
  const refused = mockFetch(() => Response.json({ ...explicitToken, success: "false" }));
  await assert.rejects(createTmtApiClient({ ...credentials, username: "other" }, refused).version(), TmtResponseError);
  assert.equal(refused.mock.calls.length, 1);
  const rejectedVersion = mockFetch((url) => Response.json(url.endsWith("/token") ? explicitToken : { success: "false", tmt_version: "20261129" }));
  await assert.rejects(createTmtApiClient(credentials, rejectedVersion).version(), TmtResponseError);
});

test("shared boundary rejects invalid calendar windows before transport while preserving out-of-window source values", async () => {
  const fetcher = mockFetch((url) => Response.json(url.endsWith("/token") ? explicitToken : data(record)));
  const client = createTmtApiClient(credentials, fetcher);
  for (const window of [{ begindate: "2026-02-30", enddate: "2026-03-01" }, { begindate: "2026-02-02", enddate: "2026-02-01" }]) {
    await assert.rejects(client.fetch("imagelist", window), { code: "TMT_INVALID_WINDOW" });
    await assert.rejects(fetchImageList(window, fetcher), { code: "TMT_INVALID_WINDOW" });
  }
  assert.equal(fetcher.mock.calls.length, 0);
  assert.equal((await client.fetch("imagelist", { begindate: "2026-11-29", enddate: "2026-11-29" }))[0]?.changeDate, record.change_date);
});

test("offset-free credentials are single-use across sequential calls and explicit expiry allows reuse", async () => {
  const response = { success: "true", tmt_version: "20261129" };
  for (const [token, calls] of [[offsetFreeToken, 4], [explicitToken, 3]] as const) {
    resetTmtTokenCache();
    const fetcher = mockFetch((url) => Response.json(url.endsWith("/token") ? token : response));
    const client = createTmtApiClient(credentials, fetcher);
    await client.version();
    await client.version();
    assert.equal(fetcher.mock.calls.length, calls);
  }
  for (const token of [{ ...explicitToken, expire: "2026-03-01T00:00:00Z", create: "2026-02-01T00:00:00Z" }, { ...offsetFreeToken, expire: offsetFreeToken.create }, { ...offsetFreeToken, expire: "unknown" }]) {
    resetTmtTokenCache();
    const fetcher = mockFetch(() => Response.json(token));
    await assert.rejects(createTmtApiClient(credentials, fetcher).version(), TmtResponseError);
    assert.equal(fetcher.mock.calls.length, 1);
  }
});

test("bearer rejection refreshes once without an extra CLI retry, while token endpoint rejection is terminal", async () => {
  for (const terminal of [false, true]) {
    resetTmtTokenCache();
    let issued = 0;
    const fetcher = mockFetch((url, init) => {
      if (url.endsWith("/token")) return Response.json({ ...explicitToken, token: `fixture-${++issued}` });
      const token = new Headers(init?.headers).get("Authorization");
      return terminal || token === "Bearer fixture-1" ? new Response(null, { status: 401 }) : Response.json(data(record));
    });
    const client = createTmtApiClient(credentials, fetcher);
    const refreshAuth = vi.fn(async () => undefined);
    const result = runWithRetry(() => client.fetch("imagelist", dateWindow), { refreshAuth, sleep: async () => undefined });
    if (terminal) await assert.rejects(result, RemoteResponseError);
    else assert.equal((await result).value.length, 1);
    assert.equal(fetcher.mock.calls.length, 4);
    assert.equal(refreshAuth.mock.calls.length, 0);
  }
  resetTmtTokenCache();
  const rejected = mockFetch(() => new Response(null, { status: 403 }));
  await assert.rejects(createTmtApiClient(credentials, rejected).version(), RemoteResponseError);
  assert.equal(rejected.mock.calls.length, 1);
});

test("insecure transport options fail before sending credentials and redirects are terminal", async () => {
  const fetcher = mockFetch(() => new Response(null, { status: 307, headers: { Location: "https://other-fixture.invalid" } }));
  for (const baseUrl of ["http://fixture.invalid", "https://example:example@fixture.invalid", "https://fixture.invalid/path?query=1", "https://fixture.invalid/#fragment"]) {
    await assert.rejects(createTmtApiClient({ ...credentials, baseUrl }, fetcher).version(), { code: "TMT_TLS" });
  }
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  await assert.rejects(createTmtApiClient(credentials, fetcher).version(), { code: "TMT_TLS" });
  vi.unstubAllEnvs();
  assert.equal(fetcher.mock.calls.length, 0);
  await assert.rejects(createTmtApiClient(credentials, fetcher).version(), { status: 307 });
  assert.equal(fetcher.mock.calls[0]?.[1]?.redirect, "manual");
  assert.equal(fetcher.mock.calls.length, 1);
  const bearerRedirect = mockFetch((url) => url.endsWith("/token") ? Response.json(explicitToken) : Response.redirect("http://other-fixture.invalid", 308));
  await assert.rejects(createTmtApiClient(credentials, bearerRedirect).version(), { status: 308 });
  assert.equal(bearerRedirect.mock.calls.length, 2);
});

test("transport shares retry classification, preserves Retry-After and sanitizes TLS failures", async () => {
  let gets = 0;
  const fetcher = mockFetch((url) => {
    if (url.endsWith("/token")) return Response.json(explicitToken);
    if (++gets === 1) return new Response(null, { status: 429, headers: { "Retry-After": "4" } });
    if (gets === 2) throw new TypeError("synthetic upstream text");
    return Response.json(data(record));
  });
  const client = createTmtApiClient(credentials, fetcher);
  const sleep = vi.fn(async () => undefined);
  assert.equal((await runWithRetry(() => client.fetch("imagelist", dateWindow), { sleep, random: () => 0 })).attempts, 3);
  assert.deepEqual(sleep.mock.calls, [[4_000], [1_000]]);
  const badCert = mockFetch(() => { throw new TypeError("synthetic upstream text", { cause: { code: "CERT_HAS_EXPIRED" } }); });
  await assert.rejects(runWithRetry(() => createTmtApiClient(credentials, badCert).version(), { sleep }), (error: unknown) =>
    error instanceof TmtApiError && error.code === "TMT_TLS" && !error.message.includes("synthetic upstream text"));
  assert.equal(badCert.mock.calls.length, 1);
});

test("image lookups coalesce only concurrent calls and enforce the streaming size cap", async () => {
  const fetcher = mockFetch((url) => Response.json(url.endsWith("/token") ? explicitToken : data(image)));
  await Promise.all([fetchImage("123", fetcher), fetchImage("123", fetcher)]);
  assert.equal(fetcher.mock.calls.length, 2);
  await fetchImage("123", fetcher);
  assert.equal(fetcher.mock.calls.length, 3);
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(32 * 1024 * 1024 + 1)); controller.close(); } });
  const oversized = mockFetch(() => new Response(body));
  await assert.rejects(fetchImage("123", oversized), { code: "TMT_IMAGE_TOO_LARGE" });
  assert.equal(oversized.mock.calls.length, 1);
});

test("trade level and image-list parsers keep endpoint-specific fields", () => {
  for (const [parse, id] of [[parseTpResponse, "tpid"], [parseTpuResponse, "tpuid"], [parseTppResponse, "tppid"]] as const) {
    const row = parse(trade(id))[0];
    assert.equal((row as unknown as Record<string, string> | undefined)?.[id], "123");
    assert.equal(row?.manufacturer, "maker");
  }
  assert.deepEqual(parseImageListResponse({ success: "true", data: [{ tpuid: 44, fsn: " image ", change_date: "2026-01-03" }] }), [
    { tpuid: "44", fsn: "image", changeDate: "2026-01-03" },
  ]);
});

test("image parser validates nested package identifiers while preserving image-face keys", () => {
  assert.deepEqual(
    parseImageResponse({
      success: "true",
      data: [{
        tpuid: 44,
        fsn: " image ",
        pill: "AA==",
        pills: null,
        packages: [{ tppid: "55", fsn: " pack ", front: "AA==", back: null, left: "" }],
      }],
    }),
    [{
      tpuid: "44",
      fsn: "image",
      pill: "AA==",
      pills: null,
      packages: [{ tppid: "55", fsn: "pack", packLevel: null, packSize: null, subpackUnit: null, packUnit: null, images: [{ front: "AA==", back: null, left: null }] }],
    }],
  );
});

test("temporal enrichment parsers preserve source values and direction", () => {
  assert.deepEqual(parseNlemResponse({ success: "true", data: [{ tpuid: 1, fsn: " x ", nlem: " ED* ", change_date: "2026-01-01" }] }), [
    { tpuid: "1", fsn: "x", nlem: "ED*", changeDate: "2026-01-01" },
  ]);
  assert.deepEqual(parseAtcResponse({ success: "true", data: [{ tpuid: 1, fsn: " x ", atc: " A01 ", change_date: "2026-01-01" }] }), [
    { tpuid: "1", fsn: "x", atc: "A01", changeDate: "2026-01-01" },
  ]);
  assert.deepEqual(parseRegnoResponse({ success: "true", data: [{ tpuid: 1, fsn: " x ", regno: " 1A ", change_date: "2026-01-01" }] }), [
    { tpuid: "1", fsn: "x", regno: "1A", changeDate: "2026-01-01" },
  ]);
  assert.deepEqual(parseRelationshipResponse({ success: "true", data: [{ concept1: 10, concept2: 20, change_date: "2026-01-01", level_name1: "gpu", level_name2: "tpu" }] }), [
    { concept1: "10", concept2: "20", changeDate: "2026-01-01", levelName1: "gpu", levelName2: "tpu" },
  ]);
});

test("MasterTMT preserves numeric status and nullable source text", () => {
  const base = {
    tpucode: 100,
    activeingredient: null,
    strength: "",
    dosageform: " tablet ",
    contvalue: null,
    contunit: "",
    dispunit: " tablet ",
    tradename: null,
    manufacturer: " maker ",
    fsn: " fsn ",
  };
  const rows = parseMasterTmtResponse({ success: "true", data: [{ ...base, status: 0 }, { ...base, tpucode: 101, status: 1 }] });
  assert.equal(rows[0]?.status, 0);
  assert.equal(rows[1]?.status, 1);
  assert.equal(rows[0]?.activeingredient, null);
  assert.equal(rows[0]?.strength, null);
  assert.equal(rows[0]?.dosageform, "tablet");
});

test("concept accepts an unknown future level without inventing an enum", () => {
  assert.deepEqual(parseConceptResponse({ success: "true", data: [{ tmtid: 1, fsn: " future ", change_date: "2026-01-01", level_name: "future-level" }] }), [
    { tmtid: "1", fsn: "future", changeDate: "2026-01-01", levelName: "future-level" },
  ]);
});

test("token and version parsers validate documented roots", () => {
  assert.deepEqual(parseTokenResponse({ success: "true", create: "2026-01-01", expire: "2026-12-31", token: " fixture-token " }), {
    success: "true", create: "2026-01-01", expire: "2026-12-31", token: "fixture-token",
  });
  assert.deepEqual(parseVersionResponse({ success: "true", tmt_version: "20261102" }), { tmtVersion: "20261102" });
  assert.throws(() => parseVersionResponse({ success: "true", tmt_version: "20260230" }), TmtResponseError);
});

test("manual image packs preserve packaging fields, variants and all six views", () => {
  const [result] = parseImageResponse(data(image));
  assert.equal(result?.pill, image.pill);
  assert.equal(result?.pills, image.pills);
  assert.deepEqual(result?.packages, [
    { tppid: "456", fsn: "pack", packLevel: 1, packSize: 10, subpackUnit: "tablet", packUnit: "blister", images: pack.images },
    { tppid: "789", fsn: "pack", packLevel: 2, packSize: 100, subpackUnit: "tablet", packUnit: "blister", images: pack.images },
  ]);
  assert.throws(() => parseImageResponse(data({ ...image, pack: [{ ...pack, images: { front: "AA==" } }] })), TmtResponseError);
  assert.deepEqual(parseImageListResponse(data({ ...record, pill: "AA==", pack: [pack] })), [{ tpuid: "123", fsn: "fixture", changeDate: "2026-01-02" }]);
});

test("empty data is valid but malformed roots, missing IDs, and wrong types fail closed", () => {
  assert.deepEqual(parseSubsResponse({ success: "true", data: [] }), []);
  for (const input of [{}, { success: "true", data: [{ fsn: "x", change_date: "2026-01-01" }] }, { success: "true", data: [{ subsid: {}, fsn: "x", change_date: "2026-01-01" }] }]) {
    assert.throws(() => parseSubsResponse(input), /TMT API response does not match the documented contract/);
  }
  assert.throws(
    () => parseRelationshipResponse({ success: "true", data: [{ concept1: 1, concept2: 2, change_date: "2026-01-01", level_name1: "gpu" }] }),
    /TMT API response does not match the documented contract/,
  );
});

test("exact duplicate TPP payload parses deterministically", () => {
  const row = { tppid: 99, fsn: "same", manufacturer: "same", change_date: "2026-01-01" };
  const parsed = parseTppResponse({ success: "true", data: [row, row] });
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], parsed[1]);
});

describe("typed client endpoint routing", () => {
  test("all documented bearer endpoints use their exact path and expected payload", async () => {
    const endpointCases = [
      ["/subs", (fetcher: typeof fetch) => fetchSubs(dateWindow, fetcher), simple("subsid")],
      ["/vtm", (fetcher: typeof fetch) => fetchVtm(dateWindow, fetcher), simple("vtmid")],
      ["/gp", (fetcher: typeof fetch) => fetchGp(dateWindow, fetcher), simple("gpid")],
      ["/gpu", (fetcher: typeof fetch) => fetchGpu(dateWindow, fetcher), simple("gpuid")],
      ["/gpp", (fetcher: typeof fetch) => fetchGpp(dateWindow, fetcher), simple("gppid")],
      ["/tp", (fetcher: typeof fetch) => fetchTp(dateWindow, fetcher), trade("tpid")],
      ["/tpu", (fetcher: typeof fetch) => fetchTpu(dateWindow, fetcher), trade("tpuid")],
      ["/tpp", (fetcher: typeof fetch) => fetchTpp(dateWindow, fetcher), trade("tppid")],
      ["/imagelist", (fetcher: typeof fetch) => fetchImageList(dateWindow, fetcher), data(record)],
      ["/image", (fetcher: typeof fetch) => fetchImage("123", fetcher), data(image)],
      ["/nlem", (fetcher: typeof fetch) => fetchNlem(dateWindow, fetcher), data({ ...record, nlem: "ED*" })],
      ["/atc", (fetcher: typeof fetch) => fetchAtc(dateWindow, fetcher), data({ ...record, atc: "A01" })],
      ["/regno", (fetcher: typeof fetch) => fetchRegno(dateWindow, fetcher), data({ ...record, regno: "1A" })],
      ["/mastertmt", (fetcher: typeof fetch) => fetchMasterTmt(dateWindow, fetcher), data(master)],
      ["/concept", (fetcher: typeof fetch) => fetchConcept(dateWindow, fetcher), data({ tmtid: 123, fsn: "fixture", level_name: "tpu", change_date: record.change_date })],
      ["/relationship", (fetcher: typeof fetch) => fetchRelationship(dateWindow, fetcher), data({ concept1: 122, concept2: 123, level_name1: "gpu", level_name2: "tpu", change_date: record.change_date })],
    ] as const;

    for (const [path, call, body] of endpointCases) {
      resetTmtTokenCache();
      const urls: string[] = [];
      const payloads: unknown[] = [];
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        urls.push(url);
        payloads.push(init?.body ? JSON.parse(String(init.body)) : null);
        assert.equal(init?.method, "POST");
        assert.equal(init?.redirect, "manual");
        if (url.endsWith("/token")) {
          assert.equal(new Headers(init.headers).has("Authorization"), false);
          return Response.json(offsetFreeToken);
        }
        assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${offsetFreeToken.token}`);
        return Response.json(body);
      }) as unknown as typeof fetch;

      assert.equal((await call(fetcher)).length, 1);
      assert.equal(urls[0], "https://tmt-fixture.invalid/token");
      assert.deepEqual(payloads[0], { username: "fixture-user", password: "fixture-password" });
      assert.equal(urls[1], `https://tmt-fixture.invalid${path}`);
      assert.deepEqual(payloads[1], path === "/image" ? { tpuid: "123" } : dateWindow);
      await assert.rejects(call(mockFetch((url) => Response.json(url.endsWith("/token") ? offsetFreeToken : { ...body, success: "false" }))), TmtResponseError);
    }
  });

  test("version uses an empty body and reports sanitized invalid-response errors", async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/token")) return Response.json({ success: "true", create: "2026-01-01T00:00:00Z", expire: "2099-01-01T00:00:00Z", token: "fixture-token" });
      return Response.json({ success: "true", tmt_version: "fixture-token-must-not-leak" });
    }) as unknown as typeof fetch;
    const result = await fetchTmtVersion(fetcher);
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "TMT_INVALID_RESPONSE");
    assert.doesNotMatch(result.message, /fixture-token/);
  });
});

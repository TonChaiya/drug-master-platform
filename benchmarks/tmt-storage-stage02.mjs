// Standalone synthetic benchmark. It creates its own MySQL server with TCP disabled.
// Run: node benchmarks/tmt-storage-stage02.mjs <absolute path to MySQL 8.4 mysqld.exe> [--overlay-only]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";

const executable = process.argv[2];
assert(process.platform === "win32" && executable && path.isAbsolute(executable));
const overlayOnly = process.argv[3] === "--overlay-only";
const tempRoot = await realpath(tmpdir());
const root = await mkdtemp(path.join(tempRoot, "dm-stage02-"));
const dataDir = path.join(root, "data");
const pipe = `dm_stage02_${randomUUID().replaceAll("-", "")}`;
const socketPath = `\\\\.\\pipe\\${pipe}`;
const baselineRows = 517862;
const layout = `id INT NOT NULL, kind TINYINT NOT NULL, linked INT NOT NULL, label VARCHAR(120) NOT NULL,
  payload VARCHAR(255) NOT NULL, status TINYINT NOT NULL, source_date DATE NOT NULL, source_version INT NOT NULL`;
const indexes = `KEY lookup_label(kind,label,id), KEY lookup_edge(kind,linked,id)`;
const cols = "id,kind,linked,label,payload,status,source_date,source_version";
const projection = (alias) => cols.split(",").map((column) => `${alias}.${column}`).join(",");
let server;
let stopped;
let db;
const open = async () => mysql.createConnection({ socketPath, user: "root", connectTimeout: 2000 });
const elapsed = (n) => Math.round((performance.now() - n) * 100) / 100;

try {
  await mkdir(dataDir);
  const startup = [`--datadir=${dataDir}`, `--log-error=${path.join(root, "mysql.log")}`];
  execFileSync(executable, ["--no-defaults", "--initialize-insecure", ...startup], { stdio: "ignore" });
  server = spawn(executable, ["--no-defaults", ...startup, "--skip-networking", "--mysqlx=OFF", "--named-pipe", `--socket=${pipe}`, "--innodb-buffer-pool-size=256M"], { stdio: "ignore", windowsHide: true });
  stopped = new Promise((resolve) => server.once("close", resolve));
  for (let i = 0; i < 100 && !db; i += 1) {
    try { db = await open(); } catch { await delay(250); }
  }
  assert(db, "Isolated server did not start");
  const [[identity]] = await db.query("SELECT VERSION() AS version, @@skip_networking AS isolated, @@socket AS pipe, @@datadir AS datadir");
  assert.equal(identity.isolated, 1);
  assert.equal(identity.pipe, pipe);
  assert.equal(await realpath(identity.datadir), await realpath(dataDir));
  await db.query("CREATE DATABASE dm_bench");
  await db.query("USE dm_bench");
  const initial = performance.now();
  await db.query("CREATE TABLE digit (d INT PRIMARY KEY)");
  await db.query("INSERT INTO digit VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)");
  await db.query(`CREATE TABLE base (${layout}, PRIMARY KEY(id), ${indexes}) ENGINE=InnoDB`);
  await db.query(`INSERT INTO base
    SELECT n,MOD(n,15)+1,MOD(n,97),CONCAT('tmt-',LPAD(MOD(n,1000),4,'0'),'-',n),
      CONCAT(REPEAT('source-',8+MOD(n,23)),LPAD(n,8,'0')), MOD(n,11)=0,'2026-10-01',20261001
    FROM (SELECT a.d+b.d*10+c.d*100+d.d*1000+e.d*10000+f.d*100000+1 AS n
      FROM digit a CROSS JOIN digit b CROSS JOIN digit c CROSS JOIN digit d CROSS JOIN digit e CROSS JOIN digit f) t
    WHERE n<=? ORDER BY n`, [baselineRows]);
  const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM base");
  assert.equal(total, baselineRows);
  let cloneMs = null;
  if (!overlayOnly) {
    await db.query("CREATE TABLE clone_ref LIKE base");
    const cloneStart = performance.now();
    await db.query("INSERT INTO clone_ref SELECT * FROM base");
    cloneMs = elapsed(cloneStart);
    await db.query("CREATE TABLE live LIKE base");
    await db.query("INSERT INTO live SELECT * FROM base");
  }
  await db.query(`CREATE TABLE pending (${layout}, gen INT NOT NULL, PRIMARY KEY(gen,id), ${indexes}) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE undo_rows (${layout}, gen INT NOT NULL, PRIMARY KEY(gen,id)) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE overlays (${layout}, gen INT NOT NULL, PRIMARY KEY(id,gen), ${indexes}, KEY by_generation(gen,id)) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE revisions (${layout}, from_gen INT NOT NULL, to_gen INT NOT NULL,
    PRIMARY KEY(id,from_gen), ${indexes}, KEY by_generation(from_gen,id)) ENGINE=InnoDB`);
  if (!overlayOnly) await db.query("INSERT INTO revisions SELECT b.*,0,2147483647 FROM base b");
  await db.query("CREATE TABLE head (id TINYINT PRIMARY KEY, gen INT NOT NULL)");
  await db.query("CREATE TABLE evidence (gen INT PRIMARY KEY, changed INT NOT NULL, digest CHAR(64) NOT NULL, state VARCHAR(12) NOT NULL)");
  await db.query("INSERT INTO head VALUES (1,0)");
  const other = () => mysql.createConnection({ socketPath, user: "root", database: "dm_bench", connectTimeout: 2000 });
  const measure = async (tables, connection = db) => {
    await connection.query(`ANALYZE TABLE ${tables.join(",")}`);
    await connection.query("SET SESSION information_schema_stats_expiry=0");
    const [rows] = await connection.query(`SELECT t.TABLE_NAME AS name,CAST(t.DATA_LENGTH+t.INDEX_LENGTH AS UNSIGNED) AS pages,
      s.FILE_SIZE AS file FROM information_schema.TABLES t JOIN information_schema.INNODB_TABLESPACES s
      ON s.NAME=CONCAT(t.TABLE_SCHEMA,'/',t.TABLE_NAME) WHERE t.TABLE_SCHEMA='dm_bench' AND t.TABLE_NAME IN (?)`, [tables]);
    assert.equal(rows.length, tables.length);
    return rows.reduce((bytes, row) => ({ pages: bytes.pages + Number(row.pages), file: bytes.file + Number(row.file) }), { pages: 0, file: 0 });
  };
  const fixture = { version: identity.version, isolated: identity.isolated, rows: baselineRows, cloneMs,
    fixtureMs: elapsed(initial), clone: await measure([overlayOnly ? "base" : "clone_ref"]) };
  console.log(JSON.stringify({ fixture }));

  function effective(mode, gen, filter, top = "") {
    if (mode === "delta") return `SELECT ${projection("b")} FROM live b WHERE ${filter}`;
    if (mode === "row-version") return `SELECT ${projection("b")} FROM revisions b WHERE ${filter} AND b.from_gen<=${gen} AND b.to_gen>${gen}`;
    const base = `SELECT ${projection("b")} FROM base b WHERE ${filter} AND NOT EXISTS(SELECT 1 FROM overlays o WHERE o.id=b.id AND o.gen<=${gen})`;
    const overlay = `SELECT ${projection("b")} FROM overlays b WHERE ${filter} AND b.gen<=${gen}
      AND NOT EXISTS(SELECT 1 FROM overlays n WHERE n.id=b.id AND n.gen>b.gen AND n.gen<=${gen})`;
    // Apply visibility and filters before limiting either stream. A row outside its
    // branch top K cannot enter the merged top K under the same total ordering.
    return top ? `(${base}${top}) UNION ALL (${overlay}${top})` : `${base} UNION ALL ${overlay}`;
  }

  const percentiles = (times) => {
    const sorted = times.slice().sort((a, b) => a - b);
    return { n: sorted.length, p50: sorted[Math.ceil(sorted.length * 0.50) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
  };
  async function readWorkload(mode, gen) {
    const result = {};
    for (const [name, predicate, order] of [
      ["search", (i) => `b.kind=9 AND b.label LIKE 'tmt-${String(i % 10).padStart(2, "0")}%'`, " ORDER BY label,id LIMIT 30"],
      ["detail", (i) => `b.id IN (${1000+i},${1015+i},${1030+i},${1045+i})`, ""],
      ["relationships", (i) => `b.kind=10 AND b.linked=${i % 97}`, " ORDER BY id LIMIT 30"],
    ]) {
      const times = [];
      for (let i = 0; i < 60; i += 1) {
        const query = (top) => `SELECT * FROM (${effective(mode, gen, predicate(i), top)}) AS refs${order}`;
        if (mode === "overlay" && order && i < 10) {
          const [expected] = await db.query(query(""));
          const [actual] = await db.query(query(order));
          assert.deepEqual(actual, expected);
        }
        const start = performance.now();
        await db.query(query(overlayOnly ? order : ""));
        if (i >= 10) times.push(elapsed(start));
      }
      result[name] = percentiles(times);
    }
    return result;
  }

  async function publish(mode, gen) {
    const start = performance.now();
    await db.beginTransaction();
    const [[head]] = await db.query("SELECT gen FROM head FOR UPDATE");
    assert.equal(head.gen, gen - 1);
    if (mode === "delta") {
      await db.query("INSERT INTO undo_rows SELECT l.*,p.gen FROM live l JOIN pending p USING(id) WHERE p.gen=?", [gen]);
      await db.query("UPDATE live l JOIN pending p USING(id) SET l.payload=p.payload,l.source_version=p.source_version WHERE p.gen=?", [gen]);
    } else if (mode === "row-version") {
      await db.query("UPDATE revisions r JOIN pending p USING(id) SET r.to_gen=? WHERE r.to_gen=2147483647 AND p.gen=?", [gen, gen]);
      await db.query(`INSERT INTO revisions SELECT ${projection("p")},?,2147483647 FROM pending p WHERE gen=?`, [gen, gen]);
    }
    await db.query("UPDATE head SET gen=? WHERE id=1", [gen]);
    await db.query("UPDATE evidence SET state='accepted' WHERE gen=?", [gen]);
    await db.commit();
    return elapsed(start);
  }

  const modes = overlayOnly ? ["overlay"] : ["delta", "overlay", "row-version"];
  for (const mode of modes) {
    await db.query("TRUNCATE TABLE pending");
    await db.query("TRUNCATE TABLE evidence");
    await db.query("UPDATE head SET gen=0 WHERE id=1");
    const historyTables = ["evidence", "head", mode === "delta" ? "undo_rows" : mode === "overlay" ? "overlays" : "revisions"];
    const before = await measure(historyTables);
    const observation = await other();
    const lane = [];
    const sizes = [700, 700, 700, 7000, 70000, ...(overlayOnly ? Array(11).fill(700) : [])];
    for (const [index, n] of sizes.entries()) {
      const gen = index + 1;
      const table = mode === "overlay" ? "overlays" : "pending";
      if (mode !== "overlay") await db.query("TRUNCATE TABLE pending");
      const range = [1+index*701, index*701+n];
      const stageSql = `INSERT IGNORE INTO ${table} SELECT id,kind,linked,label,CONCAT(LEFT(payload,190),'-run',?),status,source_date,20261100+?,? FROM base WHERE id BETWEEN ? AND ?`;
      const stageParams = [gen, gen, gen, ...range];
      const stageStart = performance.now();
      if (gen === 1) {
        await db.beginTransaction();
        await db.query(stageSql, stageParams);
        await db.rollback();
        const [[rolled]] = await db.query(`SELECT COUNT(*) AS total FROM ${table} WHERE gen=?`, [gen]);
        assert.equal(rolled.total, 0);
      }
      const [staged] = await db.query(stageSql, stageParams);
      assert.equal(staged.affectedRows, n);
      const stageMs = elapsed(stageStart);
      const [[{ contentBytes, digest }]] = await db.query(`SELECT SUM(OCTET_LENGTH(label)+OCTET_LENGTH(payload)+22) AS contentBytes,
        SHA2(CONCAT(COUNT(*),':',SUM(CRC32(CONCAT(id,':',payload)))),256) AS digest FROM ${table} WHERE gen=?`, [gen]);
      await db.query("INSERT INTO evidence VALUES (?,?,?,'staged')", [gen, n, digest]);
      if (gen === 1) {
        const restart = await other();
        const [replay] = await restart.query(stageSql, stageParams);
        assert.equal(replay.affectedRows, 0);
        await restart.end();
      }
      const storage = await measure([table, "head", "evidence"]);
      const beforeStorage = await measure(historyTables);
      const monitor = async (onReading) => {
        const timings = [];
        do {
          const start = performance.now();
          const filter = `b.id=${range[0]}`;
          const [[{ g, v }]] = await observation.query(`SELECT head.gen g,(SELECT source_version FROM (${effective(mode, gen-1, filter)}) prv WHERE head.gen=${gen-1}
            UNION ALL SELECT source_version FROM (${effective(mode, gen, filter)}) nxt WHERE head.gen=${gen}) v FROM head`);
          assert(g === gen-1 || g === gen);
          if (g === gen) assert.equal(v, 20261100 + gen);
          else assert(v < 20261100 + gen);
          timings.push(elapsed(start));
          await delay(1);
        } while (onReading());
        return percentiles(timings);
      };
      let publishing = true;
      const reading = monitor(() => publishing);
      const publishMs = await publish(mode, gen).finally(() => { publishing = false; });
      const concurrent = await reading;
      const [[latest]] = await db.query(`SELECT COUNT(*) total FROM (${effective(mode, gen, `b.id BETWEEN ${range[0]} AND ${range[1]} AND b.source_version=${20261100+gen}`)}) x`);
      assert.equal(latest.total, n);
      const retained = await measure(historyTables);
      const sample = { n, contentBytes: Number(contentBytes), stageMs, publishMs, stageIndexed: storage, historyBeforePublication: beforeStorage, retained, concurrent };
      if ((overlayOnly ? [1, 4, 5, 8, 16] : [1, sizes.length]).includes(gen)) {
        sample.queries = await readWorkload(mode, gen);
        if (overlayOnly) console.log(JSON.stringify({ depth: gen, ...sample }));
      }
      lane.push(sample);
    }
    // Hold the pointer in a distinct connection to force a writer timeout, then retry.
    await observation.beginTransaction();
    await observation.query("SELECT gen FROM head FOR UPDATE");
    await db.query("SET SESSION innodb_lock_wait_timeout=1");
    const lockedAt = performance.now();
    await assert.rejects(db.query("SELECT gen FROM head FOR UPDATE"), { code: "ER_LOCK_WAIT_TIMEOUT" });
    const waitedMs = elapsed(lockedAt);
    await observation.rollback();
    const retryStart = performance.now();
    await db.query("SELECT gen FROM head FOR UPDATE");
    const lockRetryMs = elapsed(retryStart);

    // Logical round-trip of the effective state to a separate table in the disposable server.
    await db.query("CREATE TABLE round_trip LIKE base");
    const restoreStart = performance.now();
    const finalGen = sizes.length;
    const fullQuery = effective(mode, finalGen, "1=1");
    await db.query(`INSERT INTO round_trip ${fullQuery}`);
    const restoreMs = elapsed(restoreStart);
    const digestSql = (rows) => `SELECT COUNT(*) total, SUM(CRC32(CONCAT_WS(':',${cols}))) digest FROM (${rows}) v`;
    const [[expected]] = await db.query(digestSql(fullQuery));
    const [[actual]] = await db.query(digestSql("SELECT * FROM round_trip"));
    assert.equal(actual.total, baselineRows);
    assert.deepEqual(actual, expected);
    const rebuilt = await measure(["round_trip"]);
    await db.query("DROP TABLE round_trip");

    const rollbackStart = performance.now();
    await db.beginTransaction();
    await db.query("SELECT gen FROM head FOR UPDATE");
    if (mode === "delta") await db.query("UPDATE live l JOIN undo_rows u USING(id) SET l.payload=u.payload,l.source_version=u.source_version WHERE u.gen=?", [finalGen]);
    await db.query("UPDATE head SET gen=?", [finalGen-1]);
    await db.commit();
    const rollbackMs = elapsed(rollbackStart);
    const [[past]] = await db.query(digestSql(effective(mode, finalGen-1, "1=1")));
    assert.equal(past.total, baselineRows);
    assert.notEqual(past.digest, actual.digest);
    console.log(JSON.stringify({ mode, before, lane, waitedMs, lockRetryMs, rollbackMs, restoreMs, rebuilt }));
    await observation.end();
  }
  console.log(JSON.stringify({ checks: "PASS", scenarios: overlayOnly ? 16 : 15 }));
} finally {
  if (db) {
    await db.query("SHUTDOWN").catch(() => undefined);
    db.destroy();
  }
  if (server) {
    const result = await Promise.race([stopped, delay(10000, "pending", { ref: false })]);
    if (result === "pending") { server.kill(); await stopped; }
  }
  assert.equal(path.dirname(root), tempRoot);
  assert(path.basename(root).startsWith("dm-stage02-"));
  assert.equal(await realpath(root), root);
  await rm(root, { recursive: true, force: false, maxRetries: 5, retryDelay: 200 });
}

# การทำงานและการขึ้นระบบ (OPERATIONS)

เอกสารนี้อธิบายว่าระบบ **ทำงานอย่างไรและขึ้นระบบอย่างไร** ส่วน **ต้องทำอะไร** อยู่ใน [SPEC.md](SPEC.md)
สถานะ deployment และ checkpoint ปัจจุบันดู [PROJECT_STATUS.md](PROJECT_STATUS.md); ไฟล์นี้เป็น runbook ไม่ใช่ status diary

---

**Historical checkpoint, 2026-11-28.** At v0.8.24 / migration 0021, the [TMT replacement plan](TMT_ARCHITECTURE_REPLACEMENT_PLAN.md) had yet to change the Production rollout, flags, sync or recovery procedures. For current state see [PROJECT_STATUS.md](PROJECT_STATUS.md#current-production), the [Stage 06 cutover](#stage-06-production-cutover) and the [post-cutover procedure](#post-cutover-recovery-and-incremental-readiness). Earlier rollout instructions apply only to their original checkpoints.

**2026-11-29 — Stage 01 local verification.** Use the direct HTTPS TMT endpoint with certificate verification and TLS 1.2+. Redirects and invalid or unsuccessful envelopes fail closed. If offset-free tokens increase token-endpoint traffic, measure it with authorized fixtures or a future separately approved upstream check before release. Do not guess the provider timezone. CLI respects bounded `Retry-After`; the Queue keeps its delivery backoff, lease and attempt limits while sharing transient classification. `/image` is on demand only, capped at 16 MiB of decoded response body and coalesced in flight. Expose it only through the authorized Stage 04 flow. No image payload is persisted. [Policy and stage scope](TMT_ARCHITECTURE_REPLACEMENT_PLAN.md#approved-replacement-rules).

## 1. สถาปัตยกรรม

```text
Browser
  -> Next.js App Router (UI + Route Handlers)
       -> application services / authorization policy
            -> TiDB Cloud (ข้อมูลกลาง)
            -> TMT API (server-to-server)

Windows Tray Agent ที่สถานบริการ
  -> อ่าน JHCIS ใน LAN แบบ read-only
  -> outbound HTTPS + signed requests
  -> Next.js Agent API
```

### ขอบเขตของแต่ละชั้น

- React component ห้าม query DB โดยตรง ให้ผ่าน server-side service
- Route Handler ทำเพียง auth, validation, rate/size limit, เรียก use case และแปลง response
- ทุก query ที่เป็นข้อมูลสถานบริการต้องรับ facility scope ที่สร้างจาก session เท่านั้น (`lib/authorization/require-context.ts`)
- admin เลือก facility เป็น explicit context พร้อม audit ไม่แก้ session owner
- TMT API และ Excel parsing เป็น adapter แยกจาก business rules
- TiDB เก็บข้อมูลสถานบริการ, migration journal, accepted TMT pointer และ job/checkpoint state. Vercel Queues ส่งงาน candidate แบบ bounded; worker ใช้ lease/fencing และตรวจ version/manifest ก่อนให้ Admin รับรอง. TTMT Excel import มี product/import history และ readiness แยก.

### ข้อจำกัดของโฮสต์

- เว็บบน cloud เปิด connection เข้า LAN/JHCIS ไม่ได้อย่างปลอดภัย จึงใช้ Agent outbound เท่านั้น
- filesystem ของ function เป็น ephemeral ห้ามใช้เก็บ session, template, upload หรือ export ระยะยาว
- ออกแบบ Agent batch ให้ต่ำกว่าข้อจำกัด payload ของ provider (เป้าหมายไม่เกิน 1 MiB ต่อ request)
- cron ไม่ใช่ช่องสั่ง Agent หลัก Agent poll คำสั่งเป็นระยะเอง
- ตรวจเงื่อนไข plan ของผู้ให้บริการก่อน production โดยเฉพาะการใช้งานของหน่วยงาน
- Production ใช้ TiDB instance เดิม; ไม่มี TiDB branch/instance สำหรับทดสอบที่ได้รับอนุมัติ ห้ามสร้างหรือสมมติว่ามีโดยไม่มี approval แยก

### Production data safety boundary

- ห้าม `DROP`, `TRUNCATE` หรือ `DELETE` ข้อมูล production และห้าม reset migration journal นอก runbook/approval ที่ระบุชัด
- schema, migration, Dataset Release, publish/rollback และ feature-flag change ต้องผ่าน explicit review และ operator approval ตามคำสั่งนั้น
- Dataset Release publish/activation ไม่เกิดจาก deploy, migration หรือ application startup โดยอัตโนมัติ
- Developer/test tooling ห้ามเขียนหรือเปลี่ยน `jhcisdb`; การเข้าถึงที่รองรับมีเฉพาะ Windows Agent ซึ่งอ่านฐาน JHCIS แบบ read-only ตามขอบเขตด้านล่าง
- ห้ามให้ dev/test/operational tooling เชื่อม port 3333 หรือเลือก `jhcisdb`. Production credentials ใช้จาก external operator env ตาม runbook และห้ามใช้ `.env.local` เป็น fallback.

### สิ่งที่ยังไม่ทำในระยะนี้

- ไม่เชื่อม JHCIS โดยตรงจาก cloud
- ไม่ migrate ข้อมูลจริงจากฐานเก่า
- ไม่รองรับ PRODUCTCAT 2/4 จนมี concept TP/GP-F/GP-X ที่ยืนยันแล้ว

---

## 2. Windows Agent

Agent เป็นทางเดียวที่รองรับสำหรับดึง JHCIS จากวง LAN เปิดเฉพาะ outbound HTTPS ไม่เปิด MySQL port ออกอินเทอร์เน็ต
ซอร์สอยู่ที่ `agent/windows/` ไฟล์ติดตั้งเผยแพร่ผ่าน GitHub Releases ไม่เก็บใน repo

### ประสบการณ์ผู้ใช้

1. ผู้ใช้ login แล้วเปิดหน้า "เชื่อมต่อ JHCIS"
2. ดาวน์โหลด Setup จาก GitHub Releases แล้วติดตั้งบนเครื่องในวง LAN เดียวกับ JHCIS
3. เว็บสร้าง enrollment link อายุ 10 นาที ใช้ได้ครั้งเดียว และเปิด `tmtagent://enroll?...`
4. Agent กรอก IP JHCIS ช่องเดียวก่อน ค่าเริ่มต้น port 3333, database `jhcisdb`, user `root`
5. Agent ทดสอบฐาน อ่าน `office.offid` และเชื่อมได้ต่อเมื่อรหัสตรงกับสถานบริการที่ออก token
6. icon tray แสดง connected/waiting/error และเปิด Settings/Reconnect/Logs/Quit ได้ตลอด

รหัสฐาน JHCIS กรอกและเก็บใน Agent เท่านั้น ป้องกันด้วย Windows DPAPI **ไม่ส่งขึ้น server**

### Reconnect และย้ายสถานบริการ

- Settings ต้องเปิดได้เสมอแม้เคย enrollment แล้ว
- Agent มี `installationId` แบบ UUID ที่คงที่ระดับเครื่อง เก็บเฉพาะ identity ที่ไม่มี secret ใน
  `%ProgramData%\TMTDrugMasterPlatformAgent\installation.json`; config/credential/JHCIS password
  ยังอยู่ใน `%LOCALAPPDATA%` และป้องกันด้วย DPAPI ของ Windows user
- ถ้ายังไม่มีไฟล์ machine identity จะย้าย `installationId` จาก config เดิมแบบ atomic ก่อนสร้างค่าใหม่
- Admin ออก token ที่ผูก `target_installation_id` เพื่อ re-enroll installation เดิมได้ และ Agent ต้องบันทึก
  canonical id ที่ server ตอบกลับ
- เมื่อเปิด enrollment link ใหม่ ตัว tray ที่รันอยู่ต้องโหลด config ใหม่ทันที
  (ทำผ่าน named pipe ใน `single_instance.py`) ไม่ให้ process ที่สองเขียนค่าแล้วตัวแรกใช้ค่าเก่า
- ออก credential ใหม่ก่อน แล้ว revoke credential เดิมของ installation เดียวกัน
  **ต่อเมื่อ Agent ใช้ key ใหม่สำเร็จแล้ว** (การส่ง request ที่เซ็นผ่านคือหลักฐานว่าบันทึกสำเร็จ)
- credential ใหม่บันทึก replacement id แบบ explicit จึงไม่พึ่งลำดับ timestamp ที่อาจชนกัน
- ห้าม revoke Agent เครื่องอื่นใน facility เดียวกัน
- เปลี่ยน facility ต้องตรวจ `office.offid` ใหม่และไม่รับคำสั่งก่อนจับคู่สำเร็จ

### JHCIS query contract

```sql
SELECT drugcode, drugname, drugnamethai, druggenericname,
       drugtype, pack, unitsell, unitusage, cost, sell,
       nationaccount, drugcode24
FROM cdrug
WHERE drugflag = '1'
  AND drugtype IN ('01', '10')
ORDER BY drugcode;
```

ก่อน query ยาต้องอ่าน `office.offid` ที่เป็นรหัส 5 หลักและไม่ใช่ `0000x` ต้องได้สถานบริการเดียวที่แน่นอน
มิฉะนั้นหยุด sync ทั้งหมด อ่านทุกอย่างใน `START TRANSACTION READ ONLY`

### API endpoints (v1)

| Endpoint | เซ็น | หน้าที่ |
|---|---|---|
| `POST /api/v1/agent/enroll` | ไม่ (ใช้ enrollment token ครั้งเดียว) | แลก token เป็น key/secret ของ installation |
| `POST /api/v1/agent/commands/poll` | ใช่ | claim คำสั่งถัดไปแบบ atomic |
| `POST /api/v1/agent/commands/complete` | ใช่ | รายงานผลด้วย `commandId` + `claimToken` |
| `POST /api/v1/agent/sync/begin` | ใช่ | เปิด session พร้อม `expectedRows` |
| `POST /api/v1/agent/sync/batch` | ใช่ | ส่งแถวเข้า staging (สูงสุด 500 แถว/ครั้ง) |
| `POST /api/v1/agent/sync/finish` | ใช่ | ตรวจจำนวนแถวแล้ว commit แบบ atomic |

`commands/complete` ใช้ `claimToken` ใน body แทน command id ใน path เพื่อให้ทุก endpoint เป็น path คงที่
ซึ่งจำเป็นเพราะ path เป็นส่วนหนึ่งของ canonical string ที่ใช้เซ็น

Payload JSON ไม่เกิน 1 MiB เริ่ม batch 300 แถวและลดอัตโนมัติเมื่อเกิน limit

### Authentication ของ Agent

ทุก request หลัง enrollment ส่ง header: `X-Agent-Key`, `X-Agent-Timestamp`, `X-Agent-Nonce`,
`X-Agent-Signature`, `X-Agent-Protocol: 1`

canonical string:

```text
v1\n
POST\n
<path>\n
<unix timestamp>\n
<nonce>\n
<sha256(body bytes)>
```

signature = HMAC-SHA256 ด้วย Agent secret

ฝั่ง server ต้อง: บังคับ HTTPS · constant-time compare · clock skew ไม่เกิน 5 นาที · nonce ใช้ครั้งเดียว ·
ตรวจ credential active + installation + facility ทุก request · ตรวจ `officeId` ตรงกับ facility ของ credential
ทั้ง begin/batch/finish · validate ทุก field ก่อน staging · commit เมื่อ finish สำเร็จเท่านั้น ·
log เฉพาะ key id/error code **ห้าม log secret/password/body**

การเซ็นฝั่ง Python (`agent/windows/tmt_agent/security.py`) กับฝั่ง Node (`src/modules/agent/signature.ts`)
ต้องให้ผลตรงกันทุกไบต์ ถ้าแก้ฝั่งใดฝั่งหนึ่งต้องแก้อีกฝั่งพร้อมกัน

### Polling และคำสั่ง

- poll ทุก 15–30 วินาที พร้อม exponential backoff + jitter เมื่อ Central error
- ถ้าอ่าน JHCIS ไม่ได้ Agent ยังส่ง heartbeat ที่เซ็นแล้วโดย `jhcisConnected=false` แต่ server จะไม่ claim คำสั่ง
  จึงแยกสถานะ Agent online ออกจาก JHCIS unreachable ได้
- server claim command แบบ atomic ป้องกันหลาย process รับงานเดียว
- command มี expiry และ idempotency key; งานที่ค้างเกิน 20 นาทีถูกปล่อยกลับเป็น pending
- command ที่รองรับ: `sync_now`, `test_connection`, `refresh_config`, `upgrade_notice`
- auto sync เป็น policy ที่ Agent ทำเอง ไม่พึ่ง cloud cron

### Build และ packaging

```powershell
cd agent/windows
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-build.txt
.\build.ps1
```

เวอร์ชันมาจาก `version.py` ไฟล์เดียว `build.ps1` ตรวจว่าไฟล์ที่ build แล้วรายงานเวอร์ชันตรงกันก่อนถือว่าสำเร็จ

#### Gate ของ build

`build.ps1` จะไม่ยอม package ถ้า gate ใด gate หนึ่งแดง ทั้งสี่ตัวมาจากบั๊กที่เคยหลุดออกไปจริง

| Gate | ดักอะไร |
|---|---|
| `ruff check --select F` | ชื่อที่ไม่มีอยู่จริงและ import ที่ไม่ได้ใช้ — 1.2.1 หลุดออกไปโดยอ้าง `self` ใน `@staticmethod` ทำให้การลงทะเบียนตายด้วย `NameError` ทุกครั้ง |
| `tests/test_signature.py` | canonical string และ HMAC ต้องตรงกับที่เซิร์ฟเวอร์คำนวณ |
| `tests/test_ui_smoke.py` | สร้างหน้าต่างจริงแล้วยิง callback ที่วิ่งเฉพาะบางเส้นทาง รวมถึง copy/paste และ signature ของ `AgentApi.enroll` |
| packaged self-test | รัน `.exe` ที่ build แล้วจริง ดัก lazy import ที่ PyInstaller เก็บไม่ครบ ซึ่งเห็นได้เฉพาะในไฟล์ที่ package แล้ว |

#### Copy / paste ในหน้าตั้งค่า

ทุกช่องกรอกและทุกค่าที่อ่านอย่างเดียวต้อง copy/paste ได้เสมอ กติกาสองข้อที่ห้ามพลาด

1. **ผูกด้วย keycode ไม่ใช่ keysym** — Tk ผูก Ctrl+C/Ctrl+V เดิมไว้กับ keysym และ keysym เปลี่ยนตาม
   keyboard layout พอสลับเป็นแป้นไทย Ctrl+C กลายเป็น Ctrl+แ ไม่มี binding ไหนตรง copy/paste จึงเงียบไป
   `_enable_clipboard` จึงผูก `<Control-KeyPress>` แล้วอ่าน `event.keycode` ซึ่งเป็นปุ่มจริงบนแป้นและไม่ขึ้นกับ layout
   (`VK_A/VK_C/VK_V/VK_X`) พร้อมรองรับ Shift+Insert และ Ctrl+Insert ที่ไม่เคยขึ้นกับ layout อยู่แล้ว
2. **ยิง virtual event ใส่ `tk.Entry` ตัวใน ไม่ใช่ `CTkEntry`** — `CTkEntry` เป็น frame ครอบ `tk.Entry`
   `bind()` ส่งต่อให้ตัวใน แต่ `event_generate()` **ไม่ส่งต่อ** `<<Copy>>` ที่ยิงใส่ตัวครอบจึงตกที่ frame
   ซึ่งไม่มี class binding แล้วเงียบหายไป ใช้ `getattr(entry, "_entry", entry)` เสมอ

`test_ui_smoke.py` ยืนยันทั้งสองข้อด้วยการยิง `<Control-KeyPress>` ที่มี `keycode` แต่ไม่มี keysym ละติน
ซึ่งเป็นรูปแบบเดียวกับที่แป้นไทยส่งมา หน้าต่างต้องถูก map และ focus ก่อน Tk จึงจะส่ง event สังเคราะห์ให้

ก่อนเผยแพร่ Agent รุ่นใหม่ต้องตรวจ code signing, installer ที่หยุด process เดิม, upgrade/uninstall artifact
และการเก็บ machine identity/config ตามนโยบาย โดยใช้ Inno Setup script ที่อยู่ใน repo

---

## 3. ความปลอดภัย

### ความลับ

- Git มีเฉพาะ `.env.example` production secrets ตั้งใน hosting dashboard
- แยก `SESSION_SECRET`, `APP_ENCRYPTION_KEY`, `CRON_SECRET`, TMT password และ DB password
- ค่าที่เคยเผยแพร่ในการสนทนาหรือไฟล์เดิมถือว่า compromised **ต้อง rotate**
- Agent DB password/secret เก็บด้วย Windows DPAPI; server เก็บ Agent secret แบบ encrypted at rest (AES-256-GCM)
- error/log/audit ต้อง redact password, authorization header, cookie, HMAC, enrollment token และเนื้อไฟล์

### Authentication และ authorization

- รูป QR เลี้ยงกาแฟแสดงได้ทั้งหน้าเข้าสู่ระบบและใต้เมนูหลังเข้าสู่ระบบ. ผู้ดูแลระบบเปลี่ยนหรือลบได้ใน `/admin#admin-coffee-qr`. รูปที่อัปโหลดเก็บใน `app_settings`. เมื่อลบรูป ระบบซ่อนส่วนเลี้ยงกาแฟทั้งสองตำแหน่ง รวมถึงรูปตั้งต้น. รองรับ JPG, PNG และ WebP แบบภาพนิ่ง ขนาดไฟล์ไม่เกิน 2 MB.

- password hash ใช้ Node `scrypt` พร้อม parameter/version ฝังใน hash **ห้าม fallback เป็น SHA/MD5**
- rate-limit login/signup/enrollment และบันทึก failed attempts โดยไม่เปิดเผยว่าบัญชีมีจริงหรือไม่
- public rate limit ใช้ fixed-window counter ร่วมใน `rate_limit_buckets`: login 15/5 นาที, signup 5/30 นาที และ Agent enrollment 10/10 นาที ต่อ HMAC ของ IP
  โดยไม่เก็บ raw IP; ถ้าฐานของ limiter ใช้ไม่ได้ให้ fail-open และ log `security.rate_limit_unavailable` โดยไม่ log IP/credential
- Vercel Cron เรียก `GET /api/internal/maintenance/rate-limits/cleanup` วันละครั้งเวลา `30 19 * * *` UTC
  route รับเฉพาะ `Authorization: Bearer <CRON_SECRET>` และ fail closed ก่อน query DB เมื่อ secret ขาดหรือไม่ตรง
- cleanup ลบเฉพาะ bucket ที่ `expires_at` เก่ากว่าเวลาปัจจุบัน 24 ชั่วโมง ครั้งละ 1,000 แถว สูงสุด 10 batches/10,000 แถวต่อ run
  ความล้มเหลว log `security.rate_limit_cleanup_failed` และตอบ 500 โดยไม่เปลี่ยน behavior ของ public limiter; backlog ที่เหลือรอ cron วันถัดไป
- session เป็น opaque random token เก็บ hash ใน DB rotate หลัง login และหลังเปลี่ยน password/role/status
- user ใหม่เป็น `pending` การ activate และการเปลี่ยน role/password ต้อง audit
- authorization เป็น deny-by-default; facility scope มาจาก verified session เท่านั้น
- admin destructive action ต้องเลือก facility และยืนยันด้วยรหัสสถานบริการ พร้อม immutable audit event

### การปกป้องข้อมูล

- TLS ทุก connection: browser, Agent, TiDB, TMT API
- database user ใช้สิทธิ์เท่าที่จำเป็น ไม่ใช้ root
- upload ตรวจ format จากลายเซ็นไฟล์, จำกัดขนาด/จำนวนแถว, เก็บ SHA-256
- ก่อน Production write ที่มีความเสี่ยง ต้องยืนยัน recovery point, backup/restore evidence และ retention ที่เกี่ยวข้องกับ import, export, audit และ staging ตาม [recovery checklist](#recovery-and-rollback).
- cleanup ของ staging/expired token/nonce เป็น daily job ที่ idempotent

---

## 4. การติดตั้งและใช้งาน

```bash
pnpm install
cp .env.example .env.local
pnpm keys:generate      # คัดลอกค่าที่ได้ไปใส่ .env.local
pnpm db:migrate         # สร้าง/อัปเดตฐานบน TiDB Cloud
pnpm bootstrap:admin    # สร้าง admin ครั้งเดียว รหัสผ่านสุ่มแสดงครั้งเดียว
pnpm dev                # http://localhost:3000
```

ถ้า `pnpm` ไม่อยู่ใน PATH ให้เปิดใช้ผ่าน corepack ที่มากับ Node: `corepack enable pnpm`

`.env.local` ต้องมีอย่างน้อย `DB_*`, `SESSION_SECRET` และ `APP_ENCRYPTION_KEY`
(`APP_ENCRYPTION_KEY` ใช้เข้ารหัส Agent secret ที่เก็บในฐาน จึงขาดไม่ได้)
production ที่เปิด Vercel Cron ต้องตั้ง `CRON_SECRET` แบบสุ่มอย่างน้อย 16 ตัวอักษรใน Vercel environment;
ห้ามใส่ secret ใน query string, config หรือ log
เมื่อต้อง rotate ให้สร้างค่าใหม่ชนิด Secret ใน Production แล้ว redeploy ก่อนยกเลิกค่าเดิม จากนั้นตรวจ request ที่ไม่มีหรือใช้ค่าเดิมว่าตอบ `401`
การตรวจแบบ manual ให้บันทึกจำนวน bucket แยก active/within-grace/expired ก่อนเรียก route, เรียกด้วย bearer ที่ถูกต้องเพียงครั้งเดียว
แล้วตรวจ response `deleted`/`batches`, จำนวน bucket และ log `security.rate_limit_cleanup`; request ที่ไม่มีหรือ bearer ผิดต้องตอบ `401` โดยไม่ query/write DB
`DB_DATABASE` ต้องเป็นฐานเฉพาะของแอป **ห้ามใช้ `sys`**

production ไม่มีตัวแปร `JHCIS_DB_*` เพราะ cloud ไม่ต่อ LAN ค่าเหล่านี้อยู่ใน Agent
`NEXT_PUBLIC_AGENT_INSTALLER_URL` ต้องเป็น URL ของไฟล์ Setup จริงจาก GitHub Release

### Migration

```bash
pnpm db:migrate
```

runner ตรวจ SHA-256 ของ migration ที่รันแล้ว **ห้ามแก้ไฟล์ที่ deploy ไปแล้วแม้แต่คอมเมนต์**
ถ้าแก้ runner จะปฏิเสธด้วย `Applied migration was modified` แก้ด้วย migration หมายเลขถัดไปเท่านั้น
ด้วยเหตุนี้โน้ต rollback จึงอยู่ที่นี่ ไม่ได้อยู่ในไฟล์ `.sql`

**0001_foundation.sql** — สร้างฐานทั้งหมดจากฐานว่างและมี foreign-key ผูกกัน จึงไม่มีการ undo บางส่วน
ให้ restore backup ก่อน migration หรือ drop ฐานทั้งก้อนหลังยืนยันชื่อ cluster และชื่อฐานแล้ว

**0002_agent_commands_and_export.sql** — การ rollback จะลบคิวคำสั่ง Agent และฟิลด์ส่งออกทั้งหมด

```sql
DROP TABLE agent_commands;
DROP TABLE standard_sync_runs;
ALTER TABLE agent_credentials DROP FOREIGN KEY fk_agent_credentials_installation;
ALTER TABLE agent_installations DROP FOREIGN KEY fk_agent_installations_facility;
ALTER TABLE agent_installations DROP COLUMN declared_office_id, DROP COLUMN enrolled_at;
ALTER TABLE drug_mappings
  DROP COLUMN dfscode, DROP COLUMN unit_price, DROP COLUMN distributor, DROP COLUMN ised,
  DROP COLUMN ndc24, DROP COLUMN packsize, DROP COLUMN pack_price,
  DROP COLUMN date_change, DROP COLUMN date_update, DROP COLUMN date_effective, DROP COLUMN notes;
DELETE FROM schema_migrations WHERE filename = '0002_agent_commands_and_export.sql';
```

**0010_mapping_export_checkpoints.sql** — เก็บ version ของ mapping ที่อยู่ในไฟล์ส่งออกสำเร็จล่าสุด แยกตาม facility
การสร้างไฟล์ล็อก facility ระหว่างอ่าน delta และบันทึก checkpoint; preview token ป้องกันจำนวน/ข้อมูลเปลี่ยนระหว่าง preview กับ download

```sql
DROP TABLE export_preview_tokens;
DROP TABLE mapping_export_checkpoints;
ALTER TABLE drug_mappings DROP INDEX uq_mappings_facility_id;
DELETE FROM schema_migrations WHERE filename = '0010_mapping_export_checkpoints.sql';
```

**0011_mapping_review_acknowledgements.sql** — เก็บ current acknowledgement ของ review ต่อ mapping โดยผูกกับ mapping version และ catalog state; audit history ยังอยู่ใน `audit_logs`

```sql
DROP TABLE mapping_review_acknowledgements;
DELETE FROM schema_migrations WHERE filename = '0011_mapping_review_acknowledgements.sql';
```

**0012_agent_identity_management.sql** — เพิ่ม machine heartbeat/JHCIS telemetry, IP ล่าสุด, ความสัมพันธ์ superseded และ target สำหรับ re-enroll Agent เดิม

```sql
DROP INDEX idx_agent_credentials_superseded_by ON agent_credentials;
ALTER TABLE agent_credentials DROP COLUMN superseded_by_credential_id;
DROP INDEX idx_agent_enrollment_target ON agent_enrollment_tokens;
ALTER TABLE agent_enrollment_tokens DROP COLUMN target_installation_id;
ALTER TABLE agent_installations
  DROP COLUMN superseded_by_installation_id,
  DROP COLUMN ip_address,
  DROP COLUMN last_jhcis_check_at,
  DROP COLUMN jhcis_connected,
  DROP COLUMN last_heartbeat_at;
DELETE FROM schema_migrations WHERE filename = '0012_agent_identity_management.sql';
```

**0013_shared_rate_limits.sql** — เพิ่ม fixed-window counter ร่วมสำหรับ public login, signup และ Agent enrollment; ไม่มี foreign key หรือ business data

```sql
DROP TABLE rate_limit_buckets;
DELETE FROM schema_migrations WHERE filename = '0013_shared_rate_limits.sql';
```

ก่อน rollback ต้องหยุด traffic ของ public endpoints หรือ deploy code ที่ไม่เรียกตารางนี้ก่อน ไม่เช่นนั้น limiter จะ fail-open ตาม policy

> **Historical rollout context:** ข้อความสถานะ Phase 2–7X ในคำอธิบาย migration 0014–0017 ด้านล่าง
> สะท้อนเวลาที่ migration แต่ละตัวถูกออกแบบ ไม่ใช่ production state ปัจจุบัน.
> ปัจจุบัน production journal ผ่าน 0017 แล้ว; ดู checkpoint ที่ `PROJECT_STATUS.md`.

**0014_tmt_data_model_v2.sql** — เพิ่ม 15 TMT source tables ตามชื่อ endpoint และ `tmt_sync_runs`/`tmt_sync_checkpoints` สำหรับ Phase 3 แบบ additive; ไม่แก้หรือลบ legacy standards/mapping/export tables และยังไม่ถูก apply production ใน Phase 2

Rollback ก่อนมี Phase 3 data/cutover เท่านั้น ต้องหยุด sync v2 และลบตาม dependency order:

```sql
DROP TABLE tmt_sync_checkpoints;
DROP TABLE tmt_version;
DROP TABLE tmt_sync_runs;
DROP TABLE tmt_relationship;
DROP TABLE tmt_concept;
DROP TABLE tmt_mastertmt;
DROP TABLE tmt_regno;
DROP TABLE tmt_atc;
DROP TABLE tmt_nlem;
DROP TABLE tmt_tpp;
DROP TABLE tmt_tpu;
DROP TABLE tmt_tp;
DROP TABLE tmt_gpp;
DROP TABLE tmt_gpu;
DROP TABLE tmt_gp;
DROP TABLE tmt_vtm;
DROP TABLE tmt_subs;
DELETE FROM schema_migrations WHERE filename = '0014_tmt_data_model_v2.sql';
```

**0015_ttmt_data_model_v2.sql** — เพิ่ม `ttmt_imports` และ `ttmt_products` แยก namespace จาก TMT แบบ additive; TTMT importer production เดิมยังไม่ cutover และ migration ยังไม่ถูก apply production ใน Phase 2

```sql
DROP TABLE ttmt_products;
DROP TABLE ttmt_imports;
DELETE FROM schema_migrations WHERE filename = '0015_ttmt_data_model_v2.sql';
```

หลังเริ่ม Phase 3 backfill ห้ามใช้คำสั่ง rollback ข้างต้นแบบ ad-hoc ให้ใช้ maintenance window/backup policy และประเมินข้อมูล sync/import ที่ต้องเก็บก่อนเสมอ

**0016_mapping_v2_identity.sql** — เพิ่ม nullable `standard_source` และ `standard_level` พร้อม index lookup ให้ `drug_mappings`; additive เท่านั้น, ไม่ backfill/เดา legacy identity และ apply production แล้วใน Phase 7.

ก่อนเปิด Mapping v2 ต้อง apply 0016 ผ่าน migration runner, มี TMT/TTMT v2 data ที่ตรวจ invariant แล้ว, ผ่าน local E2E/review regression และเปิดทั้ง `TMT_V2_BROWSER_ENABLED=1` กับ `TMT_V2_MAPPING_ENABLED=1`. ระหว่าง Phase 5 ให้ทั้งสองค่า production เป็น off; legacy mapping/export/catalog ต้องคงเป็น runtime หลัก.

Rollback ก่อนมี data v2 และหลังหยุด feature gate เท่านั้น:

```sql
ALTER TABLE drug_mappings DROP INDEX idx_mappings_standard_identity, DROP INDEX idx_mappings_facility_standard_source,
  DROP COLUMN standard_level, DROP COLUMN standard_source;
DELETE FROM schema_migrations WHERE filename = '0016_mapping_v2_identity.sql';
```

**0017_tmt_run_validations.sql** — เพิ่ม current validation evidence หนึ่ง row ต่อ `tmt_sync_runs.id` สำหรับ policy `validated-unverified-v1`; ผูก approved TTMT import, checkpoint/invariant/GPU evidence และ canonical SHA-256. FK ไป run ใช้ `ON DELETE CASCADE` เพื่อให้ `tmt-v2-only` reset invalidate evidence โดยไม่เพิ่มตารางลง 17-table DELETE allowlist. Migration นี้ยังไม่ apply production ใน Phase 7X.

**0019_ttmt_source_fidelity.sql** — เพิ่ม nullable `ttmt_type`, `change_date` และ `drug_group_nhso` แบบ additive ใน `ttmt_products` และ `ttmt_dataset_products`. Migration ไม่เปลี่ยน eligibility, ไม่แก้ approved TTMT hash และไม่ลบ/deactivate รหัสที่หายจาก import ใหม่. Rollback ก่อนมีข้อมูลที่อาศัยคอลัมน์เหล่านี้ทำได้ด้วยการ drop เฉพาะหกคอลัมน์หลังหยุด runtime; หลังเริ่มเก็บ source values ต้อง restore จาก backup/approved workbook แทนการ drop โดยพลการ.

Rollback ทำได้เฉพาะก่อนเปิด v2 flags/สร้าง validation production โดยหยุด runtime ที่อ้าง schema ก่อน:

```sql
DROP TABLE tmt_run_validations;
DELETE FROM schema_migrations WHERE filename = '0017_tmt_run_validations.sql';
```

**0018_versioned_standard_dataset_foundation.sql** — เพิ่มเฉพาะ metadata, release/pointer/manifest และ shadow tables `tmt_dataset_*`/`ttmt_dataset_products`; ไม่แก้, copy, backfill หรือใช้ตารางมาตรฐานเดิมเป็น runtime source. Migration ไม่สร้าง pointer row, dataset หรือ approved release.

**Migration 0018 pre-production compatibility rewrite:** ก่อน Production apply ได้เปลี่ยน shadow tables ทั้ง 15 จาก `CREATE TABLE ... LIKE` + `DROP PRIMARY KEY` เป็น explicit column definitions พร้อม final composite primary key `(dataset_id, <source-key...>)`, source indexes และ dataset FK ตั้งแต่ `CREATE TABLE`. Local clone rehearsal พบว่า MySQL 8.4 ต้องการ collation ของ FK string columns ให้ตรง source tables จึงกำหนดสาม external FK เป็น `utf8mb4_unicode_ci` โดยไม่เปลี่ยน logical contract. Hash ปัจจุบันคือ `321d760bc2a89efd69248bdce6a57a5562e108edd31a50524c2870a3ee94ec41`; hash ก่อนแก้ collation คือ `95d21cae6ded4f5f24b05f9caaab9338599f404ca904a404940001547b02c57e` และ original compatibility rewrite คือ `a8280d06412549e7f745ea138350d4113b8430d20a0322fcaed7e74d7a8c04ff`. Migration filename และ metadata/release/pointer contract ไม่เปลี่ยน.

Runner ตรวจ SHA-256 แบบ fail-closed และห้ามแก้ journal โดยตรง. Inventory ของฐาน local ที่ได้รับอนุญาตเมื่อ 2026-11-14 ไม่พบ journal 0018 hash เดิม; หาก environment ใดมี old hash ต้องหยุดและใช้แผน reconciliation แยก ห้าม reset/reapply/เปลี่ยน hash ใน journal. MySQL 8.4.3 ผ่าน fresh chain และ 0017→0018 transition แล้ว; TiDB write compatibility ยัง **NOT VERIFIED** จนกว่า ownership-guarded probe ด้านล่างจะผ่านและ cleanup ยืนยันครบ.

**Guarded Migration 0018 executor:** ใช้ `pnpm db:migrate:0018` เท่านั้นเมื่อได้รับอนุมัติ migration แยก. Command เป็น dry-run โดย default, ไม่โหลด `.env.local`, ไม่สร้าง database/journal และรับ env file ที่อยู่นอก repository เท่านั้น. Preflight ตรวจ exact target class/TLS, hash `321d760bc2a89efd69248bdce6a57a5562e108edd31a50524c2870a3ee94ec41`, journal 0001–0017 พร้อม hash, 0018 ต้องยังไม่มี และ Dataset Release tables ต้องยังไม่ปรากฏ.

```powershell
pnpm production:preflight -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation preflight

pnpm phase7:maintenance -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation maintenance --enable --execute --confirm-db drug_master_platform --maintenance-approved --actor-user-id <operator-uuid> --reason "approved maintenance window"

pnpm production:tidb-probe -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation tidb-probe --operation-id <new-uuid> --execute --confirm-db drug_master_platform --maintenance-approved --actor-user-id <operator-uuid> --reason "approved TiDB compatibility probe"

pnpm db:migrate:0018 -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation migrate-0018 --actor-user-id <operator-uuid> --reason "reviewed migration window"

pnpm db:migrate:0018 -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation migrate-0018 --execute --confirm-db drug_master_platform --confirm-migration 0018 --confirm-hash 321d760bc2a89efd69248bdce6a57a5562e108edd31a50524c2870a3ee94ec41 --maintenance-approved --actor-user-id <operator-uuid> --reason "approved migration window"
```

คำสั่ง execute ต้องใช้ maintenance mode ที่เปิดอยู่และ approval ของ operator จริง. Executor รัน DDL ทีละ statement, ตรวจ 19 tables, composite PK ที่ขึ้นต้นด้วย `dataset_id` และ dataset FK แล้วจึง insert journal 0018 เพียงครั้งเดียว. TiDB DDL ไม่ rollback ด้วย transaction; หาก statement, schema verification หรือ journal write ล้มเหลว ให้หยุดทันที เก็บ output ที่ redact แล้ว และทำ manual schema/journal reconciliation ตาม incident plan—ห้าม retry, drop table หรือแก้ journal โดยพลการ.

Migration 0019 ต้องรัน **หลัง 0018 เท่านั้น** เพราะเพิ่มคอลัมน์ในทั้ง `ttmt_products` และ `ttmt_dataset_products`. ใช้ `pnpm db:migrate:0019` แยกจาก generic runner; dry-run เป็นค่าเริ่มต้นและ executor ตรวจ exact hash `4c9772d57c1786fe5476b7e309b0ebdce41e709914f94697165ae2fae020a04f`, journal 0001–0018, dependency tables, partial columns, maintenance และ post-schema ก่อนบันทึก journal. การมี schema 0018 ไม่สร้าง pointer/release และไม่เปิด `ACTIVE_STANDARD_RELEASE_ENABLED`.

บน TiDB executor แยก reviewed 0019 เป็นหก single-column ALTER ตามลำดับ เพราะ `AFTER` ต้องอ้างคอลัมน์ที่มีอยู่ก่อน statement นั้น. ไฟล์ 0019 และ SHA-256 ใน journal ใช้ค่าเดิม. หากพบคอลัมน์บางส่วนโดยไม่มี journal ให้หยุดและตรวจ schema ก่อนดำเนินการต่อ.

```powershell
pnpm db:migrate:0019 -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation migrate-0019 --execute --confirm-db drug_master_platform --confirm-migration 0019 --confirm-hash 4c9772d57c1786fe5476b7e309b0ebdce41e709914f94697165ae2fae020a04f --maintenance-approved --actor-user-id <operator-uuid> --reason "approved TTMT fidelity migration"

pnpm ttmt:baseline:replace -- --environment production --env-file C:\secure\drug-master-production.env --readiness-file C:\secure\drug-master-readiness.json --production-intent --operation ttmt-replacement --file <approved-workbook.xls> --expected-current-hash <current-production-import-hash> --execute --confirm-db drug_master_platform --confirm-action "REPLACE TTMT BASELINE 20261001" --maintenance-approved --actor-user-id <operator-uuid> --reason "approved baseline replacement"
```

Migration 0018/0019, maintenance และ TTMT replacement ใช้ target classifier ร่วมกัน: `LOCAL_CLONE_REHEARSAL`, `TEST`, `PRODUCTION`. Local clone อนุญาตเฉพาะ `127.0.0.1:3306/drug_master_platform` พร้อม `--rehearsal`; legacy `drug_master_*test` เป็น test compatibility เท่านั้น ไม่ใช่ canonical architecture. Port 3333, `jhcisdb`, remote rehearsal target และ target ไม่รู้จักถูกปฏิเสธแบบ fail closed เสมอ.

Production classifier ต้องตรง `tidb-cloud`/`mysql2`, TLS verified, port 4000, database `drug_master_platform`, explicit `--production-intent` และ exact guarded operation. External env file ต้องอยู่นอก repository; loader ล้าง inherited `DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD/DB_DATABASE/DB_SSL` ก่อนอ่านไฟล์ จึงไม่มี `.env.local` fallback และ output ห้าม echo secret.

External readiness JSON เป็น non-secret operator record. ส่วน `storage` ต้องมีเวลาที่ operator ยืนยัน (`observationTimestamp`), ที่มาของคำยืนยัน (`headroomEvidence`), `operatorConfirmedAdequate: true` และรายการ operation ที่ครอบคลุม (`adequateForOperations`). ใส่ `currentUsageBytes`, `quotaBytes` และ `availableBytes` ได้เมื่อมีค่าที่วัดจริง หรือเว้นไว้ได้เมื่อใช้คำยืนยันของ operator. ยังต้องระบุ TiDB export ID/manifest SHA, recovery rehearsal PASS, exact workbook SHA/row count และ active maintenance window/operator/operations. Migration และ replacement ต้องมี probe `{ operationId, result: "PASS", cleanup: "PASS", completedAt }`; probe เองใช้ readiness เดียวกันก่อนมี probe field.

Probe ใช้ table prefix `dm_probe_<operation-id>_*`, `CHAR(36)` + `utf8mb4_unicode_ci`, PK/index/FK, nullable ALTER, rollback และ two-connection `SELECT ... FOR UPDATE`. ทุก table มี ownership token 256-bit ใน `TABLE_COMMENT`; collision หรือ ownership ไม่ตรงทำให้ fail closed และห้าม drop. Probe ไม่อ้าง business tables, ไม่มี CASCADE และไม่ถือเป็นอนุญาต migration.

TTMT baseline replacement เป็น one-time operator action ผ่าน `pnpm ttmt:baseline:replace` ไม่ใช่ normal import mode. Canonical workbook `20261001` ปัจจุบันใช้ worksheet `l_ttmt_master_ed`, 9,654 unique codes และ SHA-256 `071cb3d3708865f8d1428e23f25216ba65e6acb21e436070587d98a59dbce5c3`; artifact นี้ได้รับอนุมัติใหม่หลัง binary identity เปลี่ยนและ structural/semantic re-audit ตรงกับสถิติสำคัญเดิม โดยไม่ได้อ้างว่า binary-equivalent กับ workbook ก่อนหน้า. Command ต้องใช้ env file นอก repository, dry-run/reference preflight ก่อน, exact workbook hash/sheet/15 columns/9,654 unique codes/17 `CANCEL`, maintenance, `--expected-current-hash` ของ baseline ปัจจุบันสำหรับ CAS และ confirmation `REPLACE TTMT BASELINE 20261001`. Execution เก็บ import/audit เดิม, archive identity ของ import เดิมแบบ auditable, ลบเฉพาะ mutable `ttmt_products` และสร้าง import ใหม่ใน transaction; mapped code ที่หายหรือ FK ที่ชี้ product ทำให้ fail closed. Import ปกติยัง reject duplicate version/hash เหมือนเดิม.

### Independent TMT validation (Migration 0020)

Apply guarded `pnpm db:migrate:0020` only after exact journal 0001–0019, approved maintenance, a fresh recoverable backup, and a TiDB probe including `FK_COLUMN_NULLABILITY`. Use the external Production env/readiness files, `--production-intent --operation migrate-0020 --actor-user-id <operator-uuid> --reason <reason>`. Dry-run is the default. Execute also requires `--execute --confirm-db drug_master_platform --confirm-migration 0020 --confirm-hash 4fe0509575fac3e4c967be8508d26fd27159e253148a984d7ebdf7e3abb54039 --maintenance-approved`.

0020 makes the three historical TTMT evidence fields nullable and retains the original foreign key and every validation row. Deploy the compatible reader before changing TTMT. Existing evidence keeps its original hash and assurance. New TMT-only validation requires 0020 and persists under `validated-unverified-v2`. For rollback, keep the widened schema and existing rows. Restoring the original NOT NULL columns or rolling back to the coupled reader after TTMT cutover requires a separate recovery plan. If DDL or journal recording fails, stop and inspect both. Never retry or reset the journal automatically.

### Phase 2C Active Standard Release gate

- `ACTIVE_STANDARD_RELEASE_ENABLED` เป็น default-off และเปิดเฉพาะค่า exact `1`; การมี migration 0018 อย่างเดียวไม่อนุญาตให้เปิด flag.
- ก่อนเปิดต้องมี pointer key `active-standard-release` ที่ชี้ approved release ซึ่งผูก TMT/TTMT datasets สถานะ `validated`, source ตรงชนิด และ validation evidence สถานะ `passed`. Missing/invalid pointer หรือ release ต้อง fail closed โดยห้าม fallback ไป live standard tables.
- เมื่อเปิด flag Search/RegNo/Graph/Detail, TTMT Search, Mapping v2, Readiness และ Export v2 ต้องใช้ release context เดียวต่อ operation และ dataset IDs ต้องอยู่ในทุก query/join/subquery ที่อ่าน shadow tables.
- Export preview รวม release ID ใน snapshot hash; download lock pointer row ภายใน transaction ก่อน resolve/build. Token stale ห้าม consume และห้ามเลื่อน mapping delta checkpoint; การเปลี่ยน standard release อย่างเดียวไม่เปลี่ยน `drug_mappings.updatedAt`.
- Rollback ของ application path คือปิด flag ให้กลับ legacy behavior. ห้ามเปิด production ก่อน Phase 2D baseline copy, manifest/evidence review, atomic publish และ production preflight ได้รับอนุมัติแยก; ห้ามสร้าง pointer หรือ publish release จาก application startup/deploy.

### Phase 2D guarded integration and release operations

- Preflight แบบ read-only ต้องยืนยัน source run/import, row counts, version และ validation evidence ก่อนสร้าง candidate ใด ๆ; ห้ามอ่านหรือเขียน production โดยอาศัย `.env.local` แบบ implicit.
- Copy ต้องสร้าง candidate TMT และ TTMT แยกกันใน `writing` แล้วเขียน **full snapshot** แบบ bounded batch ไปยัง `tmt_dataset_*`/`ttmt_dataset_products`; retry ใช้ row count/canonical primary-key order เดิมและ writer ต้อง lock candidate row ก่อนทุก batch. Incremental เป็นเพียง input ที่ต้อง materialize เป็น full snapshot ก่อน candidate ถูก `validated`.
- Manifest เก็บ count และ deterministic SHA-256 ต่อ table ใน `standard_dataset_manifests`; source เปลี่ยนระหว่าง copy, row copy ไม่ครบ หรือ manifest ไม่ตรงต้อง fail closed. Transient connection failure คง `writing` เพื่อ resume ได้; validated/failed dataset ห้ามเขียนย้อนหลัง.
- Candidate release ต้องผ่าน persisted `validated_unverified` evidence, current checkpoint/run/import linkage, manifest verification, latest RegNo conflict, versioned TMT invariants/GPU และ source-version provenance ก่อนสร้าง candidate และตรวจซ้ำก่อน approval/publish.
- Publish/rollback ต้องอยู่ใน transaction เดียว: สร้าง pointer row แบบ `INSERT IGNORE` เมื่อยังไม่มี, `SELECT ... FOR UPDATE` ด้วย key `active-standard-release`, compare expected active release ID, ตรวจ target approved/intact, เปลี่ยน pointer และเขียน audit. Rollback เลือกได้เฉพาะ release ที่ approved และเคย superseded; ห้าม copy/delete dataset rows.
- Guarded MySQL integration ต้องใช้ dedicated low-privilege account และฐาน local ที่ยืนยันว่าไม่มีอยู่ก่อน, apply migration ถึง 0018 เฉพาะฐานนั้น, ใช้ synthetic data และทดสอบ batch resume/source change, concurrent writer-vs-validation, evidence failure, concurrent publish, shared pointer lock และ rollback. Harness ต้องถือ advisory lock, บันทึก ownership token 256-bit ฝั่ง server และลบได้เฉพาะฐานที่สร้างในรอบนั้นหลังยืนยัน identity/name/token/lock ผ่าน connection ใหม่.
- Production preflight ต้องคง flag off, ยืนยัน backup/restore, migration journal ถึง 0017, TiDB compatibility/storage estimate, source run/import และ evidence read-only, แล้วขออนุมัติ maintenance แยก. ลำดับที่ปลอดภัยคือ deploy code แบบ flag off → apply 0018 → baseline/validate/approve → atomic publish → smoke consumers → อนุมัติเปิด flag แยก; rollback ใช้ pointer ไป approved release ก่อนหน้า หรือปิด flag โดยไม่ลบข้อมูล.
- Local MySQL integration วันที่ 2026-11-14 ผ่าน 9/9 และ local Production clone ผ่าน 0017→0018→0019→TTMT replacement. TiDB Cloud export 84 files/44 tables ผ่าน restore rehearsal บน isolated MySQL 8.4.3 โดยแปลงเฉพาะ `SET NAMES binary` เป็น `utf8mb4` สำหรับ MySQL JSON compatibility; source manifest ไม่เปลี่ยน. Recovery evidence ผ่านแล้ว แต่ TiDB probe จริง, operator storage record และ active maintenance approval ยังต้องครบก่อน Production write.
- `pnpm dataset:release -- <command> --environment <local|production> --env-file <explicit-file>` รองรับ `preflight`, `status`, `baseline`, `resume`, `validate`, `approve`, `publish`, `rollback`, `verify`. Mutation เป็น dry-run โดย default และทุก mutation ต้องส่ง `--expected-active-release-id <uuid|none>`; execution ต้องเพิ่ม `--execute --confirm-db <exact> --confirm-action "EXECUTE <command> <target-uuid>" --actor-user-id <uuid> --reason <text>` และต้องผ่าน maintenance, migration, validation/approval และ expected-active-release gates เดิม. `publish`/`rollback` ยัง compare pointer ซ้ำใน transaction; CLI ไม่โหลด `.env.local` อัตโนมัติและไม่ echo reason โดยบันทึกเฉพาะ SHA-256 ใน operational output.

Rollback ทำได้เฉพาะก่อนมี dataset data หรือ application code ที่อ่านตารางใหม่ และต้องหยุด runtime ที่อ้าง schema ก่อน:

```sql
DROP TABLE ttmt_dataset_products;
DROP TABLE tmt_dataset_relationships;
DROP TABLE tmt_dataset_concepts;
DROP TABLE tmt_dataset_mastertmt;
DROP TABLE tmt_dataset_regno;
DROP TABLE tmt_dataset_atc;
DROP TABLE tmt_dataset_nlem;
DROP TABLE tmt_dataset_tpp;
DROP TABLE tmt_dataset_tpu;
DROP TABLE tmt_dataset_tp;
DROP TABLE tmt_dataset_gpp;
DROP TABLE tmt_dataset_gpu;
DROP TABLE tmt_dataset_gp;
DROP TABLE tmt_dataset_vtm;
DROP TABLE tmt_dataset_subs;
DROP TABLE standard_dataset_manifests;
DROP TABLE standard_dataset_pointers;
DROP TABLE standard_releases;
DROP TABLE standard_datasets;
DELETE FROM schema_migrations WHERE filename = '0018_versioned_standard_dataset_foundation.sql';
```

ห้ามใช้ rollback นี้หลังมี staging/release/baseline data; ให้ใช้ approved maintenance window และ backup/restore plan แยกแทน. TiDB DDL ไม่ transactional จึงต้อง preflight ใน local test database ก่อน production approval.

### Phase 7 activation prerequisites (ยังห้าม execute)

ก่อน production cutover ต้องได้รับอนุมัติ Phase 7 แยกต่างหากและยืนยันอย่างน้อย:

- migrations 0014–0017 ผ่าน runner เดิมและ journal/hash ตรงบน production database ที่ยืนยัน identity แล้ว
- TMT v2 sync สำเร็จ, invariant report ได้ review และ TTMT import ที่จะใช้มีสถานะ succeeded
- mapping identity/backfill/reset plan, rollback window และผลกระทบ legacy ถูกอนุมัติ
- targeted Catalog/lifecycle/full/delta/preview/XLS regression และ production read-only smoke ผ่าน
- เปิด `TMT_V2_CATALOG_ENABLED`/`TMT_V2_EXPORT_ENABLED` ทีละส่วนตามแผน; ห้ามเปิดล่วงหน้าก่อน schema/data readiness

การปิด flags ต้องคืน runtime ไป legacy `standard_products` path โดยไม่ลบ v2 data. ห้าม drop legacy tables หรือแก้ migration เก่าใน cutover.

### Phase 7A readiness tooling (ยังห้าม production execute)

- `pnpm phase7:maintenance` อ่าน/เปิด/ปิด persistent `maintenance_mode` ใน encrypted `app_settings`; transition ที่เปลี่ยน state จริงสร้าง audit และ same-state เป็น no-op
- เมื่อ maintenance ON, server ตอบ `503 MAINTENANCE_MODE` หลัง authentication แต่ก่อน write ของ Agent sync/command, Catalog import/reconcile, Mapping save/review, Export preview/download และ admin facility-data clear; login/admin/read-only ยังทำงาน
- `pnpm tmt:v2:sync` reuse Phase 3 full/incremental/resume engine และ full เริ่ม `2013-01-01`; `pnpm ttmt:v2:import` เขียนเฉพาะ `ttmt_imports`/`ttmt_products`
- TMT runner fail run เมื่อ invariant โครงสร้างผิด (counterpart/level/MasterTMT/unknown/duplicate edge); FSN, dangling/self edge และ enrichment conflicts เป็น reviewable warnings ตาม source behavior ที่ยืนยันแล้ว
- `pnpm phase7:preflight` เป็น SELECT-only และคืน non-zero เมื่อ migration/maintenance/credential/table/MasterTTMT/flag gate ไม่พร้อม; `validated_unverified` ผ่าน readiness แต่รายงาน warning `TMT_V2_VALIDATED_UNVERIFIED`
- `pnpm tmt:v2:validate -- --environment <local|production> --env-file <explicit> --run-id <uuid> --dry-run` ตรวจ TMT terminal full-unverified run, checkpoints, optional ImageList failures, blocking invariants และ GPU `764169`. ใช้ migration 0020 เพื่อ persist evidence แบบ TMT-only; TTMT import ไม่เปลี่ยน TMT assurance เดิม. Production cutover ครั้งนี้ใช้ evidence เดิมโดยไม่ revalidate.
- `pnpm phase7:reset` default dry-run และต้องระบุ `--mode full|tmt-v2-only`; โหมด `tmt-v2-only` ใช้ exact 17-table DELETE allowlist ใน transaction และตรวจ counts ของ KEEP/business/TTMT/legacy tables ว่าไม่เปลี่ยน ต้องมี backup reference และ execute ต้องเพิ่ม `--execute --confirm-db <exact database>`
- production execution ของ runner/import/reset/validation ต้องยืนยัน TiDB Cloud host, port 4000, database `drug_master_platform`, migrations ตามที่ command ต้องใช้ (validation ต้องถึง 0017), maintenance ON และ env file explicit; ห้ามพิมพ์ credential

Rollback ของ maintenance boundary คือ disable ผ่าน CLI ที่ guard แล้วหลังตรวจ cutover state; reset ไม่มี automatic rollback หลัง commit จึงต้องอาศัย verified backup reference และ maintenance window. Phase 7A ไม่ apply migration, ไม่ reset, ไม่ sync/import และไม่เปิด flags บน production. Production MasterTTMT ของจริงยังต้องมาจาก owner ก่อน cutover.

DB integration tests เป็น fail-closed operational invariant: ต้อง opt-in ด้วย `ALLOW_DB_INTEGRATION_TESTS=1`, รันใน `NODE_ENV=test`, ใช้เฉพาะ localhost และฐานชื่อ `drug_master_*test`; test ห้ามโหลดหรือ fallback ไป `.env.local` ที่ production-equivalent

### TMT v2 sync engine operational state

- Phase 3 Admin API รับคำสั่งเฉพาะ Admin ที่ผ่าน maintenance guard และเฉพาะ Vercel Production ที่เปิด Phase 3 flags อย่างชัดเจน. ค่าเริ่มต้นให้ดูสถานะเท่านั้น.

**Phase 3 Admin monitoring** — แสดงเปอร์เซ็นต์ checkpoint ที่รายงานผลแล้ว (สำเร็จหรือไม่สำเร็จ) เทียบกับ checkpoint ที่ลงทะเบียนทั้งหมด รวมยอดรับ/บันทึกและช่วงข้อมูลจากทั้ง run. ตารางแสดงสูงสุด 100 รายการ เรียงผลล่าสุดก่อน. การรายงานครบทุก checkpoint ยังต้องรอผลตรวจเวอร์ชันและสถานะสุดท้ายของ run. หน้า Admin รีเฟรชทุก 15 วินาทีขณะมี run ที่ทำงานหรือเข้าคิว และทุก 60 วินาทีในสถานะอื่น. CLI บันทึก endpoint เมื่อ checkpoint มีผลแล้ว จึงแสดงผลล่าสุดที่ยืนยันได้.

**Validation-only recovery (v0.8.24)** — Admin ใช้ “ตรวจสอบซ้ำโดยไม่ซิงก์” ได้หลังอนุมัติแยกและยืนยันรหัส candidate ตรงกัน. ระบบตรวจ candidate ที่ fail invariant หลัง seed, API และ manifest ครบ, ไม่มี lease ที่ active, upstream version และ accepted base/generation ตรง, และ plan เดิมครบช่วง. Queue เดิมคำนวณ SHA และ row count ซ้ำทีละตารางเพื่อเทียบ manifest เดิม แล้วจึงรัน final validation. ขั้นนี้ไม่เขียนแถวข้อมูลมาตรฐาน ไม่โหลด checkpoint จาก API ซ้ำ และไม่ promote. หาก manifest หรือ version เปลี่ยน ให้คง accepted snapshot และตรวจหลักฐานก่อนพิจารณางานใหม่.

ถ้าชุดเดิมไม่มีเหตุให้ตรวจซ้ำ ให้เก็บเป็นหลักฐานและสร้าง candidate ใหม่จาก TMT API หลังได้รับอนุมัติ. ใช้ accepted baseline เดิมจนกว่าจะมี candidate ที่ผ่านการตรวจและได้รับอนุมัติให้เปิดใช้.

**Independent TMT candidate operations (0021)** — Additive tables เก็บ pointer/generation, immutable acceptance และ job/checkpoint/lease state. ใช้ versioned TMT tables เดิม. Full ครอบคลุมตั้งแต่ 2013-01-01 ถึงวันปัจจุบันตามเวลาไทย. Incremental seed จาก immutable baseline เป็นชุดเต็มแล้วอัปเดตช่วงต่อเนื่องครบตามแผน; baseline `validated_unverified` ยังคง assurance เดิมหลัง Incremental. Worker ตรวจ version drift, invariants และ manifest ครบก่อนอนุญาตให้ Admin อนุมัติ. Promotion ตรวจ version อีกครั้งและสลับ pointer พร้อม audit ใน transaction. Rollback เลือกเฉพาะ snapshot ที่เคยรับรองและเพิ่ม generation เพื่อปฏิเสธ export preview ที่ค้างอยู่. เก็บ TMT/TTMT เดิมและหลักฐานเดิม. Combined Dataset Release ยังปิดอยู่.

**TiDB Cloud compatibility** — Migration 0021 บังคับให้มี pointer เพียงแถวเดียวด้วย stored generated column และ unique index แม้ TiDB ปิดการบังคับใช้ `CHECK`. งานอ่าน manifest และคัดลอก snapshot แบบ batch ใช้ mysql2 text protocol สำหรับ `LIMIT`/`OFFSET` เพราะ TiDB Serverless ปฏิเสธ bound parameters ตรงตำแหน่งนี้ด้วย `ER_WRONG_ARGUMENTS`. ตรวจ exact DDL, foreign keys, row locks, lease fencing และ rollback ผ่าน probe แยกใน Production วันที่ 2026-11-28 และล้างตาราง probe ครบ.

**Durable executor** — โปรเจกต์ใช้ Vercel Hobby และเปิด Fluid Compute. [Vercel Queues](https://vercel.com/docs/queues/pricing) ให้โควตา 1,000,000 API operations บน Hobby. Queue callback ใช้ region `sin1`, project OIDC และหนึ่ง seed batch/checkpoint/manifest table ต่อ delivery. DB commit ของการรับงานเกิดหลัง Queue รับข้อความ ส่วน worker commit checkpoint พร้อม fencing ก่อนส่ง continuation และรอ Queue รับข้อความก่อน acknowledge. เมื่อเกิด retry ระบบอ่านตำแหน่งจาก DB; หมด lease แล้ว worker เดิมส่งผลไม่ได้. หลัง retry หมด หากต้นทางและชุดฐานยังตรงกัน ผู้ดูแลใช้ Resume ได้ในสถานะที่รองรับ. Full-unverified คงเป็น non-resumable. หลักฐาน hosted diagnostics และ TiDB ของ release เดิมอยู่ใน [Phase 3 checkpoint](PROJECT_STATUS.md#phase-3-admin-operations-checkpoint). ก่อนเปลี่ยน environment หรือ Queue limits ให้ตรวจ delivery/OIDC/retry และ TiDB อีกครั้งตามขอบเขตที่ได้รับอนุมัติ.

**ลำดับเปิดใช้งานหลังได้รับอนุมัติ release** — ใช้ external env file และ `pnpm tmt:candidate:ops` แบบ dry-run ก่อน. `--operation migrate-0021` ต้องตรวจ journal 0001–0020, maintenance และปิด CLI รุ่นเดิมทั้งหมดก่อน execute; ใช้ `--production-intent --actor-user-id <uuid> --execute --confirm-db drug_master_platform --maintenance-approved --recovery-reference <reference> --confirm-action "APPLY 0021 <SHA-256>"`. หยุดและตรวจ schema/journal หาก DDL ล้มเหลว. Bootstrap snapshot ด้วย `--operation tmt-candidate --dataset-id <uuid>` และ confirmation `BOOTSTRAP <uuid>` พร้อมเงื่อนไขเดียวกัน. ตรวจ hash ของ snapshot เทียบ live และหลักฐาน TMT ก่อนรับรอง. เปิด `TMT_INDEPENDENT_DATASET_ENABLED=1` หลัง bootstrap; เปิด `TMT_CANDIDATE_OPERATIONS_ENABLED=1` หลัง hosted readiness ผ่าน และให้ `ACTIVE_STANDARD_RELEASE_ENABLED` ปิดต่อไป. Rollback ด้วย pointer เดิมผ่าน Admin และคง flags สำหรับการอ่านไว้; ห้าม drop ตารางหรือแก้ migration journal.
- ก่อน Phase 3 release การเริ่ม/resume ผ่าน CLI `pnpm tmt:v2:sync` เท่านั้น. ใน Production ปัจจุบัน Admin แสดง readiness, recent runs และ checkpoint progress และใช้ guarded candidate controls เมื่อ readiness ผ่าน. การอ่านสถานะรีเฟรชทุก 15 วินาทีขณะมีงาน และงานเขียนทำต่อใน Queue. ตรวจ error/checkpoint ก่อน resume เฉพาะงานที่รองรับ. ห้ามใช้ legacy live writer แทน candidate path หรือทำงานยาวใน web request.
- `/api/v1/admin/ttmt-import` รับ MasterTTMT ผ่าน current TTMT v2 importer สำหรับ admin เท่านั้น, ใช้ `ttmt_imports`/`ttmt_products` และ audit เดิม; ไม่ใช้ legacy `standard_products` route หรือ pipeline
- run ผูกกับ `/version` ก่อน/หลัง, ใช้ checkpoint ต่อ endpoint/window และ data write + checkpoint success อยู่ transaction เดียวกัน
- initial windows เริ่ม `2013-01-01` สูงสุด 365 วัน; incremental ใช้ cursor แยก endpoint พร้อม overlap 30 วัน
- timeout/network/429/5xx retry สูงสุด 3 attempts พร้อม bounded exponential backoff/jitter และ `Retry-After`; 401/403 refresh token ได้ครั้งเดียว
- core 13 data endpoints ต้องผ่านทั้งหมด; ATC และ imagelist failure เป็น warning, image เป็น on-demand เท่านั้น
- persistence ไม่ prune จาก absence, ไม่ regress change date, เก็บ temporal NLEM/ATC/RegNo และรายงาน same-date conflict
- controlled local live verification ใช้ version `20261102`, core ready และ incremental replay เขียนใหม่ 0; production migration/cutover ยังเป็น **NO**

#### Degraded full sync preparation

`pnpm tmt:v2:sync -- --mode full-unverified` เป็น one-shot recovery mode สำหรับกรณี `/version` ว่างเท่านั้น ไม่ใช่ fallback ของ `resume`. Execution ยังคงต้องผ่าน production fingerprint, maintenance, `--execute` และ `--confirm-db <exact database>` ตาม guard เดิม และ engine จะปฏิเสธก่อนสร้าง run หากตาราง TMT v2 source/run/checkpoint/version ใดมีข้อมูล ดังนั้นต้องมี reset ที่อนุมัติแยกก่อนเสมอ.

Run ใช้ `mode=full_unverified`, marker `unverified:<20 hex>` และ terminal `status=unverified`/`TMT_VERSION_UNVERIFIED`; ไม่มีการเขียน `tmt_version` observation, ไม่สามารถ resume และไม่รายงาน `coreReady`. Core 13 endpoints และ ATC ต้องผ่าน retries/checkpoints ภายใน process เดียว; ImageList retry ตามปกติแต่ failure ถูกเก็บเป็น failed checkpoint/optional warning และไม่ปิด run. หลังจากนั้น blocking invariants และ acceptance ของ GPU `764169` ต้องผ่าน. แม้สำเร็จ ห้าม import TTMT, เปิด v2 flags หรือปิด maintenance จนกว่าจะได้รับ approval หลัง review counts/invariants แยกต่างหาก.

Phase 7I เพิ่มเฉพาะ capability นี้และ **ไม่ execute production reset/sync**.

### TMT Browser v2 activation gate

`TMT_V2_BROWSER_ENABLED` default-off และต้องมีค่า exact `1` จึงเปิด hidden `/admin/tmt-v2` กับ API read-only. ก่อนเปิดใน environment ใดต้องยืนยันครบ: migrations 0014/0015 ถูก apply ด้วย runner เดิม, v2 sync สำเร็จ, invariant report ได้ review แล้ว และผู้รับผิดชอบอนุมัติ enable flag. การเปิด flag ก่อน schema พร้อมจะทำให้ browser ใช้งานไม่ได้ จึงห้ามเพิ่ม production env ใน Phase 4. ปิด flag เป็น rollback ของ browser โดยไม่เปลี่ยน legacy standards/mapping/export/catalog paths.

การมี env flag เพียงอย่างเดียวไม่พอ: Browser, Mapping, Catalog/lifecycle และ Export v2 ใช้ central readiness เดียวกัน. Versioned run ต้อง `succeeded`; `full_unverified` ต้องคง `status=unverified`/`TMT_VERSION_UNVERIFIED` และมี validation policy `validated-unverified-v1` ที่ checkpoint snapshot, canonical evidence digest และ TTMT import ปัจจุบันตรงกัน. Evidence หาย/ผิด policy/TTMT เปลี่ยน/checkpoint เปลี่ยนตอบ `503 TMT_V2_NOT_READY`; ระบบไม่แก้หรือปิด env flag ให้อัตโนมัติ และ UI ต้องแสดง degraded status.

การล้าง Agent test data ใช้ `scripts/purge-agent-test-data.mjs --env <ไฟล์>` เพื่อดูจำนวนแบบ dry-run ก่อนเท่านั้น
การลบจริงต้องเพิ่ม `--execute-agent-test-data --confirm-database <ชื่อฐานตรงกัน>` และต้องได้รับอนุมัติฐาน/ขอบเขตก่อน สคริปต์ไม่ลบ `source_drugs`
และจะเก็บ `agent_sync_sessions` ที่ยังถูกอ้างด้วย `source_drugs.last_seen_sync_id` เพื่อไม่ทำลาย provenance ของ business snapshot

ห้ามใช้ rollback บน production โดยไม่มี maintenance window ที่อนุมัติแล้ว

### บัญชี admin ตัวแรก

`pnpm bootstrap:admin` สร้าง admin กลางได้ครั้งเดียว และจะปฏิเสธถ้ามี admin อยู่แล้ว
ปกติจะสุ่มรหัสผ่านและแสดงครั้งเดียว ถ้าตั้ง `BOOTSTRAP_ADMIN_PASSWORD` ใน `.env.local`
จะใช้ค่านั้นแทน — สะดวกตอนพัฒนา แต่สคริปต์จะปฏิเสธเมื่อ `NODE_ENV=production`

บัญชีนี้ถูกตั้ง `must_change_password = 1` เสมอ และควรลบ `BOOTSTRAP_ADMIN_PASSWORD`
ออกจาก `.env.local` ทันทีหลัง login ครั้งแรก

---

## 5. Production verification checklist

**Replacement gate (2026-11-28).** ใช้ fresh backup และ isolated restore rehearsal ที่ตรงกับ Production ก่อน cutover ตรวจ TiDB headroom, transaction limits และ RU จากหลักฐานจริง. เตรียมและ validate fresh Full Sync โดย active dataset เดิมยังให้บริการ ตรวจผู้ใช้ทุกเส้นทางก่อนเจ้าของอนุมัติการสลับพร้อมกัน และยืนยัน rollback ได้. การลบข้อมูลเดิมมี dependency, archive, restore และ rollback gates รวมถึงอนุมัติแยก. คง Combined Dataset Release OFF. ดู [Stages 06–07](TMT_ARCHITECTURE_REPLACEMENT_PLAN.md#delivery-stages-and-gates). การอนุมัติ roadmap ไม่ใช่การอนุมัติรัน Production.

ระบบ deploy production แล้ว ส่วนนี้แยกหลักฐานที่ตรวจแล้วออกจาก hardening ที่ยังค้าง
เพื่อไม่ให้ deployment status ถูกตีความว่า checklist ทุกข้อผ่าน ดู checkpoint ล่าสุดที่ [PROJECT_STATUS.md](PROJECT_STATUS.md)

### Verified

- [x] Phase 2 Production ผ่าน guarded TiDB probe, migration journal ถึง `0020`, TTMT audited replacement และ post-cutover integrity วันที่ 2026-11-28. ปิด maintenance แล้วและ Dataset Release ยังปิดอยู่.
- [x] Phase 3 Production ผ่าน hash/journal verification ถึง `0021`, TiDB probe และ cleanup. Accepted TMT bootstrap ตรวจ manifest เทียบ live ก่อนสลับ pointer และคง assurance `validated_unverified`.
- [x] Phase 6 ตรวจ Vercel Production และ public health ที่ release `0.8.23`. Journal และ maintenance ใช้หลักฐาน cutover/release เพราะ public endpoint ไม่รายงานสองค่านี้. ดู [Phase 6 checkpoint](PROJECT_STATUS.md#phase-6-verification-and-closure).
- [x] shared DB rate limit สำหรับ login/signup/enrollment ผ่าน controlled production verification
- [x] daily expired rate-limit bucket cleanup และ `CRON_SECRET` เปิดใช้บน production; cron `30 19 * * *` UTC และ controlled invocation ผ่าน
- [x] Agent 1.3.0 fresh enrollment/re-enrollment, credential rotation และ duplicate protection ผ่าน controlled verification
- [x] `office.offid` ต้องตรงกับ facility สำหรับ sync และ mismatch ถูกปฏิเสธ
- [x] heartbeat รายงาน Agent online แยกจาก JHCIS unreachable ได้
- [x] Mapping lifecycle/review acknowledgement และ Export full/delta checkpoint ผ่าน targeted production verification
- [x] installer รักษา ProgramData installation identity หลัง restart/uninstall/reinstall ใน local controlled test

### Outstanding

- [ ] ทดสอบ tenant isolation แบบ exhaustive ครบทุก API รวม body/query ที่ปลอม `facilityId`
- [ ] enforce `must_change_password` flow ให้ครบ
- [ ] ทบทวน CSP/security headers
- [ ] ทดสอบ Excel contract ด้วย Excel จริงทุกครั้งที่มีการแก้ writer; ตรวจเลขศูนย์นำหน้า, NDC24, ภาษาไทยและวันที่
- [ ] ทดสอบ installer matrix เพิ่มเติมบน Windows 10/11, non-admin user และชื่อเครื่อง/พาธภาษาไทย
- [ ] ทดสอบ sync ปริมาณ 30,000 แถวและ incomplete-session failure บน environment ที่ควบคุมได้

### Operational follow-up

- [ ] เพิ่ม CI workflow และ monitoring/alert สำหรับ Agent, TMT sync, import/export และ auth anomaly
- [ ] เพิ่ม automatic cleanup สำหรับ staging, expired token/nonce และ preview records
- [ ] ซ้อม restore จาก backup หลัง migration 0021 ในฐานแยกที่อนุมัติ แล้วตรวจ journal/schema และข้อมูลสำคัญ
- [ ] กำหนดนโยบาย backup retention และระยะเก็บ import, export, audit และ staging
- [ ] ยืนยัน live TMT synchronization ในงานที่ได้รับอนุมัติแยก ตรวจ candidate isolation, version/manifest และความพร้อมของ accepted dataset ตลอดงาน. Promotion ต้องได้รับอนุมัติแยก.
- [ ] reconcile production checklist/UAT กับ owner เป็นระยะโดยไม่ตีความ deployment ว่าเท่ากับผ่านทุก gate

### Recovery and rollback

เก็บหลักฐาน deployment SHA, version และ health แยกจาก DB state. เมื่อจำเป็นต้องยืนยัน journal/maintenance สด ใช้ guarded `pnpm production:preflight` ด้วย external operator env/readiness และ `--production-intent --operation preflight`. Preflight รายงาน migration ล่าสุดและ maintenance แบบอ่านอย่างเดียว. การตรวจ hash ทั้ง chain ใช้ผล journal verification จาก guarded migration tooling หรือการเปรียบเทียบ journal แบบ SELECT-only ที่ได้รับอนุมัติ. ไม่ใช้คำสั่ง enable/disable เพียงเพื่อทดสอบสถานะ.

1. **Application regression.** ตรวจ SHA ของ deployment ก่อนหน้าและความเข้ากันกับ journal/pointer/flags ปัจจุบัน. สำหรับ regression จาก v0.8.23 ให้ประเมิน v0.8.22 (`685ec6d3fde47cea5b3693e768e5e972e74242f6`) ซึ่งใช้ schema 0021 เหมือนกัน. สลับ deployment เฉพาะหลังอนุมัติและตรวจ health, footer, Admin, Standards และ Mapping. คง schema และ Combined Dataset Release OFF.
2. **TMT dataset regression.** ใช้ guarded Admin rollback ไปยัง snapshot ที่เคยรับรองหลังอนุมัติ. ตรวจ accepted generation, assurance, audit และผลอ่านของ consumer. การเปลี่ยน generation ต้องปฏิเสธ Export preview token เดิม. ห้ามล้าง snapshot หรือย้อน migration journal.
3. **Schema/data incident.** หยุด write และเก็บหลักฐานที่ redact แล้ว. ตรวจ provider export/backup checksum, เวลา, journal และความครบของข้อมูลก่อนเลือก recovery point. ใช้สำเนา restore ในฐานแยกที่ได้รับอนุมัติและเทียบ counts, constraints กับข้อมูลสำคัญก่อนตัดสินใจเรื่อง Production. ห้าม auto-retry partial TiDB DDL หรือ restore ทับ production โดยอัตโนมัติ.
4. **Evidence and limits.** TiDB Cloud export `exp-5cdjkve5g5cklkxyb4ucfciplm` เคย restore บน isolated MySQL และมี logical backup ก่อน 0021 บันทึกใน [PROJECT_STATUS.md](PROJECT_STATUS.md#phase-3-admin-operations-checkpoint). หลักฐานนี้รองรับ recovery procedure. การยืนยัน backup ล่าสุด, restore drill หลัง 0021 และ retention ยังเป็นงานปฏิบัติการก่อนใช้ recovery point ครั้งถัดไป.

## Stage 03 canonical TMT rehearsal

Migration `0022_tmt_atomic_publication.sql` adds candidate layout/evidence, ImageList metadata, binary-keyed NLEM/ATC/RegNo tables and publication lineage. The older temporal tables remain available to pre-cutover readers. Typed staged rows and typed before-images are scoped in the existing versioned tables. The first canonical Full starts from the current accepted pointer and publishes a distinct root. An Incremental reuses that root and stages actual changes. Approval checks the sealed plan/result and patch hashes, fresh upstream version and base generation. Publication verifies the effective manifest in the same transaction as the data and pointer changes. Predecessor rollback verifies the journal, both sides of the delta and the restored manifest, then advances the pointer generation.

Only use the rehearsal switch `TMT_ATOMIC_PUBLICATION_ENABLED=1` in an isolated development environment with independent TMT enabled and combined Dataset Release OFF. Verify the isolated database identity before applying `0022`. For repeatable tests use a fresh MySQL 8.4.3 process with TCP disabled and an ownership-verified temporary named pipe, then run `tests/tmt-atomic-mysql.test.ts` with its fixture variables. The web consumer cutover belongs to Stage 04. Existing consumers must not use the rehearsal pointer. Keep the switch OFF in any environment serving existing consumers. No live upstream call is needed for this rehearsal.

The provisional whole-publication ceiling is 32 MiB and 100,000 estimated KV mutations, including indexes, before-images and evidence. A rejected delta remains unpromoted and requires a separately validated Full. Rehearsal intake halts at eight failed/stale layouts or 2 GiB estimated retained canonical data. Resolve capacity through separately approved archive and recovery procedures. The engine does not expire historical evidence. Stage 05 measures the real TiDB forward/inverse budgets, worklist latency, aggregate RU, storage, and cross-instance recovery. Case- or accent-distinct temporal values remain separate in canonical storage. The RegNo conflict policy retains its historical collation.

## Stage 04 local cross-page integration

Use the dedicated `127.0.0.1:3306/drug_master_platform_architecture_dev` schema with MySQL 8.4.3 and migration `0022`. Keep Laragon on 8081. The Stage 03 rehearsal switch can now be used with the integrated local consumers. It remains prohibited for Production activation. Keep independent TMT enabled and Combined Dataset Release OFF during the rehearsal. Managed Queue actions retain their existing hosting and operator guards.

The logical publication UUID and generation identify an operation. Content queries use the materialized root and the corresponding temporal tables on the same repeatable-read connection. Mapping and Catalog writes check the generation under the pointer lock. Full and Delta downloads verify the original preview token under that lock before consuming the token or advancing checkpoints. A 409 generation-change response asks the user to reload and search again. TTMT lookups do not use the TMT root.

TPU images are requested by the signed-in user and served privately without caching. The client coalesces concurrent requests for the same TPU, limits the decoded upstream response to 16 MiB and sets an 18-second upstream deadline. The route serves only recognized raster data for the requested TPU with a 4,000,000-byte JSON cap, below the [Vercel response limit](https://vercel.com/docs/functions/limitations#request-body-size). Missing images and oversized or failed responses affect only the image section. Browser storage and database payload persistence are excluded.

v0.8.33 supersedes the Stage 04 gallery response. The measured upstream body for TPU `108504` was 27,512,326 bytes. Only the upstream `/image` body cap rises to 32 MiB, retaining the 18-second deadline. The server coalesces at most two upstream requests at a time and may reuse one in-memory gallery for 30 seconds. HTTP responses stay private and no-store. Sharp limits decoded input to 25 million pixels and two concurrent transforms per process, with at most four seconds per encoding attempt. Individual WebP thumbnails (400 px) and previews (1600 px) fit within a 4,000,000-byte per-response budget. Original raster streaming is limited to 12 MiB. Above that, the original tab shows a notice and requests the preview. No image payload is persisted.

For the first Full candidate `05a78b7f-4493-43d0-945e-f001e78dcb72` only, use Admin validation-only recovery on the protected Stage 06 preparation target. Recovery rechecks the pinned version, completed checkpoint plan, all manifests, and structural and GPU invariants. The RegNo groups must match the verified source archive digest exactly. It reuses persisted checkpoints and retains all values. Approval and publication remain separate, with assurance capped at `validated_unverified`.

Run the synthetic consumer integration with `TMT_ARCHITECTURE_LOCAL_FIXTURE=1 pnpm exec vitest run tests/tmt-atomic-mysql.test.ts` (set the variable in the current shell on Windows). That fixture accepts only the dedicated schema, verifies the server/version, checks migration hashes on reuse, and retains synthetic test data. Use the fixture only in an environment dedicated to the replacement branch.

### Stage 05 isolated verification checkpoint

The canonical reader uses repeatable-read isolation on both supported engines. MySQL keeps its read-only transaction. TiDB uses its standard transaction start and reads the accepted pointer first. Do not change TiDB no-op settings to enable MySQL-specific transaction syntax. The partial v0.8.28 checkpoint records measured results, synthetic local restore and three remaining pre-cutover gates in [Stage 05 verification](TMT_ISOLATED_VERIFICATION.md).

## Stage 06 preparation checkpoint

On 2026-11-29 the owner authorized preparation. TiDB Cloud Starter `drug-master-production` (instance `10462845017133230857`) is Active in AWS Singapore, matching `tmt-master`. The creation form displayed two of five free MySQL slots used before provisioning and a monthly spending limit of $0. The new `drug_master_platform` database was confirmed empty, with zero tables and 0 MiB row-based storage at the checkpoint.

The read-only inventory of `tmt-master` found 66 tables, 21 migration entries, 2 users, 3 facilities, 3 settings, 9,654 TTMT products, 1 catalog import with 558 rows, 177 mappings, 0 export checkpoints and 291 audit records. Retain business records and their references, including all existing mappings. Keep old TMT datasets, jobs and candidate history recoverable in the archive. Preserve the source identity of mappings and resolve their references against the new Full dataset before approval.

The source logical export `exp-useqwineezf35nh5nfdac4xele` used the 2026-11-29 03:39:57 UTC snapshot. The operator-local archive `DrugMasterBackups/stage06-source-archive-20261129` contains 125 Zstandard SQL files (66 table definitions, 58 data files and 1 database definition), totaling 65,179,800 bytes. All compressed streams passed integrity checks and the application schema was the only schema in the package. The per-file SHA-256 manifest digest is `d4b8496ae7a4d6f43b11dca01b0c428f2945944c9365f158b7ee83a0e9efc616`. The archive is verified at the file level. Isolated restore and content comparison are pending. Keep the archive and manifest outside Git under operator access controls.

Restored the source archive into a separate TCP-disabled MySQL 8.4.3 process. All 66 tables and 21 migration hashes matched. The restore used `utf8mb4` in place of `SET NAMES binary` in the import stream. The archive stayed unchanged. Both accounts had compatible scrypt hash formats and active role/facility scope. Five declared account/facility foreign-key references had zero orphans. The archive contained 22 audit actor references to past IDs outside the two current accounts. Preserve those records and IDs as historical evidence.

Verified independent TLS bindings for `drug-master-production`, `dmp-architecture-test`, and free Starter `dmp-architecture-restore-test` (`10932358722927327944`). Initialized the new production schema through `0022` and verified 22 hashes and 72 tables. TiDB rejected 0019's combined `AFTER` clauses without creating partial columns. The reviewed single-column sequence succeeded with the original migration hash. Verified row digests before committing the business transfer, including 2 users, 3 facilities, 3 settings, 9,654 TTMT products with 2 historical imports, 177 source rows, 177 mappings, 558 catalog rows and 291 audit records. User IDs, usernames, password hashes, roles, status and facility links matched. Sessions remain in the archive and the new database has zero sessions. Actual fresh login must be verified on the protected deployment.

Protected deployment `dpl_4wXt5QSGhwvPDe44uqdBPgReW1RM` is Ready in the separate `drug-master-stage06-prep` Vercel project, using tracked v0.8.28 source `73ec61428d99f39860adc611f82431154fad4795`. The generated deployment URL redirects unauthenticated requests to Vercel SSO. Authenticated health returned HTTP 200 with DB healthy and TLS required. The login page returned HTTP 200. Actual account login remains an owner check. The new runtime uses a dedicated read/write SQL account and a fresh session secret. Runtime bindings are scoped to this separate project's Production environment. The live deployment and aliases were left in place.

v0.8.29 allows the first Full on an empty generation-zero pointer only in the protected Stage 06 project with the pinned TiDB tenant and TLS identity. Incremental still requires a baseline. The first candidate uses its own ID in the existing non-null reference columns, keeps the pointer empty while running or awaiting approval, and becomes generation one only after the same manifest and approval checks. It has no prior dataset to roll back to. Later generations retain existing rollback rules. The [three isolated gates passed](TMT_ISOLATED_VERIFICATION.md#confirmed-compatibility-fix-and-remaining-gates). Set `TMT_CANDIDATE_OPERATIONS_ENABLED=1` only on the protected preparation deployment. The owner starts Full manually. Preview receives no bindings to either production database. Combined Dataset Release remains OFF.

For final approval, record the validated Full candidate, manifests, source version, readiness and protected deployment. Retain the existing Production deployment and its connection to `tmt-master` as a matched rollback pair. Before switching, verify that the recovery artifacts restore and record the prior deployment and bindings using operator-managed secret storage. If critical checks fail, route traffic to the retained deployment with its original database binding and verify health and essential reads. Keep Combined Dataset Release OFF and obtain separate owner approval before merge, traffic switch or publication. No application deployment or old Production write occurred during preparation.

The approved public cutover uses the `drug-master-platform` Vercel project with `TMT_CANONICAL_PRODUCTION_ENABLED=1`, atomic publication and independent TMT enabled, and Combined Dataset Release OFF. The guard pins the public project and replacement TiDB tenant and requires TLS identity verification. First-Full bootstrap remains limited to the separate preparation project. Stage the new build before assigning the public domain and verify the old write freeze and preserved business records before promotion. Retain the prior Vercel deployment and `tmt-master` for rollback. Browser sessions are not migrated. The owner approved reconnecting users and re-enrolling the existing Agent after cutover. Agent enrollment credentials remain with the archived system.

### Stage 06 Production cutover

On 2026-11-29, the public domain moved from deployment `dpl_7FF9hMGmJDD4GRir2QfvFNjTcMsv` to Ready deployment `dpl_429vUH6Xs2xFfeNomYenFjjFv1B1` at app SHA `d3db3b96dd911db365dbefff345fcc1c10f4f319` (v0.8.32). Guarded maintenance was verified ON on `tmt-master` before the final comparison. The new TiDB keeps journal 0022 and TMT `20261116` at Generation 1 with `validated_unverified` assurance. It retains the 291 original audit rows plus the 15 verified preparation rows. The old maintenance event remains with the original database.

Public verification passed health HTTP 200, healthy DB, TLS, the sign-in page and guards for Dashboard, Standards, Catalog, Mapping, Export and Admin. Authenticated workflow checks on the public host require a fresh login. The private Vercel Queue trigger remains configured with project OIDC. Cutover started no live sync. Keep Combined Dataset Release OFF. If rollback is required, route to the retained old deployment, verify its original binding, then disable its maintenance with the guarded operator CLI. Compare and preserve any records written to the replacement after the switch before reopening writes on the original system. Retain the source archive and both deployments. Stage 07 cleanup requires separate authorization.

## Post-cutover recovery and Incremental readiness

- **Schema paths.** Preserve migrations `0001`–`0022` at their existing paths with their original bytes and journal identities. Continue journal-checked upgrades on all existing databases and the existing TiDB setup procedure. The [consolidated baseline](DEVELOPMENT.md#local-fresh-install-baseline) is qualified for clean isolated MySQL 8.4 only. It does not replace recovery dumps or journal verification.
- **Retention.** Keep the pre-cutover source archive, prior deployment and old database pinned until the owner accepts a new recovery point and separately approves retiring rollback assets. Proposed rolling policy for review: four weekly and three monthly verified copies, with a fresh copy before high-risk operations. Record UTC timestamp, deployment SHA, journal, active dataset/generation, archive SHA-256, manifest and restore result. Store copies encrypted outside Git with operator-limited access. Confirm capacity, recovery objectives and the deletion policy with the owner before scheduling or pruning. Stage 07 performed neither.
- **Restore gate.** The Stage 06 source archive and isolated cross-instance manifest rehearsal are recorded above and in [isolated verification](TMT_ISOLATED_VERIFICATION.md). A fresh post-cutover Production 0022 restore rehearsal remains open. Restore a verified backup copy into a separately approved isolated target without altering either Production database. Confirm journal hashes, pointer/generation, all content manifests, TTMT and protected business/history counts, then check application reads with isolated bindings and record recovery time.
- **Incremental gate.** The Stage 06 Full baseline and isolated publication, rollback and Queue evidence do not establish that a first live post-cutover Incremental succeeded. Before separately approved execution, confirm current accepted generation and assurance, absence of a conflicting job, Queue delivery and fencing, upstream version and date coverage, storage and recovery point. Observe candidate deltas, mandatory validation, manifests, transaction budgets and unchanged accepted reads before approval. Verify the new generation and cross-page reads only after separately authorized publication. Retain the existing independent TTMT workflow and keep Combined Dataset Release OFF.

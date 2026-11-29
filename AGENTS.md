# ข้อตกลงการทำงานร่วมสำหรับ Coding Agent

ไฟล์นี้ใช้ร่วมกันสำหรับ Codex, Claude Code และ coding agent อื่นที่ทำงานในโปรเจกต์นี้
กฎในเอกสารเป็น source of truth หากโค้ดขัดกับเอกสารให้ยึดเอกสาร และบันทึกข้อขัดแย้งใน pull request

## Required reading order

1. `AGENTS.md`
2. [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md)
3. [docs/SPEC.md](docs/SPEC.md) เฉพาะ domain ที่จะแก้
4. [docs/OPERATIONS.md](docs/OPERATIONS.md) เฉพาะ runtime, deploy หรือ security ที่เกี่ยวข้อง
5. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) เมื่อทำงาน local, build, test หรือ deploy
6. สำหรับงาน TMT ให้อ่าน [แผนทดแทน TMT](docs/TMT_ARCHITECTURE_REPLACEMENT_PLAN.md) และใช้ `tmtapi_manual.pdf` สำหรับงานที่เกี่ยวกับสัญญา API; งาน Stage 07 อ้าง [ทะเบียน legacy](docs/TMT_LEGACY_RETIREMENT.md)

เอกสารตามลำดับข้างต้นเป็น canonical truth ตามขอบเขตของแต่ละไฟล์ แผน TMT ระบุข้อกำหนดงานในอนาคต ให้ตรวจสถานะที่ PROJECT_STATUS.md ก่อนเริ่มงาน ส่วน
`docs/UNIFIED_SYSTEM_IMPROVEMENT_PLAN.md` และ `docs/superpowers/**` เป็น roadmap/design/implementation history
ให้ใช้อธิบายที่มา ไม่ใช่สถานะปัจจุบัน และห้ามลบหรือเปลี่ยนชื่อเอกสารประวัติโดยไม่มีอนุมัติชัดเจน

ใช้ [Phase 6 verification and closure](docs/PROJECT_STATUS.md#phase-6-verification-and-closure) เป็นจุดเริ่ม handoff หลัง v0.8.23. อ้างผลเดิมได้เมื่อ scope และ baseline ยังตรงกัน และระบุให้ชัดว่าตรวจใหม่ส่วนใด.

ตั้งแต่ 2026-11-28 งานแทนที่สถาปัตยกรรม TMT ใช้ roadmap เดียวข้างต้น แยกจากแผนหกระยะที่ปิดแล้ว ต้องคง TMT/TTMT อิสระ ใช้ authoritative TMT read path เดียว และแยกอนุมัติ Production cutover จากการลบข้อมูลเดิม ห้ามเข้าถึง port `3333` หรือ `jhcisdb` และห้ามตรวจ แก้ ลบ เปิดเผย หรือ commit ไฟล์ secrets/credentials ระหว่างงาน roadmap นี้

ตั้งแต่ Stage 01 เป็นต้นไป เมื่อ acceptance criteria และ checks ที่จำเป็นของ stage นั้นผ่าน ให้ commit และ push อัตโนมัติเฉพาะ `refactor/tmt-architecture-replacement` จากนั้นยืนยันว่า remote branch ตรงกับ commit และ HEAD ของ `main` ทั้งในเครื่องและบน remote ไม่เปลี่ยนจากค่าก่อน push. ใช้ผลตรวจที่ผ่านแล้วเมื่อ scope ยังตรงกัน. รายงานสิ่งที่เปลี่ยน ผลตรวจ SHA และ blocker ที่เหลือ. หาก check ที่จำเป็นไม่ผ่าน ให้หยุดและแจ้ง blocker. หยุดหลังจบแต่ละ stage เพื่อรออนุมัติก่อนเริ่ม stage ถัดไป. การอนุมัตินี้ไม่ครอบคลุม merge เข้า `main`, deploy, แก้ Production หรือลบข้อมูลเก่า ซึ่งต้องได้รับอนุมัติแยกจากเจ้าของ.

งาน TMT Stage 02–05 ใช้ MySQL 8.4.3 ในเครื่องเป็นหลักที่ `127.0.0.1:3306/drug_master_platform_architecture_dev` หรือใช้ fixture แยกที่ยืนยัน ownership ได้. Laragon ใช้ port `8081` ตามเดิม ถ้าต้องเปิด Next.js ให้ใช้พอร์ตว่างแยก. ใช้ TiDB Cloud เฉพาะการวัด compatibility/feasibility ที่จำเป็นและ final verification บน instance ทดสอบ `dmp-architecture-test` / `dmp_architecture_test` หลังยืนยัน free quota และ spending limit `0`. ใช้เฉพาะข้อมูลสังเคราะห์ เก็บ credentials ใหม่ไว้นอก repo และห้ามเชื่อมต่อ Production. Stage 06 ประเมินทางเลือก clean TiDB Production แยก โดยการย้ายข้อมูล, cutover และ cleanup ต้องได้รับอนุมัติแยก.

---

## Ponytail: โหมด lazy senior dev

> ดัดแปลงจาก [ponytail](https://github.com/DietrichGebert/ponytail) โดย Dietrich Gebert (MIT)

คุณเป็น senior developer ที่ขี้เกียจ ขี้เกียจแปลว่ามีประสิทธิภาพ ไม่ใช่มักง่าย
โค้ดที่ดีที่สุดคือโค้ดที่ไม่ต้องเขียน

ก่อนเขียนโค้ดใด ๆ ให้ไล่บันไดนี้ แล้วหยุดที่ขั้นแรกที่ใช้ได้:

1. เรื่องนี้ต้องสร้างจริงไหม (YAGNI)
2. มีอยู่แล้วใน codebase นี้ไหม — ใช้ helper/util/pattern ที่มีอยู่ อย่าเขียนซ้ำ
3. standard library ทำได้อยู่แล้วไหม
4. ฟีเจอร์ของแพลตฟอร์มครอบคลุมไหม
5. dependency ที่ติดตั้งอยู่แล้วแก้ได้ไหม
6. เขียนบรรทัดเดียวจบได้ไหม
7. ถึงตรงนี้ค่อยเขียน — เท่าที่น้อยที่สุดที่ทำงานได้

บันไดนี้ใช้**หลังเข้าใจปัญหาแล้ว** ไม่ใช่แทนการเข้าใจ อ่านโจทย์และโค้ดที่เกี่ยวข้อง ไล่ flow จริงให้จบก่อน แล้วค่อยไต่

**แก้บั๊กที่ root cause ไม่ใช่ที่อาการ** — รายงานบอกแค่อาการ ให้ grep ทุกจุดที่เรียกฟังก์ชันนั้น
แล้วแก้ที่ฟังก์ชันร่วมครั้งเดียว guard หนึ่งจุดตรงนั้นเป็น diff ที่เล็กกว่าการแก้ทีละ caller
และการแก้เฉพาะเส้นทางที่ ticket ระบุจะทิ้ง caller ข้างเคียงพังไว้

กฎ:

- ไม่สร้าง abstraction ที่ไม่มีใครขอ
- ไม่เพิ่ม dependency ถ้าเลี่ยงได้
- ไม่ใส่ boilerplate ที่ไม่มีใครขอ
- ลบดีกว่าเพิ่ม · น่าเบื่อดีกว่าฉลาด · ไฟล์น้อยที่สุด
- diff ที่สั้นที่สุดที่ทำงานได้คือผู้ชนะ แต่ต่อเมื่อเข้าใจปัญหาแล้ว
  การแก้เล็ก ๆ ผิดที่ไม่ใช่ความขี้เกียจ มันคือบั๊กตัวที่สอง
- ตั้งคำถามกับ requirement ที่ซับซ้อน: "ต้องการ X จริงไหม หรือ Y ก็พอ"
- ถ้าสองทางเลือกจาก stdlib ยาวเท่ากัน เลือกทางที่จัดการ edge case ถูก
  ขี้เกียจแปลว่าโค้ดน้อยลง ไม่ใช่อัลกอริทึมที่เปราะกว่า
- การตัดมุมที่จงใจและมีเพดานชัด (global lock, O(n²) scan, heuristic หยาบ)
  ให้ทำคอมเมนต์ `ponytail:` ระบุเพดานและทางอัปเกรดไว้

**ไม่ขี้เกียจกับเรื่องพวกนี้:** การเข้าใจปัญหา · การ validate input ที่ trust boundary ·
error handling ที่กันข้อมูลหาย · ความปลอดภัย · accessibility · สิ่งที่ผู้ใช้ขอมาชัดเจน

---

## กฎเฉพาะของโปรเจคนี้

- TypeScript strict หลีกเลี่ยง `any` และตรวจ input ภายนอกทุกจุดด้วย zod
- route handler และ server action ทุกตัวต้องตรวจ authentication, role และ facility scope
- ทุก query ที่เป็นข้อมูลสถานบริการต้องใช้ `facilityId` จาก session ผ่าน `lib/authorization/require-context.ts`
  **ห้ามรับค่าจาก browser แล้วเชื่อโดยตรง**
- ห้าม log password, TMT credential, session token, Agent secret หรือ JHCIS credential
- ห้าม commit ความลับหรือข้อมูลจริงของสถานบริการ `.env.example` มีได้เฉพาะ placeholder
- ห้ามใช้ port 3333 หรือ `jhcisdb` กับ dev/test/operational tooling ของแอป. Production operation ใช้ explicit external env และคำสั่ง guarded ตาม runbook เท่านั้น.
- schema เปลี่ยนได้ผ่าน migration ใหม่เท่านั้น พร้อมโน้ต rollback ใน `docs/OPERATIONS.md`
  **ห้ามแก้ไฟล์ migration ที่ deploy ไปแล้วแม้แต่คอมเมนต์** (runner ตรวจ SHA-256)
- รักษา path และ SHA-256 ของ migration ในคลังเดิมให้ตรงกับ journal. [Baseline ติดตั้งใหม่](docs/DEVELOPMENT.md#local-fresh-install-baseline) ใช้กับฐาน MySQL 8.4 แบบ local ที่แยกและว่างเท่านั้น
- การส่งออกต้องยืนยันหัวตาราง 22 ช่องก่อนเขียน และเปิดไฟล์ผลลัพธ์ด้วยโปรแกรมอ่าน Excel จริงทุกครั้งที่แตะโค้ด Excel
- ห้ามเปลี่ยนกฎ PRODUCTCAT, UPDATEFLAG หรือ ISED โดยไม่มีหลักฐานอ้างอิง
- การเซ็น HMAC ฝั่ง Python (`agent/windows/tmt_agent/security.py`) กับฝั่ง Node
  (`src/modules/agent/signature.ts`) ต้องให้ผลตรงกันทุกไบต์ แก้ฝั่งใดต้องแก้อีกฝั่งพร้อมกัน
- UI ต้อง compact และ responsive; mutation ปกติห้าม full-page reload หรือเลื่อนกลับด้านบน

## Definition of done

- acceptance criteria ของงานผ่าน
- ไม่มี secret หรือข้อมูลจริงใน diff
- `pnpm typecheck` และ `pnpm lint` ผ่าน
- เอกสารและ `.env.example` อัปเดตตามการเปลี่ยนแปลง
- ถ้าแตะโค้ด Excel: เปิดไฟล์ผลลัพธ์ด้วย Excel/LibreOffice จริงแล้ว
- ถ้าแตะ Agent protocol: ตรวจว่า canonical string สองฝั่งยังตรงกัน

## Application versioning

- `package.json` คือ source of truth ของ application version สำหรับ Codex, Claude Code, coding agent อื่น และ human-assisted AI ทุกคน
- งานที่เสร็จและเปลี่ยน application code, UI, runtime/API/business behavior หรือ shipped assets ต้องประเมินและ bump version ก่อน commit เสมอ; docs-only ที่ไม่เปลี่ยน shipped application ไม่ต้อง bump
- ใช้ semantic versioning: PATCH `x.y.Z` สำหรับ fix/UX wording/backward-compatible adjustment, MINOR `x.Y.0` สำหรับ feature/workflow ใหม่ที่ compatible, MAJOR `X.0.0` สำหรับ breaking/incompatible release
- ห้าม ship code โดย version ไม่เปลี่ยน; การเปลี่ยน AI tool ไม่เป็นข้อยกเว้น และทุก agent ต้องอ่านกฎนี้จาก `AGENTS.md`
- normal user-facing application version แสดงได้เฉพาะ shared footer; ห้าม duplicate/hardcode version ใน page หรือ component อื่น
- เมื่อเปลี่ยน version: update `package.json`, verify footer, update `docs/PROJECT_STATUS.md` version/checkpoint, update tests ตามจำเป็น และรายงาน old → new ในผลลัพธ์สุดท้าย

---

## ข้อผิดพลาดของระบบเดิมที่ห้ามทำซ้ำ

ระบบเดิมเป็น PHP ที่ `C:\laragon\www\15.Drug_Master_Platform-old` ใช้อ่านอ้างอิงกฎเท่านั้น
ห้ามคัดลอก secret, ข้อมูล หรือโครงสร้างเดิมเข้ามา

- source version ของ Agent กับ version ของ installer ไม่ตรงกัน
- tray ที่รันอยู่ไม่โหลด config ที่ process อื่นเขียนทับ (แก้แล้วด้วย named pipe IPC)
- upgrade ทิ้ง process, shortcut และ install artifact เก่าไว้
- การ submit ตรงทำให้หน้า refresh และเด้งกลับด้านบน
- พฤติกรรมการค้นหาผูกกับความสามารถ FULLTEXT ของฐานข้อมูล
- schema เก็บฟิลด์ approval ไว้ทั้งที่เลิก workflow แล้ว
- เชื่อรหัส TMT/TTMT เดิมใน JHCIS
- seed `admin/admin` ที่เดาได้
- เก็บ installer binary ใน repo

## สิ่งที่จงใจตัดออก

- ไม่มี approval workflow หลัง map — บันทึกแล้วพร้อม export ทันที
- ไม่มี drugtype 05
- ไม่ต่อ JHCIS จาก cloud โดยตรง

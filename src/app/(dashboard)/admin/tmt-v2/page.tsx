import { redirect } from "next/navigation";
import { Alert } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { requireUser } from "@/modules/auth/session";
import { tmtV2BrowserEnabled } from "@/modules/tmt/feature";
import { withTmtConsumerRead } from "@/modules/tmt/consumer-read";
import { TmtBrowser } from "./tmt-browser";

export const dynamic = "force-dynamic";

export default async function TmtV2BrowserPage() {
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }
  if (user.role !== "admin") redirect("/dashboard");

  const enabled = tmtV2BrowserEnabled();
  const context = enabled ? await withTmtConsumerRead(async (value) => value) : null;
  const readiness = context?.readiness;
  const ready = readiness?.ready === true;
  return (
    <div className="space-y-3.5">
      <PageHeader eyebrow="ผู้ดูแลระบบ · ข้อมูล TMT" title="TMT Browser" description="ค้นหา concept ทุกระดับ ดู MasterTMT enrichment และสำรวจความสัมพันธ์โดยไม่แก้ข้อมูล" />
      {ready && readiness.assurance === "validated_unverified" ? (
        <Alert tone="warning" title="ข้อมูล TMT ผ่านการตรวจสอบแล้ว">
          ชุดข้อมูล TMT ผ่านการตรวจครบตามเกณฑ์ แต่ยังไม่ยืนยันเวอร์ชันจาก upstream
        </Alert>
      ) : null}
      {ready ? <TmtBrowser generation={context?.release?.tmtAssurance ? context.release.releaseId : undefined} /> : (
        <Alert tone="info" title="TMT Browser ยังไม่เปิดใช้งาน">
          {enabled
            ? "เปิดใช้ข้อมูลชุดใหม่แล้ว แต่ข้อมูล TMT ยังไม่มีผลตรวจที่พร้อมใช้งาน"
            : "ต้องเตรียมโครงสร้างข้อมูล ซิงก์ TMT สำเร็จ และตรวจความครบถ้วนก่อนใช้งาน"}
        </Alert>
      )}
    </div>
  );
}

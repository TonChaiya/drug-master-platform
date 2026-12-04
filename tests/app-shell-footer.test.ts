import assert from "node:assert/strict";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test, vi } from "vitest";
import packageMetadata from "../package.json";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

import { AppShell, type NavSection } from "@/components/app-nav";
import { APP_VERSION } from "@/lib/app-version";

const Shell = AppShell as ComponentType<{
  sections: NavSection[];
  topbar: ReactNode;
  children?: ReactNode;
  coffeeQrSrc?: string | null;
  accountAction?: ReactNode;
}>;

test("shared authenticated shell renders the authoritative package version in its footer", () => {
  assert.equal(APP_VERSION, packageMetadata.version);
  const html = renderToStaticMarkup(createElement(Shell, {
    sections: [{ items: [] }],
    topbar: createElement("span", null, "บัญชี"),
    accountAction: createElement("button", null, "ออกจากระบบ"),
  }, createElement("div", null, "เนื้อหา")));
  const footerVersion = `Drug Master Platform · v${packageMetadata.version}`;

  assert.match(html, /<footer[^>]*>/);
  assert.ok(html.includes(footerVersion));
  assert.ok(html.indexOf("เนื้อหา") < html.indexOf(footerVersion));
  assert.doesNotMatch(html, /เลี้ยงกาแฟผู้พัฒนา/);
  assert.match(html, /<button>ออกจากระบบ<\/button><\/div><\/aside>/);
});

test("coffee QR renders below the nav with a dialog trigger", () => {
  const html = renderToStaticMarkup(createElement(Shell, {
    sections: [{ items: [] }],
    topbar: null,
    coffeeQrSrc: "/api/v1/coffee-qr",
    accountAction: createElement("button", null, "ออกจากระบบ"),
  }));

  assert.match(html, /<\/nav><div[^>]*><button[^>]*aria-haspopup="dialog"/);
  assert.match(html, /src="\/api\/v1\/coffee-qr"/);
  assert.match(html, /เลี้ยงกาแฟผู้พัฒนา/);
  assert.match(html, /ขอบคุณที่ใช้ระบบบริการ/);
  assert.match(html, /<dialog[^>]*aria-labelledby=/);
  assert.match(html, /<\/dialog><\/div><div[^>]*><button>ออกจากระบบ<\/button><\/div><\/aside>/);
});

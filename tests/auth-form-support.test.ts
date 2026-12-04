import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { AuthForm } from "@/app/(auth)/auth-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

test("login keeps account actions and adds the configured support options", () => {
  const html = renderToStaticMarkup(createElement(AuthForm, { mode: "login", coffeeQrSrc: "/api/v1/coffee-qr" }));
  expect(html).toMatch(/autocomplete="current-password"/i);
  expect(html).toContain('href="/signup"');
  expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>เลี้ยงกาแฟผู้พัฒนา<\/button>/);
  expect(html).toContain('href="https://line.me/R/ti/p/%40039aulzc"');
  expect(html).toContain("LINE @039aulzc");
  expect(html).toContain("ส่งออกไฟล์ DrugCat");
  expect(html).not.toContain("22 คอลัมน์ พร้อมร่องรอยตรวจสอบ");
});

test("removing the QR leaves LINE available on login", () => {
  const html = renderToStaticMarkup(createElement(AuthForm, { mode: "login", coffeeQrSrc: null }));
  expect(html).not.toContain("เลี้ยงกาแฟ");
  expect(html).toContain("LINE @039aulzc");
});

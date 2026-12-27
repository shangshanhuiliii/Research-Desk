import assert from "node:assert/strict";
import { openReader, backToDesk } from "./reader-window-check.mjs";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { PDFDocument, StandardFonts } from "pdf-lib";

const origin = process.env.APP_URL;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && !origin.endsWith(":4173") &&
  process.env.YDT_PDF_ROOT && process.env.YDT_PUBLICATION_NETWORK === "off",
  "Run via npm run test:isolated or node scripts/regression-check.mjs --smoke / matrix");
const browsers = process.env.BROWSER_PATH
  ? [process.env.BROWSER_PATH]
  : [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ].filter(existsSync);
assert(browsers.length, "Set BROWSER_PATH to a Chromium executable.");
const temp = await mkdtemp(path.join(tmpdir(), "yandutai-check-"));
const pdf = await PDFDocument.create();
pdf.setTitle("A study of reading");
pdf.setAuthor("Test researcher");
const font = await pdf.embedFont(StandardFonts.Helvetica);
for (const text of [
  "First page of the reading study",
  "Only this page contains referential evidence.",
]) {
  const page = pdf.addPage([520, 680]);
  page.drawText(text, { x: 36, y: 400, size: 15, font });
}
pdf
  .addPage([520, 680])
  .drawRectangle({ x: 40, y: 450, width: 320, height: 26 });
const fixture = {
  name: "reading-study.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from(await pdf.save()),
};
try {
  for (const [index, executablePath] of browsers.entries()) {
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const ctx = await browser.newContext({
        acceptDownloads: true,
        viewport: index
          ? { width: 1366, height: 768 }
          : { width: 1440, height: 900 },
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      const errors = [],
        external = [];
      ctx.on("weberror", (e) => errors.push(e.error().message));
      ctx.on("request", (r) => {
        if (/^https?:/.test(r.url()) && !r.url().startsWith(origin + "/"))
          external.push(r.url());
      });
      await page.goto(origin);
      await page.getByRole("heading", { name: "工作概览" }).waitFor();
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page
        .locator('input[type=file][accept=".pdf,application/pdf"]')
        .setInputFiles(fixture);
      await page.getByRole("button", { name: "确认入库", exact: true }).click();
      const nav = (name) =>
        page
          .getByRole("navigation", { name: "工作空间" })
          .getByRole("button", { name, exact: true })
          .click();
      await nav("文献库");
      await page.getByRole("button", {name:"列表视图", exact:true}).click();
      await page.getByRole("button", {name:"切换收藏"}).click();
      await page.getByRole("checkbox", {name:"选择 A study of reading"}).check();
      await page.getByLabel("批量标签").fill("阅读试验");
      await page.locator(".bulk").getByRole("button", {name:"添加", exact:true}).click();
      await page.locator(".paper-row .tags").getByText("阅读试验").waitFor();
      await page.getByRole("button", {name:"取消选择"}).click();
      await page.getByRole("button", {name:"我的收藏"}).click();
      await page.locator(".paper-row strong").getByText("A study of reading").waitFor();
      await page.getByLabel("修改阅读状态").selectOption("已读");
      await page.getByRole("button",{name:"筛选",exact:true}).click();
      await page.getByLabel("筛选阅读状态").selectOption("待读");
      await page.getByText("没有符合条件的文献").waitFor();
      await page.getByLabel("筛选阅读状态").selectOption("全部状态");
      await page.getByLabel("筛选标签").selectOption("阅读试验");
      await nav("文献库");
      await page.getByLabel("搜索文献", { exact: true }).fill("referential");
      const reader = await openReader(page.locator(".hit").first());
      assert(await page.getByLabel("搜索文献", { exact: true }).isVisible());
      await reader
        .locator('.pdfViewer .page[data-page-number="2"] .textLayer span')
        .first()
        .waitFor();
      await reader.waitForFunction(
        () => document.querySelector(".rd-page-input")?.value === "2",
      );
      await reader.getByRole("button", { name: "添加本页书签" }).click();
      await reader.getByRole("button", { name: "沉浸阅读" }).click();
      await reader.keyboard.press("Escape");
      await backToDesk(reader);
      assert.equal(
        await page.getByLabel("搜索文献", { exact: true }).inputValue(),
        "referential",
      );
      await page.keyboard.press("Control+Shift+n");
      await page.locator(".coll-compose:visible").fill("独立测试笔记");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("[role=status],.coll-dim")).some(
          (el) => el.textContent.includes("已保存到本机"),
        ),
      );
      await ctx.setOffline(true);
      await page.reload();
      await nav("笔记");
      await page.getByText("独立测试笔记", { exact: true }).first().waitFor();
      await nav("首页");
      const offline = await openReader(page.locator(".hero-action"));
      await offline.locator('.pdfViewer .page[data-page-number="2"] canvas').waitFor();
      await backToDesk(offline);
      await page
        .getByRole("button", { name: "设置与备份", exact: true })
        .click();
      await page.getByRole("button", { name: "深色", exact: true }).click();
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        "dark",
      );
      await ctx.setOffline(false);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "导出整库" }).click();
      const backup = path.join(temp, "backup-" + index + ".zip");
      await (await download).saveAs(backup);
      const clean = await browser.newContext(),
        restored = await clean.newPage();
      await restored.goto(origin);
      await restored.getByRole("heading", { name: "工作概览" }).waitFor();
      const fileInput = restored.locator('input[type=file][accept=".zip"]');
      await fileInput.setInputFiles(backup);
      await restored
        .getByRole("heading", { name: "A study of reading" })
        .waitFor();
      const recovered = await openReader(restored.locator(".hero-action"));
      await recovered.getByRole("button", { name: "移除本页书签" }).waitFor();
      assert.equal(await recovered.getByLabel("当前页码").inputValue(), "2");
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      console.log(
        path.basename(executablePath),
        browser.version(),
        "PASS: import, page search, bookmark, focus, return, offline note/PDF, backup and clean restore",
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

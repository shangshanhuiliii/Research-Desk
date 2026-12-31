// Run after building. The browser, test PDFs and library exist only for this run.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";
import { preview } from "vite";

async function fixture(title, author) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setAuthor(author);
  pdf.addPage().drawText("Synthetic evidence for " + title);
  return { name: title + ".pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  logLevel: "silent",
});
let browser;
try {
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH } : { channel: "msedge" });
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    if (url.pathname.startsWith("/api/readings/") && url.searchParams.has("inventory"))
      return route.fulfill({ json: { present: true, assets: [] } });
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404 });
    return route.continue();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const card = name => page.getByRole("article", { name, exact: true });
  const nav = page.getByRole("navigation", { name: "工作空间" });
  const search = page.getByRole("textbox", { name: "搜索文献", exact: true });
  const en = "QuillLab: Measuring Trace Quality";
  const zh = "QuillLab：评估轨迹质量";
  const dialog = page.getByRole("dialog", { name: "编辑中英文题名" });
  const title = dialog.getByRole("textbox", { name: "原文题名", exact: true });
  const chinese = dialog.getByRole("textbox",{name:"中文题名",exact:true});
  const save = button(dialog, "保存题名");
  const subtitle = parent => parent.locator('.title-zh[lang="zh-CN"]').filter({ hasText: zh });
  await page.goto(origin);
  await page.getByRole("heading", { name: "工作概览" }).waitFor();
  await page.locator('input[type=file][accept=".pdf,application/pdf"]').setInputFiles([
    await fixture("Quill", "Sample Author"),
    await fixture("Control Case", "QuillLab"),
  ]);
  await page.getByText("2 篇文献待整理", { exact: true }).waitFor();
  await page.getByLabel("全选", { exact: true }).check();
  await button(page, "批量入库（2）").click();
  await button(nav, "文献库").click();
  await button(card("Quill"), "编辑中英文题名").click();
  await title.fill("  ");
  assert(await save.isDisabled());
  await title.fill("  " + en + "  ");
  await chinese.fill("  " + zh + "  ");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  await subtitle(card(en)).waitFor();
  await search.fill("QuillLab:评估");
  await card("Control Case").waitFor({ state: "hidden" });
  await card(en).waitFor();
  await card(en).getByRole("checkbox").check();
  await button(page, "列表视图").click();
  const row = page.locator(".paper-row").filter({ hasText: en });
  await subtitle(row).waitFor();
  assert(await row.getByRole("checkbox").isChecked());
  await search.fill("QuillLab");
  const other = page.locator(".paper-row").filter({ hasText: "Control Case" });
  await other.waitFor();
  await button(page, "仅题名").click();
  await other.waitFor({ state: "hidden" });
  await row.waitFor();
  await search.fill("Quill");
  await row.waitFor();
  await search.press("Escape");
  await other.waitFor();
  assert.equal(await search.inputValue(), "");
  await row.locator("strong").click();
  await button(page, "编辑中英文题名").click();
  assert.equal(await title.inputValue(), en);
  assert.equal(await chinese.inputValue(), zh);
  await chinese.fill("不应落盘的临时修改");
  await button(dialog, "关闭").click();
  await button(page, "卡片视图").click();
  await subtitle(card(en)).waitFor();
  await page.reload();
  await nav.waitFor();
  await button(nav, "文献库").click();
  await button(page, "卡片视图").click();
  await subtitle(card(en)).waitFor();
  await card("Control Case").waitFor();
  assert.equal(await card("Control Case").locator(".title-zh").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS: bilingual editing, cancel, title-only search, view switching and reload.");
} finally {
  await browser?.close();
  await new Promise((resolve, reject) =>
    server.httpServer.close(e => e ? reject(e) : resolve()));
}

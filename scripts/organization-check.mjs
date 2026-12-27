// Build first. Uses temporary browser contexts and a separately bound local preview.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright-core";
import { preview } from "vite";

const titles = [
  "Mobile methods",
  "Screen survey",
  "Evaluation notes",
  "Fresh paper",
];
async function makePdf(title) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.addPage().drawText(title);
  return {
    name: title + ".pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await pdf.save()),
  };
}
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const card = (page, title) =>
  page.getByRole("article", { name: title, exact: true });
const nav = (page, label) =>
  button(page.getByRole("navigation", { name: "工作空间" }), label).click();
const editor = (page) => page.getByRole("dialog", { name: "整理论文" });
async function saveEditor(page) {
  await button(editor(page), "保存整理").click();
  await editor(page).waitFor({ state: "detached" });
}
async function openEditor(page, title) {
  await button(card(page, title), "整理标签和分类").click();
  return editor(page);
}
async function assertCards(page, expected) {
  await page.waitForFunction(
    (wanted) => {
      const found = Array.from(
        document.querySelectorAll(".paper-card .card-title"),
        (node) => node.textContent.trim(),
      ).sort();
      return JSON.stringify(found) === JSON.stringify(wanted);
    },
    [...expected].sort(),
  );
}
async function exportLibrary(page) {
  await button(page, "设置与备份").click();
  const download = page.waitForEvent("download");
  await button(page, "导出整库").click();
  const parts = [];
  for await (const chunk of await (await download).createReadStream())
    parts.push(chunk);
  return Buffer.concat(parts);
}
async function restoreLibrary(page, bytes) {
  const close = page.locator(".toast button");
  if (await close.isVisible()) await close.click();
  await page.locator('input[type=file][accept=".zip"]').setInputFiles({
    name: "organization.zip",
    mimeType: "application/zip",
    buffer: bytes,
  });
  await page
    .locator(".toast")
    .filter({ hasText: "备份已在独立的新库中恢复" })
    .waitFor();
  await nav(page, "文献库");
  await assertCards(page, titles);
}

const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  logLevel: "silent",
});
let browser;
try {
  browser = await chromium.launch(
    process.env.BROWSER_PATH
      ? { executablePath: process.env.BROWSER_PATH }
      : { channel: "msedge" },
  );
  const errors = [];
  async function newWorkspace() {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    // This static preview has no filesystem middleware.
    await page.route("**/api/readings/*?inventory=1",r=>r.fulfill({json:{present:true,assets:[]}}));
    page.setDefaultTimeout(9000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole("heading", { name: "工作概览" }).waitFor();
    return page;
  }
  const page = await newWorkspace();
  await page
    .locator('input[type=file][accept=".pdf,application/pdf"]')
    .setInputFiles(await Promise.all(titles.map(makePdf)));
  await page.getByText("4 篇文献待整理", { exact: true }).waitFor();
  await page.locator(".coll-pick-row").filter({ hasText: titles[2] }).click();
  const inbox = page.locator(".coll-panel:visible");
  await inbox.getByLabel("主分类", { exact: true }).fill("评测");
  await inbox.getByLabel("标签", { exact: true }).fill("VLM，移动");
  await button(inbox, "保存修改").click();
  await page.getByLabel("全选", { exact: true }).check();
  await button(page, "批量入库（4）").click();
  await nav(page, "文献库");
  await assertCards(page, titles);

  const [first, second, third, fourth] = titles;
  let dialog = await openEditor(page, first);
  await dialog.getByLabel("主分类", { exact: true }).fill("方法");
  await dialog
    .getByLabel("添加标签", { exact: true })
    .fill("GUI，VLM; vlm, 临时");
  await saveEditor(page);
  dialog = await openEditor(page, first);
  await button(dialog, "移除标签 临时").click();
  await saveEditor(page);
  assert.equal(await button(card(page, first), "按标签查看：临时").count(), 0);
  assert.equal(await button(card(page, first), "按标签查看：VLM").count(), 1);
  dialog = await openEditor(page, second);
  await dialog.getByLabel("添加标签", { exact: true }).fill("段落证据");
  await saveEditor(page);

  for (const title of [first, second])
    await card(page, title).getByRole("checkbox").check();
  await button(page, "批量整理").click();
  await editor(page)
    .getByLabel("分类操作", { exact: true })
    .selectOption({ label: "设置主分类" });
  await editor(page).getByLabel("主分类", { exact: true }).fill("综述");
  await editor(page).getByLabel("添加标签", { exact: true }).fill("可复现");
  await saveEditor(page);
  for (const title of [first, second])
    await button(card(page, title), "按标签查看：可复现").waitFor();
  await button(card(page, second), "按标签查看：段落证据").waitFor();
  const unselect = button(page, "取消选择");
  if (await unselect.isVisible()) await unselect.click();

  await button(card(page, first), "按标签查看：VLM").click();
  await assertCards(page, [first, third]);
  await button(card(page, first), "按分类查看：综述").click();
  await assertCards(page, [first]);
  await button(page, "列表视图").click();
  await page.locator(".paper-row strong").filter({ hasText: first }).waitFor();
  assert.equal(await page.locator(".paper-row").count(), 1);
  await button(page, "卡片视图").click();
  await assertCards(page, [first]);
  await button(page, "清除筛选").click();
  await page.getByLabel("筛选分类", { exact: true }).selectOption(" ");
  await page.getByLabel("筛选标签", { exact: true }).selectOption(" ");
  await assertCards(page, [fourth]);
  await button(page, "清除筛选").click();
  await page.reload();
  await nav(page, "文献库");
  await button(card(page, second), "按分类查看：综述").waitFor();
  await button(card(page, third), "按分类查看：评测").waitFor();

  const bytes = await exportLibrary(page);
  const clean = await newWorkspace();
  await restoreLibrary(clean, bytes);
  await button(card(clean, first), "按分类查看：综述").click();
  await assertCards(clean, [first, second]);
  await button(card(clean, first), "按标签查看：GUI").click();
  await assertCards(clean, [first]);
  await button(clean, "清除筛选").click();
  for (const title of [first, second])
    await card(clean, title).getByRole("checkbox").check();
  await button(clean, "批量整理").click();
  await editor(clean)
    .getByLabel("分类操作", { exact: true })
    .selectOption({ label: "清除主分类" });
  await button(editor(clean), "移除标签 可复现").click();
  await saveEditor(clean);
  await clean.getByLabel("筛选分类", { exact: true }).selectOption(" ");
  await assertCards(clean, [first, second, fourth]);
  for (const title of [first, second])
    assert.equal(
      await button(card(clean, title), "按标签查看：可复现").count(),
      0,
    );
  await button(card(clean, second), "按标签查看：段落证据").waitFor();

  // Recreate a v1 backup made before primary categories existed.
  const entries = unzipSync(bytes);
  const ws = JSON.parse(Buffer.from(entries["workspace.json"]).toString());
  for (const p of ws.papers) delete p.category;
  entries["workspace.json"] = Buffer.from(JSON.stringify(ws));
  const manifest = JSON.parse(Buffer.from(entries["manifest.json"]).toString());
  manifest.workspaceSha256 = createHash("sha256")
    .update(entries["workspace.json"])
    .digest("hex");
  entries["manifest.json"] = Buffer.from(JSON.stringify(manifest));
  await restoreLibrary(clean, Buffer.from(zipSync(entries, { level: 0 })));
  await clean.getByLabel("筛选分类", { exact: true }).selectOption(" ");
  await assertCards(clean, titles);
  await button(card(clean, second), "按标签查看：段落证据").click();
  await assertCards(clean, [second]);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: inbox and library organization, bulk edit, tag removal, combined filters, view switching, reload and current/legacy backups.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve, reject) =>
    server.httpServer.close((error) => (error ? reject(error) : resolve())),
  );
}

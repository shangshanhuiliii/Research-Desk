// Build first. This test uses disposable browser contexts and a local mock model.
import assert from "node:assert/strict";
import { openReader, backToDesk } from "./reader-window-check.mjs";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { PDFDocument } from "pdf-lib";
import { zipSync, unzipSync } from "fflate";

const titles = [
  "agent 10",
  "Metadata survey",
  "北京方法",
  "Agent 2",
];
const manual = "手写总结：重点比较研究里的取样方法。";
const generated = "模型测试草稿：归纳论文描述的抽样策略。";
const abstract = "This abstract originates from the metadata field.";
async function fixture(title, index) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor("Example Author " + index);
  const firstPage = doc.addPage();
  firstPage.drawText(index === 2 ? "Abstract" : "Study " + index, {
    x: 30,
    y: 700,
    size: 12,
  });
  if (index === 2) {
    firstPage.drawText(
      "This description is extracted from the labelled abstract.",
      { x: 30, y: 678, size: 12 },
    );
    firstPage.drawText("1 Introduction", { x: 30, y: 656, size: 12 });
    firstPage.drawText("Out of scope for the abstract.", {
      x: 30,
      y: 634,
      size: 12,
    });
  }
  doc.addPage().drawText("Indexed body marker " + index, { x: 30, y: 700 });
  return {
    name: title + ".pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await doc.save()),
  };
}

const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  logLevel: "silent",
});
let browser;
try {
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(
    process.env.BROWSER_PATH
      ? { executablePath: process.env.BROWSER_PATH }
      : { channel: "msedge" },
  );
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
    // This static preview has no filesystem middleware.
    await page.route("**/api/readings/*?inventory=1",r=>r.fulfill({json:{present:true,assets:[]}}));
  page.setDefaultTimeout(9000);
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/local-ai/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    if (url.pathname.endsWith("/models"))
      return route.fulfill({ json: { models: ["fixture-model"] } });
    const input = route.request().postDataJSON();
    assert.equal(input.model, "fixture-model");
    assert(input.material.includes(titles[0]));
    assert(!input.material.includes(titles[1]));
    return route.fulfill({ json: { summary: generated } });
  });
  await page.goto(origin);
  const nav = (p, name) =>
    p
      .getByRole("navigation", { name: "工作空间" })
      .getByRole("button", { name, exact: true })
      .click();
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const card = (p, title) =>
    p.getByRole("article", { name: title, exact: true });
  const dialog = page.getByRole("dialog", { name: "论文总结" });
  const search = page.getByRole("textbox", { name: "搜索文献", exact: true });
  await page.getByRole("heading", { name: "工作概览" }).waitFor();
  await page
    .locator('input[type=file][accept=".pdf,application/pdf"]')
    .setInputFiles(await Promise.all(titles.map(fixture)));
  await page.getByText("4 篇文献待整理", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: /Metadata survey.*Metadata survey/ })
    .click();
  await page.getByLabel("摘要", { exact: true }).fill(abstract);
  await button(page, "保存修改").click();
  await page.getByLabel("全选", { exact: true }).check();
  await button(page, "批量入库（4）").click();
  await nav(page, "文献库");
  const first = card(page, titles[0]);
  await first.waitFor();
  assert.equal(await page.locator("article.paper-card").count(), 4);
  await card(page, titles[1]).getByText(abstract, { exact: true }).waitFor();
  await card(page, titles[2])
    .getByText("This description is extracted from the labelled abstract.", {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await button(page, "卡片视图").getAttribute("aria-pressed"),
    "true",
  );
  for (const [width, expected] of [
    [1440, 3],
    [1000, 2],
    [480, 1],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction((expected) => {
      const cards = [...document.querySelectorAll("article.paper-card")];
      const rows = cards.map((c) => Math.round(c.getBoundingClientRect().top));
      return rows.filter((y) => y === rows[0]).length === expected;
    }, expected);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    );
    assert.equal(overflow, false, "Page overflow at " + width);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await page.getByLabel("排序", { exact: true }).inputValue(), "标题顺序");
  const ordered = ["Agent 2", "agent 10", "北京方法", "Metadata survey"];
  const waitOrder = (p, selector, expected) => p.waitForFunction(
    ([css, names]) => JSON.stringify([...document.querySelectorAll(css)].map(el => el.textContent)) === JSON.stringify(names),
    [selector, expected],
  );
  const cards = ".paper-card .card-title", list = ".paper-row strong";
  await waitOrder(page, cards, ordered);
  assert.equal(await page.locator(".paper-card [draggable=true]").count(), 0);
  const selectAll = page.getByRole("checkbox", { name: "全选当前结果", exact: true });
  const analyze = (count) => button(page, `AI 解析所选（${count} 篇）`);
  assert(await analyze(0).isDisabled());
  assert(!(await selectAll.isChecked()));
  await first.getByRole("checkbox").check();
  assert(await analyze(1).isEnabled());
  assert(await selectAll.evaluate((box) => box.indeterminate));
  await button(page, "列表视图").click();
  await page.getByRole("checkbox", { name: "选择 Metadata survey" }).check();
  assert(await analyze(2).isEnabled());
  await button(page, "卡片视图").click();
  await search.fill("agent");
  assert(await analyze(1).isEnabled());
  await selectAll.check();
  assert(await analyze(2).isEnabled());
  await search.clear();
  assert(await selectAll.evaluate((box) => box.indeterminate));
  await page.setViewportSize({ width: 390, height: 844 });
  await selectAll.click({ trial: true });
  await button(page, "取消选择").click({ trial: true });
  await analyze(2).click();
  const taskDialog = page.getByRole("dialog", { name: "解析任务" });
  await taskDialog.waitFor();
  assert.deepEqual(
    await taskDialog.locator(".at-entry strong").allTextContents(),
    ["Agent 2", "agent 10"],
  );
  await button(taskDialog, "关闭解析任务").click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await selectAll.check();
  assert(await analyze(4).isEnabled());
  await button(page, "取消选择").click();
  assert(await analyze(0).isDisabled());
  assert.equal(await page.locator(".paper-card input:checked").count(), 0);
  const folders = [];
  const fallbackPath = "D:\\测试文献库\\论文";
  let folderUnavailable = false;
  await page.route("**/api/local-pdfs/*/*/open-folder", route => {
    assert.equal(route.request().method(), "POST");
    folders.push(new URL(route.request().url()).pathname);
    if (folderUnavailable) return route.fulfill({ status: 503,
      json: { error: "未能显示论文文件夹。", path: fallbackPath } });
    return route.fulfill({ json: { opened: true } });
  });
  await button(card(page, ordered[0]), "打开所在文件夹").click();
  await page.locator(".toast").filter({ hasText: "已打开所在文件夹" }).waitFor();
  for (const name of [ordered[0], ordered[2]]) await button(card(page, name), "收藏 " + name).click();
  await button(page, "我的收藏").click();
  await button(page, "列表视图").click();
  await waitOrder(page, list, [ordered[0], ordered[2]]);
  await button(page.locator(".detail"), "打开所在文件夹").click();
  assert.equal(folders.length, 2);
  assert.equal(folders[0], folders[1]);
  folderUnavailable = true;
  await button(page.locator(".detail"), "打开所在文件夹").click();
  const folderAlert = page.getByRole("alert").filter({ hasText: fallbackPath });
  await button(folderAlert, "复制路径").waitFor();
  await button(folderAlert, "关闭").click();
  assert.equal(await page.locator(".paper-row [draggable=true]").count(), 0);
  await nav(page, "文献库");
  await waitOrder(page, list, ordered);
  await page.reload();
  await nav(page, "文献库");
  await waitOrder(page, list, ordered);
  await button(page, "卡片视图").click();
  await waitOrder(page, cards, ordered);
  await button(first, "写总结").click();
  await dialog.getByRole("textbox", { name: "手写总结" }).fill(manual);
  await button(dialog, "保存手写总结").click();
  await first.getByText(manual, { exact: true }).waitFor();
  assert.deepEqual(requests, []);
  await page.reload();
  await nav(page, "文献库");
  await search.fill("取样方法");
  await first.getByText(manual, { exact: true }).waitFor();
  assert.equal(await page.locator("article.paper-card").count(), 1);
  const reader = await openReader(button(first, "阅读论文"));
  async function windowId(tab) {
    const session = await context.newCDPSession(tab);
    const result = await session.send("Browser.getWindowForTarget");
    await session.detach();
    return result.windowId;
  }
  assert.equal(await windowId(reader), await windowId(page), "Reader must be a tab in the workspace window");
  assert(await first.isVisible());
  await reader
    .locator(".rd-title strong")
    .getByText(titles[0], { exact: true })
    .waitFor();
  await reader.locator('.pdfViewer .page[data-page-number="1"] canvas').waitFor();
  await backToDesk(reader);
  assert.equal(await search.inputValue(), "取样方法");
  await button(first, "编辑总结").click();
  await button(dialog, "AI 总结").click();
  await button(dialog, "连接本机模型").click();
  await dialog
    .getByRole("combobox", { name: "本机模型" })
    .selectOption("fixture-model");
  await button(dialog, "生成 AI 草稿").click();
  await page.waitForFunction(
    (expected) =>
      document.querySelector('dialog textarea[aria-label="AI 草稿"]')?.value ===
      expected,
    generated,
  );
  await button(dialog, "保存 AI 总结").click();
  await first.getByText(manual, { exact: true }).waitFor();
  assert.deepEqual(requests, ["/api/local-ai/models", "/api/local-ai/summary"]);
  await search.fill("抽样策略");
  await first.waitFor();
  assert.equal(await page.locator("article.paper-card").count(), 1);
  await button(page, "列表视图").click();
  await page.locator(".paper-row").first().waitFor();
  await page.reload();
  await nav(page, "文献库");
  assert.equal(
    await button(page, "列表视图").getAttribute("aria-pressed"),
    "true",
  );
  await button(page, "卡片视图").click();

  await button(page, "设置与备份").click();
  const downloading = page.waitForEvent("download");
  await button(page, "导出整库").click();
  const chunks = [];
  for await (const chunk of await (await downloading).createReadStream())
    chunks.push(chunk);
  const zip = Buffer.concat(chunks);
  const entries = unzipSync(zip);
  const data = JSON.parse(Buffer.from(entries["workspace.json"]).toString());
  const stored = data.papers.find((p) => p.title === titles[0]);
  assert.equal(stored.manualSummary, manual);
  assert.equal(stored.aiSummary.text, generated);
  assert.equal(stored.aiSummary.model, "fixture-model");
  const clean = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const restored = await clean.newPage();
  await restored.goto(origin);
  await restored.getByRole("heading", { name: "工作概览" }).waitFor();
  async function restore(bytes) {
    const closeToast = restored.locator(".toast button");
    await closeToast.evaluateAll(buttons => buttons.forEach(button => button.click()));
    await restored.locator('input[type=file][accept=".zip"]').setInputFiles({
      name: "fixture.zip",
      mimeType: "application/zip",
      buffer: bytes,
    });
    await restored
      .locator(".toast")
      .filter({ hasText: "备份已在独立的新库中恢复" })
      .waitFor();
    await nav(restored, "文献库");
    await card(restored, titles[0]).waitFor();
  }
  await restore(zip);
  await waitOrder(restored, cards, ordered);
  const pinned = await openReader(button(card(restored, titles[0]), "阅读论文"));
  const compared = await openReader(button(card(restored, titles[1]), "阅读论文"));
  assert.equal(await compared.title(), titles[1] + " · 研读台");
  assert.equal(await pinned.title(), titles[0] + " · 研读台");
  await compared.keyboard.press("Control+p");
  await restored.getByRole("dialog").waitFor();
  await restored.keyboard.press("Escape");
  await backToDesk(compared);
  await button(pinned, "添加笔记").click();
  await pinned.getByLabel("笔记正文").fill("来自阅读窗口的笔记");
  await nav(restored, "笔记");
  const deskNote = restored.locator(".coll-compose:visible");
  await restored.waitForFunction(() => [...document.querySelectorAll(".coll-compose")].some(el => el.value === "来自阅读窗口的笔记"));
  await deskNote.fill("工作台继续编辑");
  await pinned.waitForFunction(() => document.querySelector(".rd-editor textarea")?.value === "工作台继续编辑");
  await nav(restored, "文献库");
  await card(restored, titles[0]).getByText(manual, { exact: true }).waitFor();
  await restored
    .getByRole("textbox", { name: "搜索文献", exact: true })
    .fill("抽样策略");
  await card(restored, titles[0]).waitFor();
  assert.equal(await restored.locator("article.paper-card").count(), 1);
  await button(card(restored, titles[0]), "编辑总结").click();
  const restoredEditor = restored.getByRole("dialog", { name: "论文总结" });
  await restoredEditor.getByRole("textbox", { name: "手写总结" }).fill("");
  await button(restoredEditor, "保存手写总结").click();
  await card(restored, titles[0])
    .getByText(generated, { exact: true })
    .waitFor();
  await card(restored, titles[0])
    .getByRole("heading", { name: "AI 总结", exact: true })
    .waitFor();
  // Legacy v1 fields and manual order must still restore into alphabetical views.
  data.librarySort = "手动排序";
  data.papers.reverse();
  for (const paper of data.papers) {
    delete paper.manualSummary;
    delete paper.aiSummary;
  }
  entries["workspace.json"] = Buffer.from(JSON.stringify(data));
  const manifest = JSON.parse(Buffer.from(entries["manifest.json"]).toString());
  manifest.workspaceSha256 = createHash("sha256")
    .update(entries["workspace.json"])
    .digest("hex");
  entries["manifest.json"] = Buffer.from(JSON.stringify(manifest));
  await restore(Buffer.from(zipSync(entries, { level: 0 })));
  await waitOrder(restored, cards, ordered);
  await pinned.reload();
  await pinned.getByText("工作台继续编辑", { exact: true }).waitFor();
  await button(pinned, "添加本页书签").click();
  await button(pinned, "移除本页书签").waitFor();
  const active = await openReader(button(card(restored, titles[0]), "阅读论文"));
  await active.locator(".pdfViewer canvas").first().waitFor();
  await button(active, "添加本页书签").waitFor();
  assert.equal(await active.getByText("工作台继续编辑", { exact: true }).count(), 0);
  await backToDesk(active);
  await backToDesk(pinned);
  await button(card(restored, titles[0]), "写总结").waitFor();
  await card(restored, titles[1])
    .getByText(abstract, { exact: true })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS: reader tabs, folder actions, explicit AI selection, alphabetical cards/lists and filters, legacy backup restore, summaries and search.");
} finally {
  await browser?.close();
  await new Promise((resolve, reject) =>
    server.httpServer.close((error) => (error ? reject(error) : resolve())),
  );
}

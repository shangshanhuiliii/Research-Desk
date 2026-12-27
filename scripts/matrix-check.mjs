import { openReader, backToDesk } from "./reader-window-check.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { PDFDocument, StandardFonts } from "pdf-lib";

const origin = process.env.APP_URL;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && !origin.endsWith(":4173") &&
  process.env.YDT_PDF_ROOT && process.env.YDT_PUBLICATION_NETWORK === "off",
  "Run via npm run test:isolated or node scripts/regression-check.mjs --smoke / matrix");
const executablePath =
  process.env.BROWSER_PATH ||
  [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ].find(existsSync);
assert(executablePath, "Set BROWSER_PATH to a Chromium executable.");
const browser = await chromium.launch({ executablePath, headless: true });

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const textBox = (name) => page.getByRole("textbox", { name, exact: true });
  const title = "Collection workflow sample";
  const width = 560, height = 720, baseline = 530, size = 16;

  async function navigate(name) {
    await page
      .getByRole("navigation", { name: "工作空间" })
      .getByRole("button", { name, exact: true })
      .click();
  }

  async function importPDF(name, version, paperTitle = title) {
    const doc = await PDFDocument.create();
    doc.setTitle(paperTitle);
    doc.setAuthor("Test author");
    const font = await doc.embedFont(StandardFonts.TimesRoman);
    const probes = [
      { x: 45, before: "Our method ", quote: "AutoDroid", after: " runs on Android." },
      { x: 278, before: "Success rate: ", quote: "71.3%", after: " of tasks." },
    ].map(({ x, before, quote, after }) => {
      doc.addPage([width, height]).drawText(before + quote + after + " " + version,
        { x, y: baseline, size, font });
      return { quote, start: x + font.widthOfTextAtSize(before, size),
        end: x + font.widthOfTextAtSize(before + quote, size) };
    });
    await page.locator("button.import-btn:not(:disabled)").waitFor();
    await page
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from(await doc.save()),
      });
    await button("确认入库").waitFor();
    return probes;
  }

  await page.goto(origin);
  const probes = await importPDF("first.pdf", "one");
  await button("确认入库").click();
  await page.getByText("收集箱已清空", { exact: true }).waitFor();
  await importPDF("second.pdf", "two");
  await button("确认入库").click();
  await page
    .getByRole("dialog")
    .getByRole("combobox")
    .selectOption({ index: 1 });
  await button("确认处理").click();
  await page.getByText("收集箱已清空", { exact: true }).waitFor();

  await navigate("项目");
  const create = button("新建项目");
  await create.click();
  await textBox("项目名称").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () =>
      !document.querySelector("dialog[open]") &&
      document.activeElement?.textContent === "新建项目",
  );
  await create.click();
  await textBox("项目名称").fill("Evidence trial");
  await button("创建项目").click();
  await button("添加论文").click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: /添加所选论文/ }).click();
  const reader = await openReader(button("阅读 " + title));
  const readerButton = (name) => reader.getByRole("button", { name, exact: true });
  assert.equal(
    await reader.getByLabel("选择附件版本").locator("option").count(),
    2,
  );
  for (const [index, { quote, start, end }] of probes.entries()) {
    const number = index + 1;
    if (number > 1) await readerButton("下一页").click();
    const sheet = reader.locator('.pdfViewer .page[data-page-number="' + number + '"]');
    await sheet.locator(".textLayer .endOfContent").waitFor({ state: "attached" });
    // Drag at the PDF's printed word boundaries independently of the text layer.
    const box = await sheet.locator("canvas").boundingBox();
    assert(box);
    const y = box.y + box.height * (height - baseline - size * 0.35) / height;
    await reader.mouse.move(box.x + box.width * start / width, y);
    await reader.mouse.down();
    await reader.mouse.move(box.x + box.width * end / width, y, {
      steps: 12,
    });
    await reader.mouse.up();
    await reader
      .locator(".rd-selection")
      .getByRole("button", { name: "高亮" })
      .click();
    await sheet.locator(".rd-mark").first().waitFor({ state: "attached" });
    assert.equal(await reader.locator(".rd-note.chosen blockquote").innerText(), quote);
  }
  await readerButton("添加本页书签").click();
  await readerButton("移除本页书签").waitFor();
  await backToDesk(reader);
  await tab("概览").focus();
  await page.keyboard.press("End");
  assert.equal(await tab("文献矩阵").getAttribute("aria-selected"), "true");
  assert.equal(
    await tab("文献矩阵").evaluate((el) => document.activeElement === el),
    true,
  );
  await textBox("比较维度").fill("接管后如何恢复");
  await button("添加维度").click();
  await button(title + " / 接管后如何恢复").waitFor();
  await button(title + " / 方法").click();
  await textBox("矩阵内容").fill("Compare action inputs");
  assert.equal(await button("保存单元格").isDisabled(), true);
  await page.getByLabel("标为个人判断").check();
  await button("保存单元格").click();
  await page
    .locator(".coll-cell.active")
    .getByText("Compare action inputs")
    .waitFor();
  await page.getByLabel("标为个人判断").uncheck();
  await button("选择来源").click();
  const sources = page
    .locator(".coll-matrix-edit .coll-list-scroll")
    .getByRole("checkbox");
  assert.equal(await sources.count(), 2);
  await sources.nth(0).check();
  await sources.nth(1).check();
  await button("保存单元格").click();
  await page
    .locator(".coll-cell.active")
    .getByText("原文依据 · 2 处来源")
    .waitFor();
  const evidence = await openReader(page.locator(".coll-matrix-edit .coll-sources button").nth(1));
  assert(!decodeURIComponent(evidence.url()).includes('"quote"'));
  await evidence
    .locator(".rd-mark.selected")
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await evidence.getByLabel("当前页码").inputValue(), "2");
  await backToDesk(evidence);
  await page
    .locator(".coll-cell.active")
    .getByText("Compare action inputs")
    .waitFor();

  await tab("文献矩阵").focus();
  for (const [key, name] of [
    ["Home", "概览"],
    ["ArrowRight", "论文"],
    ["ArrowRight", "笔记"],
  ]) {
    await page.keyboard.press(key);
    assert.equal(await tab(name).getAttribute("aria-selected"), "true");
    assert.equal(
      await tab(name).evaluate((el) => document.activeElement === el),
      true,
    );
  }
  await button("新建笔记").click();
  const body = "Evidence note attached to project";
  await textBox("笔记正文").fill(body);
  await page.getByRole("button", { name: new RegExp(body) }).waitFor();
  await navigate("笔记");
  assert.equal(await textBox("笔记正文").inputValue(), body);
  await page.reload();
  await navigate("笔记");
  assert.equal(await textBox("笔记正文").inputValue(), body);
  await navigate("项目");
  await page.getByRole("button", { name: /Evidence trial/ }).click();
  await tab("文献矩阵").click();
  await button(title + " / 接管后如何恢复").waitFor();
  await button(title + " / 方法").click();
  await page
    .locator(".coll-cell.active")
    .getByText("原文依据 · 2 处来源")
    .waitFor();
  assert.equal(
    await page.locator(".coll-matrix-edit .coll-sources button").count(),
    2,
  );
  await button("研究项目").click();
  await create.click();
  await textBox("项目名称").fill("A second research topic");
  await button("创建项目").click();
  await button("添加论文").click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: /添加所选论文/ }).click();
  await button("阅读 " + title).waitFor();
  await importPDF("batch-first.pdf", "three", "First batch paper");
  await importPDF("batch-second.pdf", "four", "Second batch paper");
  await page.getByRole("button", { name: /Second batch paper/ }).click();
  await textBox("作者").fill("Reviewed author");
  await button("保存修改").click();
  await page.getByRole("checkbox", { name: "全选" }).check();
  await button("批量入库（2）").click();
  await page.getByText("收集箱已清空", { exact: true }).waitFor();
  await navigate("文献库");
  await page
    .locator(".library-page")
    .getByText("Reviewed author", { exact: false })
    .first()
    .waitFor();
  console.log(
    "PASS: PDF version merge, batch admission and metadata, multiple projects, multi-source matrix, exact page return, keyboard navigation, note and matrix persistence.",
  );
} finally {
  await browser.close();
}

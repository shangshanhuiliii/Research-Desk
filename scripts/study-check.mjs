// Optional argument: a GUI Atlas directory with an existing 10-page CowPilot reading.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { PDFDocument } from "pdf-lib";

const atlas = process.argv[2];
const root = await mkdtemp(join(tmpdir(), "desk-study-"));
process.env.YDT_PDF_ROOT = root;
const server = await createServer({ logLevel: "error", server: {
  host: "127.0.0.1", port: 0, hmr: false, watch: null,
}});
let browser;
try {
  let pdf, analysis, quotes;
  if (atlas) {
    pdf = join(atlas, "output/pdf/A/062_CowPilot.pdf");
    const base = join(atlas, "output/direct/062");
    analysis = await readFile(join(base, "精读.md"), "utf8");
    quotes = JSON.parse(await readFile(join(base, "result.json"), "utf8"))
      .sections.flatMap(s => s.items);
    assert.equal(quotes.length, 29);
  } else {
    pdf = join(root, "sample.pdf");
    const doc = await PDFDocument.create();
    doc.addPage().drawText("Introduction");
    const page = doc.addPage();
    page.drawText("Expected colla-\nboration between users", { x: 80, y: 560 });
    page.drawText("Duplicate phrase\nDuplicate phrase", { x: 80, y: 330 });
    await writeFile(pdf, await doc.save());
    quotes = [{ page: 2, quote: "Expected collaboration between users" }];
    analysis = "[第 2 页](#page=2)\n\n[歧义](#page=2 \"Duplicate phrase\")\n\n" +
      "A paragraph of the study material.\n\n".repeat(80);
  }
  const pages = Array.from(analysis.matchAll(/#page=(\d+)/g), m => Number(m[1]));
  if (atlas) assert.equal(pages.length, 30);
  analysis += "\n\n## 核对引文\n\n" + quotes.map(({ page, quote }, i) =>
    "[原文 " + (i + 1) + "](#page=" + page + " \"" + quote.replaceAll('"', '\\"') + "\")"
  ).join("　");
  analysis += "\n\n$e^{x}$\n\n|A|B|\n|---|---|\n|1|2|\n";
  await server.listen();
  const paths = [process.env.CHROME_PATH, ...["ProgramFiles(x86)", "ProgramFiles"].map(key =>
    process.env[key] && join(process.env[key], "Microsoft/Edge/Application/msedge.exe")),
    chromium.executablePath()].filter(Boolean);
  let executablePath;
  for (const path of paths) {
    if (await access(path).then(() => true, () => false)) { executablePath = path; break; }
  }
  browser = await chromium.launch({ executablePath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.setDefaultTimeout(7000);
  const origin = server.resolvedUrls.local[0];
  await page.goto(origin);
  const send = page.locator("input[type=file][multiple]:not([webkitdirectory])").first();
  await send.setInputFiles(pdf);
  await page.getByText(/已导入 1 篇/).waitFor({ timeout: 60000 });
  const { library, paper, hash } = await page.evaluate(async () => {
    const { currentId, readLibrary } = await import("/src/storage.ts");
    const library = await currentId();
    const p = (await readLibrary(library)).papers[0];
    return { library, paper: p.id, hash: p.files[0] };
  });
  await page.goto(origin + "?study#" + new URLSearchParams({ reader: paper, library, study: 1 }));
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("heading", { name: "论文摘要" }).waitFor();
  await click("论文解析");
  await page.locator(".study-empty").waitFor();
  await page.locator('.study-pane input[accept^=".md"]').setInputFiles({
    name: "reading.md", mimeType: "text/markdown", buffer: Buffer.from(analysis),
  });
  await page.getByLabel("Markdown 稿件").waitFor();
  await click("保存");
  await page.locator(".study-scroll .katex").first().waitFor();
  await page.locator(".study-scroll table").first().waitFor();
  const path = join(root, library, paper, "readings", hash, "analysis.md");
  assert.equal(await readFile(path, "utf8"), analysis);
  await writeFile(path, "已在外部编辑\n\n" + analysis);
  await click("重新载入磁盘稿件");
  await page.getByText("已在外部编辑", { exact: true }).waitFor();
  const cites = page.locator(".study-pane .md-cite");
  assert.equal(await cites.count(), pages.length + quotes.length);
  for (const [i, n] of pages.entries()) {
    await cites.nth(i).click();
    await page.waitForFunction(n => document.querySelector(".rd-page-input")?.value === String(n), n);
    assert.equal(await page.locator(".rd").getAttribute("data-layout"), "compare");
  }
  if (!atlas) await page.locator(".rd-evidence-fallback").waitFor();
  console.log("Markdown, table, math, reload and PDF links OK", pages.length);
  let found = 0;
  for (const [i, item] of quotes.entries()) {
    const link = cites.nth(pages.length + i);
    await link.click();
    await page.waitForFunction(n => {
      const pg = document.querySelector('.pdfViewer .page[data-page-number="' + n + '"]');
      return document.querySelector(".rd-page-input").value === String(n) &&
        pg?.querySelector(".rd-mark.selected, .rd-evidence-fallback");
    }, item.page);
    const pg = page.locator('.pdfViewer .page[data-page-number="' + item.page + '"]');
    if (await pg.locator(".rd-mark.selected").count()) found++;
    else console.log("Excerpt fallback", i + 1, "page", item.page);
  }
  console.log("Rendered highlights", found, "/", quotes.length);
  assert.equal(found, quotes.length);
  const panel = page.locator(".study-scroll");
  await panel.evaluate(el => { el.scrollTop = 160; });
  const pg = page.locator(".rd-scroll");
  const original = await pg.evaluate(el => el.scrollTop);
  await panel.hover();
  await page.mouse.wheel(0, 245);
  await page.waitForFunction(() => document.querySelector(".study-scroll").scrollTop > 160);
  assert.equal(await pg.evaluate(el => el.scrollTop), original);
  await click("引用到笔记");
  await page.getByLabel("笔记正文", { exact: true }).fill("Check source");
  await page.getByText("已保存到本机").waitFor();
  await click("论文解析");
  assert.ok(await panel.evaluate(el => el.scrollTop > 160));
  await click("显示或隐藏笔记栏");
  await page.locator(".rd-right").waitFor();
  await click("选题与笔记");
  await click("PDF 原文");
  await pg.waitFor();
  await click("原文对照");
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(await page.locator(".rd").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    for (const el of [panel, pg]) assert.ok(await el.evaluate(node => node.clientHeight > 120));
  }
  assert.deepEqual(errors, []);
  console.log("OK: five layouts, fixed frame, independent scroll, note, narrow and wide");
} finally {
  await browser?.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
}


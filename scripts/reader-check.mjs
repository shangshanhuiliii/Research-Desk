import { openReader, backToDesk } from "./reader-window-check.mjs";
// node scripts/reader-check.mjs <PDF directory> [sample size]
import { readdir, access } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { PDFDocument } from "pdf-lib";
import assert from "node:assert/strict";

const directory = process.argv[2],
  sample = Number(process.argv[3] || 10);
if (!directory || !Number.isInteger(sample) || sample < 1)
  throw Error(
    "Usage: node scripts/reader-check.mjs <PDF directory> [sample size]",
  );
const names = (await readdir(directory))
  .filter((n) => n.toLowerCase().endsWith(".pdf"))
  .sort();
const files = Array.from({ length: Math.min(sample, names.length) }, (_, i) =>
  path.resolve(
    directory,
    names[Math.floor((i * names.length) / Math.min(sample, names.length))],
  ),
);
if (!files.length) throw Error("No PDFs found");
const browsers = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles &&
    path.join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"),
  process.env["ProgramFiles(x86)"] &&
    path.join(
      process.env["ProgramFiles(x86)"],
      "Microsoft/Edge/Application/msedge.exe",
    ),
  chromium.executablePath(),
].filter(Boolean);
let executablePath;
for (const candidate of browsers) {
  try {
    await access(candidate);
    executablePath = candidate;
    break;
  } catch {}
}
const server = await createServer({
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1480, height: 920 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.context().on("weberror", (e) => errors.push(e.error().message));
  await page.goto(server.resolvedUrls.local[0]);
  await page
    .locator("input[type=file][multiple]:not([webkitdirectory])")
    .setInputFiles(files);
  await page
    .getByText(new RegExp("已导入 " + files.length + " 篇"))
    .waitFor({ timeout: 180000 });
  await page.getByLabel("全选", { exact: true }).check();
  await page.getByRole("button", { name: /批量入库/ }).click();
  const confirm = page.getByRole("button", { name: "确认处理" });
  if (await confirm.isVisible()) await confirm.click();
  const library = page
    .getByRole("navigation", { name: "工作空间" })
    .getByRole("button", { name: "文献库" });
  const notes = page
    .getByRole("navigation", { name: "工作空间" })
    .getByRole("button", { name: "笔记" });
  await library.click();
  await page.getByRole("button", { name: "列表视图", exact: true }).click();
  const titles = await page.locator(".paper-row strong").allTextContents();
  assert.equal(titles.length, files.length);
  const rows = [],
    annotations = [];
  for (const [index, title] of titles.entries()) {
    console.log("Testing", index + 1, title);
    const row = page
      .locator(".paper-row")
      .filter({ has: page.getByText(title, { exact: true }) })
      .first();
    const reader = await openReader(row, "dblclick");
    await reader.locator(".pdfViewer .page canvas").first().waitFor();
    const readingId = new URLSearchParams(new URL(reader.url()).hash.slice(1)).get("reader");
    const intendedId = await page.evaluate(async (name) => {
      const ws = await (await import("/src/storage.ts")).openWorkspace();
      return ws.papers.find(p => p.title === name).id;
    }, title);
    assert.equal(readingId, intendedId, "Opened unexpected paper");
    const count = await reader.locator(".pdfViewer .page").count();
    for (let k = 0; k < 2; k++) {
      const n = Math.min(count, 2 + k);
      const pg = reader.getByLabel("当前页码", { exact: true });
      await pg.fill(String(n));
      await pg.press("Enter");
      const sheet = reader.locator('.pdfViewer .page[data-page-number="' + n + '"]');
      await reader
        .locator('.pdfViewer .page[data-page-number="' + n + '"]:has(.textLayer:not([hidden]) .endOfContent)')
        .waitFor({ state: "attached" });
      const before = performance.now();
      // Use the native browser Range on actual PDF.js text spans; stable with mixed
      // fonts, ligatures, scripts and column widths. The remaining path uses the UI.
      const selected = await sheet.evaluate((el, pick) => {
        const all = [...el.querySelectorAll(".textLayer span")].filter(
          (span) =>
            span.firstChild instanceof Text &&
            span.textContent.trim().length &&
            span.getBoundingClientRect().width > 0,
        );
        const long = all.filter((span) => span.textContent.trim().length > 9);
        const text = long.length ? long : all;
        if (!text.length)
          throw Error(
            "Page " + el.dataset.pageNumber + " has no selectable text sample",
          );
        const span = text[Math.floor(text.length * (pick === 0 ? 0.27 : 0.61))];
        span.scrollIntoView({ block: "center" });
        const r = document.createRange();
        r.selectNodeContents(span);
        if (span.textContent.trim().length < 4) {
          const next = all[Math.min(all.length - 1, all.indexOf(span) + 5)];
          r.setEnd(next.firstChild, next.firstChild.length);
        }
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        return globalThis.pdfjsLib.normalizeUnicode(s.toString()).trim();
      }, k);
      const kind = ["高亮", "下划线", "笔记"][(index * 2 + k) % 3];
      const previous = await reader
        .locator(".rd-note.chosen")
        .evaluateAll((nodes) => nodes[0]?.id ?? "");
      await reader
        .locator(".rd-selection")
        .getByRole("button", { name: kind, exact: true })
        .click();
      await reader.waitForFunction((prior) => {
        const card = document.querySelector(".rd-note.chosen");
        return card && card.id !== prior && !!card.querySelector("textarea");
      }, previous);
      const marker = "ReaderCheck-" + index + "-" + k + "-";
      await reader
        .locator(".rd")
        .getByLabel("笔记正文", { exact: true })
        .fill(marker);
      await reader.locator(".rd-editor").getByText("已保存到本机").waitFor();
      const elapsed = Math.round(performance.now() - before);
      const noteId = (
        await reader.locator(".rd-note.chosen").getAttribute("id")
      ).slice("rd-note-".length);
      const measure = () =>
        sheet
          .locator('[data-mark="' + noteId + '"]')
          .first()
          .evaluate((el) => {
            const a = el.getBoundingClientRect(),
              b = el.closest(".pdfViewer .page").getBoundingClientRect();
            return [
              (a.left - b.left) / b.width,
              (a.top - b.top) / b.height,
              a.width / b.width,
              a.height / b.height,
            ];
          });
      const rect = await measure();
      await reader.getByRole("button", { name: "放大", exact: true }).click();
      const resized = await measure();
      assert(
        rect.every((v, i) => Math.abs(v - resized[i]) < 0.002),
        "Zoom anchor drift",
      );
      await reader.locator(".rd-zoom").click();
      annotations.push({ marker, title, n, noteId, selected, rect, elapsed });
    }
    const expected = Math.min(count, 3);
    await reader
      .locator('.pdfViewer .page[data-page-number="' + expected + '"]:has(.textLayer:not([hidden]) .endOfContent)')
      .waitFor({ state: "attached" });
    const beforeLeaving = await reader
      .locator('.pdfViewer .page[data-page-number="' + expected + '"]')
      .evaluate((el) => {
        const scroller = el.closest(".rd-scroll"),
          viewport = scroller.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        scroller.scrollTop += r.top - viewport.top + r.height * 0.21;
        return (viewport.top - el.getBoundingClientRect().top) / r.height;
      });
    await reader.waitForFunction(
      (n) => Number(document.querySelector(".rd-page-input")?.value) === n,
      expected,
    );
    await backToDesk(reader);
    const persisted = await page.evaluate(async (name) => {
      const ws = await (await import("/src/storage.ts")).openWorkspace();
      return ws.reading[ws.papers.find((p) => p.title === name).id];
    }, title);
    assert(
      persisted?.page === expected &&
        Math.abs(beforeLeaving - persisted.y) < 0.02,
      "Checkpoint differed from viewport: " +
        title +
        " " +
        JSON.stringify(persisted) +
        " vs " +
        beforeLeaving,
    );
    await page.reload();
    await page.locator(".continue-card").getByRole("heading", { name: title, exact: true }).waitFor();
    const resumeButton = page.locator(".hero-action").filter({ hasText: "继续阅读" });
    await resumeButton.waitFor();
    const before = performance.now();
    const resumedWindow = await openReader(resumeButton);
    try {
      await resumedWindow.waitForFunction(
        (n) =>
          Number(document.querySelector(".rd-page-input")?.value) === n &&
          document.querySelector(
            '.pdfViewer .page[data-page-number="' + n + '"]:has(.textLayer:not([hidden]) .endOfContent)',
          ),
        expected,
      );
    } catch (error) {
      console.error({
        expected,
        title,
        current: await resumedWindow.locator(".rd-page-input").inputValue(),
      });
      throw error;
    }
    const resumed = await resumedWindow
      .locator('.pdfViewer .page[data-page-number="' + expected + '"]')
      .evaluate((el) => {
        const b = el.getBoundingClientRect(),
          s = el.closest(".rd-scroll").getBoundingClientRect();
        return {
          top: (s.top - b.top) / b.height,
          visible: b.bottom > s.top && b.top < s.bottom,
        };
      });
    assert(resumed.visible);
    assert(
      Math.abs(beforeLeaving - resumed.top) < 0.02,
      "Reading offset drift: " + beforeLeaving + " => " + resumed.top,
    );
    rows.push({
      title,
      page: expected,
      y: resumed.top,
      elapsed: Math.round(performance.now() - before),
    });
    await backToDesk(resumedWindow);
    await library.click();
    console.log(
      "Reading position",
      rows.length,
      "/",
      titles.length,
      rows.at(-1).elapsed + " ms",
    );
  }
  await notes.click();
  for (const a of annotations) {
    await page.locator("input.coll-filter:visible").fill(a.marker);
    await page.locator(".coll-note-item:visible").first().click();
    const reader = await openReader(page.getByRole("button", { name: "返回第 " + a.n + " 页原文", exact: true }));
    const sheet = reader.locator('.pdfViewer .page[data-page-number="' + a.n + '"]');
    await reader
      .locator('.pdfViewer .page[data-page-number="' + a.n + '"]:has(.textLayer:not([hidden]) .endOfContent)')
      .waitFor({ state: "attached" });
    assert(
      (await sheet.locator(".textLayer").evaluate(el => globalThis.pdfjsLib.normalizeUnicode(el.textContent)))
        .replace(/\s/g, "")
        .includes(a.selected.replace(/\s/g, "")),
      "Source text mismatch on " + a.title + " p." + a.n + " " + a.selected,
    );
    assert.equal(await reader.locator(".rd-title strong").textContent(), a.title);
    const b = await sheet
      .locator('[data-mark="' + a.noteId + '"]')
      .first()
      .boundingBox();
    const view = await reader.locator(".rd-scroll").boundingBox();
    assert(
      b && b.y + b.height >= view.y && b.y < view.y + view.height,
      "Source anchor outside reading viewport",
    );
    const raw = await sheet.boundingBox();
    assert(
      Math.abs((b.x - raw.x) / raw.width - a.rect[0]) < 0.002 &&
        Math.abs((b.y - raw.y) / raw.height - a.rect[1]) < 0.002,
      "Restored anchor drift",
    );
    await backToDesk(reader);
  }
  const chosen = annotations[0];
  console.log("Saved source jumps:", annotations.length);
  await page.setViewportSize({ width: 1000, height: 820 });
  const unavailable = await page.evaluate(async (id) => {
    const { openWorkspace, listWorkspaces } = await import("/src/storage.ts");
    const ws = await openWorkspace(),
      libraries = await listWorkspaces();
    const source = ws.notes.find((n) => n.id === id).source;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(
      libraries.find((l) => l.active).id,
    );
    await dir.removeEntry(source.hash + ".pdf");
    return { hash: source.hash, name: ws.files[source.hash].name };
  }, chosen.noteId);
  // Simulate loss of both copies for this attachment. Other PDFs use the real store.
  await page.context().route(new RegExp("/api/local-pdfs/[^/]+/[^/]+/" + unavailable.hash + "(?:\\?|$)"), async (route) => {
    if (route.request().method() === "GET") await route.fulfill({ status: 404 });
    else await route.continue();
  });
  await page.locator("input.coll-filter:visible").fill(chosen.marker);
  await page.locator(".coll-note-item:visible").first().click();
  const repairWindow = await openReader(page.getByRole("button", { name: "返回第 " + chosen.n + " 页原文", exact: true }));
  await repairWindow.setViewportSize({ width: 780, height: 820 });
  await repairWindow
    .locator(".rd-empty")
    .getByText(unavailable.hash.slice(0, 12), { exact: false })
    .waitFor();
  assert(
    (await repairWindow.locator(".rd-missing-source blockquote").textContent()) ===
      chosen.selected,
  );
  // The new browser context owns this workspace; repair never touches input files.
  const other = files.find((f) => path.basename(f) !== unavailable.name);
  if (other) {
    await repairWindow.locator(".rd input[type=file]").setInputFiles(other);
    await repairWindow
      .getByRole("status")
      .filter({ hasText: "文件内容与原 PDF 不一致" })
      .waitFor();
    assert(await repairWindow.locator(".rd-empty strong").isVisible());
  }
  await repairWindow
    .locator(".rd input[type=file]")
    .setInputFiles(path.join(directory, unavailable.name));
  await repairWindow
    .locator('.pdfViewer .page[data-page-number="' + chosen.n + '"]:has(.textLayer:not([hidden]) .endOfContent)')
    .waitFor();
  const mark = await repairWindow
    .locator(
      '.pdfViewer .page[data-page-number="' +
        chosen.n +
        '"] [data-mark="' +
        chosen.noteId +
        '"]',
    )
    .first()
    .boundingBox();
  const frame = await repairWindow.locator(".rd-scroll").boundingBox();
  assert(
    mark && mark.y + mark.height >= frame.y && mark.y < frame.y + frame.height,
    "Repaired source failed to relocate",
  );
  await repairWindow.setViewportSize({ width: 1480, height: 920 });
  await backToDesk(repairWindow);
  const scan = await PDFDocument.create();
  const picture = await scan.embedPng(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  scan
    .addPage([240, 300])
    .drawImage(picture, { x: 0, y: 0, width: 240, height: 300 });
  await page
    .locator("input[type=file][multiple]:not([webkitdirectory])")
    .setInputFiles({
      name: "image-only.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await scan.save()),
    });
  await page.getByText("已导入 1 篇，重复 0 份。", { exact: true }).waitFor();
  const scanWindow = await openReader(page.getByRole("button", { name: "预览原文" }));
  await scanWindow
    .getByText("本页没有可检索文字。可添加书签或页码笔记。", { exact: true })
    .waitFor();
  console.log(
    JSON.stringify(
      {
        resumed: rows,
        selected: annotations.length,
        scaled: annotations.length,
        sourceJumps: annotations.length,
        annotationMs: annotations.map((a) => a.elapsed),
        missingSource: true,
        wrongFileRejected: Boolean(other),
        reattached: true,
        imageOnlyHint: true,
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}

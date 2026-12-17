import { openReader, backToDesk } from "./reader-window-check.mjs";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";

// Build the application first. Usage: node scripts/search-check.mjs <PDF directory> [sample size]
const dir = process.argv[2],
  limit = Number(process.argv[3] || 40);
const scanOnly = dir === "--scan-only";
assert(
  dir && Number.isSafeInteger(limit) && limit > 0,
  "Supply a directory and a positive sample size",
);
async function discover(dir) {
  const paths = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) paths.push(...(await discover(p)));
    else if (entry.isFile() && /\.pdf$/i.test(entry.name)) paths.push(p);
  }
  return paths;
}
const paths = scanOnly
  ? []
  : (await discover(resolve(dir))).sort().slice(0, limit);
if (!scanOnly) assert.equal(paths.length, limit);
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 17516 },
  logLevel: "silent",
});
const browser = await chromium.launch({
  channel: process.env.YDT_BROWSER || "msedge",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1450, height: 950 },
  });
  page.setDefaultTimeout(10000);
  await page.goto(server.resolvedUrls.local[0]);
  const input = page
    .locator("input[type=file][multiple]:not([webkitdirectory])")
    .first();
  await page.waitForFunction(
    () => document.querySelector(".import-btn")?.disabled === false,
  );
  async function ingest(files) {
    await input.setInputFiles(files);
    await page.waitForFunction(
      () => document.querySelector(".import-btn")?.disabled === false,
      undefined,
      { timeout: 240000 },
    );
  }
  if (!scanOnly) {
    await ingest(paths);
    console.log("Import completed; selecting known targets.");

    // Fix the answer key from independently inspected document metadata/page text.
    // Inject two personal tags and mark imports as reviewed before starting the timer.
    const exam = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("yandutai-workspaces");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const get = (r) =>
        new Promise((res, rej) => {
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
      const tx = db.transaction(["settings", "workspaces"], "readwrite");
      const committed = new Promise((res, rej) => {
        tx.oncomplete = res;
        tx.onabort = () => rej(tx.error);
      });
      const id = (await get(tx.objectStore("settings").get("registry"))).active;
      const store = tx.objectStore("workspaces"),
        ws = await get(store.get(id));
      const papers = [...ws.papers].sort((a, b) =>
        a.files[0].localeCompare(b.files[0]),
      );
      const tasks = [],
        used = new Set();
      const uniqueTitle = (p) =>
        papers.filter((other) => other.title === p.title).length === 1;
      function task(kind, p, query, page = 1) {
        tasks.push({ kind, title: p.title, query, page });
        used.add(p.id);
      }
      for (const paper of papers) paper.inbox = false;
      for (const p of papers.filter(uniqueTitle)) {
        const words = p.title
          .trim()
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        if (words.length < 1) continue;
        task("title", p, words.slice(0, 3).join(" "));
        if (tasks.length === 3) break;
      }
      for (const p of papers.filter((p) => uniqueTitle(p) && !used.has(p.id))) {
        const word = p.authors.match(/[\p{L}]{3,}/u)?.[0];
        if (!word) continue;
        task("author", p, word);
        if (tasks.filter((t) => t.kind === "author").length === 2) break;
      }
      const personalTags = ["术语对照组", "模型复读组"];
      for (const [i, p] of papers
        .filter((p) => uniqueTitle(p) && !used.has(p.id))
        .slice(0, 2)
        .entries()) {
        p.tags.push(personalTags[i]);
        task("tag", p, personalTags[i]);
      }
      await get(store.put(ws, id));
      await committed;
      db.close();
      const meta = papers.map((p) =>
        [p.title, p.authors, p.year, p.abstract, ...p.tags]
          .join(" ")
          .toLowerCase(),
      );
      const pages = papers.flatMap((p) =>
        ws.files[p.files[0]].texts.map((text, i) => ({
          p,
          i,
          text: text.toLowerCase(),
        })),
      );
      for (const p of papers.filter((p) => uniqueTitle(p) && !used.has(p.id))) {
        const candidates = pages.filter(
          (j) => j.p.id === p.id && j.i >= 1 && j.i < 5,
        );
        for (const target of candidates) {
          const query = (target.text.match(/\b[a-z]{7,20}\b/g) || []).find(
            (token) =>
              !meta.some((m) => m.includes(token)) &&
              !pages.some((j) => j !== target && j.text.includes(token)),
          );
          if (query) {
            task("fulltext", p, query, target.i + 1);
            break;
          }
        }
        if (tasks.filter((t) => t.kind === "fulltext").length === 3) break;
      }
      return {
        tasks,
        papers: papers.length,
        pages: pages.length,
        ready: Object.values(ws.files).filter((f) => f.indexing === "ready")
          .length,
      };
    });
    assert.equal(
      exam.tasks.length,
      10,
      "Need three title, two author, two tag, three page-exclusive full-text queries",
    );
    await page.reload();
    await page
      .getByRole("navigation", { name: "工作空间" })
      .getByRole("button", { name: "文献库" })
      .click();
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    const durations = [];
    for (const [i, t] of exam.tasks.entries()) {
      console.log("Validating task " + (i + 1) + " (" + t.kind + ").");
      const box = page.getByRole("textbox", { name: "搜索文献" });
      await box.fill("");
      const begin = performance.now();
      await box.fill(t.query);
      let step = "result", reader;
      try {
        const row = page
          .locator(".paper-row")
          .filter({ has: page.getByText(t.title, { exact: true }) })
          .first();
        if (t.kind === "fulltext") {
          reader = await openReader(row.locator("button.hit").filter({
            has: page.getByText("第 " + t.page + " 页", { exact: true }),
          }).first());
        } else {
          await row.getByText(t.title, { exact: true }).click();
          reader = await openReader(page.locator(".detail").getByRole("button", { name: "阅读", exact: true }));
        }
        step = "reader title";
        await reader.waitForFunction(
          (expected) =>
            document.querySelector(".rd-title strong")?.textContent ===
            expected,
          t.title,
        );
        step = "paint page";
        const sheet = reader.locator(
          '.pdfViewer .page[data-page-number="' + t.page + '"]:has(.textLayer:not([hidden]) .endOfContent)',
        );
        await sheet.waitFor();
        if (t.kind === "fulltext") {
          step = "highlight source";
          await sheet
            .locator('[data-mark="search-hit"]')
            .first()
            .waitFor({ timeout: 10000 });
        }
        durations.push({
          task: i + 1,
          kind: t.kind,
          success: true,
          ms: Math.round(performance.now() - begin),
        });
      } catch {
        durations.push({
          task: i + 1,
          kind: t.kind,
          step,
          success: false,
          ms: Math.round(performance.now() - begin),
        });
      }
      if (reader) await backToDesk(reader);
    }
    const times = durations
      .filter((x) => x.success)
      .map((x) => x.ms)
      .sort((a, b) => a - b);
    const median =
      (times[Math.floor((times.length - 1) / 2)] +
        times[Math.floor(times.length / 2)]) /
      2;
    console.log(
      JSON.stringify({
        inputs: paths.length,
        distinct: exam.papers,
        ready: exam.ready,
        pages: exam.pages,
        success: times.length,
        tasks: durations,
        medianMs: median,
      }),
    );
    assert.equal(times.length, 10);
    const author = exam.tasks.filter((t) => t.kind === "author")[1];
    const details = page.getByRole("button", { name: "收起详情" });
    if (await details.isVisible()) await details.click();
    await page.getByRole("textbox", { name: "搜索文献" }).fill(author.query);
    const reader = await openReader(page.locator(".paper-row").getByText(author.title, { exact: true }), "dblclick");
    await reader.waitForFunction(
      (expected) =>
        document.querySelector(".rd-title strong")?.textContent === expected,
      author.title,
    );
    await reader
      .locator('.pdfViewer .page[data-page-number="1"]:has(.textLayer:not([hidden]) .endOfContent)')
      .waitFor();
    await backToDesk(reader);
    console.log(JSON.stringify({ authorDoubleClick: true }));
  }

  // Actual raster-only fixture. Both pages contain an image and zero text objects.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 420;
    c.height = 250;
    const g = c.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "black";
    g.font = "20px serif";
    g.fillText("A paragraph captured as a scanned image.", 8, 58);
    return c.toDataURL("image/png").split(",")[1];
  });
  const pdf = await PDFDocument.create();
  pdf.setTitle("Scan fixture");
  const image = await pdf.embedPng(Buffer.from(png, "base64"));
  for (let n = 0; n < 2; n++)
    pdf
      .addPage([420, 250])
      .drawImage(image, { x: 0, y: 0, width: 420, height: 250 });
  await ingest({
    name: "scan-fixture.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await pdf.save()),
  });
  await page
    .locator(".coll-page:visible")
    .getByText("Scan fixture", { exact: true })
    .first()
    .click();
  const scanWindow = await openReader(page.getByRole("button", { name: "预览原文" }));
  await scanWindow.locator('.pdfViewer .page[data-page-number="1"]:has(.textLayer:not([hidden]) .endOfContent)').waitFor();
  await scanWindow.getByRole("button", { name: "下一页" }).click();
  await scanWindow.waitForFunction(
    () => document.querySelector(".rd-page-input")?.value === "2",
  );
  await scanWindow.locator('.pdfViewer .page[data-page-number="2"]:has(.textLayer:not([hidden]) .endOfContent)').waitFor();
  await scanWindow.getByRole("button", { name: "添加本页书签" }).click();
  await scanWindow.getByRole("button", { name: "移除本页书签" }).waitFor();
  const scan = await page.evaluate(async () => {
    const get = (r) =>
      new Promise((res, rej) => {
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    const db = await get(indexedDB.open("yandutai-workspaces"));
    const tx = db.transaction(["settings", "workspaces"]);
    const id = (await get(tx.objectStore("settings").get("registry"))).active;
    const ws = await get(tx.objectStore("workspaces").get(id));
    db.close();
    const p = ws.papers.find((p) => p.title === "Scan fixture"),
      f = ws.files[p.files[0]],
      note = ws.notes.find((n) => n.paperId === p.id && n.kind === "bookmark");
    return {
      pages: f.pages,
      textPages: f.texts.filter(Boolean).length,
      sourcePage: note?.source?.page,
      versionMatched: note?.source?.hash === f.hash,
    };
  });
  assert.deepEqual(scan, {
    pages: 2,
    textPages: 0,
    sourcePage: 2,
    versionMatched: true,
  });
  console.log(JSON.stringify({ scan }));
} finally {
  await browser.close();
  await new Promise((res) => server.httpServer.close(res));
}

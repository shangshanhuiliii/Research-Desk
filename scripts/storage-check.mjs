import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { unzipSync, zipSync } from "fflate";

// node scripts/storage-check.mjs <PDF directory> [sample size]
// The harness reads source PDFs through the browser's native file input. No
// document text or filenames are written to the project or the test report.
const source = process.argv[2];
const limit = Number(process.argv[3] ?? 40);
assert(
  Number.isSafeInteger(limit) && limit > 0,
  "Sample size must be a positive integer",
);
async function discover(dir) {
  const paths = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) paths.push(...(await discover(path)));
    else if (item.isFile() && /\.pdf$/i.test(item.name)) paths.push(path);
  }
  return paths;
}

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: ["papaparse", "react"] },
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch({
    channel: process.env.YDT_BROWSER || "msedge",
    headless: true,
  });
  async function harness(context) {
    const page = await context.newPage();
    // This static preview has no filesystem middleware.
    await page.route("**/api/readings/*?inventory=1",r=>r.fulfill({json:{present:true,assets:[]}}));
    await page.route("**/__storage_test", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<input id="files" type="file" multiple>',
      }),
    );
    await page.goto(origin + "/__storage_test");
    await loadModules(page);
    return page;
  }
  async function loadModules(page) {
    await page.evaluate(async () => {
      window.store = await import("/src/storage.ts");
      window.backup = await import("/src/backup.ts");
    });
  }
  async function download(page) {
    const pending = page.waitForEvent("download");
    await page.evaluate(() => window.backup.exportBackup());
    return pending;
  }
  async function fixture() {
    const pdf = await PDFDocument.create();
    pdf.setTitle("Index recovery test");
    pdf.setAuthor("Test author");
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 34; i++)
      pdf
        .addPage()
        .drawText("Grounding page " + i, { x: 60, y: 700, font, size: 12 });
    return Buffer.from(await pdf.save());
  }
  const small = await fixture();
  const fixtureFile = {
    name: "sample.pdf",
    mimeType: "application/pdf",
    buffer: small,
  };
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await harness(ctx);
  await page.locator("#files").setInputFiles(fixtureFile);
  const interrupted = page.waitForNavigation();
  await page.evaluate(() => {
    let leaving = false;
    void window.store.importFiles(
      [...document.querySelector("#files").files],
      (ws) => {
        const f = Object.values(ws.files)[0];
        if (!leaving && f.indexing === "pending" && f.texts.length) {
          leaving = true;
          location.reload();
          // Stop the indexing loop even if navigation is slower than PDF.js.
          throw new Error('Test interruption at committed checkpoint');
        }
      },
    );
  });
  await interrupted;
  await loadModules(page);
  const partial = await page.evaluate(
    async () =>
      Object.values((await window.store.openWorkspace()).files)[0].texts.length,
  );
  assert(
    partial > 0 && partial < 34,
    "Indexing must be interrupted after a committed page checkpoint",
  );
  await page.evaluate(() => window.store.resumeIndexing(() => {}));
  await page
    .locator("#files")
    .setInputFiles({ ...fixtureFile, name: "renamed.pdf" });
  const single = await page.evaluate(async () => {
    const s = window.store;
    await s.importFiles([...document.querySelector("#files").files], () => {});
    const ws = await s.openWorkspace(),
      p = ws.papers[0],
      hash = p.files[0];
    const anch = {
      hash,
      page: 12,
      quote: "Grounding page 12",
      rects: [[0.1, 0.2, 0.4, 0.05]],
    };
    await Promise.all([
      s.updateWorkspace((d) => {
        d.reading[p.id] = { ...anch, updated: 1 };
      }),
      s.updateWorkspace((d) => {
        d.notes.push({
          id: "sample-note",
          paperId: p.id,
          kind: "highlight",
          source: anch,
          updated: 1,
          body: "saved",
        });
      }),
      s.updateWorkspace((d) => {
        d.projects.push({
          id: "sample-project",
          name: "Review",
          description: "",
          updated: 1,
          paperIds: [p.id],
        });
      }),
    ]);
    await s.updateWorkspace((d) => {
      d.cells.push({
        projectId: "sample-project",
        paperId: p.id,
        column: "Method",
        body: "manual",
        personal: false,
        sources: ["sample-note"],
      });
    });
    return [
      ws.papers.length,
      p.title,
      p.authors,
      ws.files[hash].texts.length,
      ws.files[hash].texts[11],
    ];
  });
  assert.deepEqual(single, [
    1,
    "Index recovery test",
    "Test author",
    34,
    "Grounding page 12",
  ]);
  await ctx.setOffline(true);
  await page.evaluate(() =>
    window.store.updateWorkspace((d) => {
      d.notes[0].body = "offline note";
    }),
  );
  await ctx.setOffline(false);
  await page.reload();
  await loadModules(page);
  assert.equal(
    await page.evaluate(
      async () => (await window.store.openWorkspace()).notes[0].body,
    ),
    "offline note",
  );
  const dl = await download(page);
  await page.locator("#files").setInputFiles(await dl.path());
  const isolation = await page.evaluate(async () => {
    const s = window.store,
      old = (await s.listWorkspaces()).find((l) => l.active).id;
    const ws = await window.backup.restoreBackup(
      document.querySelector("#files").files[0],
    );
    await s.updateWorkspace((d) => {
      d.notes[0].body = "restored copy";
    });
    return [
      (await s.switchWorkspace(old)).notes[0].body,
      ws.cells[0].sources[0],
      (await s.listWorkspaces()).length,
    ];
  });
  assert.deepEqual(isolation, ["offline note", "sample-note", 2]);
  const lateWrite = await page.evaluate(async () => {
    const s = window.store,
      libraries = await s.listWorkspaces();
    const old = libraries.find((l) => l.active).id,
      restored = libraries.find((l) => !l.active).id;
    const writer = s.bindWorkspaceWriter();
    await s.switchWorkspace(restored);
    const stale = await writer((d) => {
      d.reading[d.papers[0].id].page = 21;
    });
    const active = await s.openWorkspace(),
      original = await s.switchWorkspace(old);
    return [
      stale,
      active.reading[active.papers[0].id].page,
      original.reading[original.papers[0].id].page,
    ];
  });
  assert.deepEqual(
    lateWrite,
    [null, 12, 21],
    "Delayed reader save must stay in its originating library",
  );
  const stream = await dl.createReadStream(),
    chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const archive = unzipSync(Buffer.concat(chunks));
  for (const variant of ["missing source", "wrong membership"]) {
    const ws = JSON.parse(Buffer.from(archive["workspace.json"]).toString());
    if (variant === "missing source") ws.cells[0].sources = ["missing"];
    else ws.projects[0].paperIds = [];
    const data = Buffer.from(JSON.stringify(ws));
    const manifest = JSON.parse(
      Buffer.from(archive["manifest.json"]).toString(),
    );
    manifest.workspaceSha256 = createHash("sha256").update(data).digest("hex");
    const invalid = {
      ...archive,
      "workspace.json": data,
      "manifest.json": Buffer.from(JSON.stringify(manifest)),
    };
    await page
      .locator("#files")
      .setInputFiles({
        name: "broken-link.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(zipSync(invalid, { level: 0 })),
      });
    assert.deepEqual(
      await page.evaluate(async () => {
        try {
          await window.backup.restoreBackup(
            document.querySelector("#files").files[0],
          );
          return false;
        } catch {
          return [
            (await window.store.listWorkspaces()).length,
            (await window.store.openWorkspace()).notes[0].body,
          ];
        }
      }),
      [2, "offline note"],
      variant,
    );
  }
  archive[Object.keys(archive).find((name) => name.startsWith("files/"))][3] ^=
    1;
  await page
    .locator("#files")
    .setInputFiles({
      name: "corrupt.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zipSync(archive, { level: 0 })),
    });
  assert.deepEqual(
    await page.evaluate(async () => {
      try {
        await window.backup.restoreBackup(
          document.querySelector("#files").files[0],
        );
        return false;
      } catch {
        return [
          (await window.store.listWorkspaces()).length,
          (await window.store.openWorkspace()).notes[0].body,
        ];
      }
    }),
    [2, "offline note"],
  );
  const quotaContext = await browser.newContext();
  const quotaPage = await harness(quotaContext);
  await quotaPage.locator("#files").setInputFiles(fixtureFile);
  await quotaPage.evaluate(() => window.store.openWorkspace());
  const cdp = await quotaContext.newCDPSession(quotaPage);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1024 });
  const quota = await quotaPage.evaluate(async () => {
    let message = "";
    try {
      message = await window.store.importFiles(
        [...document.querySelector("#files").files],
        () => {},
      );
    } catch (error) {
      message = String(error);
    }
    return {
      message,
      count: (await window.store.openWorkspace()).papers.length,
    };
  });
  assert.equal(
    quota.count,
    0,
    "Limited storage must not publish a partial entry",
  );
  assert.match(quota.message, /空间|quota/i);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin });
  await quotaPage.evaluate(() =>
    window.store.importFiles(
      [...document.querySelector("#files").files],
      () => {},
    ),
  );
  assert.equal(
    await quotaPage.evaluate(
      async () => (await window.store.openWorkspace()).papers.length,
    ),
    1,
  );
  await quotaContext.close();
  console.log(
    JSON.stringify({
      fixture: "passed",
      checkpoint: partial,
      offlineSaved: true,
      quota: "Chromium 1024-byte limit and retry",
      corruptBackupRejected: true,
      isolatedRestore: true,
      lateReaderSaveIsolated: true,
    }),
  );
  await ctx.close();

  // A regular PDF can receive a companion later, without replacing a local edit.
  const companions = await browser.newContext();
  const paired = await harness(companions);
  await paired.locator("#files").setInputFiles(fixtureFile);
  const attached = await paired.evaluate(async () => {
    const { parseCompanions } = await import("/src/companionNotes.ts");
    const s = window.store;
    const pdf = document.querySelector("#files").files[0];
    const note = new File(["# Companion"], "sample.md");
    const { entries } = await parseCompanions([pdf, note]);
    const save = () => s.importFiles([pdf], () => {}, undefined, entries);
    await s.importFiles([pdf], () => {});
    await save();
    const ws = await s.openWorkspace();
    const first = ws.notes[0];
    await s.updateWorkspace(d => { d.notes[0].body = "Edited"; });
    await save();
    const again = await s.openWorkspace();
    return [ws.papers.length, first.paperId === ws.papers[0].id, first.body,
      again.papers.length, again.notes.length, again.notes[0].body];
  });
  assert.deepEqual(attached, [1, true, "# Companion", 1, 1, "Edited"]);

  // Exercise each identifier source independently with publication lookup disabled.
  const abstract = "We study how agents recover from failed actions.";
  async function article(name, mark = "") {
    const doc = await PDFDocument.create();
    doc.setTitle(name);
    const cover = doc.addPage();
    if (mark) cover.drawText(mark, { x: 30, y: 790, size: 10 });
    cover.drawText("Abstract\n" + abstract + "\n1 Introduction", { x: 50, y: 680, size: 12 });
    return { name, mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
  }
  await paired.locator("#files").setInputFiles([
    await article("agent_2603.12345v2.pdf"),
    await article("front.pdf", "arXiv:2603.12345v2 [cs.AI]"),
    await article("study.pdf"),
  ]);
  const metadata = await paired.evaluate(async () => {
    localStorage.setItem("ydt.auto-publication-lookup", "off");
    const { parseCompanions, companionList } = await import("/src/companionNotes.ts");
    const s = window.store, [named, marked, pdf] = document.querySelector("#files").files;
    await s.importFiles([named, marked], () => {});
    const note = new File(["Study note"], "study.md");
    const hash = await s.digest(pdf), noteHash = await s.digest(note);
    async function importPair(id) {
      const csv = "论文文件,笔记文件,论文SHA256,笔记SHA256,arXiv编号\n" +
        [pdf.name, note.name, hash, noteHash, id].join(",");
      const { entries } = await parseCompanions([pdf, note, new File([csv], companionList)]);
      await s.importFiles([pdf], () => {}, undefined, entries);
    }
    await importPair("2604.54321v1");
    const ws = await s.openWorkspace();
    const ids = await Promise.all([named, marked, pdf].map(async f => ws.files[await s.digest(f)].arxiv));
    const get = d => d.papers.find(p => p.files.includes(hash));
    await s.updateWorkspace(d => {
      get(d).abstract = "Manual edit";
      delete d.files[hash].arxiv; // Existing note from an older import without an identifier.
    });
    await importPair("2604.54321v1");
    await importPair("2605.11111");
    const again = await s.openWorkspace();
    return [ids, get(ws).abstract, again.files[hash].arxiv, get(again).abstract, again.notes.length];
  });
  assert.deepEqual(metadata, [["2603.12345", "2603.12345", "2604.54321"], abstract, "2604.54321", "Manual edit", 2]);
  await companions.close();
  console.log("Companion import, metadata extraction and local edit preservation passed");
  if (source) {
    const paths = (await discover(resolve(source))).sort().slice(0, limit);
    assert.equal(paths.length, limit, "Not enough PDFs for requested sample");
    const sizes = await Promise.all(paths.map((path) => stat(path)));
    const real = await browser.newContext({ acceptDownloads: true });
    const importer = await harness(real);
    const start = Date.now();
    await importer.locator("#files").setInputFiles(paths);
    await importer.evaluate(() =>
      window.store.importFiles(
        [...document.querySelector("#files").files],
        () => {},
      ),
    );
    const loaded = Date.now();
    const stats = await importer.evaluate(async () => {
      const ws = await window.store.openWorkspace(),
        files = Object.values(ws.files);
      return {
        papers: ws.papers.length,
        files: files.length,
        pages: files.reduce((a, f) => a + f.pages, 0),
        textPages: files.reduce(
          (a, f) => a + f.texts.filter((t) => t.trim()).length,
          0,
        ),
        ready: files.filter((f) => f.indexing === "ready").length,
        errors: files.filter((f) => f.indexing === "error").length,
        signature: await window.store.digest(new Blob([JSON.stringify(ws)])),
      };
    });
    const unique = await importer.evaluate(async () => {
      const hashes = new Set();
      for (const file of document.querySelector("#files").files)
        hashes.add(await window.store.digest(file));
      return hashes.size;
    });
    assert.equal(stats.papers, unique);
    assert.equal(stats.files, unique);
    assert.equal(stats.ready, unique);
    const startExport = Date.now(),
      exported = await download(importer),
      archivePath = await exported.path();
    const archived = Date.now(),
      archiveBytes = (await stat(archivePath)).size;
    const fresh = await browser.newContext(),
      destination = await harness(fresh);
    await destination.locator("#files").setInputFiles(archivePath);
    const verified = await destination.evaluate(async () => {
      const ws = await window.backup.restoreBackup(
        document.querySelector("#files").files[0],
      );
      for (const hash of Object.keys(ws.files)) {
        if (
          (await window.store.digest(await window.store.getFile(hash))) !== hash
        )
          throw Error("Restored PDF mismatch");
      }
      return window.store.digest(new Blob([JSON.stringify(ws)]));
    });
    assert.equal(verified, stats.signature);
    const { signature: _, ...counts } = stats;
    console.log(
      JSON.stringify({
        sample: paths.length,
        sourceBytes: sizes.reduce((a, f) => a + f.size, 0),
        ...counts,
        duplicates: paths.length - unique,
        allRestoredHashesVerified: true,
        archiveBytes,
        importAndIndexSeconds: (loaded - start) / 1000,
        exportSeconds: (archived - startExport) / 1000,
        restoreAndVerifySeconds: (Date.now() - archived) / 1000,
      }),
    );
    await fresh.close();
    await real.close();
  }
} finally {
  if (browser) await browser.close();
  await server.close();
}

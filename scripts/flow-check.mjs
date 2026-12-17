// Run from the project root: node scripts/flow-check.mjs <read-only Atlas root>
// Requires the CowPilot Markdown and its original analysis files. All writes
// are isolated in a temporary directory and a fresh browser context.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Papa from "papaparse";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { openReader, backToDesk } from "./reader-window-check.mjs";

assert(process.argv[2], "Usage: node scripts/flow-check.mjs <Atlas root>");
const atlas = resolve(process.argv[2]);
const sample = ["CowPilot", "CowCorpus", "Mobile-Aptus"];
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const project = "人工接管与智能体任务恢复";
const dimension = "恢复策略";
const question = "接管结束后，历史记录是否有助于避免重复操作？";

async function catalogRows(name) {
  const text = await readFile(join(atlas, "catalog", name + ".csv"), "utf8");
  return Papa.parse(text, { header: true, skipEmptyLines: true }).data;
}

async function fixture() {
  const papers = (await catalogRows("文献总表")).filter(row => sample.includes(row.简称));
  const ids = new Set(papers.map(row => row.编号));
  const checks = (await catalogRows("PDF校验清单")).filter(row => ids.has(row.编号));
  const questions = (await catalogRows("研究选题")).filter(row =>
    sample.some(name => [row.论文1, row.论文2].some(paper => paper.includes(name))));
  assert.equal(ids.size, sample.length);
  assert.equal(checks.length, sample.length);
  assert(questions.length, "Missing question records for the sample.");
  const virtual = {
    "catalog/文献总表.csv": Papa.unparse(papers),
    "catalog/PDF校验清单.csv": Papa.unparse(checks),
    "catalog/研究选题.csv": Papa.unparse(questions),
    "catalog/osu.json": "[]",
  };
  const paths = [];
  for (const item of checks) {
    const id = item.编号;
    assert(/^\d{3}$/.test(id));
    assert(/^output\/pdf\/[\w-]+\/[^\\/:]+\.pdf$/i.test(item.本地路径));
    paths.push(item.本地路径);
    const direct = "output/direct/" + id + "/";
    const review = "output/readings/" + id + "/";
    for (const path of [direct + "精读.md", direct + "request.json", direct + "result.json",
      review + "result.json", review + "edits.json"]) {
      if (await stat(join(atlas, path)).catch(() => null)) paths.push(path);
    }
  }
  return { paths, virtual, papers };
}

async function importSample(page, origin, { paths, virtual }) {
  await page.route("**/__atlas", route => route.fulfill({
    contentType: "text/html", body: '<input type="file" multiple>',
  }));
  await page.goto(origin + "__atlas");
  await page.locator("input").setInputFiles(paths.map(path => resolve(atlas, path)));
  return page.evaluate(async ({ paths, virtual }) => {
    const files = [...document.querySelector("input").files];
    for (const [path, bytes] of Object.entries(virtual)) {
      paths.push(path);
      files.push(new File([bytes], path.split("/").at(-1)));
    }
    files.forEach((file, i) => Object.defineProperty(file, "webkitRelativePath", {
      value: "Atlas/" + paths[i],
    }));
    const { previewAtlas, importAtlas } = await import("/src/atlas.ts");
    const store = await import("/src/storage.ts");
    const before = await store.currentId();
    const preview = await previewAtlas(files, () => {});
    const id = await importAtlas(preview, () => {});
    if (before === id || id !== await store.currentId()) throw Error("Missing isolated library.");
    return id;
  }, { paths, virtual });
}

async function waitForIndex(page, library) {
  for (let step = 0; step < 240; step++) {
    const status = await page.evaluate(async library => {
      const store = await import("/src/storage.ts");
      if (library !== await store.currentId()) throw Error("Unexpected library change.");
      const ws = await store.openWorkspace();
      return Object.values(ws.files).map(file => [file.indexing, file.texts.length]);
    }, library);
    if (status.every(([state]) => state !== "pending")) {
      assert.equal(status.length, sample.length);
      assert(status.every(([state, count]) => state === "ready" && count > 0));
      return status.map(([, count]) => count);
    }
    await page.waitForTimeout(250);
  }
  throw Error("Full text indexing timed out.");
}

async function verifyChapter(control, chapter) {
  const reader = await openReader(control);
  const params = new URL(reader.url()).hash.slice(1);
  const link = new URLSearchParams(params);
  for (const [param, value] of Object.entries({
    edition: chapter.hash, revision: chapter.revision,
    section: chapter.section, chapter: chapter.chapter,
  })) assert.equal(link.get(param), String(value));
  const heading = reader.locator(".study-body .rd-markdown :is(h1,h2,h3,h4)").nth(chapter.chapter);
  await heading.waitFor();
  assert.equal((await heading.innerText()).trim(), chapter.heading);
  assert(await heading.evaluate(el => {
    const box = el.getBoundingClientRect();
    const panel = el.closest(".study-scroll").getBoundingClientRect();
    return box.top >= panel.top - 1 && box.bottom <= panel.bottom;
  }), "Reading link did not scroll to the selected chapter.");
  await backToDesk(reader);
}

async function checkHighlight(reader, number) {
  await reader.locator('.pdfViewer .page[data-page-number="' + number + '"] .rd-mark.selected')
    .first().waitFor();
  assert.equal(await reader.getByLabel("当前页码").inputValue(), String(number));
}

async function readAndCite(card, chapter) {
  const reader = await openReader(button(card, "论文研读"));
  await reader.getByRole("heading", { name: "论文摘要" }).waitFor();
  await reader.getByRole("heading", { name: /GUI Atlas 手册/ }).waitFor();
  const abstractChars = (await reader.locator(".study-abstract p").first().innerText()).length;
  assert(abstractChars > 160);
  await button(reader, "论文解析").click();
  const links = reader.locator(".study-pane .md-cite");
  await links.first().waitFor();
  const citations = await links.count();
  assert(citations > 0);
  const link = links.filter({ hasText: "第 " + chapter.page + " 页" })
    .and(reader.locator('[title]:not([title="在原文中查看"])')).first();
  const quote = await link.getAttribute("title");
  assert(quote?.trim());
  await link.click();
  await checkHighlight(reader, chapter.page);
  await button(reader, "引用到笔记").click();
  await reader.getByLabel("笔记正文", { exact: true }).fill("测试批注 · 核对实验条件和指标分母。");
  await reader.getByText("已保存到本机").waitFor();
  await backToDesk(reader);
  console.log("Reading", { abstractChars, citations, page: chapter.page, quoteChars: quote.length });
  return quote;
}

async function buildMatrix(page, first, second, chapter) {
  await button(page, "新建项目").click();
  await page.getByRole("textbox", { name: "项目名称", exact: true }).fill(project);
  await button(page, "创建项目").click();
  await button(page, "添加论文").click();
  const choices = page.getByRole("dialog").getByRole("checkbox");
  await choices.first().waitFor();
  assert.equal(await choices.count(), sample.length);
  for (const box of await choices.all()) await box.check();
  await page.getByRole("button", { name: /添加所选论文/ }).click();
  await page.getByRole("tab", { name: "文献矩阵" }).click();
  await page.getByLabel("比较维度", { exact: true }).fill(dimension);
  await button(page, "添加维度").click();
  await button(page, first + " / " + dimension).click();
  const editor = page.locator(".coll-matrix-edit");
  const body = editor.getByRole("textbox", { name: "矩阵内容" });
  const selector = editor.getByRole("combobox", { name: /关联研读章节/ });
  const option = selector.locator("option").filter({ hasText: chapter.heading }).first();
  await selector.selectOption({ value: await option.getAttribute("value") });
  assert((await body.inputValue()).includes(chapter.heading));
  // A reading manuscript alone cannot substantiate an original-source claim.
  assert(await button(editor, "保存单元格").isDisabled());
  await body.fill("测试记录 · 核对人工干预与自主完成的比较条件。");
  await button(editor, "选择来源").click();
  await editor.locator(".coll-list-scroll").getByRole("checkbox").first().check();
  await button(editor, "保存单元格").click();
  await page.locator(".coll-cell.active").getByText(/原文依据 · 1 处来源 · 已关联研读稿/).waitFor();
  await verifyChapter(editor.getByRole("button", { name: /研读稿 · 论文解析/ }), chapter);
  const pdf = await openReader(editor.locator(".coll-sources button").first());
  await checkHighlight(pdf, chapter.page);
  await backToDesk(pdf);
  await button(page, second + " / " + dimension).click();
  await body.fill("测试判断 · 比较用户轨迹及接管时机。");
  await editor.getByRole("checkbox", { name: "标为个人判断", exact: true }).check();
  await button(editor, "保存单元格").click();
  await page.locator(".coll-cell.active").getByText("个人判断 · 0 处来源").waitFor();
}

async function researchNotes(card, chapter) {
  const reader = await openReader(button(card, "论文研读"));
  await button(reader, "选题与笔记").click();
  const notes = reader.locator(".rq");
  await button(notes, "由此创建研究问题").click();
  const fields = {
    研究问题: question,
    核心假设: "最近一步操作可能足以恢复任务。",
    最小实验: "固定页面，对比不提供历史、只提供上一步及提供完整历史。",
    强基线: "仅提供当前页面与目标。",
    评价指标: "接管后首步有效率和五步内成功率。",
    资源需求: "离线任务回放。",
    潜在风险: "任务难度不均。",
    停止条件: "若两种历史策略均无收益，复查任务设计。",
  };
  for (const [name, value] of Object.entries(fields))
    await notes.getByLabel(name, { exact: true }).fill(value);
  assert((await notes.getByRole("textbox", { name: /研究动机/ }).inputValue()).trim());
  for (const [index, count] of [sample.length, 1, 1].entries()) {
    const choices = notes.locator("details").nth(index).getByRole("checkbox");
    await choices.first().waitFor();
    assert.equal(await choices.count(), count);
    for (const box of await choices.all()) if (await box.isEnabled()) await box.check();
  }
  await button(notes, "保存研究问题").click();
  const summary = notes.locator("summary").filter({ hasText: question });
  await summary.waitFor();
  await button(notes, "写笔记").click();
  await notes.getByLabel("Markdown 笔记").fill("**复核提醒**　区分过程和终点指标。");
  await notes.getByLabel("关联研读章节").selectOption({ label: chapter.heading });
  await button(notes, "插入章节出处").click();
  await notes.getByLabel("关联项目").selectOption({ label: project });
  await button(notes, "预览").click();
  await notes.getByText("复核提醒", { exact: true }).waitFor();
  await button(notes, "保存笔记").click();
  await notes.locator("summary").filter({ hasText: "复核提醒" }).waitFor();
  await reader.reload();
  await button(reader, "选题与笔记").click();
  await summary.click();
  await notes.getByText(fields.最小实验, { exact: true }).waitFor();
  await notes.locator(".rq-source").first().click();
  await checkHighlight(reader, chapter.page);
  await backToDesk(reader);
}

async function storedResults(page, chapter, quote) {
  const result = await page.evaluate(async ({ chapter, quote, dimension }) => {
    const ws = await (await import("/src/storage.ts")).openWorkspace();
    const card = ws.research[0];
    const src = ws.notes.find(note => note.id === card.sourceIds[0]);
    const project = ws.projects[0];
    const linked = ws.cells.find(c => c.reading);
    return {
      projectPapers: project.paperIds.length,
      dimensions: project.columns.length,
      cells: ws.cells.length,
      questions: ws.research.length,
      questionPapers: card.paperIds.length,
      questionProjects: card.projectIds.length,
      sources: card.sourceIds.length,
      notes: ws.notes.length,
      verified: Boolean(project.columns.includes(dimension) &&
        card.projectIds.includes(project.id) && project.paperIds.every(id => card.paperIds.includes(id)) &&
        src.source.page === chapter.page && src.source.hash === chapter.hash && src.source.quote === quote &&
        linked.sources.includes(src.id) && linked.reading.revision === chapter.revision &&
        linked.reading.chapter === chapter.chapter && linked.reading.hash === chapter.hash &&
        ws.notes.some(note => note.projectId === project.id && note.body.includes(chapter.heading))),
    };
  }, { chapter, quote, dimension });
  assert.deepEqual(result, {
    projectPapers: sample.length, dimensions: 1, cells: 2, questions: 1,
    questionPapers: sample.length, questionProjects: 1, sources: 1, notes: 2, verified: true,
  });
  return result;
}

const data = await fixture();
const title = name => data.papers.find(p => p.简称 === name).题名;
const temp = await mkdtemp(join(tmpdir(), "rd-flow-"));
process.env.YDT_PDF_ROOT = join(temp, "pdf");
let server, browser;
try {
  const modules = resolve(dirname(fileURLToPath(import.meta.resolve("vite/package.json"))), "..");
  server = await createServer({
    logLevel: "error", cacheDir: join(temp, "vite"),
    server: {
      host: "127.0.0.1", port: 0, watch: null, hmr: false,
      fs: { allow: [process.cwd(), modules, join(temp, "vite")] },
    },
  });
  await server.listen();
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.env.YDT_BROWSER || "msedge" });
  const context = await browser.newContext({
    viewport: { width: 1512, height: 982 }, serviceWorkers: "block",
  });
  context.setDefaultTimeout(15000);
  const errors = [];
  let denied = 0;
  context.on("page", tab => tab.on("pageerror", error => errors.push(error.name)));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(origin).origin ||
      (url.pathname.startsWith("/api/") && !/^\/api\/(readings|local-pdfs)\//.test(url.pathname))) {
      denied++;
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  const nav = name => button(page.getByRole("navigation", { name: "工作空间" }), name).click();
  const library = await importSample(page, origin, data);
  await page.goto(origin);
  await nav("文献库");
  const cards = page.locator(".paper-card");
  await cards.first().waitFor();
  const pages = await waitForIndex(page, library);
  assert.equal(await cards.count(), sample.length);
  const chapter = await page.evaluate(async title => {
    const ws = await (await import("/src/storage.ts")).openWorkspace();
    const { readingChapters } = await import("/src/search.ts");
    const paper = ws.papers.find(p => p.title === title);
    for (const part of readingChapters(paper)) {
      if (part.section !== "analysis" || !part.heading.includes("实验")) continue;
      const refs = [...part.snippet.matchAll(/\]\(#page=(\d+) "[^"]+"\)/g)];
      if (refs.length) {
        const { hash, revision, section, heading, chapter } = part;
        return { hash, revision, section, heading, chapter, page: Number(refs.at(-1)[1]) };
      }
    }
    throw Error("Expected a cited experiment section in the CowPilot reading.");
  }, title(sample[0]));
  const query = page.getByPlaceholder("搜索标题、作者、总结或正文");
  const card = page.getByRole("article", { name: title(sample[0]), exact: true });
  await query.fill("接管");
  await card.locator(".rag-reading-hit").first().waitFor();
  console.log("Atlas", { indexedPages: pages, keywordMatches: await cards.count() });
  await query.fill(chapter.heading);
  const result = card.locator(".rag-reading-hit").filter({ hasText: chapter.heading }).first();
  await verifyChapter(result, chapter);
  await query.fill(sample[0]);
  const quote = await readAndCite(card, chapter);
  await nav("项目");
  await buildMatrix(page, title(sample[0]), title(sample[1]), chapter);
  await nav("文献库");
  await researchNotes(card, chapter);
  const records = await storedResults(page, chapter, quote);
  assert.deepEqual(errors, []);
  assert.equal(denied, 0);
  console.log("PASS: research flow", records);
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await server?.close();
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

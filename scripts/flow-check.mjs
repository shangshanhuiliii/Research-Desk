// Run from the project root: node scripts/flow-check.mjs <read-only Atlas root>
// Requires the CowPilot Markdown and its original analysis files. All writes
// are isolated in a temporary directory and a fresh browser context.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Papa from "papaparse";
import { PDFDocument } from "pdf-lib";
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
    "catalog/osu.json": await readFile(join(atlas,"catalog","osu.json"),"utf8"),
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

// Open the real draft drawer without invoking model discovery, retrieval or generation.
async function checkAssistant(page, control, hash, location, selected = "") {
  await control.click();
  const panel = page.locator(".ai-drawer");
  await panel.waitFor();
  const context = await panel.locator(".ai-context pre").textContent();
  assert(context.startsWith("PDF 版本 · " + hash + "\n"));
  assert(context.includes(location));
  if (selected) {
    assert(context.includes("选中内容\n" + selected));
    assert((await panel.getByLabel("提问", { exact: true }).inputValue()).trim());
  }
  await button(panel,"关闭 AI 助手").click();
  await panel.waitFor({ state:"detached" });
}

async function selectText(block, pdf = false) {
  return block.evaluate((el, pdf) => {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
    const quote = selection.toString().trim();
    if (pdf) {
      el.dispatchEvent(new PointerEvent("pointerup", {bubbles:true}));
      return globalThis.pdfjsLib.normalizeUnicode(quote).trim();
    }
    return quote;
  }, pdf);
}

async function readAndCite(card, chapter) {
  const reader = await openReader(button(card, "论文研读"));
  await reader.getByRole("heading", { name: "论文摘要" }).waitFor();
  await reader.getByRole("heading", { name: /GUI Atlas 手册/ }).waitFor();
  const abstractChars = (await reader.locator(".study-abstract p").first().innerText()).length;
  assert(abstractChars > 160);
  const selected = await selectText(reader.locator(".study-abstract p").first());
  assert(selected.length > 0);
  await checkAssistant(reader, button(reader, "研读稿问 AI"), chapter.hash, "论文概览", selected.slice(0,80));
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
  await checkAssistant(reader, button(reader, "PDF 问 AI"), chapter.hash, "第 " + chapter.page + " 页");
  const line = reader.locator('.pdfViewer .page[data-page-number="' + chapter.page + '"] .textLayer span')
    .filter({hasText:/[A-Za-z]{4}/}).first();
  await line.waitFor();
  const excerpt = await selectText(line, true);
  assert(excerpt.length > 0);
  await checkAssistant(reader, button(reader.locator(".rd-selection"), "问 AI"),
    chapter.hash, "第 " + chapter.page + " 页", excerpt);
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

// Add a synthetic second edition to the generated test article only. Its
// figure, translation, author text and assistant scope must all follow the hash.
async function checkEditions(page, nav, paper) {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("A different test edition");
  const [main, other] = await page.evaluate(async bytes => {
    const storage = await import("/src/storage.ts");
    const { diskPaperId, writeLocalPdf } = await import("/src/localFiles.ts");
    const { readReading, writeReading, saveFigure } = await import("/src/readingFiles.ts");
    const library = await storage.currentId();
    const article = (await storage.readLibrary(library)).papers.find(p => p.title === "Regular upload");
    const file = new File([new Uint8Array(bytes)], "other.pdf", { type:"application/pdf" });
    const hash = await storage.digest(file);
    await storage.verifyAndStoreFile(library, hash, file);
    await writeLocalPdf(library, await diskPaperId(article.id), hash, file.name, file);
    const args = [library, article.id, hash];
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 8;
    await saveFigure(...args, "example.png", await new Promise(resolve => canvas.toBlob(resolve)));
    const docs = await writeReading(...args, {
      ...await readReading(...args),
      abstract: "## 作者摘要\n\nSynthetic original.\n\n## 摘要中译 · AI 翻译\n\n合成中文摘要。",
      overview: "第二版概览。",
      analysis: "## 版次核对\n\n![实验图](figures/example.png)\n\n[第一处证据](#page=1)",
    });
    await storage.modifyLibrary(library, draft => {
      draft.files[hash] = { hash, name:file.name, pages:1, texts:["A different test edition"], indexing:"ready" };
      const item = draft.papers.find(p => p.id === article.id);
      item.files.push(hash);
      (item.readings ??= {})[hash] = docs;
    });
    return [article.files[0], hash];
  }, Array.from(await doc.save()));
  await page.reload();
  await nav("Atlas");
  await paper.getByLabel("Atlas 附件版本").selectOption(other);
  await paper.getByText("合成中文摘要。",{exact:true}).waitFor();
  assert.equal(await paper.getByText("Synthetic original.",{exact:true}).isVisible(), false);
  await paper.getByText("作者摘要 · 原文",{exact:true}).click();
  await paper.getByText("Synthetic original.",{exact:true}).waitFor();
  await checkAssistant(page, button(paper, "问 AI"), other, "论文概览");
  await button(paper, "论文解析").click();
  await paper.getByTitle("查看原图").click();
  const image = paper.locator(".md-lightbox[open] img");
  assert.equal(await image.evaluate(async el => { await el.decode(); return el.naturalWidth; }),8);
  await button(paper,"关闭原图").click();
  const reader = await openReader(button(paper,"论文研读"));
  await reader.getByText("合成中文摘要。", {exact:true}).waitFor();
  await button(reader, "研读稿问 AI").click();
  await reader.locator(".ai-drawer").waitFor();
  await reader.getByLabel("选择附件版本").selectOption(main);
  await reader.locator(".ai-drawer").waitFor({state:"detached"});
  await reader.getByText("合成中文摘要。", {exact:true}).waitFor({state:"detached"});
  await checkAssistant(reader,button(reader,"研读稿问 AI"),main,"论文概览");
  await backToDesk(reader);
  await paper.getByLabel("Atlas 附件版本").selectOption(main);
  assert.equal(await paper.getByText("合成中文摘要。",{exact:true}).count(),0);
  console.log("Translated abstract, figure and assistant contexts follow the chosen PDF edition");
}

async function checkLiveAtlas(page, nav, chapter) {
  const desk=page.locator(".ga-desk"), paper=desk.locator(".ga-paper");
  const menu=async name=>desk.getByRole("button",{name,exact:true}).first().click();
  const search=desk.getByLabel("搜索 Atlas 文献",{exact:true});
  const cards=desk.locator(".ga-card");
  await nav("Atlas");
  await desk.waitFor();
  await search.waitFor();
  await cards.first().waitFor();
  assert.equal(await cards.count(),3);
  await desk.locator(".ga-topics button[title]").first().click();
  await desk.locator(".ga-topics button:visible").first().click();
  await search.fill("#062");
  await paper.locator("h2").filter({hasText:"CowPilot"}).waitFor();
  assert.equal(await cards.count(),1);
  await paper.getByText("创新点",{exact:true}).waitFor();
  await button(paper,"收藏论文").click();
  await button(paper,"取消收藏").waitFor();
  await button(paper,"加入对比").click();
  await button(paper,"已加入对比").waitFor();
  assert.deepEqual(await paper.locator(".ga-paper-tabs button").allTextContents(),
    ["论文概览", "论文解析", "选题与笔记"]);
  await paper.getByText("作者摘要 · 原文", {exact:true}).click();
  assert((await paper.locator(".ga-paper-abstract[open] p").first().innerText()).length > 160);
  const selected = await selectText(paper.locator(".ga-paper-section")
    .filter({hasText:"创新点"}).first().locator(":scope > div"));
  assert(selected.length > 0);
  await checkAssistant(page, button(paper, "问 AI"), chapter.hash, "创新点", selected.slice(0,80));
  await button(paper,"论文解析").click();
  await button(paper,"实验与证据 ↓").click();
  await paper.locator(".ga-paper-evidence").getByText("结果与证据",{exact:true}).waitFor();
  await button(paper,"选题与笔记").click();
  await paper.getByText("研究启发 · 待验证",{exact:true}).waitFor();
  await button(paper,"论文解析").click();
  await button(paper,"双模型复核").click();
  await paper.getByRole("heading", {name:"GUI Atlas 双模型复核", exact:true}).waitFor();
  await button(paper,"PDF 直读").click();
  await paper.locator(".rd-markdown .md-cite").first().waitFor();
  await search.fill("");
  await cards.filter({hasText:"CowCorpus"}).first().locator(".ga-entry").click();
  await paper.locator("h2").filter({hasText:"CowCorpus"}).waitFor();
  await button(paper,"加入对比").click();
  await button(paper,"已加入对比").waitFor();
  await desk.getByRole("button",{name:/文献对比/}).first().click();
  const compare=page.locator(".ga-compare");
  await compare.waitFor();
  assert.equal(await compare.locator("thead th").count(),3);
  assert.match(await compare.innerText(), /CowPilot/);
  assert.match(await compare.innerText(), /CowCorpus/);
  await button(compare,"继续浏览").click();
  await menu("选题灵感");
  await desk.getByLabel("搜索研究问题").fill("CowPilot");
  await page.locator(".ga-ideas-question").first().waitFor();
  const heading=page.locator(".ga-ideas-heading").first();
  if(await heading.getAttribute("aria-expanded")!=="true") await heading.click();
  await desk.locator(".ga-ideas-body").first().waitFor();
  await menu("扩展索引");
  await desk.getByLabel("检索扩展题录").fill("GUI");
  await desk.locator(".ga-ideas-grid article").first().waitFor();
  await menu("主题图谱");
  await desk.locator(".ga-graph").waitFor();
  const matrix=desk.locator(".ga-graph-matrix");
  await matrix.locator("td button").first().click();
  await desk.getByText(/匹配文献/).first().waitFor();
  await desk.locator(".ga-graph-papers button").first().click();
  await search.waitFor();
  console.log("3 papers, bookmark and compare, reading, ideas, index, graph drilldown passed");
  const fresh=await PDFDocument.create();
  fresh.setTitle("Newly added GUI study"); fresh.addPage().drawText("A new GUI paper");
  const [chooser]=await Promise.all([page.waitForEvent("filechooser"),button(desk,"添加论文").click()]);
  await chooser.setFiles({name:"new-paper.pdf",mimeType:"application/pdf",buffer:Buffer.from(await fresh.save())});
  await paper.locator("h2").filter({hasText:"Newly added GUI study"}).waitFor();
  await button(paper,"编辑分类与标签").click();
  await page.getByLabel("主分类",{exact:true}).filter({visible:true}).fill("New topic");
  await page.getByLabel("添加标签",{exact:true}).filter({visible:true}).fill("GUI,Web");
  await button(page,"保存整理").click();
  await desk.getByTitle("New topic",{exact:true}).first().waitFor();
  await menu("主题图谱");
  await desk.getByLabel("研究主题",{exact:true}).selectOption({value:"New topic"});
  await desk.locator(".ga-graph-papers button").filter({hasText:"Newly added GUI study"}).click();
  await button(desk,"待整理 · 去收集箱").click();
  await page.getByText("1 篇文献待整理",{exact:true}).waitFor();
  await page.getByLabel("全选",{exact:true}).check();
  await button(page,"批量入库（1）").click();
  await nav("Atlas");
  await search.fill("Newly added GUI study");
  await cards.first().waitFor();
  assert.equal(await cards.count(),1);
  await paper.locator("h2").filter({hasText:"Newly added GUI study"}).waitFor();
  await search.fill("");
  await desk.locator(".ga-menu summary").click();
  const [pick] = await Promise.all([page.waitForEvent("filechooser"),button(desk,"合并原版收藏和笔记 JSON").click()]);
  const legacy = {saved:[62],notes:{"062":"Test legacy Atlas note"},compare:[62]};
  await pick.setFiles({name:"legacy.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(legacy))});
  await search.fill("legacy Atlas note");
  await cards.first().waitFor();
  assert.equal(await cards.count(),1);
  await page.reload();
  await nav("Atlas");
  await search.fill("#062");
  await button(paper,"取消收藏").waitFor();
  await button(paper,"已加入对比").waitFor();
  await page.setViewportSize({width:390,height:840});
  await cards.first().locator(".ga-entry").click();
  await paper.getByText("创新点",{exact:true}).waitFor();
  await button(desk,"返回列表").click();
  await button(desk,"选择主题").click();
  await desk.locator(".ga-topics button[title]").first().click();
  await search.waitFor();
  await menu("主题图谱");
  await desk.locator(".ga-graph").waitFor();
  await page.setViewportSize({width:1512,height:982});
  const library = desk.getByLabel("Atlas 当前文献库");
  const original = await library.inputValue();
  const other = await library.locator("option").evaluateAll((options,id)=>options.find(o=>o.value!==id).value, original);
  await library.selectOption(other);
  await desk.getByText(/当前库还没有论文/).waitFor();
  assert.equal(await cards.count(),0);
  await button(page,"导入 PDF").click();
  const [upload] = await Promise.all([page.waitForEvent("filechooser"),button(page,"选择 PDF").click()]);
  fresh.setTitle("Regular upload");
  await upload.setFiles({name:"regular.pdf",mimeType:"application/pdf",buffer:Buffer.from(await fresh.save())});
  await page.getByText(/已导入 1 篇/).first().waitFor();
  await nav("Atlas");
  await paper.locator("h2").filter({hasText:"Regular upload"}).waitFor();
  assert.equal(await cards.count(),1);
  await checkEditions(page, nav, paper);
  await library.selectOption(original);
  await cards.nth(3).waitFor();
  assert.equal(await cards.count(),4);
  await search.fill("#062");
  await button(paper,"取消收藏").waitFor();
  console.log("Live PDF, new graph topic, admission, legacy notes, persistence, mobile drilldown and library isolation passed");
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
  await checkLiveAtlas(page, nav, chapter);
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

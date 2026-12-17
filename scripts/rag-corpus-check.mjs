import { openReader, backToDesk } from "./reader-window-check.mjs";
// Run with a separate browser profile against the user's read-only PDF directory.
// The target papers and questions were selected from their abstracts before ranking.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { PDFDocument } from "pdf-lib";

const exam = [
  ["GUIOdyssey_", "有哪些手机操作数据记录了用户跨多个应用完成一次任务的全过程？"],
  ["UI-Voyager ", "长程操作只有稀疏奖励，怎样找出一条失败轨迹中真正影响结果的关键分叉？"],
  ["NIPS-2017", "机器翻译能否完全舍弃循环和卷积，只靠注意力机制实现序列转换？"],
  ["ReAct ", "语言模型如何在推理步骤与外部行动之间交替，根据观察结果更新计划？"],
  ["AndroidWorld ", "有没有动态生成安卓任务参数，并通过程序检查手机状态来判定成功的评测环境？"],
  ["AMEX ", "哪个移动端数据集给高清界面截图提供了多个层次的标注，包括元素的功能？"],
  ["Android in the Wild ", "想找跨不同手机型号、多个安卓版本的大规模真实人工操作演示数据。"],
  ["LearnAct Few", "在没见过的手机应用上，智能体能否通过少数用户操作示范学会新任务？"],
  ["META-GUI_", "如何通过多轮对话直接操作手机图形界面来完成任务，减少对专用后端接口的依赖？"],
  ["World of Bits ", "有没有用键盘鼠标完成开放网页任务、并为强化学习提供可重复奖励的平台？"],
];
const distractors = ["SeeClick ", "OSWORLD ", "Mobile-Bench-v2_", "AndroidLab ", "UI-Vision "];
const directory = process.argv[2];
assert(directory, "Pass the real PDF directory");
const names = await readdir(directory);
const documents = [...exam.map(([prefix]) => prefix), ...distractors].map((prefix) => {
  const name = names.find((n) => n.startsWith(prefix) && n.endsWith(".pdf"));
  assert(name, "Missing evaluation paper: " + prefix);
  return path.join(directory, name);
});
const server = await createServer({logLevel:"error", server:{host:"127.0.0.1",port:0,hmr:false,watch:null}});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({channel:"msedge", headless:true});
  const page = await browser.newPage({ viewport:{width:1440,height:900} });
  const outside = new Set();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  page.context().on("request", (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) outside.add(r.url()); });
  const errors = [];
  page.context().on("weberror", (e) => errors.push(e.error().message));
  await page.goto(origin);
  await page.waitForFunction(() => document.querySelector(".import-btn")?.disabled === false);
  const input = page.locator("input[type=file][multiple]:not([webkitdirectory])");
  await input.setInputFiles(documents);
  await page.getByText(/已导入 15 篇/).waitFor({timeout:300000});
  // Two versions contain the same sentence twice at different coordinates.
  for (const version of [1,2]) {
    const pdf = await PDFDocument.create();
    pdf.setTitle("Repeated citation version " + version);
    const sheet = pdf.addPage();
    sheet.drawText("Version " + version, {x:60,y:720});
    for (const y of [600,200 + version * 20]) sheet.drawText("Repeated evidence target.", {x:60,y});
    await input.setInputFiles({name:"anchor-v" + version + ".pdf", mimeType:"application/pdf",buffer:Buffer.from(await pdf.save())});
    await page.getByText(/已导入 1 篇/).waitFor();
    await page.waitForFunction(() => document.querySelector(".import-btn")?.disabled === false);
  }
  const targets = await page.evaluate(async () => {
    const {updateWorkspace} = await import("/src/storage.ts");
    const ws = await updateWorkspace(w => {
      w.papers.forEach(p => { p.inbox = false; });
      const first = w.papers.find(p => p.title === "Repeated citation version 1");
      const second = w.papers.find(p => p.title === "Repeated citation version 2");
      first.files.push(second.files[0]);
      first.inbox = true; // Exclude the version fixtures from the real retrieval corpus.
      w.papers = w.papers.filter(p => p !== second);
      for (const [i,hash] of first.files.entries()) {
        const quote = "Repeated evidence target.", raw = w.files[hash].texts[0];
        const offset = raw.lastIndexOf(quote);
        if (offset === raw.indexOf(quote)) throw Error("Invalid repeated fixture");
        w.notes.push({id:crypto.randomUUID(), paperId:first.id, kind:"note",body:"Anchor version " + (i+1),
          source:{hash,page:1,quote,offset,prefix:raw.slice(0,offset)},updated:Date.now()+i});
      }
    });
    return ws.papers.map(p => ({title:p.title, name:ws.files[p.files[0]].name}));
  });
  await page.reload();
  const nav = page.getByRole("navigation", {name:"工作空间"});
  await nav.getByRole("button",{name:"文献库",exact:true}).click();
  const cardTitles = () => page.locator(".paper-card .card-title").allTextContents();
  assert.equal((await cardTitles()).length, documents.length);
  const goldTitle = (prefix) => targets.find(t => t.name.startsWith(prefix)).title;
  const ranks = [];
  for (const [prefix,q] of exam) {
    await page.getByLabel("搜索文献",{exact:true}).fill(q);
    ranks.push({paper:prefix, keyword:(await cardTitles()).indexOf(goldTitle(prefix))+1});
  }
  await page.getByRole("button",{name:"按想法找论文"}).click();
  const status = page.locator(".rag-search-status");
  async function search(q) {
    await page.getByRole("textbox",{name:"研究想法"}).fill(q);
    await page.getByRole("button",{name:"查找论文",exact:true}).click();
    await page.waitForFunction(q => {
      const bar = document.querySelector(".rag-search-status");
      return bar?.dataset.query === q && bar.getAttribute("aria-busy") === "false";
    },q,{timeout:3600000});
  }
  for (const [i,[prefix,q]] of exam.entries()) {
    await search(q);
    ranks[i].idea = (await cardTitles()).indexOf(goldTitle(prefix))+1;
  }
  const model = await page.getByLabel("本机语义检索模型").inputValue({timeout:1000}).catch(()=>"");
  const count = key => ranks.filter(r=>r[key] > 0 && r[key] <= 5).length;
  const lastStatus = await status.innerText();
  console.log(JSON.stringify({realPapers:documents.length,model,keywordTop5:count("keyword"),ideaTop5:count("idea"),ranks,status:lastStatus}));

  // Follow actual RAG card excerpts and check the highlighted text layer starts
  // at the same glyph as the saved immutable page offset, including double columns.
  await search("task evaluation dataset");
  const anchors = await page.locator(".paper-card .hit[data-offset]").evaluateAll(nodes =>
    nodes.map(n => ({hash:n.dataset.attachment, page:+n.dataset.page,offset:+n.dataset.offset,
      title:n.closest(".paper-card").querySelector(".card-title").textContent,quote:n.querySelector(".rag-snippet").textContent})).slice(0,18));
  assert.equal(anchors.length,18);
  for (const a of anchors) {
    const button = page.locator(`.paper-card .hit[data-attachment="${a.hash}"][data-page="${a.page}"][data-offset="${a.offset}"]`);
    await button.scrollIntoViewIfNeeded();
    await button.evaluate(el => el.addEventListener("click", () => {
      window.scrollAtCitation = document.querySelector(".content").scrollTop;
    }, {capture:true,once:true}));
    const reader = await openReader(button);
    const sheet = reader.locator(`.pdfViewer .page:has(.textLayer:not([hidden]) .endOfContent)[data-page-number="${a.page}"]`);
    await sheet.locator('[data-mark="search-hit"]').first().waitFor();
    const correct = await sheet.evaluate(async (el, a) => {
      const {openWorkspace} = await import("/src/storage.ts");
      const w = await openWorkspace(), raw = w.files[a.hash].texts[a.page-1];
      if (document.querySelector(".rd-title strong").textContent !== a.title || raw.slice(a.offset,a.offset+a.quote.length) !== a.quote) return false;
      const units = s => globalThis.pdfjsLib.normalizeUnicode(s).replace(/\s/g,"").length;
      let remaining = units(raw.slice(0, a.offset));
      for (const span of el.querySelectorAll(".textLayer span")) {
        const node = span.firstChild;
        if (!(node instanceof Text)) continue;
        let next = 0;
        for (const glyphText of node.data) {
          const i = next;
          next += glyphText.length;
          const count = units(glyphText);
          if (remaining >= count) { remaining -= count; continue; }
          const r = document.createRange(); r.setStart(node,i); r.setEnd(node,next);
          const glyph = r.getBoundingClientRect();
          return [...el.querySelectorAll('[data-mark="search-hit"]')].some(m => {
            const b=m.getBoundingClientRect(); const x=(glyph.left+glyph.right)/2, y=(glyph.top+glyph.bottom)/2;
            return x >= b.left-1 && x <= b.right+1 && y >= b.top-1 && y<=b.bottom+1;
          });
        }
      }
      return false;
    },a);
    assert(correct, a.title + " page " + a.page + " offset " + a.offset);
    await backToDesk(reader);
    const scroll = await page.locator(".content").evaluate(el => [el.scrollTop, window.scrollAtCitation]);
    assert(Math.abs(scroll[0]-scroll[1]) <= 2, "Lost result scroll position " + scroll.join("/"));
  }
  await nav.getByRole("button",{name:"笔记",exact:true}).click();
  for (const version of [1,2]) {
    await page.locator(".coll-note-item:visible").filter({hasText:"Anchor version " + version}).click();
    const reader = await openReader(page.locator(".coll-excerpt:visible .coll-source"));
    await reader.locator('[data-mark="search-hit"]').first().waitFor();
    const sel = reader.locator(".rd-header select option:checked");
    assert.equal(await sel.textContent(),"anchor-v"+version+".pdf");
    const y = await reader.locator('[data-mark="search-hit"]').first().evaluate(e=>parseFloat(e.style.top));
    assert(y>55, "Expected second occurrence toward page bottom");
    await backToDesk(reader);
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual([...outside],[]);
  console.log("Verified 18 real PDF passages and two same-page duplicate anchors across versions; no external browser requests.");
  if(process.argv.includes("--require-semantic")) {
    assert(model && lastStatus.includes("本机语义与关键词检索"), "Semantic index incomplete");
    assert(count("idea") >= 8, "Semantic top-five target missed");
  }
} finally {
  await browser?.close();
  await server.close();
}

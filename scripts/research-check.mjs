import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const harness = `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import ResearchNotes from "/src/ResearchNotes.tsx";
import { validateResearch } from "/src/researchTypes.ts";
import "/src/base.css";
import "/src/reader.css";
import "/src/Study.css";
const papers = [1,2].map(i=>({id:String(i),title:"Paper "+i,files:[String(i).repeat(64)],tags:["test"],atlas:{编号:"00"+i}}));
const notes = papers.map(p=>({id:"mark"+p.id,kind:"highlight",body:"Source "+p.id,paperId:p.id,source:{hash:p.files[0],page:1}}));
const questions = [{编号:"A1",具体切口:"对照",研究问题:"哪个条件有效？",论文1:"#001 A",论文2:"#002 B",首个对照:"测试最小样例",主指标与分母:"达标任务数 / 总数",何时改判:"没有变化",待分辨的因素:"交叉因素",证据1:"证据一",证据2:"证据二",PDF页序1:"1",PDF页序2:"1",起步方式:"模拟",实验场景:"测试"}];
function Test() {
  const [ws, update] = useState({papers,notes,projects:[{id:"p",name:"测试项目"}],atlas:{questions}});
  const change = async f=>{
    const next = structuredClone(ws);
    f(next);
    if(!validateResearch(next))throw Error("invalid");
    window.saved = next;
    update(next);
  };
  return <div className="rd"><section className="study-scroll"><div className="study-body">
    <ResearchNotes ws={ws} paper={papers[0]} libraryId="temp" hash={papers[0].files[0]}
      analysis={location.hash==="#questions" ?
        "### 潜在研究机会\\n1. **一次调整有效吗？** 第一项。\\n2. **第二项能复现吗？** 第二项 [第 2–3 页](#page=2)\\n### 分类建议\\n主类：测试" :
        location.hash==="#detailed" ?
        "### 研究机会\\n#### 如何验证？\\n**最小实验：先回放。** 使用两组。\\n**强基线**：同一批样本\\n\\n**停止条件：** 差异消失。\\n### 分类建议\\n主类：测试" :
        "## 研究机会\\n比较恢复能力。"} change={change} notify={()=>{}} onCite={n=>window.cited=n}/>
  </div></section></div>;
}
createRoot(document.querySelector("main")).render(<Test/>);`;

const cacheDir = await mkdtemp(join(tmpdir(),"ydt-research-test-"));
const server = await createServer({
  configFile:false, cacheDir, logLevel:"error", esbuild:{jsx:"automatic"},
  optimizeDeps:{include:["react","react-dom/client","react/jsx-runtime","lucide-react","react-markdown","remark-gfm","remark-math","rehype-katex","pdfjs-dist"]},
  server:{host:"127.0.0.1",port:0,hmr:false,watch:null},
  plugins:[{
    name:"research-panel-fixture",
    resolveId(id){ if(id==="/fixture.jsx") return id; },
    load(id){ if(id==="/fixture.jsx")return harness; },
    configureServer(server){
      server.middlewares.use((req,res,next)=> req.url==="/fixture"
        ? res.writeHead(200,{"Content-Type":"text/html"}).end('<!doctype html><main></main><script type="module" src="/fixture.jsx"></script>') : next());
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {channel:"msedge"});
  const page = await browser.newPage({viewport:{width:1280,height:860}});
  const origin = server.resolvedUrls.local[0];
  await page.route("**/*", r=>r.request().url().startsWith(origin) ? r.continue() : r.abort());
  page.on("pageerror", e=>console.error(e.message));
  page.setDefaultTimeout(9000);
  await page.goto(origin+"fixture");
  const click = name=>page.getByRole("button",{name, exact:true}).click();
  await click("由此创建研究问题");
  assert.equal(await page.getByLabel("研究动机").inputValue(),"比较恢复能力。");
  await page.getByRole("textbox",{name:"研究问题"}).fill("比较时如何保持其他条件不变？");
  page.once("dialog",d=>d.accept()); await page.reload();
  assert.ok((await page.getByRole("textbox",{name:"研究问题"}).inputValue()).includes("比较时"));
  await page.getByLabel("Paper 2",{exact:true}).check();
  await page.getByLabel(/Source 1/).check();
  await page.getByLabel(/Source 2/).check();
  await page.getByLabel("测试项目").check();
  await click("保存研究问题");
  await page.getByText("我的研究问题 · 1").waitFor();
  const result = await page.evaluate(()=>window.saved.research[0]);
  assert.deepEqual(result.paperIds,["1","2"]);
  assert.deepEqual(result.sourceIds,["mark1","mark2"]);
  assert.deepEqual(result.projectIds,["p"]);
  await click("写笔记");
  await page.getByLabel("Markdown 笔记").fill("**个人判断**");
  await page.getByLabel("关联研读章节").selectOption("研究机会");
  await click("插入章节出处");
  await click("预览");
  await page.getByText("个人判断",{exact:true}).waitFor();
  const downloaded = page.waitForEvent("download");
  await click("导出");
  assert.match((await downloaded).suggestedFilename(),/\.md$/);
  await click("保存笔记");
  await page.getByText("个人笔记与批注 · 2").waitFor();
  await page.getByText(/选题手册 · 1 条关联/).click();
  await page.getByText("本篇 · A1 · 对照").click();
  await click("使用此问题与对照");
  assert.equal(await page.getByLabel("最小实验").inputValue(),"测试最小样例");
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.locator(".rq").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await click("取消编辑");
  await page.goto(origin+"fixture#questions");
  await page.reload();
  await page.getByRole("button",{name:/第二项能复现/}).click();
  await click("第 3 页");
  assert.equal(await page.evaluate(()=>window.cited),3);
  await click("由此创建研究问题");
  assert.equal(await page.getByRole("textbox",{name:"研究问题"}).inputValue(),"第二项能复现吗？");
  assert.equal(await page.getByLabel("研究动机").inputValue(),"第二项 [第 2–3 页](#page=2)");
  await click("取消编辑");
  await page.goto(origin+"fixture#detailed");
  await page.reload();
  await click("由此创建研究问题");
  assert.equal(await page.getByLabel("最小实验").inputValue(),"先回放。 使用两组。");
  assert.equal(await page.getByLabel("强基线").inputValue(),"同一批样本");
  assert.equal(await page.getByLabel("停止条件").inputValue(),"差异消失。");
  console.log("OK: isolated research panel, draft recovery, paper and evidence links, notes, Markdown export, Atlas mapping");
} finally {
  await browser?.close();
  await server.close();
  await rm(cacheDir,{recursive:true,force:true});
}



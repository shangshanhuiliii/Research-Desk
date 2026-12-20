// One synthetic paper and a disposable library. Mount only the research dialog.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { rebuild } from "./knowledge-build.mjs";

const root=await mkdtemp(join(tmpdir(),"desk-idea-ui-"));
process.env.YDT_PDF_ROOT=root;
process.env.YDT_PUBLICATION_NETWORK="off";
const library=randomUUID(), idea=randomUUID(), paper=randomUUID();
const quote="Paired test of gray color";
const original=join(root,library,"ideas",idea+".md");
const path=run=>join(root,library,".knowledge","ideas",idea,run,"report.md");
let browser,server;
try {
  const pdf=await PDFDocument.create();
  pdf.addPage().drawText("Fixture");
  pdf.addPage().drawText("Methods");
  pdf.addPage().drawText(quote+" on a desktop.");
  const buffer=await pdf.save(), hash=createHash("sha256").update(buffer).digest("hex");
  const folder=join(root,library,paper,"readings",hash);
  await mkdir(folder,{recursive:true});
  await mkdir(join(root,library,"ideas"));
  await writeFile(original,"# Synthetic idea");
  await writeFile(join(root,library,paper,"fixture -- "+hash+".pdf"),buffer);
  await writeFile(join(folder,"analysis.md"),"### 实验结果\n灰度成功率为 70% [表 1](#page=3 \""+quote+"\")。");
  await rebuild(root);

  server=await createServer({
    cacheDir:join(root,"cache"),logLevel:"error",
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false},
    plugins:[{name:"idea-screen",enforce:"pre",transform(_,id) {
      if (id.endsWith("/src/main.tsx")) return `
        import {createRoot} from "react-dom/client";
        import IdeaResearch from "./IdeaResearch";
        import {newIdea} from "./ideaFiles";
        import "./base.css";
        const idea={...newIdea(),id:"${idea}",revision:"sample",title:"灰度实验",original:"灰度是否影响任务成功率？"};
        createRoot(document.getElementById("root")).render(
          <IdeaResearch library="${library}" idea={idea} openPdf={(...args)=>window.jump=args}/>
        );`;
    }}],
  });
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  browser=await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH}
    : {channel:process.env.YDT_BROWSER||"msedge"});
  const page=await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  const errors=[],actions=[];
  page.on("pageerror",e=>errors.push(e.message));
  const base="/api/knowledge/ideas/";
  await page.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin===origin && !url.pathname.startsWith("/api/")) return route.continue();
    const action=url.pathname.slice(base.length);
    if (url.origin!==origin || !url.pathname.startsWith(base) || req.method()!=="POST" ||
        !["list","analyze","save","read"].includes(action)) {
      errors.push("Unexpected request "+url.pathname);
      return route.abort();
    }
    actions.push(action);
    const body=req.postDataJSON();
    if (body.library!==library || body.idea!==idea) errors.push("Incorrect idea or library");
    if (action==="analyze" && !body.terms?.includes("灰度")) errors.push("Incorrect terms");
    return route.continue();
  });
  const click=name=>page.getByRole("button",{name,exact:true}).click();
  async function submitted(action,name) {
    const [res]=await Promise.all([page.waitForResponse(origin+base+action),click(name)]);
    const data=await res.json();
    assert.ok(res.ok(),data.error);
    return data;
  }
  await page.goto(origin);
  await click("分析此想法");
  await page.getByLabel("检索词").fill("灰度");
  const first=await submitted("analyze","查找相关论文");
  assert.equal(first.matched,1);
  await page.getByRole("button",{name:"回查第 3 页",exact:true}).first().click();
  assert.deepEqual(await page.evaluate(()=>window.jump),[hash,3,quote]);
  const experiment=page.getByLabel("最小实验");
  const edited="用一组新截图单独复测。";
  await experiment.fill(edited);
  const second=await submitted("save","保存新版本");
  assert.notEqual(second.run,first.run);
  assert.equal(second.parent,first.run);
  assert.equal(second.experiment,edited);
  assert.equal(await readFile(path(first.run),"utf8"),first.markdown);
  const [download]=await Promise.all([page.waitForEvent("download"),click("导出 Markdown")]);
  assert.equal(await readFile(await download.path(),"utf8"),await readFile(path(second.run),"utf8"));

  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({state:"hidden"});
  await page.setViewportSize({width:380,height:640});
  await click("分析此想法");
  const history=page.getByLabel("历史版本");
  await history.selectOption(first.run);
  await page.waitForFunction(value=>Array.from(document.querySelectorAll("textarea")).some(t=>t.value===value),first.experiment);
  assert.equal(await experiment.inputValue(),first.experiment);
  await history.selectOption(second.run);
  await page.waitForFunction(value=>Array.from(document.querySelectorAll("textarea")).some(t=>t.value===value),edited);
  assert.equal(await experiment.inputValue(),edited);
  assert.ok(await page.getByRole("dialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await readFile(original,"utf8"),"# Synthetic idea");
  assert.equal(actions.filter(a=>a==="analyze").length,1);
  assert.equal(actions.filter(a=>a==="save").length,1);
  assert.deepEqual(errors,[]);
  console.log("Idea UI passed: scoped lookup, PDF jump, experiment revisions, history, Markdown and narrow layout");
} finally {
  await browser?.close();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

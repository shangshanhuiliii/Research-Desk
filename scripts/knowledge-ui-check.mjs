// A new browser profile, synthetic records and a throwaway file root only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { rebuild as buildFixtureIndex } from "./knowledge-build.mjs";

const root = await mkdtemp(join(tmpdir(),"desk-mirror-"));
process.env.YDT_PDF_ROOT = root;
process.env.YDT_PUBLICATION_NETWORK = "off";
let server, browser;
try {
  server = await createServer({cacheDir:join(root,"cache"), logLevel:"error",
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false}});
  await server.listen();
  const origin = "http://127.0.0.1:"+server.httpServer.address().port;
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? {executablePath:process.env.BROWSER_PATH} : {channel:process.env.YDT_BROWSER||"msedge"});
  const page = await browser.newPage({serviceWorkers:"block"});
  const errors = [];
  const stats = {papers:12,versions:13,copies:20,libraries:2,generatedAt:1,issues:0,mirrors:[]};
  let gets = 0, starts = 0;
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.origin===origin && url.pathname==="/api/rag/cloud-config" && route.request().method()==="GET")
      return route.fulfill({json:{configured:false,baseUrl:"",model:"",revision:""}});
    if (url.origin===origin && url.pathname==="/api/knowledge/maintenance") {
      const req=route.request();
      if (req.headers()["x-research-workspace"]!=="knowledge-maintenance") errors.push("Missing maintenance marker");
      if (req.method()==="POST") {
        starts++;
        if (req.postData()!=="{}") errors.push("Unexpected material in maintenance payload");
        return route.fulfill({json:{stats,running:true}});
      }
      gets++;
      return route.fulfill({json:{stats,running:false}});
    }
    if (url.origin!==origin || /^\/api\/(assistant|analysis|local-ai|rag)\//.test(url.pathname)) {
      errors.push("Unexpected "+url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin);
  await page.getByRole("heading",{name:"工作概览"}).waitFor();
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Sample document");
  const bytes = await pdf.save();
  const hash = createHash("sha256").update(bytes).digest("hex");
  const id = await page.evaluate(async hash=>{
    const {currentId,modifyLibrary} = await import("/src/storage.ts");
    const library = await currentId(), paperId = "atlas-001";
    await modifyLibrary(library,ws=>{
      ws.papers.push({id:paperId,title:"Test",authors:"Test author",year:"2026",abstract:"Summary",
        category:"测试",tags:["fixture"],files:[hash],status:"待读",favorite:false,added:1,inbox:false,
        manualSummary:"Private summary",briefs:{[hash]:{value:{text:"Brief",model:"mock"}}},
        readings:{[hash]:{analysis:"cache only",revision:"1",overview:"",abstract:""}}});
      ws.files[hash]={name:"Test.pdf",hash,pages:1,indexing:"ready",texts:["page cache"]};
      ws.notes.push({id:"md-"+hash+"-"+"b".repeat(64),paperId,kind:"note",updated:2,
        guideOriginal:"# Guide\n- 博主 · Fixture\n- [小红书原帖](https://www.xiaohongshu.com/explore/"+"c".repeat(24)+")\n## 笔记正文\nContent",body:"# Guide\n- 博主 · Fixture\n- [小红书原帖](https://www.xiaohongshu.com/explore/"+"c".repeat(24)+")\n## 笔记正文\nContent"+" PRIVATE-APPEND"},
        {id:"private",paperId,kind:"note",updated:1,body:"Personal note"});
    });
    return library;
  },hash);
  const path = join(root,id,".knowledge","workspace.json");
  const read = async()=>JSON.parse(await readFile(path,"utf8"));
  await page.getByRole("button",{name:"设置与备份",exact:true}).click();
  const sync = page.getByRole("button",{name:"同步当前库"});
  const done = page.getByText(/已同步 1 篇/);
  await done.waitFor();
  assert.equal(gets,0);
  const {snapshot,revision} = await read();
  const folder=join(root,id,snapshot.papers[0].diskId);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,"Test -- "+hash+".pdf"),bytes);
  const corrections = join(root,id,".knowledge","metadata.json");
  await writeFile(corrections,JSON.stringify({schema:1,libraryId:id,entries:{
    [hash]:{browserId:"atlas-001",arxiv:"2603.23456",abstract:"Extracted",source:"pdf:1"},
  }}));
  await buildFixtureIndex(root);
  const connect=page.getByRole("button",{name:"连接科研 Agent",exact:true});
  await connect.click();
  const config=await page.getByLabel("MCP 配置").textContent();
  assert.ok(config.includes(id) && !config.includes("--task"));
  await page.getByRole("button",{name:"连接自检",exact:true}).click();
  await page.getByText(/本机自检通过.*10 个工具/).waitFor();
  await connect.click();
  await page.setViewportSize({width:650,height:520});
  await page.getByRole("button",{name:"全库索引",exact:true}).click();
  const rebuild = page.getByRole("button",{name:"更新全库索引",exact:true});
  await page.getByText(/去重后 12 篇/).waitFor();
  await page.getByText(/索引尚未包含当前库/).waitFor();
  assert.equal(gets,1);
  assert.equal(starts,0);
  await rebuild.click();
  await page.getByText(/正在后台更新/).waitFor();
  assert.ok(await rebuild.isDisabled());
  stats.mirrors=[{libraryId:id,revision}];
  await page.getByText(/当前库快照已纳入索引/).waitFor();
  assert.equal(starts,1);
  assert.equal(gets,2);
  const {private:personal, ...shared} = snapshot;
  assert.equal(shared.papers[0].diskId,createHash("sha256").update("atlas-001").digest("hex"));
  assert.equal(shared.papers[0].briefs[hash].value.text,"Brief");
  assert.equal(shared.guides[0].hash,hash);
  assert.equal(shared.guides[0].text,"Content");
  assert(personal.notes.some(n=>n.body==="Personal note"));
  assert(personal.notes.some(n=>n.body.includes("PRIVATE-APPEND")));
  assert.doesNotMatch(JSON.stringify(shared),/PRIVATE-APPEND/);
  assert.equal(personal.paperState[0].manualSummary,"Private summary");
  assert.doesNotMatch(JSON.stringify(shared),/Private summary|Personal note|cache only|page cache/);
  // Change the committed library behind the rendered tab. Manual sync must reread it.
  await page.evaluate(async id=>{
    const {modifyLibrary} = await import("/src/storage.ts");
    await modifyLibrary(id,ws=>ws.papers[0].title="Changed");
  },id);
  await sync.click();
  await done.waitFor();
  await page.getByText(/索引尚未包含当前库/).waitFor();
  const saved = await read();
  assert.equal(saved.snapshot.papers[0].title,"Changed");
  await page.setViewportSize({width:1280,height:800});
  // The pre-existing abstract wins even if the supplement contains both fields.
  await page.reload();
  await page.waitForFunction(async hash=>{
    const {openWorkspace}=await import("/src/storage.ts");
    return (await openWorkspace()).files[hash]?.arxiv==="2603.23456";
  },hash);
  assert.equal(await page.evaluate(async()=>(await (await import("/src/storage.ts")).openWorkspace()).papers[0].abstract),"Summary");
  await page.evaluate(async id=>{
    const {modifyLibrary}=await import("/src/storage.ts");
    await modifyLibrary(id,w=>w.papers[0].abstract="");
  },id);
  await page.getByRole("button",{name:"设置与备份",exact:true}).click();
  await sync.click();
  await done.waitFor();
  const synced=await read();
  assert.equal(synced.snapshot.files[hash].arxiv,"2603.23456");
  assert.equal(synced.snapshot.papers[0].abstract,"");
  await buildFixtureIndex(root);
  await page.reload();
  await page.waitForFunction(async()=>{
    const {openWorkspace}=await import("/src/storage.ts");
    return (await openWorkspace()).papers[0].abstract==="Extracted";
  });
  await page.getByRole("button",{name:"设置与备份",exact:true}).click();
  await sync.click();
  await done.waitFor();
  const repaired=await read();
  assert.equal(repaired.snapshot.papers[0].abstract,"Extracted");
  assert.deepEqual(repaired.snapshot.guides,shared.guides);
  assert.deepEqual(repaired.snapshot.private,personal);
  await page.getByRole("button",{name:"全库索引",exact:true}).click();
  repaired.snapshot.papers[0].title = "External";
  await writeFile(path,JSON.stringify(repaired));
  await sync.click();
  await page.getByText(/磁盘快照经外部修改/).waitFor();
  assert.equal((await read()).snapshot.papers[0].title,"External");
  assert.ok(await rebuild.isDisabled());
  assert.equal(starts,1);
  assert.deepEqual(errors,[]);
  console.log("Mirror UI: automatic projection, private notes, manual refresh, conflict and mock index maintenance passed");
} finally {
  await browser?.close();
  server?.httpServer.closeAllConnections();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

// A new browser profile, synthetic records and a throwaway file root only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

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
  page.setDefaultTimeout(18000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.origin===origin && url.pathname==="/api/rag/cloud-config" && route.request().method()==="GET")
      return route.fulfill({json:{configured:false,baseUrl:"",model:"",revision:""}});
    if (url.origin!==origin || /^\/api\/(assistant|analysis|local-ai|rag)\//.test(url.pathname)) {
      errors.push("Unexpected "+url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin);
  await page.getByRole("heading",{name:"工作概览"}).waitFor();
  const id = await page.evaluate(async()=>{
    const {currentId,modifyLibrary} = await import("/src/storage.ts");
    const library = await currentId(), hash = "a".repeat(64), paperId = "atlas-001";
    await modifyLibrary(library,ws=>{
      ws.papers.push({id:paperId,title:"Test",authors:"Test author",year:"2026",abstract:"Summary",
        category:"测试",tags:["fixture"],files:[hash],status:"待读",favorite:false,added:1,inbox:false,
        manualSummary:"Private summary",briefs:{[hash]:{value:{text:"Brief",model:"mock"}}},
        readings:{[hash]:{analysis:"cache only",revision:"1",overview:"",abstract:""}}});
      ws.files[hash]={name:"Test.pdf",hash,pages:1,indexing:"ready",texts:["page cache"]};
      ws.notes.push({id:"md-"+hash+"-"+"b".repeat(64),paperId,kind:"note",updated:2,
        body:"# Guide\n- 博主 · Fixture\n- [小红书原帖](https://www.xiaohongshu.com/explore/"+"c".repeat(24)+")\n## 笔记正文\nContent"},
        {id:"private",paperId,kind:"note",updated:1,body:"Personal note"});
    });
    return library;
  });
  const path = join(root,id,".knowledge","workspace.json");
  const read = async()=>JSON.parse(await readFile(path,"utf8"));
  await page.getByRole("button",{name:"设置与备份",exact:true}).click();
  const sync = page.getByRole("button",{name:"同步当前库"});
  const done = page.getByText(/已同步 1 篇/);
  await done.waitFor();
  const {snapshot} = await read();
  const {private:personal, ...shared} = snapshot;
  assert.equal(shared.papers[0].diskId,createHash("sha256").update("atlas-001").digest("hex"));
  assert.equal(shared.papers[0].briefs["a".repeat(64)].value.text,"Brief");
  assert.equal(shared.guides[0].hash,"a".repeat(64));
  assert.equal(shared.guides[0].text,"Content");
  assert.equal(personal.notes[0].body,"Personal note");
  assert.equal(personal.paperState[0].manualSummary,"Private summary");
  assert.doesNotMatch(JSON.stringify(shared),/Private summary|Personal note|cache only|page cache/);
  // Change the committed library behind the rendered tab. Manual sync must reread it.
  await page.evaluate(async id=>{
    const {modifyLibrary} = await import("/src/storage.ts");
    await modifyLibrary(id,ws=>ws.papers[0].title="Changed");
  },id);
  await sync.click();
  await done.waitFor();
  const saved = await read();
  assert.equal(saved.snapshot.papers[0].title,"Changed");
  saved.snapshot.papers[0].title = "External";
  await writeFile(path,JSON.stringify(saved));
  await sync.click();
  await page.getByText(/磁盘快照经外部修改/).waitFor();
  assert.equal((await read()).snapshot.papers[0].title,"External");
  assert.deepEqual(errors,[]);
  console.log("Mirror UI: automatic projection, private notes, manual refresh and conflict passed");
} finally {
  await browser?.close();
  server?.httpServer.closeAllConnections();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

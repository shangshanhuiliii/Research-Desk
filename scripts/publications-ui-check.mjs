// Run from the project root. Only synthetic PDFs and a per-run browser profile are used.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PDFDocument} from "pdf-lib";
import {chromium} from "playwright-core";
import {createServer} from "vite";

const root=await mkdtemp(join(tmpdir(),"desk-publications-"));
process.env.YDT_PDF_ROOT=root;
process.env.YDT_PUBLICATION_NETWORK="off";
const names=["Context Tracking","Interface Repair","Interactive Navigation"];
const files=[],hashes=[],posts=[],errors=[],index={};
const publication=()=>({status:"已出版",venue:"ICLR",year:2026,type:"主会论文",
  source:"https://example.org/test",proof:"mock",checkedAt:Date.now()});
const real=globalThis.fetch;
let browser,server,library,failed,hold,offline=false,offlineReads=0;
try {
  for(const title of names) {
    const pdf=await PDFDocument.create();
    pdf.setTitle(title);pdf.setAuthor("Test Author");
    pdf.addPage().drawText(title+"\nAbstract\nPrivate fixture text.\nReferences\nDOI: 10.9999/other");
    const buffer=Buffer.from(await pdf.save());
    hashes.push(createHash("sha256").update(buffer).digest("hex"));
    files.push({name:title+".pdf",mimeType:"application/pdf",buffer});
  }
  server=await createServer({cacheDir:join(root,"cache"),logLevel:"error",
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false}});
  globalThis.fetch=async()=>{errors.push("Unexpected server fetch");throw Error("No external network");};
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  browser=await chromium.launch(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}
    :{channel:process.env.YDT_BROWSER||"msedge"});
  const page=await browser.newPage({viewport:{width:1560,height:960},serviceWorkers:"block"});
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(url.origin!==origin || /^\/api\/(assistant|analysis|local-ai|rag)\//.test(path)){
      errors.push("Unexpected request "+path);
      return route.abort();
    }
    if(!path.startsWith("/api/publications/"))return route.continue();
    if(path!=="/api/publications/"+library || req.headers()["x-research-workspace"]!=="publications")
      errors.push("Unexpected publication request "+path);
    if(offline){offlineReads++;return route.abort("internetdisconnected");}
    if(req.method()==="GET")return route.fulfill({json:index});
    const body=req.postDataJSON();
    posts.push(body.hash);
    if(req.method()!=="POST" || !hashes.includes(body.hash) || body.title!==names[hashes.indexOf(body.hash)] ||
        !["title","authors","doi","arxiv"].every(k=>typeof body[k]==="string") ||
        Object.keys(body).some(k=>!["hash","title","authors","arxiv","doi","previous"].includes(k)) ||
        JSON.stringify(body).includes("Private fixture") || body.doi)
      errors.push("Unexpected bibliographic payload");
    if(hold)await hold;
    if(failed===body.hash)return route.fulfill({status:502,json:{error:"Fixture unavailable"}});
    index[body.hash]=publication();
    return route.fulfill({json:index[body.hash]});
  });
  const button=(name,scope=page)=>scope.getByRole("button",{name,exact:true});
  const atlas=()=>button("Atlas",page.getByRole("navigation",{name:"工作空间"})).click();
  const dialog=page.locator('dialog[aria-label="更新发表信息"]');
  const auto=dialog.getByRole("checkbox",{name:"新论文自动查询发表信息"});
  const close=()=>button("关闭发表信息",dialog).click();
  const card=i=>page.locator(".ga-card").filter({hasText:names[i]});
  const line=i=>card(i).locator(".ga-pub-line");
  const detail=page.locator(".ga-paper .ga-pub-info");
  const snapshot=()=>page.evaluate(async()=>{
    const ws=await (await import("/src/storage.ts")).openWorkspace();
    return Object.fromEntries(Object.entries(ws.files).map(([hash,f])=>[hash,f.publication]));
  });
  async function upload(...ids){
    await page.locator('input[type=file][accept=".pdf,application/pdf"]').first().setInputFiles(ids.map(i=>files[i]));
    await page.waitForFunction(async hashes=>{
      const ws=await (await import("/src/storage.ts")).openWorkspace();
      return hashes.every(h=>ws.files[h]?.indexing==="ready");
    },ids.map(i=>hashes[i]));
    await atlas();
  }
  async function update(scope,expected){
    await button(scope==="仅此篇"?"更新此篇发表信息":"更新发表信息").click();
    await dialog.getByRole("radio",{name:scope,exact:true}).check();
    const from=posts.length;
    let release;
    hold=new Promise(resolve=>{release=resolve});
    try{
      await button("确认更新",dialog).click();
      await button("取消更新",dialog).waitFor();
    }finally{hold=undefined;release();}
    await button("确认更新",dialog).waitFor();
    assert.deepEqual(posts.slice(from).sort(),expected.map(i=>hashes[i]).sort(),scope);
    await close();
  }
  await page.goto(origin);
  await page.getByRole("navigation",{name:"工作空间"}).waitFor();
  library=await page.evaluate(async()=>(await import("/src/storage.ts")).currentId());
  await page.locator(".import-btn").click();
  const consent=page.getByRole("checkbox",{name:"新论文自动查询发表信息"}).first();
  assert(!await consent.isChecked());
  await consent.check();
  await upload(0);
  await line(0).filter({hasText:"ICLR"}).waitFor();
  await detail.filter({hasText:"ICLR"}).waitFor();
  assert.equal(await detail.locator("a").first().getAttribute("href"),"https://example.org/test");
  await button("更新发表信息").click();
  assert(await auto.isChecked());
  await auto.uncheck();
  await close();
  await upload(1,2);
  await line(2).waitFor();
  assert.deepEqual(posts,[hashes[0]]);
  await card(1).locator(".ga-entry").click();
  await update("仅此篇",[1]);
  await line(1).filter({hasText:"ICLR"}).waitFor();
  const venue=page.getByRole("combobox",{name:"发表渠道"});
  const status=page.getByRole("combobox",{name:"发表状态"});
  await venue.selectOption("ICLR");
  await status.selectOption("已出版");
  assert.equal(await page.locator(".ga-card").count(),2);
  await update("筛选结果",[0,1]);
  await status.selectOption("");
  await venue.selectOption("");
  for(const i of [0,2])await card(i).getByRole("checkbox").check();
  const before=(await snapshot())[hashes[0]];
  assert.equal(before.venue,"ICLR");
  failed=hashes[0];
  await update("已选文献",[0,2]);
  assert.deepEqual((await snapshot())[hashes[0]],before);
  assert.equal((await snapshot())[hashes[2]].venue,"ICLR");
  failed=undefined;
  await update("全库文献",[0,1,2]);
  const total=posts.length;
  // Newer local metadata should sync without a POST, then survive loss of the local API.
  index[hashes[1]]={...publication(),doi:"10.1234/fixture",checkedAt:Date.now()+1};
  await page.reload();
  await atlas();
  await card(1).locator(".ga-entry").click();
  await detail.locator('a[href="https://doi.org/10.1234/fixture"]').waitFor({state:"attached"});
  assert.equal((await snapshot())[hashes[1]].doi,"10.1234/fixture");
  offline=true;
  await page.reload();
  await atlas();
  await line(1).filter({hasText:"ICLR"}).waitFor();
  await button("更新发表信息").click();
  assert(!await auto.isChecked());
  await auto.check();
  await close();
  assert(offlineReads>0);
  assert.equal((await snapshot())[hashes[1]].doi,"10.1234/fixture");
  assert.equal(posts.length,total);
  offline=false;
  await button("更新发表信息").click();
  await dialog.getByRole("radio",{name:"全库文献"}).check();
  let finish;
  hold=new Promise(resolve=>{finish=resolve});
  try {
    const started=page.waitForRequest(r=>r.url().includes("/api/publications/")&&r.method()==="POST");
    await button("确认更新",dialog).click();
    await started;
    await button("取消更新",dialog).click();
    await dialog.getByText(/已停止 0\/3/).waitFor();
    assert.equal(posts.length,total+1);
  } finally {hold=undefined;finish();}
  await close();
  const [download]=await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(async()=> (await import("/src/backup.ts")).exportBackup())
  ]);

  // Keep the backup fixture intact. Two versions of one conference paper and
  // one journal paper exercise counts and the exact records behind each chart.
  index[hashes[0]]=index[hashes[1]]={...publication(),year:2025,doi:"10.1234/fixture"};
  index[hashes[2]]={...publication(),venue:"TMLR",type:"期刊论文",doi:"10.1234/journal"};
  await page.evaluate(async()=>{
    const {updateWorkspace}=await import("/src/storage.ts");
    await updateWorkspace(ws=>{
      for(const file of Object.values(ws.files))delete file.publication;
    });
  });
  await page.reload();
  await atlas();
  await line(2).filter({hasText:"TMLR"}).waitFor();
  await button("发表统计",page.getByRole("navigation",{name:"Atlas 功能"})).click();
  const stats=page.locator(".ga-stats");
  async function counts(expected) {
    const values=await Promise.all(["total","published","conference","journal"].map(async key=>
      Number(await stats.getByTestId("stat-"+key).innerText())));
    assert.deepEqual(values,expected);
  }
  async function drill(name,n,venue) {
    await button("查看 "+name+" 的文献",stats).click();
    await button("返回统计").waitFor();
    assert.equal(await page.locator(".ga-card").count(),n,name);
    if(venue)assert.equal(await page.locator(".ga-card .ga-pub-line").filter({hasText:venue}).count(),n,name);
    await button("返回统计").click();
    await stats.waitFor();
  }
  await counts([2,2,1,1]);
  await drill("ICLR",1,"ICLR");
  await button("按文献记录").click();
  await counts([3,3,2,1]);
  await drill("2025 年",2,"ICLR");
  await counts([3,3,2,1]);
  await button("按论文去重").click();
  await drill("未分类",2);
  await page.setViewportSize({width:390,height:840});
  await button("期刊",stats).click();
  assert(await stats.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await drill("TMLR",1,"TMLR");
  await button("查看 TMLR 的文献",stats).waitFor();
  assert.equal(posts.length,total+1);
  const restored=await page.evaluate(async({base64,hash})=>{
    const {restoreBackup}=await import("/src/backup.ts");
    const file=new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],"test.zip");
    return (await restoreBackup(file)).files[hash].publication;
  },{base64:(await readFile(await download.path())).toString("base64"),hash:hashes[1]});
  assert.equal(restored.doi,"10.1234/fixture");
  assert.deepEqual(errors,[]);
  console.log("OK: automatic PDF lookup, opt-out, four update scopes, failure preservation, startup sync, offline cache, cancellation, statistics, chart navigation and ZIP restore");
} finally {
  await browser?.close();
  await server?.close();
  globalThis.fetch=real;
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

// Run after npm run build. Pass 290 to exercise the full synthetic queue.
// A small inbox-only fixture misses this bug: the hidden library cards must stay mounted.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright-core";

const limit = Number(process.argv[2] || 16);
assert(Number.isInteger(limit) && limit >= 12 && limit <= 290);
const browser = await chromium.launch(process.env.BROWSER_PATH ?
  { executablePath: process.env.BROWSER_PATH } : { channel:"msedge" });
try {
  const origin = "http://127.0.0.1:38478";
  const page = await browser.newPage({ serviceWorkers:"block" });
  const session = await page.context().newCDPSession(page);
  // Serve only the production bundle. No requests reach a running service.
  await page.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.origin !== origin || !/^\/(?:index\.html|assets\/[^/]+\.(?:css|js|woff2)|mark\.svg)$/.test(u.pathname))
      return route.abort();
    return route.fulfill({ path:join("dist",u.pathname) });
  });
  await page.addInitScript(async limit => {
    const store=IDBObjectStore.prototype;
    const {get,put,add}=store;
    window.snapshots=[];
    window.saved=window.calls=window.gate=0;
    store.get=function(key) {
      const req=get.call(this,key);
      if(this.name==="workspaces")req.addEventListener("success",()=>{
        if(req.result)window.snapshots.push(new WeakRef(req.result));
      });
      return req;
    };
    store.put=function(ws,key) {
      const req=put.call(this,ws,key);
      if(this.name==="workspaces")req.addEventListener("success",()=>window.saved++);
      return req;
    };
    store.add=function(ws,key) {
      if(this.name==="workspaces"){
        for(let i=0;i<290;i++){
          const hash=(i+1).toString(16).padStart(64,"0");
          const texts=Array.from({length:23},(_,j)=>i+" "+j+" "+ "The synthetic page and index. ".repeat(44));
          ws.files[hash]={hash,name:i+".pdf",pages:23,indexing:"ready",texts};
          ws.papers.push({id:crypto.randomUUID(),title:"Study "+i,authors:"Author",year:"2026",abstract:"Abstract "+i,
            status:"待读",added:i,inbox:false,favorite:false,tags:[],files:[hash]});
        }
        window.logical=ws.papers.length;
        window.seed=(async()=>{
          const root=await navigator.storage.getDirectory();
          const dir=await root.getDirectoryHandle(key,{create:true});
          for(const paper of ws.papers.slice(0,limit)) {
            const file=await dir.getFileHandle(paper.files[0]+".pdf",{create:true});
            const writer=await file.createWritable();
            await writer.write(new Blob(["%PDF-1.7 synthetic ",paper.title]));
            await writer.close();
          }
        })();
      }
      return add.call(this,ws,key);
    };
    window.fetch=async (url,opts={})=>{
      if(url==="/api/analysis/prompt")return Response.json({prompt:"## 论文概览\n简述\n## 论文解析\n详细解释\n### 分类建议\n主类："});
      if(url.includes("/api/analysis/history/"))return Response.json([]);
      if(url.endsWith("/api/analysis/preview"))return Response.json({...JSON.parse(opts.body),ticket:"mock",version:"mock",maxOutputTokens:3500});
      if(url.includes("/api/analysis/run/")){
        const i=++window.calls;
        while(i>window.gate)await new Promise(done=>setTimeout(done,10));
        return Response.json({hash:url.split("/").at(-1),status:"completed",
          text:"## 论文概览\n测试概览 "+i+"\n## 论文解析\n"+("模型测试文本。研究动机、研究方法和结果。\n").repeat(300)+
            "### 分类建议\n主类：策略训练与强化学习\n研究主题：任务恢复、环境模拟"});
      }
      if(url.startsWith("/api/readings/"))return Response.json(opts.method==="PUT" ?
        {...JSON.parse(opts.body),revision:"mock"+window.calls} : {files:[],revision:"",analysis:"",overview:"",abstract:""});
      throw Error("Unexpected request in isolated test");
    };
  },limit);
  await page.goto(origin+"/index.html");
  await page.getByRole("button",{name:"AI 助手",exact:true}).click();
  await page.evaluate(()=>window.seed);
  assert.equal(await page.evaluate(()=>window.logical),290);
  assert.equal(await page.locator(".paper-card").count(),0);
  await page.locator(".ai-paper").nth(47).waitFor({state:"attached"});
  assert.equal(await page.locator(".ai-paper").count(),48);
  await page.getByLabel("选中全部筛选文献").check();
  await page.locator(".ai-tool-main").click();
  await page.getByLabel("本轮请求上限").fill(String(limit));
  await page.getByLabel("并发").fill("4");
  await page.getByRole("button",{name:"预览发送内容"}).click();
  await page.getByRole("button",{name:/确认发送/}).click();
  for(let n=0;;n=Math.min(limit,n+30)){
    await page.evaluate(n=>window.gate=n,n);
    await page.waitForFunction(n=>window.saved>=n,n,{timeout:90000});
    if(n===limit)await page.getByText("本轮结束。已保存 "+n+" 篇。",{exact:false}).waitFor();
    await page.waitForTimeout(250);
    await session.send("HeapProfiler.collectGarbage");
    const {usedSize}=await session.send("Runtime.getHeapUsage");
    const alive=await page.evaluate(()=>window.snapshots.filter(ref=>ref.deref()).length);
    console.log(n,"saved,",alive,"live workspaces,",Math.round(usedSize/1048576),"MiB JS heap after GC");
    // A running job, current and previous React trees can hold a few versions.
    assert(alive<=6,"Old cards retained too many library snapshots");
    if(n===limit)break;
  }
  assert.equal(await page.evaluate(()=>window.calls),limit);
} finally {
  await browser.close();
}

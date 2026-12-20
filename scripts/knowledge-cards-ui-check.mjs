// No network or model use. These fixtures also check scope and version boundaries.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = await mkdtemp(join(tmpdir(),"desk-cards-"));
process.env.YDT_PDF_ROOT=root;
process.env.YDT_PUBLICATION_NETWORK="off";
let server,browser;
const a="a".repeat(64), b="b".repeat(64), c="c".repeat(64);
const guide="https://www.xiaohongshu.com/explore/"+"d".repeat(24);
try {
  server=await createServer({cacheDir:join(root,"cache"),logLevel:"error",
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false}});
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  browser=await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH}
    : {channel:process.env.YDT_BROWSER||"msedge"});
  const page=await browser.newPage({viewport:{width:1400,height:890},serviceWorkers:"block"});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  let libraryId;
  await page.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url()),params=url.searchParams;
    if (url.origin!==origin || /^\/api\/(assistant|analysis|local-ai|rag)\//.test(url.pathname)) {
      errors.push("Unexpected "+url.pathname); return route.abort();
    }
    if (!url.pathname.startsWith("/api/knowledge/query/")) return route.continue();
    if (params.get("library")!==libraryId || req.headers()["x-research-workspace"]!=="knowledge" || req.method()!=="GET")
      errors.push("Missing scope or marker");
    const meta={libraryId,category:"Task learning",tags:["Policy"],suggestedTags:[],browserId:"",id:"rd-"+a,paperId:a};
    if (url.pathname.endsWith("/evidence")) {
      if (params.get("hash")!==b) errors.push("Wrong evidence version");
      const row={...meta,hash:b,locator:"analysis.md",section:"Method",source:"analysis"};
      return route.fulfill({json:{generatedAt:123456,total:3,next:null,items:[
        {...row,key:"method",kind:"method",text:"Train",method:"Replay",page:2,quote:"",verification:"page"},
        {...row,key:"sample",kind:"experiment",text:"Result",benchmark:"TestBench",metric:"Accuracy",
          result:"74%",conditions:"100 cases",page:3,quote:"One unique quotation",verification:"matched"},
        {...row,key:"risk",kind:"limitation",text:"Unclear",page:4,quote:"Repeated",verification:"unverified"},
      ]}});
    }
    const first={...meta,hash:a,sources:["analysis"],fields:{method:{text:"Training",source:"analysis",locator:"analysis.md",section:"Method"}}};
    const second={...meta,hash:b,sources:["guide"],fields:{results:{text:"New evidence",source:"guide",locator:guide,section:"Results",page:4}}};
    const next=Number(params.get("offset"))===0;
    return route.fulfill({json:{total:2,generatedAt:123456,next:next?1:null,items:next?[first]:[second]}});
  });
  await page.goto(origin);
  const home=page.getByRole("heading",{name:"工作概览"});
  await home.waitFor();
  libraryId=await page.evaluate(async([a,b,c])=>{
    const {currentId,modifyLibrary}=await import("/src/storage.ts");
    const id=await currentId();
    await modifyLibrary(id,ws=>{
      const base={authors:"Tester",year:"2026",abstract:"",tags:[],status:"待读",favorite:false,added:1,inbox:false};
      ws.papers=[{...base,id:"test",title:"Test paper",files:[a,b]},{...base,id:"other",title:"Outside",files:[c]}];
      for(const hash of [a,b,c])ws.files[hash]={name:hash[0]+".pdf",hash,pages:5,indexing:"ready",texts:[]};
      ws.atlasSpaces=[{id:"task",name:"Focus",paperIds:["test"],categories:{test:"Focus group"},updated:1}];
    });
    return id;
  },[a,b,c]);
  await page.reload();
  await home.waitFor();
  const button=(name,scope=page)=>scope.getByRole("button",{name,exact:true});
  await button("Atlas",page.getByRole("navigation",{name:"工作空间"})).click();
  await button("知识卡").click();
  const list=page.getByRole("region",{name:"知识卡列表"});
  await list.getByText("知识卡 · 3 / 3 版").waitFor();
  const search=list.getByLabel("搜索知识卡");
  await search.fill("Evidence");
  await list.getByText("知识卡 · 1 / 3 版").waitFor();
  assert.equal(await page.getByRole("link",{name:"查看导读"}).getAttribute("href"),guide);
  await page.evaluate(()=>{window.open=url=>{window.opened=String(url);return window}});
  await button("回查第 4 页").click();
  const params=new URLSearchParams(new URL(await page.evaluate(()=>window.opened)).hash.slice(1));
  assert.equal(params.get("library"),libraryId);
  assert.equal(params.get("reader"),"test");
  assert.deepEqual(JSON.parse(params.get("source")),{hash:b,page:4});
  await button("方法、实验与证据").click();
  const evidence=page.getByRole("region",{name:"方法、实验与证据"});
  await evidence.getByText("TestBench").waitFor();
  await evidence.locator(".kc-check").filter({hasText:"未匹配"}).waitFor();
  const target=()=>page.evaluate(()=>JSON.parse(new URLSearchParams(new URL(window.opened).hash.slice(1)).get("source")));
  await button("回查第 2 页",evidence).click();
  assert.deepEqual(await target(),{hash:b,page:2});
  await button("回查第 4 页",evidence).click();
  assert.deepEqual(await target(),{hash:b,page:4});
  await evidence.getByLabel("证据类型").selectOption("experiment");
  await evidence.getByLabel("匹配状态").selectOption("matched");
  await evidence.getByLabel("搜索本版证据").fill("TestBench");
  await evidence.getByText("1 / 3 条").waitFor();
  await button("回查第 3 页",evidence).click();
  assert.deepEqual(await target(),{hash:b,page:3,quote:"One unique quotation"});
  await search.fill("");
  await list.getByLabel("知识卡缺项").selectOption("index");
  await page.getByText(/该版本尚未/).waitFor();
  await page.getByLabel("切换 Atlas 专题").selectOption("task");
  await list.getByText("知识卡 · 2 / 2 版").waitFor();
  await list.getByLabel("知识卡来源").selectOption("guide");
  await list.getByText("知识卡 · 1 / 2 版").waitFor();
  assert.equal(await page.locator(".kc-desk").getByText("Outside",{exact:true}).count(),0);
  await page.setViewportSize({width:670,height:680});
  await list.getByText("Test paper").click();
  await button("返回知识卡列表").click();
  await search.waitFor();
  assert.deepEqual(errors,[]);
  console.log("Knowledge card UI passed: pagination, source, scope, search, missing, PDF version, evidence verification and narrow layout");
} finally {
  await browser?.close();
  server?.httpServer.closeAllConnections();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

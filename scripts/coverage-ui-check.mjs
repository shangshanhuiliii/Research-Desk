// Synthetic screen and mocked requests only. Do not initialize the application or a real library.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = await mkdtemp(join(tmpdir(),"desk-coverage-ui-"));
let browser,server;
try {
  server = await createServer({
    configFile:false,cacheDir:join(root,"cache"),logLevel:"error",esbuild:{jsx:"automatic"},
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false},
    plugins:[{name:"coverage-fixture",enforce:"pre",transform(_,id) {
      if (id.endsWith("/src/main.tsx")) return `
        import { createRoot } from "react-dom/client";
        import { StrictMode } from "react";
        import CoveragePanel from "./CoveragePanel";
        import "./base.css";
        createRoot(document.getElementById("root")).render(<StrictMode>
          <CoveragePanel libraryId="desk" hashes={["a","b"]} pdf={(...args)=>window.jump=args}/>
        </StrictMode>);`;
    }}],
  });
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  browser=await chromium.launch(process.env.BROWSER_PATH
    ? {executablePath:process.env.BROWSER_PATH} : {channel:process.env.YDT_BROWSER || "msedge"});
  const page=await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  const task={library:"desk",task:"t",scope:"selection",terms:["handoff"],topic:"Recovery",generatedAt:1,updated:1,
    processed:0,total:2,relevant:0,missing:0,matched:0,support:0,counter:0,completed:false};
  const row={n:1,title:"Demo",category:"Direction",hash:"a",hits:["handoff"],sources:["guide"],gaps:[],
    clues:[{role:"support",text:"Sample",source:"guide",page:2,quote:"passage",verification:"matched"}]};
  const markdown="# Recovery\n\n#### P1 · Demo\n\nComplete result";
  let created=false,steps=0,release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route("**/*",async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if (url.origin===origin && !url.pathname.startsWith("/api/")) return route.continue();
    if (url.origin!==origin || !url.pathname.startsWith("/api/knowledge/coverage/") ||
        req.headers()["x-research-workspace"]!=="knowledge-coverage" || req.method()!=="POST") {
      errors.push("Unexpected request "+url.pathname);
      return route.abort();
    }
    const body=req.postDataJSON();
    if (body.library!=="desk") errors.push("Incorrect library");
    switch (url.pathname.split("/").at(-1)) {
      case "list":return route.fulfill({json:{items:created?[task]:[]}});
      case "create":
        created=true;
        if (body.topic!==task.topic || body.hashes?.join()!=="a,b" || body.terms?.join()!=="handoff") errors.push("Incorrect selection");
        return route.fulfill({json:task});
      case "step":
        if (body.batch!==1) errors.push("Incorrect batch");
        if (++steps===1) await hold;
        Object.assign(task,{processed:steps,relevant:1,support:1,matched:1,completed:steps===2});
        return route.fulfill({json:task});
      case "items":return route.fulfill({json:{items:[row],total:1,next:null}});
      case "report":return route.fulfill({json:{...task,markdown}});
      default:errors.push("Unexpected action");return route.abort();
    }
  });
  const click=name=>page.getByRole("button",{name,exact:true}).click();
  await page.goto(origin);
  await click("全覆盖研究");
  await page.getByLabel("研究范围").selectOption("selection");
  await page.getByLabel("研究题目").fill(task.topic);
  await page.getByLabel("中英检索词").fill("handoff");
  await click("创建任务");
  assert.equal(steps,0);
  await page.getByLabel("每批篇数").selectOption("1");
  await click("开始筛查");
  await click("暂停");
  release();
  await page.getByText("已暂停 · 1 / 2 篇").waitFor();
  await page.reload();
  await click("全覆盖研究");
  await page.getByText("已暂停 · 1 / 2 篇").waitFor();
  assert.equal(steps,1);
  await page.getByLabel("每批篇数").selectOption("1");
  await click("继续筛查");
  await click("研究报告");
  const [saved]=await Promise.all([page.waitForEvent("download"),click("导出 Markdown")]);
  assert.equal(await readFile(await saved.path(),"utf8"),markdown);
  await page.setViewportSize({width:360,height:640});
  await click("短引命中 1");
  await page.locator(".cv-paper summary").click();
  assert.ok(await page.locator(".cv-dialog").evaluate(d=>[d,...d.querySelectorAll(".cv-body, article")].every(el=>el.scrollWidth<=el.clientWidth+1)));
  await click("回查第 2 页");
  assert.deepEqual(await page.evaluate(()=>window.jump),["a",2,"passage"]);
  assert.equal(steps,2);
  assert.deepEqual(errors,[]);
  console.log("Coverage UI check OK. Selection, pause and refresh, explicit resume, Markdown download and mobile PDF navigation.");
} finally {
  await browser?.close();
  await server?.close();
  await rm(root,{recursive:true,force:true});
}

// Synthetic libraries and intercepted traffic only. Never runs a user's MCP process or touches the OS clipboard.
import assert from "node:assert/strict";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root=await mkdtemp(join(tmpdir(),"desk-agent-ui-"));
let server,browser;
try {
  server=await createServer({
    configFile:false,cacheDir:join(root,"cache"),logLevel:"error",esbuild:{jsx:"automatic"},
    server:{host:"127.0.0.1",port:0,watch:null,hmr:false},
    plugins:[{name:"agent-ui-fixture",enforce:"pre",transform(_,id){
      if (id.endsWith("/src/main.tsx")) return `
        import { createRoot } from "react-dom/client";
        import { StrictMode } from "react";
        import AgentDesk from "./AgentDesk";
        import "./base.css";
        const root=createRoot(document.getElementById("root"));
        window.switchDesk=library=>root.render(<StrictMode><div className="dialog">
          <AgentDesk libraryId={library}/>
        </div></StrictMode>);
        window.switchDesk("first");`;
    }}],
  });
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  browser=await chromium.launch(process.env.BROWSER_PATH
    ? {executablePath:process.env.BROWSER_PATH} : {channel:process.env.YDT_BROWSER || "msedge"});
  const page=await browser.newPage({serviceWorkers:"block"});
  page.setDefaultTimeout(9000);
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.pasted=text}}});
  });
  const errors=[],checks=[];
  page.on("pageerror",e=>errors.push(e.message));
  const prompts=["检索问答","全覆盖","想法验证"].map(title=>({title,text:title+" 示例"}));
  const tasks=["slow","active"].map(task=>({task,topic:"Demo "+task+" "+("a".repeat(100)),total:4,processed:3,completed:false}));
  let revision=1,release;
  const gate=new Promise(resolve=>{release=resolve});
  const markdown=n=>"# Mock "+n+"\n\n"+("b".repeat(200));
  const config=(library,task="")=>({
    task,tasks:library==="first"?tasks:[],prompts,
    toml:"[mcp_servers.mock]\nlibrary = "+JSON.stringify(library)+"\ntask = "+JSON.stringify(task),
    json:JSON.stringify({library,task}),
  });
  await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin===origin && !url.pathname.startsWith("/api/")) return route.continue();
    if (url.origin!==origin || !url.pathname.startsWith("/api/knowledge/agent/") ||
        req.headers()["x-research-workspace"]!=="knowledge-agent" || req.method()!=="POST"){
      errors.push("Unexpected request "+url.pathname);
      return route.abort();
    }
    const body=req.postDataJSON();
    const {library,task}=body;
    if (library==="second" && "task" in body) errors.push("Retained previous library scope");
    const action=url.pathname.split("/").at(-1);
    if (action==="config"){
      if (task==="slow") await gate;
      return route.fulfill({json:config(library,task)});
    }
    if (action==="check"){
      checks.push(body);
      return route.fulfill({json:{task,version:"fixture",tools:7,prompts:3,papers:9,generatedAt:1}});
    }
    if (action==="report" && library==="first" && task==="active"){
      return route.fulfill({json:{...tasks[1],library,generatedAt:1,reviewed:2,verified:1,high:1,indirect:1,
        insufficient:0,findings:1,revision,markdown:markdown(revision)}});
    }
    errors.push("Invalid request "+action);
    return route.abort();
  });
  const click=name=>page.getByRole("button",{name,exact:true}).click();
  const copied=text=>page.waitForFunction(value=>window.pasted===value,text);
  const scope=page.getByLabel("访问范围");
  const preview=page.getByLabel("MCP 配置");
  await page.goto(origin);
  await click("连接科研 Agent");
  await click("复制只读配置");
  await copied(config("first").toml);
  assert.deepEqual(checks,[]);
  await click("连接自检");
  await page.getByText(/本机自检通过/).waitFor();
  assert.deepEqual(checks,[{library:"first"}]);
  for (const {title,text} of prompts){
    await page.getByText(title,{exact:true}).click();
    await click("复制提示词");
    await copied(text);
    await page.getByText(title,{exact:true}).click();
  }
  const waiting=page.waitForRequest(req=>req.url().endsWith("/config") && req.postDataJSON().task==="slow");
  await scope.selectOption("slow");
  await waiting;
  await scope.selectOption("active");
  await click("通用 JSON");
  release();
  await click("复制任务配置");
  await copied(config("first","active").json);
  await click("连接自检");
  await page.getByText(/本机自检通过/).waitFor();
  assert.deepEqual(checks[1],{library:"first",task:"active"});
  await click("复制续研指令");
  await page.waitForFunction(()=>window.pasted.includes("active") && window.pasted.includes("desk_task_status"));
  await page.getByText("查看 Markdown 报告").click();
  await page.getByText(/# Mock 1/).waitFor();
  revision++;
  await click("刷新报告");
  await page.getByText(/修订 2/).waitFor();
  const [download]=await Promise.all([page.waitForEvent("download"),click("下载 Markdown")]);
  assert.equal(await readFile(await download.path(),"utf8"),markdown(revision));
  await page.setViewportSize({width:360,height:640});
  await page.evaluate(()=>document.documentElement.dataset.theme="dark");
  await page.getByText("查看 Markdown 报告").click();
  await page.getByText("查看续研指令").click();
  assert.ok(await page.locator(".dialog").evaluate(el=>[el,...el.querySelectorAll(".ad-root,section,pre")].every(node=>node.scrollWidth<=node.clientWidth+1)));
  assert.equal(await preview.textContent(),config("first","active").json);
  await page.evaluate(()=>window.switchDesk("second"));
  await preview.waitFor({state:"detached"});
  await click("连接科研 Agent");
  await page.getByText(/还没有研究任务/).waitFor();
  assert.equal(await scope.inputValue(),"");
  assert.equal(await preview.textContent(),config("second").toml);
  assert.equal(await page.getByRole("button",{name:"下载 Markdown"}).count(),0);
  assert.deepEqual(errors,[]);
  console.log("Agent desk OK: explicit probe, prompts, copy, scoped permissions, report, race, narrow dark mode, library switch.");
} finally {
  await browser?.close();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

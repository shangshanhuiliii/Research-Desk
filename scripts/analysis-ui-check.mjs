import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { handleAnalysis } from "./analysis.mjs";
import { handleReadings } from "./readings.mjs";

const library = randomUUID();
const harness = `
  import "/src/base.css";
  import {createRoot} from "react-dom/client";
  import {digest,verifyAndStoreFile} from "/src/storage.ts";
  import AnalysisTasks from "/src/AnalysisTasks.tsx";
  const libraryId = "${library}", ws = {papers:[],files:{},reading:{}};
  window.ws = ws;
  for(let i=0; i<3; i++){
    const pdf = new Blob(["%PDF-1.7 fixture"+i]);
    const hash = await digest(pdf);
    await verifyAndStoreFile(libraryId,hash,pdf);
    ws.papers.push({id:String(i),title:"Example "+i, abstract:"Author abstract "+i, files:[hash]});
    ws.files[hash]={name:"sample-"+i+".pdf",hash,pages:1};
  }
  createRoot(document.querySelector("main")).render(
    <AnalysisTasks libraryId={libraryId} ws={ws} ids={["0","1","2"]} change={f=>f(ws)}
      notify={()=>{}} onClose={()=>{}}/>);
`;
const root = await mkdtemp(join(tmpdir(), "ydt-analysis-ui-"));
process.env.YDT_PDF_ROOT = root;
const server = await createServer({
  configFile:false, logLevel:"error", cacheDir:join(root,"cache"), esbuild:{ jsx:"automatic" },
  optimizeDeps:{include:["react","react/jsx-runtime","react-dom/client","lucide-react"]},
  server:{host:"127.0.0.1",port:0,hmr:false,watch:null},
  plugins:[{
    name:"mock-readings",
    configureServer(server){
      server.middlewares.use(handleAnalysis);
      server.middlewares.use(handleReadings);
      server.middlewares.use((req,res,next)=>req.url==="/fixture" ?
        res.writeHead(200,{"Content-Type":"text/html"}).end('<main></main><script type="module" src="/fixture.jsx"></script>') : next());
    },
    resolveId(id){ if(id==="/fixture.jsx")return id; },
    load(id){ if(id==="/fixture.jsx")return harness; },
  }],
});
let browser, release, calls=0;
const original = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.equal(url,"http://127.0.0.1:3425/v1/responses");
  const { model } = JSON.parse(init.body);
  if(++calls===1) await new Promise(resolve => { release=resolve; });
  return Response.json({model,status:"completed",output_text:
    "## 摘要中译\n测试摘要\n## 论文概览\n测试概览\n## 论文解析\n### 研究背景\n测试正文\n### 分类建议\n主类：测试",
    usage:{input_tokens:102,output_tokens:21}});
};
try {
  await server.listen();
  browser = await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {channel:"msedge"});
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  const origin = server.resolvedUrls.local[0];
  await page.route("**/*", route=>route.request().url().startsWith(origin) ? route.continue() : route.abort());
  page.setDefaultTimeout(7000);
  page.on("pageerror", err=>console.error(err));
  const button = name=>page.getByRole("button",{name});
  await page.goto(origin+"fixture");
  await page.getByLabel("本轮请求上限").fill("3");
  await button("预览发送内容").click();
  await button("确认发送 3 份").click();
  await button("暂停队列").click();
  for(let i=0; !release && i<50; i++) await page.waitForTimeout(50);
  assert.equal(calls,1);
  release();
  await page.getByText(/队列已暂停。已保存 1 篇/).waitFor();
  const docs = await page.evaluate(()=>Object.values(window.ws.papers[0].readings)[0]);
  assert.equal(docs.overview,"测试概览");
  assert.ok(docs.abstract.includes("Author abstract 0") && docs.abstract.includes("测试摘要"));
  assert.ok(docs.analysis.includes("测试正文") && docs.analysis.includes("主类：测试"));
  await page.reload();
  await page.getByLabel("并发").fill("2");
  assert.equal(calls,1);
  await button("预览发送内容").click();
  await button("确认发送 2 份").click();
  await page.getByText(/本轮结束。已保存 2 篇/).waitFor();
  assert.equal(calls,3);
  await page.setViewportSize({width:390,height:800});
  await button("调用记录").click();
  await page.getByText(/当前库共 3 次/).waitFor();
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  console.log("OK: isolated UI, manual start, pause, persisted selection, skip existing, parallel resume, save and usage");
} finally {
  release?.();
  globalThis.fetch=original;
  await browser?.close();
  await server.close();
  await rm(root,{recursive:true,force:true});
}

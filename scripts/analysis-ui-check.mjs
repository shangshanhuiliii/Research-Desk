import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";
import { handleAnalysis } from "./analysis.mjs";
import { handleReadings } from "./readings.mjs";

const library = randomUUID(), safetyLibrary = randomUUID();
const sample=await PDFDocument.create();
for(const n of [1,2,3,4])sample.addPage([280,390]).drawText("Figure "+n,{x:20,y:310,size:16});
const encoded=await sample.saveAsBase64();
const inputsLibrary=randomUUID();
const harness = `
  import "/src/base.css";
  import {createRoot} from "react-dom/client";
  import {digest,verifyAndStoreFile} from "/src/storage.ts";
  import AnalysisTasks from "/src/AnalysisTasks.tsx";
  import LabelReview from "/src/LabelReview.tsx";
  import BriefResults from "/src/BriefResults.tsx";
  const params = new URLSearchParams(location.search), safety = params.has("safety");
  const inputs=params.has("inputs");\n  const libraryId = inputs?"${inputsLibrary}":safety ? "${safetyLibrary}" : "${library}", ws = {papers:[],files:{},reading:{}};
  window.ws = ws;
  for(let i=0; i<(safety?5:3); i++){
    const pdf = inputs&&i===1 ? new Blob([Uint8Array.from(atob("${encoded}"),c=>c.charCodeAt(0))]) : new Blob(["%PDF-1.7 fixture"+(safety?"-safety":"")+i]);
    const hash = await digest(pdf);
    await verifyAndStoreFile(libraryId,hash,pdf);
    ws.papers.push({id:String(i),title:"Example "+i, abstract:"Author abstract "+i, files:[hash]});
    ws.files[hash]={name:"sample-"+i+".pdf",hash,pages:1};
  }
  if(inputs){
    const [one,two]=ws.papers.map(p=>ws.files[p.files[0]]);
    const heading="Example 0. The original study text with enough readable words for testing the title and methods. ";
    Object.assign(one,{indexing:"ready",texts:[heading.repeat(12)+"\\n1\\n2\\n3\\n4\\n5\\n6\\n7\\n8\\n9\\n10\\n11\\n12\\n"+"\\uE000".repeat(7)+"\\narXiv:2412.12345v2 [cs.AI]"],arxiv:"2412.12345"});
    Object.assign(two,{indexing:"ready",pages:4,texts:[heading.replace("Example 0","Example 1"),"",heading+"Table 1. Comparative results",heading+"Ablation study"]});
  }
  if (params.has("brief")) {
    const p=ws.papers[0], hash=p.files[0];
    p.tags=["user tag"];
    p.category="已确认分类";
    window.review=()=>{
      document.querySelector(".analysis-tasks").close();
      const area=createRoot(document.body.appendChild(document.createElement("div")));
      area.render(<LabelReview ids={[p.id]} ws={ws} change={f=>f(ws)} notify={()=>{}}
        close={()=>area.render(<BriefResults paper={p} hash={hash}/>)} />);
    };
    p.readings={[hash]:{analysis:"Full draft",revision:"already-read"}};
    ws.notes=[
      {id:"md-"+hash+"-guide",paperId:p.id,guideOriginal:"# Note\\n- 博主 · WebAgentLab\\n- [小红书原帖](https://www.xiaohongshu.com/explore/123456789012345678901234)\\n## 笔记正文\\nPublic guide example",body:"# Note\\n- 博主 · WebAgentLab\\n- [小红书原帖](https://www.xiaohongshu.com/explore/123456789012345678901234)\\n## 笔记正文\\nPublic guide example"+" PRIVATE_APPEND"},
      {id:"md-"+hash+"-private",paperId:p.id,body:"Private companion"},
      {id:"private",paperId:p.id,body:"Personal data"}
    ];
  }
  const versionTest = location.search === "?version";
  if(versionTest){
    const paper=ws.papers[1], selected=paper.files[0];
    paper.files.unshift(ws.papers[0].files[0]);
    paper.readings={[selected]:{analysis:"already read",revision:"existing-version"}};
    window.open=(url)=>{window.opened=url;return {};};
  }
  createRoot(document.querySelector("main")).render(
    <AnalysisTasks libraryId={libraryId} ws={ws} initialPrompt={versionTest?"比较所有对照实验":undefined}
      initialHash={versionTest?ws.papers[1].files[1]:undefined}
      ids={versionTest?["1"]:params.has("history")?[]:ws.papers.map(p=>p.id)} change={f=>f(ws)}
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
      server.middlewares.use((req,res,next)=>req.url.split("?")[0]==="/fixture" ?
        res.writeHead(200,{"Content-Type":"text/html"}).end('<main></main><script type="module" src="/fixture.jsx"></script>') : next());
    },
    resolveId(id){ if(id==="/fixture.jsx")return id; },
    load(id){ if(id==="/fixture.jsx")return harness; },
  }],
});
let browser, release, calls=0, recoveredGateway=false;
const sent=[], deliveries=[];
const original = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.equal(url,"http://127.0.0.1:3425/v1/responses");
  const { model,input } = JSON.parse(init.body);
  const content=input[0].content;
  if (model==="fixture/materials"){
    deliveries.push(content);
    const i=deliveries.length-1;
    return Response.json({model,status:"completed",output_text:"论文原题：\nExample "+i+"\n## 论文概览\n模拟概览\n## 论文解析\n模拟方法"});
  }
  if(content[0].type==="input_text"){
    calls++;
    assert.deepEqual(content.map(x=>x.type),["input_text","input_text"]);
    sent.push(content[0].text);
    const output_text=content[1].text.includes("导读增强")
      ?"## 导读增强\n未读全文。根据摘要与导读梳理研究动机、核心问题和机制。证据边界和对照结果需要进一步核查。\n### 分类建议\n主类：协作机制"
      :content[1].text.includes("研究价值分析")
      ?"## 研究价值分析\n摘要提示存在误差，建议阅读原文中的基线设置和消融。未见全文，尚不确定是否有足够证据。"
      :"### 分类建议\n主类：待审核方向\n研究主题：界面元素";
    return Response.json({model,status:"completed",output_text});
  }
  sent.push(input[0].content[1].text);
  if(++calls===1) await new Promise(resolve => { release=resolve; });
  return Response.json({model,status:"completed",output_text:model==="fixture/unreadable" && !recoveredGateway
    ? "## 论文概览\n无法读取 PDF，只收到 [attachment application/pdf]。\n## 论文解析\n无法读取。"
    : "## 摘要中译\n测试摘要\n## 论文概览\n测试概览\n## 论文解析\n### 研究背景\n测试正文\n### 分类建议\n主类：测试",
    usage:{input_tokens:102,output_tokens:21}});
};
try {
  await server.listen();
  browser = await chromium.launch(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {channel:"msedge"});
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  const origin = server.resolvedUrls.local[0];
  await page.route("**/*", route=>route.request().url().startsWith(origin) ? route.continue() : route.abort());
  page.setDefaultTimeout(12000);
  page.on("pageerror", err=>console.error(err));
  const button = name=>page.getByRole("button",{name});
  const paper = i=>page.getByRole("checkbox",{name:"选择文献 Example "+i,exact:true});
  const all = page.getByRole("checkbox",{name:"全选本次文献"});
  const plans=[], runs=[];
  page.on("request", req=>{
    if(req.url().endsWith("/api/analysis/preview")) plans.push(req.postDataJSON());
    if(req.url().includes("/api/analysis/run/")) runs.push(req.url().split("/").at(-1));
  });
  await page.goto(origin+"fixture");
  await button("标准解析").waitFor();
  assert.equal(await button("标准解析").getAttribute("aria-pressed"),"true");
  assert.ok(!await page.getByRole("checkbox",{name:"图表解读"}).isChecked());
  await button("深度教学").click();
  assert.ok(await page.getByRole("checkbox",{name:"图表解读"}).isChecked());
  await button("标准解析").click();
  const timeout = page.getByLabel("单篇超时（分钟）");
  assert.equal(await timeout.inputValue(),"15");
  await timeout.fill("61");
  assert.ok(await button("预览发送内容").isDisabled());
  await timeout.fill("22");
  await page.getByLabel("本轮请求上限").fill("3");
  assert.ok(await all.isChecked());
  await button("清空").click();
  assert.ok(await button("预览发送内容").isDisabled());
  await paper(2).check();
  await paper(0).check();
  assert.ok(await all.evaluate(el=>el.indeterminate));
  await button("预览发送内容").click();
  await button("确认发送 2 份").waitFor();
  const hashes = await page.evaluate(()=>window.ws.papers.map(p=>p.files[0]));
  assert.deepEqual(plans.at(-1).files.map(f=>f.hash),[hashes[0],hashes[2]]);
  assert.equal(plans.at(-1).limit,2);
  assert.equal(plans.at(-1).timeoutMinutes,22);
  await page.getByText(/单篇超时 22 分钟/).waitFor();
  assert.equal(plans.at(-1).directions.length,12);
  await paper(0).uncheck();
  assert.equal(await button("确认发送").count(),0);
  await button("仅选 Example 1").click();
  assert.ok(await paper(1).isChecked());
  assert.ok(!await paper(2).isChecked());
  await button("预览发送内容").click();
  await button("确认发送 1 份").waitFor();
  assert.deepEqual(plans.at(-1).files.map(f=>f.hash),[hashes[1]]);
  await all.check();
  assert.equal(await button("确认发送").count(),0);
  assert.equal(calls,0);
  await button("预览发送内容").click();
  await button("确认发送 3 份").click();
  // This scenario pauses an in-flight request, not an unstarted queue.
  for(let i=0; !release && i<200; i++) await page.waitForTimeout(50);
  assert.ok(release, "mock request did not start");
  await button("暂停队列").click();
  assert.ok(await all.isDisabled());
  assert.ok(await paper(0).isDisabled());
  assert.ok(await button("仅选 Example 1").isDisabled());
  assert.equal(calls,1);
  release();
  await page.getByText(/队列已暂停。已保存 1 篇/).waitFor();
  const docs = await page.evaluate(()=>Object.values(window.ws.papers[0].readings)[0]);
  assert.equal(docs.overview,"测试概览");
  assert.ok(docs.abstract.includes("Author abstract 0") && docs.abstract.includes("测试摘要"));
  assert.ok(docs.analysis.includes("测试正文") && docs.analysis.includes("主类：测试"));
  await button("打开研读文档").first().waitFor();
  assert.match(sent[0],/## 论文解析/);
  assert.doesNotMatch(sent[0],/### 图表解读|### 潜在研究机会|## 摘要中译/);
  assert.equal(docs.profile,"standard");
  assert.equal(plans.at(-1).profile,"standard");
  assert.match(sent[0],/当前文献库的一级研究方向/);
  assert.equal(await page.evaluate(()=>window.ws.directions.length),13);
  assert.equal(await page.evaluate(()=>window.ws.directions.at(-1).name),"测试");
  await page.reload();
  assert.equal(await timeout.inputValue(),"22");
  await page.getByLabel("并发").fill("2");
  assert.equal(calls,1);
  await button("预览发送内容").click();
  await button("确认发送 2 份").click();
  await page.getByText(/本轮结束。已保存/).waitFor();
  assert.match(await page.locator(".analysis-tasks").innerText(),/本轮结束。已保存 2 篇/);
  assert.equal(calls,3);
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button("调用记录").click();
  await page.getByText(/当前库共 3 次/).waitFor();
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  // Simulate losing the browser index, one missing draft, and an existing external edit.
  const {writeFile,rename}=await import("node:fs/promises");
  const {createHash}=await import("node:crypto");
  const folder=i=>join(root,library,createHash("sha256").update(String(i)).digest("hex"),"readings",hashes[i]);
  await rename(folder(0),folder(0)+"-aside");
  await writeFile(join(folder(1),"analysis.md"),"External edit","utf8");
  await page.goto(origin+"fixture?history");
  await page.getByText(/当前库共 3 次/).waitFor();
  await button("补存缺失解析稿").click();
  await page.getByText(/本机补存 1 篇，同步已有稿 2 篇，待核查 0 篇/).waitFor();
  const recovered=await page.evaluate(()=>window.ws.papers.map(p=>p.readings[p.files[0]].analysis));
  assert.match(recovered[0],/测试正文/);
  assert.equal(recovered[1],"External edit");
  assert.equal(calls,3);
  assert.equal(await button("补存缺失解析稿").count(),0);
  assert.equal(await button("预览发送内容").count(),0);
  await button("继续上次的列表").click();
  assert.ok(await all.isChecked());
  await paper(0).uncheck();
  await page.getByLabel("跳过已有解析").uncheck();
  await button("预览发送内容").click();
  await button("允许此篇重新计费").first().waitFor();
  assert.equal(await button("确认发送 0 份").count(),0);
  assert.equal(await button("允许重试").count(),0);
  assert.deepEqual(plans.at(-1).files.map(f=>f.hash),hashes.slice(1));
  assert.equal(await button("允许此篇重新计费").count(),2);
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button("返回调整").click();
  await button("深度教学").click();
  await page.getByLabel("仅升级低层级全文稿").check();
  await button("预览发送内容").click();
  await button("确认发送 2 份").waitFor();
  assert.equal(plans.at(-1).profile,"deep");
  assert.equal(calls,3);
  await button("确认发送 2 份").click();
  await page.getByText(/本轮结束。已保存 2 篇/).waitFor();
  assert.equal(await page.evaluate(()=>window.ws.papers[1].readings[window.ws.papers[1].files[0]].profile),"deep");
  await button("预览发送内容").click();
  await page.getByText(/没有可升级的低层级全文稿/).waitFor();
  assert.equal(calls,5);
  await page.goto(origin+"fixture?version");
  assert.equal(await page.getByLabel("附件版本 Example 1").inputValue(),
    await page.evaluate(()=>window.ws.papers[1].files[1]));
  assert.equal(await button("继续上次的列表").count(),0);
  assert.equal(await page.getByRole("checkbox",{name:/选择文献/}).count(),1);
  assert.equal(await page.getByLabel("每篇附加任务").inputValue(),"比较所有对照实验");
  assert.ok(await page.getByLabel("跳过已有解析").isChecked());
  await button("预览发送内容").click();
  await page.getByText(/全部所选版本均有解析稿/).waitFor();
  await button("打开研读文档").click();
  const params=new URLSearchParams(new URL(await page.evaluate(()=>window.opened)).hash.slice(1));
  assert.equal(params.get("study"),"1");
  assert.equal(params.get("section"),"analysis");
  assert.match(params.get("revision"),/^[a-f0-9]{64}$/); // Disk supersedes the stale browser index.
  assert.equal(params.get("edition"),await page.getByLabel("附件版本 Example 1").inputValue());
  await page.getByLabel("跳过已有解析").uncheck();
  await page.getByLabel("每篇附加任务").fill("");
  await button("预览发送内容").click();
  await button("允许此篇重新计费").waitFor();
  assert.equal(await button("确认发送 0 份").count(),0);
  await button("允许此篇重新计费").click();
  await button("确认发送 1 份").waitFor();
  assert.equal(calls,5);
  await button("返回调整").click();
  await page.getByLabel("每篇附加任务").fill("比较所有对照实验");
  await page.locator(".at-options summary").filter({hasText:"编辑精读提示词"}).click();
  await button("复现研读").click();
  assert.match(await page.getByLabel("精读提示词").inputValue(),/最小复现/);
  await button("快速精读").click();
  assert.match(await page.getByLabel("精读提示词").inputValue(),/简洁/);
  await button("自定义模板").click();
  await page.getByLabel("精读提示词").fill("给出可执行路线");
  for(const name of ["摘要中译","图表解读","潜在研究机会","分类建议"])
    await page.getByRole("checkbox",{name}).uncheck();
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button("预览发送内容").click();
  const body=await page.locator(".at-inspect pre").textContent();
  assert.match(body,/## 论文概览[\s\S]*## 论文解析[\s\S]*给出可执行路线[\s\S]*比较所有对照实验/);
  assert.doesNotMatch(body,/摘要中译|图表解读|潜在研究机会|分类建议/);
  assert.equal(calls,5);
  await button("确认发送 1 份").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  assert.equal(calls,6);
  assert.equal(sent[5],body);
  assert.equal(plans.at(-1).directions,undefined);
  await page.goto(origin+"fixture");
  await page.getByLabel("跳过已有解析").uncheck();
  await page.getByLabel("每篇附加任务").fill("只核对勾选的论文");
  await button("仅选 Example 2").click();
  await button("预览发送内容").click();
  await button("确认发送 1 份").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  assert.equal(calls,7);
  assert.equal(runs.at(-1),hashes[2]);
  await page.goto(origin+"fixture?history");
  await button("继续上次的列表").click();
  assert.ok(await paper(2).isChecked());
  assert.equal(await page.getByRole("checkbox",{name:/选择文献/}).count(),1);
  // A fresh library receives HTTP-success placeholders even though the sections look valid.
  await page.goto(origin+"fixture?safety");
  await page.getByLabel("Responses 模型").fill("fixture/unreadable");
  await page.getByLabel("本轮请求上限").fill("5");
  await page.getByLabel("并发").fill("1");
  const isolatedHashes=await page.evaluate(()=>window.ws.papers.map(p=>p.files[0]));
  const start=calls, beforeRuns=runs.length;
  await button("预览发送内容").click();
  await button("确认发送 5 份").click();
  await page.getByRole("status").filter({hasText:/暂停/}).waitFor();
  assert.equal(calls,start+3);
  assert.deepEqual(runs.slice(beforeRuns),isolatedHashes.slice(0,3));
  assert.equal(await page.evaluate(()=>window.ws.papers.some(p=>p.readings?.[p.files[0]])),false);
  const diskFiles=await readdir(join(root,safetyLibrary),{recursive:true});
  assert.ok(!diskFiles.some(file=>file.endsWith(".md")));

  // Reload from the ledger alone. Unusable replies are inspectable but never restorable.
  await page.goto(origin+"fixture?safety&history");
  await page.getByText(/当前库共 3 次/).waitFor();
  assert.equal(await button("补存缺失解析稿").count(),0);
  await button("筛选异常文献").click();
  await button("原始回答").first().click();
  await page.locator("pre").filter({hasText:"[attachment application/pdf]"}).waitFor();
  assert.equal(await button("用此回答恢复解析稿").count(),0);
  await button("重新解析异常文献").click();
  async function selected() {
    await paper(0).waitFor();
    return page.getByRole("checkbox",{name:/选择文献/,checked:true}).evaluateAll(
      boxes=>boxes.map(box=>box.getAttribute("aria-label")).sort());
  }
  assert.deepEqual(await selected(),["选择文献 Example 0","选择文献 Example 1","选择文献 Example 2"]);
  // Same model, same prompt, no draft. One action rebuilds a billable preview;
  // no PDF leaves the client before the user confirms. Changing limits revokes it.
  await button("预览发送内容").click();
  await button("允许重试 3 篇并预览").click();
  await button("确认发送 3 份").waitFor();
  assert.equal(calls,start+3);
  assert.equal(new Set(plans.at(-1).files.map(f=>f.repeat)).size,3);
  assert.equal(await page.getByText("将重发",{exact:true}).count(),3);
  await button("返回调整").click();
  await page.getByLabel("本轮请求上限").fill("1");
  await button("预览发送内容").click();
  await button("允许重试 3 篇并预览").click();
  await button("确认发送 1 份").waitFor();
  assert.equal(await page.getByText("将重发",{exact:true}).count(),1);
  assert.equal(calls,start+3);
  await button("返回调整").click();
  await page.getByLabel("本轮请求上限").fill("5");
  await page.getByLabel("Responses 模型").fill("fixture/readable");
  await button("仅选 Example 1").click();
  await button("预览发送内容").click();
  await button("确认发送 1 份").waitFor();
  assert.equal(calls,start+3);
  assert.deepEqual(plans.at(-1).files.map(f=>f.hash),[isolatedHashes[1]]);
  await button("确认发送 1 份").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  await page.reload();
  await page.getByText(/当前库共 4 次/).waitFor();
  await button("筛选异常文献").click();
  await button("重新解析异常文献").click();
  assert.deepEqual(await selected(),["选择文献 Example 0","选择文献 Example 2"]);
  assert.equal(calls,start+4);
  await page.getByLabel("Responses 模型").fill("fixture/unreadable");
  await button("预览发送内容").click();
  await button("仅允许此篇重试并预览").first().click();
  await button("确认发送 1 份").waitFor();
  await button("允许重试 1 篇并预览").click();
  await button("确认发送 2 份").waitFor();
  assert.equal(calls,start+4);
  recoveredGateway=true;
  await button("确认发送 2 份").click();
  await page.getByText(/本轮结束。已保存 2 篇/).waitFor();
  assert.equal(calls,start+6);
  assert.deepEqual(runs.slice(-2).sort(),[isolatedHashes[0],isolatedHashes[2]].sort());
  await page.reload();
  await page.getByText(/当前库共 6 次/).waitFor();
  assert.equal(await button("重新解析异常文献").count(),0);
  await page.goto(origin+"fixture?brief");
  await button("仅选 Example 0").click();
  const beforeBrief=calls;
  await button("快速分类").click();
  await button("预览发送内容").click();
  await page.getByText(/核对文字材料/).click();
  const material=await page.locator(".at-paper pre").innerText();
  assert.match(material,/Author abstract 0/);
  assert.match(material,/Public guide example/);
  assert.doesNotMatch(material,/PRIVATE_APPEND/);
  assert.doesNotMatch(material,/Full draft|Personal|Private|xiaohongshu/);
  assert.equal(calls,beforeBrief);
  await button("确认发送 1 份文字材料").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  assert.equal(sent.at(-1),material);
  const labels=await page.evaluate(async()=>{
    const { suggestions }=await import("/src/atlasLabels.ts");
    const p=window.ws.papers[0];
    return [p.category,p.tags,suggestions(p)[0].rows[0].names];
  });
  assert.deepEqual(labels,["已确认分类",["user tag"],["待审核方向"]]);
  await button("预览发送内容").click();
  await page.getByText(/已有本模式结果的论文默认跳过/).waitFor();
  await button("研究价值分析").click();
  await button("预览发送内容").click();
  await button("确认发送 1 份文字材料").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  assert.equal(calls,beforeBrief+2);
  assert.deepEqual(await page.evaluate(()=>{
    const p=window.ws.papers[0],h=p.files[0];
    return [Object.keys(p.briefs[h]).sort(),p.readings[h].analysis];
  }),[["classify","value"],"Full draft"]);
  await button("导读增强").click();
  await button("预览发送内容").click();
  await button("确认发送 1 份文字材料").click();
  await page.getByText(/本轮结束。已保存 1 篇/).waitFor();
  assert.equal(plans.at(-1).profile,"digest");
  assert.equal(sent.at(-1),material);
  assert.equal(await page.evaluate(()=>window.ws.papers[0].briefs[window.ws.papers[0].files[0]].digest.text.includes("未读全文")),true);
  await button("全文精读").click();
  await button("预览发送内容").click();
  await page.getByText(/全部所选版本均有解析稿/).waitFor();
  assert.equal(calls,beforeBrief+3);
  await page.evaluate(()=>window.review());
  await page.getByLabel("研究主题",{exact:true}).check();
  await button("保存所选").click();
  await page.getByText("研究价值分析 · 待原文核实",{exact:true}).click();
  const [download]=await Promise.all([page.waitForEvent("download"),button("导出研究价值分析 Markdown").click()]);
  assert.match(download.suggestedFilename(),/研究价值分析\.md$/);
  assert.deepEqual(await page.evaluate(()=>{
    const p=window.ws.papers[0];
    return [p.category,p.tags,p.briefs[p.files[0]].classify.reviewed];
  }),["已确认分类",["user tag","界面元素"],true]);
  await page.goto(origin+"fixture?inputs");
  assert.equal(await button("标准解析").getAttribute("aria-pressed"),"true");
  assert.equal(await button("智能选择").getAttribute("aria-pressed"),"true");
  await page.getByLabel("Responses 模型").fill("fixture/materials");
  await page.getByLabel("本轮请求上限").fill("3");
  await button("逐页全文").click();
  await button("深度教学").click();
  assert.equal(await button("逐页全文").getAttribute("aria-pressed"),"true");
  await button("预览发送内容").click();
  await button("确认发送 1 份").waitFor();
  assert.equal(plans.at(-1).profile,"deep");
  assert.equal(plans.at(-1).files[0].inputKind,"text");
  assert.equal(await page.getByText("材料不符",{exact:true}).count(),2);
  await button("返回调整").click();
  await button("arXiv 在线读取").click();
  await button("预览发送内容").click();
  await button("确认发送 1 份").waitFor();
  await page.getByText("https://arxiv.org/pdf/2412.12345v2",{exact:true}).waitFor();
  assert.equal(plans.at(-1).files[0].arxiv,"2412.12345v2");
  await button("返回调整").click();
  await button("完整 PDF").click();
  await button("预览发送内容").click();
  await button("确认发送 3 份").waitFor();
  assert.ok(plans.at(-1).files.every(f=>f.inputKind==="pdf"));
  await button("返回调整").click();
  await button("全文＋关键页图").click();
  await button("预览发送内容").click();
  await button("确认发送 2 份").waitFor();
  assert.deepEqual(plans.at(-1).files[1].imagePages,[2,3,4]);
  await button("返回调整").click();
  await button("标准解析").click();
  await button("智能选择").click();
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button("预览发送内容").click();
  await button("确认发送 3 份").waitFor();
  assert.deepEqual(plans.at(-1).files.map(f=>f.inputKind),["text","illustrated","pdf"]);
  assert.deepEqual(plans.at(-1).files[1].imagePages,[2]);
  assert.match(plans.at(-1).prompt,/同一行|不在冒号后换行/);
  assert.match(plans.at(-1).prompt,/单项增益/);
  assert.match(plans.at(-1).prompt,/唯一定位/);
  await button("核对发送材料").nth(1).click();
  const picture=page.getByAltText("随全文发送的第 2 页");
  await picture.waitFor();
  const url=await picture.getAttribute("src");
  assert.match(url,/^data:image\/jpeg;base64,/);
  assert.ok(await page.locator(".at-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(deliveries.length,0);
  await button("确认发送 3 份").click();
  await page.getByText(/本轮结束。已保存 3 篇/).waitFor();
  assert.equal(deliveries.length,3);
  assert.deepEqual(deliveries[0].map(i=>i.type),["input_text","input_text"]);
  assert.match(deliveries[0][0].text,/^\[PDF 第 1 页\]\nExample 0/);
  assert.equal(deliveries[1][2].image_url,url);
  assert.ok(deliveries[2][0].file_data.startsWith("data:application/pdf;base64,"));
  assert.ok(await page.evaluate(()=>window.ws.papers.every(p=>p.readings[p.files[0]].profile==="standard")));
  console.log("OK: separate depth/input, smart per-file selection, mobile, image preview matches actual JPEG, model title on next line");
  console.log("OK: text-only preview, private notes excluded, independent results, reviewed tags and Markdown export");
  console.log("OK: isolated UI, quality pause, explicit retry, selection, preview invalidation, explicit resume, manual start, pause, parallel resume, templates, extra task, edition, skip, repeat guard, prompt parity, reader link");
} finally {
  release?.();
  globalThis.fetch=original;
  await browser?.close();
  await server.close();
  await rm(root,{recursive:true,force:true});
}

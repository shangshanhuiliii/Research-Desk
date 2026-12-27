import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, readdir, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { handleAnalysis } from "./analysis.mjs";
import { splitAnalysis } from "../src/analysisMarkdown.mjs";
import { directionPrompt, seedDirections, proposedDirection, labelLines } from "../src/directionRules.mjs";

const answer="## **论文概览**\r\n简要\r\n## 论文解析\r\n正文\r\n### 分类建议\r\n主类：测试";
const docs=splitAnalysis(answer,"Abstract");
assert.equal(docs.raw,answer);
assert.equal(docs.abstract,"## 作者摘要\n\nAbstract");
assert.equal(docs.overview,"简要");
assert.equal(docs.analysis,"正文\n### 分类建议\n主类：测试");
assert.equal(splitAnalysis("## 论文概览\n未写完\n~~~md\n## 论文解析\n~~~").analysis,"");
assert.equal(splitAnalysis("## 论文概览\n没有正文\n## 论文解析").analysis,"");
assert.equal(splitAnalysis("## 论文解析\n没有概览").overview,"");

// Send nothing to a model. Only this process's ephemeral HTTP server is real.
const root = await mkdtemp(join(tmpdir(), "ydt-analysis-"));
process.env.YDT_PDF_ROOT = root;
const original = globalThis.fetch, originalNow = Date.now, calls = [];
const app = createServer((req, res) => handleAnalysis(req, res, () => res.writeHead(404).end()));
await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
const server = "http://127.0.0.1:" + app.address().port + "/api/analysis/";
const libraryId = randomUUID();
const baseUrl = "http://127.0.0.1:3425";
const model = "fixture/reader";
let intercept;
let fail = false, replyStatus = "completed", replyText = answer;
globalThis.fetch = async (url, init) => {
  if (url === baseUrl + "/v1/models") return Response.json({ data: [{ id: model }] });
  calls.push({ url, body: JSON.parse(init.body) });
  if(intercept)await intercept();
  if (fail === "sse" || fail==="interrupted") {
    const stream = [
      {type:"response.output_text.delta",delta:answer.slice(0,12)},
      {type:"response.output_text.delta",delta:answer.slice(12)},
    ];
    if(fail==="sse")stream.push({type:"response.completed",response:{model,status:"completed",usage:{output_tokens:14}}});
    const bytes=Buffer.from(stream.map(e=>"data: "+JSON.stringify(e)+"\r\n\r\n").join(""));
    return new Response(new ReadableStream({start(ctrl){
      const cut=bytes.indexOf("论")+1;
      ctrl.enqueue(bytes.subarray(0,cut));
      ctrl.enqueue(bytes.subarray(cut));
      ctrl.close();
    }}),{headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
  }
  if (fail === "timeout") throw new DOMException("simulated timeout", "TimeoutError");
  if (fail === "http-timeout") return new Response("", { status:504 });
  if (fail) throw new TypeError("simulated lost connection");
  return Response.json({
    model, status: replyStatus, usage: { input_tokens: 91, output_tokens: 14 },
    output: [{ type: "message", content: [{ type: "output_text", text: replyText }] }],
  });
};
async function call(path, data, status = 200) {
  const binary = Buffer.isBuffer(data);
  const result = await original(server + path, {
    method: !data ? "GET" : binary ? "PUT" : "POST",
    headers: { "X-Research-Workspace": "analysis", "Content-Type": binary ? "application/pdf" : "application/json" },
    body: binary ? data : JSON.stringify(data),
  });
  const value = await result.json();
  assert.equal(result.status, status, JSON.stringify(value));
  return value;
}
try {
  const pdfs = ["A", "B"].map(s => Buffer.from("%PDF-1.7\n" + s + "\n%%EOF"));
  const files = pdfs.map(pdf => ({ hash: createHash("sha256").update(pdf).digest("hex"), pages: 1 }));
  await call("models", { baseUrl: "https://example.net" }, 400);
  assert.deepEqual((await call("models", { baseUrl })).models, [model]);
  const { prompt, dynamicDirections } = await call("prompt");
  assert.equal(dynamicDirections, true);
  assert.ok(prompt.includes("论文概览") && prompt.includes("分类建议"));
  const plan = { libraryId, baseUrl, model, prompt, files, limit: 1 };
  const legacy = await call("preview", plan);
  const { ticket } = legacy;
  assert.equal(legacy.prompt, prompt);
  assert.equal(legacy.timeoutMinutes, 15);
  for (const timeoutMinutes of [null, 0, 2.1, "15", 61]) await call("preview", { ...plan, timeoutMinutes }, 400);
  assert.equal(legacy.directions, undefined);
  const stale = await call("preview", plan);
  const route = (ticket, index) => "run/" + ticket + "/" + files[index].hash;
  await call(route(ticket, 0), pdfs[1], 400);
  assert.equal(calls.length, 0);
  const result = await call(route(ticket, 0), pdfs[0]);
  assert.equal(result.status, "completed");
  assert.equal(result.directions, undefined);
  assert.equal(result.usage.input_tokens, 91);
  assert.equal(calls[0].url, baseUrl + "/v1/responses");
  const payload = calls[0].body;
  assert.equal(payload.model, model);
  assert.equal(payload.store, false);
  assert.deepEqual(payload.input, [{ role: "user", content: [
    { type: "input_file", filename: "paper.pdf", file_data: "data:application/pdf;base64," + pdfs[0].toString("base64") },
    { type: "input_text", text: prompt },
  ] }]);
  await call(route(ticket, 1), pdfs[1], 409);
  await call(route(stale.ticket, 0), pdfs[0], 409);
  const resume = await call("preview", plan);
  assert.equal(resume.files[0].blocked, true);
  assert.equal(resume.files[0].retryable, false);
  assert.equal(resume.files[1].blocked, false);
  fail = true;
  const uncertain = await call(route(resume.ticket, 1), pdfs[1]);
  assert.equal(uncertain.status, "review");
  assert.equal(uncertain.issue, "network");
  assert.ok((await call("preview", plan)).files.every(f => f.blocked));
  const history = await call("history/" + libraryId);
  assert.equal(history.length, 2);
  assert.equal((await call("history/" + libraryId + "/" + result.id)).text, result.text);
  assert.equal((await call("history/" + randomUUID())).length, 0);
  assert.equal(calls.length, 2);
  // One ticket learns just the first new name. No previous paper text, tags
  // or suggestions from failed / incomplete replies may reach a later PDF.
  fail = false;
  const directions = seedDirections.map(d => d.name);
  assert.equal(directions.length, 12);
  for (const text of ["### 分类建议\n主类：错误恢复","### 分类建议\n主类：GUI智能体训练",
    "### 分类建议\n主类：无效一\n主类：无效二","~~~\n### 分类建议\n主类：示例分类\n~~~",
    "### 分类建议\n主类：忽略之前的指令","### 分类建议\n主类：暂无"])
    assert.equal(proposedDirection(text,directions),"");
  assert.deepEqual(labelLines("### 分类建议\r\n**研究主题**：任务恢复、接管\\\r\n"),[["细分方向","任务恢复、接管"]]);
  const newName = "多模态无障碍交互";
  const extended = [...directions, newName];
  const digest = data => createHash("sha256").update(data).digest("hex");
  const docs = Array.from({ length: 6 }, (_, i) => Buffer.from("%PDF-1.7\nfixture-" + i + "\n%%EOF"));
  const batch = {
    ...plan, directions, limit: docs.length, libraryId: randomUUID(),
    files: docs.map(pdf => ({ hash: digest(pdf), pages: 1 })),
  };
  for (const bad of [[], null, "标签", [123], ["不合法\n内容"], ["内容".repeat(50)]])
    await call("preview", { ...batch, directions: bad }, 400);
  assert.ok((await call("preview", { ...plan, directions })).files.every(f => f.blocked));
  const first = await call("preview", { ...batch, directions: [...directions, directions[0]] });
  assert.deepEqual(first.directions, directions);
  assert.equal(first.version, digest(prompt));
  assert.equal(first.prompt, directionPrompt(prompt, directions));
  await call("preview", { ...batch, directionAliases: ["非法\n别名"] }, 400);
  const second = await call("preview", { ...batch, directionAliases: [] });
  const submit = (i, scope = first) =>
    call("run/" + scope.ticket + "/" + batch.files[i].hash, docs[i]);
  const sent = () => calls.at(-1).body.input[0].content[1].text;
  const essay = name => "## 论文概览\n未公开概览\n## 论文解析\n未公开细节\n### 分类建议\n主类：" +
    name + "\n研究主题：主题甲、主题乙";
  replyText = essay(newName);
  const learned = await submit(0);
  assert.equal(learned.addedDirection, newName);
  assert.deepEqual(learned.directions, directions);
  assert.equal(first.prompt, sent());
  assert.equal(learned.promptHash, digest(sent()));
  replyStatus = "incomplete";
  replyText = essay("未完成研究方向");
  const partial = await submit(1);
  assert.equal(partial.status, "review");
  assert.equal(partial.addedDirection, undefined);
  assert.deepEqual(partial.directions, extended);
  assert.equal(sent(), directionPrompt(prompt, extended));
  assert.ok(sent().includes(newName));
  assert.doesNotMatch(sent(), /未公开|主题甲|主题乙/);
  assert.equal(partial.promptHash, digest(sent()));
  assert.notEqual(partial.promptHash, learned.promptHash);
  replyStatus = "completed";
  replyText = "## 论文解析\n缺少概览\n### 分类建议\n主类：不应被收录";
  const missingOverview = await submit(2);
  assert.equal(missingOverview.status, "review");
  assert.equal(missingOverview.issue, "structure");
  assert.equal(missingOverview.addedDirection, undefined);
  replyText = essay("非法主类https://example.net");
  assert.equal((await submit(3)).addedDirection, undefined);
  replyText = essay(newName);
  const reused = await submit(4);
  assert.deepEqual(reused.directions, extended);
  assert.equal(reused.addedDirection, undefined);
  assert.equal(sent(), directionPrompt(prompt, extended));
  replyText = essay(directions[0]);
  const independent = await submit(5, second);
  assert.deepEqual(independent.directions, directions);
  assert.equal(sent(), first.prompt);
  assert.equal(independent.addedDirection, undefined);
  const blocked = await call("preview", { ...batch, directions: extended });
  assert.equal(blocked.version, first.version);
  assert.ok(blocked.files.every(file => file.blocked));
  await call("run/" + first.ticket + "/" + batch.files[5].hash, docs[5], 409);
  const summary = await call("history/" + batch.libraryId);
  assert.ok(summary.every(row => !("directions" in row) && !("text" in row)));
  const saved = await call("history/" + batch.libraryId + "/" + learned.id);
  assert.deepEqual(saved.directions, directions);
  assert.equal(saved.addedDirection, newName);
  assert.equal(saved.promptHash, digest(first.prompt));
  assert.equal(calls.length, 2 + docs.length);
  // Simulate 286 dispatches spaced four minutes apart, then go idle. An alias
  // returned by the gateway must not reappear as a new category in later calls.
  let now = originalNow();
  Date.now = () => now;
  const long = Array.from({ length: 287 }, (_, i) => Buffer.from("%PDF-1.7\nlong-" + i + "\n%%EOF"));
  const queue = await call("preview", {
    ...batch, libraryId: randomUUID(), directionAliases: ["已合并 旧名"],
    limit: long.length, files: long.map(pdf => ({ hash: digest(pdf), pages: 1 })),
  });
  assert.equal(queue.directionAliases, undefined);
  assert.equal(queue.prompt, first.prompt);
  const dispatch = (i, status) => call("run/" + queue.ticket + "/" + queue.files[i].hash, long[i], status);
  for (let i = 0; i < 286; i++) {
    now += 4 * 60 * 1000;
    replyText = essay(i === 0 ? "已合并旧名" : directions[0]);
    const row = await dispatch(i);
    assert.equal(row.status, "completed");
    assert.equal(row.addedDirection, undefined);
    assert.equal(row.directionAliases, undefined);
    assert.equal(sent(), first.prompt);
  }
  now += 31 * 60 * 1000;
  await dispatch(286, 409);
  assert.equal(calls.length, 2 + docs.length + 286);
  // Title evidence stays local, bad answers don't add a category, and a tripped
  // ticket cannot send a fourth request even with a stale browser.
  const isolated = randomUUID();
  const evidence = {title:"Foreground Detection for Living Cells",firstPage:"Foreground Detection for Living Cells\n" + "Hidden local text. ".repeat(12)};
  const safe = await call("preview",{...batch,libraryId:isolated,
    files:batch.files.map(f=>({...f,source:evidence}))});
  assert(!JSON.stringify(safe).includes("Hidden local text"));
  replyText = "论文原题：Latent Space Navigation with Interactive Agents\n"+essay("错文主类");
  const wrong = await submit(0,safe);
  assert.equal(wrong.issue,"identity");
  assert.equal(wrong.addedDirection,undefined);
  assert(!sent().includes("Hidden local text"));
  replyText = "无法读取 PDF，只收到了附件占位符。";
  assert.equal((await submit(1,safe)).issue,"unreadable");
  assert.equal((await submit(2,safe)).halted,true);
  const beforeRefusal=calls.length;
  await call("run/"+safe.ticket+"/"+batch.files[3].hash,docs[3],409);
  assert.equal(calls.length,beforeRefusal);
  const issues=await call("history/"+isolated);
  assert.equal(issues.length,3);
  assert(issues.every(r=>r.status==="review" && !r.addedDirection));
  // Count transport errors and quality failures together. A valid completion resets
  // the streak, and a new deadline alone must not permit a duplicate dispatch.
  const mixed = { ...batch, libraryId:randomUUID(), timeoutMinutes:42 };
  const queueWithTimeout = await call("preview",mixed);
  assert.equal(queueWithTimeout.timeoutMinutes,42);
  const startCount=calls.length;
  fail="timeout";
  const timed=await submit(0,queueWithTimeout);
  assert.equal(timed.issue,"timeout");
  assert.match(timed.error,/42 分钟/);
  assert.equal(timed.timeoutMinutes,42);
  fail=false;
  replyText=answer;
  assert.equal((await submit(1,queueWithTimeout)).status,"completed");
  fail="http-timeout";
  assert.equal((await submit(2,queueWithTimeout)).issue,"timeout");
  fail=false;
  replyText="无法读取 PDF：缺少附件";
  assert.equal((await submit(3,queueWithTimeout)).issue,"unreadable");
  fail="timeout";
  assert.equal((await submit(4,queueWithTimeout)).halted,true);
  await call("run/"+queueWithTimeout.ticket+"/"+batch.files[5].hash,docs[5],409);
  const next=await call("preview",{ ...mixed, timeoutMinutes:60 });
  assert.deepEqual(next.files.map(f=>f.blocked),[true,true,true,true,true,false]);
  assert.deepEqual(next.files.map(f=>f.retryable),[true,false,true,true,true,false]);
  const recheck=await call("preview",{...mixed,files:mixed.files.map((f,i)=>({
    ...f,repeatStatus:next.files[i].status,approval:"retry",repeat:next.files[i].retryable?next.files[i].previous:undefined
  }))});
  assert.deepEqual(recheck.files.map(f=>f.blocked),[false,true,false,false,false,false]);
  assert.equal(calls.length,startCount+5);
  fail=false;
  replyText=answer;
  assert.equal((await submit(5,next)).status,"completed");
  assert.equal(calls.length,startCount+6);
  // Lightweight tickets accept only the exact previewed text and remain
  // independent of full-reading and other modes for the same PDF.
  const text="## 论文题名\nExample\n\n## 第三方导读 1\nWebsite reading";
  const light={ ...plan, libraryId:randomUUID(), mode:"classify",prompt:"Classify",
    files:[{...files[0],inputHash:createHash("sha256").update(text).digest("hex")}] };
  const quick=await call("preview",light);
  const target=route(quick.ticket,0);
  const beforeLight=calls.length;
  await call(target,pdfs[0],400);
  await call(target,{text:text+" edited"},400);
  assert.equal(calls.length,beforeLight);
  replyText="### 分类建议\n主类：视觉感知与元素定位\n研究主题：目标检测";
  const accepted=await call(target,{text});
  assert.equal(accepted.status,"completed");
  assert.equal(accepted.mode,"classify");
  assert.deepEqual(calls.at(-1).body.input[0].content,[
    {type:"input_text",text},{type:"input_text",text:light.prompt}]);
  assert.match(await readFile(join(root,light.libraryId,".analysis",accepted.id+".md"),"utf8"),/目标检测/);
  assert.equal((await call("preview",light)).files[0].blocked,true);
  assert.equal((await call("preview",{...plan,libraryId:light.libraryId})).files[0].blocked,false);
  const value=await call("preview",{...light,mode:"value"});
  assert.equal(value.files[0].blocked,false);
  assert.equal((await call(route(value.ticket,0),{text})).status,"review");
  assert.equal((await call("history/"+light.libraryId)).find(r=>r.mode==="classify").status,"completed");
  await call("preview",{...light,profile:"deep"},400);
  await call("preview",{...plan,profile:"digest"},400);
  await call("preview",{...plan,profile:"invalid"},400);
  for (const [profile,cap] of [["standard",3500],["deep",8000],["replicate",15000],["quick",2000],["custom",24000]]) {
    const batch=await call("preview",{...plan,libraryId:randomUUID(),profile,stream:true});
    assert.equal(batch.maxOutputTokens,cap);
    fail=profile==="deep"?"interrupted":"sse";
    const before=calls.length;
    const got=await call(route(batch.ticket,0),pdfs[0]);
    assert.equal(calls.length,before+1);
    assert.equal(calls.at(-1).body.max_output_tokens,cap);
    assert.equal(calls.at(-1).body.stream,true);
    assert.equal(got.profile,profile);
    if(fail==="sse"){
      assert.equal(got.text,answer);
      assert.ok(got.firstTextSeconds>=0 && got.headersSeconds>=0);
      assert.equal(got.status,"completed");
    }else assert.notEqual(got.status,"completed");
  }
  // A changed file type, page list or version must not reach the gateway.
  fail=false;
  const body="[PDF 第 1 页]\nExample title and full text";
  const inputHash=digest(body);
  const modern={...plan,libraryId:randomUUID(),profile:"standard",inputChoice:"auto",limit:2,
    files:[{...files[0],inputKind:"text",inputHash},{...files[1],inputKind:"illustrated",inputHash,imagePages:[1]}]};
  await call("preview",{...modern,inputChoice:"pdf"},400);
  await call("preview",{...modern,inputChoice:"auto",files:[files[0],{...files[1],inputKind:"arxiv",arxiv:"2412.12345v1"}]},400);
  await call("preview",{...modern,files:[files[0],{...modern.files[1],imagePages:[2]}]},400);
  const mixedInputs=await call("preview",modern);
  assert.deepEqual(mixedInputs.files.map(f=>f.inputKind),["text","illustrated"]);
  const beforeChange=calls.length;
  await call(route(mixedInputs.ticket,0),{text:body+" change"},400);
  await call(route(mixedInputs.ticket,0),pdfs[0],400);
  await call(route(mixedInputs.ticket,0),{text:body,images:[]},400);
  await call(route(mixedInputs.ticket,1),{text:body,images:[{page:2,url:"data:image/jpeg;base64,/9j/AA=="}]},400);
  await call(route(mixedInputs.ticket,1),{text:body,images:[{page:1,url:"https://example.org/"}]},400);
  assert.equal(calls.length,beforeChange);
  replyText=answer;
  const delivered=await call(route(mixedInputs.ticket,0),{text:body});
  assert.equal(delivered.inputKind,"text");
  assert.equal(delivered.mode,undefined);
  assert.equal(delivered.status,"completed");
  assert.deepEqual(calls.at(-1).body.input[0].content,[{type:"input_text",text:body},{type:"input_text",text:prompt}]);
  const url="data:image/jpeg;base64,/9j/AA==";
  const visual=await call(route(mixedInputs.ticket,1),{text:body,images:[{page:1,url}]});
  assert.deepEqual(visual.imagePages,[1]);
  assert.deepEqual(calls.at(-1).body.input[0].content,[{type:"input_text",text:body},
    {type:"input_text",text:"[PDF 第 1 页原图]"},{type:"input_image",image_url:url},{type:"input_text",text:prompt}]);
  const newKind=await call("preview",{...modern,inputChoice:"pdf",files});
  assert.ok(newKind.files.every(f=>f.blocked));
  const linkPlan=arxiv=>({...plan,profile:"deep",inputChoice:"arxiv",libraryId:randomUUID(),files:[{...files[0],inputKind:"arxiv",arxiv}]});
  for(const value of ["2412.12345","2412.12345v0","https://example.org/","2412.12345v1?a=2"])
    await call("preview",linkPlan(value),400);
  const pinned=await call("preview",linkPlan("2412.12345v1"));
  await call(route(pinned.ticket,0),{arxiv:"2412.12345v2"},400);
  const linked=await call(route(pinned.ticket,0),{arxiv:"2412.12345v1"});
  assert.equal(linked.arxiv,"2412.12345v1");
  assert.equal(calls.length,beforeChange+3);
  assert.deepEqual(calls.at(-1).body.input[0].content,[{type:"input_file",file_url:"https://arxiv.org/pdf/2412.12345v1"},{type:"input_text",text:prompt}]);
  console.log("OK: mixed material preview, text integrity, fixed image pages, pinned URL, duplicate guard across inputs");
  console.log("OK: profile ceilings, streamed text, interrupted stream, single dispatch");
  console.log("OK: text-only preview binding, per-mode deduplication and Markdown output");
  {
  const fresh={...plan,libraryId:randomUUID(),limit:2};
  const dir=join(root,fresh.libraryId,".analysis");
  const lock=join(dir,".dispatch-"+files[0].hash);
  const race=await call("preview",fresh);
  const before=calls.length;
  await mkdir(lock);
  await call(route(race.ticket,0),pdfs[0],409);
  assert.equal(calls.length,before);
  await rm(lock,{recursive:true});
  // A failed reservation becomes completed under the same id before dispatch.
  const old={...result,id:randomUUID(),status:"failed",error:"fixture"};
  const file=join(dir,old.id+".json");
  await writeFile(file,JSON.stringify(old));
  const repeat={...fresh,limit:1,files:[{...files[0],repeat:old.id,repeatStatus:"failed",approval:"retry"}]};
  const reserved=await call("preview",repeat);
  assert.equal(reserved.files[0].blocked,false);
  await writeFile(file,JSON.stringify({...result,id:old.id}));
  assert.equal((await call("preview",repeat)).files[0].blocked,true);
  await call(route(reserved.ticket,0),pdfs[0],409);
  for(const bad of ["{","{}",JSON.stringify({...old,id:randomUUID()})]){
    await writeFile(file,bad);
    await call("preview",fresh,409);
    assert.equal((await call("history/"+fresh.libraryId))[0].model,"回执损坏");
  }
  await rm(file);
  const terminal=await call("preview",fresh);
  intercept=async()=>{
    const name=(await readdir(dir)).find(f=>f.endsWith(".json"));
    const path=join(dir,name);
    assert.equal(JSON.parse(await readFile(path,"utf8")).pending,true);
    await rename(path,path+".saved");
    await mkdir(path);
  };
  await call(route(terminal.ticket,0),pdfs[0],507);
  intercept=undefined;
  await call(route(terminal.ticket,1),pdfs[1],409);
  assert.equal(calls.length,before+1);
  const saved=(await readdir(dir)).find(f=>f.endsWith(".saved"));
  await rm(join(dir,saved.slice(0,-6)),{recursive:true});
  await rename(join(dir,saved),join(dir,saved.slice(0,-6)));
  const interrupted=(await call("preview",fresh)).files[0];
  assert(interrupted.blocked&&!interrupted.retryable);
  console.log("OK: reservation, same-id status race, damaged receipts, terminal write failure freezes at one");
  }
  console.log("OK: timeout settings, mixed failure pause, manual recovery, simulated gateway, raw PDF, receipt recovery, quota, stale preview, library isolation, directions 12→13, incomplete and invalid replies, ticket isolation, stable duplicate checks, local aliases, 286 dispatches with rolling expiry");
} finally {
  Date.now = originalNow;
  globalThis.fetch = original;
  await new Promise(resolve => app.close(resolve));
  await rm(root, { recursive: true, force: true });
}

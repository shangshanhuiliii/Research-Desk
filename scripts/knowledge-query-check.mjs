// Real local Vite middleware and child-process rebuild, no application profile or remote API.
import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir,mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import { preview } from "vite";

const root = await mkdtemp(join(tmpdir(),"desk-agent-api-"));
process.env.YDT_PDF_ROOT = root;
process.env.YDT_PUBLICATION_NETWORK = "off";
const [b,a] = [randomUUID(),randomUUID()].sort();
const paperId = randomUUID();
const headers = {"x-research-workspace":"knowledge"};
const admin = {"x-research-workspace":"knowledge-maintenance","content-type":"application/json"};
const cli = (...args) => JSON.parse(execFileSync(process.execPath,["scripts/research.mjs",...args],{encoding:"utf8",windowsHide:true}));
let server;
try {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("A common PDF.");
  pdf.addPage().drawText("Evidence on page two.");
  const bytes = await pdf.save();
  const hash = createHash("sha256").update(bytes).digest("hex");
  const id = "rd-"+hash;
  for (const lib of [a,b]) {
    const folder = join(root,lib,paperId);
    await mkdir(folder,{recursive:true});
    await writeFile(join(folder,"fixture -- "+hash+".pdf"),bytes);
  }
  const dir = join(root,a,paperId,"readings",hash);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,"analysis.md"),"### 实验结果\n人工接管的成功率提升了 10 个百分点。\n## 分类建议\n主类：意图理解与人机协作\n研究主题：接管、恢复\n");
  await writeFile(join(dir,"raw.md"),"Hidden");
  server = await preview({preview:{host:"127.0.0.1",port:0}});
  const base = "http://127.0.0.1:"+server.httpServer.address().port+"/api/knowledge/";
  const ask = (path,options={}) => fetch(base+"query/"+path,{headers,...options});
  const maintenance = (options={}) => fetch(base+"maintenance",{headers:admin,...options});
  assert.equal((await ask("stats")).status,409);
  assert.equal((await ask("stats",{headers:{}})).status,403);
  assert.equal((await ask("rebuild",{method:"POST"})).status,405);
  assert.equal((await maintenance({headers})).status,403);
  assert.equal((await maintenance({method:"POST",body:"{}"})).status,202);
  let state;
  for (let n=0;n<100;n++) {
    await sleep(150);
    state = await (await maintenance()).json();
    if (!state.running) break;
  }
  assert.ok(state?.stats,state?.error || "No completed build");
  assert.equal(state.stats.papers,1);
  assert.equal(state.stats.copies,2);
  assert.equal((await ask("stats?library=" + randomUUID())).status,404);
  assert.equal((await ask("stats?library=a&library=b")).status,400);
  assert.equal((await ask("read?id="+id+"&source=raw")).status,400);
  const cards = await (await ask("cards?library="+a+"&limit=200")).json();
  assert.equal(cards.total,1);
  assert.equal(cards.items[0].id,id);
  assert.deepEqual(cards.items[0].sources,["analysis"]);
  assert.equal(cli("paper",id,"--card","--library",b).items[0].sources.length,0);
  assert.equal(cli("paper",id,"--analysis").items[0].source,"analysis");
  const ev=cli("evidence","--topic","人工接管","--kind","experiment");
  assert.equal(ev.papers,1);
  assert.equal(ev.items[0].verification,"unverified");
  assert.equal(cli("evidence","--library",b,"--key",ev.items[0].key).total,0);
  assert.equal((await ask("evidence?kind=invalid")).status,400);
  const operate=(area,action,body,marker="knowledge-"+area)=>fetch(base+area+"/"+action,{
    method:"POST",headers:{"content-type":"application/json","x-research-workspace":marker},body:JSON.stringify(body)
  });
  const job={library:a,topic:"人工接管",hashes:[hash]};
  assert.equal((await operate("coverage","create",job,"knowledge")).status,403);
  assert.equal((await operate("coverage","create",{...job,hashes:[]})).status,400);
  const task=await (await operate("coverage","create",job)).json();
  assert.equal(task.total,1,task.error);
  assert.equal(task.processed,0);
  const step=cli("coverage","step","--library",a,"--task",task.task);
  assert.equal(step.completed,true);
  assert.equal(step.relevant,1);
  assert.equal(cli("coverage","run","--library",a,"--task",task.task).processed,1);
  assert.equal((await operate("coverage","items",{library:b,task:task.task})).status,404);
  assert.match((await (await operate("coverage","report",{library:a,task:task.task})).json()).markdown,/人工接管/);
  const agentScope={library:a,task:task.task};
  assert.equal((await operate("agent","config",agentScope,"knowledge")).status,403);
  assert.equal((await operate("agent","check",{library:a,command:"untrusted"})).status,400);
  assert.equal((await operate("agent","report",{library:a})).status,400);
  assert.equal((await operate("agent","config",{library:b,task:task.task})).status,404);
  assert.equal((await operate("agent","review",agentScope)).status,404);
  for (const scope of [{library:a},agentScope]) {
    const conf=await (await operate("agent","config",scope)).json();
    assert.equal(conf.tasks.length,1,conf.error);
    const spec=JSON.parse(conf.json).mcpServers.research_desk;
    assert.equal(spec.command,process.execPath);
    assert.equal(spec.env.YDT_PDF_ROOT,root);
    assert.ok(conf.toml.includes(JSON.stringify(spec.args)));
    assert.deepEqual(spec.args.slice(1),["--library",a,...(scope.task ? ["--task",scope.task] : [])]);
    const checked=await (await operate("agent","check",scope)).json();
    assert.equal(checked.papers,1,checked.error);
    assert.equal(checked.task,scope.task);
    assert.equal(checked.prompts,3);
    assert.equal(checked.tools,scope.task?17:10);
  }
  const report=await (await operate("agent","report",agentScope)).json();
  assert.equal(report.reviewed,0);
  assert.match(report.markdown,/人工接管/);
  const hit = await (await ask("search?q=人工接管")).json();
  assert.equal(hit.papers,1);
  assert.equal(hit.items[0].libraryId,a);
  assert.equal(hit.items[0].source,"analysis");
  assert.equal(cli("search","人工接管","--library",b).total,0);
  assert.equal(cli("search","Hidden").total,0);
  assert.equal(cli("list","--missing","analysis","--library",b).total,1);
  assert.equal(cli("list","--missing","analysis").total,0);
  assert.equal(cli("list","--source","analysis").items[0].libraryId,a);
  assert.equal(cli("stats").coverage.pdf,1);
  assert.equal(cli("list","--tag","恢复").items[0].categorySuggested,true);
  assert.equal(cli("read",id,"--source","pdf","--page","2","--library",b).items[0].locator,"2");
  assert.equal(cli("paper",hash).total,2);
  assert.equal(cli("duplicates","--kind","exact").total,1);
  assert.equal(cli("duplicates","--library",a).total,0);
  assert.equal(cli("issues").total,0);
  assert.equal(cli("stats","--library",a).sourceCounts.analysis,1);
  assert.equal(cli("search","common","--limit","1").next,1);
  assert.equal(cli("rebuild").reusedPDFs,1);
  console.log("Agent API OK: local maintenance, CLI, scope, permissions, pagination and provenance");
} finally {
  server?.httpServer.closeAllConnections();
  await server?.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

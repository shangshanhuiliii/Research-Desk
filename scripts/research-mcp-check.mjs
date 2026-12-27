// A real MCP client launches the stdio entry point outside the project. No web server or model.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PDFDocument } from "pdf-lib";
import { coverage } from "./coverage.mjs";
import { rebuild } from "./knowledge-build.mjs";

const root=await mkdtemp(join(tmpdir(),"desk mcp 测试-"));
const library=randomUUID(), other=randomUUID();
const entry=fileURLToPath(new URL("./research-mcp.mjs",import.meta.url));
let client=new Client({name:"desk-isolated-check",version:"1.0.0"});
const forbidden="OtherLibraryOnly", hidden="HiddenRawReceipt";
const section="### 实验结果\n人工接管的成功率提升了 10 个百分点。\n";
const analysis=section+"### 附录\n📄"+"分页读到这一段。\n".repeat(740)+"附录结束";

async function fixture(label) {
  const pdf=await PDFDocument.create();
  pdf.addPage().drawText("First page "+label);
  pdf.addPage().drawText("Second page "+label);
  const bytes=await pdf.save();
  const hash=createHash("sha256").update(bytes).digest("hex");
  return {bytes,hash,id:"rd-"+hash};
}
async function put(lib,{hash,bytes},text) {
  const paper=join(root,lib,randomUUID());
  const dir=join(paper,"readings",hash);
  await mkdir(dir,{recursive:true});
  await writeFile(join(paper,"fixture -- "+hash+".pdf"),bytes);
  await writeFile(join(dir,"analysis.md"),text);
  if(text===analysis) await writeFile(join(dir,"profile.md"),"standard");
  await writeFile(join(dir,"raw.md"),hidden);
}
async function call(name,args={}) {
  const r=await client.callTool({name:"desk_"+name,arguments:args});
  assert.ok(!r.isError,name+" "+r.content[0]?.text);
  const text=r.content[0].text;
  for (const secret of [other,forbidden,hidden]) assert.ok(!text.includes(secret),name+" leaked private data");
  return JSON.parse(text);
}
async function blocked(name,args) {
  const result=await client.callTool({name,arguments:args}).catch(e=>{
    assert.ok([-32601,-32602].includes(e.code),e.message);
    return {isError:true};
  });
  assert.equal(result.isError,true,name+" should be denied");
}
try {
  const one=await fixture("one"), two=await fixture("two"), three=await fixture("three");
  await put(library,one,analysis);
  await put(library,two,section);
  await put(other,one,forbidden);
  await put(other,three,forbidden);
  await rebuild(root);
  await client.connect(new StdioClientTransport({
    command:process.execPath,args:[entry,"--library",library],cwd:root,
    env:{YDT_PDF_ROOT:root,YDT_PUBLICATION_NETWORK:"off"},
  }));
  const {tools}=await client.listTools();
  const names=tools.map(t=>t.name);
  for (const key of ["stats","list","search","paper","read","cards","evidence","related","compare","duplicates"]) {
    assert.ok(names.includes("desk_"+key),"Missing desk_"+key);
  }
  assert.ok(!names.some(n=>/review|finding|write|rebuild|journal|task|private/.test(n)));
  const {prompts}=await client.listPrompts();
  for (const name of ["ask_papers","review_library","test_idea"]) {
    assert.ok(prompts.some(p=>p.name===name));
    const question="如何避免重复接管？";
    const result=await client.getPrompt({name,arguments:{question}});
    assert.ok(result.messages.some(m=>m.content.text?.includes(question)));
  }

  assert.equal((await call("stats")).papers,2);
  const list=await call("list",{limit:1});
  assert.equal(list.next,1);
  await blocked("desk_list",{offset:list.next});
  await blocked("desk_list",{offset:list.next,generatedAt:list.generatedAt+1});
  assert.notEqual(list.items[0].id,(await call("list",{offset:list.next,limit:1,generatedAt:list.generatedAt})).items[0].id);
  assert.equal((await call("search",{q:"人工接管",source:"analysis"})).papers,2);
  assert.equal((await call("search",{q:forbidden})).total,0);
  assert.equal((await call("search",{q:hidden})).total,0);
  const {id,hash}=one;
  assert.equal((await call("paper",{id})).items[0].hash,hash);
  assert.equal((await call("cards",{id})).items[0].hash,hash);
  assert.ok((await call("evidence",{hash,kind:"experiment"})).total>0);
  assert.ok((await call("related",{hash})).items.every(x=>x.hash===two.hash));
  assert.equal((await call("duplicates",{kind:"exact"})).total,0);
  const hashes=[hash,two.hash];
  const {markdown}=await call("compare",{hashes});
  for (const h of hashes) assert.ok(markdown.includes(h));

  const page=await call("read",{id,hash,source:"pdf",page:2});
  assert.equal(page.items.length,1);
  assert.match(page.items[0].text,/Second page one/);
  const read={id,hash,source:"analysis"};
  const first=(await call("read",read)).items[0];
  assert.equal(first.sourceProfile,"L2 标准解析");
  assert.equal((await call("stats")).analysisProfiles["L2 标准解析"],1);
  assert.equal((await call("cards",{id})).items[0].analysisProfile,"L2 标准解析");
  assert.equal((await call("search",{q:"人工接管",source:"digest"})).papers,0);
  assert.equal(Array.from(first.text).length,6000);
  assert.equal(first.nextStart,6000);
  const last=(await call("read",{...read,start:first.nextStart,generatedAt:list.generatedAt})).items[0];
  assert.equal(first.text+last.text,analysis);
  assert.ok(last.nextStart==null);

  await blocked("desk_list",{library:other});
  await blocked("desk_read",{...read,source:"../../raw.md"});
  await blocked("desk_read",{...read,start:-1});
  await blocked("desk_compare",{hashes:[hash,three.hash]});
  await blocked("desk_rebuild",{});
  assert.equal((await call("stats")).papers,2);
  const taskInfo=await coverage("create",{library,topic:"人工接管",terms:["接管"]},root);
  const task=taskInfo.task;
  const another=(await coverage("create",{library,topic:"另一个任务"},root)).task;
  await blocked("desk_task_status",{});
  async function reconnect(){
    await client.close();
    client=new Client({name:"task-runner",version:"1.0.0"});
    await client.connect(new StdioClientTransport({
      command:process.execPath,args:[entry,"--library",library,"--task",task],cwd:root,
      env:{YDT_PDF_ROOT:root,YDT_PUBLICATION_NETWORK:"off"},
    }));
  }
  await reconnect();
  const writeNames=(await client.listTools()).tools.filter(t=>t.annotations?.readOnlyHint===false).map(t=>t.name);
  assert.deepEqual(writeNames.sort(),["desk_task_finding","desk_task_review","desk_task_step"]);
  await blocked("desk_task_status",{task:another});
  assert.equal((await call("task_status")).processed,0);
  assert.equal((await call("task_step",{processed:0,batch:1})).processed,1);
  await blocked("desk_task_step",{processed:0,batch:1});
  const row=(await call("task_queue")).items[0];
  const paper={n:row.n,hash:row.hash};
  assert.equal((await call("task_material",paper)).card.hash,row.hash);
  await blocked("desk_task_material",{...paper,hash:three.hash});
  const review={...paper,revision:0,relevance:"high",summary:"记录配对结果",page:2,quote:row.hash===one.hash?"Second page one":"Second page two"};
  await blocked("desk_task_review",{...review,page:1});
  assert.equal((await call("task_review",review)).verified,1);
  await blocked("desk_task_review",review);
  await reconnect();
  const checkpoint=await call("task_status");
  assert.equal(checkpoint.revision,1);
  assert.equal(checkpoint.processed,1);
  await call("task_step",{processed:1});
  const remaining=(await call("task_queue")).items;
  assert.equal(remaining.length,1);
  await call("task_review",{n:remaining[0].n,hash:remaining[0].hash,revision:1,relevance:"insufficient",summary:"缺少完整对照"});
  const finding={revision:2,kind:"conflict",text:"两项研究的评测条件尚不一致。",papers:[1,2]};
  await blocked("desk_task_finding",{...finding,papers:[1]});
  await call("task_finding",finding);
  const latest=await call("task_report");
  assert.ok(latest.markdown.includes(finding.text) && latest.completed && latest.reviewed===2);
  assert.equal((await call("task_report",{revision:1})).reviewed,1);
  assert.equal((await coverage("status",{library,task:another},root)).processed,0);
  console.log("MCP tasks OK: explicit scope, stale step/review rejection, snapshot, verified quote, restart and history.");
  console.log("MCP stdio OK: handshake, scoped tools, prompts, PDF page, long analysis, exclusions and rejected calls.");
} finally {
  await client.close();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}

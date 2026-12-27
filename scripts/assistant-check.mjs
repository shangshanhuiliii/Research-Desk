// Run from the project root with node scripts/assistant-check.mjs.
// Only an ephemeral loopback server is contacted. All model traffic is synthetic.
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
import { createServer as viteServer } from "vite";
import { handleAssistant } from "./assistant.mjs";
import { handleRag } from "./rag-service.mjs";

const server = createServer((req,res)=>handleAssistant(req,res,()=>
  handleRag(req,res,()=>res.writeHead(404).end())));
const vite = await viteServer({
  configFile:false,envFile:false,server:{middlewareMode:true,hmr:false,watch:null},
  optimizeDeps:{noDiscovery:true,include:[]},
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const origin = "http://127.0.0.1:"+server.address().port;
const transport = globalThis.fetch;
const model = "fixture/model";
const upstream = [];
let embed = true;
const key = process.env.YDT_GATEWAY_KEY;
process.env.YDT_GATEWAY_KEY = "assistant-fixture";
Object.defineProperty(globalThis,"localStorage",{value:{getItem:()=>null},configurable:true});
globalThis.fetch = async (url,options={})=>{
  if (url.startsWith("/api/")) return transport(origin+url,{...options,redirect:"error"});
  const input = options.body && JSON.parse(options.body);
  upstream.push({url,input});
  const reply=value=>Response.json(value);
  switch (url) {
    case "http://127.0.0.1:3425/v1/models":
      return reply({data:[{id:model},{id:"ollama:fake"},{id:model}]});
    case "http://127.0.0.1:3425/v1/responses":
      assert.equal(options.headers.Authorization,"Bearer assistant-fixture");
      assert.equal(options.redirect,"error");
      if(input.model==="failure") return new Response("private failure text",{status:429});
      return reply({status:"completed",model:input.model,
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:"根据报告 [1]。"}]}],
        usage:{input_tokens:301,output_tokens:27}});
    case "http://127.0.0.1:11434/api/tags":
      return reply({models:[{name:"chat",digest:"one"},{name:"vector",digest:"two"},
        {name:"chat:cloud"},{name:"renamed"}]});
    case "http://127.0.0.1:11434/api/show":
      if (input.model==="renamed") return reply({remote_model:"external",capabilities:["completion"]});
      return reply({capabilities:[input.model==="vector"?"embedding":"completion"]});
    case "http://127.0.0.1:11434/api/chat":
      return reply({message:{content:"错误引用 [1000]"},done:true});
    case "http://127.0.0.1:11434/api/embed":
      if(!embed) return new Response("private error",{status:503});
      return reply({embeddings:input.input.map(s=>/跨语检索|handoff/i.test(s)?[1,0]:[0,1])});
    default: throw Error("Unexpected outgoing request: "+url);
  }
};

try {
  const {retrieve,buildPrompt,models,ask,MAX_EVIDENCE} = await vite.ssrLoadModule("/src/assistantEngine.ts");
  const ws = {papers:[],notes:[],files:{}};
  for(let i=0;i<9;i++){
    const id="paper"+i, hash="hash"+i;
    const term=i===7?"other":i===8?"hidden handoff":"handoff";
    ws.files[hash]={hash,texts:["preface","  "+term+" report\n  with data "+i+"   "]};
    ws.papers.push({id,title:"Title "+i,tags:["tag"+i],abstract:"Abstract "+term,files:[hash],
      readings:{[hash]:{analysis:"# Results\n"+term+" analysis",overview:"overview "+term,revision:"r"+i}},
      manualSummary:"private handoff",inbox:false});
    ws.notes.push({paperId:id,kind:"note",body:"private note "+term,id:"n"+i});
  }
  const ids=ws.papers.slice(0,8).map(p=>p.id);
  const messages=[];
  const {defaultSources}=await vite.ssrLoadModule("/src/noteSources.ts");
  const options={libraryId:"test",sources:defaultSources,semantic:false,balanced:true,onStatus:s=>messages.push(s)};
  const selected=await retrieve(ws,ids,"handoff",options);
  assert.equal(selected.length,MAX_EVIDENCE);
  assert.deepEqual(selected.slice(0,8).map(e=>e.paperId),ids);
  assert.equal(selected[7].fallback,true);
  assert.ok(messages.some(x=>x.includes("背景")&&x.includes("选取")));
  assert.ok(selected.some(e=>e.heading==="Results" && e.section==="analysis" && e.revision==="r0"));
  assert.ok(selected.some(e=>e.kind==="摘要"));
  const pdf=selected.find(e=>e.kind==="PDF 原文");
  assert.equal(pdf.page,2);
  assert.equal(ws.files[pdf.hash].texts[1].slice(pdf.offset,pdf.offset+pdf.text.length),pdf.text);
  assert.ok(selected.every(e=>e.kind==="PDF 原文" || e.offset===undefined));
  const prompt=buildPrompt("继续比较",selected,"历史问答","自定义研究范围");
  assert.match(prompt,/\[1\]/);
  assert.match(prompt,/历史问答/);
  assert.match(prompt,/自定义研究范围/);
  assert.doesNotMatch(prompt,/hidden|private/);
  assert.ok((await retrieve(ws,ids,"private",{...options,sources:{...defaultSources,notes:true}})).some(e=>e.kind==="个人笔记"));
  assert.equal((await retrieve(ws,ids,"private",{...options,balanced:false})).length,0);
  const single=ws.papers[0];
  single.files.push("new");
  ws.files.new={texts:["  selectedversion handoff"]};
  single.readings.new={analysis:"# 当前版本\nhandoff"};
  ws.notes.push({paperId:single.id,kind:"note",id:"version",source:{hash:"new"},body:"version note handoff"});
  const latest=await retrieve(ws,[single.id],"handoff",{...options,hash:"new",sources:{...defaultSources,notes:true}});
  assert.equal(latest.length,3);
  assert.doesNotMatch(JSON.stringify(latest),/hash0|private|Abstract|Results/);
  assert.equal((await retrieve(ws,[single.id],"handoff",{...options,hash:"missing"})).length,0);
  assert.ok((await retrieve(ws,ids,"总结",{...options,balanced:false})).every(e=>e.fallback));
  await assert.rejects(retrieve(ws,ids,"handoff",{...options,signal:AbortSignal.abort()}),{name:"AbortError"});
  assert.equal(upstream.length,0);

  // Imported Markdown with no collector provenance stays private. Each
  // channel must be selectable without leaking the other five.
  const solo=key=>({...options,sources:Object.fromEntries(Object.keys(defaultSources).map(k=>[k,k===key]))});
  const post="https://www.xiaohongshu.com/explore/"+"b".repeat(24);
  const sample=ws.papers[1];
  const guides={...ws,notes:[...ws.notes,
    {paperId:sample.id,kind:"note",id:"md-external",guideOriginal:"# Entry\n- 博主 · Reader\n- [小红书原帖]("+post+")\n## 笔记正文\nhandoff blog",body:"# Entry\n- 博主 · Reader\n- [小红书原帖]("+post+")\n## 笔记正文\nhandoff blog"+" PRIVATE_APPEND"},
    {paperId:sample.id,kind:"note",id:"md-private",body:"private handoff Markdown"},
  ]};
  const lookup=kind=>retrieve(guides,[sample.id],"handoff",solo(kind));
  const guide=await lookup("guide");
  assert.equal(guide.length,1);
  assert.equal(guide[0].kind,"第三方导读");
  assert.equal(guide[0].guideUrl,post);
  assert.equal(guide[0].text,"handoff blog");
  const guidePrompt=buildPrompt("总结",guide,"","",false);
  assert.match(guidePrompt,/第三方导读 · Reader/);
  assert.doesNotMatch(guidePrompt,/private|xiaohongshu|Title 1|Abstract handoff/);
  const personal=await lookup("notes");
  assert(personal.every(e=>e.kind==="个人笔记"));
  assert(personal.some(e=>e.text==="private handoff Markdown"));
  assert(!personal.some(e=>e.text.includes("blog")));
  for(const [key,kinds] of [["pdf",["PDF 原文"]],["analysis",["论文概览","论文解析"]],["abstract",["摘要","题录"]]]){
    const results=await lookup(key);
    assert(results.length && results.every(e=>kinds.includes(e.kind)),key);
  }
  const {ideaMarkdown}=await vite.ssrLoadModule("/src/ideaFiles.ts");
  const idea=paper=>({id:paper,revision:"test",markdown:ideaMarkdown({
    title:"Assumption",original:"handoff "+paper,created:1,updated:2,stage:"灵感",tags:[],starred:false,paperIds:[paper],
    question:"",review:"",experiment:"",notes:"",
  })});
  const mockFetch=globalThis.fetch;
  let loads=0;
  globalThis.caches={open:async()=>null};
  globalThis.fetch=async url=>{
    assert.equal(url,"/api/readings/test/ideas"); loads++;
    return Response.json({items:[idea(sample.id),idea("unselected")]});
  };
  try{
    const standard=await retrieve(guides,[sample.id],"handoff",options);
    assert(standard.some(e=>e.kind==="第三方导读"));
    assert.doesNotMatch(JSON.stringify(standard),/private|关联想法/);
    assert.equal(loads,0);
    const linked=await lookup("ideas");
    assert.equal(loads,1);
    assert.equal(linked.length,1);
    assert.equal(linked[0].kind,"关联想法");
    assert.match(linked[0].text,/handoff paper1/);
  } finally {
    globalThis.fetch=mockFetch;
    delete globalThis.caches;
  }

  const {planReports,synthesisPrompt,modelReport}=await vite.ssrLoadModule("/src/modelReport.ts");
  const config={model,question:"接管后哪些步骤需要复核？",title:"接管与恢复",limit:32000,keywords:["接管"]};
  const numbers=Array.from({length:290},(_,i)=>i+1);
  const cards=numbers.map(n=>"样本-"+n+"｜"+"接管案例的恢复条件".repeat(100));
  const batches=planReports(cards,config);
  assert.ok(batches.length>1);
  assert.deepEqual(batches.flatMap(batch=>batch.ids),numbers);
  for(const batch of batches){
    assert.ok(batch.prompt.length<=config.limit);
    const included=Array.from(batch.prompt.matchAll(/样本-(\d+)｜/g),m=>Number(m[1]));
    assert.deepEqual(included,batch.ids);
  }
  assert.ok(batches.at(-1).prompt.includes("样本-290｜"));
  const answers=batches.map((batch,i)=>"## 批次证据-"+i+"号\n\n["+batch.ids[0]+"] "+"模拟发现".repeat(1000));
  const summary=synthesisPrompt(batches,answers,config);
  assert.ok(summary.prompt.length<=config.limit);
  answers.forEach((_,i)=>assert.ok(summary.prompt.includes("批次证据-"+i+"号")));
  const localDraft={format:"library",sources:numbers.map(n=>({paperId:"id"+n})),answer:"# 样本\n\n## 研究概览\n\n证据索引"};
  const final=modelReport({local:localDraft,config,batches},answers.map(text=>({text})),{batch:summary,reply:{text:"结论 [1] [2] [999]"}},batches.length+1);
  assert(final.answer.includes("结论 [1](#source-1) 〔未核编号 2〕 〔未核编号 999〕"));
  assert(final.answer.includes("证据索引"));
  assert.throws(()=>synthesisPrompt(batches,answers.slice(1),config));
  assert.throws(()=>planReports(["长文".repeat(20000)],config));
  const one=planReports([cards[0]],config);
  assert.equal(one.length,1);
  assert.ok(one[0].prompt.includes(config.question));
  assert.equal(upstream.length,0);

  const vectorOptions={...options,balanced:false,semantic:true};
  const translated=await retrieve(ws,ids,"跨语检索",vectorOptions);
  assert.ok(translated.some(e=>e.kind==="PDF 原文" && e.text.includes("handoff")));
  assert.doesNotMatch(JSON.stringify(upstream),/private|hidden|3425/);
  embed=false;
  assert.ok((await retrieve(ws,ids,"handoff",vectorOptions)).length);
  assert.match(messages.at(-1),/不可用/);
  assert.deepEqual(await models(),[model,"ollama:chat"]);
  const signal=new AbortController().signal;
  const count=()=>upstream.filter(item=>/responses|chat$/.test(item.url)).length;
  assert.equal(count(),0);
  const cross=await transport(origin+"/api/assistant/ask",{method:"POST",body:JSON.stringify({prompt,model}),
    headers:{Origin:"http://example.invalid","X-Research-Workspace":"assistant","Content-Type":"application/json"}});
  assert.equal(cross.status,403);
  await assert.rejects(ask(prompt,"ollama:renamed",signal),/本机文本模型/);
  await assert.rejects(ask(prompt,"ollama:chat:cloud",signal),/本机文本模型/);
  await assert.rejects(ask("x".repeat(120001),model,signal),/总长度/);
  assert.equal(count(),0);
  const result=await ask(prompt,model,signal);
  assert.equal(result.text,"根据报告 [1]。");
  assert.match(result.usage,/301.*27/);
  assert.equal(upstream.at(-1).input.input[0].content[0].text,prompt);
  assert.equal(upstream.at(-1).input.store,false);
  const local=await ask(prompt,"ollama:chat",signal);
  assert.match(local.usage,/核查原文/);
  assert.equal(upstream.at(-1).input.messages[0].content,prompt);
  await assert.rejects(ask(prompt,"failure",signal),error=>/429/.test(error.message)&&!/private/.test(error.message));
  assert.equal(count(),3);
  console.log("assistant-check passed · 8 papers, scoped versions, notes privacy, lexical & semantic fallback, preview parity, local and gateway mocks, no retry");
} finally {
  globalThis.fetch=transport;
  if(key===undefined)delete process.env.YDT_GATEWAY_KEY;
  else process.env.YDT_GATEWAY_KEY=key;
  server.close();
  await vite.close();
}

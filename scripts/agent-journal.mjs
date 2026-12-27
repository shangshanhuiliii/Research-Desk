// Append-only Agent annotations live beside an existing coverage snapshot.
// Screening, Agent interpretation and unique PDF matches have separate counts.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { coverage } from "./coverage.mjs";
import { info, knowledgeRoot } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";
import { referenceCheck } from "./knowledge-evidence.mjs";

const ratings = {high:"高度相关",indirect:"间接相关",low:"低相关",insufficient:"证据不足"};
const types = {consensus:"共识",conflict:"矛盾",gap:"研究空白",experiment:"验证实验",decision:"研究判断"};
function fail(message,status=400) { throw Object.assign(new Error(message),{status}); }
function integer(v,min,max=Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(v) || v<min || v>max) fail("序号、版本或分页参数超出范围。");
  return v;
}
function text(v,label,max=4000) {
  if (typeof v!=="string" || !v.trim() || v.length>max || v.includes("\0"))
    fail("请填写 "+max+" 字以内的"+label+"。");
  return v.trim();
}

// The task's P number and digest identify a particular version, including
// when a later rebuild chooses another primary attachment for the same paper.
async function reviewRecord(opts,root,t) {
  const {n,hash,relevance,page}=opts;
  integer(n,1,t.total);
  if (n>t.processed) fail("请先完成这篇论文的筛查。",409);
  if (!Object.hasOwn(ratings,relevance)) fail("请指定相关程度。");
  const note={n,hash,relevance,summary:text(opts.summary,"研判"),verified:false};
  if (opts.method!==undefined) note.method=text(opts.method,"方法");
  if (opts.limitations!==undefined) note.limitations=text(opts.limitations,"局限");
  if (page!==undefined || opts.quote!==undefined) {
    if (page===undefined || opts.quote===undefined) fail("核对原文需要同时提供物理页码和短引。");
    note.page=integer(page,1,1000000);
    note.quote=text(opts.quote,"短引",1000);
  }
  const {card}=await coverage("material",{library:t.library,task:t.task,n,hash,limit:1},root);
  const current=await currentIndex(root);
  if (!current) fail("请先更新全库索引。",409);
  const index=new DatabaseSync(current.dbPath,{readOnly:true});
  try {
    index.exec("PRAGMA trusted_schema=OFF");
    if (!index.prepare("SELECT 1 FROM copies WHERE libraryId=? AND id=? AND paperId=? AND hash=?")
        .get(t.library,card.id,card.paperId,hash)) fail("当前索引缺少任务中的原 PDF 版本，请核对文献与索引。",409);
    if (note.quote) {
      const pages=index.prepare("SELECT locator,text FROM pdf_pages WHERE hash=? AND locator=?").all(hash,String(page));
      if (!pages.length) fail("该 PDF 页没有已索引的文本。请核对物理页码。");
      if (referenceCheck(pages)(note)!=="matched")
        fail("该页未唯一命中引文。请提供更长的原文短引，或同时省略页码与短引并注明待核实。");
      note.verified=true;
    }
  } finally { index.close(); }
  return {...note,id:card.id,title:card.title};
}

function findingRecord(opts,reviews) {
  const {kind,papers}=opts;
  if (!Object.hasOwn(types,kind)) fail("未知的专题发现类型。");
  if (!Array.isArray(papers) || !papers.length || papers.length>reviews.size || new Set(papers).size!==papers.length ||
      papers.some(n=>!reviews.has(n))) fail("请引用已研判且互不重复的论文编号。");
  if (["conflict","consensus"].includes(kind) && papers.length<2) fail("共识和矛盾需引用至少两篇不同的论文。");
  // Pin each reference to the exact version the finding was based on.
  return {kind,text:text(opts.text,"专题发现",8000),refs:papers.map(n=>({n,version:reviews.get(n).reviewRevision}))};
}

function summarize(t,revision,reviews,findings) {
  const {task,topic,library,generatedAt,total,processed,completed}=t;
  const stats={task,topic,library,generatedAt,total,processed,completed,reviewed:reviews.size,
    pending:processed-reviews.size,verified:0,high:0,indirect:0,low:0,insufficient:0,findings:findings.length,revision};
  for (const row of reviews.values()) {
    stats[row.relevance]++;
    if (row.verified) stats.verified++;
  }
  return stats;
}

function queue(opts,dir,t,reviews) {
  const {filter="pending",offset=0,limit=20}=opts;
  integer(offset,0);integer(limit,1,100);
  if (!["pending","all","reviewed","verified",...Object.keys(ratings)].includes(filter)) fail("未知的队列筛选条件。");
  const db=new DatabaseSync(join(dir,"progress.sqlite"),{readOnly:true});
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    const candidates=db.prepare("SELECT n FROM papers WHERE n<=? AND finding IS NOT NULL ORDER BY n").all(t.processed);
    const selected=candidates.filter(({n})=>{
      const row=reviews.get(n);
      if (filter==="pending") return !row;
      if (filter==="reviewed") return !!row;
      if (filter==="verified") return row?.verified;
      return filter==="all" || row?.relevance===filter;
    });
    const read=db.prepare("SELECT id,hash,direction AS category,relevant,finding FROM papers WHERE n=?");
    const items=selected.slice(offset,offset+limit).map(({n})=>{
      const {id,hash,category,relevant,finding}=read.get(n);
      const {title,hits,gaps}=JSON.parse(finding);
      const row=reviews.get(n);
      return {n,id,hash,title,category,relevant:!!relevant,hits,gaps,reviewed:!!row,verified:false,...row};
    });
    const total=selected.length;
    return {items,total,next:offset+limit<total?offset+limit:null};
  } finally { db.close(); }
}
function md(s) {
  return String(s).replace(/\s+/gu," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replace(/([\\|*_\x60\[\]~$#])/g,"\\$1");
}
function report(s,reviews,findings,versions) {
  const lines=["# "+md(s.topic)+" · 研究记录","",
    "文献库 "+s.library+" · 任务 "+s.task+" · 记录版本 "+s.revision+" · 索引时间 "+new Date(s.generatedAt).toISOString(),"",
    "共 "+s.total+" 篇，已筛查 "+s.processed+" 篇，尚未筛查 "+(s.total-s.processed)+" 篇。已研判 "+s.reviewed+
      " 篇，筛查后待研判 "+s.pending+" 篇，尚未研判共 "+(s.total-s.reviewed)+" 篇。",
    "","高度相关 "+s.high+" 篇，间接相关 "+s.indirect+" 篇，低相关 "+s.low+" 篇，证据不足 "+s.insufficient+" 篇。",
    "","指定 PDF 页短引唯一命中 "+s.verified+" 篇。其余已研判的 "+(s.reviewed-s.verified)+" 篇未核实原文。短引命中只说明定位成功，Agent 的解释、创新性和实验设想仍需独立验证。",""];
  const older=new Set();
  for (const [kind,label] of Object.entries(types)) {
    const group=findings.filter(f=>f.kind===kind);
    if (!group.length) continue;
    lines.push("## "+label,"");
    for (const f of group) {
      const refs=f.refs.map(({n,version})=>{
        if (reviews.get(n).reviewRevision!==version) older.add(version);
        return "P"+n+"（版本 "+version+"）";
      });
      lines.push("- "+md(f.text)+"　依据 "+refs.join("、"),"");
    }
  }
  function show(r) {
    lines.push("### P"+r.n+" · "+md(r.title)+" · 版本 "+r.reviewRevision,"",
      "论文 "+md(r.id)+" · PDF "+r.hash,"",ratings[r.relevance]+" · "+md(r.summary),"");
    if (r.method) lines.push("方法　"+md(r.method),"");
    if (r.limitations) lines.push("局限　"+md(r.limitations),"");
    lines.push(r.verified?"原文第 "+r.page+" 页　「"+md(r.quote)+"」":"原文待核实","");
  }
  lines.push("## 逐篇研判","");
  for (const r of [...reviews.values()].sort((a,b)=>a.n-b.n)) show(r);
  if (older.size) {
    lines.push("## 专题发现引用的历史研判","","以下记录已被修订，保留原始出处供复核。","");
    for (const v of older) show(versions.get(v));
  }
  return lines.join("\n");
}

// A transaction appends exactly one event. An old context cannot change newer work.
// No database is created by a read-only MCP client.
export async function journal(action,opts,root=knowledgeRoot()) {
  const write=action==="review" || action==="finding";
  if (!write && !["status","queue","report"].includes(action)) fail("不支持的研究记录操作。",404);
  const {task,library,snapshot}=opts || {};
  let {revision}=opts||{};
  let bound;
  if(snapshot!==undefined){
    if(write || typeof snapshot!=="string" || !/^\d+\.\d+\.\d+$/.test(snapshot))fail("研究快照无效。");
    const [generation,count,version]=snapshot.split(".").map(Number);
    if(revision!==undefined&&revision!==version)fail("研判修订与快照不一致。",409);
    revision=version;
    bound={generation,count};
  }
  if((opts?.start>0||opts?.offset>0)&&!bound)fail("续读需要携带第一页返回的 snapshot，请重新获取。",409);
  if (write || revision!==undefined) integer(revision,0);
  // coverage() also enforces valid UUIDs, ordinary directories and task ownership.
  let t=await coverage("status",{task,library},root);
  const dir=join(root,library,".knowledge","tasks",task), path=join(dir,"agent-journal.sqlite");
  const note=action==="review" ? await reviewRecord(opts,root,t) : null;
  let exists=false;
  for (const suffix of ["","-wal","-shm","-journal"]) {
    const stat=await info(path+suffix);
    if (stat && (!stat.isFile() || stat.nlink!==1)) fail("研究记录路径异常。",409);
    if (!suffix) exists=!!stat;
  }

  const reviews=new Map(),findings=[],versions=new Map();
  let db;
  try {
    if (write || exists) {
      db=new DatabaseSync(path,{readOnly:!write});
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0");
      db.exec(write?"BEGIN IMMEDIATE":"BEGIN");
      if (write) db.exec("CREATE TABLE IF NOT EXISTS events(revision INTEGER PRIMARY KEY, data TEXT NOT NULL)");
    }
    const available=db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'").get();
    const latest=available?db.prepare("SELECT coalesce(max(revision),0) AS n FROM events").get().n:0;
    if (write && revision!==latest) fail("研究记录已有变化，请重新读取当前版本后再提交。",409);
    if (!write && revision>latest) fail("找不到指定的研究记录版本。",404);
    const target=revision??latest;
    // A completed batch may have advanced while waiting for the journal.
    if (latest && !t.completed) t=await coverage("status",{task,library},root);
    if(bound && (bound.generation!==t.generatedAt || bound.count>t.processed))fail("筛查进度或索引与快照不符。",409);
    let minimum=0;
    function apply(v,event) {
      if (event.task!==task || event.library!==library || event.generatedAt!==t.generatedAt)
        fail("研究记录与任务不一致。",409);
      if (event.review) {
        const row={...event.review,reviewRevision:v};
        reviews.set(row.n,row);
        versions.set(v,row);
      } else findings.push(event.finding);
      if(!Number.isSafeInteger(event.processed)||event.processed<minimum||event.processed>t.processed)fail("筛查记录不一致。",409);
      minimum=event.processed;
    }
    if (target) {
      const rows=db.prepare("SELECT revision,data FROM events WHERE revision<=? ORDER BY revision");
      for (const row of rows.iterate(target)) apply(row.revision,JSON.parse(row.data));
    }
    if(!write && revision!==undefined) {
      const processed=bound?.count??minimum;
      if(processed<minimum)fail("快照早于研判记录。",409);
      t={...t,processed,completed:processed===t.total};
    }
    if (write) {
      const event={task,library,generatedAt:t.generatedAt,processed:t.processed,created:Date.now(),
        ...(note ? {review:note} : {finding:findingRecord(opts,reviews)})};
      apply(latest+1,event);
      db.prepare("INSERT INTO events VALUES(?,?)").run(latest+1,JSON.stringify(event));
    }
    db?.exec("COMMIT");
    const status=summarize(t,write?latest+1:target,reviews,findings);
    status.snapshot=[t.generatedAt,t.processed,status.revision].join(".");
    if (action==="queue")return {...status,...queue(opts,dir,t,reviews),taskTotal:t.total};
    if (action==="report") return {...status,markdown:report(status,reviews,findings,versions)};
    return status;
  } catch (error) {
    if (db?.isTransaction) db.exec("ROLLBACK");
    if (error.errcode===5 || error.errcode===6) fail("其他客户端正在写入研究记录，请核对最新版本。",409);
    throw error;
  } finally { db?.close(); }
}

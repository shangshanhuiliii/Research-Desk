import {useEffect,useMemo,useRef,useState} from "react";
import {CheckCircle2,ChevronDown,Download,FileSearch,RotateCw,Search,X} from "lucide-react";
import type {BaseProps} from "./assistantData";
import {analysisApi,type Receipt} from "./analysisClient";
import {loadChecks,scanQuality,needsReview,reviewRef,type Finding} from "./qualityRunner";
import {openReaderTab} from "./readerNavigation";
import {readReading,writeReading} from "./readingFiles";
import {indexReading} from "./readingIndex";
import {abstractParts} from "./readingContext";
import {inspectAbstract} from "./abstractQuality.mjs";
import {abstractTypography} from "./abstractTypography.mjs";
import {repairMarkup,type EvidenceFinding} from "./readingAudit.mjs";
import "./quality.css";

type Props=BaseProps & {ids:string[];close:()=>void; select:(ids:string[])=>void};
const tabs=["全部","待检查","解析异常","稿件与附件","对照与数字","出处定位","引用","摘要","排版","分类","已核对","通过"];
const kinds = {baseline:"基线对照",unit:"百分点单位",number:"数字复核",location:"公式与页码"};
const unreviewed=(row?:Finding)=>row?.audit?.refs.filter(ref=>!ref.reviewed).length??0;
const checkedRef=(row?:Finding)=>row?.audit?.refs.filter(ref=>ref.reviewed).length??0;
type Item={id:string;name:string;title:string;hash:string;pages:number;receipt?:Receipt;row?:Finding;flags:string[]};
function flagsFor(r?:Finding,receipt?:Receipt) {
  const flags:string[]=[];
  if(receipt && receipt.status!=="completed")flags.push("解析异常");
  if(!r)flags.push("待检查");
  else {
    if(r.error || !r.ready || r.audit?.issues.length)flags.push("稿件与附件");
    if(r.issue || r.typography)flags.push("摘要");
    if(r.audit?.findings.some(v=>v.kind!=="location"))flags.push("对照与数字");
    if(r.audit?.findings.some(v=>v.kind==="location"))flags.push("出处定位");
    if(r.audit?.format.length)flags.push("排版");
    if(unreviewed(r))flags.push("引用");
    if(r.ready && r.audit && (!r.category || !r.topics?.length))flags.push("分类");
  }
  if(!flags.length)flags.push("通过");
  if(checkedRef(r))flags.push("已核对");
  return flags;
}
function csv(items:Item[]) {
  const rows=[["附件","论文","SHA-256","状态","核查时间","检查内容","最近请求","耗时(秒)","回执","问题","主类建议","主题建议","页码链接","同页短引","全部短引","文件","行号","原页","其他匹配页","短引或原句","提示","检查类别","人工核对"]];
  for(const {name,title,hash,flags,receipt,row:r} of items){
    const a=r?.audit;
    const details=[
      ...(a?.refs||[]).map(c=>({...c,kind:"引用",checked:c.reviewed?"已核对":"待复核"})),
      ...(a?.findings||[]).map(c=>({...c,kind:kinds[c.kind],quote:c.excerpt,why:c.message,other:c.other||[],checked:""})),
    ];
    for(const c of details.length?details:[undefined])rows.push([name,title,hash,flags.join(" / "),
      r?new Date(r.at).toLocaleString():"",r?.verified?"含 PDF 指纹":a?"索引快检":"",
      receipt?new Date(receipt.started).toLocaleString():"",String(receipt?.seconds??""),receipt?.error||receipt?.status||"",
      [r?.error,...(a?.issues||[]),r?.issue,...(r?.typography?.messages||[]),...(a?.format||[])].filter(Boolean).join(" / "),r?.category||"",
      r?.topics?.join("、")||"",String(a?.links??""),String(a?.matched??""),String(a?.quotes??""),c?c.part+".md":"",
      String(c?.line??""),String(c?.page??""),c?.other.join("、")||"",c?.quote||"",c?.why||"",c?.kind||"",c?.checked||""]);
  }
  const data=rows.map(v=>v.map(s=>'"'+(/^[\s]*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"').join(",")).join("\r\n");
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob(["\ufeff",data],{type:"text/csv;charset=utf-8"}));
  link.download="研读台-质量检查-"+new Date().toISOString().slice(0,10)+".csv";
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
export default function QualityCheck({ws,libraryId,ids,close,select,change,notify}:Props) {
  const dialog=useRef<HTMLDialogElement>(null), job=useRef<AbortController|null>(null);
  const [scope,setScope]=useState(ids.length?"picked":"all");
  const [rows,setRows]=useState<Record<string,Finding>>({});
  const [busy,setBusy]=useState(true),[progress,setProgress]=useState(0),[total,target]=useState(0),[note,message]=useState("");
  const [receipts,setReceipts]=useState<Receipt[]>([]),[receiptError,warn]=useState(false);
  const [query,search]=useState(""),[tab,filter]=useState("全部"),[limit,more]=useState(30);
  const [saving,save]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const [opened,open]=useState("");
  const reset=()=>{more(30);open("");panel.current?.scrollTo(0,0);};
  async function history(signal:AbortSignal){
    try {
      const list=(await analysisApi<Receipt[]>("history/"+libraryId)).filter(r=>!r.mode);
      if(!signal.aborted){setReceipts(list);warn(false);}
      return new Map([...list].reverse().map(r=>[r.hash,r]));
    } catch {if(!signal.aborted)warn(true);}
  }
  useEffect(()=>{
    dialog.current!.showModal();
    const controller=new AbortController();
    void Promise.all([loadChecks(libraryId,ws).catch(()=>({})),history(controller.signal)]).then(([data])=>{
      if(!controller.signal.aborted){setRows(data);setBusy(false);}
    });
    return ()=>{controller.abort();job.current?.abort();};
  },[libraryId]);

  const items=useMemo(()=>{
    const selected=new Set(ids);
    const last=new Map<string,Receipt>();
    for(const r of receipts)if(!last.has(r.hash))last.set(r.hash,r);
    return ws.papers.filter(p=>scope==="all"||selected.has(p.id)).flatMap(p=>p.files.map(hash=>{
      const snapshot=rows[hash],receipt=last.get(hash);
      const row=snapshot && (snapshot.at>=(receipt?.started??0)) ? snapshot : undefined;
      return {hash,id:p.id,name:ws.files[hash]?.name||hash,title:p.title,pages:ws.files[hash]?.pages||0,
        row,receipt,flags:flagsFor(row,receipt)};
    }));
  },[scope,ws,rows,receipts,ids]);
  const count=(v:string)=>items.filter(i=>i.flags.includes(v)).length;
  const checked=items.filter(i=>i.row).length;
  const visible=items.filter(i=>(tab==="全部"||i.flags.includes(tab))&&[i.title,i.name,i.row?.category,i.hash,
    ...(i.row?.topics||[]),...(i.row?.related||[]),...(i.row?.typography?.messages||[]),i.row?.issue,
    ...(i.row?.audit?.refs||[]).flatMap(v=>[v.why,v.quote]),
    ...(i.row?.audit?.findings||[]).flatMap(v=>[kinds[v.kind],v.message,v.excerpt])].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const quotes=items.reduce((n,i)=>n+(i.row?.audit?.quotes??0),0);
  const matched=items.reduce((n,i)=>n+(i.row?.audit?.matched??0),0);
  const totalRefs=items.reduce((n,i)=>n+unreviewed(i.row),0);
  const reviewed=items.reduce((n,i)=>n+checkedRef(i.row),0);
  const evidence=items.reduce((n,i)=>n+(i.row?.audit?.findings.length??0),0);
  const links=items.reduce((n,i)=>n+(i.row?.audit?.links??0),0);
  const locked=busy||saving;
  const exit=()=>{if(!saving){job.current?.abort();close();}};
  async function run(hashes:string[]) {
    if(!hashes.length||job.current)return;
    const controller=new AbortController();
    job.current=controller;
    setBusy(true);target(hashes.length);setProgress(0);message("");
    let done=0,missing=0,issues=0;
    try {
      const latest=await history(controller.signal);
      await scanQuality(libraryId,ws,hashes,true,controller.signal,(r,saved)=>{
        setRows(old=>({...old,[r.hash]:r}));
        if(!saved)missing++;
        const request=latest?.get(r.hash);
        if(needsReview(r)||(request&&request.status!=="completed"))issues++;
        setProgress(++done);
      },latest);
      message((controller.signal.aborted?"已停止，":"")+"本次检查 "+done+" 份附件，"+issues+" 份有项目需复核。"+
        (missing?"有 "+missing+" 份结果未能缓存，请及时导出。":""));
    } catch(e){message(e instanceof Error?e.message:"本机核查未完成");}
    finally{job.current=null;setBusy(false);}
  }
  async function mark(item:Item,index:number) {
    save(true);
    try {
      const draft=await readReading(libraryId,item.id,item.hash);
      if(draft.offline||draft.revision!==item.row?.revision)throw Error("稿件已变更，请先重新检查。");
      const next=await reviewRef(libraryId,item.row,index);
      setRows(old=>({...old,[item.hash]:next}));
      message("已更新本机核对标记，同一版本复查时保留。不改动短引或同页命中统计。");
    } catch(e){message(e instanceof Error?e.message:"无法保存核对标记");}
    finally{save(false);}
  }
  async function accept(item:Item,mode:"format"|"typography"|"abstract"="abstract") {
    const row=item.row!;
    save(true);
    try {
      const docs=await readReading(libraryId,item.id,item.hash);
      if(docs.offline||docs.revision!==row.revision)throw Error("磁盘稿件已变动，请重新检查。");
      const edited={...docs};
      if(mode==="typography") {
        const result=abstractTypography(docs.abstract);
        if(!row.typography||result.replacement!==row.typography.after || docs.abstract!==row.typography.before)
          throw Error("排版候选已变化，请重新检查。");
        edited.abstract=result.replacement;
      } else if(mode==="format") {
        for (const key of ["abstract","overview","analysis"] as const)edited[key]=repairMarkup(docs[key]);
        if(edited.abstract===docs.abstract && edited.overview===docs.overview && edited.analysis===docs.analysis)
          throw Error("无法安全修复，请打开解析稿手动核对。");
      } else {
        const updated=inspectAbstract(docs.abstract,["Abstract\n"+row.replacement]);
        if(!row.replacement || row.replacement!==updated.replacement)
          throw Error("请在研读页核对后手动编辑。");
        edited.abstract=updated.markdown;
      }
      const next=await writeReading(libraryId,item.id,item.hash,edited);
      await indexReading(change,item.id,item.hash,next);
      await run([item.hash]);
    } catch(e){message(e instanceof Error?e.message:"保存失败");}
    finally{save(false);}
  }
  function jump(i:Item,page?:number,quote?:string,section:"overview"|"analysis"="analysis"){
    const w=page?openReaderTab(libraryId,i.id,{hash:i.hash,page,quote}):openReaderTab(libraryId,i.id,undefined,
      {hash:i.hash,revision:i.row?.revision||"",section,chapter:-1,heading:"",snippet:""});
    if(!w)notify("请允许打开研读标签页。");
  }
  function evidenceRow(i:Item,c:EvidenceFinding,k:number){
    return <div className="q-ref q-finding" key={k}>
      <b>{kinds[c.kind]} · {c.part}.md 第 {c.line} 行</b>
      <p className="q-excerpt">{c.excerpt}</p>
      <p>{c.message}</p>
      <button onClick={()=>jump(i,undefined,undefined,c.part==="analysis"?"analysis":"overview")}>
        {c.part==="analysis"?"打开解析稿":"打开论文概览"}</button>
      {c.page && c.page<=i.pages && <button onClick={()=>jump(i,c.page)}>查看第 {c.page} 页</button>}
      {c.other?.map(p=><button key={p} onClick={()=>jump(i,p)}>对照第 {p} 页</button>)}
    </div>;
  }
  return <dialog className="quality" ref={dialog} aria-label="解析质量检查" onCancel={e=>{e.preventDefault();exit();}}>
    <header><div><h2><FileSearch/>解析质量检查</h2><small>本机核查 · 每个 PDF 版本单独计数 · 不调用模型</small></div>
      <button className="q-close" onClick={exit} disabled={saving} aria-label="关闭质量检查"><X/></button></header>
    <div className="q-bar">
      <select aria-label="检查范围" value={scope} disabled={locked} onChange={e=>{setScope(e.target.value);filter("全部");reset();message("");}}>
        <option value="all">全部文献 · {ws.papers.length} 篇</option>
        {!!ids.length&&<option value="picked">已选文献 · {ids.length} 篇</option>}
      </select>
      {busy?<button disabled={!job.current||saving} onClick={()=>job.current?.abort()}>停止检查</button>:
        <button className="primary" disabled={!items.length||locked} onClick={()=>run(items.map(i=>i.hash))}><RotateCw/>{checked?"重新检查":"开始检查"} · {items.length}</button>}
      <button disabled={!visible.length||locked} onClick={()=>csv(visible)}><Download/>导出当前结果</button>
    </div>
    <div className="q-info" role="status">
      {busy?(job.current?"正在逐份核对 PDF 与磁盘稿件　"+progress+" / "+total:"正在读取本机记录…"):
        note|| (checked?"显示上次检查快照。文件有变动时请重新检查。":"核对文件、摘要、分类与原文，检查基线胜负、百分数、百分点和公式页码。")}
      {receiptError&&" 未能获取本机调用记录，解析异常统计暂不可用。"}
      {busy&&<progress max={Math.max(total,1)} value={progress}/>}
    </div>
    <div className="q-stats">{[["已检查",checked+" / "+items.length],["已有正文",items.filter(i=>i.row?.ready).length],
      ["同页短引",matched+" / "+quotes],["待复核引用",totalRefs+" 处"],["数字与定位提示",evidence+" 处"]].map(([title,count])=><div key={title}><small>{title}</small><b>{count}</b></div>)}</div>
    <div className="q-bar"><label><Search/><input type="search" value={query} onChange={e=>{search(e.target.value);reset()}} placeholder="检索题名、方向、短引或问题" aria-label="检索检查结果"/></label>
      <button disabled={!visible.length||locked} onClick={()=>{select([...new Set(visible.map(v=>v.id))]);exit();}}>在助手中勾选对应论文</button></div>
    <nav>{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>{filter(t);reset()}}>{t} {t==="全部"?items.length:count(t)}</button>)}</nav>
    <div className="q-results" ref={panel}>
      {!visible.length&&<p>当前条件下没有附件。</p>}
      {visible.slice(0,limit).map(i=>{
        const {row:r,receipt,hash}=i,a=r?.audit;
        return <article key={hash}>
          <button className="q-line" aria-expanded={opened===hash} onClick={()=>open(opened===hash?"":hash)}>
            <span><b>{i.title}</b><small>{i.name}　·　{i.pages} 页</small></span>
            <span>{i.flags.map(f=><em key={f} data-ok={f==="通过"||f==="已核对"}>{f==="通过"&&<CheckCircle2/>}{f}</em>)}</span><ChevronDown/>
          </button>
          {opened===hash&&<section>
            <small>SHA-256　{hash.slice(0,16)}…　{r&&new Date(r.at).toLocaleString()}　{r?.verified?"已核对 PDF 指纹":r?.audit?"索引快检":""}</small>
            {receipt&&<p>最近请求　{new Date(receipt.started).toLocaleString()} · {receipt.seconds} 秒　{receipt.error||(receipt.status==="completed"?"已返回":"请核对调用记录")}</p>}
            {r?.error&&<p>{r.error}</p>}
            {r&&!r.ready&&!r.error&&<p>当前版本缺少解析正文。请在任务记录中核对已有回答和费用。</p>}
            {a&&<>
              <p>{[...a.issues,...a.format].join("　")}</p>
              {a.findings.map((c,k)=>evidenceRow(i,c,k))}
              {!!a.format.length&&<details><summary>排版修复</summary>
                <p>尝试补齐短引引号和公式边界，分隔与页码相连的网址，将公式中的美元单位写成 USD。保留原始回答和修改前的历史稿。</p>
                <button disabled={locked} onClick={()=>accept(i,"format")}>保留历史并修复排版</button></details>}
              <p>分类建议　{r?.category||"未提供主类"} · {r?.topics?.join("、")||"未提供研究主题"}</p>
              {!!r?.related?.length&&<p>关联方向　{r.related.join("　/　")}</p>}
              <p>共 {a.links} 处页码链接，{a.quotes} 处带短引。同页匹配 {a.matched} 处，其中重复 {a.repeated} 处，忽略标点匹配 {a.loose} 处。</p>
              {r?.issue&&<p>作者摘要　{r.issue}</p>}
              {r?.typography&&<details className="q-spaces"><summary>{r.typography.messages.join(" · ")}，查看修订</summary>
                <p>原文　{abstractParts(r.typography.before).original}</p>
                <p>建议　{abstractParts(r.typography.after).original}</p>
                <small>只清理上面标出的作者摘要空格。中译和原始回答保持不变。</small><br/>
                <button disabled={locked} onClick={()=>accept(i,"typography")}>保留历史并清理摘要空格</button></details>}
              {r?.replacement&&<details><summary>核对重新提取的摘要</summary>
                <p>原稿　{abstractParts(ws.papers.find(p=>p.id===i.id)?.readings?.[hash]?.abstract).original||"无"}</p>
                <p>候选　{r.replacement}</p><button disabled={locked} onClick={()=>accept(i)}>保留历史并采用新摘要</button></details>}
              {a.refs.map((c,k)=><div className="q-ref" data-reviewed={!!c.reviewed} key={k}>
                <b>{c.reviewed?"已人工核对 · ":""}{c.part}.md · 第 {c.line} 行　{c.why}</b>
                <p>{c.label}</p><p className="q-excerpt">{c.quote}</p>
                {c.page>0&&c.page<=i.pages?<button onClick={()=>jump(i,c.page,c.quote)}>原标第 {c.page} 页</button>:<small>原标第 {c.page} 页</small>}
                {c.other.slice(0,6).map(p=><button key={p} onClick={()=>jump(i,p,c.quote)}>对照第 {p} 页</button>)}
                {c.quote && c.page>0 && c.page<=i.pages && <button disabled={locked} onClick={()=>mark(i,k)}>
                  {c.reviewed?"撤销人工核对":"我已对照原文"}</button>}
              </div>)}
            </>}
            <div className="q-bar"><button onClick={()=>jump(i,1)}>查看 PDF</button>
              {r?.ready&&<button onClick={()=>jump(i)}>打开解析稿</button>}
              <button disabled={locked} onClick={()=>run([hash])}>检查此版本</button></div>
          </section>}
        </article>
      })}
      {visible.length>limit&&<button onClick={()=>more(limit+30)}>显示更多 · 还有 {visible.length-limit} 份</button>}
    </div>
    <footer>{checked>0&&<>纯页码链接 {links-quotes} 处 · 人工核对 {reviewed} 处。 </>}各项可重叠。数字与基线规则只提示可疑表述，未验证全部结论。</footer>
  </dialog>;
}

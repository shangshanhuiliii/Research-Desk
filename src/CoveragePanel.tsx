import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileSearch, Pause, Play, Plus, RefreshCw, X } from "lucide-react";
import { downloadMD } from "./assistantData";
import Markdown from "./Markdown";
import "./coveragePanel.css";

type Props = {
  libraryId:string;
  hashes:string[];
  pdf:(hash:string,page:number,quote?:string)=>void;
};
const counts = {relevant:"主题命中",matched:"短引命中",support:"支持候选",counter:"反例候选",missing:"材料不足"};
type Metric = keyof typeof counts;
type Task = Record<Metric,number> & {
  library:string; task:string; topic:string; scope:"selection"|"library"; terms:string[];
  total:number; processed:number; generatedAt:number; updated:number; completed:boolean;
};
const roles = {support:"支持候选",counter:"反例候选",context:"相关线索"};
const sources:Record<string,string> = {
  analysis:"AI 精读",overview:"论文概览",guide:"第三方导读",abstract:"摘要",
  digest:"导读增强 · 未读全文",value:"价值初筛",classify:"快速分类",catalog:"题录与标签",
};
type Clue = {
  role:keyof typeof roles; text:string; source:string; section?:string; locator?:string;
  page?:number|null; quote?:string; verification?:string;
};
type Finding = {
  n:number; title:string; hash:string; category:string; hits:string[];
  sources:string[]; gaps:string[]; clues:Clue[];
};
type Page = {items:Finding[]; total:number; next:number|null};

async function api<T>(action:string,body:object,signal?:AbortSignal):Promise<T> {
  const unavailable="请检查研读台本机服务，再刷新任务列表。";
  const r=await fetch("/api/knowledge/coverage/"+action,{
    method:"POST",body:JSON.stringify(body),signal,redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json","X-Research-Workspace":"knowledge-coverage"},
  }).catch(()=>{throw Error(unavailable)});
  if (!r.headers.get("content-type")?.includes("application/json")) throw Error(unavailable);
  const value=await r.json();
  if (!r.ok) throw Error(value.error || unavailable);
  return value;
}

function Paper({row,pdf}:{row:Finding;pdf:Props["pdf"]}) {
  return <details className="cv-paper">
    <summary><b>P{row.n}</b> {row.title}
      <small>{row.category} · {row.hits.length ? row.hits.join(" / ") : "未命中"} · {row.clues.length} 条线索</small>
    </summary>
    <div className="cv-row">
      <span title={row.hash}>{row.sources.map(s=>sources[s]||s).join("、") || "仅有题录"} · {row.hash.slice(0,10)}</span>
      <button onClick={()=>pdf(row.hash,1)}>查看 PDF</button>
    </div>
    {row.gaps.map(g=><small key={g}>{g}</small>)}
    {row.clues.map((c,i)=>{
      const page=c.page;
      const matched=c.verification==="matched" && !!c.quote && !!page && page>0;
      return <section key={i}>
        <div className="cv-row"><b>{roles[c.role]}</b>
          <small title={c.locator}>{[sources[c.source]||c.source,c.section,matched?"短引命中，待人工核实":
            c.verification==="page"?"仅定位到页":"未核实"].filter(Boolean).join(" · ")}</small>
          {!!page && page>0 && <button onClick={()=>pdf(row.hash,page,matched?c.quote:undefined)}>回查第 {page} 页</button>}
        </div>
        <p>{c.text}</p>
        {c.quote && <blockquote>{c.quote}</blockquote>}
      </section>;
    })}
  </details>;
}

function Papers({task,filter,pdf}:{task:Task;filter:Metric|"";pdf:Props["pdf"]}) {
  const [offset,go]=useState(0);
  const [page,show]=useState<Page>();
  const [error,fail]=useState("");
  const limit=10;
  useEffect(()=>{
    const controller=new AbortController();
    show(undefined); fail("");
    void api<Page>("items",{library:task.library,task:task.task,filter:filter||undefined,limit,offset},controller.signal)
      .then(data=>{if (!controller.signal.aborted) show(data)})
      .catch(e=>{if (!controller.signal.aborted) fail(e.message)});
    return ()=>controller.abort();
  },[offset,task,filter]);
  if (!page) return <p role="status">{error || "正在读取逐篇线索…"}</p>;
  if (!page.items.length) return <p>当前筛选下没有论文。</p>;
  return <>
    <div className="cv-row cv-pages">
      <small>{filter ? counts[filter] : "已处理论文"} · {offset+1}–{offset+page.items.length} / {page.total}</small>
      <button disabled={!offset} onClick={()=>go(offset-limit)}>上一页</button>
      <button disabled={page.next===null} onClick={()=>go(page.next!)}>下一页</button>
    </div>
    {page.items.map(row=><Paper key={row.n} row={row} pdf={pdf}/>)}
  </>;
}

// Only render a short slice of long reports. Download always keeps the whole Markdown.
function Report({task}:{task:Task}) {
  const [text,setText]=useState("");
  const [error,fail]=useState("");
  const [part,setPart]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void api<{markdown:string}>("report",{library:task.library,task:task.task},controller.signal)
      .then(r=>{if (!controller.signal.aborted) setText(r.markdown)})
      .catch(e=>{if (!controller.signal.aborted) fail(e.message)});
    return ()=>controller.abort();
  },[task]);
  const parts=useMemo(()=>{
    const chunks=text.split(/(?=^#### P\d+ · )/gm);
    const pages=[chunks[0]];
    for (let i=1;i<chunks.length;i+=10) pages.push(chunks.slice(i,i+10).join(""));
    return pages;
  },[text]);
  if (!text) return <p role="status">{error || "正在生成报告预览…"}</p>;
  return <>
    <div className="cv-row cv-pages">
      <select value={part} aria-label="预览报告章节" onChange={e=>setPart(+e.target.value)}>
        {parts.map((_,i)=><option key={i} value={i}>{i?"逐篇清单 · 第 "+i+" 页":"方向覆盖与实验建议"}</option>)}
      </select>
      <button onClick={()=>downloadMD(task.topic+(task.completed?"":"-阶段报告"),text)}><Download/>导出 Markdown</button>
    </div>
    <Markdown text={parts[part]}/>
  </>;
}

function CoverageDialog({libraryId:library,hashes,pdf,close}:Props & {close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const mounted=useRef(false);
  const pause=useRef(false);
  const [tasks,setTasks]=useState<Task[]>([]);
  const [selected,select]=useState("");
  const [busy,setBusy]=useState<""|"list"|"create"|"run"|"pause">("list");
  const [error,fail]=useState("");
  const [rev,reload]=useState(0);
  const [topic,title]=useState("");
  const [keywords,terms]=useState("");
  const [subset,scope]=useState(false);
  const [batch,size]=useState(20);
  const [view,choose]=useState<Metric|""|"report">("");
  const current=tasks.find(t=>t.task===selected);
  const running=busy==="run" || busy==="pause";
  const locked=!!busy;
  useEffect(()=>{
    mounted.current=true;
    if (!dialog.current?.open) dialog.current?.showModal();
    return ()=>{mounted.current=false;pause.current=true};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy("list");fail("");
    void api<{items:Task[]}>("list",{library},controller.signal).then(({items})=>{
      if (controller.signal.aborted) return;
      setTasks(items);
      select(prev=>items.some(t=>t.task===prev) ? prev : items[0]?.task || "");
    }).catch(e=>{if (!controller.signal.aborted) fail(e.message)})
      .finally(()=>{if (!controller.signal.aborted) setBusy("")});
    return ()=>controller.abort();
  },[library,rev]);

  function open(task:string) {
    select(task);choose("");fail("");
  }
  async function create() {
    setBusy("create");fail("");
    try {
      const list=keywords.split(/[,，；;、\n]+/gu).map(t=>t.trim()).filter(Boolean);
      const task=await api<Task>("create",{library,topic,terms:list,hashes:subset?hashes:undefined});
      if (mounted.current) {
        setTasks(prev=>[task,...prev]);open(task.task);title("");terms("");
      }
    } catch(e) {if (mounted.current) fail((e as Error).message)}
    finally {if (mounted.current) setBusy("")}
  }
  // A user action starts the loop. Pause, close, library switch or reload prevents
  // another step. The already submitted batch commits or rolls back on the server.
  async function run(task:string) {
    pause.current=false;
    setBusy("run");fail("");
    try {
      while (mounted.current && !pause.current) {
        const data=await api<Task>("step",{library,task,batch});
        if (!mounted.current) break;
        setTasks(prev=>[data,...prev.filter(t=>t.task!==data.task)]);
        if (data.completed) break;
      }
    } catch(e) {if (mounted.current) fail((e as Error).message)}
    finally {if (mounted.current) setBusy("")}
  }
  function leave() { pause.current=true; close(); }
  return <dialog className="cv-dialog" ref={dialog} aria-label="全覆盖研究"
    onCancel={e=>{e.preventDefault();leave()}} onKeyDown={e=>e.stopPropagation()}>
    <header className="cv-row">
      <h2><FileSearch/>全覆盖研究</h2>
      <button disabled={locked} title="刷新任务列表" aria-label="刷新任务列表" onClick={()=>reload(n=>n+1)}><RefreshCw/></button>
      <button aria-label="关闭全覆盖研究" title="关闭后本批结束即暂停" onClick={leave}><X/></button>
    </header>
    <div className="cv-body">
      <aside>
        <button disabled={locked} className="primary" onClick={()=>open("")}><Plus/>新建研究任务</button>
        <select aria-label="选择研究任务" disabled={locked} value={selected} onChange={e=>open(e.target.value)}>
          <option value="">新建研究任务</option>
          {tasks.map(t=><option key={t.task} value={t.task}>{t.processed}/{t.total} · {t.topic}</option>)}
        </select>
        <div className="cv-history">
          {tasks.map(t=><button key={t.task} disabled={locked} aria-pressed={t===current} onClick={()=>open(t.task)}>
            <strong>{t.topic}</strong>
            <small>{t.processed} / {t.total} 篇 · {t.completed?"已完成":t===current && running?"筛查中":t.processed?"可继续":"待开始"}</small>
            <small>{new Date(t.updated).toLocaleString()}</small>
          </button>)}
          {!tasks.length && !busy && <small>此库还没有研究任务。</small>}
        </div>
      </aside>
      <article key={selected}>
        {error && <p className="cv-error" role="alert">{error}</p>}
        {busy==="list" && <p role="status">正在读取当前库的研究任务…</p>}
        {!current && busy!=="list" && <form onSubmit={e=>{e.preventDefault();void create()}}>
          <h3>从一个研究问题开始</h3>
          <p>逐篇检查题录、知识卡和证据，按方向汇总支持与反例候选。仅在本机筛查，不调用模型，也不逐页检索 PDF。</p>
          <label>研究范围
            <select value={subset?"selection":"library"} onChange={e=>scope(e.target.value==="selection")}>
              <option value="library">当前文献库 · 全部已索引论文</option>
              <option value="selection" disabled={!hashes.length}>当前筛选结果 · {hashes.length} 个版本</option>
            </select>
          </label>
          <label>研究题目
            <input value={topic} required maxLength={500} onChange={e=>title(e.target.value)}
              placeholder="例如，人工接管后如何恢复任务？"/>
          </label>
          <label>中英检索词
            <textarea rows={3} value={keywords} onChange={e=>terms(e.target.value)}
              placeholder="人工接管，任务恢复，handoff，task recovery"/>
            <small>逗号或换行分隔，任一词按字面匹配即命中。留空时按题目中的空格和标点拆词。</small>
          </label>
          <p>创建后锁定材料快照，按论文去重，优先保留有解析且材料丰富的版本。后续更新索引不影响已建任务。</p>
          <button className="primary" disabled={locked || !topic.trim() || subset && !hashes.length}>
            {busy==="create"?"正在保存材料…":"创建任务"}</button>
        </form>}
        {current && busy!=="list" && <>
          <h3>{current.topic}</h3>
          <small>{current.scope==="selection"?"指定论文":"全库"} · 索引快照 {new Date(current.generatedAt).toLocaleString()}</small>
          <p>检索词 · {current.terms.join(" / ")}</p>
          <div className="cv-progress">
            <div className="cv-row">
              <strong role="status">{current.completed?"已完成":busy==="pause"?"本批完成后暂停":running?"正在筛查":current.processed?"已暂停":"待开始"} · {current.processed} / {current.total} 篇</strong>
              {!current.completed && <>
                <select value={batch} disabled={locked} aria-label="每批篇数" onChange={e=>size(+e.target.value)}>
                  {[1,10,20,50,100].map(n=><option key={n} value={n}>每批 {n} 篇</option>)}
                </select>
                {running ? <button disabled={busy==="pause"} onClick={()=>{pause.current=true;setBusy("pause")}}><Pause/>暂停</button> :
                  <button className="primary" onClick={()=>void run(current.task)}><Play/>{current.processed?"继续筛查":"开始筛查"}</button>}
              </>}
            </div>
            <progress max={current.total} value={current.processed} aria-label="研究进度"/>
            <small>{current.completed?"报告已保存至本机任务目录。":"关闭或刷新后本批结束即暂停，下次手动继续。"}</small>
          </div>
          <p>支持和反例按实验、结论与局限的措辞初筛。PDF 短引命中仅代表文字匹配，仍需人工核实。</p>
          <div className="cv-row cv-tabs">
            <button disabled={locked} aria-pressed={view===""} onClick={()=>choose("")}>逐篇线索</button>
            {(Object.keys(counts) as Metric[]).map(k=><button key={k} disabled={locked} aria-pressed={view===k}
              onClick={()=>choose(k)}>{counts[k]} {current[k]}</button>)}
            <button disabled={locked || !current.processed} aria-pressed={view==="report"}
              onClick={()=>choose("report")}>{current.completed?"研究报告":"阶段报告"}</button>
          </div>
          {!running && current.processed>0 && (view==="report" ? <Report task={current}/> :
            <Papers key={view} task={current} filter={view} pdf={(hash,page,quote)=>{leave();pdf(hash,page,quote)}}/>)}
        </>}
      </article>
    </div>
  </dialog>;
}

export default function CoveragePanel(props:Props) {
  const [open,show]=useState(false);
  return <>
    <button type="button" onClick={()=>show(true)}><FileSearch/>全覆盖研究</button>
    {open && createPortal(<CoverageDialog key={props.libraryId} {...props} close={()=>show(false)}/>,document.body)}
  </>;
}

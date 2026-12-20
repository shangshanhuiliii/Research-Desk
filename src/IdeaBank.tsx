import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, BookOpen, Check, CircleHelp, Download, FlaskConical,
  Lightbulb, NotebookPen, Pencil, Plus, RefreshCw, Search, Star, X,
} from "lucide-react";
import IdeaResearch from "./IdeaResearch";
import type { Change, Jump, Paper, Workspace } from "./model";
import { fields, ideaMarkdown, loadIdeas, newIdea, stages, writeIdea, type Idea } from "./ideaFiles";
import { validQuestion, type ResearchQuestion } from "./researchTypes";
import Markdown from "./Markdown";
import "./idea-bank.css";

type Props = {
  libraryId: string; ws: Workspace; change: Change;
  openPaper: (id:string,target?:Jump)=>void; openTopics: (id:string)=>void;
  notify: (message:string)=>void;
};

const date = (t:number) => new Date(t).toLocaleDateString("zh-CN", {year:"numeric",month:"short",day:"numeric"});
const words = (v:string) => v.trim().toLowerCase().split(/\s+/).filter(Boolean);
const splitTags = (v:string) => Array.from(new Set(v.split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean)));
const sections = [
  ["question",CircleHelp], ["review",Search], ["experiment",FlaskConical], ["notes",NotebookPen],
] as const;

function exportIdea(item:Idea) {
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([ideaMarkdown(item)], {type:"text/markdown;charset=utf-8"}));
  a.download="想法-"+item.title.slice(0,65).replace(/[\\/:*?"<>|]/g,"-")+".md";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

function Editor({item, papers, busy, close, save}:{
  item:Idea; papers:Paper[]; busy:boolean; close:()=>void; save:(v:Idea)=>Promise<void>;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [v,set]=useState(item);
  const [tags,setTags]=useState(item.tags.join("，"));
  const [query,search]=useState("");
  const [picker,setPicker]=useState(!!item.paperIds.length);
  const [error,fail]=useState("");
  const dirty = v !== item || tags !== item.tags.join("，");
  const cancel = () => { if (!busy && (!dirty || confirm("放弃尚未保存的修改？"))) close(); };
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    el.querySelector("textarea")?.focus();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    if(!dirty)return;
    function warn(e:BeforeUnloadEvent) {e.preventDefault();e.returnValue=true;}
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[dirty]);
  const tokens=words(query);
  const matches=papers.filter(p=>!v.paperIds.includes(p.id) &&
    tokens.every(t=>[p.title,p.authors,p.category,...p.tags].join(" ").toLowerCase().includes(t))).slice(0,12);
  const submit = async () => {
    if(!v.original.trim() || busy) return;
    fail("");
    const clean = {...v,tags:splitTags(tags),title:v.title.trim() || v.original.trim().split("\n")[0].slice(0,60)};
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) clean[k]=v[k].trim();
    try {await save(clean);} catch(e){fail((e as Error).message);}
  };
  return <dialog className="ib-editor" aria-label={v.revision?"编辑想法":"新建想法"} ref={dialog}
    onCancel={e=>{e.preventDefault();cancel()}}
    onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();void submit();}}}>
    <header><h2>{v.revision?"编辑想法":"新建想法"}</h2><button type="button" aria-label="关闭" onClick={cancel}><X/></button></header>
    <fieldset disabled={busy}>
      <label>最初的想法<textarea rows={3} value={v.original} placeholder="先写一句就能保存，之后再慢慢补充。" onChange={e=>set({...v,original:e.target.value})}/></label>
      <label>标题<input value={v.title} placeholder="留空时使用第一行" onChange={e=>set({...v,title:e.target.value})}/></label>
      <div className="ib-line">
        <label>标签<input value={tags} placeholder="用逗号分隔" onChange={e=>setTags(e.target.value)}/></label>
        <label>阶段<select value={v.stage} onChange={e=>set({...v,stage:e.target.value as Idea["stage"]})}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
      </div>
      <details className="ib-picker" open={picker} onToggle={e=>setPicker(e.currentTarget.open)}>
        <summary>关联文献 · {v.paperIds.length} 篇</summary>
        <input type="search" aria-label="搜索关联文献" placeholder="查找标题、作者或标签" value={query} onChange={e=>search(e.target.value)}/>
        <div>{[...v.paperIds,...matches.map(p=>p.id)].map(id=><label key={id}>
          <input type="checkbox" checked={v.paperIds.includes(id)} onChange={e=>set({...v,paperIds:e.target.checked?[...v.paperIds,id]:v.paperIds.filter(x=>x!==id)})}/>
          {papers.find(p=>p.id===id)?.title||"本库暂未找到的文献"}</label>)}
          {!matches.length && !v.paperIds.length && <p>没有匹配的文献，可以先保存想法。</p>}
        </div>
      </details>
      {sections.map(([k])=><label key={k}>{fields[k]}<textarea rows={k==="review"||k==="notes"?5:3}
        placeholder="选填，支持 Markdown" value={v[k]} onChange={e=>set({...v,[k]:e.target.value})}/></label>)}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <footer><button disabled={busy} onClick={cancel}>取消</button>
      <button className="primary" title="Ctrl + Enter" disabled={busy||!v.original.trim()} onClick={submit}><Check/>{busy?"保存中…":"保存想法"}</button>
    </footer>
  </dialog>;
}

export default function IdeaBank({ws, libraryId, openPaper, openTopics, notify, change}:Props) {
  const [data,setData]=useState<Awaited<ReturnType<typeof loadIdeas>>>();
  const [failure,fail]=useState("");
  const [pending,wait]=useState(false);
  const [busy,setBusy]=useState(false);
  const [edit,setEdit]=useState<Idea>();
  const [selected,select]=useState("");
  const [query,search]=useState("");
  const [stage,filter]=useState("");
  const [tag,choose]=useState("");
  const [starred,favorites]=useState(false);
  const [detail,show]=useState(false);
  const list=useRef<HTMLDivElement>(null);
  const refresh=useCallback(async()=>{
    wait(true);
    try {setData(await loadIdeas(libraryId));fail("");}
    catch(e){fail((e as Error).message);}
    finally{wait(false);}
  },[libraryId]);
  useEffect(()=>{void refresh();},[refresh]);
  const papers=useMemo(()=>new Map(ws.papers.map(p=>[p.id,p])),[ws.papers]);
  const all=data?.ideas||[];
  const tags=Array.from(new Set(all.flatMap(i=>i.tags)));
  const terms=words(query);
  const found=all.filter(i=>(!stage||i.stage===stage)&&(!tag||i.tags.includes(tag))
    &&(!starred||i.starred)&&terms.every(t=>[i.title,i.original,i.question,i.experiment,i.review,i.notes,...i.tags,
      ...i.paperIds.map(id=>papers.get(id)?.title)].join(" ").toLowerCase().includes(t)));
  const current=found.find(i=>i.id===selected)||found[0];
  const locked=busy||pending||data?.offline||!data||!!failure;
  const reset=()=>{search("");filter("");choose("");favorites(false);};
  const pick=(item:Idea)=>{select(item.id);show(true);};
  const linked=current?.paperIds.filter(id=>papers.has(id))||[];
  const question=ws.research?.find(q=>q.id===current?.id);
  async function save(item:Idea) {
    setBusy(true);
    try {
      const saved=await writeIdea(libraryId,{...item,updated:Date.now()});
      setData(prev=>prev && {...prev,ideas:[saved,...prev.ideas.filter(i=>i.id!==item.id)].sort((a,b)=>b.created-a.created)});
      if (edit) {
        reset();setEdit(undefined);pick(saved);
        if (!item.revision) list.current?.scrollTo(0,0);
        notify("想法已保存到本机。");
      }
      if (stage && stage!==item.stage) filter("");
      await refresh();
    } finally {setBusy(false);}
  }
  function update(item:Idea) { void save(item).catch(e=>notify(e.message)); }
  async function promote(i:Idea) {
    if (!linked.length || busy) return;
    setBusy(true);
    try {
      await change(d=>{
        const questions=d.research??=[];
        if (questions.some(q=>q.id===i.id)) throw Error("这条想法已加入选题。");
        const q:ResearchQuestion={id:i.id,updated:Date.now(),origin:"想法库 · "+i.title,
          question:i.question||i.title,motivation:i.original,experiment:i.experiment,paperIds:linked,
          sourceIds:[],projectIds:[],hypothesis:"",baseline:"",metrics:"",resources:"",risks:"",stop:""};
        if(!validQuestion(d,q)) throw Error("文献已变动，请重新核对关联。");
        questions.unshift(q);
      });
      notify("已复制到 Atlas 的「选题灵感 → 我的问题」，两份内容可独立修改。");
    } catch { /* The workspace writer displays the save error. */ }
    finally {setBusy(false);}
  }
  return <main className={"ib"+(detail&&current?" ib-open":"")} aria-label="想法库">
    <header className="ib-bar">
      <button className="ib-back" onClick={()=>show(false)}><ArrowLeft/>列表</button>
      <h1>想法库</h1><span className="ib-count">{all.length}</span>
      <div className="ib-spacer"/>
      {data?.offline && <small>离线只读</small>}
      <button className="ib-icon" aria-label="重新加载想法" title="从本机重新加载" disabled={busy||pending} onClick={refresh}><RefreshCw/></button>
      <button className="primary" disabled={locked} onClick={()=>setEdit(newIdea())}><Plus/>新建想法</button>
    </header>
    {failure && <div role="alert">{failure}</div>}
    {!!data?.errors.length && <details className="ib-alert"><summary>有 {data.errors.length} 份想法文件无法解析，原文件已保留</summary>{data.errors.map(s=><p key={s}>{s}</p>)}</details>}
    <div className="ib-panels">
      <section className="ib-left" aria-label="想法列表">
        <div className="ib-controls">
          <label className="ib-search"><Search/><input type="search" aria-label="搜索想法" placeholder="搜索想法、笔记或文献" value={query} onChange={e=>search(e.target.value)}/></label>
          <div className="ib-line">
            <select aria-label="按阶段筛选" value={stage} onChange={e=>filter(e.target.value)}><option value="">全部阶段</option>
              {stages.map(s=><option key={s} value={s}>{s} · {all.filter(i=>i.stage===s).length}</option>)}</select>
            <select aria-label="按标签筛选" value={tag} onChange={e=>choose(e.target.value)}><option value="">全部标签</option>
              {tags.map(t=><option key={t}>{t}</option>)}</select>
            <button className="ib-icon" title="仅看星标" aria-label="仅看星标" aria-pressed={starred} onClick={()=>favorites(!starred)}><Star fill={starred?"currentColor":"none"}/></button>
          </div>
        </div>
        <div ref={list} className="ib-list">
          {found.map(i=><button key={i.id} aria-current={current===i?"true":undefined} className="ib-card" onClick={()=>pick(i)}>
            <span><i data-stage={i.stage}/>{i.stage}{i.starred && <Star fill="currentColor"/>}<time>{date(i.created)}</time></span>
            <strong>{i.title}</strong>
            <small>{i.tags.length?i.tags.join("  ·  "):i.original!==i.title?i.original:""}</small>
          </button>)}
          {!found.length && <div className="ib-empty">{pending?"正在读取想法…":failure?"请检查本机服务。":all.length?<><p>没有符合条件的想法。</p><button onClick={reset}>清除筛选</button></>:"从一句话开始，先把想法记下来。"}</div>}
        </div>
      </section>
      {current ? <article className="ib-article" key={current.id} aria-label="想法详情">
        <div className="ib-body">
          <div className="ib-tools">
            <select aria-label="更改阶段" disabled={locked} value={current.stage} onChange={e=>update({...current,stage:e.target.value as Idea["stage"]})}>
              {stages.map(s=><option key={s}>{s}</option>)}</select>
            <small>更新于 {date(current.updated)}</small><div className="ib-spacer"/>
            <button className="ib-icon" aria-pressed={current.starred} aria-label="星标想法" title="星标想法" disabled={locked} onClick={()=>update({...current,starred:!current.starred})}><Star fill={current.starred?"currentColor":"none"}/></button>
            <button className="ib-icon" aria-label="导出 Markdown" title="导出 Markdown" onClick={()=>exportIdea(current)}><Download/></button>
            <button disabled={locked} onClick={()=>setEdit(current)}><Pencil/>编辑</button>
          </div>
          <h2>{current.title}</h2>
          <div className="ib-tags">{current.tags.map(t=><button key={t} onClick={()=>{choose(tag===t?"":t);show(false)}} aria-pressed={tag===t}>{t}</button>)}</div>
          <section className="ib-original"><h3><Lightbulb/>{fields.original}</h3><p>{current.original}</p>
            <IdeaResearch key={libraryId+current.id} idea={current} library={libraryId} openPdf={(hash,page,quote)=>{
              const paper=ws.papers.find(p=>p.files.includes(hash));
              if (!paper || !ws.files[hash] || page<1 || page>ws.files[hash].pages) return notify("当前库缺少这个 PDF 版本或页码，请核对附件。");
              openPaper(paper.id,{hash,page,...(quote ? {quote} : {})});
            }}/>
          </section>
          {sections.map(([key,Icon])=>current[key]&&<section className="ib-section" key={key}>
            <h3><Icon/>{fields[key]}</h3><Markdown text={current[key]}/>
          </section>)}
          <section className="ib-section ib-papers">
            <h3><BookOpen/>关联文献 · {linked.length}</h3>
            {linked.map(id=><button key={id} onClick={()=>openPaper(id)}>{papers.get(id)!.title}<ArrowUpRight/></button>)}
            {current.paperIds.length>linked.length && <p>部分关联文献当前不可用，原关联仍保留。</p>}
          </section>
          <div className="ib-bottom">
            {!linked.length?<button disabled={locked} onClick={()=>setEdit(current)}><Plus/>关联本库文献</button>:
              question ? <button onClick={()=>openTopics(question.paperIds[0])}>查看选题与笔记<ArrowUpRight/></button>:
              <button disabled={busy} onClick={()=>promote(current)}><Plus/>复制为研究问题</button>}
            {!current.notes && <button disabled={locked} onClick={()=>setEdit(current)}><NotebookPen/>补充笔记</button>}
          </div>
        </div>
      </article> : <div className="ib-empty ib-right"><Lightbulb/><h2>{all.length?"选择一条想法":"把灵感留在这里"}</h2>
        <p>{all.length?"调整左侧筛选，找到想继续研究的问题。":"不需要先关联论文，可以随时添加笔记和最小实验。"}</p></div>}
    </div>
    {edit && <Editor item={edit} papers={ws.papers} busy={busy} save={save} close={()=>setEdit(undefined)}/>}
  </main>;
}

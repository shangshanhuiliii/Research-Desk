import { arxivId } from "./arxiv.mjs";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, RefreshCw, X } from "lucide-react";
import type { Paper } from "./model";
import type { Publication } from "./publicationData.mjs";
import { usePublications } from "./publications";
import { shortName } from "./atlasView";
import "./atlas-publication.css";

type Facets = {venue:string;status:string};
export function PublicationFilters({rows,venue,status,filter}:Facets & {
  rows:Facets[];filter:(patch:Partial<Facets>)=>void;
}) {
  function field(key:keyof Facets,title:string,value:string,other:keyof Facets,limit:string) {
    const counts=new Map<string,number>();
    for(const row of rows) {
      if(!row[key] || (limit && row[other]!==limit)) continue;
      counts.set(row[key],(counts.get(row[key])||0)+1);
    }
    if(value&&!counts.has(value))counts.set(value,0);
    const options=[...counts].sort(([a,n],[b,m])=>m-n||a.localeCompare(b,"zh-CN"));
    return <select aria-label={title} title={value||title} value={value} disabled={!options.length}
      onChange={e=>filter({[key]:e.target.value})}>
      <option value="">全部{title}</option>
      {options.map(([name,count])=><option key={name} value={name}>{name} · {count}</option>)}
    </select>;
  }
  return <section className="ga-pub-filters" aria-label="发表信息筛选">
    <h3>发表信息</h3>
    {field("venue","发表渠道",venue,"status",status)}
    {field("status","发表状态",status,"venue",venue)}
  </section>;
}

function Link({url,text}:{url?:string;text:string}) {
  if(!url || !/^https?:\/\/\S+$/i.test(url))return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" title={text}>{text}<ArrowUpRight/></a>;
}

export function PublicationLine({paper,pub}:{paper:Paper;pub?:Publication}) {
  const year=pub?.year || (paper.year && "稿件 "+paper.year);
  return <div className="ga-pub-line" data-status={pub?.status}>
    {(pub?.venue||year) && <span>{[pub?.venue,year].filter(Boolean).join(pub?.year?" ":" · ")}</span>}
    <span className="ga-pub-status">{pub?.status || "未查询"}</span>
    <Link url={pub?.source} text="来源"/>
  </div>;
}

export function PublicationInfo({paper,hash,arxiv,update}:{paper:Paper;hash:string;arxiv?:string;update:()=>void}) {
  const {get,checking,error}=usePublications();
  const pub=get(paper,hash),loading=checking(paper,hash),message=error(paper,hash);
  const id=arxivId(pub?.arxiv) || arxivId(arxiv);
  const handbook=paper.atlas?.SHA256===hash ? paper.atlas : undefined;
  return <section className="ga-pub-info" aria-label="论文发表信息">
    <div>
      <PublicationLine paper={paper} pub={pub}/>
      <button aria-label="更新此篇发表信息" disabled={loading} onClick={update}>
        <RefreshCw/>{loading?"查询中":"更新此篇"}
      </button>
    </div>
    {id && <Link url={"https://arxiv.org/abs/"+id} text={"arXiv:"+id}/>}
    {(!pub || pub.status==="暂未查到") && (handbook?.载体或待核说明 || handbook?.发表类别) &&
      <p>手册记录（待核）　{handbook.载体或待核说明 || handbook.发表类别}</p>}
    {pub && <details>
      <summary>{[pub.type,pub.proof].filter(Boolean).join(" · ")||"查询详情"}</summary>
      <p>上次查询　{new Date(pub.checkedAt).toLocaleDateString("zh-CN")}</p>
      {pub.publishedTitle && pub.publishedTitle!==paper.title && <p>发表题名　{pub.publishedTitle}</p>}
      {pub.note && <p>{pub.note}</p>}
      <div>
        {pub.doi && <Link url={"https://doi.org/"+pub.doi} text={"DOI "+pub.doi}/>}
        {pub.original!==pub.source && <Link url={pub.original} text="原始版本"/>}
        {pub.second!==pub.source && pub.second!==pub.original && <Link url={pub.second} text="补充来源"/>}
      </div>
    </details>}
    {message && !loading && <p className="ga-pub-error" role="alert">查询失败 · {message}</p>}
  </section>;
}

type DialogProps={
  all:Paper[];picked:Paper[];filtered:Paper[];single?:Paper;scoped:boolean;
  hash:(p:Paper)=>string;close:()=>void;
};
export function PublicationDialog({all,picked,filtered,single,scoped,hash,close}:DialogProps) {
  const dialog=useRef<HTMLDialogElement>(null);
  const {refresh,auto,setAuto,progress,cancel,error,syncWarning}=usePublications();
  const {total,done,failed,updated,running}=progress;
  const [scope,choose]=useState(single?"仅此篇":picked.length?"已选文献":scoped?"筛选结果":"全库文献");
  const groups:Record<string,Paper[]>=single ? {"仅此篇":[single]} : {};
  Object.assign(groups,{"已选文献":picked,"筛选结果":filtered,"全库文献":all});
  const papers=groups[scope];
  const targets=papers.filter(p=>p.files.length);
  const errors=all.map(p=>({p,message:error(p,hash(p))})).filter(r=>r.message);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function submit() {
    refresh(targets,Object.fromEntries(targets.map(p=>[p.id,hash(p)])));
  }
  return createPortal(<dialog className="ga-pub-dialog" aria-label="更新发表信息" ref={dialog}
    onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>更新发表信息</h2><button onClick={close} aria-label="关闭发表信息"><X/></button></header>
    <p>使用论文题名、作者或编号在线查询公开题录，不发送 PDF、解析或笔记。不调用大模型，不产生模型费用。</p>
    {syncWarning && <p className="ga-pub-error" role="status">{syncWarning}</p>}
    <fieldset disabled={running}>
      <legend>查询范围</legend>
      {Object.entries(groups).map(([name,list])=><label key={name}>
        <input type="radio" name="publication-scope" aria-label={name} disabled={!list.length}
          checked={name===scope} onChange={()=>choose(name)}/>{name}<small>{list.length} 篇</small>
      </label>)}
    </fieldset>
    {scope==="仅此篇" && single ? <p>{single.title}</p> : targets.length>0 && <details>
      <summary>{scope} · 查看 {targets.length} 篇文献</summary>
      <ol>{targets.map(p=><li key={p.id}>{p.title}</li>)}</ol>
    </details>}
    {targets.length<papers.length && <p>有 {papers.length-targets.length} 篇缺少 PDF 附件，本次跳过。</p>}
    <label className="ga-pub-auto">
      <input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>新论文自动查询发表信息
    </label>
    {total>0 && <section className="ga-pub-progress" role="status">
      {running?"正在查询":done<total?"已停止":"上次查询"} {done}/{total} · 更新 {updated} 篇 · 失败 {failed} 篇
      <progress value={done} max={total} aria-label="发表信息查询进度"/>
    </section>}
    {!!errors.length && <details className="ga-pub-error">
      <summary>查看查询失败原因 · {errors.length} 篇</summary>
      <ul>{errors.map(({p,message})=><li key={p.id}>{shortName(p)} · {message}</li>)}</ul>
    </details>}
    <footer>
      {running?<button onClick={cancel}>取消更新</button>:<button onClick={close}>关闭</button>}
      {running?<button className="primary" onClick={close}>后台继续</button>:
        <button className="primary" aria-label="确认更新" disabled={!targets.length} onClick={submit}>确认更新 · {targets.length} 篇</button>}
    </footer>
  </dialog>,document.body);
}

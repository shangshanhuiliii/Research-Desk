import { useEffect,useMemo,useState } from "react";
import { Download, BookOpen, Sparkles, RefreshCw, FileText } from "lucide-react";
import { loadReport, documentText, paperIds,downloadMD, type BaseProps } from "./assistantData";
import AnswerText from "./AnswerText";
import {ReportBody} from "./ResearchReport";
import "./assistant.css";

type Props=BaseProps & {library:BaseProps["ws"];initialReport?:string;open:(id:string)=>void;assist:(ids:string[],question?:string,context?:string)=>void};
export default function AtlasReports({library,ws,open,assist,libraryId,notify,initialReport}:Props){
  const [id,select]=useState(initialReport??""),[query,filter]=useState(""),[rev,refresh]=useState(0);
  const [disk,read]=useState<{id:string;text?:string}>();
  const visible=useMemo(()=>{
    const ids=new Set(ws.papers.map(p=>p.id));
    return (ws.reports??[]).filter(r=>r.sources.some(s=>ids.has(s.paperId)) &&
      [r.title,r.answer,r.question,...r.sources.map(s=>s.title)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  },[query,ws.papers,ws.reports]);
  const report=visible.find(r=>r.id===id)??visible[0];
  useEffect(()=>{
    let active=true;
    if(report)loadReport(libraryId,report).then(text=>{if(active)read({id:report.id,text})})
      .catch(()=>{if(active)read({id:report.id})});
    return ()=>{active=false};
  },[libraryId,report?.id,rev]);
  const current=disk && disk.id===report?.id?disk:undefined;
  const text=report && (current?.text??documentText(report,report.title));
  const included=new Set(report?paperIds(report):[]);
  const papers=ws.papers.filter(p=>included.has(p.id));
  return <section className="ai-reports">
    <aside><h2>专题研究</h2>
      <input type="search" aria-label="搜索专题文档" value={query} placeholder="查找文档、问题或来源" onChange={e=>filter(e.target.value)}/>
      {visible.map(r=><button key={r.id} aria-pressed={r===report} onClick={()=>select(r.id)}><FileText/><span>{r.title}
        <small>{new Date(r.time).toLocaleDateString()} · {paperIds(r).length} 篇</small></span></button>)}
    </aside>
    {report && text?<article className={report.format==="library"?"lr-archive":""}>
      <header><button onClick={()=>refresh(v=>v+1)}><RefreshCw/>重新载入</button>
        <button onClick={()=>downloadMD(report.title,text)}><Download/>导出 Markdown</button>
        <button className="primary" onClick={()=>assist(papers.map(p=>p.id),"复核这份报告中的关键假设，寻找反例。",text.slice(0,4000))}><Sparkles/>继续研究</button></header>
      <small>{current?(current.text===undefined?"离线缓存 · 暂时无法读取磁盘文件":"research/"+report.id+".md"):"正在读取磁盘稿件…"}</small>
      {report.format==="library"?<ReportBody key={report.id} ws={library} {...{text,libraryId,notify}} sources={report.sources}/>:<>
      <div className="ai-links">{papers.map(p=><button key={p.id} onClick={()=>open(p.id)}><BookOpen/>{p.atlas?.简称||p.title}</button>)}</div>
      <AnswerText {...{text,libraryId,ws,notify}} sources={report.sources}/></>}
    </article>:<div className="ai-reports-empty"><FileText size={34}/><h2>{query?"没有匹配文档":"在这里积累跨论文研究"}</h2>
      <p>用上方「全库研究分析」在本地生成报告，或在 AI 助手中将回答与检索材料保存为 Markdown。</p>
      {!!ws.papers.length && <button className="primary" onClick={()=>assist(ws.papers.map(p=>p.id),"请按研究问题整理当前文献的技术路线、分歧和未验证假设。")}>开始专题研究</button>}
    </div>}
  </section>;
}

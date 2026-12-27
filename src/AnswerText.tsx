import { useRef } from "react";
import { ArrowUpRight } from "lucide-react";
import { openReaderTab } from "./readerNavigation";
import { readingChapters } from "./search";
import Markdown from "./Markdown";
import type { Evidence } from "./assistantEngine";
import type { BaseProps } from "./assistantData";

type Props=Pick<BaseProps,"libraryId"|"ws"|"notify"> & {text?:string;sources:Evidence[];expanded?:boolean};
export default function AnswerText({ws,libraryId,notify,text,sources,expanded}:Props) {
  const root=useRef<HTMLDetailsElement>(null);
  function show(i:number){
    if (!root.current || !sources[i-1])return notify("编号不在本轮材料中，请核对回答。");
    root.current.open=true;
    const item=root.current.querySelectorAll<HTMLElement>("article")[i-1];
    item.focus({preventScroll:true});item.scrollIntoView({block:"nearest"});
  }
  function visit(ref:Evidence){
    const p=ws.papers.find(p=>p.id===ref.paperId);
    if(!p || (ref.hash && !p.files.includes(ref.hash)))return notify("此专题内找不到相应文献或版本。");
    const jump=ref.page && ref.hash ?{page:ref.page,hash:ref.hash,offset:ref.offset,quote:ref.text}:undefined;
    const hit=!jump && ref.hash && [...readingChapters(p)].find(h=>h.hash===ref.hash &&
      (ref.chapter===undefined ? ref.kind==="摘要" && !/中译|中文摘要/.test(h.heading) :
        h.chapter===ref.chapter && h.heading===ref.heading) && h.section===(ref.section??"abstract"));
    if(ref.revision && (!hit || hit.revision!==ref.revision))
      return notify("研读稿已有修订，请先在检索材料里核对保存的原摘录。");
    const abstract=ref.hash && ref.kind==="摘要" && !hit ?
      {hash:ref.hash,section:"abstract" as const,chapter:-1,revision:p.readings?.[ref.hash]?.revision||"",heading:"",snippet:""} : undefined;
    const pane=ref.kind==="第三方导读" ? "guide" : ref.kind==="个人笔记";
    if(!openReaderTab(libraryId,p.id,jump,hit||abstract||(!jump),pane))notify("请允许研读台打开新标签页。");
  }
  return <>
    {text && <Markdown text={text.replace(/\[(\d+)\](?!\()/g,(m,n)=>sources[n-1]?"["+n+"](#source-"+n+")":m)} onSource={show}/>}
    <details className="ai-evidence" ref={root} open={expanded}>
      <summary>{new Set(sources.map(s=>s.paperId)).size} 篇文献 · {sources.length} 条检索材料</summary>
      {sources.map((s,i)=><article key={i} tabIndex={-1}>
        <button onClick={()=>visit(s)} disabled={!ws.papers.some(p=>p.id===s.paperId)}>
          <b>[{i+1}]</b> {s.title} <ArrowUpRight/></button>
        <small>{[s.kind,s.page && "第 "+s.page+" 页",s.heading,s.fallback && "背景材料",s.truncated && "节选"].filter(Boolean).join(" · ")}</small>
        {s.guideUrl && /^https:\/\/www\.xiaohongshu\.com\/explore\/[a-f0-9]{24}$/i.test(s.guideUrl) &&
          <a href={s.guideUrl} target="_blank" rel="noopener noreferrer">查看导读原帖</a>}
        <p>{s.text}</p>
      </article>)}
    </details>
  </>;
}

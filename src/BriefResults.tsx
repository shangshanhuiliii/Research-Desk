import type { Paper } from "./model";
import {profileLabel} from "./analysisProfiles.mjs";
import Markdown from "./Markdown";
import { Download } from "lucide-react";
import "./brief-results.css";

function download(title:string, name:string, body:string) {
  const a=document.createElement("a");
  a.download=title.slice(0,80).replace(/[<>:"/\\|?*]/g,"-")+"-"+name+".md";
  a.href=URL.createObjectURL(new Blob([body],{type:"text/markdown;charset=utf-8"}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}

export default function BriefResults({paper,hash}:{paper:Paper;hash:string}) {
  const saved=paper.briefs?.[hash];
  if(!saved)return null;
  return <section className="brief-results" aria-label="轻量分析">
    {(["digest","value","classify"] as const).map(mode=>{
      const item=saved[mode];
      if(!item)return null;
      const name=profileLabel(mode);
      const source=item.model+" · "+new Date(item.started).toLocaleString()+" · 仅参考预览中的题名、摘要或导读，未读全文";
      return <details key={mode}>
        <summary>{name} · {mode!=="value" ? (item.reviewed?"已审核":"待审核") : "待原文核实"}</summary>
        <small>{source}</small>
        <Markdown text={item.text}/>
        <button onClick={()=>download(paper.title,name,"# "+paper.title+"\n\n> "+source+"\n\n"+item.text+"\n")}>
          <Download size={15}/>导出{name} Markdown
        </button>
      </details>;
    })}
  </section>;
}

import { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import "./markdown.css";

type Props = {text:string; onLocal?:(path:string)=>void; onSource?:(n:number)=>void; onCite?:(page:number, quote?:string)=>void; imageUrl?:(name:string)=>string};

function Figure({url, label}:{url:string;label:string}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  return <>
    <button className="md-figure" title="查看原图" onClick={()=>{setOpen(true);dialog.current?.showModal()}}>
      <img src={url} loading="lazy" alt={label}/>
    </button>
    <dialog ref={dialog} onClose={()=>setOpen(false)} className="md-lightbox">
      <button type="button" onClick={()=>dialog.current?.close()}>关闭原图</button>
      {open && <img src={url} alt={label}/>}
    </dialog>
  </>;
}

export default function Markdown({text,onCite,imageUrl,onSource,onLocal}:Props){
  const root=useRef<HTMLDivElement>(null);
  const headings=useMemo(()=>{
    let fence="";
    return text.split("\n").flatMap(line=>{
      const delimiter=/^\s{0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
      if(delimiter) {
        if(!fence) fence=delimiter;
        else if(delimiter.startsWith(fence)) fence="";
        return [];
      }
      const hit=!fence && /^(#{1,4})\s+(.+)$/.exec(line);
      return hit?[{depth:hit[1].length,title:hit[2].replace(/[*_\x60]/g,"")}]:[];
    });
  },[text]);
  return <div ref={root} className="rd-markdown">
    {headings.length>1 && <details className="md-contents">
      <summary>章节目录 · {headings.length}</summary>
      {headings.map(({depth,title},i)=><button type="button" key={i} style={{paddingLeft:depth*12}}
        onClick={()=>root.current?.querySelectorAll("h1,h2,h3,h4")[i]?.scrollIntoView({block:"start"})}>{title}</button>)}
    </details>}
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm,remarkMath]} rehypePlugins={[[rehypeKatex,{trust:false,strict:false,maxSize:20}]]}
      components={{
        table:({children})=><div className="md-table" tabIndex={0}><table>{children}</table></div>,
        img:({src,alt})=>{
          let name;
          try { name=decodeURIComponent(String(src??"")).replace(/^(\.\/)?figures\//i,"") } catch {return <span>{alt}</span>}
          if(!imageUrl || !/^[\p{L}\p{N}_ .()-]+\.(?:png|jpe?g|webp)$/iu.test(name))return <span>{alt||"未加载外部图片"}</span>;
          return <Figure url={imageUrl(name)} label={alt||name}/>;
        },
        a:({href="",children,title})=>{
          if (onLocal && href.startsWith("../")) return <button type="button" className="md-cite" onClick={()=>onLocal(href)}>{children}</button>;
          const evidence=/^#source-(\d+)$/.exec(href);
          if (onSource && evidence) return <button type="button" className="md-cite" title="查看来源" onClick={()=>onSource(+evidence[1])}>{children}</button>;
          const page=/^(?:[^:#?]*\.pdf)?#page=(\d+)$/i.exec(href);
          if(onCite && page){
            const start=Number(page[1]);
            const range=typeof children==="string" && /第\s*(\d+)\s*[-~–—至]\s*(\d+)\s*页/.exec(children);
            // Older drafts can label a range but link only to its first page.
            // Never reuse the first page's quote when opening a following page.
            const extra=range && +range[1]===start ? +range[2]-start : 0;
            return <>
              <button className="md-cite" type="button" title={title||"在原文中查看"} onClick={()=>onCite(start,title||undefined)}>{children}</button>
              {extra>0 && extra<=8 && Array.from({length:extra},(_,i)=>
                <button key={i} type="button" className="md-cite md-next-page" onClick={()=>onCite(start+i+1)}>第 {start+i+1} 页</button>)}
            </>;
          }
          return /^https?:\/\//i.test(href)?<a href={href} rel="noopener noreferrer" target="_blank">{children}</a>:<span>{children}</span>;
        }
      }}>{text}</ReactMarkdown>
  </div>
}

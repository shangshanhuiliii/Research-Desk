import { useRef,useEffect } from "react";
import { Download, X, BookOpen } from "lucide-react";
import type { Paper, Workspace } from "./model";
import { comparison, exportAtlas, shortName } from "./atlasView";

interface Props {
  papers: Paper[]; ws:Workspace; overrides?:Record<string,string>;
  close:()=>void; open:(id:string)=>void; pdf:(id:string)=>void;
  remove:(id:string)=>void;
}

export default function AtlasCompare({papers,ws,overrides,close,open,pdf,remove}:Props) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const data = papers.map(p=>comparison(p,ws,overrides?.[p.id]));
  const fields = Object.keys(data[0]??{}) as (keyof ReturnType<typeof comparison>)[];
  return <dialog className="ga-compare" ref={ref} onCancel={close} aria-label="文献对比">
    <header><div><h2>文献对比 · {papers.length} / 4</h2>
      <p>先核对任务、基线和评测条件。研读稿摘录需回到原文确认。</p></div>
      <button onClick={close} aria-label="关闭文献对比"><X/></button>
    </header>
    {papers.length ? <div className="ga-table"><table>
      <thead><tr><th>比较维度</th>{papers.map(p=><th key={p.id}>
        <button className="ga-link" onClick={()=>{close();open(p.id)}}>{shortName(p)}</button>
        <button aria-label={"移除 "+shortName(p)} onClick={()=>remove(p.id)}><X/></button>
      </th>)}</tr></thead>
      <tbody>{fields.filter(k=>data.some(r=>r[k])).map(k=><tr key={k}><th>{k}</th>
        {papers.map((p,i)=><td key={p.id}>{data[i][k] || "—"}</td>)}</tr>)}
        <tr><th>核对原文</th>{papers.map(p=><td key={p.id}><button onClick={()=>pdf(p.id)}><BookOpen/>阅读 PDF</button></td>)}</tr>
      </tbody></table></div> : <p>从论文详情选择「加入对比」，即可在此逐项查看最多 4 篇文献。</p>}
    <footer><button disabled={!papers.length} onClick={()=>exportAtlas(papers,ws,overrides)}><Download/>导出对比笔记</button>
      <button className="primary" onClick={close}>继续浏览</button></footer>
  </dialog>;
}

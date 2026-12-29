import { useEffect, useState } from "react";
import { pageImages, checkedText, type Prepared } from "./analysisInput";

// Only mount the inspected paper. Rendering hundreds of hidden copies of the
// text or caching a batch of page bitmaps can exhaust the tab's memory.
export default function AnalysisMaterial({library,hash,item}:{
  library:string;hash:string;item:Prepared;
}) {
  const [images,setImages]=useState<Awaited<ReturnType<typeof pageImages>>>([]);
  const [error,setError]=useState("");
  const [text,setText]=useState("");
  useEffect(()=>{
    let active=true;
    setText("");
    if(item.texts || item.indexFile) checkedText(item,library,hash).then(t=>{if(active)setText(t);},
      ()=>{if(active)setText("正文读取失败，请重新预览。");});
    return ()=>{active=false;};
  },[item,library,hash]);
  const pages=item.plan.imagePages;
  useEffect(()=>{
    if(!pages)return;
    let active=true;
    pageImages(library,hash,pages).then(value=>{if(active)setImages(value);},()=>{
      if(active)setError("本机未能生成页图，请检查 PDF 文件。不会改发原件。");
    });
    return ()=>{active=false;};
  },[library,hash,pages]);
  return <div className="at-material">
    {pages && (error ? <p role="alert">{error}</p> : !images.length ? <small>正在本机渲染页图…</small> :
      <div>{images.map(image=><figure key={image.page}>
        <img src={image.url} alt={"随全文发送的第 "+image.page+" 页"}/>
        <figcaption>第 {image.page} 页</figcaption>
      </figure>)}</div>)}
    {text && <pre>{text}</pre>}
  </div>;
}

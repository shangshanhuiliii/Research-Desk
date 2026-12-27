import {ExternalLink, BookOpenText} from "lucide-react";
import type {Note, Workspace} from "./model";
import {guideMeta, localGuide, isGuide} from "./noteSources";
import Markdown from "./Markdown";
import "./guide-pane.css";

export function paperGuides(ws:Workspace,paperId:string,hash:string) {
  return ws.notes.filter(n=>n.paperId===paperId && n.id.startsWith("md-"+hash+"-") && isGuide(n));
}

export default function GuidePane({notes}:{notes:Note[]}) {
  return <section className="guide-pane" aria-label="第三方导读">
    <div className="guide-heading"><BookOpenText size={18}/>第三方导读 · {notes.length} 篇</div>
    {!notes.length && <p>尚未关联导读。可在「导入 PDF」选择带配套笔记的文件夹。</p>}
    {notes.map(n=>{
      const article=guideMeta(n)??localGuide(n)!;
      return <article key={n.id}>
        <header>
          <span>{article.author}</span>
          <a href={article.url} target="_blank" rel="noopener noreferrer">查看原帖 <ExternalLink size={13}/></a>
        </header>
        <h2>{article.title}</h2>
        <small>来自博主的解读，数据和结论请对照论文原文。可在「选题与笔记」中管理副本。</small>
        {!guideMeta(n)&&<p>这是本机旧副本，未确认来源。仅本地显示，可在笔记中核对后确认。</p>}
        <Markdown text={article.text}/>
      </article>;
    })}
  </section>;
}

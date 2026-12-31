import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bookmark, BookOpen, FolderOpen, PencilLine, Tags } from "lucide-react";
import { getSummaryPreview } from "./summaryPreview";
import type { Paper, Workspace } from "./model";
import PaperLabels from "./PaperLabels";
import "./paper-cards.css";

interface Props {
  paper: Paper;
  ws: Workspace;
  checked: boolean;
  onCheck: (checked: boolean) => void;
  onFavorite: () => void;
  onRead: () => void;
  onStudy: () => void;
  onAnalyze: () => void;
  onFolder: () => void;
  openingFolder: boolean;
  onEdit: () => void;
  onTitle: () => void;
  hasGuide: boolean;
  onOrganize: () => void;
  onCategory: (name: string) => void;
  onTag: (name: string) => void;
  children?: ReactNode;
}

// Keep the observer and its cleanup outside PaperCard's render scope.
// Otherwise each changed card can retain its callbacks and an old workspace.
function useExcerptMeasurement(expanded: boolean, text: string) {
  const [clipped, setClipped] = useState(false);
  const excerpt = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = excerpt.current;
    if (!node || expanded) return;
    const measure = () => {
      // The library stays mounted when switching workspace pages.
      if (node.clientWidth) setClipped(node.scrollHeight > node.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);
  return { clipped, excerpt };
}

export default function PaperCard({
  paper,
  ws,
  checked,
  onCheck,
  onFavorite,
  onRead,
  onStudy,
  onAnalyze,
  onFolder,
  openingFolder,
  onEdit, onTitle, hasGuide,
  onOrganize,
  onCategory,
  onTag,
  children,
}: Props) {
  const titleId = useId();
  const [expanded, setExpanded] = useState(false);
  const summary = getSummaryPreview(paper, ws);
  const { clipped, excerpt } = useExcerptMeasurement(expanded, summary.text);
  const pages = ws.files[paper.files[0]]?.pages;
  const hasSavedSummary = Boolean(
    paper.manualSummary?.trim() || paper.aiSummary?.text.trim(),
  );
  const metadata = [
    paper.year,
    typeof pages === "number" && pages > 0 ? pages + " 页" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <article
      className={"paper-card" + (checked ? " checked" : "")}
      aria-labelledby={titleId}
    >
      <h2 id={titleId}>
        <button className="card-title" onClick={onRead} title={paper.title}>
          {paper.title}
        </button>
      </h2>
      {paper.titleZh && <p className="title-zh" lang="zh-CN">{paper.titleZh}</p>}
      <div className="card-topline">
        <span className="card-status" data-status={paper.status}>
          {paper.status}
        </span>
        {paper.inbox && <span className="card-bibliography">待整理</span>}
        {metadata && <span className="card-bibliography">{metadata}</span>}
        <button className="card-analysis" onClick={onAnalyze} title="选择模型并预览本篇论文">
          {Object.values(paper.readings??{}).some(d=>d.analysis.trim())?"已有解析":"深度解析"}
        </button>
        {hasGuide && <button className="card-guide" onClick={onStudy} title="在研读工作区查看导读">导读</button>}
        <div className="card-tools">
          <button className="card-icon" onClick={onTitle} title="编辑中英文题名" aria-label="编辑中英文题名"><PencilLine /></button>
          <button className="card-icon" onClick={onFolder} disabled={openingFolder} title="打开所在文件夹" aria-label="打开所在文件夹">
            <FolderOpen />
          </button>
          <input
            type="checkbox"
            aria-label={"选择 " + paper.title}
            checked={checked}
            onChange={(e) => onCheck(e.currentTarget.checked)}
          />
          <button
            className="card-icon"
            aria-label={"收藏 " + paper.title}
            aria-pressed={paper.favorite}
            onClick={onFavorite}
            title={paper.favorite ? "取消收藏" : "收藏"}
          >
            <Bookmark fill={paper.favorite ? "currentColor" : "none"} />
          </button>
        </div>
      </div>
      <p className="card-authors" title={paper.authors}>
        {paper.authors || "作者待补充"}
      </p>
      <div className="card-summary">
        <h3>{summary.text ? summary.label : "论文总结"}</h3>
        <p ref={excerpt} className={expanded ? "unclamped" : ""}>
          {summary.text || "还没有论文总结"}
        </p>
        {(expanded || clipped) && (
          <button
            className="card-text-action"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? "收起" : "展开"}
          </button>
        )}
      </div>
      <PaperLabels paper={paper} onCategory={onCategory} onTag={onTag} />
      {children}
      <footer>
        <button
          onClick={onOrganize}
          aria-label="整理标签和分类"
          title="整理标签和分类"
        >
          <Tags />
          整理
        </button>
        <button onClick={onEdit}>
          <PencilLine />
          {hasSavedSummary ? "编辑总结" : "写总结"}
        </button>
        <button className="card-read" onClick={onStudy} title={Object.values(paper.readings??{}).some(r=>r.analysis)?"已有论文解析":"打开研读工作区"}>论文研读</button>
        <button className="card-read" onClick={onRead}>
          <BookOpen />
          阅读论文
        </button>
      </footer>
    </article>
  );
}

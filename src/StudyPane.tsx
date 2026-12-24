import { profileLabel } from "./analysisProfiles.mjs";
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type ReactNode,
} from "react";
import {
  ArrowRight, BookOpen, Columns2, Download, FileText, FolderOpen, ImagePlus,
  Import, NotebookPen, PencilLine, RefreshCw, Save, Sparkles, X,
} from "lucide-react";
import type { Change, Jump, Paper, Workspace } from "./model";
import { figureUrl, readReading, saveFigure, writeReading, type ReadingDocs } from "./readingFiles";
import { indexReading } from "./readingIndex";
import { openLocalPaperFolder } from "./localFiles";
import { originalAbstract } from "./summaryPreview";
import { abstractParts, askFromPane, type ReadingQuestion } from "./readingContext";
import GuidePane,{paperGuides} from "./GuidePane";
import BriefResults from "./BriefResults";
import ResearchNotes from "./ResearchNotes";
import Markdown from "./Markdown";
import "./Study.css";

const modes = [
  ["overview", "论文概览", BookOpen],
  ["guide", "博主导读", BookOpen],
  ["analysis", "论文解析", FileText],
  ["topics", "选题与笔记", NotebookPen],
  ["pdf", "PDF 原文", FileText],
  ["compare", "原文对照", Columns2],
] as const;
export type StudyMode = typeof modes[number][0];

export function StudyNav({ mode, selectMode,hasGuide }: {
  hasGuide:boolean;
  mode: StudyMode;
  selectMode: (mode: StudyMode) => void;
}) {
  return <nav className="study-nav" aria-label="论文研读">
    {modes.filter(([v])=>v!=="guide" || hasGuide || mode===v).map(([value, label, Icon]) =>
      <button key={value} type="button" aria-pressed={mode === value}
        onClick={() => selectMode(value)}>
        <Icon /> {label}
      </button>
    )}
  </nav>;
}

interface Props {
  mode: StudyMode;
  fromSearch?: URLSearchParams;
  ws: Workspace;
  paper: Paper;
  libraryId: string;
  hash: string;
  change: Change;
  notify: (message: string) => void;
  onDirty: (dirty: boolean) => void;
  onCite: (page: number, quote?: string) => void;
  onSaveSource: (source: Jump) => void;
  onRead: () => void;
  onAsk: (draft: ReadingQuestion) => void;
}

const labels = { abstract: "摘要", overview: "概览", analysis: "解析" };
type Section = keyof typeof labels;

function saveText(filename: string, content: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function Divider({ width, resize }: { width: number; resize: (width: number) => void }) {
  const clamp = (value: number) => Math.max(30, Math.min(70, value));
  return <div className="rd-resize study-divider" role="separator" tabIndex={0}
    aria-label="原文对照分栏" aria-valuenow={Math.round(width)}
    aria-valuemin={30} aria-valuemax={70}
    aria-orientation={window.innerWidth > 740 ? "vertical" : "horizontal"}
    onKeyDown={e => {
      if (!["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      resize(clamp(width + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -3 : 3)));
    }}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const el = e.currentTarget;
      if (!el.hasPointerCapture(e.pointerId)) return;
      const parent = el.parentElement!.getBoundingClientRect();
      const horizontal = window.innerWidth <= 740;
      resize(clamp(100 * (horizontal
        ? (e.clientY - parent.top) / parent.height
        : (e.clientX - parent.left) / parent.width)));
    }} />;
}

function remembered(key: string) {
  try { return Number(localStorage.getItem(key)) || 0; }
  catch { return 0; }
}
function remember(key: string, value: number) {
  try { localStorage.setItem(key, String(value)); }
  catch { /* In-memory navigation remains available. */ }
}

function Command({ name, children, run, disabled }: {
  name: string;
  children: ReactNode;
  run: () => void;
  disabled?: boolean;
}) {
  return <button title={name} aria-label={name} onClick={run} disabled={disabled}>
    {children}
  </button>;
}

export default function StudyPane({
  mode, ws, paper, libraryId, hash, change, notify, fromSearch,
  onDirty, onCite, onSaveSource, onRead, onAsk,
}: Props) {
  const [docs, setDocs] = useState<ReadingDocs>();
  const [working, setWorking] = useState(true);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<Section>();
  const [draft, setDraft] = useState("");
  const [cite, setCite] = useState<Jump>();
  const [split, setSplit] = useState(() => remembered("study-split") || 49);
  const upload = useRef<HTMLInputElement>(null);
  const figure = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const searched = useRef(false);
  const [reload, setReload] = useState(0);
  const args = [libraryId, paper.id, hash] as const;
  const sameEdition = hash === (paper.atlas?.SHA256 || paper.files[0]);
  const abstract = originalAbstract({ ...paper, files: [hash], abstract: sameEdition ? paper.abstract : "" }, ws);
  const { original, translated, byAI } = abstractParts(docs?.abstract, abstract);
  const guides=mode==="guide" ? paperGuides(ws,paper.id,hash) : [];
  const section: Section = mode === "overview" ? "overview" : "analysis";
  const dirty = !!edit && draft !== docs?.[edit];
  const editing = !!edit && (edit === section || (edit === "abstract" && mode === "overview")) && mode !== "topics" && mode !== "guide";
  const compare = mode === "compare";
  const key = ["study-position", libraryId, hash, mode === "topics" || mode === "guide" ? mode : section].join(":");
  const file = ws.files[hash];

  const loadIndex = useCallback(async (data: ReadingDocs) => {
    try { await indexReading(change, paper.id, hash, data); }
    catch { notify("正文已载入，检索索引更新失败。可重新载入后再试。"); }
  }, [change, paper.id, hash, notify]);
  useEffect(() => {
    let active = true;
    setWorking(true);
    readReading(libraryId, paper.id, hash)
      .then(data => {
        if (!active) return;
        setDocs(data);
        setError("");
        if (!data.offline) void loadIndex(data);
      })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setWorking(false); });
    return () => { active = false; };
  }, [libraryId, paper.id, hash, loadIndex, reload]);

  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirty]);

  useLayoutEffect(() => {
    if (!docs || !scroll.current || mode === "pdf" || editing) return;
    if (!searched.current && fromSearch?.get("edition") === hash) {
      searched.current = true;
      if (fromSearch.get("revision") !== docs.revision) {
        notify("磁盘稿件已变化，请重新检索对应章节。");
        return;
      }
      const part = fromSearch.get("section");
      const panel = scroll.current.querySelector(".study-body");
      const content = panel?.querySelector(part === "abstract" ? ".study-abstract" : ":scope > .rd-markdown");
      const headings = content?.querySelectorAll(".rd-markdown :is(h1,h2,h3,h4)");
      const match = headings?.[Number(fromSearch.get("chapter"))] ?? content;
      if (match) { match.scrollIntoView({ block: "start" }); return; }
    }
    scroll.current.scrollTop = remembered(key);
  }, [key, editing, mode, !!docs]);

  const cancelEdit = () => {
    if (dirty && !window.confirm("放弃这份尚未保存的修改？")) return false;
    setEdit(undefined);
    setError("");
    return true;
  };

  const start = (value: Section, content?: string) => {
    if (!docs || !cancelEdit()) return;
    setEdit(value);
    setDraft(content ?? (value === "abstract" ? docs.abstract || abstract : docs[value]));
    requestAnimationFrame(() => text.current?.focus());
  };

  const save = async () => {
    if (!edit || !docs || working) return;
    setWorking(true);
    try {
      const saved = await writeReading(...args, { ...docs, [edit]: draft });
      setDocs(saved);
      setEdit(undefined);
      setError("");
      notify("已保存 " + edit + ".md");
      await loadIndex(saved);
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(false); }
  };

  const insertFigure = async (image: File) => {
    const input = text.current;
    if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd;
    setWorking(true);
    try {
      const extension = image.type.split("/").pop();
      const name = "figure_" + crypto.randomUUID() + "." + extension;
      await saveFigure(...args, name, image);
      const caption = image.name.replace(/\.[^.]+$/, "").replace(/[[\]\n]/g, "");
      const inserted = "\n![" + caption + "](figures/" + name + ")\n";
      setDraft(draft.slice(0, start) + inserted + draft.slice(end));
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(start + inserted.length, start + inserted.length);
      });
    } catch (e) { setError((e as Error).message); }
    finally { setWorking(false); }
  };

  function show(content: string) {
    return <Markdown text={content}
      imageUrl={name => figureUrl(...args, name)}
      onCite={(page, quote) => {
        if (page >= 1 && page <= file.pages) setCite({ hash, page, quote });
        onCite(page, quote);
      }} />;
  }
  const summary = sameEdition && (paper.manualSummary || paper.aiSummary?.text);
  const locked = !docs || docs.offline || working;
  const exportText = mode==="guide" ? guides.map(n=>n.body).join("\n\n---\n\n") : editing ? draft : docs?.[section];
  const ask = () => {
    const view = mode==="guide" ? "博主导读" : editing ? labels[edit!] : mode === "topics" ? "选题与笔记" : "论文" + labels[section];
    onAsk(askFromPane(editing ? text.current : scroll.current, hash, view));
  };

  return <>
    <article className="study-pane" aria-label="研读稿" hidden={mode === "pdf"}
      style={compare ? { "--study-split": split + "%" } as CSSProperties : undefined}>
      <header className="study-tools">
        {editing ? <>
          <strong>{edit}.md</strong>
          <Command name="插入本地图片" run={() => figure.current?.click()} disabled={working}><ImagePlus /></Command>
          <Command name="取消编辑" run={cancelEdit} disabled={working}><X /></Command>
          <button className="study-primary" onClick={save} disabled={locked || !dirty}><Save /> 保存</button>
        </> : <>
          <span className="study-version" title={file?.name}>PDF · {file?.pages} 页 · {hash.slice(0, 8)}</span>
          {mode !== "topics" && mode !== "guide" && <>
            <Command name="导入 Markdown" run={() => upload.current?.click()} disabled={locked}><Import /></Command>
            <Command name="编辑研读稿" run={() => start(section)} disabled={locked}><PencilLine /></Command>
          </>}
          <Command name="重新载入磁盘稿件" disabled={working}
            run={() => { if (cancelEdit()) setReload(n => n + 1); }}><RefreshCw /></Command>
          <Command name="打开论文所在文件夹" run={async () => {
            try {
              if (!await openLocalPaperFolder(libraryId, paper.id)) notify("论文目录尚未建立，请先同步附件。");
            } catch (e) { notify((e as Error).message); }
          }}><FolderOpen /></Command>
        </>}
        <Command name="导出 Markdown" disabled={!exportText}
          run={() => saveText(paper.title.slice(0, 55) + "-" + (mode==="guide"?"博主导读":labels[editing ? edit! : section]) + ".md", exportText!)}>
          <Download />
        </Command>
        <button className="study-ask" aria-label="研读稿问 AI" title="问 AI · 可先选中研读稿中的一段文字"
          onMouseDown={e => e.preventDefault()} onClick={ask}><Sparkles/>问 AI</button>
      </header>
      {docs?.offline && <div className="study-state">离线阅读。启动本机服务后重新载入即可编辑。</div>}
      {error && <div className="study-error" role="alert">{error}</div>}
      {working && <div className="study-state" role="status">正在处理研读稿…</div>}
      {cite && !editing && mode!=="guide" && <div className="study-cite">
        <button title={cite.quote} onClick={() => onCite(cite.page, cite.quote)}>原文 · 第 {cite.page} 页</button>
        <button onClick={() => onSaveSource(cite)}><NotebookPen /> 引用到笔记</button>
        <Command name="关闭引用" run={() => setCite(undefined)}><X /></Command>
      </div>}
      {editing ? <textarea ref={text} aria-label="Markdown 稿件" className="study-input"
        value={draft} disabled={working} spellCheck={false}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (dirty) void save();
          }
        }} /> :
      <div className="study-scroll" ref={scroll} tabIndex={0}
        onScroll={e => {
          if (mode !== "pdf" && docs) remember(key, e.currentTarget.scrollTop);
        }}
        >
        <div className="study-body">
          {mode === "overview" ? <>
            <div className="study-eyebrow">{[paper.year, paper.category, paper.authors].filter(Boolean).join(" · ")}</div>
            <h1>{paper.title}</h1>
            <div className="study-tags">{paper.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
            <section className="study-abstract">
              <div><h2>论文摘要</h2>
                <button onClick={() => start("abstract")} disabled={locked}><PencilLine /> 编辑摘要</button>
              </div>
              {/* Keep the original heading order for links to an indexed abstract chapter. */}
              {fromSearch?.get("section") === "abstract" && docs?.abstract ? show(docs.abstract) : <>
                {translated && <>
                  <h3>{byAI ? "中文摘要 · AI 翻译" : "中文摘要"}</h3>
                  {show(translated)}
                </>}
                {original ? <details open={!translated}>
                  <summary>作者摘要 · 原文</summary>
                  {docs?.abstract ? show(original) : <p>{original}</p>}
                </details> : !translated && <p>当前附件暂无可识别的摘要。</p>}
              </>}
            </section>
            {docs?.overview ? show(docs.overview) : <>
              <h2>{summary ? (paper.manualSummary ? "手写总结" : "AI 总结") : "论文概览"}</h2>
              <p>{summary || "暂无概览。可导入 Markdown 或用上方编辑按钮撰写。"}</p>
            </>}
            <button className="study-primary" onClick={onRead}>阅读论文解析 <ArrowRight /></button>
          <BriefResults paper={paper} hash={hash}/>
          </> : mode==="guide" ? <GuidePane notes={guides}/> : mode === "topics" ? <>
            <ResearchNotes key={hash} {...{ws,paper,libraryId,hash,change,notify,onCite}} analysis={docs?.analysis || ""}/>
            <button onClick={onRead} className="study-primary">查看完整解析 <ArrowRight /></button>
          </> : docs?.analysis ? <><small>{profileLabel(docs.profile)}</small>{show(docs.analysis)}</> : !working && (
            <div className="study-empty">
              <BookOpen /><h2>为这篇论文添加解析</h2>
              <p>选择本地 Markdown 文件，检查内容后保存。每个 PDF 版本单独保留研读稿。</p>
              <button className="study-primary" disabled={locked} onClick={() => upload.current?.click()}><Import /> 选择 Markdown</button>
              <button disabled={locked} onClick={() => start("analysis")}><PencilLine /> 直接撰写</button>
            </div>
          )}
        </div>
      </div>}
      <input ref={upload} hidden type="file" accept=".md,.markdown,text/markdown" onChange={async e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        try { start(section, await file.text()); }
        catch { setError("无法读取 Markdown 文件。"); }
      }} />
      <input ref={figure} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => {
        const image = e.target.files?.[0];
        e.target.value = "";
        if (image) void insertFigure(image);
      }} />
    </article>
    {compare && <Divider width={split} resize={value => { setSplit(value); remember("study-split", value); }} />}
  </>;
}

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle, ArrowUpRight, BookOpen, Bookmark, CalendarDays, ChartColumn, Check,
  ChevronLeft, ChevronRight, Columns2, FileText, FlaskConical, Layers, Lightbulb,
  Link2, Network, PencilLine, ScanText, Target, Users, type LucideIcon,
} from "lucide-react";
import type { Change, Jump, Paper, Workspace } from "./model";
import { openReaderTab } from "./ReaderWindow";
import { originalAbstract } from "./summaryPreview";
import { category, metadata, shortName } from "./atlasView";
import { figureUrl, readReading } from "./readingFiles";
import { indexReading } from "./readingIndex";
import { readingChapters, type ReadingHit } from "./search";
import Markdown from "./Markdown";
import ResearchNotes from "./ResearchNotes";
import "./atlas-paper.css";

type Props = {
  paper: Paper;
  ws: Workspace;
  libraryId: string;
  change: Change;
  notify: (msg: string) => void;
  open: (id: string) => void;
  pdf: (id: string, target?: Jump) => void;
  prev?: () => void;
  next?: () => void;
  compared: boolean;
  toggleCompare: () => void;
  favorite: () => void;
  organize: () => void;
  analyze: () => void;
};

const tabs = ["研究解读", "实验与证据", "选题与笔记", "原文精读"] as const;
type Tab = typeof tabs[number];

function Link({ url, children }: { url?: string; children: ReactNode }) {
  if (!url || !/^https?:\/\/\S+$/i.test(url.trim())) return null;
  return <a href={url.trim()} target="_blank" rel="noopener noreferrer">{children}</a>;
}

function Section({ icon: Icon, title, children, tone = "" }: {
  icon: LucideIcon; title: string; children: ReactNode; tone?: string;
}) {
  return children ? <section className="ga-paper-section" data-tone={tone}>
    <h3><Icon size={18} />{title}</h3>
    <div>{children}</div>
  </section> : null;
}

function Related({ paper, ws, open }: Pick<Props, "paper" | "ws" | "open">) {
  const labels = new Set(paper.tags);
  const matches = ws.papers.filter(p => p.id !== paper.id && !p.inbox).map(p => {
    const shared = p.tags.filter(t => labels.has(t));
    const category = p.category && p.category === paper.category;
    const sub = p.atlas?.细分方向 && p.atlas.细分方向 === paper.atlas?.细分方向;
    const score = (sub ? 8 : 0) + (category ? 3 : 0) + shared.length * 2;
    return { p, score, why: sub ? p.atlas?.细分方向 : shared[0] || p.category };
  }).filter(m => m.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
  if (!matches.length) return null;
  return <Section icon={Network} title="延伸阅读">
    <div className="ga-paper-links">
      {matches.map(({p, why}) => <button key={p.id} onClick={() => open(p.id)}
        title={p.title + " · " + why}>
        {p.atlas?.简称 || p.title}<ArrowUpRight size={13}/>
      </button>)}
    </div>
  </Section>;
}

// Key the whole pane so neither a version selection nor an open draft can leak to another paper.
export default function AtlasPaper(props: Props) {
  return <PaperDetail key={props.libraryId + "/" + props.paper.id} {...props} />;
}

function PaperDetail({
  ws, libraryId, paper, change, notify, open, pdf, prev, next, compared, toggleCompare,
  favorite, organize, analyze,
}: Props) {
  const [tab, setTab] = useState<Tab>("研究解读");
  const [edition, setEdition] = useState(paper.files[0]);
  const [showAuthors, setShowAuthors] = useState(false);
  const [review, setReview] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const hash = paper.files.includes(edition) ? edition : paper.files[0];
  const file = ws.files[hash];
  const row = paper.atlas;
  // The hand-edited claims describe the main PDF only, not every linked preprint.
  const main = hash === (row?.SHA256 || paper.files[0]);
  const handbook = main ? row : undefined;
  const docs = paper.readings?.[hash];
  const title = shortName(paper);
  const labels = metadata(paper);
  const longTitle = paper.title.toLowerCase().startsWith(title.toLowerCase() + ":")
    ? paper.title.slice(title.length + 1).trim() : paper.title;
  const authors = paper.authors.split(/,\s*|、/).filter(Boolean);
  const meta = [row?.日期 || paper.year, row?.载体或待核说明 || row?.发表类别, labels.env.join(" / ")].filter(Boolean);
  const abstract = docs?.abstract || originalAbstract({
    ...paper, files: [hash], abstract: main ? paper.abstract : "",
  }, ws);
  const note = main && (paper.manualSummary || paper.aiSummary?.text);
  const analysis = docs?.analysis || "";
  const reviewAt = analysis.search(/^## GUI Atlas 双模型复核\s*$/m);
  const split = reviewAt > 0 && !!analysis.slice(0, reviewAt).trim();
  const idea = handbook?.["实验设想（待验证）"];
  const bookmarked = paper.favorite ? "取消收藏" : "收藏论文";
  const reading = (section: ReadingHit["section"]) => ({
    hash, section, revision: docs?.revision || "", heading: "", chapter: -1, snippet: "",
  });
  const study = (hit: ReadingHit) => {
    if (!openReaderTab(libraryId, paper.id, undefined, hit))
      notify("请允许研读台在新标签页打开论文。");
  };
  function cite(page: number, quote?: string) {
    if (!file || !Number.isInteger(page) || page < 1 || page > file.pages) {
      notify("当前附件没有这一页，请核对版本和页码。");
      return;
    }
    pdf(paper.id, { hash, page, quote });
  }
  function markdown(text: string) {
    return <Markdown text={text} onCite={cite} imageUrl={name => figureUrl(libraryId, paper.id, hash, name)}/>;
  }

  // Load the disk revision when a paper is selected. Same-revision and offline reads must not
  // cause writes to the library as the user flips through results.
  useEffect(() => {
    if (!hash) return;
    let active = true;
    readReading(libraryId, paper.id, hash).then(d => {
      if (active && !d.offline && d.revision && d.revision !== docs?.revision)
        return indexReading(change, paper.id, hash, d);
    }).catch(e => { if (active) notify((e as Error).message); });
    return () => { active = false; };
  }, [hash, libraryId, paper.id, change, notify, docs?.revision]);

  useLayoutEffect(() => {
    const area = panel.current;
    const hero = bar.current?.previousElementSibling;
    if (area && hero) area.scrollTop = Math.min(area.scrollTop, hero.getBoundingClientRect().height);
  }, [tab, hash]);

  const parts = analysis ? [...readingChapters({ ...paper, files: [hash] })].filter(c => c.section === "analysis") : [];
  const proposal = <Section icon={Lightbulb} title="可验证的想法" tone="proposal">{idea}</Section>;
  const limit = <Section icon={AlertTriangle} title="局限性" tone="red">{handbook?.局限与解释}</Section>;
  const experiment = <>
    <Section icon={FlaskConical} title="实验设置">{handbook?.实验条件}</Section>
    <Section icon={ChartColumn} title="结果与证据" tone="green">{handbook?.作者结果或注明的复算}</Section>
  </>;
  const quickRead = <>
    {abstract && <Section icon={FileText} title="论文摘要">{markdown(abstract)}</Section>}
    {main && <Section icon={Target} title="研究问题">{labels.question}</Section>}
    {note && <Section icon={PencilLine} title={paper.manualSummary ? "个人总结" : "AI 总结"}>{markdown(note)}</Section>}
    {docs?.overview && <Section icon={BookOpen} title="论文概览">{markdown(docs.overview)}</Section>}
    {!!analysis && <Section icon={Layers} title="精读章节">
      <div className="ga-paper-links">
        {parts.filter(c => c.heading && !/分类建议|标签建议/.test(c.heading)).slice(0, 10).map(c =>
          <button key={c.chapter} onClick={() => study(c)}>{c.heading}<ArrowUpRight/></button>)}
        {!parts.some(c => c.heading) && <button onClick={() => setTab("原文精读")}>查看完整解析</button>}
      </div>
    </Section>}
    {!docs?.overview && !note && !abstract && !analysis && <p className="ga-paper-muted">
      {file?.indexing === "pending" ? "正在提取 PDF 正文，稍后可查看摘要。" : "还没有可识别的摘要。可在论文研读中编辑摘要或导入 Markdown。"}
    </p>}
  </>;
  const deepActions = <div className="ga-paper-actions">
    <button disabled={!file} onClick={() => study(reading("analysis"))}>
      <BookOpen/> {analysis ? "在研读台中查看" : "撰写或导入解析"}
    </button>
    <button disabled={!file} onClick={analyze}><ScanText/> 深度解析</button>
  </div>;
  function evidence() {
    const chapters = parts.filter(r => /实验|结果|评测|消融|局限|数据|证据|复核|evaluation|result|experiment|ablation|limitation/i.test(r.heading));
    const notes = ws.notes.filter(n => n.paperId === paper.id && n.source?.hash === hash && n.kind !== "bookmark");
    return <>
      <Section icon={Target} title="研究问题">{main && labels.question}</Section>
      {experiment}
      {limit}
      <Section icon={Layers} title="复现实验所需资源">{handbook?.资源说明}</Section>
      {chapters.length > 0 && <Section icon={BookOpen} title="解析中的相关章节">
        <div className="ga-paper-links">
          {chapters.map(c => <button key={c.chapter} onClick={() => study(c)}>{c.heading}<ArrowUpRight/></button>)}
        </div>
      </Section>}
      <Section icon={PencilLine} title={"原文批注 · " + notes.length}>
        {notes.length ? <div className="ga-paper-sources">{notes.map(n => <button
          key={n.id} onClick={() => pdf(paper.id, n.source)}>
          <b>第 {n.source!.page} 页</b>{n.source!.quote || n.body || "原文标记"}
        </button>)}</div> :
          <p className="ga-paper-muted">在 PDF 中选中文字并添加高亮或笔记，就能从这里回到原文。</p>}
      </Section>
      {!handbook && !chapters.length && deepActions}
    </>;
  }
  return <article className="ga-paper" ref={panel} aria-label="Atlas 论文详情" tabIndex={0}>
    <div className="ga-paper-hero">
      <div className="ga-paper-name">
        <div className="ga-paper-kicker">
          <button title="编辑分类与标签" onClick={organize}>
            <PencilLine/>{category(paper)}
          </button>
          {row?.编号 && <span>#{row.编号}</span>}
        </div>
        <h2 data-long={title.length > 36}>{title}</h2>
      </div>
      {longTitle !== title && <p className="ga-paper-subtitle">{longTitle}</p>}
      {paper.authors && <button className="ga-paper-authors" title={paper.authors}
        onClick={() => setShowAuthors(!showAuthors)} aria-expanded={showAuthors}>
        <Users/>{!showAuthors && authors.length > 3 ? authors.slice(0, 2).join(", ") + " 等 " + authors.length + " 人" : paper.authors}
      </button>}
      {!!meta.length && <p className="ga-paper-meta"><CalendarDays/>{meta.join("  ·  ")}</p>}
      {paper.files.length > 1 && <select aria-label="Atlas 附件版本" value={hash}
        onChange={e => { setEdition(e.target.value); setReview(false); setTab("研究解读"); }}>
        {paper.files.map((h,i) => <option value={h} key={h}>版本 {i+1} · {ws.files[h]?.name || h}</option>)}
      </select>}
      <div className="ga-paper-actions">
        <button className="primary" disabled={!file} onClick={() => {
          const saved = ws.reading[paper.id];
          pdf(paper.id, saved?.hash === hash ? saved : {hash, page:1});
        }}><FileText/>阅读 PDF</button>
        <button disabled={!file} onClick={() => study(reading("overview"))}><BookOpen/>论文研读</button>
        <Link url={handbook?.原文入口}><Link2/>原文</Link>
        <Link url={handbook?.仓库线索}>代码<ArrowUpRight/></Link>
        <button aria-pressed={compared} onClick={toggleCompare}>
          {compared ? <Check/> : <Columns2/>}{compared ? "已加入对比" : "加入对比"}
        </button>
        <button className="ga-paper-save" aria-label={bookmarked} title={bookmarked}
          aria-pressed={paper.favorite} onClick={favorite}>
          <Bookmark fill={paper.favorite ? "currentColor" : "none"}/>
        </button>
      </div>
    </div>
    <div ref={bar} className="ga-paper-bar">
      <div className="ga-paper-tabs" role="group" aria-label="Atlas 解读">
        {tabs.map(t => <button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}
      </div>
      <div className="ga-paper-flips">
        <button aria-label="上一篇" title="上一篇 · K" disabled={!prev} onClick={prev}><ChevronLeft/></button>
        <button aria-label="下一篇" title="下一篇 · J" disabled={!next} onClick={next}><ChevronRight/></button>
      </div>
    </div>
    <div className="ga-paper-body" key={hash + tab}>
      {tab === "研究解读" && <>
        {handbook ? <>
          <Section icon={Target} title="研究背景">{handbook.背景解读}</Section>
          <Section icon={Layers} title="研究方法" tone="purple">{handbook.方法}</Section>
          <Section icon={Lightbulb} title="创新点" tone="amber">{handbook.创新点解读}</Section>
          {limit}{experiment}{proposal}
          {abstract && <details className="ga-paper-abstract">
            <summary>论文摘要</summary>{markdown(abstract)}
          </details>}
          {note && <Section icon={PencilLine} title={paper.manualSummary ? "个人总结" : "AI 总结"}>{markdown(note)}</Section>}
        </> : quickRead}
        {analysis ? <button className="ga-paper-deep" onClick={()=>setTab("原文精读")}><BookOpen/>查看原文精读</button> : deepActions}
        <Related paper={paper} ws={ws} open={open}/>
        <div className="ga-paper-tags">
          {paper.tags.map(t=><span key={t}>{t}</span>)}
          <button onClick={organize}><PencilLine/>编辑分类与标签</button>
        </div>
      </>}
      {tab === "实验与证据" && evidence()}
      {tab === "选题与笔记" && <>
        {proposal}
        <Section icon={Target} title="手册建议复核">{handbook?.原调研建议复核}</Section>
        <ResearchNotes {...{ws,paper,libraryId,hash,analysis,change,notify}} onCite={cite}/>
      </>}
      {tab === "原文精读" && <>
        {deepActions}
        {split && <div className="ga-paper-reviews" role="group" aria-label="精读来源">
          <button aria-pressed={!review} onClick={() => setReview(false)}>PDF 直读</button>
          <button aria-pressed={review} onClick={() => setReview(true)}>双模型复核</button>
        </div>}
        {analysis
          ? markdown(!split ? analysis : review ? analysis.slice(reviewAt) : analysis.slice(0, reviewAt))
          : <p className="ga-paper-muted">当前附件还没有精读稿。可从论文研读中导入 Markdown，或预览深度解析任务。</p>}
      </>}
      {handbook && tab !== "选题与笔记" && <footer className="ga-paper-origin">
        <b>{[handbook.手册页码 && "手册第 " + handbook.手册页码 + " 页",handbook.核读范围].filter(Boolean).join(" · ")}</b>
        <p>{[handbook.原文定位, file && "本地 PDF 共 " + file.pages + " 页",handbook.本地版本].filter(Boolean).join(" · ")}</p>
        {handbook.首页题名差异 && <p>本地首页题名与手册存在差异，请核对版本。</p>}
        <div>
          <Link url={handbook.所读版本线索}>核读版本 ↗</Link>
          <Link url={handbook.题录或关联版本}>关联版本 ↗</Link>
          <Link url={handbook.配套资源}>配套资源 ↗</Link>
          <Link url={handbook.OSU匹配}>OSU 题录来源 ↗</Link>
        </div>
      </footer>}
    </div>
  </article>;
}

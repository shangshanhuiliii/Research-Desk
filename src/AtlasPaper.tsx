import { profileLabel } from "./analysisProfiles.mjs";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle, ArrowUpRight, BookOpen, Bookmark, CalendarDays, ChartColumn, Check,
  ChevronDown, ChevronLeft, ChevronRight, Columns2, FileText, FlaskConical, Layers, Lightbulb,
  Link2, Network, PencilLine, ScanText, Sparkles, Target, Users, type LucideIcon,
} from "lucide-react";
import type { Change, Jump, Paper, Workspace } from "./model";
import { openReaderTab } from "./readerNavigation";
import { originalAbstract } from "./summaryPreview";
import { type metadata, shortName } from "./atlasView";
import { facetKeys, facetTitles, facetValues, isProposal, TopicTags } from "./AtlasFacets";
import { figureUrl, readReading } from "./readingFiles";
import { indexReading } from "./readingIndex";
import { readingChapters, type ReadingHit } from "./search";
import Markdown from "./Markdown";
import { abstractParts, askFromPane } from "./readingContext";
import GuidePane,{paperGuides} from "./GuidePane";
import BriefResults from "./BriefResults";
import ResearchNotes from "./ResearchNotes";
import { PublicationInfo } from "./AtlasPublication";
import "./atlas-paper.css";

type Props = {
  paper: Paper;
  labels: ReturnType<typeof metadata>;
  activeTopic: string;
  chooseTopic: (name:string)=>void;
  setEdition: (hash:string)=>void;
  updatePublication: () => void;
  browse: (key:"cat"|keyof typeof facetTitles, value:string)=>void;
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
  analyze: (hash: string) => void;
  assist: (ids: string[], question?: string, context?: string) => void;
};

const tabs = ["论文概览", "博主导读", "论文解析", "选题与笔记"] as const;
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
  favorite, organize, analyze, assist, labels, setEdition, browse, activeTopic, chooseTopic, updatePublication,
}: Props) {
  const [tab, setTab] = useState<Tab>("论文概览");
  const [expanded,expand] = useState(false);
  const [showAuthors, setShowAuthors] = useState(false);
  const [review, setReview] = useState(false);
  const [figuresReady, setFiguresReady] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const {hash,labels:classification}=labels;
  const groups=facetKeys.filter(k=>k!=="sub" && facetValues(classification,k).length>0);
  const guides=paperGuides(ws,paper.id,hash);
  const file = ws.files[hash];
  const row = paper.atlas;
  // The hand-edited claims describe the main PDF only, not every linked preprint.
  const main = hash === (row?.SHA256 || paper.files[0]);
  const handbook = main ? row : undefined;
  const docs = paper.readings?.[hash];
  const title = shortName(paper);
  const longTitle = paper.title.toLowerCase().startsWith(title.toLowerCase() + ":")
    ? paper.title.slice(title.length + 1).trim() : paper.title;
  const authors = paper.authors.split(/,\s*|、/).filter(Boolean);
  const meta = [handbook?.日期 && "稿件日期 "+handbook.日期, labels.env.join(" / ")].filter(Boolean);
  const abstract = abstractParts(docs?.abstract, originalAbstract({
    ...paper, files: [hash], abstract: main ? paper.abstract : "",
  }, ws));
  const overview = docs?.overview?.trim();
  const exportedHandbook = handbook && overview?.startsWith("# GUI Atlas 手册 · ");
  const note = main && (paper.manualSummary || paper.aiSummary?.text);
  const analysis = docs?.analysis || "";
  const reviewAt = analysis.search(/^## GUI Atlas 双模型复核\s*$/m);
  const split = reviewAt > 0 && !!analysis.slice(0, reviewAt).trim();
  const idea = handbook?.["实验设想（待验证）"];
  const ask = () => {
    const { question, context } = askFromPane(panel.current, hash, tab, bar.current?.offsetHeight);
    assist([paper.id], question, context);
  };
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
    return <Markdown text={text} onCite={cite} imageUrl={figuresReady ? name => figureUrl(libraryId, paper.id, hash, name) : undefined}/>;
  }

  // Load the disk revision when a paper is selected. Same-revision and offline reads must not
  // cause writes to the library as the user flips through results.
  useEffect(() => {
    if (!hash) return;
    let active = true;
    readReading(libraryId, paper.id, hash).then(d => {
      if (!active) return;
      // readReading resolves legacy Atlas IDs to their actual disk directory.
      setFiguresReady(true);
      if (!d.offline && d.revision && d.revision !== docs?.revision)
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
    {abstract.translated && <Section icon={FileText} title={abstract.byAI ? "中文摘要 · AI 翻译" : "中文摘要"}>
      {markdown(abstract.translated)}
    </Section>}
    {abstract.original && <details className="ga-paper-abstract"
      open={!abstract.translated && !handbook && !overview}>
      <summary>作者摘要 · 原文</summary>{markdown(abstract.original)}
    </details>}
    {overview && !exportedHandbook && <Section icon={BookOpen} title="论文概览">
      {markdown(overview)}
    </Section>}
    <Section icon={Target} title="研究问题">{labels.question}</Section>
    {handbook && <>
      <Section icon={Target} title="研究背景">{handbook.背景解读}</Section>
      <Section icon={Layers} title="研究方法" tone="purple">{handbook.方法}</Section>
      <Section icon={Lightbulb} title="创新点" tone="amber">{handbook.创新点解读}</Section>
      {limit}
      {exportedHandbook && overview && <details className="ga-paper-abstract">
        <summary>查看手册原稿</summary>{markdown(overview)}
      </details>}
    </>}
    {note && <Section icon={PencilLine} title={paper.manualSummary ? "个人总结" : "AI 总结"}>{markdown(note)}</Section>}
    {!overview && !note && !abstract.original && !abstract.translated && !analysis && !handbook &&
      <p className="ga-paper-muted">
        {file?.indexing === "pending" ? "正在提取 PDF 正文，稍后可查看摘要。" : "还没有可识别的摘要。可在论文研读中编辑摘要或导入 Markdown。"}
      </p>}
  </>;
  const deepActions = <div className="ga-paper-actions">
    <button disabled={!file} onClick={() => study(reading("analysis"))}>
      <BookOpen/> {analysis ? "在研读台中查看" : "撰写或导入解析"}
    </button>
    <button disabled={!file} onClick={() => analyze(hash)}><ScanText/> 深度解析</button>
  </div>;
  const notes = ws.notes.filter(n => n.paperId === paper.id && n.source?.hash === hash && n.kind !== "bookmark");
  const chapters = parts.filter(c => c.heading && !/分类建议|标签建议/.test(c.heading));
  const location = handbook?.原文定位 || "";
  // A handbook page is not a PDF page. Jump only to an explicit PDF page or
  // a detected abstract. Other hints stay visible for manual checking.
  const explicit = Number(/PDF\s*第?\s*(\d+)(?:\s*[–\-—至]\s*\d+)?\s*页/i.exec(location)?.[1]);
  const abstractIndex = file?.pageIndex?.abstractIndex ?? file?.texts.slice(0,3).findIndex(t => /(?:^|\n)\s*(?:abstract\b|摘\s*要)/i.test(t)) ?? -1;
  const sourcePage = file && explicit >= 1 && explicit <= file.pages ? explicit
    : /摘要/.test(location) && abstractIndex >= 0 ? abstractIndex + 1 : undefined;
  const evidence = <>
    {experiment}
    <Section icon={Layers} title="复现实验所需资源">{handbook?.资源说明}</Section>
    {location && <Section icon={ScanText} title="手册标注的原文位置">
      <p>{location}</p>
      {file && <button className="ga-paper-check" onClick={() => cite(sourcePage ?? 1)}>
        <FileText size={15}/>{sourcePage ? "核对原文 · 第 " + sourcePage + " 页" : "打开 PDF 核对"}
      </button>}
    </Section>}
    {!!notes.length && <Section icon={PencilLine} title={"原文批注 · " + notes.length}>
      <div className="ga-paper-sources">{notes.map(n => <button
        key={n.id} onClick={() => pdf(paper.id, n.source)}>
        <b>第 {n.source!.page} 页</b>{n.source!.quote || n.body || "原文标记"}
      </button>)}</div>
    </Section>}
  </>;
  return <article className="ga-paper" ref={panel} aria-label="Atlas 论文详情" tabIndex={0}>
    <div className="ga-paper-hero">
      <div className="ga-paper-name">
        <div className="ga-paper-kicker">
          <button title="编辑分类与标签" onClick={organize}>
            <PencilLine/>{classification.primary}
          </button>
          {groups.length>0 && <button className="ga-show-labels" aria-expanded={expanded}
            onClick={()=>expand(!expanded)}>{expanded?"收起分类":"分类详情"}<ChevronDown/></button>}
          {classification.pending && <span className="ga-label-pending"><Sparkles size={13}/>AI 待审</span>}
          {row?.编号 && <span>#{row.编号}</span>}
        </div>
        <h2 data-long={title.length > 36}>{title}</h2>
      </div>
      {longTitle !== title && <p className="ga-paper-subtitle">{longTitle}</p>}
      <TopicTags topics={labels.sub} labels={classification} active={activeTopic} choose={chooseTopic}/>
      {paper.authors && <button className="ga-paper-authors" title={paper.authors}
        onClick={() => setShowAuthors(!showAuthors)} aria-expanded={showAuthors}>
        <Users/>{!showAuthors && authors.length > 3 ? authors.slice(0, 2).join(", ") + " 等 " + authors.length + " 人" : paper.authors}
      </button>}
      {!!meta.length && <p className="ga-paper-meta"><CalendarDays/>{meta.join("  ·  ")}</p>}
      <PublicationInfo key={hash} arxiv={ws.files[hash]?.arxiv} paper={paper} hash={hash} update={updatePublication}/>
      {expanded && !!groups.length && <section className="ga-classification" aria-label="论文分类详情">
        <p>点击标签查找同类论文。{classification.pending&&"星标是待审核的 AI 建议。"}</p>
        <dl>
          {classification.fields.主类.length>0&&<div><dt>研究方向</dt><dd>
            <button onClick={()=>browse("cat",classification.primary)}>
              {classification.preview&&<Sparkles/>}{classification.primary}
            </button>
          </dd></div>}
          {groups.map(key=>{
            return <div key={key}><dt>{facetTitles[key]}</dt><dd>
              {facetValues(classification,key).map(v=><button key={v} onClick={()=>browse(key,v)}>
                {isProposal(classification,key,v)&&<Sparkles/>}{v}
              </button>)}
            </dd></div>;
          })}
        </dl>
      </section>}
      {paper.files.length > 1 && <select aria-label="Atlas 附件版本" value={hash}
        onChange={e => { setEdition(e.target.value); expand(false); setReview(false); setTab("论文概览"); }}>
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
      <div className="ga-paper-tabs" data-guide={!!guides.length} role="group" aria-label="Atlas 解读">
        {tabs.filter(t=>t!=="博主导读" || guides.length || tab===t).map(t => <button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}
      </div>
      <div className="ga-paper-flips">
        <button className="ga-paper-ask" aria-label="问 AI" title="问 AI · 可先选中一段文字"
          onMouseDown={e => e.preventDefault()} onClick={ask}><Sparkles/><span>问 AI</span></button>
        <button aria-label="上一篇" title="上一篇 · K" disabled={!prev} onClick={prev}><ChevronLeft/></button>
        <button aria-label="下一篇" title="下一篇 · J" disabled={!next} onClick={next}><ChevronRight/></button>
      </div>
    </div>
    <div className="ga-paper-body" key={hash + tab}>
      {tab === "论文概览" && <>
        {quickRead}
        <BriefResults paper={paper} hash={hash}/>
        {analysis || handbook ? <button className="ga-paper-deep" onClick={()=>setTab("论文解析")}>
          <BookOpen/>阅读论文解析
        </button> : deepActions}
        <Related paper={paper} ws={ws} open={open}/>
        <div className="ga-paper-tags">
          {paper.tags.map(t=><span key={t}>{t}</span>)}
          <button onClick={organize}><PencilLine/>编辑分类与标签</button>
        </div>
      </>}
      {tab === "博主导读" && <GuidePane notes={guides}/>}
      {tab === "选题与笔记" && <>
        {proposal}
        <Section icon={Target} title="手册建议复核">{handbook?.原调研建议复核}</Section>
        <ResearchNotes {...{ws,paper,libraryId,hash,analysis,change,notify}} onCite={cite}/>
      </>}
      {tab === "论文解析" && <>
        {deepActions}
        {analysis && <div className="ga-paper-jumps">
          <small>{profileLabel(docs?.profile)}</small>
          {chapters.length > 0 && <details>
            <summary>在研读台打开章节</summary>
            <div className="ga-paper-links">
              {chapters.map(c => <button key={c.chapter} onClick={() => study(c)}>{c.heading}<ArrowUpRight/></button>)}
            </div>
          </details>}
          {(handbook || !!notes.length) && <button onClick={() => {
            panel.current?.querySelector(".ga-paper-evidence")?.scrollIntoView({ block: "start" });
          }}>实验与证据 ↓</button>}
        </div>}
        {split && <div className="ga-paper-reviews" role="group" aria-label="精读来源">
          <button aria-pressed={!review} onClick={() => setReview(false)}>PDF 直读</button>
          <button aria-pressed={review} onClick={() => setReview(true)}>双模型复核</button>
        </div>}
        {analysis
          ? markdown(!split ? analysis : review ? analysis.slice(reviewAt) : analysis.slice(0, reviewAt))
          : !handbook && <p className="ga-paper-muted">当前附件还没有精读稿。可从论文研读中导入 Markdown，或预览深度解析任务。</p>}
        {(handbook || !!notes.length) && <div className="ga-paper-evidence">
          <h2>{handbook ? "手册实验与证据" : "原文证据"}</h2>
          {evidence}
        </div>}
      </>}
      {handbook && tab !== "选题与笔记" && <footer className="ga-paper-origin">
        <b>{[handbook.手册页码 && "手册第 " + handbook.手册页码 + " 页",handbook.核读范围].filter(Boolean).join(" · ")}</b>
        <p>{[tab !== "论文解析" && handbook.原文定位, file && "本地 PDF 共 " + file.pages + " 页",handbook.本地版本].filter(Boolean).join(" · ")}</p>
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

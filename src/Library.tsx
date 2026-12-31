import { usePageSearch } from "./usePageSearch";
import { Pager, usePageRange } from "./PageRange";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search, X, PanelRightOpen, History, Sparkles, BookMarked, Files, ScrollText, FileClock,
  SlidersHorizontal,
  BookOpen,
  Bookmark,
  FileText,
  PanelRightClose,
  Plus,
  Tag,
  Tags,
  LibraryBig,
  Check,
  Folder,
  FolderOpen,
  ChevronRight,
  LayoutGrid,
  List,
  PencilLine,
} from "lucide-react";
import type { Workspace, Change, Jump, Paper, Status } from "./model";
import { guideMeta } from "./noteSources";
import TitleEditor from "./TitleEditor";
import "./library-shelf.css";
import { titles, tokens, locate, readingLabel, type Hit, type ReadingHit } from "./search";
import LabelReview, {canonical,pendingLabels} from "./LabelReview";
import {directionCatalog} from "./directions";
import AnalysisTasks from "./AnalysisTasks";
import {openReaderTab} from "./readerNavigation";
import {originalAbstract} from "./summaryPreview";
import PaperCard from "./PaperCard";
import { useIdeaSearch } from "./ragSearch";
import RagAnswer from "./RagAnswer";
import SummaryEditor from "./SummaryEditor";
import OrganizePapers from "./OrganizePapers";
import PaperLabels from "./PaperLabels";
import { labelKey, splitTags, uniqueLabels } from "./organization";
import { FolderOpenError, openLocalPaperFolder } from "./localFiles";
import { syncLibraryFiles } from "./storage";

const statuses: Status[] = ["待读", "在读", "已读"];
const titleCollator = new Intl.Collator("zh-CN-u-co-pinyin", {
  sensitivity: "base", numeric: true, ignorePunctuation: true,
});
// CLDR prefixes its Chinese pinyin index boundaries with U+FDD0. Use the
// initial to group Han and Latin titles together, then collate the whole title.
const pinyinInitials = Array.from("ABCDEFGHJKLMNOPQRSTWXYZ").reverse();
function titleInitial(title: string) {
  const first = title.normalize("NFKD").match(/[\p{L}\p{N}]/u)?.[0] ?? "";
  if (/\p{Script=Han}/u.test(first))
    return pinyinInitials.find(letter => titleCollator.compare(first, "\uFDD0" + letter) >= 0) ?? first;
  return /\p{N}/u.test(first) ? "0" : first.toUpperCase();
}
// Stored names are trimmed, so a space can represent the unassigned option.
const missingLabel = " ";

function BrowseSelect({
  kind,
  names,
  value,
  onChange,
}: {
  kind: "分类" | "标签";
  names: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  const missing = kind === "分类" ? "未分类" : "无标签";
  const options = uniqueLabels([...names, value]).sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );
  return (
    <label className={"browse-select" + (value ? " active" : "")}>
      {kind === "分类" ? (
        <Folder aria-hidden="true" />
      ) : (
        <Tag aria-hidden="true" />
      )}
      <select
        aria-label={"筛选" + kind}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        <option value="">全部{kind}</option>
        <option value={missingLabel}>{missing}</option>
        {options.map((name) => (
          <option key={labelKey(name)} value={labelKey(name)}>
            {name === missing || name === "全部" + kind
              ? kind + "：" + name
              : name}
          </option>
        ))}
      </select>
    </label>
  );
}
export default function Library({
  assist, libraryId, visible = true,
  ws,
  change,
  query,
  setQuery,
  openPaper,
  onImport,
  onlyFavorites,
  onlyRecent,
  notify,
}: {
  visible?: boolean;
  assist:(ids:string[])=>void;
  libraryId: string;
  ws: Workspace;
  change: Change;
  query: string;
  setQuery: (v: string) => void;
  openPaper: (id: string, t?: Jump) => void;
  onImport: () => void;
  onlyFavorites: boolean;
  onlyRecent: boolean;
  notify: (s: string) => void;
}) {
  const [titlePaper, editTitle] = useState<Paper>();
  const [titleOnly, setTitleOnly] = useState(false);
  const [source, setSource] = useState("全部文献");
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!visible) return;
    function focusSearch(e:KeyboardEvent) {
      if(e.key!=="/" || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented ||
        document.querySelector('dialog[open], [role="dialog"]:not([hidden])') ||
        (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]"))return;
      e.preventDefault();
      searchInput.current?.focus();
      searchInput.current?.select();
    }
    window.addEventListener("keydown", focusSearch);
    return ()=>window.removeEventListener("keydown", focusSearch);
  },[visible]);
  const guides=useMemo(()=>new Set(visible ? ws.notes.filter(n=>n.paperId&&guideMeta(n)).map(n=>n.paperId) : []),[visible,ws.notes]);
  const [additionalTags,refine] = useState("");
  const [reviewIds,review]=useState<string[]>();
  const [taskIds,setTaskIds]=useState<string[]>();
  const study = (id:string, reading?: ReadingHit) => {
    if(!openReaderTab(libraryId,id,undefined,reading ?? true))notify("请允许研读台打开新标签页。");
  };
  const [selected, setSelected] = useState(""),
    [selection, setSelection] = useState<string[]>([]),
    [panel, setPanel] = useState(true);
  const [expanded, setExpanded] = useState("");
  const [openingFolder, setOpeningFolder] = useState(false);
  const [folderError, setFolderError] = useState<FolderOpenError>();
  const [view, setView] = useState<"cards" | "list">(() =>
    localStorage.getItem("ydt-library-view") === "list" ? "list" : "cards",
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [organizeIds, setOrganizeIds] = useState<string[]>([]);
  const editingPaper = editingId
    ? ws.papers.find((p) => p.id === editingId)
    : undefined;
  function chooseView(next: "cards" | "list") {
    clearTimeout(pendingDetail.current);
    setView(next);
    localStorage.setItem("ydt-library-view", next);
  }
  const pendingDetail = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => () => clearTimeout(pendingDetail.current), []);
  const [status, setStatus] = useState("全部状态"),
    [tagFilter, setTagFilter] = useState(""),
    [categoryFilter, setCategoryFilter] = useState(""),
    [filters, setFilters] = useState(false),
    [newTag, setNewTag] = useState("");
  const [includeInbox, setIncludeInbox] = useState(false);
  const [ideaMode, setIdeaMode] = useState(false);
  const [ideaDraft, setIdeaDraft] = useState("");
  const [ideaQuery, setIdeaQuery] = useState("");
  const keywordSearch = !ideaMode && Boolean(query.trim());
  const sort = ws.librarySort === "最近添加" || ws.librarySort === "标题顺序"
    ? ws.librarySort : keywordSearch ? "自动" : "标题顺序";
  const [answer, setAnswer] = useState<{
    scope: string;
    session: number;
    useAll: boolean;
    papers: { paper: Paper; sources: Jump[] }[];
  }>();
  const answerRegion = useRef<HTMLDivElement>(null);
  const scope = JSON.stringify([source, titleOnly, ideaMode, ideaQuery, categoryFilter, tagFilter, additionalTags, status, onlyFavorites, onlyRecent]);
  const inboxCount = ws.papers.filter((p) => p.inbox).length;
  const papers = useMemo(
    () => visible ? ws.papers.filter((p) => (!ideaMode && includeInbox) || !p.inbox) : [],
    [ws.papers, includeInbox, ideaMode, visible],
  );
  const categories = useMemo(
    () => uniqueLabels(papers.map((p) => p.category ?? "")),
    [papers],
  );
  const tags = useMemo(
    () => uniqueLabels(papers.flatMap((p) => p.tags)),
    [papers],
  );
  const tagTerms = useMemo(() => splitTags(additionalTags, directionCatalog(ws)), [additionalTags, ws.directions]);
  const filtered = useMemo(
    () => papers.filter((p) =>
      (!onlyFavorites || p.favorite) &&
      tagTerms.every(t=>p.tags.some(label=>labelKey(canonical(t))===labelKey(canonical(label)))) &&
      (!onlyRecent || ws.reading[p.id]) &&
      (status === "全部状态" || p.status === status) &&
      (!categoryFilter || (labelKey(p.category ?? "") || missingLabel) === categoryFilter) &&
      (!tagFilter || (tagFilter === missingLabel
        ? !p.tags.some((t) => labelKey(t))
        : p.tags.some((t) => labelKey(t) === tagFilter)))
    ),
    [papers, onlyFavorites, onlyRecent, ws.reading, status, categoryFilter, tagFilter, tagTerms],
  );
  const analyzed=useMemo(()=>new Set(filtered.filter(p=>Object.values(p.readings??{}).some(r=>r.analysis.trim())).map(p=>p.id)),[filtered]);
  const candidates=useMemo(()=>filtered.filter(p=>source==="全部文献" ||
    (source==="有导读" ? guides.has(p.id) : source==="已解析" ? analyzed.has(p.id) : !analyzed.has(p.id))),
    [source,filtered,guides,analyzed]);
  const idea = useIdeaSearch(ws, candidates, ideaQuery, visible && ideaMode);
  const pagesFound = usePageSearch(ws,visible && !ideaMode && !titleOnly ? query : "");
  const rows = useMemo(() => {
    if (ideaMode && ideaQuery) {
      return idea.rows.map(({ paper, hits, readingHits }) => ({ p: paper, hits, readingHits }));
    }
    const searchTerm = ideaMode ? "" : query;
    const terms = tokens(searchTerm);
    return candidates
        .map(p => {
          const title = titleOnly && !ideaMode && terms.length ? titles(p) : "";
          const match = titleOnly && !ideaMode
            ? { matches:terms.every(t=>title.includes(t)), rank:[p.title,p.titleZh].some(t=>t?.toLowerCase()===searchTerm.trim().toLowerCase())?4:3, hits:[] as Hit[], readingHits:[] as ReadingHit[] }
            : locate(ws,p,searchTerm,pagesFound.hits?.get(p.id));
          return {p, initial:titleInitial(p.title), ...match};
        })
        .filter((r) => r.matches)
        .sort((a, b) => {
          if (onlyRecent) return (ws.reading[b.p.id]?.updated ?? 0) - (ws.reading[a.p.id]?.updated ?? 0);
          const priority = sort === "最近添加" ? b.p.added - a.p.added : sort === "自动" ? b.rank - a.rank : 0;
          return priority || titleCollator.compare(a.initial, b.initial) || titleCollator.compare(a.p.title, b.p.title);
        });
  }, [ideaMode, ideaQuery, idea.rows, candidates, ws, query, titleOnly, sort, onlyRecent, pagesFound.hits]);
  // Selection is a snapshot. Narrowing the results drops hidden papers and
  // widening the search later never adds papers to an existing selection.
  const checked = useMemo(() => new Set(selection), [selection]);
  const multi = useMemo(
    () => rows.filter(({ p }) => checked.has(p.id)).map(({ p }) => p.id),
    [rows, checked],
  );
  useEffect(() => {
    if (visible && multi.length < selection.length) setSelection(multi);
  }, [multi, selection.length, visible]);
  function togglePaper(id: string, enabled: boolean) {
    setSelection(enabled ? [...multi, id] : multi.filter((value) => value !== id));
  }
  async function showFolder(paper: Paper) {
    setFolderError(undefined);
    setOpeningFolder(true);
    notify("正在打开所在文件夹…");
    try {
      if (!(await openLocalPaperFolder(libraryId, paper.id))) {
        notify("正在同步这篇论文的本机文件夹…");
        await syncLibraryFiles(libraryId);
        if (!(await openLocalPaperFolder(libraryId, paper.id)))
          throw new Error("尚未找到此论文的本机文件夹，请在导入 PDF 页检查磁盘同步或重新关联附件。");
      }
      notify("已打开所在文件夹");
    } catch (e) {
      if (e instanceof FolderOpenError) setFolderError(e);
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      setOpeningFolder(false);
    }
  }
  useEffect(() => { setAnswer(undefined); }, [scope]);
  function submitIdea() {
    setIdeaQuery(ideaDraft.trim());
    setExpanded("");
  }
  function startAnswer() {
    const chosen = rows.filter(({ p }) => !multi.length || checked.has(p.id));
    setAnswer({ scope, session: performance.now(), useAll: multi.length > 0,
      papers: chosen.map(({ p, hits }) => ({ paper: p, sources: hits })) });
    requestAnimationFrame(() => answerRegion.current?.scrollIntoView({ block: "start" }));
  }
  const paged = usePageRange<(typeof rows)[number]>(rows, JSON.stringify([scope, query, sort, includeInbox]));
  const focusIndex=useRef<number | undefined>(undefined);
  useEffect(()=>{
    if (!visible) return;
    if (results.current) results.current.scrollTop=0;
    const i=focusIndex.current;
    focusIndex.current=undefined;
    if(i!=null) results.current?.querySelectorAll<HTMLElement>(".paper-row")?.item(i===-1 ? paged.items.length-1 : i)?.focus();
  },[visible,scope,query,sort,paged.page,includeInbox]);
  if (!visible) return null;
  const item = paged.items.find((r) => r.p.id === selected)?.p ?? paged.items[0]?.p;
  const browseCategory = (name: string) =>
    setCategoryFilter(labelKey(name) || missingLabel);
  const browseTag = (name: string) => setTagFilter(labelKey(name));
  const pending = papers.some((p) =>
    p.files.some((h) => ws.files[h]?.indexing === "pending"),
  );
  const edit = (ids: string[], callback: (p: Paper) => void) =>
    change((d) => d.papers.filter((p) => ids.includes(p.id)).forEach(callback));
  const addTag = async (ids: string[]) => {
    const additions = splitTags(newTag, directionCatalog(ws));
    if (!additions.length || !ids.length) return;
    try {
      await edit(ids, (p) => {
        p.tags = uniqueLabels([...p.tags, ...additions]);
      });
      setNewTag("");
      notify("标签已保存到本机");
    } catch {
      /* The workspace reports the write failure. */
    }
  };
  function renderHits(paper: Paper, hits: Hit[], readingHits: ReadingHit[]) {
    if (ideaMode && !readingHits.length && !paper.files.some((h) => ws.files[h]?.pageIndex?.hasText || ws.files[h]?.texts.some((t) => t.trim()))) {
      return <p className="rag-no-text">{paper.files.some((h) => ws.files[h]?.indexing === "pending") ? "正在提取正文" : "暂无可检索正文"}</p>;
    }
    return (
      <>
        {ideaMode && hits.length > 0 && <h3 className="rag-hit-heading">命中原文</h3>}
        {hits.slice(0, expanded === paper.id ? undefined : 2).map((h) => (
          <button
            className="hit"
            data-page={h.page} data-offset={h.offset} data-attachment={h.hash}
            key={h.hash + ":" + h.page + ":" + (h.offset ?? 0)}
            onClick={(e) => {
              e.stopPropagation();
              openPaper(paper.id, h);
            }}
          >
            <b>第 {h.page} 页</b> <span className={ideaMode ? "rag-snippet" : ""}>{h.snippet}</span>
          </button>
        ))}
        {readingHits.slice(0, expanded === paper.id ? undefined : 2).map(hit => (
          <button key={hit.hash + hit.section + hit.chapter} className="hit rag-reading-hit"
            onClick={e => { e.stopPropagation(); study(paper.id, hit); }}>
            <b>{readingLabel(hit)}</b><span className="rag-snippet">{hit.snippet}</span>
          </button>
        ))}
        {(hits.length > 2 || readingHits.length > 2) && (
          <button
            className="hit"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(expanded === paper.id ? "" : paper.id);
            }}
          >
            {expanded === paper.id
              ? "收起命中页"
              : "查看全部 " + (hits.length + readingHits.length) + (readingHits.length ? " 处命中" : " 个命中页")}
          </button>
        )}
      </>
    );
  }
  return (
    <main className="page library-page">
      {titlePaper && <TitleEditor paper={titlePaper} change={change} close={()=>editTitle(undefined)} notify={notify}/>}
      {reviewIds && <LabelReview ids={reviewIds} ws={ws} change={change} notify={notify} close={()=>review(undefined)}/>}
      {taskIds && <AnalysisTasks libraryId={libraryId} ws={ws} ids={taskIds} change={change} notify={notify} onClose={()=>setTaskIds(undefined)}/>}
      <header className="page-title">
        <div>
          <h1>
            {onlyFavorites ? "我的收藏" : onlyRecent ? "最近阅读" : "文献库"}
          </h1>
          <p>
            {rows.length} 篇文献{pagesFound.status && <span role="status"> · {pagesFound.status}</span>}
            {!ideaMode && includeInbox && inboxCount > 0 ? " · 含收集箱" : ""}
          </p>
        </div>
        <div className="paper-operations">
        {rows.some(({p})=>pendingLabels(p)) && <button onClick={()=>review(rows.filter(({p})=>!multi.length||checked.has(p.id)).map(({p})=>p.id))}>审核分类建议</button>}
        <button onClick={()=>setTaskIds([])}><History/>解析记录</button>
        <button className="primary" onClick={onImport}>
          <Plus />
          导入 PDF
        </button></div>
      </header>
      <div className="rd-sources" role="group" aria-label="按研读材料筛选">
        {([
          ["全部文献",Files,filtered.length],["有导读",BookMarked,filtered.filter(p=>guides.has(p.id)).length],
          ["已解析",ScrollText,analyzed.size],["待解析",FileClock,filtered.length-analyzed.size]
        ] as const).map(([name,Icon,count])=>
          <button key={name} aria-pressed={name===source} title={name+" · 当前分类和状态内，共 "+count+" 篇"}
            onClick={()=>setSource(name)}><Icon/>{name}<span>{count}</span></button>)}
      </div>
      <div className="lib-tools">
      <div className="lib-view-switch rag-mode" role="group" aria-label="检索方式">
        <button aria-pressed={!ideaMode} onClick={() => setIdeaMode(false)}>关键词</button>
        <button aria-pressed={ideaMode} onClick={() => setIdeaMode(true)}><Sparkles/>按想法找论文</button>
      </div>
        <div className="search-box">
          <Search />
          <input
            ref={searchInput}
            aria-label={ideaMode ? "研究想法" : "搜索文献"}
            value={ideaMode ? ideaDraft : query}
            onChange={(e) => {
              if (ideaMode) {
                setIdeaDraft(e.target.value);
                if (!e.target.value.trim()) setIdeaQuery("");
              } else setQuery(e.target.value);
              setExpanded("");
            }}
            onKeyDown={(e) => {
              if (e.key==="Escape" && !e.nativeEvent.isComposing) {
                if (ideaMode) {setIdeaDraft(""); setIdeaQuery("");} else setQuery("");
              }
              if (ideaMode && e.key === "Enter" && !e.nativeEvent.isComposing) submitIdea();
            }}
            placeholder={ideaMode ? "例如：多步任务结束后，怎样验证智能体真的成功了？" : titleOnly ? "中英文题名或旧称" : "搜索中英文题名、作者、总结或正文"}
          />
          {(ideaMode ? ideaDraft : query)
            ? <button aria-label="清空搜索" onClick={()=>{
                if(ideaMode){setIdeaDraft("");setIdeaQuery("");}else setQuery("");
                searchInput.current?.focus();
              }}><X/></button>
            : <kbd>/</kbd>}
          {!ideaMode && <button className="rd-scope" aria-pressed={titleOnly} title="切换到仅按中英文题名和旧称搜索" onClick={()=>setTitleOnly(!titleOnly)}>仅题名</button>}
        </div>
        {ideaMode && <button className="primary" disabled={!ideaDraft.trim()} onClick={submitIdea}>查找论文</button>}
        <button
          aria-expanded={filters} className={filters ? "pressed" : ""}
          onClick={() => setFilters(!filters)}
        >
          <SlidersHorizontal />
          筛选
        </button>
        {!onlyRecent && !(ideaMode && ideaQuery) && <select
          aria-label="排序"
          value={sort}
          onChange={(e) => {
            const value = e.currentTarget.value as Workspace["librarySort"];
            void change(d => { d.librarySort = value; }).catch(() => {});
          }}
        >
          <option value="标题顺序">标题首字母 A–Z</option>
          {keywordSearch && <option value="自动">按相关度</option>}
          <option>最近添加</option>
        </select>}
        <div className="lib-view-switch" role="group" aria-label="文献显示方式">
          <button
            aria-label="卡片视图"
            aria-pressed={view === "cards"}
            onClick={() => chooseView("cards")}
          >
            <LayoutGrid />
            卡片
          </button>
          <button
            aria-label="列表视图"
            aria-pressed={view === "list"}
            onClick={() => chooseView("list")}
          >
            <List />
            列表
          </button>
        </div>
      </div>
      <div
        className="library-browse" data-expanded={filters || !!categoryFilter || !!tagFilter}
        role="group"
        aria-label="按分类和标签浏览"
      >
        <BrowseSelect
          kind="分类"
          names={categories}
          value={categoryFilter}
          onChange={setCategoryFilter}
        />
        <BrowseSelect
          kind="标签"
          names={tags}
          value={tagFilter}
          onChange={setTagFilter}
        />
        {view==="list" && !panel && <button onClick={()=>setPanel(true)}><PanelRightOpen/>显示详情</button>}
        {(categoryFilter || tagFilter || additionalTags || status !== "全部状态" || includeInbox || source!=="全部文献") && (
          <button
            className="clear-browse"
            onClick={() => {
              setSource("全部文献"); setIncludeInbox(false);
              setCategoryFilter("");
              setTagFilter("");
              refine("");
              setStatus("全部状态");
            }}
          >
            清除筛选
          </button>
        )}
        <div className="library-selection" role="group" aria-label="选择文献">
          <label>
            <input
              type="checkbox"
              aria-label="全选当前结果"
              disabled={!rows.length}
              checked={rows.length > 0 && multi.length === rows.length}
              ref={(input) => {
                if (input) input.indeterminate = multi.length > 0 && multi.length < rows.length;
              }}
              onChange={(e) => setSelection(e.currentTarget.checked ? rows.map(({ p }) => p.id) : [])}
            />
            <span>全选当前结果<span className="selection-total">（{rows.length}）</span></span>
          </label>
          {!!multi.length && <button onClick={() => setSelection([])}>取消选择</button>}
          <button
            className="selection-analyze"
            disabled={!multi.length}
            title={multi.length ? "核对所选文献和解析设置" : "请先勾选文献或全选当前结果"}
            onClick={() => setTaskIds(multi)}
          >
            AI 解析所选（{multi.length} 篇）
          </button>
        </div>
        <Pager label="文献库分页" count={rows.length} page={paged.page}
          change={page => { clearTimeout(pendingDetail.current); setExpanded(""); paged.change(page); }} />
      </div>
      {filters && (
        <div className="inline-tools">
          <select
            aria-label="筛选阅读状态"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {["全部状态", ...statuses].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <label className="lib-refine">同时包含
            <input list="ydt-existing-tags" placeholder="多个标签可用分号分隔" value={additionalTags} onChange={e=>refine(e.target.value)}/>
            <datalist id="ydt-existing-tags">{tags.map(t=><option key={t} value={t}/>)}</datalist>
          </label>
          {!ideaMode && inboxCount > 0 && (
            <label className="card-inbox-filter">
              <input
                type="checkbox"
                checked={includeInbox}
                onChange={(e) => setIncludeInbox(e.currentTarget.checked)}
              />
              包含收集箱（{inboxCount}）
            </label>
          )}
        </div>
      )}
      {ideaMode && (
        <div className="rag-search-status" aria-busy={idea.busy} data-query={ideaQuery}>
          <span role="status">{idea.status}</span>
          {idea.models.length > 0 && <select aria-label="本机语义检索模型" value={idea.model} onChange={(e) => idea.setModel(e.target.value)}>
            {idea.models.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
          </select>}
          <button onClick={idea.retry}>重新检查本机模型</button>
          {ideaQuery && <button className="rag-answer-action" disabled={!rows.some(({ p, hits }) => hits.length && (!multi.length || checked.has(p.id)))} onClick={startAnswer}>
            综合回答{multi.length ? `（已选 ${multi.length} 篇）` : ""}
          </button>}
        </div>
      )}
      {ideaMode && answer?.scope === scope && <div ref={answerRegion}>
        <RagAnswer key={answer.session} useAll={answer.useAll} query={ideaQuery}
          papers={answer.papers} openPaper={openPaper} onClose={() => setAnswer(undefined)} />
      </div>}
      {multi.length > 0 && (
        <div className="inline-tools bulk">
          <button onClick={()=>assist(multi)}>交给 AI 助手</button>
          <button onClick={() => setOrganizeIds([...multi])}>
            <Tags />
            批量整理
          </button>
          <input
            aria-label="批量标签"
            placeholder="批量添加标签"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void addTag(multi);
            }}
          />
          <button onClick={() => addTag(multi)}>
            <Tag />
            添加
          </button>
        </div>
      )}
      {pending && (
        <p className="status-message">
          正在建立全文索引，已处理的页面可立即搜索。
        </p>
      )}
      {papers.some((p) =>
        p.files.some((hash) => ws.files[hash]?.indexing === "error"),
      ) && (
        <p className="status-message">
          部分附件全文索引失败，检索结果可能不完整。文献详情中可查看对应附件，重新打开工作台会重试索引。
        </p>
      )}
      {folderError && <div role="alert" className="status-message library-folder-error">
        <p>{folderError.message}</p>
        <code>{folderError.path}</code>
        <div className="inline-tools">
          <button onClick={() => {
            void navigator.clipboard.writeText(folderError.path)
              .then(() => notify("已复制文件夹路径")).catch(() => notify("请选中上方路径并复制。"));
          }}>复制路径</button>
          <button onClick={() => setFolderError(undefined)}>关闭</button>
        </div>
      </div>}
      <div className={"lib-layout" + (view === "cards" ? " cards-mode" : "")}>
        <section
          ref={results}
          className={view === "cards" ? "card-grid" : "paper-list"}
          aria-label={view === "cards" ? "论文卡片" : "论文列表"}
        >
          {!rows.length ? (
            <div className="empty-block">
              <LibraryBig />
              <h3>
                {ideaMode && idea.busy ? "正在检索已处理的原文" : papers.length ? "没有符合条件的文献" : "文献库等待第一篇论文"}
              </h3>
              <p>
                {papers.length
                  ? "试试其他关键词或筛选条件。"
                  : "从收集箱确认导入后，即可在这里搜索和阅读。"}
              </p>
            </div>
          ) : view === "cards" ? (
            paged.items.map(({ p, hits, readingHits }) => (
              <PaperCard
                key={p.id}
                paper={p}
                ws={ws}
                onFolder={() => void showFolder(p)}
                openingFolder={openingFolder}
                checked={checked.has(p.id)}
                onCheck={(enabled) => togglePaper(p.id, enabled)}
                onFavorite={() => {
                  void edit([p.id], (paper) => {
                    paper.favorite = !paper.favorite;
                  }).catch(() => {});
                }}
                onAnalyze={()=>setTaskIds([p.id])}
                onStudy={() => study(p.id)}
                onRead={() => openPaper(p.id)}
                onTitle={()=>editTitle(p)}
                hasGuide={guides.has(p.id)}
                onEdit={() => setEditingId(p.id)}
                onOrganize={() => setOrganizeIds([p.id])}
                onCategory={browseCategory}
                onTag={browseTag}
              >
                {renderHits(p, hits, readingHits)}
              </PaperCard>
            ))
          ) : (
            paged.items.map(({ p, hits, readingHits }, index) => (
              <article
                tabIndex={0}
                key={p.id}
                className={"paper-row " + (item?.id === p.id ? "selected" : "")}
                onFocus={e=>{if(e.target===e.currentTarget)setSelected(p.id)}}
                onClick={() => {
                  setSelected(p.id);
                  if (!panel) {
                    // Leave the row in place for the second click of a double-click.
                    clearTimeout(pendingDetail.current);
                    pendingDetail.current = setTimeout(
                      () => setPanel(true),
                      450,
                    );
                  }
                }}
                onDoubleClick={(e) => {
                  if ((e.target as HTMLElement).closest("button,input")) return;
                  clearTimeout(pendingDetail.current);
                  openPaper(p.id);
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter") openPaper(p.id);
                  if (e.key === " ") {e.preventDefault();togglePaper(p.id,!checked.has(p.id))}
                  if (e.key==="ArrowDown"||e.key==="ArrowUp"){
                    e.preventDefault();
                    const step=e.key==="ArrowDown"?1:-1;
                    const target=rows[paged.start+index+step]?.p;
                    if (!target)return;
                    setSelected(target.id);
                    const nodes=results.current?.querySelectorAll<HTMLElement>(".paper-row");
                    if (nodes?.[index+step]) nodes[index+step].focus();
                    else {
                      focusIndex.current=step===1?0:-1;
                      paged.change(paged.page+step);
                    }
                  }
                }}
              >
                <input
                  type="checkbox"
                  aria-label={"选择 " + p.title}
                  checked={checked.has(p.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => togglePaper(p.id, e.currentTarget.checked)}
                />
                <div className="row-text">
                  <strong>{p.title}</strong>
                  {p.titleZh && <span className="title-zh" lang="zh-CN">{p.titleZh}</span>}
                  <small>
                    {[p.authors || "作者待补充", p.year]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  <div className="tags">
                    <span className="status-pill">{p.status}</span>
                    {guides.has(p.id) && <span className="has-guide">导读</span>}
                    {analyzed.has(p.id) && <span className="has-analysis">已解析</span>}
                    <PaperLabels
                      paper={p}
                      onCategory={browseCategory}
                      onTag={browseTag}
                    />
                  </div>
                  {renderHits(p, hits, readingHits)}
                </div>
              </article>
            ))
          )}
        </section>
        {view === "list" && panel && item && (
          <aside className="detail" key={item.id}>
            <div className="section-line">
              <span>文献详情</span>
              <button aria-label="收起详情" onClick={() => setPanel(false)}>
                <PanelRightClose />
              </button>
            </div>
            <h2>{item.title}</h2>
            {item.titleZh && <div className="title-zh" lang="zh-CN">{item.titleZh}</div>}
            <button className="rd-edit" onClick={()=>editTitle(item)}><PencilLine/>编辑中英文题名</button>
            <p>{[item.authors, item.year].filter(Boolean).join(" · ")}</p>
            <div className="inline-tools">
              <button onClick={()=>setTaskIds([item.id])}>深度解析</button>
              <button onClick={() => study(item.id)}>论文研读</button>
              <button className="primary" onClick={() => openPaper(item.id)}>
                <BookOpen />
                阅读
              </button>
              <button title="打开所在文件夹" aria-label="打开所在文件夹" disabled={openingFolder} onClick={() => void showFolder(item)}>
                <FolderOpen /> 所在文件夹
              </button>
              <button
                aria-label="切换收藏"
                onClick={() =>
                  edit([item.id], (p) => {
                    p.favorite = !p.favorite;
                  })
                }
              >
                <Bookmark fill={item.favorite ? "currentColor" : "none"} />
              </button>
            </div>
            <h4>阅读状态</h4>
            <select
              aria-label="修改阅读状态"
              value={item.status}
              onChange={(e) => {
                const value = e.currentTarget.value as Status;
                void edit([item.id], (p) => {
                  p.status = value;
                }).catch(() => {});
              }}
            >
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <h4>分类与标签</h4>
            <PaperLabels
              paper={item}
              onCategory={browseCategory}
              onTag={browseTag}
            />
            <button
              className="detail-organize"
              onClick={() => setOrganizeIds([item.id])}
            >
              <Tags />
              整理标签和分类
            </button>
            <div className="inline-tools">
              <input
                placeholder="添加标签"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void addTag([item.id]);
                }}
              />
              <button aria-label="保存标签" onClick={() => addTag([item.id])}>
                <Check />
              </button>
            </div>
            <h4>摘要</h4>
            <p>{originalAbstract(item,ws) || "尚未识别摘要，请核对原文"}</p>
            <h4>论文总结</h4>
            {(item.manualSummary || item.aiSummary) && (
              <p>{item.manualSummary || item.aiSummary?.text}</p>
            )}
            <button onClick={() => setEditingId(item.id)}>
              <PencilLine />
              {item.manualSummary || item.aiSummary ? "编辑总结" : "写总结"}
            </button>
            <h4>附件版本</h4>
            {item.files.map((h) => (
              <button
                className="file-line"
                key={h}
                onClick={() => openPaper(item.id, { hash: h, page: 1 })}
              >
                <FileText />
                {ws.files[h]?.name || h.slice(0, 12)}
                {ws.files[h]?.indexing === "error" && (
                  <small>索引失败 · {ws.files[h].error}</small>
                )}
                <ChevronRight />
              </button>
            ))}
            <h4>所属项目</h4>
            {ws.projects
              .filter((j) => j.paperIds.includes(item.id))
              .map((j) => (
                <p key={j.id}>
                  <Folder size={15} /> {j.name}
                </p>
              ))}
          </aside>
        )}
      </div>
      {organizeIds.length > 0 && (
        <OrganizePapers
          ids={organizeIds}
          ws={ws}
          change={change}
          notify={notify}
          onClose={() => setOrganizeIds([])}
        />
      )}
      {editingPaper && (
        <SummaryEditor
          key={editingPaper.id}
          paper={editingPaper}
          ws={ws}
          change={change}
          onClose={() => setEditingId(null)}
        />
      )}
    </main>
  );
}

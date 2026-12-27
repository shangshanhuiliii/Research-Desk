import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronDown, Columns2, Download, Lightbulb, Plus, Search, Star, X } from "lucide-react";
import type { Paper, Workspace, Change } from "./model";
import { openReaderTab } from "./readerNavigation";
import { researchFields, validQuestion, type ResearchQuestion } from "./researchTypes";
import "./atlas-ideas.css";

type Props = {
  mode: "ideas" | "index";
  scoped?: boolean;
  ws: Workspace;
  libraryId: string;
  change: Change;
  notify: (message: string) => void;
  open: (id: string) => void;
  compare: (ids: string[]) => void;
  onImport: () => void;
};
type Row = Record<string, string>;
type Reference = { title: string; paper?: Paper; quote?: string; page?: number; hash?: string; url?: string };
type Idea = {
  key: string; label: string; question: string; topics: string[]; cost: string; env: string;
  refs: Reference[]; detail: [string, string][]; original?: Row; card?: ResearchQuestion;
};

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
const parts = (value = "") => unique(value.split(" · ").map(v => v.trim()));
const link = (value?: string) => /^https?:\/\/\S+$/i.test(value || "") ? value : undefined;
const short = (p: Paper) => p.atlas?.简称 || p.title;
const terms = (text: string) => text.toLowerCase().trim().split(/\s+/).filter(Boolean);
function Filter({label, options, value, set}: {
  label: string; options: string[]; value: string; set: (value: string) => void;
}) {
  return <select aria-label={label} value={value} onChange={e => set(e.target.value)}>
    <option value="">{label}</option>
    {options.map(o => <option key={o}>{o}</option>)}
  </select>;
}

function questionList(ws: Workspace, papers: Paper[], scoped = false) {
  const byId = new Map(papers.map(p => [p.id, p]));
  const byNumber = new Map(papers.filter(p => p.atlas?.编号).map(p => [p.atlas!.编号, p]));
  const topics = (refs: Reference[]) => unique(refs.map(r => r.paper?.category?.trim() || ""));
  const manual: Idea[] = (ws.atlas?.questions || []).map(row => {
    const refs = [1, 2].map(i => {
      const title = row["论文"+i] || "";
      const paper = byNumber.get(/^#(\d{3}[a-z]?)\b/i.exec(title)?.[1] || "");
      return { title, paper, quote: row["证据"+i], page: Number(row["PDF页序"+i]),
        hash: paper?.atlas?.SHA256, url: link(row["原文网址"+i]) };
    });
    return {
      key: "manual:"+row.编号, label: row.编号+" · "+row.具体切口, question: row.研究问题,
      topics: [row.研究方向], cost: row.起步方式, env: row.实验场景, refs, original: row,
      detail: [["待分辨的因素", row.待分辨的因素], ["首个对照", row.首个对照],
        ["主指标与分母", row.主指标与分母], ["何时改判", row.何时改判]],
    };
  });
  const mine: Idea[] = (ws.research || []).map(card => {
    const refs = card.paperIds.flatMap(id => {
      const paper = byId.get(id);
      return paper ? [{ title: short(paper), paper }] : [];
    });
    const detail: [string,string][] = [];
    for (const key of Object.keys(researchFields) as (keyof typeof researchFields)[]) {
      if (key !== "question" && card[key]) detail.push([researchFields[key], card[key]]);
    }
    return { key: "mine:"+card.id, label: card.origin, topics: topics(refs), cost: "", env: "",
      question: card.question, refs, detail, card };
  });
  const paths: Idea[] = (ws.atlas?.paths || []).map((path,i)=>{
    const refs = path.ids.map(id => {
      const paper = byNumber.get(id);
      return { paper, title: paper ? short(paper) : "#"+id, quote: paper?.atlas?.局限与解释 };
    });
    return {
      key:"path:"+i, label:"专题路径 · "+path.label, question:path.title, topics:topics(refs), cost:"", env:"", refs,
      detail:[["研究动机",path.why], ["最小对照实验",path.how], ["判断标准与反证",path.check]],
    };
  });
  const all=[...manual, ...paths, ...mine];
  // Preserve the original path index used by bookmarks, even inside a space.
  if(!scoped)return all;
  return all.flatMap(idea=>{
    const refs=idea.refs.filter(r=>r.paper);
    return refs.length ? [{...idea, refs,topics:topics(refs)}] : [];
  });
}

function download(ideas: Idea[]) {
  const body = ideas.map(q => [
    "# "+q.question, [q.label, ...q.topics, q.cost, q.env].filter(Boolean).join(" · "),
    ...q.detail.filter(([,v])=>v).map(([k,v])=>"## "+k+"\n\n"+v),
    "## 相关文献", ...q.refs.map(r=>[r.title, r.page ? "PDF 第 "+r.page+" 页" : "", r.url, r.quote].filter(Boolean).join(" · ")),
    q.original?.近邻工作 && [q.original.近邻工作, q.original.在线入口, q.original.已覆盖内容].join("\n\n"),
  ].filter(Boolean).join("\n\n")).join("\n\n---\n\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], {type:"text/markdown;charset=utf-8"}));
  a.download = "Atlas-选题-"+ideas.length+".md";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
}

function QuestionEditor({ props, papers, idea, close }: {
  props: Props; papers: Paper[]; idea?: Idea; close: (id?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(idea?.question || "");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(() => idea?.card?.paperIds ?? unique(idea?.refs.map(r=>r.paper?.id || "") ?? []));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(()=>{ const el = dialog.current!; el.showModal(); return ()=>el.close(); },[]);
  const words = terms(query);
  const items = papers.filter(p=> chosen.includes(p.id) || words.every(w=>
    [p.title,p.authors,p.category,p.atlas?.简称,p.atlas?.编号,...p.tags].join(" ").toLowerCase().includes(w)))
    .sort((a,b)=>Number(chosen.includes(b.id))-Number(chosen.includes(a.id)));
  async function save() {
    if (busy || !chosen.length || !text.trim()) return;
    setBusy(true);
    const row = idea?.original;
    const path = idea?.key.startsWith("path:") ? idea.detail : undefined;
    const id = idea?.card?.id || crypto.randomUUID();
    try {
      await props.change(draft => {
        const all = draft.research ??= [];
        const current = all.findIndex(q=>q.id===id);
        if ((current === -1 ? undefined : all[current].updated) !== idea?.card?.updated) throw new Error("问题已在其他窗口修改，请重新打开。");
        const item: ResearchQuestion = {
          origin: row ? "手册 "+row.编号+" · "+row.具体切口+" · 待验证" : path ? idea!.label : "个人想法",
          motivation: [row?.待分辨的因素 || path?.[0]?.[1], ...(idea?.refs||[]).map(r=>[r.title,r.quote,r.page && "PDF 第 "+r.page+" 页"].filter(Boolean).join(" · "))].filter(Boolean).join("\n\n"),
          experiment: row?.首个对照 || path?.[1]?.[1] || "", metrics: row?.主指标与分母 || "", stop: row?.何时改判 || path?.[2]?.[1] || "",
          resources: [row?.起步方式,row?.实验场景].filter(Boolean).join(" · "),
          hypothesis:"", baseline:"", risks:"", sourceIds:[], projectIds:[],
          ...idea?.card, id, question:text.trim(), paperIds:chosen, updated:Date.now(),
        };
        if (!validQuestion(draft, item)) throw new Error("关联论文或证据已变更，请核对后重试。");
        if (current === -1) all.unshift(item); else all[current] = item;
      });
      props.notify("研究问题已保存，可在「选题与笔记」继续填写实验计划。");
      close(id);
    } catch (e) { setBusy(false); setError((e as Error).message); }
  }
  return <dialog ref={dialog} className="ga-ideas-editor" aria-label="编辑研究问题" onCancel={e=>{e.preventDefault(); if(!busy) close();}}>
    <div className="ga-ideas-row"><h3>{idea?.card ? "编辑问题与关联文献" : "新建研究问题"}</h3>
      <button aria-label="关闭" disabled={busy} onClick={()=>close()}><X/></button></div>
    <textarea aria-label="研究问题" value={text} onChange={e=>setText(e.target.value)} placeholder="你想用实验回答什么问题？" rows={3}/>
    <label>关联文献 · 已选 {chosen.length} 篇
      <input type="search" placeholder="搜索标题、作者、分类或标签" value={query} onChange={e=>setQuery(e.target.value)}/>
    </label>
    {idea?.card?.paperIds.some(id=>!papers.some(p=>p.id===id)) && <p>这条问题还关联了专题外的文献，保存时会保留这些关联。</p>}
    <div className="ga-ideas-picker">
      {items.map(p=><label key={p.id}>
        <input type="checkbox" checked={chosen.includes(p.id)}
          disabled={!!idea?.card?.sourceIds.some(id=>props.ws.notes.some(n=>n.id===id && n.paperId===p.id))}
          onChange={e=>setChosen(e.target.checked ? [...chosen,p.id] : chosen.filter(id=>id!==p.id))}/>
        {p.title}
      </label>)}
      {!items.length && <p>没有匹配的文献。</p>}
    </div>
    {!!idea?.card?.sourceIds.length && <p>含原文证据的论文需先在选题笔记里解除证据关联。</p>}
    {error && <p role="alert">{error}</p>}
    <div className="ga-ideas-actions">
      <button disabled={busy} onClick={()=>close()}>取消</button>
      <button className="primary" disabled={busy || !text.trim() || !chosen.length} onClick={save}>保存研究问题</button>
    </div>
  </dialog>;
}

function Ideas(props: Props & {papers: Paper[]}) {
  const { ws, papers, libraryId, compare, notify, open } = props;
  const all = useMemo(()=>questionList(ws,papers,props.scoped), [ws,papers,props.scoped]);
  const stars = ws.atlasIdeaStars ?? [];
  function star(id: string) {
    void props.change(d => {
      const saved = d.atlasIdeaStars ?? [];
      d.atlasIdeaStars = saved.includes(id) ? saved.filter(k=>k!==id) : [...saved,id];
    }).catch(()=>notify("未能保存选题收藏，请检查本机存储。"));
  }
  const [query,setQuery]=useState(""), [topic,setTopic]=useState(""), [cost,setCost]=useState(""), [env,setEnv]=useState("");
  const [source,setSource]=useState(""), [onlyStar,setOnlyStar]=useState(false);
  const [editor,setEditor]=useState<{idea?:Idea}>();
  const [expanded,setExpanded]=useState<string|null>(null);
  function reset() { setQuery("");setTopic("");setCost("");setEnv("");setOnlyStar(false);setSource("");setExpanded(null); }
  const words = terms(query);
  const found = all.filter(q=>(!topic || q.topics.includes(topic)) && (!cost || q.cost===cost)
    && (!env || q.env===env) && (!source || (source==="我的问题" ? q.card : source==="专题路径" ? q.key.startsWith("path:") : q.original))
    && (!onlyStar || stars.includes(q.key)) && words.every(w=>[
      q.label,q.question,...q.topics,...q.detail.flat(),...Object.values(q.original || {}),
      ...q.refs.flatMap(r=>[r.title,r.paper?.title,r.paper?.category,...(r.paper?.tags||[])])
    ].join(" ").toLowerCase().includes(w)));
  const shown = expanded === "" ? "" : found.find(q=>q.key===expanded)?.key || found[0]?.key;
  return <section className="ga-ideas" aria-label="选题灵感">
    <div className="ga-ideas-top">
      <div><h2>选题灵感</h2><p>专题 {all.filter(q=>q.key.startsWith("path:")).length} 项 · 手册 {all.filter(q=>q.original).length} 题 · 我的问题 {all.filter(q=>q.card).length} 题。请结合原文进一步查新与验证。</p></div>
      <div className="ga-ideas-actions">
        <button onClick={()=>download(found)} disabled={!found.length}><Download/>导出当前结果</button>
        <button className="primary" onClick={()=>papers.length ? setEditor({}) : props.onImport()}><Plus/>{papers.length ? "新建问题" : "导入论文"}</button>
      </div>
    </div>
    <div className="ga-ideas-bar">
      <label><Search/><input type="search" aria-label="搜索研究问题" placeholder="研究问题、证据或论文…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <Filter label="全部来源" options={["选题手册","专题路径","我的问题"]} value={source} set={setSource}/>
      <Filter label="全部方向" options={unique(all.flatMap(q=>q.topics))} value={topic} set={setTopic}/>
      <Filter label="全部起步方式" options={unique(all.map(q=>q.cost))} value={cost} set={setCost}/>
      <Filter label="全部场景" options={unique(all.map(q=>q.env))} value={env} set={setEnv}/>
      <button aria-pressed={onlyStar} onClick={()=>setOnlyStar(!onlyStar)}><Star fill={onlyStar ? "currentColor" : "none"}/>候选 {all.filter(q=>stars.includes(q.key)).length}</button>
      <button onClick={reset}>重置</button>
    </div>
    <p className="ga-ideas-count">共 {found.length} 个问题</p>
    {found.map(q=>{
      const starred = stars.includes(q.key);
      const ids = unique(q.refs.map(r=>r.paper?.id || ""));
      const saved = q.original && all.find(i => i.card?.origin.startsWith("手册 "+q.original!.编号+" · "));
      return <article className="ga-ideas-question" key={q.key}>
        <div className="ga-ideas-row">
          <button className="ga-ideas-heading" aria-expanded={shown===q.key} onClick={()=>setExpanded(shown===q.key ? "" : q.key)}>
            <span>{[q.label,...q.topics,q.cost,q.env].filter(Boolean).join("   ·   ")}</span>
            <b>{q.question}</b>
            <small>{q.refs.map(r=>r.title).join("  ·  ")}</small>
          </button>
          <button aria-label={"候选 "+q.label} aria-pressed={starred} onClick={()=>star(q.key)}><Star fill={starred ? "currentColor":"none"}/></button>
          <button aria-label={shown===q.key?"收起问题":"展开问题"} onClick={()=>setExpanded(shown===q.key ? "" : q.key)}>
            <ChevronDown style={{transform:shown===q.key?"rotate(180deg)":undefined}}/></button>
        </div>
        {shown===q.key && <div className="ga-ideas-body">
          {q.detail.map(([name,value])=>value && <div key={name}><h4>{name}</h4><p>{value}</p></div>)}
          <h4>{q.card ? "相关文献" : "论文证据"}</h4>
          <div className="ga-ideas-refs">{q.refs.map((ref,i)=>{
            const {paper, hash, page} = ref;
            return <div key={i}>
              <strong>{ref.title}</strong>
              {ref.quote && <p>{ref.quote}</p>}
              <div className="ga-ideas-actions">
                {paper && <button onClick={()=>open(paper.id)}>馆内解读</button>}
                {paper && hash && page && Number.isSafeInteger(page) && page>0 && paper.files.includes(hash) && page<=ws.files[hash]?.pages
                  ? <button onClick={()=>{if(!openReaderTab(libraryId,paper.id,{hash,page})) notify("请允许研读台打开新标签页。");}}>PDF 第 {page} 页</button> : null}
                {ref.url && <a href={ref.url} target="_blank" rel="noopener noreferrer">在线原文 <ArrowUpRight/></a>}
              </div>
            </div>;
          })}</div>
          {q.original?.近邻工作 && <p>近邻工作 · <a href={link(q.original.在线入口)} target="_blank" rel="noopener noreferrer">{q.original.近邻工作}</a>　{q.original.已覆盖内容}</p>}
          <div className="ga-ideas-actions">
            <button className="primary" onClick={()=>setEditor({idea:saved||q})}><Plus/>{saved||q.card ? "编辑问题与关联文献" : "加入我的问题"}</button>
            {q.card && !!ids.length && <button onClick={()=>{if(!openReaderTab(libraryId,ids[0],undefined,true,true)) notify("请允许研读台打开新标签页。");}}><Lightbulb/>选题与笔记</button>}
            {ids.length>1 && <button onClick={()=>compare(ids.slice(0,4))}><Columns2/>{ids.length>4 ? "对比前 4 篇" : "并排阅读"}</button>}
            <button onClick={()=>download([q])}><Download/>导出此题</button>
          </div>
        </div>}
      </article>;
    })}
    {!found.length && <div className="ga-ideas-empty">{all.length ? "没有匹配的选题，请调整筛选条件。" : "可直接关联当前库的论文建立问题，也可以导入 GUI Atlas 选题手册。"}
      {!ws.atlas && <button onClick={props.onImport}>导入 GUI Atlas</button>}</div>}
    {editor && <QuestionEditor props={props} idea={editor.idea} papers={papers} close={id=>{
      setEditor(undefined);
      if (id) {reset();setSource("我的问题");setExpanded("mine:"+id);}
    }}/>}
  </section>;
}

function Index(props: Props & {papers:Paper[]}) {
  const { papers, ws, open, onImport } = props;
  const [query,setQuery]=useState(""), [scope,setScope]=useState(""), [year,setYear]=useState(""),
    [env,setEnv]=useState(""), [tag,setTag]=useState(""), [count,setCount]=useState(24);
  const rows = useMemo(()=>{
    const titleKey = (s:string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
    const byId = new Map(papers.filter(p=>p.atlas?.编号).map(p=>[p.atlas!.编号,p]));
    const byTitle = new Map(papers.map(p=>[titleKey(p.title),p]));
    return (ws.atlas?.osu||[]).map(r=>{
      const key=titleKey(r.title);
      const paper = byId.get(r.id) || (key ? byTitle.get(key) : undefined);
      return { r, paper, envs:parts(r.envs), tags:parts(r.keywords), year:r.dateISO?.slice(0,4) || "",
        search:Object.values(r).join(" ").toLowerCase() };
    });
  }, [papers,ws.atlas]);
  const words=terms(query);
  const found=rows.filter(item=>(!scope ||
    (scope==="主库" ? item.r.source==="canonical" : scope==="邻域" ? item.r.source==="adjacent"
      : scope==="本库已收录" ? item.paper : !item.paper))
    && (!env||item.envs.includes(env)) && (!year||item.year===year) && (!tag||item.tags.includes(tag))
    && words.every(w=>item.search.includes(w)));
  const popular = useMemo(()=>{
    const counts = new Map<string,number>();
    for (const item of rows) for (const k of item.tags) counts.set(k,(counts.get(k)||0)+1);
    return [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([k])=>k);
  },[rows]);
  useEffect(()=>setCount(24),[query,scope,year,env,tag]);
  return <section className="ga-ideas" aria-label="扩展索引">
    <div className="ga-ideas-top">
      <div><h2>扩展索引</h2><p>OSU 题录快照 · {rows.length} 条，按手册编号或规范化题名匹配本库 {rows.filter(i=>i.paper).length} 条。</p></div>
      <a href="https://osu-nlp-group.github.io/GUI-Agents-Paper-List/papers/" target="_blank" rel="noopener noreferrer">访问 OSU 论文列表 <ArrowUpRight/></a>
    </div>
    {!rows.length ? <div className="ga-ideas-empty">当前库未附带扩展题录。导入 GUI Atlas 后即可离线检索。<button onClick={onImport}>导入 GUI Atlas</button></div> : <>
      <div className="ga-ideas-bar">
        <label><Search/><input type="search" aria-label="检索扩展题录" value={query} placeholder="论文、作者、机构或关键词…" onChange={e=>setQuery(e.target.value)}/></label>
        <Filter label="收录范围" options={["主库","邻域","本库已收录","本库未匹配"]} value={scope} set={setScope}/>
        <Filter label="全部环境" options={unique(rows.flatMap(r=>r.envs))} value={env} set={setEnv}/>
        <Filter label="全部年份" options={unique(rows.map(r=>r.year)).sort().reverse()} value={year} set={setYear}/>
        <button onClick={()=>{setQuery("");setScope("");setYear("");setEnv("");setTag("");}}>重置</button>
      </div>
      <div className="ga-ideas-tags">
        {unique([tag,...popular]).map(t=><button key={t} aria-pressed={tag===t} onClick={()=>setTag(t===tag?"":t)}>{t}</button>)}
      </div>
      <p className="ga-ideas-count">共 {found.length} 条结果</p>
      <div className="ga-ideas-grid">
        {found.slice(0,count).map(({r,paper,tags},i)=><article key={r.link+"-"+i}>
          <small>{[r.dateISO,r.publisher,r.envs].filter(Boolean).join(" · ")}</small>
          <h3>{r.title}</h3>
          <p title={r.authors}>{r.authors}</p>
          <div className="ga-ideas-tags">
            {tags.map(t=><button key={t} aria-pressed={tag===t} onClick={()=>setTag(t===tag?"":t)}>{t}</button>)}
          </div>
          <div className="ga-ideas-actions">
            {paper && <button onClick={()=>open(paper.id)}><BookOpen/>馆内解读 {paper.atlas?.编号 ? "#"+paper.atlas.编号:""}</button>}
            {link(r.link) && <a href={r.link} target="_blank" rel="noopener noreferrer">在线原文 <ArrowUpRight/></a>}
          </div>
        </article>)}
      </div>
      {found.length>count && <button className="ga-ideas-more" onClick={()=>setCount(count+24)}>加载更多</button>}
    </>}
  </section>;
}

export default function AtlasIdeas(props: Props) {
  const papers = props.ws.papers;
  return props.mode==="ideas"
    ? <Ideas key={props.libraryId} {...props} papers={papers}/>
    : <Index key={props.libraryId} {...props} papers={papers}/>;
}

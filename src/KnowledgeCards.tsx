import CoveragePanel from "./CoveragePanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Columns2, Download, FileText, RefreshCw, Search, X } from "lucide-react";
import type { Jump, Workspace } from "./model";
import "./knowledgeCards.css";

const fields = {
  problem:"研究问题", motivation:"研究动机", method:"技术方法", mechanism:"核心机制",
  environment:"研究环境", results:"实验结果", limitations:"局限性", opportunity:"研究机会",
};
const sources:Record<string,string> = {
  analysis:"AI 精读", overview:"论文概览", guide:"第三方导读", abstract:"摘要",
  value:"价值初筛", classify:"快速分类",
};
type Field = {text:string;source:string;section:string;locator:string;page?:number};
type Card = {
  id:string; hash:string; paperId:string; libraryId:string; browserId:string;
  title:string; year:string; authors:string; category:string; categorySuggested:boolean;
  tags:string[]; suggestedTags:string[]; sources:string[]; fields:Record<string,Field>;
};
type Page<T> = {items:T[]; next:number|null; total:number; generatedAt:number};
type Props = {
  ws:Workspace; libraryId:string; overrides?:Record<string,string>; initialHash?:string;
  pdf:(id:string,target:Jump)=>void; open:(id:string,hash:string)=>void;
};

async function query<T>(action:string,params:URLSearchParams,signal:AbortSignal):Promise<T> {
  const unavailable = "请检查研读台本机服务是否已启动。";
  const response = await fetch("/api/knowledge/query/"+action+"?"+params,{
    headers:{"X-Research-Workspace":"knowledge"},cache:"no-store",redirect:"error",
    signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),
  }).catch(()=>{ throw Error(unavailable); });
  if (!response.headers.get("content-type")?.includes("application/json")) throw Error(unavailable);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || unavailable);
  return data;
}

// Never combine two generations of an index during pagination.
async function listFromIndex<T extends {hash:string;libraryId:string}>(
  action:"cards"|"evidence", library:string, signal:AbortSignal, hash?:string,
) {
  const items:T[] = [];
  let offset=0, generatedAt=0;
  for (;;) {
    const params = new URLSearchParams({library,limit:"200",offset:String(offset)});
    if (hash) params.set("hash",hash);
    const page = await query<Page<T>>(action,params,signal);
    if (offset && generatedAt!==page.generatedAt) throw Error("读取期间索引已更新，请刷新知识卡。");
    generatedAt=page.generatedAt;
    for (const item of page.items) {
      if (item.libraryId===library && (!hash || hash===item.hash)) items.push(item);
    }
    if (page.next===null) return {items,generatedAt};
    if (!(page.next>offset)) throw Error("知识卡分页异常，请更新索引。");
    offset=page.next;
  }
}

async function listCards(library:string,signal:AbortSignal) {
  const {items,generatedAt}=await listFromIndex<Card>("cards",library,signal);
  return {cards:new Map(items.map(item=>[item.hash,item])),generatedAt};
}

function rowsFor(ws:Workspace, cards:Map<string,Card>, overrides?:Record<string,string>) {
  return ws.papers.flatMap(p=>p.files.map(hash=>{
    const card=cards.get(hash);
    const category=overrides?.[p.id] || card?.category || p.category || "未分类";
    const title=p.title || card?.title || ws.files[hash]?.name || "未命名文献";
    const tags=card?.tags ?? p.tags;
    const suggestedTags=card?.suggestedTags ?? [];
    const authors=card?.authors || p.authors, year=card?.year || p.year;
    const values=card?.fields ?? {};
    const present=Object.keys(fields).filter(k=>values[k]?.text).length;
    return {
      hash,title,category,tags,authors,year,suggestedTags,present,fields:values,
      indexed:!!card,id:card?.id,localId:p.id,sources:card?.sources ?? [],
      categorySuggested:!overrides?.[p.id] && card?.categorySuggested,
      search:[title,category,authors,year,...tags,...suggestedTags,...Object.values(values).map(v=>v.text)]
        .join("\n").toLowerCase(),
    };
  }));
}
type Row = ReturnType<typeof rowsFor>[number];
const names = Object.entries(fields);

function sourceLine(entry:Omit<Field,"page">) {
  const link=/^https:\/\/www\.xiaohongshu\.com\/explore\/[0-9a-f]{24}$/i.test(entry.locator);
  return <small>{sources[entry.source] || entry.source}
    {entry.section && " · "+entry.section}
    {link ? <> · <a href={entry.locator} target="_blank" rel="noreferrer">查看导读</a></> :
      entry.locator && entry.locator!==entry.section && <span title={entry.locator}> · {entry.locator.split(/[\\/]/).pop()}</span>}
  </small>;
}

const kinds = {method:"方法",experiment:"实验",claim:"研究结论",limitation:"局限性",opportunity:"研究机会"};
const checks = {matched:"短引唯一匹配",page:"仅有页码",unverified:"未匹配"};
const dimensions = {
  method:"方法",model:"模型",training:"训练",dataset:"数据集",benchmark:"评测基准",metric:"指标",
  result:"结果",baseline:"基线",conditions:"实验条件",intervention:"干预",ablation:"消融",
  cost:"成本",reproducibility:"复现条件",assumption:"前提假设",failure:"失败模式",
};
type Evidence = Omit<Field,"page"> & {
  key:string; libraryId:string; hash:string; kind:keyof typeof kinds;
  quote:string; page:number|null; verification:keyof typeof checks;
} & Partial<Record<keyof typeof dimensions,string>>;

type Selected = Pick<Props,"ws"|"pdf"|"libraryId"> & {row:Row; generatedAt:number};
function EvidencePanel({row,libraryId,generatedAt,ws,pdf}:Selected) {
  const [records,setRecords]=useState<Evidence[]>();
  const [error,setError]=useState("");
  const [kind,setKind]=useState("");
  const [check,setCheck]=useState("");
  const [q,setQuery]=useState("");
  const hash=row.hash;
  useEffect(()=>{
    const controller=new AbortController();
    void listFromIndex<Evidence>("evidence",libraryId,controller.signal,hash).then(data=>{
      if (data.generatedAt!==generatedAt) throw Error("索引已更新，请刷新知识卡后再查看证据。");
      if (!controller.signal.aborted) setRecords(data.items);
    }).catch(e=>{if (!controller.signal.aborted) setError(e.message)});
    return ()=>controller.abort();
  },[libraryId,hash,generatedAt]);
  if (!records) return <p role="status">{error || "正在读取本版本的证据…"}</p>;
  if (!records.length) return <p>本版本暂无可提取的证据，请回查原文。</p>;
  const keys=Object.keys(dimensions) as (keyof typeof dimensions)[];
  const words=q.trim().toLowerCase().split(/\s+/);
  const shown=records.filter(r=>{
    if ((kind && r.kind!==kind) || (check && r.verification!==check)) return false;
    const content=[r.text,r.quote,r.section,sources[r.source],...keys.map(k=>r[k])].join("\n").toLowerCase();
    return words.every(word=>content.includes(word));
  });
  const pages=ws.files[hash]?.pages;
  return <section className="kc-evidence" aria-label="方法、实验与证据">
    <p>仅按现有材料提取。短引唯一匹配只说明能在指定页定位文字，结论仍需核对。</p>
    <div className="kc-evidence-tools">
      <select aria-label="证据类型" value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="">全部类型</option>
        {Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <select aria-label="匹配状态" value={check} onChange={e=>setCheck(e.target.value)}>
        <option value="">全部状态</option>
        {Object.entries(checks).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <input type="search" aria-label="搜索本版证据" placeholder="方法、基准、摘录…" value={q}
        onChange={e=>setQuery(e.target.value)}/>
      <small>{shown.length} / {records.length} 条</small>
    </div>
    {!shown.length && <p>没有符合条件的证据。</p>}
    {shown.map(r=>{
      const page=r.page;
      const matched=r.verification==="matched";
      const columns=keys.filter(k=>r[k]);
      return <section className="kc-field" key={r.key}>
        <div>
          <h3>{kinds[r.kind]}</h3>
          <span className="kc-check">{checks[r.verification]}</span>
          {page!==null && (page>=1 && page<=pages ?
            <button onClick={()=>pdf(row.localId,{hash,page,...(matched && r.quote ? {quote:r.quote} : {})})}>
              回查第 {page} 页</button>
            : <small>第 {page} 页不可用</small>)}
        </div>
        {sourceLine(r)}
        {columns.length>0 && <dl>{columns.map(k=><div key={k}>
          <dt>{dimensions[k]}</dt><dd>{r[k]}</dd>
        </div>)}</dl>}
        {!columns.some(k=>r[k]===r.text) && <p>{r.text}</p>}
        {r.quote && <blockquote><small>{matched ? "定位短引" : "待核对短引"}</small> {r.quote}</blockquote>}
      </section>;
    })}
  </section>;
}

type Related = Pick<Card,"hash"|"libraryId"|"id"> & {score:number;reasons:string[]};
type RelatedProps = {rows:Row[];visit:(hash:string)=>void};
function Similar({row,libraryId,generatedAt,rows,visit}:Pick<Selected,"row"|"libraryId"|"generatedAt"> & RelatedProps) {
  const [links,setLinks]=useState<Related[]>();
  const [error,setError]=useState("");
  const hash=row.hash;
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({library:libraryId,hash,offset:"0",limit:"200"});
    void query<Page<Related>>("related",params,controller.signal).then(data=>{
      if (data.generatedAt!==generatedAt) throw Error("索引已更新，请刷新知识卡。");
      if (!controller.signal.aborted) setLinks(data.items);
    }).catch(e=>{if (!controller.signal.aborted) setError(e.message)});
    return ()=>controller.abort();
  },[libraryId,hash,generatedAt]);
  if (!links) return <p role="status">{error || "正在查找相似论文…"}</p>;
  const scope=new Map(rows.filter(r=>r.indexed && r.id!==row.id).map(r=>[r.hash,r]));
  const visible=links.filter(l=>l.libraryId===libraryId && scope.has(l.hash));
  return <section className="kc-related" aria-label="相似论文">
    <p>从库内最多 50 条相似线索中展示当前专题可见的论文。分值仅供选读，引用关系需另行核对。</p>
    {!visible.length && <p>当前范围暂无相似论文。</p>}
    {visible.map(link=><button key={link.hash} onClick={()=>visit(link.hash)}>
      <strong>{scope.get(link.hash)!.title}</strong>
      <span>相似分 {link.score} · {link.reasons.join("、")}</span>
    </button>)}
  </section>;
}

type Matrix = {generatedAt:number;markdown:string;
  items:(Card & {evidence:Evidence[];counts:Record<string,number>})[]};
function exportMatrix(markdown:string) {
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([markdown],{type:"text/markdown;charset=utf-8"}));
  link.download="Atlas-知识卡对比.md";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}

function CompareCards({libraryId,generatedAt,ws,pdf,rows,close}:Omit<Selected,"row"> & {rows:Row[];close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [matrix,setMatrix]=useState<Matrix>();
  const [error,setError]=useState("");
  const hashes=rows.map(r=>r.hash).join(",");
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    const controller=new AbortController();
    const params=new URLSearchParams({library:libraryId,hashes});
    void query<Matrix>("compare",params,controller.signal).then(data=>{
      if (data.generatedAt!==generatedAt || data.items.map(r=>r.hash).join(",")!==hashes ||
          data.items.some(r=>r.libraryId!==libraryId || r.evidence.some(e=>e.hash!==r.hash || e.libraryId!==libraryId)))
        throw Error("对比范围与当前索引不一致，请刷新知识卡。");
      if (!controller.signal.aborted) setMatrix(data);
    }).catch(e=>{if (!controller.signal.aborted) setError(e.message)});
    return ()=>{controller.abort();element.close()};
  },[libraryId,generatedAt,hashes]);
  return <dialog className="ga-compare kc-matrix" ref={dialog} onCancel={close} aria-label="知识卡对比">
    <header>
      <div><h2>知识卡对比 · {rows.length} 版</h2><p>请先核对实验条件和基线。短引匹配仅用于定位原文。</p></div>
      <button onClick={close} aria-label="关闭知识卡对比"><X/></button>
    </header>
    {matrix ? <div className="ga-table" tabIndex={0}>
      <table>
        <thead><tr><th>比较维度</th>{rows.map(row=><th key={row.hash}>
          <strong>{row.title}</strong>
          <button title={row.hash} disabled={!ws.files[row.hash]} onClick={()=>pdf(row.localId,{hash:row.hash,page:1})}>
            <FileText/> {row.year} · {row.hash.slice(0,10)}</button>
        </th>)}</tr></thead>
        <tbody>
          {names.map(([key,label])=><tr key={key}><th>{label}</th>{matrix.items.map(card=>{
            const f=card.fields[key];
            return <td key={card.hash}>{f?.text ? <>{f.text}{sourceLine(f)}</> : "—"}</td>;
          })}</tr>)}
          {Object.entries(kinds).map(([kind,label])=><tr key={kind}><th>{label}证据</th>
            {matrix.items.map((card,i)=>{
              const evidence=card.evidence.filter(e=>e.kind===kind);
              return <td key={card.hash}>
                <small>共 {card.counts[kind] || 0} 条{evidence.length>0 && " · 选摘 "+evidence.length+" 条"}</small>
                {evidence.map(e=><div key={e.key}>
                  {e.text}
                  {sourceLine(e)}
                  <span className="kc-check">{checks[e.verification]}</span>
                  {e.page!==null && e.page>=1 && e.page<=ws.files[card.hash]?.pages &&
                    <button onClick={()=>pdf(rows[i].localId,{hash:card.hash,page:e.page!,
                      ...(e.verification==="matched" && e.quote ? {quote:e.quote} : {})})}>回查第 {e.page} 页</button>}
                </div>)}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div> : <p role="status">{error || "正在生成对比矩阵…"}</p>}
    <footer>
      <button disabled={!matrix?.markdown} onClick={()=>matrix && exportMatrix(matrix.markdown)}><Download/>导出 Markdown</button>
      <button className="primary" onClick={close}>继续浏览</button>
    </footer>
  </dialog>;
}

function CardDetail({row,ws,pdf,open,back,libraryId,generatedAt,rows,visit}:Selected & Pick<Props,"open"> & RelatedProps & {back:()=>void}) {
  const [tab,setTab]=useState("summary");
  const file=ws.files[row.hash];
  return <article className="kc-detail">
    <div className="kc-heading">
      <button className="kc-back" onClick={back}><ArrowLeft/>返回知识卡列表</button>
      <span>{row.category}{row.categorySuggested && " · 待审"}</span>
      <small>{row.indexed ? row.present+" / "+names.length+" 项有摘录" : "尚未收录"}</small>
    </div>
    <h2>{row.title}</h2>
    <p>{[row.authors,row.year].filter(Boolean).join(" · ")}</p>
    <div className="kc-meta">
      {row.tags.map(t=><span key={t}>{t}</span>)}
      {row.suggestedTags.map(t=><span key={t} title="分类建议尚未审核">待审 · {t}</span>)}
    </div>
    <div className="kc-tools">
      <button className="primary" disabled={!file} onClick={()=>pdf(row.localId,{hash:row.hash,page:1})}>
        <FileText/>查看 PDF</button>
      <button onClick={()=>open(row.localId,row.hash)}><BookOpen/>文献详情</button>
      <small title={row.hash}>{file?.name || "附件不可用"} · {row.hash.slice(0,10)}</small>
    </div>
    <div className="kc-note">
      {row.indexed ? <>
        <strong>来源 · {row.sources.map(k=>sources[k]||k).join("、") || "仅有题录"}</strong>
        <div>按当前版本已有材料整理，缺项仅表示未提取到对应内容。实验数据请回查原文。</div>
      </> : "该版本尚未进入知识库。请在设置与备份中同步当前库，更新全库索引后刷新知识卡。"}
    </div>
    {row.indexed && <div className="kc-tabs">
      <button aria-pressed={tab==="summary"} onClick={()=>setTab("summary")}>知识摘录</button>
      <button aria-pressed={tab==="evidence"} onClick={()=>setTab("evidence")}>方法、实验与证据</button>
      <button aria-pressed={tab==="related"} onClick={()=>setTab("related")}>相似线索</button>
    </div>}
    {row.indexed && tab==="related" && <Similar {...{row,libraryId,generatedAt,rows,visit}}/>}
    {row.indexed && tab==="evidence" && <EvidencePanel {...{row,libraryId,generatedAt,ws,pdf}}/>}
    {row.indexed && tab==="summary" && names.map(([key,label])=>{
      const entry=row.fields[key];
      return <section key={key} className="kc-field">
        <div><h3>{label}</h3>{entry?.text && sourceLine(entry)}
          {entry?.page && file && entry.page>0 && entry.page<=file.pages &&
            <button onClick={()=>pdf(row.localId,{hash:row.hash,page:entry.page!})}>回查第 {entry.page} 页</button>}
        </div>
        {entry?.text ? <p>{entry.text}</p> : <small>暂无对应摘录</small>}
      </section>;
    })}
  </article>;
}

const defaults={q:"",category:"",source:"",missing:""};
export default function KnowledgeCards({ws,libraryId,overrides,initialHash,pdf,open}:Props) {
  const [load,reload]=useState(0);
  const [data,setData]=useState<Awaited<ReturnType<typeof listCards>>>();
  const [error,setError]=useState("");
  const [filters,setFilters]=useState(defaults);
  const [hash,select]=useState(initialHash);
  const [expanded,expand]=useState(false);
  const [limit,setLimit]=useState(60);
  const [checked,mark]=useState<string[]>([]);
  const [comparing,compare]=useState(false);
  useEffect(()=>{
    const stop=new AbortController();
    setError(""); setData(undefined);
    void listCards(libraryId,stop.signal).then(value=>{
      if (!stop.signal.aborted) setData(value);
    }).catch(e=>{if (!stop.signal.aborted) setError(e.message)});
    return ()=>stop.abort();
  },[libraryId,load]);
  const rows = useMemo(()=>data ? rowsFor(ws,data.cards,overrides) : [],[ws,data,overrides]);
  const categories = useMemo(()=>[...new Set(rows.map(r=>r.category))].sort(),[rows]);
  const filtered = useMemo(()=>{
    const {q,category,source,missing}=filters;
    const words=q.trim().toLowerCase().split(/\s+/);
    return rows.filter(r=>(!category || r.category===category) &&
      (!source || (source==="none" ? !r.sources.length : r.sources.includes(source))) &&
      (!missing || (missing==="index" ? !r.indexed : missing==="any" ? r.present<names.length : !r.fields[missing]?.text)) &&
      words.every(w=>r.search.includes(w)));
  },[filters,rows]);
  const current=filtered.find(r=>r.hash===hash) ?? filtered[0];
  const selection=checked.flatMap(h=>rows.find(r=>r.indexed && r.hash===h) ?? []);
  function visit(h:string) {
    let index=filtered.findIndex(r=>r.hash===h);
    if (index<0) {setFilters(defaults);index=rows.findIndex(r=>r.hash===h)}
    setLimit(Math.max(limit,index+1)); select(h);expand(true);
  }
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    list.current?.querySelector("button[aria-pressed=true]")?.scrollIntoView({block:"nearest"});
  },[hash,expanded]);
  function change(patch:Partial<typeof defaults>) {
    setFilters({...filters,...patch}); select(undefined); setLimit(60); expand(false);
  }
  const refresh=<button onClick={()=>reload(load+1)} title="重新读取本机索引"><RefreshCw/>刷新知识卡</button>;
  if (!data) return <div className="ga-empty" role="status">{error ?
    <><p>{error}</p><p>请在「设置与备份 → Agent 知识库 → 全库索引」中更新索引。</p>{refresh}</> :
    <p>正在读取当前文献库的知识卡…</p>}</div>;
  return <div className="kc-desk" data-expanded={expanded && !!current}>
    <section className="kc-browser" aria-label="知识卡列表">
      <div className="kc-heading">
        <strong>知识卡 · {filtered.length} / {rows.length} 版</strong>{refresh}
      </div>
      <div className="kc-heading">
        <small>索引更新于 {new Date(data.generatedAt).toLocaleString()}</small>
        <CoveragePanel libraryId={libraryId} hashes={filtered.map(r=>r.hash)} pdf={(hash,page,quote)=>{
          const owner=ws.papers.find(p=>p.files.includes(hash));
          if (owner && page>0 && page<=ws.files[hash]?.pages) pdf(owner.id,{hash,page,...(quote ? {quote} : {})});
        }}/>
      </div>
      <label className="kc-search"><Search size={17}/><input type="search" aria-label="搜索知识卡"
        placeholder="搜论文、作者、标签或摘录" value={filters.q} onChange={e=>change({q:e.target.value})}/></label>
      <div className="kc-options">
        <select aria-label="知识卡方向" value={filters.category} onChange={e=>change({category:e.target.value})}>
          <option value="">全部方向</option>
          {categories.map(c=><option key={c}>{c}</option>)}
        </select>
        <select aria-label="知识卡来源" value={filters.source} onChange={e=>change({source:e.target.value})}>
          <option value="">全部来源</option><option value="none">无材料</option>
          {Object.entries(sources).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="知识卡缺项" value={filters.missing} onChange={e=>change({missing:e.target.value})}>
          <option value="">不限缺项</option><option value="any">有缺项</option><option value="index">未收录</option>
          {names.map(([key,label])=><option key={key} value={key}>缺{label}</option>)}
        </select>
      </div>
      <div className="kc-heading">
        <button disabled={selection.length<2} onClick={()=>compare(true)} title="勾选 2–8 个版本，可跨筛选保留">
          <Columns2/>对比知识卡 · {selection.length} / 8</button>
        {selection.length ? <button onClick={()=>mark([])}>清空勾选</button> : <small>勾选 2–8 版</small>}
      </div>
      <div className="kc-list" ref={list} key={JSON.stringify(filters)}>
        {filtered.slice(0,limit).map(row=><div className="kc-row" key={row.hash}>
          <input type="checkbox" aria-label={"对比 "+row.title+" "+row.hash.slice(0,8)}
            checked={checked.includes(row.hash)} disabled={!row.indexed || (selection.length>=8 && !checked.includes(row.hash))}
            onChange={e=>mark(e.target.checked ? [...checked,row.hash] : checked.filter(h=>h!==row.hash))}/>
          <button aria-pressed={row===current} onClick={()=>visit(row.hash)}>
          <strong>{row.title}</strong>
          <span>{row.category} · {row.indexed ? row.present+" / "+names.length+" 项" : "未收录"} · {row.hash.slice(0,8)}</span>
        </button></div>)}
        {filtered.length>limit && <button onClick={()=>setLimit(limit+60)}>显示更多</button>}
        {!filtered.length && <div className="ga-empty">
          {rows.length ? <><p>没有符合筛选条件的版本。</p><button onClick={()=>change(defaults)}>清空筛选</button></> :
            <p>当前范围暂无附件。</p>}
        </div>}
      </div>
    </section>
    {comparing && selection.length>=2 && <CompareCards key={selection.map(r=>r.hash).join(",")}
      {...{libraryId,ws,pdf}} rows={selection} generatedAt={data.generatedAt} close={()=>compare(false)}/>}
    {current && <CardDetail rows={rows} visit={visit} key={current.hash} row={current} generatedAt={data.generatedAt} {...{libraryId,ws,pdf,open}} back={()=>expand(false)}/>}
  </div>;
}

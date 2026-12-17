import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, FolderPlus, NotebookText, PencilLine, Sparkles, ArrowLeft, Bookmark, BookOpen, Boxes, Brain, ChartNoAxesColumn, CheckCircle,
  ChevronDown, Columns2, Compass, CornerDownRight, Database, Download, Focus, Globe,
  Import, Layers, LayoutGrid, LibraryBig, Lightbulb, ListFilter, Monitor, MoreHorizontal,
  Network, PanelLeft, Plus, Search, ShieldCheck, Shuffle, SlidersHorizontal, Smartphone,
  Tags, Users, Wrench, X } from "lucide-react";
import type { Workspace, Paper, Jump, Change } from "./model";
import { listWorkspaces } from "./storage";
import { getSummaryPreview } from "./summaryPreview";
import { metadata, unique, shortName, category, searchText, guideOrder, exportAtlas, restoreAtlasNotes } from "./atlasView";
import { readAtlasPaths } from "./atlas";
import AtlasPaper from "./AtlasPaper";
import AtlasReports from "./AtlasReports";
import AtlasSpaceEditor from "./AtlasSpaceEditor";
import AtlasSpaceSplit from "./AtlasSpaceSplit";
import { atlasView, previousSpace, rememberSpace, type AtlasSpace } from "./atlasSpaces";
import AtlasGraph from "./AtlasGraph";
import AtlasIdeas from "./AtlasIdeas";
import AtlasCompare from "./AtlasCompare";
import OrganizePapers from "./OrganizePapers";
import AnalysisTasks from "./AnalysisTasks";
import LabelReview, {pendingLabels} from "./LabelReview";
import "./atlas-desk.css";

interface Props {
  initialReport?:string;
  ws: Workspace; libraryId: string; change: Change;
  analyzeSelection:(ids:string[])=>void;
  assist:(ids:string[], question?:string, context?:string)=>void;
  notify:(s:string)=>void; pdf:(id:string,target?:Jump)=>void;
  addPdf:()=>void; onImport:()=>void; inbox:()=>void;
  busy:boolean; switchLibrary:(id:string)=>void;
}
const modes = [
  ["library","文献探索", LibraryBig], ["map","主题图谱",Network],
  ["ideas","选题灵感",Lightbulb], ["reports","专题研究", NotebookText], ["index","扩展索引",Compass],
] as const;
type Mode = typeof modes[number][0];
const icons=[Users,Focus,Brain,Network,Wrench,CheckCircle,Database,Layers,Boxes,Shuffle,ChartNoAxesColumn,ShieldCheck];
const colors=["#ce507b","#4773dc","#8c61cb","#24858a","#3860d9","#118167","#b66214","#7954d6","#207da9","#9d559e","#307d9a","#c8584d"];
const defaults={q:"",cat:"",env:"",tag:"",year:"",type:"",depth:"",resource:"",only:"",related:"",sub:""};
type Filters=typeof defaults;
const sorts=["导读顺序","最近添加","最新优先","最早优先","手册编号","名称 A-Z"];
const resources=["有原文精读","有 PDF 直读","有双模型复核","有代码","有配套资源","有本地 PDF"];
const scope=["我的收藏","有笔记","待整理","已入库","新增文献"];
const rank=(p:Paper)=>{
  if(!p.atlas) return -1;
  const idx=guideOrder.indexOf(Number(p.atlas.编号));
  return idx<0?100:idx;
};
const date=(p:Paper)=>p.atlas?.日期||p.year||"";
const code=(p:Paper)=>Number(p.atlas?.编号||999999);
function matchesResource(p:Paper, name:string) {
  if(!name) return true;
  const text=Object.values(p.readings??{}).map(r=>r.analysis);
  switch(name){
    case "有原文精读":return text.some(t=>t.trim());
    case "有 PDF 直读":return text.some(t=>t.includes("原始 PDF 直读"));
    case "有双模型复核":return text.some(t=>t.includes("双模型复核"));
    case "有代码":return !!p.atlas?.仓库线索;
    case "有配套资源":return !!p.atlas?.配套资源;
    default:return !!p.files.length;
  }
}
const onError=(e:unknown)=>e instanceof Error ? e.message : "保存失败，请检查本机存储。";

export default function AtlasDesk(props:Props) {
  return <AtlasWorkspace key={props.libraryId} {...props}/>;
}

function AtlasWorkspace({ws:source,libraryId,change,notify,pdf,addPdf,busy,onImport,inbox,switchLibrary,assist,analyzeSelection,initialReport}:Props) {
  const [scopeId, setScopeId] = useState(()=>initialReport ? "" : previousSpace(libraryId));
  const spaces = source.atlasSpaces ?? [];
  const space = spaces.find(s=>s.id===scopeId);
  const ws = useMemo(()=>atlasView(source,space),[source,space]);
  const [editor, setEditor] = useState<{space?:AtlasSpace; focusId?:string; ids:string[]; initialCategories?:Record<string,string>}>();
  const [checked, setChecked] = useState<string[]>([]);
  const grid = useRef<HTMLDivElement>(null);
  const [mode,setMode]=useState<Mode>(initialReport ? "reports":"library");
  const [f,set]=useState<Filters>(defaults);
  const [sort,setSort]=useState(sorts[0]);
  const [selected,select]=useState("");
  const [advanced,expand]=useState(false);
  const [topics,showTopics]=useState(false);
  const [reading,showReading]=useState(false);
  const [compareOpen,showCompare]=useState(false);
  const [editing,edit]=useState<string>();
  const [analysis,analyze]=useState<{id:string;hash:string}>();
  const [review,setReview]=useState<string[]>();
  const [libraries,updateLibraries]=useState<Awaited<ReturnType<typeof listWorkspaces>>>([]);
  const search=useRef<HTMLInputElement>(null), list=useRef<HTMLDivElement>(null);
  const backup=useRef<HTMLInputElement>(null), paths=useRef<HTMLInputElement>(null);
  const menu=useRef<HTMLDetailsElement>(null);
  const seen=useRef(source.papers.map(p=>p.id));
  const compared=ws.atlasCompare??[];
  const byId=useMemo(()=>new Map(ws.papers.map(p=>[p.id,p])),[ws.papers]);
  const known=useMemo(()=>{
    const codes=new Map<string,string>();
    for (const p of ws.papers) {
      const c=p.atlas?.主题与关联类?.[0];
      if (c && p.atlas?.主类) codes.set(c,p.atlas.主类);
    }
    const keys=new Map([...codes].map(([k,v])=>[v,k.charCodeAt(0)-65]));
    const rows=ws.papers.map(p=>({p,cat:category(p),info:metadata(p,ws.reading[p.id]?.hash)}));
    const categories=unique(rows.map(r=>r.cat)).sort((a,b)=>(keys.get(a)??99)-(keys.get(b)??99));
    const envs=unique(rows.flatMap(r=>r.info.env));
    return {codes,keys,rows,categories,envs};
  },[ws.papers]);
  const notes=useMemo(()=>new Set(ws.notes.filter(n=>n.paperId && byId.has(n.paperId) && n.kind!=="bookmark").map(n=>n.paperId)),[ws.notes,byId]);
  const shown=useMemo(()=>{
    const words=f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return known.rows.filter(({p,cat,info})=>{
      if (f.cat && f.cat!==cat || f.env && !info.env.includes(f.env) || f.tag && !p.tags.includes(f.tag) ||
        f.sub && !info.sub.includes(f.sub) || f.year && f.year!==p.year || f.type && f.type!==p.atlas?.发表类别 ||
        f.depth && f.depth!==p.atlas?.核读范围 || !matchesResource(p,f.resource)) return false;
      if(f.only && ![p.favorite,notes.has(p.id),p.inbox,!p.inbox,!p.atlas][scope.indexOf(f.only)])return false;
      if(f.related && !info.related.includes(f.related) && !p.tags.includes(f.related) &&
        ![...(p.atlas?.主题与关联类||"").slice(1)].some(k=>known.codes.get(k)===f.related))return false;
      if(!words.length)return true;
      const content=searchText(p,ws);
      return words.every(w=>/^#\d+$/.test(w)?code(p)===Number(w.slice(1)):content.includes(w));
    }).sort(({p:a},{p:b})=>{
      if (sort===sorts[1])return b.added-a.added;
      if (sort===sorts[2])return date(b).localeCompare(date(a));
      if (sort===sorts[3])return date(a).localeCompare(date(b));
      if (sort===sorts[4])return code(a)-code(b);
      if (sort===sorts[5])return shortName(a).localeCompare(shortName(b));
      return rank(a)-rank(b) || (!a.atlas && !b.atlas ? b.added-a.added : date(b).localeCompare(date(a)));
    });
  },[known,f,ws,sort,notes]);
  const picked=checked.filter(id=>byId.has(id));
  const pickedSet=new Set(picked);
  const results=shown.map(r=>r.p.id);
  const allChecked=results.length>0 && results.every(id=>pickedSet.has(id));
  const hasFilters=Object.values(f).some(Boolean);
  const hasResults=mode==="library";
  const targets=hasResults ? (picked.length ? picked : results) : ws.papers.map(p=>p.id);
  const targetName=hasResults && picked.length ? "已选" : hasResults && hasFilters ? "筛选" : space ? "专题" : "全库";
  function mark(ids:string[],value:boolean) {
    const next=new Set(picked);
    for(const id of ids) if(value)next.add(id); else next.delete(id);
    setChecked([...next]);
  }
  function switchSpace(id:string) {
    setScopeId(id); rememberSpace(libraryId,id); reset(); setChecked([]);
    expand(false); showCompare(false);
  }
  useEffect(()=>{
    const enter=(event:Event)=>{
      const detail=(event as CustomEvent<{libraryId:string;id:string}>).detail;
      if(detail?.libraryId===libraryId) switchSpace(detail.id);
    };
    window.addEventListener("atlas-space-saved",enter);
    return ()=>window.removeEventListener("atlas-space-saved",enter);
  },[libraryId]);
  function newSpace() {
    const ids=hasResults && (picked.length || hasFilters) ? targets : [];
    setEditor({ids,initialCategories:space?.categories});
  }
  const pos=Math.max(0,shown.findIndex(({p})=>p.id===selected));
  const item=shown[pos]?.p;
  const starred=ws.papers.filter(p=>p.favorite);
  const pending=ws.papers.filter(p=>p.inbox);
  const choices=known.rows.filter(r=>!f.cat || f.cat===r.cat);
  const reset=(patch:Partial<Filters>={})=>{
    set({...defaults,...patch});select("");showTopics(false);showReading(false);setMode("library");
  };
  function filter(patch:Partial<Filters>) {
    set(o=>({...o,...patch}));select("");showTopics(false);showReading(false);
  }
  function open(id:string) {
    if(!byId.has(id)) {
      if(!source.papers.some(p=>p.id===id)) return;
      switchSpace("");
    }
    reset();select(id);showReading(true);
  }
  function step(n:number) {
    const p=shown[pos+n]?.p;
    if(p)select(p.id);
  }
  function toggleStar(id:string) {
    void change(d=>{const p=d.papers.find(p=>p.id===id);if(p)p.favorite=!p.favorite;}).catch(e=>notify(onError(e)));
  }
  function compare(ids:string[],display=false) {
    const values=unique(ids).filter(id=>byId.has(id));
    if(values.length>4 && !display){notify("最多同时对比 4 篇论文。");showCompare(true);return}
    if(values.length>4)notify("对比表最多展示 4 篇，已选择前 4 篇。");
    void change(d=>{
      if (space) {
        const current=d.atlasSpaces?.find(s=>s.id===space.id);
        if(!current) throw Error("专题已删除，请重新选择。");
        current.compare=values.filter(id=>current.paperIds.includes(id)).slice(0,4);
      } else d.atlasCompare=values.slice(0,4);
    }).then(()=>{
      if(display)showCompare(true);
    }).catch(e=>notify(onError(e)));
  }
  function toggleCompare(id:string) {
    compare(compared.includes(id)?compared.filter(k=>k!==id):[...compared,id]);
  }
  useEffect(()=>{
    const load=()=>void listWorkspaces().then(updateLibraries).catch(e=>notify(onError(e)));
    load();window.addEventListener("focus",load);
    return ()=>window.removeEventListener("focus",load);
  },[libraryId,notify]);
  useEffect(()=>{
    const first=source.papers[0];
    if(first && !seen.current.includes(first.id) && !first.atlas) {
      if(space) {
        const incoming=source.papers.filter(p=>!seen.current.includes(p.id)).map(p=>p.id);
        setEditor({space,ids:incoming});
      } else open(first.id);
    }
    seen.current=source.papers.map(p=>p.id);
  },[source.papers]);
  useEffect(()=>{
    const el=list.current;
    if (!el || mode!=="library")return;
    if(!selected)el.scrollTop=0;
    else el.querySelector(".ga-card[data-selected=true]")?.scrollIntoView({block:"nearest"});
  },[selected,mode,f,sort,reading]);
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        document.querySelector("dialog[open], .overlay") || (event.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable]"))return;
      if(event.key==="Escape"){showTopics(false);showReading(false);if(menu.current)menu.current.open=false;}
      if(mode!=="library")return;
      if(event.key==="/"){event.preventDefault();showReading(false);requestAnimationFrame(()=>search.current?.focus());}
      if(event.key.toLowerCase()==="j")step(1);
      if(event.key.toLowerCase()==="k")step(-1);
    };
    function dismiss(e:Event){if(menu.current && !menu.current.contains(e.target as Node))menu.current.open=false;}
    window.addEventListener("keydown",key);
    window.addEventListener("pointerdown",dismiss);
    return ()=>{window.removeEventListener("keydown",key);window.removeEventListener("pointerdown",dismiss);};
  });
  const field=(key:keyof Filters,title:string,values:string[])=>(
    <select key={key} aria-label={title} value={f[key]} onChange={e=>filter({[key]:e.target.value})}>
      <option value="">{title}</option>
      {unique(values).map(v=><option value={v} key={v}>{v}</option>)}
    </select>
  );
  const active=Object.entries(f).filter(([k,v])=>v && k!=="q" && k!=="cat");
  const archive=async(file:File,topicsOnly:boolean)=>{
    try {
      if(!topicsOnly)return notify(await restoreAtlasNotes(file,change));
      const entries=readAtlasPaths(await file.text());
      if(!entries.length)throw Error("未找到专题，请选择原版 assets/content.js。");
      await change(d=>{if(d.atlas)d.atlas.paths=entries});
      notify("已载入 "+entries.length+" 条专题路径。");
    } catch(e){notify(onError(e))}
  };
  const navMode=(m:Mode)=>{setMode(m);showTopics(false);showReading(false)};
  const selection=compared.flatMap(id=>byId.get(id)??[]);
  return <main className="ga-desk" aria-label="Atlas">
    <div className="ga-head">
      <nav aria-label="Atlas 功能">{modes.map(([key,title,Icon])=>
        <button key={key} aria-current={key===mode?"page":undefined} onClick={()=>navMode(key)}><Icon/>{title}</button>)}</nav>
      <div className="ga-actions">
        <label className="ga-switcher" title="切换文献库">
          <Database/><select aria-label="Atlas 当前文献库" value={libraryId} disabled={busy}
            onChange={e=>switchLibrary(e.target.value)}>
            {libraries.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
          </select><ChevronDown/>
        </label>
        <button aria-pressed={mode==="library" && f.only===scope[0]} onClick={()=>reset({only:f.only===scope[0] && mode==="library"?"":scope[0]})}
          title="我的收藏" aria-label="Atlas 我的收藏"><Bookmark/><span>收藏</span><b>{starred.length}</b></button>
        <button title="文献对比" aria-label="文献对比" onClick={()=>showCompare(true)}><Columns2/><span>文献对比</span><b>{compared.length}</b></button>
        <button className="primary" onClick={addPdf} disabled={busy} aria-label="添加论文" title="向当前库添加 PDF，立即在 Atlas 查看">
          <Plus/><span>添加论文</span></button>
        <details ref={menu} className="ga-menu"><summary title="更多操作" aria-label="Atlas 更多操作"><MoreHorizontal size={19}/></summary>
          <div onClick={()=>{if(menu.current)menu.current.open=false}}>
            {space && item && mode==="library" && <button onClick={()=>edit(item.id)}>编辑此文的全库分类与标签</button>}
            <button onClick={inbox}>收集箱 · {pending.length} 篇待整理</button>
            <button disabled={!targets.length} onClick={()=>setReview(targets)}>审核{targetName}分类建议（全库）</button>
            <button onClick={()=>exportAtlas(targets.flatMap(id=>byId.get(id)??[]),ws)} disabled={!targets.length}><Download/>导出{targetName}文献 Markdown</button>
            <button onClick={onImport}><Import/>迁移原版 GUI Atlas 目录</button>
            <button disabled={!ws.atlas} onClick={()=>backup.current?.click()}>合并原版收藏和笔记 JSON</button>
            {ws.atlas && <button onClick={()=>paths.current?.click()}>载入原版专题 content.js</button>}
          </div>
        </details>
        <input hidden ref={backup} type="file" accept=".json" onChange={e=>{const file=e.target.files?.[0];if(file)void archive(file,false);e.target.value=""}}/>
        <input hidden ref={paths} type="file" accept=".js" onChange={e=>{const file=e.target.files?.[0];if(file)void archive(file,true);e.target.value=""}}/>
      </div>
    </div>
    <div className="ga-scope">
      <div className="ga-scope-start">
        <label className="ga-scope-picker" title={space?.name || "全库 Atlas"}>
          <FolderOpen/><select aria-label="切换 Atlas 专题" value={space?.id??""}
            onChange={e=>{switchSpace(e.target.value); setMode(mode)}}>
            <option value="">全库 Atlas · {source.papers.length}</option>
            {spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.paperIds.length}</option>)}
          </select><ChevronDown/>
        </label>
        {space && <button title="编辑专题与方向" aria-label="编辑专题" onClick={()=>setEditor({space,ids:[]})}>
          <PencilLine/><span>编辑专题</span></button>}
        <button title="从筛选或已选文献新建专题" aria-label="新建专题" onClick={newSpace}>
          <FolderPlus/>新建专题</button>
      </div>
      <div className="ga-bulk">
        {hasResults && picked.length>0 && <>
          <button className="ga-bulk-clear" onClick={()=>setChecked([])} title="清空勾选" aria-label="清空勾选">
            已选 {picked.length} <X/></button>
          {spaces.length>0 && <select value="" aria-label="加入已有专题"
            onChange={e=>{const target=spaces.find(s=>s.id===e.target.value);if(target)setEditor({ids:picked,space:target})}}>
            <option value="">加入专题</option>
            {spaces.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select>}
          <button aria-label="对比已选文献" disabled={picked.length>4} title="最多同时对比 4 篇论文"
            onClick={()=>compare(picked,true)}><Columns2/>对比</button>
        </>}
        {hasResults?<button className="ga-bulk-ai" disabled={!picked.length} onClick={()=>analyzeSelection(picked)}
          title={picked.length?"在 AI 助手中核对已选文献并分析":"请先勾选文献，或全选当前筛选结果"}>
          <Sparkles/>AI 分析所选 · {picked.length}</button>:
          <button className="ga-bulk-ai" onClick={()=>navMode("library")}><Sparkles/>选择文献分析</button>}
      </div>
    </div>
    {mode==="reports" && <AtlasReports initialReport={initialReport} key={scopeId} {...{ws,libraryId,change,notify,open,assist}}/>}
    {mode==="map" && <AtlasGraph key={scopeId} papers={ws.papers} open={open} browse={(cat,tag)=>reset({cat,tag:tag||""})}/>}
    {(mode==="ideas" || mode==="index") && <AtlasIdeas key={mode+scopeId}
      {...{mode,libraryId,change,notify,open,onImport}} ws={mode==="index"?source:ws} scoped={!!space} compare={ids=>compare(ids,true)}/>}
    {mode==="library" && <div className="ga-library" ref={grid} data-reading={reading && !!item} data-topics={topics}>
      {topics && <button className="ga-scrim" aria-label="收起主题菜单" onClick={()=>showTopics(false)}/>}
      <aside className="ga-topics" aria-label="研究主题">
        <h3>研究主题<button className="ga-mobile" onClick={()=>showTopics(false)} aria-label="关闭主题"><X/></button></h3>
        <button aria-pressed={!f.cat && !f.only} onClick={()=>reset()}><LayoutGrid/>{space?"专题文献":"全部文献"}<small>{ws.papers.length}</small></button>
        {known.categories.map(cat=>{
          const k=known.keys.get(cat)??-1, Icon=icons[k]||Tags;
          return <button key={cat} title={cat} aria-pressed={f.cat===cat} onClick={()=>filter({cat:f.cat===cat?"":cat,sub:"",tag:""})}>
            <Icon color={colors[k]||"var(--accent)"}/><span>{cat}</span><small>{known.rows.filter(r=>r.cat===cat).length}</small></button>
        })}
        {known.envs.length>0 && <><h3>研究环境</h3>{known.envs.map(env=>{
          const Icon=env==="网页"?Globe:env==="桌面端"?Monitor:env==="移动端"?Smartphone:Layers;
          return <button key={env} aria-pressed={f.env===env} onClick={()=>filter({env:f.env===env?"":env})}>
            <Icon/>{env}<small>{known.rows.filter(r=>r.info.env.includes(env)).length}</small></button>
        })}</>}
        <h3>文献整理</h3>
        {[scope[4],scope[2],scope[1]].map((k,i)=><button key={k} aria-pressed={f.only===k} onClick={()=>reset({only:f.only===k?"":k})}>
          <ListFilter/>{k}<small>{[ws.papers.filter(p=>!p.atlas).length,pending.length,notes.size][i]}</small></button>)}
      </aside>
      <AtlasSpaceSplit side="topics" grid={grid}/>
      <section className="ga-middle" aria-label="Atlas 文献列表">
        <div className="ga-query">
          <button className="ga-mobile" aria-label="选择主题" onClick={()=>showTopics(true)}><PanelLeft/></button>
          <label><Search/><input type="search" aria-label="搜索 Atlas 文献" value={f.q} placeholder="搜索论文、作者、关键词…"
            onChange={e=>filter({q:e.target.value})}/>{!f.q && <kbd>/</kbd>}</label>
          <button aria-label="筛选条件" aria-expanded={advanced} onClick={()=>expand(!advanced)}><SlidersHorizontal/></button>
        </div>
        {advanced && <div className="ga-filters">
          {field("sub","细分方向",choices.flatMap(r=>r.info.sub))}
          {field("tag","标签",choices.flatMap(r=>r.p.tags).sort())}
          {field("year","年份",ws.papers.map(p=>p.year).sort().reverse())}
          {field("type","发表类别",ws.papers.map(p=>p.atlas?.发表类别||""))}
          {field("depth","核读范围",ws.papers.map(p=>p.atlas?.核读范围||""))}
          {field("resource","资源",resources)}{field("only","个人标记",scope)}
          {field("related","关联主题",known.categories)}{field("env","研究环境",known.envs)}
        </div>}
        <div className="ga-results-head">
          <label title="全选或取消当前筛选结果">
            <input type="checkbox" aria-label="全选筛选结果" checked={allChecked}
              ref={el=>{if(el)el.indeterminate=!allChecked && results.some(id=>pickedSet.has(id))}}
              disabled={!results.length} onChange={e=>mark(results,e.target.checked)}/><span>全选</span>
            <strong>{f.cat||f.only||(space?"专题文献":"全部文献")} <small>{shown.length}</small></strong>
          </label>
          <select aria-label="Atlas 排序" value={sort} onChange={e=>setSort(e.target.value)}>
            {sorts.map(s=><option key={s}>{s}</option>)}</select>
        </div>
        {(active.length>0 || f.q || f.cat) && <div className="ga-tags">
          {active.map(([k,v])=><button key={k} onClick={()=>filter({[k]:""})}>{v}<X size={13}/></button>)}
          <button onClick={()=>reset()}>重置</button>
        </div>}
        <div className="ga-list" tabIndex={0} ref={list}>
          {shown.map(({p,info,cat})=>{
            const color=colors[known.keys.get(cat)??-1]||"var(--accent)";
            return <div className="ga-card" key={p.id} data-selected={p.id===item?.id} data-checked={pickedSet.has(p.id)}>
              <input type="checkbox" aria-label={"勾选 "+shortName(p)} checked={pickedSet.has(p.id)}
                onChange={e=>mark([p.id],e.target.checked)}/>
              <button className="ga-entry" onClick={()=>{select(p.id);showReading(true)}} aria-label={"阅读 "+shortName(p)}>
                <strong>{shortName(p)}</strong>
                <span>{info.question || getSummaryPreview(p,ws).text.slice(0,155) || p.authors || "暂无摘要，可打开原文或添加研读稿。"}</span>
                <div><b style={{color}}>{space?.categories[p.id]||info.sub.join(" · ")||cat}</b> {p.year}
                  {p.inbox ? <em>待整理</em> : p.atlas?.发表类别 ? " · "+p.atlas.发表类别 : ""}
                  {Object.values(p.readings??{}).some(r=>r.analysis) && <em><BookOpen size={12}/>精读</em>}
                </div>
              </button>
              <button className="ga-star" title={p.favorite?"取消收藏":"收藏文献"} aria-label={(p.favorite?"取消收藏 ":"收藏 ")+shortName(p)}
                onClick={()=>toggleStar(p.id)} aria-pressed={p.favorite}><Bookmark fill={p.favorite?"currentColor":"none"}/></button>
            </div>
          })}
          {!shown.length && <div className="ga-empty">
            {space && !ws.papers.length ? <><p>此专题还没有文献。</p><button onClick={()=>setEditor({space,ids:[]})}>从全库添加</button></> :
              ws.papers.length ? <><p>没有符合条件的文献</p><button onClick={()=>reset()}>返回全部文献</button></> :
              <><p>当前库还没有论文。添加 PDF 后即可在 Atlas 浏览。</p>
                <button disabled={busy} onClick={addPdf}><Plus/>添加 PDF</button>
                <button onClick={onImport}>迁移原版资料</button></>}
          </div>}
        </div>
      </section>
      <AtlasSpaceSplit side="list" grid={grid}/>
      <div className="ga-right">
        {item ? <>
          <div className="ga-detail-actions">
            <button className="ga-back" onClick={()=>showReading(false)}><ArrowLeft/>返回列表</button>
            {item.inbox && <button onClick={inbox}><CornerDownRight/>待整理 · 去收集箱</button>}
            {pendingLabels(item) && <button onClick={()=>setReview([item.id])}>审核分类建议</button>}
          </div>
          <div className="ga-paper-wrap">
            <AtlasPaper key={item.id} paper={item} {...{ws,libraryId,change,notify,open,pdf,assist}}
              prev={pos>0?()=>step(-1):undefined} next={pos<shown.length-1?()=>step(1):undefined}
              favorite={()=>toggleStar(item.id)} compared={compared.includes(item.id)}
              toggleCompare={()=>toggleCompare(item.id)} organize={()=>space ? setEditor({space,ids:[],focusId:item.id}) : edit(item.id)} analyze={(hash)=>analyze({id:item.id,hash})}/>
          </div>
        </> : <div className="ga-empty"><LibraryBig size={30}/><p>{ws.papers.length?"调整筛选条件后选择文献":"从当前库开始，或切换到已有的 GUI Agent · Atlas 库。"}</p></div>}
      </div>
    </div>}
    {editor && <AtlasSpaceEditor {...editor} {...{libraryId,change,notify}} ws={source}
      onSaved={switchSpace} close={()=>setEditor(undefined)}/>}
    {compareOpen && <AtlasCompare papers={selection} ws={ws} close={()=>showCompare(false)} open={open} pdf={pdf} remove={toggleCompare}/>}
    {editing && <OrganizePapers ws={source} ids={[editing]} change={change} notify={notify} onClose={()=>edit(undefined)}/>}
    {analysis && <AnalysisTasks ws={source} ids={[analysis.id]} initialHash={analysis.hash} libraryId={libraryId} change={change} notify={notify} onClose={()=>analyze(undefined)}/>}
    {review && <LabelReview ws={source} ids={review} change={change} notify={notify} close={()=>setReview(undefined)}/>}
  </main>;
}

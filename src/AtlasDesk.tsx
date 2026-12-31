import { Pager, PAGE_SIZE, useViewState } from "./PageRange";
import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, FolderPlus, NotebookText, PencilLine, Sparkles, ArrowLeft, Bookmark, BookOpen, Boxes, Brain, ChartNoAxesColumn, ChartPie, CheckCircle,
  ChevronDown, Columns2, Compass, CornerDownRight, Database, Download, Focus,
  Import, Layers, LayoutGrid, LibraryBig, Lightbulb, ListFilter, MoreHorizontal,
  Network, PanelLeft, Plus, RefreshCw, Search, ShieldCheck, Shuffle, SlidersHorizontal,
  Tags, Users, Wrench, X } from "lucide-react";
import type { Workspace, Paper, Jump, Change } from "./model";
import { listWorkspaces } from "./storage";
import { getSummaryPreview } from "./summaryPreview";
import { facetCounts, facetKeys, facetTitles, facetValues, TopicTags } from "./AtlasFacets";
import { directionCatalog, directionName } from "./directions";
import DirectionManager from "./DirectionManager";
import { labelKey, uniqueLabels } from "./organization";
import { atlasHash, metadata, unique, shortName, searchText, guideOrder, exportAtlas, restoreAtlasNotes } from "./atlasView";
import { readAtlasPaths } from "./atlas";
import AtlasPaper from "./AtlasPaper";
import { usePublications } from "./publications";
import { PublicationDialog, PublicationFilters, PublicationLine } from "./AtlasPublication";
import AtlasReports from "./AtlasReports";
import ResearchReport from "./ResearchReport";
import AtlasSpaceEditor from "./AtlasSpaceEditor";
import AtlasSpaceSplit from "./AtlasSpaceSplit";
import { atlasView, previousSpace, rememberSpace, type AtlasSpace } from "./atlasSpaces";
import AtlasGraph from "./AtlasGraph";
import KnowledgeCards from "./KnowledgeCards";
import AtlasStats from "./AtlasStatistics";
import { atlasStats, defaultStats, subset, type Drill } from "./atlasStats";
import AtlasIdeas from "./AtlasIdeas";
import AtlasCompare from "./AtlasCompare";
import OrganizePapers from "./OrganizePapers";
import AnalysisTasks from "./AnalysisTasks";
import LabelReview from "./LabelReview";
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
  ["library","文献探索", LibraryBig], ["cards","知识卡", Layers], ["stats","发表统计", ChartPie], ["map","主题图谱",Network],
  ["ideas","选题灵感",Lightbulb], ["reports","专题研究", NotebookText], ["index","扩展索引",Compass],
] as const;
type Mode = typeof modes[number][0];
const icons=[Users,Focus,Brain,Network,Wrench,CheckCircle,Database,Layers,Boxes,Shuffle,ChartNoAxesColumn,ShieldCheck];
const colors=["#ce507b","#4773dc","#8c61cb","#24858a","#3860d9","#118167","#b66214","#7954d6","#207da9","#9d559e","#307d9a","#c8584d"];
const defaults={q:"",cat:"",env:"",tag:"",year:"",type:"",venue:"",status:"",depth:"",resource:"",only:"",related:"",sub:"",problem:"",mechanism:"",benchmark:"",kind:"",proposed:""};
type Filters=typeof defaults;
const sorts=["导读顺序","最近添加","最新优先","最早优先","手册编号","名称 A-Z"];
const resources=["有原文精读","有 PDF 直读","有双模型复核","有代码","有配套资源","有本地 PDF"];
import {isGuide} from "./noteSources";
const scope=["我的收藏","有笔记","待整理","已入库","新增文献","AI 待审","有博主导读"];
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

type DirectionRow = {name:string; aliases:string[]; count:number; pending:number; index:number};
function Directions({items,active,choose,manage}:{
  items:DirectionRow[]; active:string; choose:(name:string)=>void; manage:()=>void;
}) {
  const [all,showAll]=useState(false);
  const [query,search]=useState("");
  const q=labelKey(query);
  const uncategorized=items.find(item=>item.name==="未分类");
  const directions=items.filter(item=>item!==uncategorized);
  const populated=directions.filter(item=>item.count>0);
  const choices=all ? directions : populated;
  const searchable=choices.length>12 || all || !!query;
  const matches=choices.filter(item=>!q || [item.name,...item.aliases].some(t=>labelKey(t).includes(q)));
  return <>
    {uncategorized && <button title="未分类" aria-pressed={active==="未分类"}
      onClick={()=>choose(active==="未分类"?"":"未分类")}>
      <Tags/><span>未分类</span><small>{uncategorized.count}</small>
    </button>}
    <h3>研究方向<button className="ga-manage" aria-label="管理研究方向" onClick={manage}>
      <PencilLine size={13}/>管理</button></h3>
    {searchable && <input className="ga-direction-search" type="search" aria-label="查找研究方向"
      value={query} placeholder="查找方向或别名" onChange={e=>search(e.target.value)}/>}
    {matches.map(({name,index,count,pending})=>{
      const Icon=icons[index] || Tags;
      return <button key={name} title={name} disabled={!count} aria-pressed={active===name}
        onClick={()=>choose(active===name?"":name)}>
        <Icon color={colors[index]||"var(--accent)"}/><span>{name}</span>
        {pending>0 && <Sparkles className="ga-suggested" aria-label={pending+" 篇方向待审"}/>}
        <small>{count}</small>
      </button>;
    })}
    {!matches.length && q && <p className="ga-legend">未找到匹配方向</p>}
    {directions.length>populated.length && <button className="ga-more-directions" aria-expanded={all}
      onClick={()=>{showAll(!all);search("")}}>
      {all ? "仅看有文献的方向" : "查看全部方向 · "+directions.filter(d=>d.index>=0).length}<ChevronDown/>
    </button>}
  </>;
}

function AtlasWorkspace({ws:source,libraryId,change,notify,pdf,addPdf,busy,onImport,inbox,switchLibrary,assist,analyzeSelection,initialReport}:Props) {
  const [scopeId, setScopeId] = useState(()=>initialReport ? "" : previousSpace(libraryId));
  const spaces = source.atlasSpaces ?? [];
  const space = spaces.find(s=>s.id===scopeId);
  const [editions,setEditions]=useState<Record<string,string>>({});
  // Version changes in Atlas affect this view only. Keep saved PDF positions intact.
  const ws = useMemo(()=>{
    const view=atlasView(source,space);
    const reading={...view.reading};
    for(const [id,hash] of Object.entries(editions)) {
      if(reading[id]?.hash!==hash)reading[id]={hash,page:1,updated:0};
    }
    return {...view,reading};
  },[source,space,editions]);
  const [editor, setEditor] = useState<{space?:AtlasSpace; focusId?:string; ids:string[]; initialCategories?:Record<string,string>}>();
  const [analyzing,showAnalysis]=useState(false);
  const {get,progress}=usePublications();
  const [updating,showUpdate]=useState<{paper?:Paper}>();
  const [checked, setChecked] = useViewState<string[]>("atlas.checked."+scopeId, []);
  const grid = useRef<HTMLDivElement>(null);
  const [mode,setMode]=useState<Mode>(initialReport ? "reports":"library");
  const [statsOptions,setStatsOptions]=useState(defaultStats);
  const [drill,setDrill]=useState<Drill>();
  const statsScroll=useRef(0);
  const [f,set]=useViewState<Filters>("atlas.filters."+scopeId, defaults);
  const [sort,setSort]=useViewState("atlas.sort", sorts[0]);
  const [selected,select]=useViewState("atlas.paper."+scopeId, "");
  const [advanced,expand]=useState(false);
  const [filterQuery,searchFilters]=useState("");
  const [managing,manage]=useState(false);
  const [topics,showTopics]=useState(false);
  const [reading,showReading]=useState(false);
  const [compareOpen,showCompare]=useState(false);
  const [editing,edit]=useState<string>();
  const [analysis,analyze]=useState<{id:string;hash:string}>();
  const [review,setReview]=useState<{ids:string[];hash?:string}>();
  const [libraries,updateLibraries]=useState<Awaited<ReturnType<typeof listWorkspaces>>>([]);
  const search=useRef<HTMLInputElement>(null), list=useRef<HTMLDivElement>(null);
  const backup=useRef<HTMLInputElement>(null), paths=useRef<HTMLInputElement>(null);
  const menu=useRef<HTMLDetailsElement>(null);
  const seen=useRef(source.papers.map(p=>p.id));
  const compared=ws.atlasCompare??[];
  const byId=useMemo(()=>new Map(ws.papers.map(p=>[p.id,p])),[ws.papers]);
  const catalog=useMemo(()=>directionCatalog(source),[source]);
  const known=useMemo(()=>{
    const codes=new Map<string,string>();
    for (const p of source.papers) {
      const c=p.atlas?.主题与关联类?.[0];
      if (c && p.atlas?.主类) codes.set(c,directionName(p.atlas.主类,catalog));
    }
    const keys=new Map(catalog.map(({name},index)=>[name,index]));
    const counts=new Map<string,DirectionRow>(catalog.map(({name,aliases},index)=>
      [name,{name,aliases,index,count:0,pending:0}]));
    const rows=ws.papers.map(p=>{
      const info=metadata(p,atlasHash(p,ws),catalog,space?.categories[p.id]);
      const cat=info.labels.primary;
      const entry=counts.get(cat)??{name:cat,aliases:[],index:-1,count:0,pending:0};
      entry.count++;
      if(info.labels.preview)entry.pending++;
      counts.set(cat,entry);
      return {p,cat,info};
    });
    const directions=[...counts.values()];
    const categories=directions.filter(d=>d.count).map(d=>d.name);
    // Resolve explicit links and matching tags once, for both the graph and the filter.
    // A space may have a custom name that is also an alias in the library.
    const names=new Map(categories.map(name=>[labelKey(name),name]));
    const resolve=(name:string)=>names.get(labelKey(name))??directionName(name,catalog);
    const related=new Map(rows.map(({p,info})=>[p.id,unique([
      ...info.related.map(resolve),
      ...Array.from(p.atlas?.主题与关联类?.slice(1)??"",c=>codes.get(c)??""),
      ...info.labels.tags.map(resolve).filter(t=>names.has(labelKey(t))),
    ])]));
    const labels=new Map(rows.map(({p,info})=>[p.id,info.labels]));
    const awaiting=rows.filter(r=>r.info.labels.pending);
    return {keys,rows,categories,directions,labels,awaiting,related,resolve};
  },[source.papers,ws.papers,ws.reading,space,catalog]);
  const guides=useMemo(()=>new Set(ws.notes.filter(n=>n.paperId && byId.has(n.paperId) && isGuide(n)).map(n=>n.paperId)),[ws.notes,byId]);
  const notes=useMemo(()=>new Set(ws.notes.filter(n=>n.paperId && byId.has(n.paperId) && n.kind!=="bookmark").map(n=>n.paperId)),[ws.notes,byId]);
  const stats=useMemo(()=>mode==="stats" || drill ? atlasStats(known.rows.map(({p,cat,info})=>({
    id:p.id, cat, preview:info.labels.preview, pub:get(p,info.hash), arxiv:ws.files[info.hash]?.arxiv,
  })),statsOptions) : undefined,[known,get,statsOptions,mode,drill,ws.files]);
  // Re-evaluate the clicked group against current records on publication or direction edits.
  const choices=useMemo(()=>{
    const ids=drill && stats && new Set(subset(stats.rows,drill.criteria).map(r=>r.id));
    return known.rows.filter(r=>(!ids||ids.has(r.p.id))&&(!f.cat||r.cat===f.cat));
  },[known,f.cat,drill,stats]);
  const facets=useMemo(()=>{
    if(!advanced)return [];
    const labels=choices.map(r=>r.info.labels);
    return facetKeys.map(key=>({key,values:facetCounts(labels,key)}));
  },[choices,advanced]);
  // Cache only missing terms, never another copy of the full reading collection.
  const unmatched=useMemo(()=>{
    const terms=f.q.trim().toLowerCase().split(/\s+/).filter(w=>w&&!/^#\d+$/.test(w));
    const result=new Map<string,string[]>();
    if(terms.length)for(const {p} of choices){
      const text=searchText(p,ws);
      result.set(p.id,terms.filter(w=>!text.includes(w)));
    }
    return result;
  },[f.q,choices,ws]);
  const codes=f.q.trim().split(/\s+/).filter(w=>/^#\d+$/.test(w)).map(w=>Number(w.slice(1)));
  const records=choices.map(row=>{
    const pub=get(row.p,row.info.hash);
    return {...row,pub,year:String(pub?.year || row.p.year || ""),type:pub?.type || row.p.atlas?.发表类别 || "",
      status:pub?.status || "未查询",venue:pub?.venue || ""};
  });
  const matched=records.filter(({p,info,pub,year,type,status,venue})=>{
      const {labels}=info;
      if (f.tag && !labels.tags.some(t=>labelKey(t)===labelKey(f.tag)) ||
        f.year && f.year!==year || f.type && f.type!==type ||
        f.depth && f.depth!==p.atlas?.核读范围 || !matchesResource(p,f.resource)) return false;
      if(f.only && ![p.favorite,notes.has(p.id),p.inbox,!p.inbox,!p.atlas,labels.pending,guides.has(p.id)][scope.indexOf(f.only)])return false;
      for(const key of facetKeys) {
        if(!f[key] || facetValues(labels,key).some(t=>labelKey(t)===labelKey(f[key])))continue;
        if(key==="related" && known.related.get(p.id)?.includes(f.related))continue;
        return false;
      }
      if(codes.some(n=>code(p)!==n))return false;
      const words=unmatched.get(p.id);
      if(!words?.length)return true;
      const content=[labels.primary,...labels.tags,venue,year,type,status,pub?.alias,pub?.publishedTitle,
        pub?.doi,pub?.arxiv,pub?.proof,pub?.note].join("\n").toLowerCase();
      return words.every(w=>content.includes(w));
    });
  const shown=matched.filter(row=>(!f.venue||f.venue===row.venue)&&(!f.status||f.status===row.status))
    .sort(({p:a,year:ay},{p:b,year:by})=>{
      if (sort===sorts[1])return b.added-a.added;
      if (sort===sorts[2])return by.localeCompare(ay)||date(b).localeCompare(date(a));
      if (sort===sorts[3])return ay.localeCompare(by)||date(a).localeCompare(date(b));
      if (sort===sorts[4])return code(a)-code(b);
      if (sort===sorts[5])return shortName(a).localeCompare(shortName(b));
      return rank(a)-rank(b) || (!a.atlas && !b.atlas ? b.added-a.added : date(b).localeCompare(date(a)));
    });
  // A revised or declined suggestion may have been the only source of an active filter.
  useEffect(()=>{
    set(current=>{
      const next={...current};
      if(current.cat&&!known.categories.includes(current.cat)) {
        const name=known.resolve(current.cat);
        next.cat=known.categories.includes(name) ? name : "";
      }
      if(current.only===scope[5]&&!known.awaiting.length)next.only="";
      if(current.tag&& !known.rows.some(r=>r.info.labels.tags.some(v=>labelKey(v)===labelKey(current.tag))))next.tag="";
      for(const key of facetKeys){
        if(!current[key])continue;
        if(key==="related") {
          const name=known.resolve(current.related);
          if(known.rows.some(r=>known.related.get(r.p.id)?.includes(name))) {
            next.related=name;
            continue;
          }
        }
        if(!known.rows.some(r=>facetValues(r.info.labels,key).some(v=>labelKey(v)===labelKey(current[key]))))next[key]="";
      }
      return (Object.keys(next) as (keyof Filters)[]).some(k=>next[k]!==current[k]) ? next : current;
    });
  },[known]);
  const picked=checked.filter(id=>byId.has(id));
  const pickedSet=new Set(picked);
  const results=shown.map(r=>r.p.id);
  const allChecked=results.length>0 && results.every(id=>pickedSet.has(id));
  const hasFilters=!!drill || Object.values(f).some(Boolean);
  const hasResults=mode==="library";
  const targets=hasResults ? (picked.length ? picked : results) : ws.papers.map(p=>p.id);
  const targetName=hasResults && picked.length ? "已选" : hasResults && hasFilters ? "筛选" : space ? "专题" : "全库";
  function mark(ids:string[],value:boolean) {
    const next=new Set(picked);
    for(const id of ids) if(value)next.add(id); else next.delete(id);
    setChecked([...next]);
  }
  function switchSpace(id:string) {
    setStatsOptions(defaultStats);statsScroll.current=0;
    setScopeId(id); rememberSpace(libraryId,id); reset(); setChecked([]);
    expand(false); searchFilters(""); showCompare(false);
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
  const page = Math.floor(pos / PAGE_SIZE);
  const item=shown[pos]?.p;
  const starred=ws.papers.filter(p=>p.favorite);
  const pending=ws.papers.filter(p=>p.inbox);
  const reset=(patch:Partial<Filters>={})=>{
    setDrill(undefined);
    set({...defaults,...patch});select("");showTopics(false);showReading(false);setMode("library");
  };
  function filter(patch:Partial<Filters>) {
    set(o=>({...o,...patch}));select("");showTopics(false);showReading(false);
  }
  function chooseTopic(value:string) {
    filter({sub:labelKey(value)===labelKey(f.sub) ? "" : value});
  }
  function switchEdition(id:string,hash:string) {
    setDrill(undefined);
    setEditions(current=>({...current,[id]:hash}));
    // A different attachment can fall outside the current filters.
    set(defaults);select(id);showReading(true);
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
  const field=(key:keyof Filters,title:string,values:string[],counts?:ReturnType<typeof facetCounts>)=>{
    const q=labelKey(filterQuery);
    const options=unique([...values,f[key]]).filter(v=>!q || labelKey(v).includes(q) || v===f[key]);
    const stats=new Map(counts?.map(item=>[item.name,item]));
    return <select key={key} aria-label={title} value={f[key]} disabled={!options.length}
      onChange={e=>{filter({[key]:e.target.value});searchFilters("")}}>
      <option value="">{title}{q && options.length>0 ? " · "+options.length : ""}</option>
      {options.map(v=>{
        const item=stats.get(v);
        return <option value={v} key={v}>{v}{item && " · "+item.count}{item?.pending ? " ✧" : ""}</option>;
      })}
    </select>;
  };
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
  function viewGroup(group:Drill) {
    reset();setDrill(group);expand(false);searchFilters("");setChecked([]);
    requestAnimationFrame(()=>list.current?.focus({preventScroll:true}));
  }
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
            <button disabled={!targets.length} onClick={()=>setReview({ids:targets})}>审核{targetName}分类建议（全库）</button>
            <button onClick={()=>exportAtlas(targets.flatMap(id=>byId.get(id)??[]),ws,space?.categories)} disabled={!targets.length}><Download/>导出{targetName}文献 Markdown</button>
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
        {mode==="stats" && <div className="ga-stats-switch" role="group" aria-label="统计单位">
          {[true,false].map(dedup=><button key={String(dedup)} aria-pressed={statsOptions.dedup===dedup}
            onClick={()=>setStatsOptions(o=>({...o,dedup}))}>{dedup?"按论文去重":"按文献记录"}</button>)}
        </div>}
        {hasResults && <button aria-label="更新发表信息" title="按当前筛选、勾选或全库核对发表信息" onClick={()=>showUpdate({})}>
          <RefreshCw/>{progress.running ? `查询中 ${progress.done}/${progress.total}` : "更新发表信息"}
          {!progress.running && progress.failed>0 && <span className="ga-pub-error">{progress.failed} 失败</span>}
        </button>}
        {(hasResults || mode==="reports")&&<button aria-label="全库研究分析" onClick={()=>showAnalysis(true)} disabled={busy}>
          <ChartNoAxesColumn/>全库研究分析</button>}
        {hasResults?<button className="ga-bulk-ai" disabled={!picked.length} onClick={()=>analyzeSelection(picked)}
          title={picked.length?"在 AI 助手中核对已选文献并分析":"请先勾选文献，或全选当前筛选结果"}>
          <Sparkles/>AI 分析所选 · {picked.length}</button>:
          mode!=="stats" && <button className="ga-bulk-ai" onClick={()=>navMode("library")}><Sparkles/>选择文献分析</button>}
      </div>
    </div>
    {mode==="cards" && <KnowledgeCards key={scopeId} {...{ws,libraryId,pdf}} overrides={space?.categories}
      initialHash={item && atlasHash(item,ws)} open={(id,hash)=>{setMode("library");switchEdition(id,hash)}}/>}
    {mode==="stats" && stats && <AtlasStats key={scopeId} data={stats} options={statsOptions}
      change={patch=>setStatsOptions(o=>({...o,...patch}))} view={viewGroup} scroll={statsScroll}/>}
    {mode==="reports" && <AtlasReports library={source} initialReport={initialReport} key={scopeId} {...{ws,libraryId,change,notify,open,assist}}/>}
    {mode==="map" && <AtlasGraph key={scopeId} papers={ws.papers} labels={known.labels} order={known.keys} links={known.related} open={open} browse={(cat,tag,topic)=>reset(topic ? {cat,sub:tag||""} : {cat,tag:tag||""})}/>}
    {(mode==="ideas" || mode==="index") && <AtlasIdeas key={mode+scopeId}
      {...{mode,libraryId,change,notify,open,onImport}} ws={mode==="index"?source:ws} scoped={!!space} compare={ids=>compare(ids,true)}/>}
    {mode==="library" && <div className="ga-library" ref={grid} data-reading={reading && !!item} data-topics={topics}>
      {topics && <button className="ga-scrim" aria-label="收起主题菜单" onClick={()=>showTopics(false)}/>}
      <aside className="ga-topics" aria-label="研究方向">
        <div className="ga-mobile ga-close-topics"><button onClick={()=>showTopics(false)} aria-label="关闭主题"><X/></button></div>
        <button aria-pressed={!hasFilters} onClick={()=>reset()}><LayoutGrid/>{space?"专题文献":"全部文献"}<small>{ws.papers.length}</small></button>
        {known.awaiting.length>0 && <button className="ga-awaiting" aria-pressed={f.only===scope[5]}
          onClick={()=>filter({only:f.only===scope[5]?"":scope[5]})}>
          <Sparkles/><span>AI 待审</span><small>{known.awaiting.length}</small></button>}
        <Directions key={scopeId} items={known.directions} active={f.cat}
          choose={cat=>filter({cat})} manage={()=>manage(true)}/>
        {known.awaiting.length>0&&<p className="ga-legend"><Sparkles/>含 AI 建议，审核后写入文献库</p>}
        <PublicationFilters rows={matched} venue={f.venue} status={f.status} filter={filter}/>
        <h3>文献整理</h3>
        {[scope[4],scope[2],scope[1],scope[6]].map((k,i)=><button key={k} aria-pressed={f.only===k} onClick={()=>reset({only:f.only===k?"":k})}>
          <ListFilter/>{k}<small>{[ws.papers.filter(p=>!p.atlas).length,pending.length,notes.size,guides.size][i]}</small></button>)}
      </aside>
      <AtlasSpaceSplit side="topics" grid={grid}/>
      <section className="ga-middle" aria-label="Atlas 文献列表">
        {drill && <div className="ga-stat-result">
          <button onClick={()=>navMode("stats")}><ArrowLeft/>返回统计</button>
          <span title={drill.name}>{drill.name}</span>
          <button aria-label="移除统计筛选" title="移除统计筛选" onClick={()=>setDrill(undefined)}><X/></button>
        </div>}
        <div className="ga-query">
          <button className="ga-mobile" aria-label="选择主题" onClick={()=>showTopics(true)}><PanelLeft/></button>
          <label><Search/><input type="search" aria-label="搜索 Atlas 文献" value={f.q} placeholder="论文、作者、会议、DOI…"
            onChange={e=>filter({q:e.target.value})}/>{!f.q && <kbd>/</kbd>}</label>
          <button aria-label="筛选条件" aria-expanded={advanced} onClick={()=>{expand(!advanced);searchFilters("")}}><SlidersHorizontal/></button>
        </div>
        {advanced && <div className="ga-filters">
          <input type="search" aria-label="查找筛选项" placeholder="查找主题、技术、平台等筛选项"
            value={filterQuery} onChange={e=>searchFilters(e.target.value)}/>
          {facets.map(({key,values})=>key!=="related" && (values.length>0||f[key]) &&
            field(key,facetTitles[key],values.map(v=>v.name),values))}
          {field("tag","标签",uniqueLabels(choices.flatMap(r=>r.info.labels.tags)).sort())}
          {field("year","年份",records.map(r=>r.year).sort().reverse())}
          {field("type","发表类别",records.map(r=>r.type))}
          {field("depth","核读范围",ws.papers.map(p=>p.atlas?.核读范围||""))}
          {field("resource","资源",resources)}{field("only","个人标记",scope)}
          {field("related","关联方向",uniqueLabels(choices.flatMap(r=>known.related.get(r.p.id)??[])))}
        </div>}
        <div className="ga-results-head">
          <label title="全选或取消当前筛选结果">
            <input type="checkbox" aria-label="全选筛选结果" checked={allChecked}
              ref={el=>{if(el)el.indeterminate=!allChecked && results.some(id=>pickedSet.has(id))}}
              disabled={!results.length} onChange={e=>mark(results,e.target.checked)}/><span>全选</span>
            <strong>{f.cat||f.only||(hasFilters?"筛选结果":space?"专题文献":"全部文献")} <small>{shown.length}</small></strong>
          </label>
          <select aria-label="Atlas 排序" value={sort} onChange={e=>setSort(e.target.value)}>
            {sorts.map(s=><option key={s}>{s}</option>)}</select>
        </div>
        {(active.length>0 || f.q || f.cat) && <div className="ga-tags">
          {active.map(([k,v])=><button key={k} onClick={()=>filter({[k]:""})}>{v}<X size={13}/></button>)}
          <button onClick={()=>{reset();searchFilters("")}}>重置</button>
        </div>}
        <Pager label="Atlas 分页" count={shown.length} page={page}
          change={index => { select(shown[index * PAGE_SIZE].p.id); list.current?.scrollTo(0, 0); }} />
        <div className="ga-list" tabIndex={0} ref={list}>
          {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({p,info,cat,pub})=>{
            const color=colors[known.keys.get(cat)??-1]||"var(--accent)";
            return <div className="ga-card" key={p.id} data-selected={p.id===item?.id} data-checked={pickedSet.has(p.id)}>
              <input type="checkbox" aria-label={"勾选 "+shortName(p)} checked={pickedSet.has(p.id)}
                onChange={e=>mark([p.id],e.target.checked)}/>
              <button className="ga-entry" onClick={()=>{select(p.id);showReading(true)}} aria-label={"阅读 "+shortName(p)}>
                <strong title={p.title}>{p.title}</strong>
                {p.titleZh && <span className="ga-title-zh" lang="zh-CN">{p.titleZh}</span>}
                <span>{info.question || getSummaryPreview(p,ws).text.slice(0,155) || p.authors || "暂无摘要，可打开原文或添加研读稿。"}</span>
                <div><b style={{color}}>{cat}</b>
                  {info.labels.pending && <em><Sparkles size={12}/>AI 待审</em>}
                  {p.inbox && <em>待整理</em>}
                  {guides.has(p.id) && <em><BookOpen size={12}/>博主导读</em>}
                  {Object.values(p.readings??{}).some(r=>r.analysis) && <em><BookOpen size={12}/>精读</em>}
                </div>
              </button>
              <PublicationLine paper={p} pub={pub}/>
              <TopicTags compact topics={info.sub} labels={info.labels} active={f.sub} choose={chooseTopic}/>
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
            {shown[pos].info.labels.pending && <button onClick={()=>setReview({ids:[item.id],hash:shown[pos].info.hash})}>
              <Sparkles size={14}/>审核分类建议</button>}
          </div>
          <div className="ga-paper-wrap">
            <AtlasPaper key={item.id} paper={item} labels={shown[pos].info} updatePublication={()=>showUpdate({paper:item})} activeTopic={f.sub} chooseTopic={chooseTopic} setEdition={hash=>switchEdition(item.id,hash)}
              browse={(key,value)=>reset({[key]:key==="related" ? known.resolve(value) : value})} {...{ws,libraryId,change,notify,open,pdf,assist}}
              prev={pos>0?()=>step(-1):undefined} next={pos<shown.length-1?()=>step(1):undefined}
              favorite={()=>toggleStar(item.id)} compared={compared.includes(item.id)}
              toggleCompare={()=>toggleCompare(item.id)} organize={()=>space ? setEditor({space,ids:[],focusId:item.id}) : edit(item.id)} analyze={(hash)=>analyze({id:item.id,hash})}/>
          </div>
        </> : <div className="ga-empty"><LibraryBig size={30}/><p>{ws.papers.length?"调整筛选条件后选择文献":"从当前库开始，或切换到已有的 GUI Agent · Atlas 库。"}</p></div>}
      </div>
    </div>}
    {updating && <PublicationDialog all={source.papers} single={updating.paper} picked={picked.flatMap(id=>byId.get(id)??[])}
      filtered={shown.map(r=>r.p)} scoped={!!space||hasFilters} hash={p=>atlasHash(p,ws)} close={()=>showUpdate(undefined)}/>}
    {analyzing && <ResearchReport key={libraryId} {...{libraryId,change,notify}} ws={{...source,reading:ws.reading}} ids={hasResults?picked:[]} categories={space?.categories}
      filtered={hasResults?results:ws.papers.map(p=>p.id)} close={()=>showAnalysis(false)}/>}
    {managing && <DirectionManager ws={source} change={change} notify={notify} onClose={()=>manage(false)}/>}
    {editor && <AtlasSpaceEditor {...editor} {...{libraryId,change,notify}} ws={source}
      onSaved={switchSpace} close={()=>setEditor(undefined)}/>}
    {compareOpen && <AtlasCompare overrides={space?.categories} papers={selection} ws={ws} close={()=>showCompare(false)} open={open} pdf={pdf} remove={toggleCompare}/>}
    {editing && <OrganizePapers ws={source} ids={[editing]} change={change} notify={notify} onClose={()=>edit(undefined)}/>}
    {analysis && <AnalysisTasks ws={source} ids={[analysis.id]} initialHash={analysis.hash} libraryId={libraryId} change={change} notify={notify} onClose={()=>analyze(undefined)}/>}
    {review && <LabelReview ws={source} {...review} change={change} notify={notify} close={()=>setReview(undefined)}/>}
  </main>;
}

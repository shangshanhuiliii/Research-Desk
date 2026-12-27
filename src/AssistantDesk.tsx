import { Pager, usePageRange, useViewState } from "./PageRange";
import {useMemo,useState,useEffect} from "react";
import { BookOpen,Boxes,ChartNoAxesColumn,Check,ChevronRight,Clock,FileText,FlaskConical,History,Lightbulb,ListChecks,MessagesSquare,Network,Plus,ScanText,Search,SlidersHorizontal,Sparkles,Tags,Columns2,X } from "lucide-react";
import type { BaseProps,Scope } from "./assistantData";
import {validateScope} from "./assistantData";
import AssistantChat,{templates,type Starter} from "./AssistantChat";
import {shortName,unique,libraryClassifications} from "./atlasView";
import AtlasSpaceEditor from "./AtlasSpaceEditor";
import QualityCheck from "./QualityCheck";
import ResearchReport from "./ResearchReport";
import AnalysisTasks from "./AnalysisTasks";
import {profiles,profileLabel,pdfProfile} from "./analysisProfiles.mjs";
import {analysisApi,problemReceipts,type Receipt} from "./analysisClient";
import LabelReview,{pendingLabels} from "./LabelReview";
import {openReaderTab} from "./readerNavigation";

type Props=BaseProps & {initial?:Scope;atlas:(report?:string)=>void;onImport:()=>void};
const tools=[
  ["文献对比",Columns2,"逐项比较方法和证据"],
  ["专题综述",BookOpen,"梳理路线与分歧"],
  ["研究机会",Lightbulb,"寻找可检验的假设"],
  ["可行性分析",FlaskConical,"设计最小对照实验"],
  ["智能分类",Tags,"按问题建议专题方向"],
  ["自定义任务",SlidersHorizontal,"编辑自己的研究指令"],
] as const;
const tiers=Object.keys(profiles).filter(id=>id==="digest" || (pdfProfile(id) && profiles[id].tier));
const filters=["所有文献","尚未解析","已有精读","待审核分类","最近导入","今日导入","收集箱","我的收藏","解析异常"];
export default function AssistantDesk(props:Props) {
  const {ws,libraryId,initial,notify,change}=props;
  const [query,find]=useViewState("ai.query", "", !!initial);
  const [scope,setScope]=useViewState("ai.scope", "", !!initial),[extra,show]=useState(false);
  const [cat,category]=useViewState("ai.category", "", !!initial);
  const [tag,label]=useViewState("ai.tag", "", !!initial);
  const [status,state]=useViewState("ai.status", filters[0], !!initial);
  const [selection,pick]=useViewState<string[]>("ai.selection", initial?.ids??[], !!initial);
  const [reviewPicks,showPicks]=useViewState("ai.review", !!initial?.ids.length, !!initial);
  const [starter,prepare]=useState<Starter>(),[chat,load]=useState("");
  const [tab,see]=useState("tools"),[mobile,pane]=useState(initial?.ids.length?"":"sources");
  const [task,launch]=useState<string[]>(),[review,check]=useState(false),[creating,create]=useState(false);
  const [custom,edit]=useState(""),[batchText,setBatchText]=useState("");
  const [busy,wait]=useState(false);
  const [analysisOpen,showAnalysis]=useState(false);
  const [quality,showQuality]=useState(false);
  const [history,setHistory]=useState<Receipt[]>([]);
  useEffect(()=>{
    if(task)return;
    let closed=false;
    void analysisApi<Receipt[]>("history/"+libraryId)
      .then(rows=>{ if(!closed)setHistory(rows); })
      .catch(()=>{ if(!closed)setHistory([]); });
    return ()=>{closed=true;};
  },[libraryId,task]);
  const problems=useMemo(()=>{
    const byHash=new Map(ws.papers.flatMap(p=>p.files.map(h=>[h,p.id] as const)));
    const selected=new Map<string,string>();
    for(const row of problemReceipts(history,ws.papers)){
      const id=byHash.get(row.hash)!;
      if(!selected.has(id))selected.set(id,row.hash);
    }
    return selected;
  },[history,ws.papers]);
  const space=ws.atlasSpaces?.find(a=>"atlas:"+a.id===scope);
  const classified=useMemo(()=>libraryClassifications(ws,space?.categories),[ws,space]);
  const categories=useMemo(()=>unique(Array.from(classified.values(),v=>v.primary)),[classified]);
  const tags=useMemo(()=>unique([...classified.values()].flatMap(v=>v.tags)).sort(),[classified]);
  useEffect(()=>{
    if(cat && !categories.includes(cat))category("");
    if(tag && !tags.includes(tag))label("");
  },[categories,tags,cat,tag]);
  // Resolve the attachment as well as the paper so an upgrade opens the matching version.
  const preferredHashes=useMemo(()=>{
    if(status==="解析异常")return problems;
    if(!tiers.includes(status))return;
    const versions=new Map<string,string>();
    for(const p of ws.papers){
      const hash=p.files.find(h=>status==="digest" ? p.briefs?.[h]?.digest?.text.trim()
        : p.readings?.[h]?.profile===status && p.readings[h].analysis.trim());
      if(hash)versions.set(p.id,hash);
    }
    return versions;
  },[status,problems,ws.papers]);
  const list=useMemo(()=>{
    const ids=ws.projects.find(p=>"project:"+p.id===scope)?.paperIds??space?.paperIds;
    const words=query.toLowerCase().trim().split(/\s+/);
    const recent=new Set([...ws.papers].sort((a,b)=>b.added-a.added).slice(0,30).map(p=>p.id));
    return ws.papers.filter(p=>{
      const info=classified.get(p.id)!;
      if((ids&&!ids.includes(p.id)) || (cat && info.primary!==cat) || (tag && !info.tags.includes(tag)))return false;
      const read=Object.values(p.readings??{}).some(r=>r.analysis.trim());
      if(preferredHashes && !preferredHashes.has(p.id))return false;
      if((status==="尚未解析" && read) || (status==="已有精读" && !read)
        || (status==="待审核分类" && !pendingLabels(p)) || (status==="最近导入" && !recent.has(p.id))
        || (status==="今日导入" && new Date(p.added).toDateString()!==new Date().toDateString())
        || (status==="收集箱" && !p.inbox) || (status==="我的收藏" && !p.favorite))return false;
      const hay=[p.title,p.authors,p.year,p.category,info.primary,...info.tags,p.atlas?.简称,p.atlas?.编号].join(" ").toLowerCase();
      return words.every(w=>hay.includes(w));
    });
  },[ws,classified,query,scope,space,cat,tag,status,preferredHashes]);
  const ids=useMemo(()=>validateScope(ws,selection),[selection,ws]);
  const selected=useMemo(()=>new Set(ids),[ids]);
  const onlyPicked=reviewPicks&&ids.length>0;
  const shown=onlyPicked?ws.papers.filter(p=>selected.has(p.id)):list;
  const paged=usePageRange(shown,JSON.stringify([scope,cat,tag,status,query,onlyPicked]),"ai.page",!!initial);
  const visible=new Set(shown.map(p=>p.id));
  const outside=ids.filter(id=>!visible.has(id));
  const matched=ids.length-outside.length;
  const all=visible.size>0&&matched===visible.size;
  const docs=ws.papers.filter(p=>selected.has(p.id)&&p.files.some(h=>p.readings?.[h]?.analysis.trim()));
  const pending=ws.papers.filter(p=>selected.has(p.id)&&pendingLabels(p));
  function select(v:string[]){
    pick(v);
    if(!v.length)showPicks(false);
    load("");
  }
  function toggleResults(invert=false){
    if(all)return select(outside);
    const add=[...visible].filter(id=>!selected.has(id));
    select([...(invert?outside:ids),...add]);
  }
  function start(text:string){prepare({text,time:Date.now(),balanced:true});pane("")}
  function batch(text=""){
    const scope=ws.papers.filter(p=>selected.has(p.id));
    const subset=scope.filter(p=>
      (!/今日|今天/.test(text)||new Date(p.added).toDateString()===new Date().toDateString())
      && (!/未解析|未精读/.test(text)||!Object.values(p.readings??{}).some(r=>r.analysis.trim())));
    if (!subset.length)return notify("当前范围没有符合时间或解析条件的文献。");
    const count=Number(text.match(/(?:最近|最新|前)\s*(\d+)\s*篇/)?.[1]);
    const planned=count?subset.sort((a,b)=>b.added-a.added).slice(0,count):subset;
    const targets=planned.map(p=>p.id);
    setBatchText(text);launch(targets);
  }
  function reset(){
    find("");category("");label("");setScope("");state(filters[0]);showPicks(false);
  }
  function resume(id:string){
    const c=ws.chats?.find(v=>v.id===id);
    reset();pick(c?.ids??[]);showPicks(!!c);load(id);prepare(undefined);pane(c?"":"sources");
  }
  return <main className="ai-desk" aria-label="AI 助手" data-pane={mobile}>
    <div className="ai-mobile">
      <button aria-pressed={mobile==="sources"} onClick={()=>pane(mobile==="sources"?"":"sources")}><ListChecks/>来源 · {ids.length}</button>
      <button aria-pressed={!mobile} onClick={()=>pane("")}><MessagesSquare/>对话</button>
      <button aria-pressed={mobile==="tools"} onClick={()=>pane(mobile==="tools"?"":"tools")}><Boxes/>研究工具</button>
    </div>
    <section className="ai-sources">
      <header><strong><BookOpen/>文献来源</strong><button onClick={props.onImport} className="ai-mini" title="批量导入 PDF" aria-label="批量导入 PDF"><Plus/></button></header>
      <fieldset disabled={busy}>
        {onlyPicked?<div className="ai-pick-head"><strong>已选文献 · {ids.length}</strong>
          <button onClick={()=>showPicks(false)}>返回来源列表</button></div>:<>
        <div className="ai-filter">
          <label><Search size={16}/><input type="search" placeholder="论文、作者、标签" value={query} aria-label="搜索文献来源" onChange={e=>find(e.target.value)}/></label>
          <button aria-label="更多范围" title="按方向、标签或项目选择" aria-pressed={extra} onClick={()=>show(!extra)}><SlidersHorizontal/></button>
        </div>
        <select aria-label="处理状态" value={status} onChange={e=>state(e.target.value)}>
          {filters.map(k=><option key={k} value={k}>{k==="最近导入"?"最近导入 · 30 篇":k==="解析异常"?"解析异常 · "+problems.size+" 篇":k}</option>)}
          <optgroup label="已保存的解析层级">{tiers.map(id=><option key={id} value={id}>{profileLabel(id)}</option>)}</optgroup>
        </select>
        {extra && <>
          <select aria-label="项目或专题" value={scope} onChange={e=>{setScope(e.target.value);category("");label("")}}><option value="">全部项目与专题</option>
            {ws.projects.map(p=><option key={p.id} value={"project:"+p.id}>项目 · {p.name}</option>)}
            {ws.atlasSpaces?.map(s=><option key={s.id} value={"atlas:"+s.id}>Atlas · {s.name}</option>)}</select>
          <select aria-label="按研究方向选择" value={cat} onChange={e=>category(e.target.value)}><option value="">全部研究方向</option>
            {categories.map(v=><option key={v}>{v}</option>)}</select>
          <select aria-label="按标签选择" value={tag} onChange={e=>label(e.target.value)}><option value="">全部标签</option>
            {tags.map(v=><option key={v}>{v}</option>)}</select>
        </>}
        <div className="ai-pick-head">
          <label title="只切换当前筛选结果，不影响其他已选文献">
            <input type="checkbox" aria-label="选中全部筛选文献" checked={all} disabled={!visible.size}
              ref={el=>{if(el)el.indeterminate=matched>0&&!all}} onChange={()=>toggleResults()}/>
            全选结果 · {visible.size}
          </label>
          <button disabled={!visible.size} title="反选当前筛选结果" onClick={()=>toggleResults(true)}>反选</button>
          <button title="重置筛选并保留勾选" onClick={reset}>重置筛选</button>
        </div>
        {outside.length>0&&<div className="ai-pick-head ai-outside">
          <span>筛选外已选 {outside.length} 篇</span>
          <button title="只保留筛选内已勾选的文献" onClick={()=>select(ids.filter(id=>visible.has(id)))}>取消这部分勾选</button>
        </div>}
        </>}
        <Pager label="AI 文献分页" count={shown.length} page={paged.page} change={paged.change} />
        <div className="ai-papers" key={paged.page}>
          {paged.items.map(p=><div key={p.id} className="ai-paper" data-picked={selected.has(p.id)}>
            <label title={p.title}>
              <input type="checkbox" aria-label={"选择来源 "+shortName(p)} checked={selected.has(p.id)}
                onChange={()=>select(selected.has(p.id)?ids.filter(id=>id!==p.id):[...ids,p.id])}/>
              <span><b>{shortName(p)}</b><small>{[p.year,classified.get(p.id)?.primary==="未分类"?(!p.inbox&&p.authors.split(",")[0]):classified.get(p.id)?.primary,classified.get(p.id)?.preview?"AI 待审":"",p.inbox?"待整理":"",problems.has(p.id)?"解析异常":"",p.files.some(h=>p.readings?.[h]?.analysis.trim())?"已精读":""].filter(Boolean).join(" · ")||"待解析"}</small></span>
            </label>
            <button aria-label={"只选 "+shortName(p)} title="只选这一篇，取消其他勾选" onClick={()=>select([p.id])}>只选</button>
          </div>)}
          {!shown.length&&<p>{ws.papers.length?"当前筛选没有结果。":"选择 PDF 或整个文件夹开始。"}</p>}
        </div>
      </fieldset>
      <footer>
        <span aria-live="polite"><Check size={16}/>已选择 {ids.length} 篇</span>
        {!onlyPicked&&<button disabled={busy||!ids.length} onClick={()=>showPicks(true)}>只看已选</button>}
        <button disabled={busy||!ids.length} onClick={()=>select([])}>清空</button>
      </footer>
    </section>
    <AssistantChat {...props} question={initial?.question} context={initial?.context} ids={ids} chatId={chat} starter={starter} selectChat={load} busy={wait} batch={batch} pick={select}/>
    <section className="ai-tools">
      <header><strong><Sparkles/>研究工具</strong><button className="ai-mini" title="前往 Atlas" aria-label="前往 Atlas" onClick={()=>props.atlas()}><Network/></button></header>
      <nav aria-label="研究工具切换">{[["tools","工具"],["docs","文档"],["history","对话"]].map(([id,title])=>
        <button key={id} aria-pressed={tab===id} onClick={()=>see(id)}>{title}</button>)}</nav>
      <section className="ai-tools-body">
        {tab==="tools"&&<>
          <button className="ai-tool-main" disabled={!ids.length||busy} onClick={()=>batch()}>
            <ScanText/><span>论文深度解析<small>{ids.length?"已选 "+ids.length+" 篇 · 生成 Markdown":"请先勾选文献"}</small></span><ChevronRight/></button>
          <div className="ai-tools-meta"><span>{docs.length} / {ids.length} 已精读</span><button onClick={()=>launch([])}><History/>任务记录</button></div>
          <progress max={Math.max(ids.length,1)} value={docs.length}/>
          <button className="ai-tool" aria-label="全库研究分析" disabled={busy} onClick={()=>showAnalysis(true)}>
            <i><ChartNoAxesColumn/></i><span>全库研究分析<small>全库或选篇 · 模型综述</small></span><ChevronRight/></button>
          <button className="ai-tool" disabled={busy} onClick={()=>showQuality(true)}>
            <i><ListChecks/></i><span>质量检查<small>全库或已选 · 本机核对原文与解析</small></span><ChevronRight/></button>
          {pending.length>0&&<button onClick={()=>check(true)} className="ai-review"><Tags/>审核分类建议 · {pending.length}</button>}
          <small>围绕选中论文</small>
          {tools.map(([name,Icon,hint])=><button className="ai-tool" key={name} disabled={!ids.length||busy}
            onClick={()=>name==="自定义任务"?see("custom"):start(templates[name])}>
            <i><Icon/></i><span>{name}<small>{hint}</small></span><ChevronRight/></button>)}
          <button className="ai-tool" disabled={!ids.length} onClick={()=>create(true)}><i><Network/></i><span>建立专题 Atlas<small>用选中论文组织专题</small></span><ChevronRight/></button>
        </>}
        {tab==="custom"&&<>
          <strong>自定义任务</strong><p>描述要完成的分析。可以在问答中综合处理，也可以把要求附在每篇 PDF 的精读提示词后。</p>
          <textarea rows={9} aria-label="自定义研究指令" value={custom} onChange={e=>edit(e.target.value)} placeholder="例如，逐篇核对实验中用户负担的度量方法与分母。"/>
          <button className="primary" disabled={!custom.trim()||busy||!ids.length} onClick={()=>{start(custom);see("tools")}}>综合分析</button>
          <button disabled={!custom.trim()||busy||!ids.length} onClick={()=>batch(custom)}>逐篇精读</button>
          <button onClick={()=>see("tools")}><X/>返回工具</button>
        </>}
        {tab==="history"&&<>
          <button onClick={()=>resume("")} disabled={busy}><Plus/>新对话</button>
          {ws.chats?.map(c=><button className="ai-tool" key={c.id} aria-pressed={chat===c.id} disabled={busy} onClick={()=>resume(c.id)}>
            <Clock/><span>{c.turns[0]?.question}<small>{c.ids.length} 篇 · {c.turns.length} 轮 · {new Date(c.turns[0]?.time).toLocaleDateString()}</small></span></button>)}
          {!ws.chats?.length&&<p>完成问答后，可在这里继续追问。</p>}
        </>}
        {tab==="docs"&&<>
          <small>专题文档 · {ws.reports?.length??0}</small>
          {ws.reports?.map(r=><button className="ai-tool" key={r.id} onClick={()=>props.atlas(r.id)}><FileText/><span>{r.title}</span></button>)}
          <small>所选论文的精读 · {docs.length}</small>
          {docs.map(p=><button className="ai-tool" key={p.id} onClick={()=>{
            const hash=p.files.find(h=>p.readings?.[h]?.analysis)!;
            openReaderTab(libraryId,p.id,undefined,{hash,section:"analysis",chapter:-1,revision:p.readings![hash].revision,heading:"",snippet:""});
          }}>
            <BookOpen/><span>{shortName(p)}</span></button>)}
          {!docs.length&&<p>选择文献，使用「论文深度解析」生成文档。</p>}
        </>}
      </section>
    </section>
    {task && <AnalysisTasks {...{ws,change,libraryId,notify}} ids={task} preferredHashes={preferredHashes} initialPrompt={task.length?batchText:undefined} onClose={()=>launch(undefined)}/>}
    {analysisOpen&&<ResearchReport key={libraryId} {...{ws,libraryId,change,notify,ids}} categories={space?.categories} filtered={list.map(p=>p.id)} close={()=>showAnalysis(false)}/>}
    {quality&&<QualityCheck key={libraryId} {...{ws,libraryId,change,notify,ids}} close={()=>showQuality(false)}
      select={v=>{reset();select(v);showPicks(true);pane("sources")}}/>}
    {review&&<LabelReview {...{ws,change,notify,ids}} close={()=>check(false)}/>}
    {creating&&<AtlasSpaceEditor {...{ws,change,notify,ids,libraryId}} close={()=>create(false)}/>}
  </main>;
}

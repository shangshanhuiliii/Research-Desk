import {useEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {BookOpen,ChartNoAxesColumn,Check,ChevronLeft,ChevronRight,Download,FileText,Save,Search,X} from "lucide-react";
import type {BaseProps,Turn} from "./assistantData";
import {downloadMD,saveReport,showError} from "./assistantData";
import {prepareLibraryReport} from "./libraryReport";
import {DEFAULT_ASSISTANT_MODEL,models} from "./assistantEngine";
import {defaultQuestion,planReports,type ModelPlan} from "./modelReport";
import ReportPreview from "./ReportPreview";
import {localLibraryPath} from "./localFiles";
import {openReaderTab} from "./readerNavigation";
import {atlasHash,libraryClassifications,shortName,unique} from "./atlasView";
import Markdown from "./Markdown";
import {defaultSources,isGuide} from "./noteSources";
import SourcePicker from "./SourcePicker";
import "./research-report.css";

type View=Pick<BaseProps,"ws"|"libraryId"|"notify"> & {text:string;sources:Turn["sources"]};

// The file stays a single Markdown document. Mount one section at a time, even for a large library.
export function ReportBody({ws,libraryId,notify,text,sources}:View){
  const [part,go]=useState(0);
  const [warning,warn]=useState("");
  const sections=useMemo(()=>{
    const blocks=text.split(/\n(?=## )/);
    if(blocks.length>1&&!blocks[0].includes("## "))blocks.splice(0,2,blocks.slice(0,2).join("\n"));
    return blocks.map((body,i)=>({body,name:body.match(/^## (.+)$/m)?.[1]||"报告 "+(i+1)}));
  },[text]);
  const current=Math.min(part,sections.length-1);
  function change(n:number){
    go(n);warn("");
  }
  function visit(s:Turn["sources"][number]|undefined,page?:number){
    const p=ws.papers.find(p=>p.id===s?.paperId);
    const hash=s?.hash;
    if(!p || !hash || !p.files.includes(hash))return warn("没有找到该记录的对应附件版本。");
    const study=s.section && !page ? {hash,section:s.section,revision:s.revision||"",heading:"",chapter:-1,snippet:""} : false;
    if(!openReaderTab(libraryId,p.id,study?undefined:{hash,page:page||s.page||1},study)){
      const message="请允许研读台打开新标签页。";
      warn(message);notify(message);
    }
  }
  function local(href:string){
    const m=/\/readings\/([a-f0-9]{64})\/(?:analysis|overview|abstract)\.md$|([a-f0-9]{64})\.pdf(?:#page=(\d+))?$/i.exec(href);
    if(!m)return warn("链接未对应本报告的文献。");
    visit(sources.find(s=>s.hash===(m[1]||m[2])),m[2]?Number(m[3]||1):undefined);
  }
  return <div className="lr-reader">
    <div className="lr-nav">
      <button aria-label="上一节" disabled={!current} onClick={()=>change(current-1)}><ChevronLeft/></button>
      <select aria-label="报告章节" value={current} onChange={e=>change(+e.target.value)}>
        {sections.map((s,i)=><option key={i} value={i}>{i+1} · {s.name}</option>)}
      </select>
      <span>{current+1} / {sections.length}</span>
      <button aria-label="下一节" disabled={current===sections.length-1} onClick={()=>change(current+1)}><ChevronRight/></button>
    </div>
    {warning&&<div role="alert">{warning}</div>}
    <div className="lr-scroll" key={current}>
      <Markdown text={sections[current].body} onSource={n=>visit(sources[n-1])} onLocal={local}/>
    </div>
  </div>;
}

type Props=BaseProps & {ids:string[];filtered:string[];categories?:Record<string,string>;close:()=>void};
export default function ResearchReport(props:Props){
  const {ws,ids,filtered,libraryId,close}=props;
  const dialog=useRef<HTMLDialogElement>(null),job=useRef<AbortController|null>(null);
  const [scope,setScope]=useState(ids.length?"picked":filtered.length<ws.papers.length?"filtered":"all");
  const [selected,pick]=useState(()=>new Set(ids));
  const [search,find]=useState("");
  const [title,edit]=useState(""),[keywords,focus]=useState("");
  const [ai,useAI]=useState(true);
  const [sources,setSources]=useState(defaultSources);
  const hasSources=Object.values(sources).some(Boolean);
  const [question,ask]=useState(defaultQuestion);
  const [model,choose]=useState(()=>localStorage.getItem("desk-report-model")||localStorage.getItem("desk-chat-model")||DEFAULT_ASSISTANT_MODEL);
  const [choices,listModels]=useState<string[]>([]),[loading,load]=useState(false);
  const [limit,budget]=useState(48000),[fullReading,attach]=useState(false);
  const [partial,changed]=useState(false);
  const [plan,inspect]=useState<ModelPlan>(),[sending,busy]=useState(false);
  const [progress,advance]=useState(0),[running,run]=useState(false);
  const [report,preview]=useState<Turn & {title:string}>(),[error,warn]=useState("");
  const [saving,save]=useState(false),[saved,finish]=useState("");
  const options=[["all","全部文献",ws.papers.length],["picked","已选文献",selected.size],["filtered","当前筛选结果",filtered.length]] as const;
  const label=options.find(([id])=>id===scope)![1];
  const set=scope==="picked"?selected:new Set(filtered);
  const categories=scope==="all"?undefined:props.categories;
  const papers=scope==="all"?ws.papers:ws.papers.filter(p=>set.has(p.id)).map(p=>
    categories?.[p.id]?{...p,category:categories[p.id]}:p);
  const labels=useMemo(()=>scope==="picked"?libraryClassifications(ws,categories):undefined,[ws,categories,scope]);
  const guided=useMemo(()=>new Set(ws.notes.filter(isGuide).map(n=>n.paperId)),[ws.notes]);
  const analyzed=papers.filter(p=>p.readings?.[atlasHash(p,ws)]?.analysis.trim()).length;
  const words=search.toLowerCase().trim().split(/\s+/);
  const list=labels?ws.papers.filter(p=>{
    const {primary,tags}=labels.get(p.id)!;
    const text=[p.title,p.authors,primary,p.year,...tags,p.atlas?.简称,p.atlas?.编号].join(" ").toLowerCase();
    return words.every(w=>text.includes(w));
  }):[];
  const heading=title.trim()||(scope==="all"?"全库研究分析":label+"研究分析")+" · "+papers.length+" 篇";
  const terms=unique(keywords.split(/[,，、;；\n]+/).map(s=>s.trim()));
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{job.current?.abort();el.close()};
  },[]);
  async function discover(){
    load(true);warn("");
    try{listModels(await models())}
    catch(e){warn(showError(e))}
    finally{load(false)}
  }
  async function generate(){
    if(job.current||!papers.length)return;
    const controller=new AbortController();
    job.current=controller;run(true);advance(0);warn("");
    try{
      const includeFull=ai&&sources.analysis&&fullReading;
      const {local,cards}=await prepareLibraryReport(ws,libraryId,papers,
        {scope:label,title:heading,keywords:terms,fullReading:includeFull,sources},controller.signal,advance);
      if(controller.signal.aborted)return;
      if(!ai){preview({...local,title:heading});return}
      const config={model:model.trim(),question:question.trim(),limit,title:heading,keywords:terms,fullReading:includeFull,sources};
      inspect({config,local,batches:planReports(cards,config)});
    }catch(e){if(!controller.signal.aborted)warn(showError(e))}
    finally{run(false);job.current=null}
  }
  async function store(){
    if(!report||saving||saved)return;
    save(true);warn("");
    try{
      const folder=await localLibraryPath(libraryId);
      const id=await saveReport(props,report,report.title);
      finish(folder+"/research/"+id+".md");
    }catch(e){warn(showError(e)+" 可先下载 Markdown，预览会保留。")}
    finally{save(false)}
  }
  function abandon(){
    if(partial&&!window.confirm("离开会清除已完成的批次，再次分析可能重复计费。确定离开吗？"))return false;
    changed(false);return true;
  }
  function dismiss(){
    if(saving||sending||!abandon())return;
    job.current?.abort();close();
  }
  function toggle(ids:string[],value:boolean){
    const next=new Set(selected);
    for(const id of ids){if(value)next.add(id);else next.delete(id)}
    pick(next);
  }
  return createPortal(<dialog className="lr-dialog" aria-label="全库研究分析" ref={dialog}
    onCancel={e=>{e.preventDefault();dismiss()}} data-reading={!!report||!!plan}>
    <div className="lr-head">
      <div><h2><ChartNoAxesColumn/>全库研究分析</h2>
        <small>{ai?(report?"模型报告 · "+report.model:plan?"发送预览 · 确认后才请求模型":"先在本机整理 · 确认后发送文本给模型"):"本机处理 · 不调用模型 · 不发送论文"}</small></div>
      <button disabled={saving||sending} onClick={dismiss} aria-label="关闭全库研究分析"><X/></button>
    </div>
    {plan?<ReportPreview plan={plan} reset={()=>{if(abandon())inspect(undefined)}} busy={busy} onProgress={()=>changed(true)} complete={value=>{
      try{localStorage.setItem("desk-report-model",value.model)}catch{/* optional preference */}
      changed(false);inspect(undefined);preview(value);
    }}/>:<>
    {report?<ReportBody {...props} text={report.answer} sources={report.sources}/>:
    <div className="lr-form">
      <fieldset disabled={running}>
        <legend>分析方式</legend>
        <div className="lr-mode">
          <label data-current={ai}><input type="radio" name="report-mode" checked={ai} aria-label="大模型分析" onChange={()=>{useAI(true);setSources({...sources,notes:false,ideas:false});warn("")}}/>大模型分析</label>
          <label data-current={!ai}><input type="radio" name="report-mode" checked={!ai} aria-label="仅本地整理" onChange={()=>{useAI(false);warn("")}}/>仅本地整理</label>
        </div>
      </fieldset>
      <fieldset disabled={running}><legend>分析范围</legend>
        <div className="lr-scope">{options.map(([id,name,count])=>
          <label key={id} data-current={scope===id}>
            <input type="radio" name="scope" value={id} aria-label={name} checked={id===scope} onChange={()=>setScope(id)}/>
            <span>{name}<small>{count} 篇</small></span></label>)}</div>
        {scope==="picked"&&<div className="lr-pick">
          <div><label><Search/><input type="search" aria-label="搜索报告文献" placeholder="题名、作者或标签" value={search} onChange={e=>find(e.target.value)}/></label>
          <button onClick={()=>toggle(list.map(p=>p.id),true)}>全选匹配</button>
          <button onClick={()=>pick(new Set())}>清空</button></div>
          <section>{list.map(p=><label key={p.id} title={p.title}>
            <input type="checkbox" checked={selected.has(p.id)} onChange={e=>toggle([p.id],e.target.checked)}/>
            <span>{shortName(p)}</span></label>)}
            {!list.length&&<small>没有匹配文献</small>}</section>
        </div>}
        <div className="lr-summary"><BookOpen/><span>共 {papers.length} 篇，当前索引中 {papers.filter(p=>guided.has(p.id)).length} 篇有导读，{analyzed} 篇有深度解析。</span></div>
        <SourcePicker value={sources} onChange={setSources} disabled={running}/>
        {!hasSources ? <small>请至少选择一种知识来源。</small> :
          <small>按当前附件取材。{sources.abstract&&"题名与摘要包含作者、年份。"}{sources.analysis&&"精读含分类标签和价值分析。"}
          {sources.pdf&&"PDF 取已索引的关键词命中页或正文节选，不上传文件。"}{sources.ideas&&"仅读取关联所选论文的想法。"}</small>}
        {ai&&<label className="lr-field">研究问题
          <textarea aria-label="研究问题" value={question} onChange={e=>ask(e.target.value)} maxLength={2500} rows={3} placeholder="描述想比较的问题、证据或研究假设"/>
        </label>}
        <label className="lr-field">报告标题<input aria-label="报告标题" value={title} maxLength={120} placeholder={heading} onChange={e=>edit(e.target.value)}/></label>
        <label className="lr-field">关注关键词（可选）
          <input aria-label="关注关键词" value={keywords} maxLength={250} placeholder="例如：催促，澄清，urgency，clarification" onChange={e=>focus(e.target.value)}/>
          <small>用逗号分隔。只检索勾选的来源，任一词命中即列出，保留整个分析范围。</small>
        </label>
        {ai&&<div className="lr-model">
          {sources.analysis&&<><label className="lr-attach"><input type="checkbox" checked={fullReading} onChange={e=>attach(e.target.checked)}/>
            附加完整研读稿正文
          </label>
          <small>{fullReading?"将附加每篇可用的 analysis.md 原文，包括外部编辑过的内容。请求次数和费用可能增加，请逐批核对。":"默认发送逐篇要点。需要核对方法和实验细节时，可附加完整解析。不会上传 PDF 文件。"}</small></>}
          <div><label htmlFor="lr-model-name">报告模型</label>
            <div><input id="lr-model-name" aria-label="报告模型" value={model} maxLength={400} onChange={e=>choose(e.target.value)}/>
              <button disabled={loading} onClick={()=>void discover()}>{loading?"读取中…":"读取模型"}</button>
            </div>
          </div>
          <label>单次输入上限<select aria-label="单次输入上限" value={limit} onChange={e=>budget(+e.target.value)}>
            {[16000,48000,96000].map(n=><option key={n} value={n}>{n.toLocaleString()} 字符</option>)}
          </select></label>
          {!!choices.length&&<select className="lr-available" aria-label="可用模型" value={choices.includes(model)?model:""} onChange={e=>choose(e.target.value)}>
            <option disabled value="">从 {choices.length} 个可用模型中选择</option>
            {choices.map(m=><option key={m} value={m}>{m}</option>)}
          </select>}
          <small>可输入网关模型名或 ollama:模型名。字符数不等于 Token，请为模型输出预留上下文。</small>
        </div>}
        <div className="lr-about"><strong><FileText/>报告内容</strong>
          <p>方向分布与主题关联、方法及实验对照、待核分歧、候选问题与最小实验、逐篇证据索引。</p>
          <small>{ai?"仅发送你在预览中确认的文字。网关可能转发并计费。":"本地提取和归组，不调用模型。"}报告会保留所选材料的摘录。导读属于二手解读，结论需回查原文。</small></div>
      </fieldset>
    </div>}
    {error&&<div role="alert">{error}</div>}
    {report&&!saved&&<small className="lr-hint">保存到文献库可回查原文。下载副本移到库外后，附件相对链接可能失效。</small>}
    {saved&&<div className="lr-saved" role="status"><Check/><span>已保存到 Atlas › 全库 Atlas › 专题研究<small>{saved}</small></span></div>}
    <div className="lr-footer">
      {running?<><div role="status">正在整理 {progress} / {papers.length} 篇<progress value={progress} max={papers.length}/></div>
        <button onClick={()=>job.current?.abort()}>取消生成</button></>:report?<><button disabled={saving} onClick={()=>{preview(undefined);finish("");warn("")}}>返回调整</button>
        <button onClick={()=>downloadMD(report.title,report.answer)}><Download/>下载 Markdown</button>
        {saved?<button className="primary" onClick={dismiss}>完成</button>:
          <button className="primary" disabled={saving} onClick={()=>void store()}><Save/>{saving?"正在保存…":"保存 Markdown"}</button>}</>:
      <><small>{ai?"预览仅在本机进行，不调用模型":"先预览，确认后另存为新文件"}</small>
        <button className="primary" disabled={!hasSources||!papers.length||ai&&(!model.trim()||!question.trim()||loading)} onClick={()=>void generate()}>
        <ChartNoAxesColumn/>{ai?"预览发送内容":"生成报告"}</button></>}
    </div>
    </>}
  </dialog>,document.body);
}

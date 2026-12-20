import {useEffect,useRef,useState} from "react";
import {ArrowUp,BookOpen,Check,ChevronDown,Copy,Download,FileText,Lightbulb,ListChecks,LoaderCircle,MessagesSquare,Network,Plus,Settings2,Sparkles,Square,X} from "lucide-react";
import { ask,buildPrompt,models,retrieve,DEFAULT_ASSISTANT_MODEL,type Evidence } from "./assistantEngine";
import {documentText,downloadMD,keepIdea,paperIds,saveReport,showError,topicDraft,type BaseProps,type Scope,type Turn} from "./assistantData";
import AnswerText from "./AnswerText";
import SourcePicker from "./SourcePicker";
import {defaultSources,sourceNames,type KnowledgeSources} from "./noteSources";
import AtlasSpaceEditor from "./AtlasSpaceEditor";
import "./assistant.css";

export const templates={
  "文献对比":"请按研究问题、核心假设、方法、数据、基线、评价指标和适用边界制作对比表，指出哪些实验结果不可直接比较。",
  "专题综述":"请按研究问题梳理这些工作的技术路线、关键证据、相互矛盾的发现与未解决问题，给出推荐阅读顺序。",
  "研究机会":"从失败案例、消融和假设中寻找 1–3 个可验证的研究问题。逐一给出依据、可能已有的近邻方案、强基线、最小实验、量化指标和停止条件。明确尚待查新。",
  "可行性分析":"我想验证的假设是「请填写」。请检查相近工作、关键依赖、数据与环境可得性、资源成本，优先找反例。设计最小对照实验和应停止投入的条件。",
  "智能分类":"请根据实际研究问题将有证据的论文归入少量区分清楚的研究方向。输出 Markdown 表格，表头为 | 材料编号 | 研究方向 | 依据与细粒度标签 |。每篇一行，材料编号填写该篇的 [n]。区分已有主题、建议拆分和新增主题，不为证据不足的论文猜测分类。",
  "自定义任务":""
};
export type Starter={text:string;time:number;balanced?:boolean};
type Props=BaseProps & Scope & {
  compact?:boolean;starter?:Starter;chatId?:string;selectChat?:(id:string)=>void;
  busy?:(pending:boolean)=>void;batch?:(text:string)=>void;pick?:(ids:string[])=>void;
};
type Plan={question:string;model:string;sources:Evidence[];prompt:string;notice:string;historyCount:number;sensitive:boolean};
// The active pane may include an edited note or a saved report. Only an
// unambiguous, enabled public source can attach a selection by default.
function paneSource(context:string):keyof KnowledgeSources | undefined {
  const view = /^PDF 版本 · [a-f0-9]{64}\n([^\n]+)/.exec(context)?.[1];
  if(!view || view.includes("编辑中"))return;
  if(view.startsWith("PDF 原文"))return "pdf";
  if(/^(?:博主|第三方)导读/.test(view))return "guide";
  if(/^论文(?:解析|精读)/.test(view))return "analysis";
}
const sourceKeys=Object.keys(sourceNames) as (keyof KnowledgeSources)[];
const selectionKey=(v:KnowledgeSources)=>sourceKeys.filter(k=>v[k]).join(",");
const suggestions=[
  "这些论文分别解决了什么问题？按主题给我一条阅读路线。",
  "哪些关键实验结论缺乏足够证据？",
  "比较这些工作的局限，找一个可以马上开始的小实验。"
];
function Result({turn,base,pick}:{turn:Turn;base:BaseProps;pick?:Props["pick"]}){
  const [saving,setSaving]=useState(false),[saved,mark]=useState(false);
  const [title,name]=useState(turn.question.split("\n")[0].slice(0,65));
  const [editing,edit]=useState(false),[topic,create]=useState(false);
  const ids=paperIds(turn);
  async function store(){
    setSaving(true);
    try {
      await saveReport(base,turn,title.trim());
      mark(true);edit(false);base.notify("已保存到 Atlas → 专题研究。");
    }catch(e){base.notify(showError(e))}finally{setSaving(false)}
  }
  return <div className="ai-turn">
    <div className="ai-user">{turn.question}</div>
    <div className="ai-attribution"><Sparkles size={16}/>{turn.model}<small>{turn.usage}</small></div>
    <AnswerText {...base} text={turn.answer} sources={turn.sources}/>
    <div className="ai-turn-actions">
      <button onClick={()=>edit(!editing)} disabled={saved}>{saved?<Check/>:<FileText/>}{saved?"已保存":"保存专题文档"}</button>
      <button onClick={()=>void keepIdea(base,turn).catch(e=>base.notify(showError(e)))}><Lightbulb/>存为选题</button>
      <button onClick={()=>create(true)}><Network/>建立专题 Atlas</button>
      {pick && <button onClick={()=>pick(ids)}><ListChecks/>选中来源论文</button>}
      <button title="导出 Markdown" aria-label="导出 Markdown" onClick={()=>downloadMD(title,documentText(turn,title))}><Download/></button>
    </div>
    {editing && <div className="ai-doc-save">
      <input aria-label="专题文档标题" value={title} onChange={e=>name(e.target.value)}/>
      <button className="primary" disabled={!title.trim()||saving} onClick={()=>void store()}>保存 Markdown</button>
    </div>}
    {topic && <AtlasSpaceEditor {...base} ids={ids} initialName={title.slice(0,32)}
      initialCategories={topicDraft(turn)} close={()=>create(false)}/>}
  </div>;
}
export default function AssistantChat(props:Props){
  const {ws,libraryId,ids,compact,starter,notify,change}=props;
  const [q,setQ]=useState(props.question??"");
  const [context,focus]=useState(props.context??"");
  const [edition,bindEdition]=useState(()=>props.context?.match(/PDF 版本 · ([a-f0-9]{64})/)?.[1]);
  const [withHistory,useHistory]=useState(true);
  const [model,setModel]=useState(()=>localStorage.getItem("desk-chat-model")||DEFAULT_ASSISTANT_MODEL);
  const [options,setOptions]=useState<string[]>([]);
  const [knowledge,setKnowledge]=useState(defaultSources);
  const [semantic,setSemantic]=useState(false),[balanced,balance]=useState(false);
  const pane=paneSource(context);
  const [attach,setAttach]=useState(!!pane);
  const allowed=!pane||knowledge[pane];
  const selected=sourceKeys.filter(k=>knowledge[k]);
  const scopeKey=selectionKey(knowledge);
  const [settings,configure]=useState(false);
  const [session,setSession]=useState(props.chatId??"");
  const [plan,setPlan]=useState<Plan>();
  const [error,warn]=useState(""),[phase,status]=useState("");
  const [unsaved,recover]=useState<Turn>();
  const active=useRef<AbortController|null>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const key=JSON.stringify(ids);
  const lastScope=useRef(key);
  const current=ws.chats?.find(c=>c.id===session && JSON.stringify(c.ids)===key);
  const turns=current?.turns??[];
  const reset=()=>{setSession("");props.selectChat?.("");setPlan(undefined);setQ("");warn("");recover(undefined);
    setKnowledge(defaultSources);focus("");setAttach(false)};
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(!starter)return;
    setQ(starter.text);setPlan(undefined);warn("");balance(!!starter.balanced);
    input.current?.focus();
  },[starter]);
  useEffect(()=>{
    const changed=lastScope.current!==key;
    if(changed || (props.chatId && session!==props.chatId)){
      focus("");bindEdition(undefined);setAttach(false);
      setKnowledge(v=>({...v,notes:false,ideas:false}));
      if(changed && context)setQ("");
    }
    lastScope.current=key;
    setSession(props.chatId??"");setPlan(undefined);warn("");recover(undefined);
  },[key,props.chatId]);
  useEffect(()=>{
    if(!scroll.current)return;
    if(plan)scroll.current.querySelector(".ai-plan")?.scrollIntoView({block:"start"});
    else if(turns.length)scroll.current.querySelector(".ai-turn:last-of-type")?.scrollIntoView({block:"start"});
  },[plan,turns.length,session]);
  const waiting=!!phase;
  const busy=(s:string)=>{status(s);props.busy?.(!!s)};
  async function inspect(){
    const question=q.trim();
    if(!question||!ids.length||!model.trim()||active.current)return;
    if(!selected.length){configure(true);warn("请至少勾选一种知识来源。");return;}
    const control=new AbortController();active.current=control;
    busy("检索当前文献");warn("");configure(false);
    try{
      let notice="";
      const hash=ids.length===1?edition:undefined;
      const attachment=allowed && attach ? context : "";
      const excerpt=attachment.replace(/PDF 版本 · [a-f0-9]{64}/g,"").trim();
      const sources=await retrieve(ws,ids,[question,excerpt.slice(-680)].filter(Boolean).join("\n"),{sources:knowledge,semantic,balanced:balanced||!!attachment,libraryId,hash,
        signal:control.signal,onStatus:(msg:string)=>{notice=msg}});
      if(control.signal.aborted)return;
      if(!sources.length)throw Error("没有找到相关证据。请调整检索词或范围，也可以在设置中开启均衡取材。");
      // An answer can incorporate material from prior turns. Require an exact
      // source selection and never carry private turns or page excerpts forward.
      const prior=withHistory ? turns.filter(t=>!t.sensitive &&
        (t.scopeKey??selectionKey(defaultSources))===scopeKey &&
        !t.sources.some(s=>s.kind==="个人笔记" || s.kind==="关联想法")).slice(-4):[];
      const history=prior.map(t=>"之前的问题："+t.question+"\n之前的回答（旧编号无效）："+t.answer).join("\n\n").slice(-6500);
      const prompt=buildPrompt(question,sources,history,attachment,knowledge.abstract);
      setPlan({question,model:model.trim(),sources,prompt,notice,historyCount:prior.length,
        sensitive:!!attachment || sources.some(s=>s.kind==="个人笔记" || s.kind==="关联想法")});
    }catch(e){if(!control.signal.aborted)warn(showError(e))}
    finally{active.current=null;busy("")}
  }
  async function run(){
    if(!plan||active.current)return;
    const control=new AbortController();active.current=control;
    busy("等待模型回答");warn("");
    try{
      const result=await ask(plan.prompt,plan.model,control.signal);
      if(!result.text.trim())throw Error("模型未返回可用文本。");
      const turn:Turn={time:Date.now(),scopeKey,model:plan.model,question:plan.question,sensitive:plan.sensitive,answer:result.text,sources:plan.sources,usage:result.usage};
      const id=current?.id??crypto.randomUUID();
      setPlan(undefined);setQ("");
      try {
        await change(d=>{
          if(ids.some(id=>!d.papers.some(p=>p.id===id)))throw Error("文献已合并，无法写回原会话。");
          const list=d.chats??=[];
          const prior=list.find(c=>c.id===id);
          if(prior)list.splice(list.indexOf(prior),1);
          list.unshift({id,ids,turns:[...(prior?.turns??[]),turn]});
        });
        setSession(id);props.selectChat?.(id);
        try{localStorage.setItem("desk-chat-model",plan.model)}catch{/* optional preference */}
      }catch(e){recover(turn);warn("回答未归档，请先导出 Markdown。"+showError(e))}
    }catch(e){setPlan(undefined);warn(control.signal.aborted?"已停止等待。上游可能已接收请求，未自动重试。":showError(e))}
    finally{active.current=null;busy("")}
  }
  const command=/批量.*(?:解析|精读)|(?:全部|逐篇|每篇|批量).*(?:解析|精读)|生成.*分析文档/.test(q);
  const local=plan?.model.startsWith("ollama:");
  return <section className="ai-chat" aria-label="文献问答">
    <header><strong><MessagesSquare/>文献问答</strong>
      <small>{ids.length} 篇</small>
      <button className="ai-mini ai-source-toggle" aria-label="知识来源" aria-expanded={settings}
        title={selected.map(k=>sourceNames[k]).join("、") || "选择知识来源"} disabled={waiting}
        onClick={()=>configure(!settings)}>来源 {selected.length}/{sourceKeys.length}</button>
      <button className="ai-mini" aria-label="新对话" title="新对话" disabled={waiting} onClick={reset}><Plus/></button>
      <button className="ai-mini" aria-pressed={settings} disabled={waiting} onClick={()=>configure(!settings)} aria-label="问答设置" title="问答设置"><Settings2/></button>
    </header>
    {settings && <section className="ai-options">
      <SourcePicker value={knowledge} disabled={waiting} onChange={v=>{setKnowledge(v);setPlan(undefined);warn("")}}/>
      <div><input value={model} list={"chat-models-"+!!compact} onChange={e=>{setModel(e.target.value);setPlan(undefined)}} aria-label="问答模型"/>
        <datalist id={"chat-models-"+!!compact}>{[...new Set([DEFAULT_ASSISTANT_MODEL,...options])].map(m=><option key={m}>{m}</option>)}</datalist>
        <button onClick={()=>void models().then(values=>{setOptions(values);notify("找到 "+values.length+" 个模型")}).catch(e=>warn(showError(e)))}>读取模型</button></div>
      <small>本机网关 127.0.0.1:3425 · 本机模型使用 ollama:模型名</small>
      <div>{[["本机向量检索",semantic,setSemantic],["均衡取材",balanced,balance],["附上最近对话",withHistory,useHistory]].map(row=>{
        const [label,value,setter]=row as [string,boolean,(v:boolean)=>void];
        return <label key={label}><input type="checkbox" checked={value} onChange={e=>{setter(e.target.checked);setPlan(undefined)}}/>{label}</label>;
      })}</div>
      <small>仅附来源选择相同的最近 4 轮。含私人资料或页面摘录的回答不带入后续问题。</small>
    </section>}
    <div className="ai-dialog-scroll" ref={scroll}>
      {!turns.length&&!unsaved&&!plan&&!waiting&&<div className="ai-welcome">
        <div className="ai-mark"><Sparkles size={29}/></div>
        <h2>{compact?"围绕当前材料提问":"从文献里找答案"}</h2>
        <p>{ids.length?"先查找研究证据，再核对来源、追问和整理专题。":"在文献来源中勾选一篇或多篇论文，也可以全选当前筛选结果。"}</p>
        {(compact?["详细解释这段内容的技术原理。","核对这段结论的原文与实验条件。","哪些假设值得做一个最小实验？"]:suggestions)
          .map((s,i)=><button key={s} disabled={!ids.length} onClick={()=>{setQ(s);balance(i!==1);input.current?.focus()}}><span>{s}</span><ArrowUp/></button>)}
      </div>}
      {turns.map(t=><Result key={t.time} turn={t} base={props} pick={props.pick}/>)}
      {unsaved&&<Result turn={unsaved} base={props}/>}
      {plan&&<section className="ai-plan">
        <h3><BookOpen/>发送前核对</h3><p>{plan.question}</p>
        <small>{plan.model} · {local?"本机 Ollama":"本机网关可能转发至上游并计费"} · 1 次请求 · 历史 {plan.historyCount} 轮</small>
        <p>从 {ids.length} 篇中取材 {new Set(plan.sources.map(s=>s.paperId)).size} 篇。回答仅覆盖下列材料。{plan.notice}</p>
        <small>本轮取材 · {[...new Set(plan.sources.map(s=>s.kind))].join("、")}{plan.sensitive && " · 含私人资料或选文，请展开核对"}</small>
        <AnswerText {...props} sources={plan.sources}/>
        <details><summary>完整发送内容 · {plan.prompt.length.toLocaleString()} 字符</summary><pre>{plan.prompt}</pre></details>
        <div className="ai-actions">
          <button disabled={waiting} onClick={()=>setPlan(undefined)}>返回编辑</button>
          <button onClick={()=>void navigator.clipboard.writeText(plan.prompt).then(()=>notify("已复制提示词和材料")).catch(()=>warn("请展开完整发送内容手动复制。"))}><Copy/>复制给其他 AI</button>
          <button className="primary" disabled={waiting} onClick={()=>void run()}>确认发送并回答</button>
        </div>
      </section>}
    </div>
    <footer>
      {error&&<p role="alert">{error}</p>}
      {edition && !context && <small>限当前附件版本 · {edition.slice(0,10)}</small>}
      {context&&<details className="ai-context"><summary>{allowed&&attach?"已附当前材料":"未附当前材料"} · {context.length} 字符</summary>
        <label><input type="checkbox" checked={allowed&&attach} disabled={waiting||!allowed}
          onChange={e=>{setAttach(e.target.checked);setPlan(undefined)}}/>附上当前材料</label>
        {!allowed && pane && <small>请先勾选「{sourceNames[pane]}」。</small>}
        <pre>{context}</pre><button disabled={waiting} onClick={()=>{focus("");setPlan(undefined)}}><X/>移除材料</button></details>}
      {waiting?<div className="ai-busy"><LoaderCircle/>{phase}<button onClick={()=>active.current?.abort()}><Square/>停止</button></div>:
      !plan && <div className="ai-compose">
        <textarea aria-label="提问" rows={3} ref={input} value={q} onChange={e=>setQ(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void inspect()}}}
          placeholder={turns.length?"继续追问…":"输入问题，Enter 检索，Shift + Enter 换行"}/>
        <div>
          <button title={model} onClick={()=>configure(!settings)}><span>{model.split("/").at(-1)}</span><ChevronDown/></button>
          {props.batch&&command&&<button onClick={()=>props.batch?.(q.trim())} disabled={!ids.length}>配置批量精读</button>}
          <button className="primary" aria-label="检索并预览" title="检索并预览" disabled={!q.trim()||!ids.length||!model.trim()||!selected.length} onClick={()=>void inspect()}><ArrowUp/></button>
        </div>
      </div>}
    </footer>
  </section>;
}

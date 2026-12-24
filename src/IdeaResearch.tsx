import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FlaskConical, Search, X } from "lucide-react";
import type { Idea } from "./ideaFiles";
import { downloadMD } from "./assistantData";
import "./ideaResearch.css";

type Props={library:string;idea:Idea;openPdf:(hash:string,page:number,quote?:string)=>void};
const fields={hypothesis:"核心假设",baseline:"强基线",experiment:"最小实验",metrics:"评价指标",stop:"停止条件"};
const decisions=["待评估","继续推进","调整假设","暂时搁置","已否决"];
type Revision={run:string;created:number;decision:string;question:string;title:string};
type Clue={key:string;hash:string;title:string;source:string;section:string;locator:string;text:string;
  page:number|null;quote:string;verification:string};
type Draft=Record<keyof typeof fields,string> & {decision:string;reason:string};
type RecordData=Revision & Draft & {
  generatedAt:number;scanned:number;matched:number;terms:string[];gaps:string[];risks:string[];queries:string[];
  support:Clue[];counter:Clue[];markdown:string;
  related:{hash:string;title:string;year?:number;terms:string[];method:string;methodSource:string;
    conditions:string;benchmark:string;metric:string;result:string}[];
};
const sourceNames:Record<string,string>={analysis:"AI 精读",overview:"概览",abstract:"摘要",guide:"第三方导读",classify:"快速分类",digest:"导读增强 · 未读全文",value:"价值初筛"};
const aliases:[RegExp,string[]][]=[
  [/起点|轨迹|中间状态/,["随机起点","初始状态","trajectory","initial state","state reset"]],
  [/意图|许愿|模糊|不明确|澄清/,["模糊指令","意图理解","澄清","ambiguous","clarification","user intent"]],
  [/颜色|色调|黑白|灰度|配色/,["灰度","颜色","grayscale","color shift","visual perturbation"]],
  [/记忆|历史|小模型/,["历史记忆","小模型","memory","action history","small model"]],
  [/接管|纠错|多轮|反馈|再下|协作/,["接管","多轮","用户反馈","takeover","multi-turn","user feedback"]],
  [/训练|强化学习|准确率|哪一部分/,["消融","能力迁移","ablation","transfer","curriculum"]],
  [/终止|误停|未完成|主动结束/,["提前终止","停止判定","premature termination","early stopping","completion detection"]],
  [/短命令|下一个|子目标|长程/,["子目标","任务切换","subgoal","task switching","long horizon"]],
];
function initial(idea:Idea){
  const text=[idea.question,idea.title,idea.original].join(" ");
  const preset=aliases.filter(([re])=>re.test(text)).flatMap(([,words])=>words);
  const extra=preset.length ? [] : Array.from(new Intl.Segmenter("zh",{granularity:"word"}).segment(text))
    .filter(s=>s.isWordLike && s.segment.length>=2 && !/^(如何|可以|一个|是否|通过|这些|模型|研究|任务|关于|进行|一种|the|and|this)$/i.test(s.segment))
    .map(s=>s.segment).slice(0,8);
  return [...new Set([...idea.tags,...preset,...extra])].slice(0,20).join("、");
}
async function request<T>(action:string,params:object):Promise<T>{
  const res=await fetch("/api/knowledge/ideas/"+action,{method:"POST",cache:"no-store",redirect:"error",
    headers:{"Content-Type":"application/json","X-Research-Workspace":"knowledge-ideas"},body:JSON.stringify(params)});
  if (!res.headers.get("content-type")?.includes("application/json")) throw Error("请启动或更新研读台本机服务。");
  const data=await res.json();
  if (!res.ok) throw Error(data.error || "本机研究档案读取失败。");
  return data;
}
function Clues({items,openPdf}:{items:Clue[];openPdf:Props["openPdf"]}){
  return items.length ? items.map(c=><div key={c.key} className="ir-clue">
    <b>{c.title}</b>
    <small>{sourceNames[c.source] || c.source} · {c.section || c.locator} · {c.verification==="matched"?"短引唯一命中":"原文待核对"}</small>
    <p>{c.text}</p>
    {c.quote && <blockquote>{c.quote}</blockquote>}
    {c.page && c.verification!=="unverified" && <button onClick={()=>openPdf(c.hash,c.page!,c.verification==="matched"?c.quote:undefined)}>回查第 {c.page} 页</button>}
  </div>) : <p>本次未提取到相应线索。</p>;
}

function ResearchDialog({library,idea,openPdf,close}:Props & {close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [question,ask]=useState(idea.question || idea.title || idea.original);
  const [terms,keywords]=useState(()=>initial(idea));
  const [history,versions]=useState<Revision[]>([]);
  const [record,show]=useState<RecordData>();
  const [draft,setDraft]=useState<Draft>();
  const [busy,lock]=useState(true);
  const [error,warn]=useState("");
  const [message,note]=useState("");
  const identity={library,idea:idea.id};
  const changed=!!draft && !!record && (Object.keys(draft) as (keyof Draft)[]).some(k=>draft[k]!==record[k]);
  const leave=()=>!changed || window.confirm("实验或判断还未保存。放弃这些修改吗？");
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    let active=true;
    request<{items:Revision[];errors:string[]}>("list",{library,idea:idea.id}).then(data=>{
      if (!active) return;
      versions(data.items);
      if (data.errors.length) warn(data.errors.length+" 个档案校验未通过，已跳过。");
    }).catch(e=>active && warn(e.message)).finally(()=>active && lock(false));
    return ()=>{active=false;el.close()};
  },[library,idea.id]);
  async function act(action:"read"|"analyze"|"save",run?:string){
    if (busy || (action!=="save" && !leave())) return;
    lock(true);warn("");note("");
    try {
      const args=action==="analyze" ? {question,title:idea.title,
        terms:terms.split(/[\n,，、;；]+/).map(v=>v.trim()).filter(Boolean),experiment:idea.experiment || ""} :
        action==="save" ? {run,...draft} : {run};
      const r=await request<RecordData>(action,{...identity,...args});
      show(r);
      const {hypothesis,baseline,experiment,metrics,stop,decision,reason}=r;
      setDraft({hypothesis,baseline,experiment,metrics,stop,decision,reason});
      ask(r.question);keywords(r.terms.join("、"));
      if (action!=="read"){
        versions(v=>[{run:r.run,created:r.created,title:r.title,decision:r.decision,question:r.question},...v]);
        note(action==="save"?"已保存新版本，旧稿仍可查阅。":"已保存本次筛查与实验草案。");
      }
    } catch(e){ warn((e as Error).message) }
    finally {lock(false)}
  }
  return <dialog ref={ref} className="ir-dialog" aria-label="想法查新与实验设计" onCancel={e=>{
    e.preventDefault();if (!busy && leave()) close();
  }}>
    <header><h2><FlaskConical size={19}/>想法查新与实验设计</h2>
      <select aria-label="历史版本" disabled={busy || !history.length} value={record?.run || ""}
        onChange={e=>{if(e.target.value) void act("read",e.target.value)}}>
        <option value="" disabled>历史版本 · {history.length}</option>
        {history.map((v,i)=><option value={v.run} key={v.run}>第 {history.length-i} 版 · {new Date(v.created).toLocaleString()} · {v.decision}</option>)}
      </select>
      <button aria-label="关闭" disabled={busy} onClick={()=>{if(leave())close()}}><X size={17}/></button>
    </header>
    <div className="ir-scroll">
      <section>
        <h3>{idea.title}</h3>
        <label>研究问题<textarea value={question} onChange={e=>ask(e.target.value)} rows={2} disabled={busy}/></label>
        <label>检索词<textarea aria-label="检索词" rows={2} placeholder="以顿号分隔，可混用中文、英文和短语"
          value={terms} disabled={busy} onChange={e=>keywords(e.target.value)}/></label>
        <div className="ir-row"><button className="primary" disabled={busy || !question.trim() || !terms.trim()}
          onClick={()=>void act("analyze")}><Search size={16}/>查找相关论文</button>
          <small>本库任一词命中即纳入。每次检索单独存档，保留想法原稿。</small></div>
      </section>
      {record && draft && <>
        <section>
          <h3>相关工作 · 本库 {record.scanned} 篇中命中 {record.matched} 篇</h3>
          <p>{record.question}</p>
          <small>索引于 {new Date(record.generatedAt).toLocaleString()} · {record.terms.join("、")}</small>
          <small>展示 {record.related.length} 篇。词面匹配只能提供线索，不能确认创新性或证明假设。</small>
          {record.related.map(p=><details key={p.hash}>
            <summary>{p.title} {p.year || ""}</summary>
            <small>命中 {p.terms.join("、")}</small>
            {p.method && <p><b>方法</b>　{p.method}　{sourceNames[p.methodSource] || p.methodSource}</p>}
            <p>{[p.benchmark,p.conditions,p.metric,p.result].filter(Boolean).join(" · ")}</p>
            <button onClick={()=>openPdf(p.hash,1)}>查看原文</button>
          </details>)}
        </section>
        <section>
          <h3>证据回查</h3>
          <small>按结果和局限性措辞筛选。请回查实验条件与引文上下文，核实证据方向。</small>
          <div className="ir-split">
            <div><h4>支持候选 · {record.support.length}</h4><Clues items={record.support} openPdf={openPdf}/></div>
            <div><h4>反例与边界候选 · {record.counter.length}</h4><Clues items={record.counter} openPdf={openPdf}/></div>
          </div>
        </section>
        <section>
          <h3>差异、风险与外部查新</h3>
          {[...record.gaps,...record.risks].map((s,i)=><p key={i}>{s}</p>)}
          <details><summary>查看外部检索式</summary>
            <small>仅点击链接后才会将对应检索式交给 arXiv。请先检查是否含有私人想法。</small>
            {record.queries.map((q,i)=><p key={i}>{q}　<a target="_blank" rel="noreferrer"
              href={"https://arxiv.org/search/?searchtype=all&query="+encodeURIComponent(q)}>在 arXiv 查新 ↗</a></p>)}
          </details>
        </section>
        <section>
          <h3>实验草案与判断</h3>
          <small>本地规则提供实验起点，优先保留已写的最小实验。样本量与停止阈值需自行校准。</small>
          {(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label key={k}>{fields[k]}
            <textarea rows={k==="experiment"?4:2} value={draft[k]} disabled={busy} maxLength={16000}
              onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}
          <label>当前判断<select disabled={busy} value={draft.decision}
            onChange={e=>setDraft({...draft,decision:e.target.value})}>{decisions.map(v=><option key={v}>{v}</option>)}</select></label>
          <label>判断依据<textarea rows={3} disabled={busy} value={draft.reason} maxLength={16000}
            placeholder="记录文献证据、查新链接或实验反馈，说明为什么做出这个决定。"
            onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
        </section>
      </>}
    </div>
    <footer>
      {error ? <span role="alert">{error}</span> : <small role="status">{busy?"正在读取或保存本机档案…":changed?"有未保存的修改":message || "仅使用本地资料，无模型调用。"}</small>}
      {record && draft && <>
        <button disabled={busy || changed} onClick={()=>downloadMD(record.title+"-研究档案",record.markdown)}><Download size={16}/>导出 Markdown</button>
        <button className="primary" disabled={busy || !changed} onClick={()=>void act("save",record.run)}>保存新版本</button>
      </>}
    </footer>
  </dialog>;
}

export default function IdeaResearch(props:Props){
  const [open,set]=useState(false);
  return <>
    <button className="ir-open" onClick={()=>set(true)}><FlaskConical size={16}/>分析此想法</button>
    {open && createPortal(<ResearchDialog {...props} close={()=>set(false)}/>,document.body)}
  </>;
}

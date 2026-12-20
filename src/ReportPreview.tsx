import {useEffect,useMemo,useRef,useState} from "react";
import {Download,Send,Square} from "lucide-react";
import {ask} from "./assistantEngine";
import {downloadMD,showError,type Turn} from "./assistantData";
import {modelReport,selectedSources,synthesisPrompt,type ModelPlan,type Reply} from "./modelReport";

type Props={
  plan:ModelPlan;
  reset:()=>void;
  complete:(report:Turn & {title:string})=>void;
  busy:(sending:boolean)=>void;
  onProgress:()=>void;
};

export default function ReportPreview({plan,reset,complete,busy,onProgress}:Props){
  const {batches,config,local}=plan;
  const [done,record]=useState<Reply[]>([]);
  const [index,select]=useState(0);
  const [sending,send]=useState(false),[error,warn]=useState("");
  const active=useRef<AbortController|null>(null),attempts=useRef(0);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(!sending&&!done.length)return;
    const warnOnLeave=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",warnOnLeave);
    return ()=>window.removeEventListener("beforeunload",warnOnLeave);
  },[sending,done.length]);
  const multi=batches.length>1;
  const summary=useMemo(()=>multi&&done.length===batches.length?
    synthesisPrompt(batches,done.map(r=>r.text),config):undefined,[multi,done,batches,config]);
  const next=summary||batches[done.length];
  const displayed=summary||batches[index];
  const remaining=summary?1:batches.length-done.length;
  const requestCount=batches.length+Number(multi);
  const chars=summary?.prompt.length??batches.slice(done.length).reduce((n,b)=>n+b.prompt.length,0);
  const analyzed=local.sources.filter(s=>s.kind==="深度解析").length;
  const thin=local.sources.filter(s=>s.kind==="仅题录").length;
  const missing=local.sources.filter(s=>s.kind==="缺少所选材料").length;
  const label=summary?"汇总报告":multi?"分批分析":"研究分析";
  async function execute(){
    if(active.current||!next)return;
    const controller=new AbortController();
    active.current=controller;send(true);busy(true);warn("");
    const finished=done.slice();
    try {
      for(let i=0;i<remaining;i++){
        controller.signal.throwIfAborted();
        if(!summary)select(finished.length);
        const batch=summary||batches[finished.length];
        attempts.current++;
        const reply=await ask(batch.prompt,config.model,controller.signal);
        if(!reply.text.trim())throw Error("本次没有收到有效文本。");
        if(!summary)finished.push(reply);
        if(summary||!multi){
          const result=modelReport(plan,finished,summary?{batch:summary,reply}:undefined,attempts.current);
          complete({...result,title:config.title});
          return;
        }
        onProgress();record(finished.slice());
      }
      // The final request contains new model output. Always stop for its own preview.
    }catch(e){
      const message=controller.signal.aborted?"已停止，正在处理的请求可能仍计费。":showError(e);
      warn(message+" 已保留成功批次，没有自动重试。再次发送前请核对调用记录。");
    }finally{
      active.current=null;send(false);busy(false);
    }
  }
  function draft(){
    const partial=modelReport(plan,done,undefined,attempts.current);
    downloadMD(config.title+"-分批草稿",partial.answer);
  }
  return <>
    <div className="lr-preview">
      <div className="lr-plan">
        <strong>{label} · {local.sources.length} 篇 · {config.model}</strong>
        <div>取材范围 · {selectedSources(config.sources)}</div>
        {(config.sources.notes||config.sources.ideas)&&<div><strong>已选私人资料。请逐批核对，发送后可能进入模型回答和保存的报告。</strong></div>}
        <div>{config.fullReading?"附加可用研读稿正文":"提取逐篇要点"} · 待发送 {chars.toLocaleString()} 字符。有精读稿 {analyzed} 篇{thin?"，仅题录 "+thin+" 篇":""}{missing?"，缺少所选材料 "+missing+" 篇":""}。{multi?
          "方案共 "+requestCount+" 次请求，含 "+batches.length+" 批分析和 1 次汇总。已完成 "+done.length+" 批。":"本次 1 次请求。"}
          {attempts.current>0&&" 已尝试 "+attempts.current+" 次。"}</div>
        <div>{config.model.startsWith("ollama:")?"本机 Ollama。":"本机网关可能转发到上游并计费。"}
          {summary?"请核对下方将发送的分批结论。":multi?"本次只发送剩余分批材料，汇总前需再次确认。":"只发送以下文本。"}
          {summary?.shortened?" 有 "+summary.shortened+" 批超出汇总份额，仅保留首尾。":""}
          {summary&&!summary.ids.length?" 本批材料没有可核对的论文编号，建议先下载草稿核对。":""}</div>
      </div>
      <div className="lr-switch">
        {multi&&!summary?<select aria-label="预览批次" value={index} onChange={e=>select(+e.target.value)}>
          {batches.map((b,i)=><option key={i} value={i}>第 {i+1} 批 · {b.ids.length} 篇{done[i]?" · 已完成":""}</option>)}
        </select>:<strong>{summary?"汇总提示词与分批结论":"提示词与逐篇材料"}</strong>}
        <small>{displayed.prompt.length.toLocaleString()} 字符</small>
      </div>
      <pre key={summary?"final":index} tabIndex={0}>{displayed.prompt}</pre>
      <small>确认前可返回调整。发送期间请保留本页面，关闭或刷新会丢失未保存的内容。中止、超时或失败后不自动重发。</small>
    </div>
    {error&&<div role="alert">{error}</div>}
    <div className="lr-footer">
      {sending?<><div role="status">{summary?"正在生成总报告…":"正在分析第 "+(done.length+1)+" / "+batches.length+" 批…"}
        <progress max={requestCount} value={done.length}/></div>
        <button onClick={()=>active.current?.abort()}><Square/>停止发送</button></>:<>
        <button onClick={reset}>返回调整</button>
        {done.length>0&&<button onClick={draft}><Download/>下载分批草稿</button>}
        <button className="primary" onClick={()=>void execute()}><Send/>
          {error?"确认重试"+(summary?"汇总":"剩余 "+remaining+" 批"):summary?"确认发送并汇总":multi?"确认发送 "+remaining+" 批":"确认发送并分析"}
        </button>
      </>}
    </div>
  </>;
}

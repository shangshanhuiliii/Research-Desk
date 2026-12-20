import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Download, Plug, RefreshCw } from "lucide-react";
import { downloadMD } from "./assistantData";
import "./agentDesk.css";

type Task = {task:string; topic:string; total:number; processed:number; completed:boolean};
type Config = {
  toml:string; json:string; task?:string;
  prompts:{title:string;text:string}[];
  tasks:Task[];
};
type Probe = {version:string; tools:number; prompts:number; papers:number; generatedAt:number; task?:string};
type Report = Task & {
  library:string; generatedAt:number; reviewed:number; verified:number;
  high:number; indirect:number; insufficient:number; findings:number; revision:number; markdown:string;
};

async function request<T extends {task?:string}>(
  action:"config"|"check"|"report", library:string, task:string, signal:AbortSignal,
):Promise<T> {
  const offline="无法连接研读台本机服务，请检查服务后刷新。";
  if (!["localhost","127.0.0.1","[::1]"].includes(location.hostname)) throw Error(offline);
  const res=await fetch("/api/knowledge/agent/"+action,{
    method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
    headers:{"Content-Type":"application/json","X-Research-Workspace":"knowledge-agent"},
    body:JSON.stringify({library,task:task || undefined}),
  }).catch(()=>{throw Error(offline)});
  if (!res.headers.get("content-type")?.includes("application/json")) throw Error(offline);
  const data=await res.json();
  if (!res.ok) throw Error(data.error || offline);
  if ((data.task || "")!==task || (data.library && data.library!==library)) throw Error("返回的研究范围已变化，请刷新。");
  return data;
}

function CopyText({label,text,primary=false}:{label:string;text:string;primary?:boolean}) {
  const [result,show]=useState("");
  async function copy(){
    try {await navigator.clipboard.writeText(text);show("已复制")}
    catch {show("请选中上面的内容手动复制。")}
  }
  return <div className="ad-row">
    <button className={primary?"primary":""} onClick={()=>void copy()}>
      {result==="已复制"?<Check/>:<Copy/>}{label}
    </button>
    <small role="status">{result}</small>
  </div>;
}

function SelfCheck({library,task}:{library:string;task:string}) {
  const [status,set]=useState<Probe>();
  const [error,warn]=useState("");
  const [busy,wait]=useState(false);
  const running=useRef<AbortController | undefined>(undefined);
  useEffect(()=>()=>running.current?.abort(),[]);
  async function test(){
    const controller=running.current=new AbortController();
    wait(true);set(undefined);warn("");
    try {
      const value=await request<Probe>("check",library,task,controller.signal);
      if (!controller.signal.aborted) set(value);
    } catch(e) {
      if (!controller.signal.aborted) warn((e as Error).message);
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return <div>
    <div className="ad-row">
      <button disabled={busy} onClick={()=>void test()}><Plug/>{busy?"正在自检…":"连接自检"}</button>
      <small>只测试本机 MCP 服务，不调用模型。</small>
    </div>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status" className="ad-success">本机自检通过 · {status.version} · {status.tools} 个工具 · {status.prompts} 个提示词<br/>
      索引含 {status.papers} 篇，更新于 {new Date(status.generatedAt).toLocaleString()}</p>}
  </div>;
}

function AgentReport({library,task}:{library:string;task:string}) {
  const [report,show]=useState<Report>();
  const [error,warn]=useState("");
  const [refresh,bump]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    request<Report>("report",library,task,signal)
      .then(r=>{if(!signal.aborted) show(r)})
      .catch(e=>{if(!signal.aborted) warn(e.message)});
    return ()=>controller.abort();
  },[library,task,refresh]);
  const resume="请继续研读台当前已授权的研究任务 "+task+"。用 desk_task_status 确认任务编号、修订号与筛查分母，尚未筛完时通过 desk_task_step 分批推进。用 desk_task_queue 的 pending 查看待研判项。按论文核查原文和反例，注明版本、物理页码和短引。仅用最新修订号向此任务追加有依据的 desk_task_review 和 desk_task_finding，保留不确定项。最后查看 desk_task_report 并总结覆盖情况、分歧与可执行的最小实验。";
  return <section>
    <div className="ad-row">
      <h4>任务研判记录</h4>
      <button disabled={!report && !error} onClick={()=>{show(undefined);warn("");bump(refresh+1)}}><RefreshCw/>刷新报告</button>
    </div>
    {error ? <p role="alert">{error}</p> : !report ? <small role="status">正在读取报告…</small> : <>
      <b>{report.topic} · 修订 {report.revision}</b>
      <dl className="ad-metrics">{[
        ["初筛",report.processed+" / "+report.total],["已研判",report.reviewed+" / "+report.total],
        ["短引核对",report.verified],["高度相关",report.high],["间接相关",report.indirect],
        ["证据不足",report.insufficient],["专题发现",report.findings],
      ].map(([key,n])=><div key={key}><dt>{key}</dt><dd>{n}</dd></div>)}</dl>
      <small>任务索引时间 {new Date(report.generatedAt).toLocaleString()}。短引匹配后仍需核实论文结论。</small>
      <details><summary>查看 Markdown 报告</summary>
        <pre tabIndex={0}>{report.markdown}</pre>
      </details>
      <button onClick={()=>downloadMD(report.topic+"-研判-"+report.revision,report.markdown)}><Download/>下载 Markdown</button>
      <details><summary>查看续研指令</summary><p>{resume}</p></details>
      <CopyText label="复制续研指令" text={resume}/>
    </>}
  </section>;
}

function Connection({library,task,config}:{library:string;task:string;config:Config}) {
  const [format,setFormat]=useState<"toml"|"json">("toml");
  return <>
    <section>
      <div className="ad-row">{(["toml","json"] as const).map(k=>
        <button key={k} aria-pressed={format===k} onClick={()=>setFormat(k)}>
          {k==="toml"?"Codex TOML":"通用 JSON"}
        </button>)}
      </div>
      <pre tabIndex={0} aria-label="MCP 配置">{config[format]}</pre>
      <CopyText key={format} label={task?"复制任务配置":"复制只读配置"} text={config[format]} primary/>
      <small>{format==="toml"?"把配置合并到 Codex 的 config.toml 中。":"把当前服务合并到客户端的 mcpServers 配置中。"}
        保留其他服务，保存后重新加载客户端。</small>
      <SelfCheck library={library} task={task}/>
    </section>
    {task && <AgentReport library={library} task={task}/>}
    <section>
      <h4>研究提示词</h4>
      <small>选择一个起点，复制并修改问题，再发给已连接的 Agent。</small>
      {config.prompts.map(p=><details key={p.title}>
        <summary>{p.title}</summary><p>{p.text}</p>
        <CopyText label="复制提示词" text={p.text}/>
      </details>)}
    </section>
  </>;
}

function Settings({library}:{library:string}){
  const [tasks,store]=useState<Task[]>([]);
  const [task,choose]=useState("");
  const [config,load]=useState<Config>();
  const [refresh,bump]=useState(0);
  const [error,warn]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    request<Config>("config",library,task,signal).then(data=>{
      if (signal.aborted) return;
      store(data.tasks);load(data);
    }).catch(e=>{if(!signal.aborted) warn(e.message)});
    return ()=>controller.abort();
  },[library,task,refresh]);
  function reset(value:string) {
    load(undefined);warn("");choose(value);bump(refresh+1);
  }
  return <div id="agent-desk" className="ad-root">
    <div className="ad-row">
      <h4>本机 MCP 接入</h4>
      <button onClick={()=>reset(task)}><RefreshCw/>刷新配置</button>
    </div>
    <p>默认只读当前库的研究材料，排除私人笔记。外部客户端能看到工具返回的内容，包括论文原文，请只连接可信客户端。</p>
    <label>访问范围
      <select value={task} onChange={e=>reset(e.target.value)}>
        <option value="">当前文献库 · 只读</option>
        {tasks.map(t=><option key={t.task} value={t.task}>
          任务 · {t.topic}（已筛 {t.processed}/{t.total} · {t.task.slice(0,8)}）
        </option>)}
      </select>
    </label>
    {task ? <p className="ad-notice">在客户端启用此任务配置后，Agent 可检索当前库、继续此任务的初筛并读写该任务的研判记录。仅在此处切换范围不会更改客户端权限。停止授权请在客户端移除该任务配置并重新加载。</p>
      : config && <small>{tasks.length?"如需续研，在上方选择单个任务生成专属配置。":"还没有研究任务。可在「Atlas → 知识卡 → 全覆盖研究」创建。"}</small>}
    {error ? <p role="alert">{error}</p> : config ? <Connection library={library} task={task} config={config}/> :
      <small role="status">正在读取配置…</small>}
  </div>;
}

function Toggle({library}:{library:string}){
  const [open,setOpen]=useState(false);
  return <div className="ad-entry">
    <button disabled={!library} aria-expanded={open} aria-controls={open?"agent-desk":undefined}
      onClick={()=>setOpen(!open)}><Plug/>连接科研 Agent{open?<ChevronUp/>:<ChevronDown/>}</button>
    {open && <Settings library={library}/>}
  </div>;
}

// Changing libraries always closes task access and drops any outstanding response.
export default function AgentDesk({libraryId}:{libraryId:string}){
  return <Toggle key={libraryId} library={libraryId}/>;
}

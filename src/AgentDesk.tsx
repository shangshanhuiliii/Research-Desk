import { useEffect, useRef, useState } from "react";
import { Activity, Circle, Globe, History, Library, Monitor, Square, Check, ChevronDown, ChevronUp, Copy, Download, Plug, RefreshCw } from "lucide-react";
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

async function request<T>(
  action:"config"|"check"|"report"|"audit"|TunnelAction, library:string, task:string, signal:AbortSignal,
  params?:{tunnelId:string;key?:string},
):Promise<T> {
  const offline="无法连接研读台本机服务，请检查服务后刷新。";
  if (!["localhost","127.0.0.1","[::1]"].includes(location.hostname)) throw Error(offline);
  const res=await fetch("/api/knowledge/agent/"+action,{
    method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
    headers:{"Content-Type":"application/json","X-Research-Workspace":"knowledge-agent"},
    body:JSON.stringify({library,task:task || undefined,...params}),
  }).catch(()=>{throw Error(offline)});
  if (!res.headers.get("content-type")?.includes("application/json")) throw Error(offline);
  const data=await res.json();
  if (!res.ok) throw Error(data.error || offline);
  if ((data.task || "")!==task || ((action!=="check" || data.library) && data.library!==library)) throw Error("返回的研究范围已变化，请刷新。");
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
  return <>
    <section>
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
    </section>
    {error ? <p role="alert">{error}</p> : config ? <Connection library={library} task={task} config={config}/> :
      <small role="status">正在读取配置…</small>}
  </>;
}


type TunnelAction="tunnel"|"start"|"stop"|"doctor";
type Tunnel = {
  library:string; installed:boolean; hasKey:boolean; otherLibrary:boolean;
  running:boolean; ready:boolean; polling:boolean; discovered:boolean; verified:boolean;
  tunnelId?:string; message?:string; checked?:boolean;
};
type AuditItem = {
  at:number; tool:string; connection:"local"|"tunnel"; ok:boolean; durationMs:number;
  papers:{hash:string;title:string}[]; paperCount:number;
};

const toolNames:Record<string,string>={
  desk_stats:"查看库概况",desk_list:"列出文献",desk_search:"检索文献",desk_read:"读取原文或研读材料",
  desk_paper:"读取题录",desk_cards:"读取知识卡",desk_evidence:"检索证据",desk_compare:"对照文献",
  desk_duplicates:"检查重复",desk_related:"查找相关论文",desk_task_status:"读取任务",desk_task_step:"任务初筛",
  desk_task_queue:"查看研判队列",desk_task_material:"读取任务资料",desk_task_review:"保存研判",
  desk_task_finding:"记录专题发现",desk_task_report:"获取报告",
};
function Audit({library}:{library:string}){
  const [items,setItems]=useState<AuditItem[]>();
  const [source,filter]=useState("all");
  const [refresh,bump]=useState(0);
  const [error,warn]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    request<{library:string;items:AuditItem[]}>("audit",library,"",signal)
      .then(result=>{if(!signal.aborted) setItems(result.items)})
      .catch(e=>{if(!signal.aborted) warn(e.message)});
    return ()=>controller.abort();
  },[library,refresh]);
  const visible=items?.filter(x=>source==="all" || x.connection===source);
  return <section>
    <div className="ad-row">
      <h4>最近的工具调用</h4>
      <button disabled={!items&&!error} onClick={()=>{warn("");setItems(undefined);bump(refresh+1)}}>
        <RefreshCw/>刷新记录
      </button>
    </div>
    <small>每库保留最近 100 条。只记录工具、来源、时间、耗时、结果和关联版本，不记录提问、正文、密钥或自检。</small>
    <div className="ad-row">
      {([["all","全部"],["local","本机"],["tunnel","隧道"]] as const).map(([id,label])=>
        <button key={id} aria-pressed={source===id} onClick={()=>filter(id)}>{label}</button>)}
      <small role="status">{visible ? visible.length+" 条" : !error&&"正在读取…"}</small>
    </div>
    {error && <p role="alert">{error}</p>}
    {visible && !visible.length && <p className="ad-empty">此范围内暂无调用记录。</p>}
    {visible?.map((item,n)=><article key={item.at+"-"+n} className="ad-log">
      <div className="ad-row">
        <strong>{toolNames[item.tool]||item.tool}</strong>
        <span className={"ad-badge"+(item.ok?"":" ad-failed")}>{item.ok?"成功":"失败"}</span>
        <small>{item.connection==="tunnel"?"隧道":"本机"} · {item.durationMs} ms</small>
      </div>
      <small>{new Date(item.at).toLocaleString()} · {item.tool}</small>
      {!!item.papers.length && <details>
        <summary>关联 {item.paperCount??item.papers.length} 个版本{item.paperCount>item.papers.length?"（显示前 "+item.papers.length+" 个）":""}</summary>
        <ul>{item.papers.map(p=><li key={p.hash}>{p.title || "题名不可用"} <small>{p.hash.slice(0,12)}</small></li>)}</ul>
      </details>}
    </article>)}
  </section>;
}

const testPrompt="请只调用研读台的 desk_stats 一次，告诉我文献总数和索引更新时间。无需读取任何论文正文。";
function ChatGPTConnection({library}:{library:string}){
  const [state,set]=useState<Tunnel>();
  const [tunnelId,edit]=useState("");
  const keyInput=useRef<HTMLInputElement>(null);
  const [busy,wait]=useState<TunnelAction>();
  const [error,warn]=useState("");
  const active=useRef<AbortController | undefined>(undefined);
  async function run(action:TunnelAction){
    active.current?.abort();
    const controller=active.current=new AbortController();
    const {signal}=controller;
    const auth=action==="start" || action==="doctor";
    const params=auth?{tunnelId:tunnelId.trim(),key:keyInput.current?.value.trim() || undefined}:undefined;
    if (auth && keyInput.current) keyInput.current.value="";
    wait(action);warn("");
    try{
      const data=await request<Tunnel>(action,library,"",signal,params);
      if(!signal.aborted){
        set(data);
        if(data.tunnelId && data.running && !data.otherLibrary) edit(data.tunnelId);
      }
    }catch(e){
      if(!signal.aborted) warn((e as Error).message);
    }finally{if(!signal.aborted) wait(undefined)}
  }
  useEffect(()=>{
    void run("tunnel");
    return ()=>active.current?.abort();
  },[library]);
  useEffect(()=>{
    if(!state?.running||busy||error)return;
    const timer=window.setTimeout(()=>void run("tunnel"),4000);
    return ()=>window.clearTimeout(timer);
  },[state,busy,error]);
  const running=state?.running && !state.otherLibrary;
  const stage=error?"状态待核对":!state?"正在检查…":state.otherLibrary?"其他库使用中":!state.installed?"未安装客户端":
    !running?"未启动":!state.polling?"等待隧道响应":state.verified?"已验证调用":state.discovered?"已发现工具":"等待网页接入";
  const disable=!state?.installed || !!busy || !tunnelId.trim() || state.otherLibrary;
  return <>
    <section>
      <div className="ad-row">
        <h4>OpenAI 安全隧道</h4>
        <span className="ad-badge" role="status">{stage}</span>
        <button disabled={!!busy} onClick={()=>void run("tunnel")}><RefreshCw/>刷新状态</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {state && !state.otherLibrary && !error && running &&
        <div className="ad-progress">{[
          ["客户端就绪",state.ready],["隧道轮询",state.polling],["工具发现",state.discovered],["调用验证",state.verified]
        ].map(([title,ok])=><span key={String(title)} className={ok?"ad-ok":""}>
          {ok?<Check/>:<Circle/>}{title}
        </span>)}</div>}
      {state?.message && !error && <p className="ad-notice">{state.message}</p>}
      {state?.otherLibrary ? <p>另一个文献库已开启隧道。请切回该库停止隧道，再授权当前库。</p>
        : running ? <>
          {state.tunnelId && <small>{state.tunnelId}</small>}
          <div className="ad-row">
            <button disabled={!!busy} onClick={()=>void run("stop")}><Square/>停止隧道</button>
            <small>关闭页面或切换文献库不会停止隧道。</small>
          </div>
        </> : state && !state.installed &&
          <p>请从 <a href="https://github.com/openai/tunnel-client/releases/latest" target="_blank" rel="noreferrer">官方发布页 ↗</a> 获取客户端，解压至项目的 <code>.local/openai-tunnel/tunnel-client.exe</code>，然后刷新状态。</p>}
      <small>网页仅可查询当前库，不能写入任务或笔记。工具返回的论文内容将发送到 OpenAI。<a href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels/" target="_blank" rel="noreferrer">查看官方说明 ↗</a></small>
    </section>
    {state && !running && !state.otherLibrary && <section>
      <h4>1　连接当前库</h4>
      <p>在 <a href="https://platform.openai.com/settings/organization/tunnels" target="_blank" rel="noreferrer">OpenAI Platform ↗</a> 创建专用隧道，关联目标 ChatGPT 工作区。先确认网页有添加自定义 MCP 服务器的权限。</p>
      <label>隧道 ID<input aria-label="隧道 ID" disabled={!!busy} autoComplete="off" spellCheck={false}
        placeholder="tunnel_…" value={tunnelId} onChange={e=>edit(e.currentTarget.value)}/></label>
      <label>隧道运行密钥<input aria-label="隧道运行密钥" ref={keyInput} type="password" autoComplete="new-password"
        placeholder={state.hasKey?"留空使用本机 CONTROL_PLANE_API_KEY":"输入专用运行密钥"} disabled={!!busy}
        onCopy={e=>e.preventDefault()} onCut={e=>e.preventDefault()}/></label>
      <small>使用有 Tunnels Read + Use 权限的<a href="https://platform.openai.com/settings/organization/api-keys" target="_blank" rel="noreferrer">专用密钥 ↗</a>。提交后清空输入框，研读台不会保存密钥。诊断后如需启动，请再次填写或使用本机环境变量。</small>
      <div className="ad-row">
        <button disabled={disable} onClick={()=>void run("doctor")}><Activity/>{busy==="doctor"?"诊断中…":"运行诊断"}</button>
        <button className="primary" disabled={disable} onClick={()=>void run("start")}><Plug/>{busy==="start"?"正在启动…":"启动只读隧道"}</button>
      </div>
      <small>启动即授权所选隧道查询此库。请确保只有预期的人员和工作区能够使用它。</small>
    </section>}
    {state && !state.otherLibrary && <section>
      <h4>2　验证 ChatGPT 网页端</h4>
      <p>在 <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">ChatGPT 插件 ↗</a> 点「＋ → 添加自定义 MCP 服务器」，连接方式选 Tunnel，选中同一隧道，核对权限后创建并安装。新建对话，用 @ 选择研读台并发送下方指令。</p>
      <p className="ad-notice">{testPrompt}</p>
      <CopyText label="复制测试指令" text={testPrompt}/>
      <small>仅客户端就绪无法确认网页连通。请核对网页答复和「调用记录」中的隧道请求。</small>
    </section>}
  </>;
}

function Center({libraryId,libraryName}:{libraryId:string;libraryName?:string}){
  const [page,select]=useState("local");
  return <div id="agent-desk" className="ad-root">
    <div className="ad-caption"><Library/><strong>{libraryName||"当前文献库"}</strong><small>· {libraryId.slice(0,8)}</small></div>
    <div className="ad-nav" role="group" aria-label="连接方式与记录">
      {([["local","本机与 Codex",Monitor],["tunnel","ChatGPT 网页版",Globe],["audit","调用记录",History]] as const)
        .map(([id,label,Icon])=><button key={id} aria-pressed={page===id} onClick={()=>select(id)}>
          <Icon/>{label}
        </button>)}
    </div>
    {page==="local"?<Settings library={libraryId}/>:page==="tunnel"?<ChatGPTConnection library={libraryId}/>:<Audit library={libraryId}/>}
  </div>;
}

export function AgentCenter({libraryId,libraryName}:{libraryId:string;libraryName?:string}){
  return libraryId?<Center key={libraryId} libraryId={libraryId} libraryName={libraryName}/>:<p>请先打开一个文献库。</p>;
}

function Toggle({library}:{library:string}){
  const [open,setOpen]=useState(false);
  return <div className="ad-entry">
    <button disabled={!library} aria-expanded={open} aria-controls={open?"agent-desk":undefined}
      onClick={()=>setOpen(!open)}><Plug/>连接科研 Agent{open?<ChevronUp/>:<ChevronDown/>}</button>
    {open && <AgentCenter libraryId={library}/>}
  </div>;
}

// Changing libraries always closes task access and drops any outstanding response.
export default function AgentDesk({libraryId}:{libraryId:string}){
  return <Toggle key={libraryId} library={libraryId}/>;
}

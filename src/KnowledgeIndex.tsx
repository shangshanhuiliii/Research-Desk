import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, HardDrive, RefreshCw } from "lucide-react";
import AgentDesk from "./AgentDesk";
import type { useKnowledgeMirror } from "./knowledgeSync";

type Status = {
  running:boolean;
  error?:string;
  stats:null|{
    papers:number; versions:number; copies:number; libraries:number;
    generatedAt:number; issues:number;
    mirrors:{libraryId:string;revision:string}[];
  };
};

async function maintenance(start:boolean, signal:AbortSignal):Promise<Status> {
  const offline = "无法读取全库索引状态，请检查本机服务。";
  if (!["127.0.0.1","localhost","[::1]"].includes(location.hostname)) throw Error(offline);
  const response = await fetch("/api/knowledge/maintenance",{
    method:start ? "POST" : "GET", body:start ? "{}" : undefined,
    headers:{"X-Research-Workspace":"knowledge-maintenance","Content-Type":"application/json"},
    signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),cache:"no-store",redirect:"error",
  }).catch(()=>{throw Error(offline)});
  if (!response.headers.get("content-type")?.includes("application/json")) throw Error(offline);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || offline);
  return data;
}

// Mounted only while expanded. Closing this panel stops polling, never the job.
function IndexStatus({id,revision,disabled}:{id:string;revision?:string;disabled:boolean}) {
  const [status,setStatus] = useState<Status>();
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState("");
  const request = useRef<AbortController | undefined>(undefined);
  async function load(start=false) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setBusy(true);
    setError("");
    try {
      const next = await maintenance(start,controller.signal);
      if (!controller.signal.aborted) setStatus(next);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "请刷新状态。");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  useEffect(()=>{
    void load();
    return ()=>request.current?.abort();
  },[]);
  useEffect(()=>{
    if (!status?.running) return;
    const timer = window.setTimeout(()=>void load(),2500);
    return ()=>window.clearTimeout(timer);
  },[status]);
  const stats = status?.stats;
  const current = stats?.mirrors.find(m=>m.libraryId===id)?.revision === revision;
  return <div id="knowledge-index" style={{marginTop:12,padding:14,background:"var(--soft)",borderRadius:8}}>
    <div role="status" style={{fontSize:14,lineHeight:1.7}}>
      {stats ? <>
        <strong>去重后 {stats.papers} 篇</strong> · {stats.versions} 个 PDF 版本 · {stats.libraries} 个库
        <div className="status-message">上次更新 {new Date(stats.generatedAt).toLocaleString()}
          {stats.issues>0 && " · "+stats.issues+" 项待核查"}</div>
      </> : status && "尚未建立全库索引。"}
      {status?.running ? <div>正在后台更新，可关闭设置。请保持本机服务运行。</div>
        : !status && busy ? "正在读取索引状态…"
        : !revision ? <div>请先同步当前库。</div>
        : stats && <div style={{color:"var(--accent)"}}>{current
          ? "当前库快照已纳入索引。"
          : "索引尚未包含当前库的最新快照，请更新全库索引。"}</div>}
      {(error || status?.error) && <div role="alert">{error || status?.error}</div>}
    </div>
    <p style={{marginTop:8}}>在本机为所有文献库建立检索索引，排除个人笔记和项目，不调用模型。</p>
    <div className="inline-tools" style={{flexWrap:"wrap"}}>
      <button disabled={!revision || disabled || !status || !!error || busy || status.running}
        onClick={()=>void load(true)}><RefreshCw />更新全库索引</button>
      {!status?.running || error ? <button disabled={busy} onClick={()=>void load()}>刷新状态</button> : null}
    </div>
  </div>;
}

type Props = {id:string; mirror:ReturnType<typeof useKnowledgeMirror>; disabled:boolean};
export function KnowledgeIndex({id,mirror,disabled}:Props) {
  const [open,setOpen] = useState(false);
  return <>
    <h3>Agent 知识库</h3>
    <p>打开文献库或保存修改后，题录、标签和第三方导读会自动同步至本机。个人笔记和项目单独保存，不进入默认检索。</p>
    <div className="inline-tools" style={{flexWrap:"wrap"}}>
      <button disabled={!id || mirror.syncing || disabled} onClick={mirror.sync}>
        <HardDrive />同步当前库
      </button>
      <button aria-expanded={open} aria-controls={open ? "knowledge-index" : undefined} onClick={()=>setOpen(!open)}>
        全库索引{open ? <ChevronUp /> : <ChevronDown />}
      </button>
    </div>
    <div role="status" className="status-message" style={{marginTop:8}}>{mirror.message}</div>
    {open && <IndexStatus id={id} revision={mirror.revision} disabled={disabled} />}
    <AgentDesk libraryId={id}/>
  </>;
}

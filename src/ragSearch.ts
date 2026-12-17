import { useEffect, useMemo, useRef, useState } from "react";
import type { Paper, Workspace } from "./model";
import { listEmbeddingModels, type EmbeddingModel } from "./ragApi";
import { rankPapers, searchDataset, type IdeaRow } from "./ragRanking";
import type { WorkerTask, SearchReport } from "./ragSearch.worker";
import { currentId } from "./storage";
export type { IdeaRow, RagHit } from "./ragRanking";

interface Session {
  worker: Worker;
  version: string;
}
function preferredModel(models: EmbeddingModel[], preferred: string) {
  return models.find((m) => m.name === preferred) ??
    models.find((m) => /bge-m3|qwen3-embedding|embeddinggemma|multilingual/i.test(m.name)) ??
    models[0];
}

export function useIdeaSearch(ws: Workspace, papers: Paper[], query: string, enabled: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [preferred, setPreferred] = useState(() => localStorage.getItem("ydt-embedding-model") || "");
  const [catalog, setCatalog] = useState<{models:EmbeddingModel[]; message:string; loading:boolean}>({
    models:[], message:"", loading:false,
  });
  const [session, setSession] = useState<Session>();
  const [failure, setFailure] = useState("");
  const [received, setReceived] = useState<{session:Session; report:SearchReport}>();
  const latest = useRef(ws);
  latest.current = ws;
  const corpus = useMemo(() => {
    if (!enabled) return "";
    // Text pages are append-only for a content-addressed PDF. A note edit or
    // reading-state save clones the workspace but doesn't invalidate a search.
    return JSON.stringify(ws.papers.filter((p) => !p.inbox).map((p) => [
      p.id, p.title, p.authors, p.year, p.abstract, p.tags, p.category, p.manualSummary, p.aiSummary?.text,
      p.files.map((hash) => [hash, ws.files[hash]?.texts.length, ws.files[hash]?.indexing, p.readings?.[hash]?.revision]),
    ]));
  }, [ws.files, ws.papers, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setCatalog({models:[], message:"", loading:true});
    void listEmbeddingModels(controller.signal).then((models) => {
      if (!controller.signal.aborted) setCatalog({models, loading:false,
        message:models.length ? "" : "本机没有可用的语义检索模型。"});
    }).catch((error) => {
      if (!controller.signal.aborted) setCatalog({models:[], loading:false,
        message:error instanceof Error ? error.message : "无法连接本机模型。"});
    });
    return () => controller.abort();
  }, [enabled, attempt]);
  const embedding = preferredModel(catalog.models, preferred);
  const version = JSON.stringify([attempt, embedding?.name, embedding?.digest, corpus]);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let worker: Worker | undefined;
    const workspace = latest.current;
    const confirmed = workspace.papers.filter((p) => !p.inbox);
    setFailure("");
    setReceived(undefined);
    void currentId().then((library) => {
      if (disposed) return;
      worker = new Worker(new URL("./ragSearch.worker.ts", import.meta.url), {type:"module"});
      const running = {worker, version};
      worker.onmessage = (e: MessageEvent<SearchReport>) => {
        if (!disposed) setReceived({session:running, report:e.data});
      };
      worker.onerror = () => {
        if (!disposed) {
          worker?.terminate();
          setFailure("本机检索任务中断，可以重新连接。");
        }
      };
      const files: Workspace["files"] = {};
      for (const p of confirmed) for (const hash of p.files) {
        if (workspace.files[hash]) files[hash] = workspace.files[hash];
      }
      worker.postMessage({kind:"start", library, papers:confirmed, files, model:embedding} satisfies WorkerTask);
      setSession(running);
    }).catch((error) => {
      if (!disposed) setFailure(error instanceof Error ? error.message : "无法启动本机检索。");
    });
    return () => { disposed = true; worker?.terminate(); };
  }, [enabled, version]);

  const candidates = useMemo(() => papers.filter((p) => !p.inbox), [papers]);
  const ids = useMemo(() => candidates.map((p) => p.id), [candidates]);
  const text = query.trim();
  const key = JSON.stringify([text, ids]);
  useEffect(() => {
    if (!enabled || !session || session.version !== version || failure) return;
    session.worker.postMessage({kind:"query", key, text, ids} satisfies WorkerTask);
  }, [session, version, enabled, failure, key]);
  const report = enabled && received && received.session === session && session?.version === version &&
    received.report.key === key ? received.report : undefined;
  const rows = useMemo((): IdeaRow[] => {
    if (!enabled) return [];
    if (!text) return candidates.map((paper) => ({paper, hits:[], readingHits:[], score:0}));
    const matches = failure ? rankPapers(searchDataset(candidates, ws.files), ids, text, new Map()) : report?.rows ?? [];
    const byId = new Map(candidates.map((p) => [p.id, p]));
    return matches.flatMap((match) => {
      const paper = byId.get(match.id);
      return paper ? [{paper, hits:match.hits, readingHits:match.readingHits, score:match.score}] : [];
    });
  }, [report, candidates, ws.files, failure, text, ids, enabled]);
  const fileStates = useMemo(() => {
    let pending = 0, failed = 0;
    const hashes = new Set(candidates.flatMap((p) => p.files));
    for (const hash of hashes) {
      if (ws.files[hash]?.indexing === "pending") pending++;
      else if (ws.files[hash]?.indexing === "error" || !ws.files[hash]) failed++;
    }
    return {pending, failed};
  }, [ws.files, candidates]);
  const status: string[] = [];
  if (failure || !embedding || report?.queryError || (report?.indexError && !report.indexed)) {
    status.push("当前仅关键词检索");
    const why = failure || report?.queryError || report?.indexError || catalog.message;
    if (why) status.push(why);
    else if (catalog.loading) status.push("正在连接本机模型");
  } else if (report) {
    status.push(report.indexing || report.indexError
      ? "语义索引已完成 " + report.indexed + "/" + report.total + " 段，结果可能不完整"
      : "本机语义与关键词检索 · " + report.total + " 段已建立索引");
    if (report.asking) status.push("正在分析研究想法");
    if (report.indexError) status.push(report.indexError);
  } else status.push("正在读取本机语义索引");
  if (fileStates.pending) status.push(fileStates.pending + " 份附件正在提取正文");
  if (fileStates.failed) status.push(fileStates.failed + " 份附件的正文索引不完整");
  return {
    rows, status:status.join(" · "), busy:enabled && !failure &&
      (catalog.loading || !report || report.asking || report.indexing || fileStates.pending > 0),
    models:catalog.models, model:embedding?.name || "",
    setModel(name:string) {localStorage.setItem("ydt-embedding-model", name); setPreferred(name);},
    retry() {setAttempt((n) => n + 1);},
  };
}

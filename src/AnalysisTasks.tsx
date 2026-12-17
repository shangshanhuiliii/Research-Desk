import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CirclePause, FileText, History, ScanText, Send, X } from "lucide-react";
import type { Change, Workspace } from "./model";
import { analysisApi, dispatchAnalysis, saveAnalysis, type Preview, type Receipt } from "./analysisClient";
import "./analysis-tasks.css";

type Props = {
  libraryId: string; ws: Workspace; change: Change; ids: string[];
  onClose: () => void; notify: (message: string) => void;
};
type Settings = {
  baseUrl: string; model: string; custom: string; limit: number; concurrency: number;
  selection: Record<string, string>;
};
type Progress = { status: string; reason?: string };
const simple: Settings = {
  baseUrl: "http://127.0.0.1:3425", model: "zhouliu/auto/horizon-og-sol",
  custom: "", limit: 1, concurrency: 1, selection: {},
};
function settings(key: string): Settings {
  try { return { ...simple, ...JSON.parse(localStorage.getItem(key) || "{}") }; }
  catch { return simple; }
}
function message(error: unknown) {
  return error instanceof Error ? error.message : "请检查本机服务和磁盘空间。";
}
const names = { completed: "已返回", review: "待核查", failed: "失败" };

export default function AnalysisTasks({ libraryId, ws, ids, onClose, change, notify }: Props) {
  const storageKey = "ydt-analysis:" + libraryId;
  const dialog = useRef<HTMLDialogElement>(null);
  const pause = useRef(false);
  const busy = useRef(false);
  const [config, setConfig] = useState(() => settings(storageKey));
  const [sources, setSources] = useState(() => ids.length ? ids : Object.keys(config.selection));
  const [hashes, setHashes] = useState(config.selection);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [template, setTemplate] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [repeats, setRepeats] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<Receipt[]>([]);
  const [reading, setReading] = useState<Receipt>();
  const [records, setRecords] = useState(!sources.length);
  const [activity, setActivity] = useState("");
  const [notice, setNotice] = useState("");
  const [pausing, setPausing] = useState(false);
  const { model, baseUrl, concurrency, limit } = config;
  const prompt = config.custom || template;
  const papers = useMemo(() => ws.papers.filter(p => sources.includes(p.id) && p.files.length), [sources, ws.papers]);
  const files = papers.map(p => {
    const hash = [hashes[p.id], ws.reading[p.id]?.hash].find(h => p.files.includes(h)) || p.files[0];
    return { paperId: p.id, hash, pages: ws.files[hash].pages, repeat: repeats[hash] };
  });
  const ready = preview?.files.filter(f => !f.blocked).slice(0, preview.limit) || [];
  const stale = preview && (preview.files.length !== files.length ||
    preview.files.some((p, i) => p.hash !== files[i].hash));
  const total = (key: "input_tokens" | "output_tokens") =>
    history.reduce((sum, r) => sum + (r.usage?.[key] ?? 0), 0).toLocaleString();
  const stored = Object.keys(config.selection).filter(id => ws.papers.some(p => p.id === id));
  const hasPrevious = stored.some(id => !sources.includes(id));

  async function refresh() {
    setHistory(await analysisApi<Receipt[]>("history/" + libraryId));
  }
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    void Promise.all([
      analysisApi<{prompt: string}>("prompt").then(r => setTemplate(r.prompt)),
      refresh(),
    ]).catch(error => setNotice(message(error)));
    return () => { pause.current = true; modal.close(); };
  }, [libraryId]);

  function reset(changes: Partial<Settings> = {}) {
    setConfig(current => ({ ...current, ...changes }));
    setPreview(undefined);
    setProgress({});
    setNotice("");
  }
  async function perform(title: string, task: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setActivity(title);
    setNotice("");
    try { await task(); }
    catch (error) { setNotice(message(error)); }
    finally { setActivity(""); busy.current = false; }
  }
  async function connect() {
    const response = await analysisApi<{models: string[]}>("models", { baseUrl });
    setModels(response.models);
    setNotice("本机网关返回 " + response.models.length + " 个模型。" +
      (response.models.includes(model) ? "已找到当前模型。" : "请核对所填的模型标识。"));
  }
  async function inspect() {
    const selection = Object.fromEntries(files.map(f => [f.paperId, f.hash]));
    const next = { ...config, selection };
    const plan = await analysisApi<Preview>("preview", {
      libraryId, baseUrl, model, prompt,
      files: files.map(({ hash, pages, repeat }) => ({ hash, pages, repeat })),
      limit: Math.min(limit, files.length),
    });
    localStorage.setItem(storageKey, JSON.stringify(next));
    setConfig(next);
    setHashes(selection);
    setPreview(plan);
    setProgress({});
    if (!plan.files.some(f => !f.blocked)) setNotice("选中的版本已有调用记录。默认跳过，重新发送需逐篇选择后再预览。");
  }
  function update(hash: string, state: Progress) {
    setProgress(current => ({ ...current, [hash]: state }));
  }
  async function run() {
    if (!preview || stale || !ready.length) return;
    pause.current = false;
    setPausing(false);
    let completed = 0;
    await dispatchAnalysis(ready, concurrency, () => pause.current, async file => {
      update(file.hash, { status: "处理中" });
      try {
        const paperId = files.find(f => f.hash === file.hash)!.paperId;
        const state = await saveAnalysis(libraryId, ws, change, file.hash, paperId, preview);
        if (state.status === "已完成") completed++;
        update(file.hash, state);
      } catch (error) {
        update(file.hash, { status: "待核查", reason: message(error) + " 请先查看调用记录，未自动重发。" });
      }
    });
    if (pause.current) {
      for (const file of ready) {
        setProgress(current => current[file.hash] ? current : { ...current, [file.hash]: { status: "已暂停" } });
      }
    }
    setPausing(false);
    setPreview(undefined);
    setRepeats({});
    setNotice((pause.current ? "队列已暂停。" : "本轮结束。") + "已保存 " + completed +
      " 篇。再预览可继续处理剩余论文，已有记录的附件会自动跳过。");
    await refresh();
  }
  async function restore(row: Receipt) {
    const paper = ws.papers.find(p => p.files.includes(row.hash));
    if (!paper) throw new Error("文献库中找不到该附件版本。");
    const state = await saveAnalysis(libraryId, ws, change, row.hash, paper.id, { receipt: row.id });
    if (state.status === "已完成") notify("已从本机记录恢复解析稿，旧稿保留在历史目录。");
    else setNotice(state.reason || "请核对原始回答。");
  }

  return <dialog className="analysis-tasks" ref={dialog} aria-label="解析任务"
    onCancel={e => { e.preventDefault(); if (!busy.current) onClose(); }}>
    <header>
      <h2>解析任务</h2>
      <button aria-pressed={!records} disabled={!!activity} onClick={() => { setRecords(false); setNotice(""); }}>
        <ScanText /> 论文精读
      </button>
      <button aria-pressed={records} disabled={!!activity}
        onClick={() => { setRecords(true); void perform("读取记录", refresh); }}>
        <History /> 调用记录
      </button>
      <button className="at-close" aria-label="关闭解析任务" disabled={!!activity} onClick={onClose}><X /></button>
    </header>
    <section className="at-scroll">
      {records ? <>
        <p>当前库共 {history.length} 次 · 已报告输入 {total("input_tokens")}，输出 {total("output_tokens")} Token。
          累计耗时 {history.reduce((s,r)=>s + r.seconds, 0).toFixed(1)} 秒。已返回表示网关收到完整回答，保存状态请查看研读文档。</p>
        {!history.length && <p className="at-quiet">暂无调用记录。请在文献库选择需要精读的论文。</p>}
        {history.map(row => {
          const paper = ws.papers.find(p => p.files.includes(row.hash));
          return <article key={row.id}>
            <div className="at-entry">
              <div>
                <strong>{paper?.title || row.hash}</strong>
                <small>{new Date(row.started).toLocaleString()} · {row.model} · {row.seconds.toFixed(1)} 秒</small>
                <small>附件 {row.hash.slice(0, 10)} · 模板 {row.version.slice(0, 10)} · 输入 {row.usage?.input_tokens ?? "—"} / 输出 {row.usage?.output_tokens ?? "—"} Token</small>
                {row.error && <p>{row.error}</p>}
              </div>
              <span>{names[row.status]}</span>
              {row.hasText && <button disabled={!!activity} onClick={() => {
                if (reading?.id === row.id) return setReading(undefined);
                void perform("读取回答", async () => setReading(await analysisApi<Receipt>("history/" + libraryId + "/" + row.id)));
              }}>{reading?.id === row.id ? "收起" : "原始回答"}</button>}
            </div>
            {reading?.id === row.id && <>
              <pre>{reading.text}</pre>
              {row.status === "completed" && paper && <button disabled={!!activity}
                onClick={() => void perform("保存解析稿", () => restore(row))}>用此回答恢复解析稿并归档旧稿</button>}
            </>}
          </article>;
        })}
      </> : <>
        <fieldset disabled={!!activity}>
          {!preview && <>
            <div className="at-grid">
              <label>本机网关<input value={baseUrl} onChange={e => { reset({ baseUrl: e.target.value }); setModels([]); }}/></label>
              <label>Responses 模型<input list="at-models" value={model} onChange={e => reset({ model: e.target.value })}/></label>
              <datalist id="at-models">{models.map(m => <option key={m} value={m}/>)}</datalist>
              <button onClick={() => void perform("检查连接", connect)}>检查连接</button>
            </div>
            <details>
              <summary>精读提示词 · {config.custom ? "自定义" : "文件模板"}</summary>
              <textarea aria-label="精读提示词" rows={9} value={prompt} onChange={e => reset({ custom: e.target.value })} />
              <button onClick={() => reset({ custom: "" })}>还原文件模板</button>
            </details>
            <div className="at-budget">
              <label>本轮请求上限 <input type="number" min="1" value={limit || ""} onChange={e => reset({ limit: Number(e.target.value) })}/></label>
              <label>并发 <input type="number" min="1" max="4" value={concurrency || ""} onChange={e => reset({ concurrency: Number(e.target.value) })}/></label>
            </div>
            <p>当前列表共 {files.length} 篇。每篇发送一份完整 PDF 和提示词，网关可能转发给上游并计费。刷新或暂停后需要手动继续。</p>
            {hasPrevious && <button onClick={() => { setSources(stored); setHashes(config.selection); reset(); }}>继续上次的列表（{stored.length} 篇）</button>}
          </>}
          {preview && <div className="at-inspect">
            <strong>{preview.model}</strong>
            <small>{preview.endpoint} · 模板 {preview.version.slice(0, 10)}</small>
            <p>本次仅发送下方标为「将发送」的 {ready.length} 份 PDF 及下列提示词。每份单独请求，文件名统一为 paper.pdf。不附带个人笔记或旧稿。网关可能转发并计费。</p>
            <details><summary>完整提示词</summary><pre>{preview.prompt}</pre></details>
          </div>}
          {papers.map((paper, i) => {
            const file = files[i], hash = file.hash;
            const planned = preview?.files[i];
            const state = progress[hash];
            const status = state?.status || (planned?.blocked ? "已跳过 · " + names[planned.status!]
              : ready.some(f => f.hash === hash) ? "将发送" : "待处理");
            return <article className="at-entry" key={paper.id}>
              <FileText />
              <div>
                <strong>{paper.title}</strong>
                {paper.files.length > 1 && !preview
                  ? <select aria-label={"附件版本 " + paper.title} value={hash} onChange={e => {
                    setHashes({ ...hashes, [paper.id]: e.target.value }); reset();
                  }}>{paper.files.map(h => <option key={h} value={h}>{ws.files[h].name}</option>)}</select>
                  : <small>{ws.files[hash].name}</small>}
                <small>{file.pages} 页 · SHA-256 {preview ? hash : hash.slice(0, 12)}</small>
                {state?.reason && <p>{state.reason}</p>}
                {planned?.blocked && planned.previous && <button onClick={() => {
                  setRepeats({ ...repeats, [hash]: planned.previous! }); reset();
                }}>允许此篇重新计费，再次预览</button>}
                {repeats[hash] && <small>已允许重新发送此版本，旧稿会归档。</small>}
              </div>
              <span>{status === "已完成" && <Check/>}{status}</span>
            </article>;
          })}
          {!files.length && <p className="at-quiet">请先在文献库选择论文或筛选出要处理的结果。</p>}
        </fieldset>
      </>}
    </section>
    <footer>
      <small role="status">{activity || (stale && "附件已变化，请返回重新预览。") || notice || (records ? "仅从本机读取记录" : "仅在确认发送时提交论文。不会自动重试。")}</small>
      {!records && (activity === "正在解析"
        ? <button disabled={pausing} onClick={() => { pause.current = true; setPausing(true); }}>
            <CirclePause />{pausing ? "等待当前请求完成" : "暂停队列"}
          </button>
        : preview
        ? <>
            <button onClick={() => reset()}>返回调整</button>
            <button className="primary" disabled={stale || !ready.length || !!activity} onClick={() => void perform("正在解析", run)}>
              <Send/>确认发送 {ready.length} 份 PDF
            </button>
          </>
        : <button className="primary" disabled={!!activity || !files.length || !model.trim() || !prompt.trim() ||
              !Number.isInteger(limit) || limit < 1 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4}
              onClick={() => void perform("生成预览", inspect)}>预览发送内容</button>)}
    </footer>
  </dialog>;
}

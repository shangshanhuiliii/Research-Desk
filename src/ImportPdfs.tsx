import { useEffect, useRef, useState } from "react";
import type { CompanionPlan } from "./companionNotes";
import { ArrowRight, BookOpen, Copy, FileUp, FolderOpen, HardDrive, Inbox, Upload } from "lucide-react";
import { localLibraryPath } from "./localFiles";
import { currentId, syncLibraryFiles } from "./storage";
import "./import-pdfs.css";
import { usePublications } from "./publications";

interface Props {
  children?:import("react").ReactNode;
  busy: boolean;
  drag: boolean;
  result: string;
  pairPlan?: CompanionPlan & {library:{name:string}};
  existing: number;
  matches: string[];
  stage: string;
  onPreview: (files: File[])=>void;
  onConfirm: ()=>void;
  onCancel: ()=>void;
  interrupted: boolean;
  pending: number;
  onPick: () => void;
  onFolder: () => void;
  onInbox: () => void;
  onDismissInterrupted: () => void;
}

export default function ImportPdfs({
  children,
  busy,
  drag,
  result,
  pairPlan, existing, matches, stage, onPreview, onConfirm, onCancel,
  interrupted,
  pending,
  onPick,
  onFolder,
  onInbox,
  onDismissInterrupted,
}: Props) {
  const publications=usePublications();
  const paired = useRef<HTMLInputElement|null>(null);
  const [path, setPath] = useState("");
  const [pathUnavailable, setPathUnavailable] = useState(false);
  const [syncing, setSyncing] = useState(true);
  const [syncError, setSyncError] = useState("");
  const [retry, setRetry] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState("");
  useEffect(() => {
    let cancelled = false;
    setSyncing(true);
    setSyncError("");
    setCopyFeedback("");
    setPathUnavailable(false);
    void currentId().then(localLibraryPath).then((value) => {
      if (!cancelled) setPath(value);
    }).catch(() => {
      if (cancelled) return;
      setPath("");
      setPathUnavailable(true);
    });
    void syncLibraryFiles().then((failures) => {
      if (!cancelled && failures)
        setSyncError(failures + " 份 PDF 暂未存入本机文件夹，请重试。");
    }).catch(() => {
      if (!cancelled) setSyncError("整理 PDF 文件夹时出错，请重试。");
    }).finally(() => {
      if (!cancelled) setSyncing(false);
    });
    return () => { cancelled = true; };
  }, [retry]);

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(path);
      setCopyFeedback("已复制文件夹路径。");
    } catch {
      setCopyFeedback("请选中文件夹路径并手动复制。");
    }
  }

  return (
    <main className="page import-page">
      <header className="page-title">
        <div>
          <h1>导入 PDF</h1>
          <p>添加本地论文，随后在收集箱核对信息并确认入库。</p>
        </div>
      </header>
      <div className="import-page-grid">
        <section className="import-drop-panel" data-drag={drag} aria-labelledby="import-drop-title">
          <span className="import-drop-icon"><Upload aria-hidden="true" /></span>
          <h2 id="import-drop-title">{drag ? "松开以导入 PDF" : "拖入 PDF 文件"}</h2>
          <p>可一次导入多篇论文。选择文件夹时会收集其中的 PDF。</p>
          <label><input type="checkbox" checked={publications.auto}
            onChange={e=>publications.setAuto(e.target.checked)}/> 新论文自动查询发表信息</label>
          <small>启用后通过题名、作者或编号查询公开题录。不会上传 PDF、解析或笔记。</small>
          {publications.progress.running && <small role="status">发表信息查询 {publications.progress.done}/{publications.progress.total}，可在 Atlas 查看或停止。</small>}
          {!publications.progress.running && publications.progress.failed>0 &&
            <small role="status">上次发表查询有 {publications.progress.failed} 篇失败，可在 Atlas 查看原因。PDF 导入不受影响。</small>}
          <div className="import-pick-actions">
            <button className="primary" disabled={busy} onClick={onPick}>
              <FileUp aria-hidden="true" /> 选择 PDF
            </button>
            <button disabled={busy} onClick={onFolder}>
              <FolderOpen aria-hidden="true" /> 选择文件夹
            </button>
          </div>
        </section>
        <aside className="import-destination" aria-label="导入去向">
          <section className="import-page-card" aria-labelledby="import-disk-title">
            <h2 id="import-disk-title"><HardDrive aria-hidden="true" /> 本机文献库</h2>
            <p>每篇论文使用一个独立文件夹，同一篇论文的 PDF 版本保存在一起。</p>
            {path && <code className="import-disk-path">{path}</code>}
            {(syncing || pathUnavailable || syncError || copyFeedback) && (
              <p role="status">
                {syncError || (pathUnavailable
                  ? "本机文件服务暂不可用，PDF 仍可保存在浏览器中。"
                  : syncing ? "正在整理本机文件夹…" : copyFeedback)}
              </p>
            )}
            <div className="import-disk-actions">
              {path && <button onClick={() => void copyPath()}><Copy aria-hidden="true" /> 复制路径</button>}
              <button disabled={busy || syncing} onClick={() => setRetry((value) => value + 1)}>
                {pathUnavailable || syncError ? "重试整理" : "补齐本地文件"}
              </button>
            </div>
          </section>
          <section className="import-page-card" aria-labelledby="import-inbox-title">
            <h2 id="import-inbox-title"><Inbox aria-hidden="true" /> 收集箱</h2>
            <p>{pending ? pending + " 篇论文等待确认" : "暂无待确认论文"}</p>
            <button onClick={onInbox}>去收集箱 <ArrowRight aria-hidden="true" /></button>
          </section>
        </aside>
      </div>
      <section className="import-page-card companion-box" aria-labelledby="companion-title">
        <div className="companion-top">
          <div>
            <h2 id="companion-title"><BookOpen aria-hidden="true" /> PDF 与 Markdown 笔记</h2>
            <p>选择含「论文与笔记对照.csv」的上层文件夹，也可将同名 PDF 和 .md 放在一起。</p>
          </div>
          <button disabled={busy} onClick={()=>paired.current?.click()}>
            <FolderOpen aria-hidden="true"/>选择论文与笔记文件夹
          </button>
          <input hidden type="file" multiple aria-label="论文与笔记文件夹"
            ref={el=>{paired.current=el;el?.setAttribute("webkitdirectory","")}}
            onChange={e=>{onPreview(Array.from(e.target.files??[]));e.target.value=""}}/>
        </div>
        {pairPlan && <div className="companion-plan" role="region" aria-label="论文与笔记导入预览">
          <strong>导入到「{pairPlan.library.name}」</strong>
          <p>{pairPlan.entries.size} 份 PDF · {pairPlan.noteCount} 份 Markdown · {pairPlan.linkCount} 条笔记关联</p>
          <p>新论文 {pairPlan.entries.size-existing} 篇将进入收集箱，已有 {existing} 篇只补缺少的笔记。已编辑的笔记将保留。</p>
          {!!matches.length && <details>
            <summary>{matches.length} 份文件指纹不同，但编号或题名相同。展开核对</summary>
            <p>为保留不同版本，这些 PDF 仍将进入收集箱。请在入库前核对，避免重复。</p>
            <ul>{matches.map(s=><li key={s}>{s}</li>)}</ul>
          </details>}
          {!!pairPlan.omitted && <p>跳过 {pairPlan.omitted} 份未配对的 PDF。</p>}
          <p>拾阅笔记可在「博主导读」中阅读，所有副本可在「选题与笔记」管理。原文件不会被修改。</p>
          <div className="import-disk-actions">
            <button className="primary" disabled={busy} onClick={onConfirm}>确认导入论文与笔记</button>
            <button disabled={busy} onClick={onCancel}>取消</button>
          </div>
        </div>}
      </section>
      {interrupted && !busy && (
        <div className="import-feedback">
          <p>上次导入未完成，可以重新选择文件或文件夹。已导入的 PDF 会自动去重。</p>
          <button onClick={onDismissInterrupted}>关闭提示</button>
        </div>
      )}
      {(busy || result) && (
        <div className="import-feedback" role="status">
          <p>{busy ? stage || "正在导入和提取正文，已导入的论文可以先去收集箱整理。" : result}</p>
        </div>
      )}
      {children}
    </main>
  );
}

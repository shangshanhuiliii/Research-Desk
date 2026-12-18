import { useEffect, useState } from "react";
import { ArrowRight, Copy, FileUp, FolderOpen, HardDrive, Inbox, Upload } from "lucide-react";
import { localLibraryPath } from "./localFiles";
import { currentId, syncLibraryFiles } from "./storage";
import "./import-pdfs.css";
import { usePublications } from "./publications";

interface Props {
  children?:import("react").ReactNode;
  busy: boolean;
  drag: boolean;
  result: string;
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
  interrupted,
  pending,
  onPick,
  onFolder,
  onInbox,
  onDismissInterrupted,
}: Props) {
  const publications=usePublications();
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
          <small>导入后通过题名或编号查询公开题录。不会上传 PDF、解析或笔记。</small>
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
      {interrupted && !busy && (
        <div className="import-feedback">
          <p>上次导入未完成，可以重新选择文件或文件夹。已导入的 PDF 会自动去重。</p>
          <button onClick={onDismissInterrupted}>关闭提示</button>
        </div>
      )}
      {(busy || result) && (
        <div className="import-feedback" role="status">
          <p>{busy ? "正在导入和提取正文，已导入的论文可以先去收集箱整理。" : result}</p>
        </div>
      )}
      {children}
    </main>
  );
}

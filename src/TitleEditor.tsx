import { useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import type { Paper, Change } from "./model";
import { updatePaperTitles } from "./paperTitles";

export default function TitleEditor({ paper, change, close, notify }: {
  paper: Paper; change: Change; close: () => void; notify: (s:string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title,setTitle] = useState(paper.title);
  const [zh,setZh] = useState(paper.titleZh ?? "");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    const node=dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function save() {
    if (busy || !title.trim()) return;
    setBusy(true);
    try {
      await change(ws=>{
        const p=ws.papers.find(p=>p.id===paper.id);
        if (!p || p.title!==paper.title || p.titleZh!==paper.titleZh)
          throw Error("题录已变化，请关闭后重新打开。");
        updatePaperTitles(p, { title, titleZh: zh });
      });
      close();
      notify("已保存题名");
    } catch(e) {
      setError(e instanceof Error ? e.message : "保存失败");
      setBusy(false);
    }
  }
  return <dialog ref={dialog} className="rd-title-edit" aria-label="编辑中英文题名" onCancel={e => { if (busy) e.preventDefault(); else close(); }}>
    <form onSubmit={e=>{e.preventDefault();void save()}}>
      <header><h2>编辑中英文题名</h2><button type="button" aria-label="关闭" disabled={busy} onClick={close}><X/></button></header>
      <label>原文题名<textarea rows={3} required readOnly={busy} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>中文题名<textarea rows={3} readOnly={busy} value={zh} onChange={e=>setZh(e.target.value)}/></label>
      {error && <div role="alert">{error}</div>}
      <footer>
        <button type="button" onClick={()=>navigator.clipboard.writeText([title,zh].filter(Boolean).join("\n"))
          .then(()=>notify("已复制题名")).catch(()=>setError("无法访问剪贴板，请选中文字复制。"))}><Copy/>复制题名</button>
        <button className="primary" disabled={busy||!title.trim()}>保存题名</button>
      </footer>
    </form>
  </dialog>
}

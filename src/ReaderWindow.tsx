import { readerView } from "./readerScope";
import { useCallback, useEffect, useRef, useState } from "react";
import Reader from "./Reader";
import type { Change, Jump, Workspace } from "./model";
import { modifyLibrary, displayPatch, onLibraryChange } from "./storage";
import { useAppTheme, useNotice, workspaceShortcut } from "./windowUi";

function returnToDesk() {
  if (window.opener && !window.opener.closed) {
    window.opener.focus();
    window.close();
  } else {
    const url = new URL(location.href);
    url.hash = "";
    history.replaceState(null, "", url);
    location.reload();
  }
}

export default function ReaderWindow({ route }: { route: URLSearchParams }) {
  const libraryId = route.get("library") ?? "", paperId = route.get("reader") ?? "";
  const [ws, setWs] = useState<Workspace>();
  const [error, setError] = useState("");
  const [target] = useState<Jump | undefined>(() => {
    const source = route.get("source");
    if (!source) return;
    try {
      const target=JSON.parse(source);
      const key=route.get("jump");
      if(key?.startsWith("ydt-jump-")){
        try{Object.assign(target,JSON.parse(sessionStorage.getItem(key)||"{}"));}catch{/* optional */}
      }
      return target;
    } catch { return undefined; }
  });
  const { notify, notice } = useNotice();
  useAppTheme();
  useEffect(() => {
    const forward = (event: KeyboardEvent) => {
      const command = workspaceShortcut(event);
      if (!command || !window.opener || window.opener.closed) return;
      event.preventDefault();
      window.opener.focus();
      window.opener.postMessage({ type: "ydt-workspace-shortcut", command }, location.origin);
    };
    window.addEventListener("keydown", forward);
    return () => window.removeEventListener("keydown", forward);
  }, []);
  const sequence = useRef(0);
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    const turn = ++sequence.current;
    pending.current = true;
    try {
      const value=await readerView(libraryId,paperId);
      if (turn===sequence.current) {
        setWs(value);
        setError("");
      }
    } catch(e) {
      if (turn===sequence.current) {
        const message=e instanceof Error ? e.message : "读取论文失败。";
        setError(message);
        notify(message);
      }
    } finally {
      if (turn===sequence.current) pending.current=false;
    }
  },[libraryId,paperId,notify]);
  useEffect(() => {
    const unsubscribe = onLibraryChange(libraryId,refresh,patch=>{
      setWs(ws=>ws?displayPatch(ws,patch):ws);
      if (pending.current) void refresh();
    });
    void refresh();
    return () => { ++sequence.current; unsubscribe(); };
  }, [libraryId,refresh]);
  const change: Change = useCallback(async (fn) => {
    try {
      await modifyLibrary(libraryId,fn);
      await refresh();
    } catch (e) {
      notify("保存失败：" + (e instanceof Error ? e.message : String(e)));
      throw e;
    }
  }, [libraryId, notify,refresh]);
  const paper = ws?.papers.find((p) => p.id === paperId);
  useEffect(() => { document.title = (paper?.title || "论文阅读") + " · 研读台"; }, [paper?.title]);
  if (!ws || !paper) return <main className="page">
    <h1>{error || (ws ? "此文献已不在原文献库中" : "正在打开论文…")}</h1>
    <button onClick={returnToDesk}>返回工作台</button>
  </main>;
  return <div className="app">
    <Reader fromSearch={paper.files.includes(route.get("edition") ?? "") ? route : undefined}
      study={route.get("study") === "1"} libraryId={libraryId} ws={ws} paperId={paperId}
      target={target && paper.files.includes(target.hash) ? target : undefined}
      change={change} notify={notify} onBack={returnToDesk} />
    {notice}
  </div>;
}

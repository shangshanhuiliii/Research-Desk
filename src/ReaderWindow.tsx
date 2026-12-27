import { useCallback, useEffect, useState } from "react";
import Reader from "./Reader";
import type { ReadingHit } from "./search";
import type { Change, Jump, Workspace } from "./model";
import { modifyLibrary, displayPatch, onLibraryChange, readLibrary } from "./storage";
import { useAppTheme, useNotice, workspaceShortcut } from "./windowUi";

export function openReaderTab(library: string, paper: string, target?: Jump, study: boolean | ReadingHit = false, topics: boolean | "guide" = false) {
  const params = new URLSearchParams({ reader: paper, library });
  if (topics) params.set(topics==="guide" ? "guide" : "topics","1");
  if (study) params.set("study", "1");
  if (typeof study === "object") {
    params.set("edition", study.hash);
    params.set("section", study.section);
    params.set("chapter", String(study.chapter));
    params.set("revision", study.revision);
  }
  if (target) {
    const { hash, page, offset, quote, prefix, suffix, y, rects } = target;
    params.set("source", JSON.stringify({hash,page,offset,y,rects}));
    if(quote||prefix||suffix){
      const key="ydt-jump-"+crypto.randomUUID();
      try{
        sessionStorage.setItem(key,JSON.stringify({quote,prefix,suffix}));
        params.set("jump",key);
        window.setTimeout(()=>sessionStorage.removeItem(key),15000);
      }catch{/* Page and coordinates are still usable. */}
    }
  }
  const url = new URL(location.href);
  url.hash = params.toString();
  return window.open(url.href, "_blank");
}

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
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void readLibrary(libraryId).then(
        (value) => { if (active) setWs(value); },
        (e: Error) => { if (active) setError(e.message); },
      );
    };
    const unsubscribe = onLibraryChange(libraryId, refresh,patch=>{if(active)setWs(ws=>ws?displayPatch(ws,patch):ws);});
    refresh();
    return () => { active = false; unsubscribe(); };
  }, [libraryId]);
  const change: Change = useCallback(async (fn) => {
    try { setWs(await modifyLibrary(libraryId, fn)); }
    catch (e) { notify("保存失败：" + (e instanceof Error ? e.message : String(e))); throw e; }
  }, [libraryId, notify]);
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

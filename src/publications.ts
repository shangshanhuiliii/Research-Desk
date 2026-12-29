import { arxivId, filenameArxiv, frontArxiv } from "./arxiv.mjs";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, Change, Paper, Workspace } from "./model";
import { atlasHash } from "./atlasView";
import { mergePublication, validPublication, type Publication } from "./publicationData.mjs";

const setting = "ydt.auto-publication-lookup";
const initial = {total:0,done:0,failed:0,updated:0,running:false};
type Task = {
  hash:string; title:string; authors:string; arxiv:string; doi:string;
  previous?:Publication;
};

// Only collect identifiers on the document itself. Never search later pages, the
// bibliography or a reading for a DOI. Strings from the first page stay local.
function taskFor(p:Paper, file:Attachment, previous?:Publication): Task {
  const hash = file.hash;
  const front = file.pageIndex?.front || file.texts[0] || "";
  const hand = hash === p.atlas?.SHA256 ? p.atlas : undefined;
  const arxiv = previous?.arxiv || file.arxiv || arxivId(previous?.original || hand?.原文入口)
    || (file.pageIndex?.arxiv ?? frontArxiv(front.split("\n"))) || filenameArxiv(file.name);
  const header = front.split(/\b(?:abstract|introduction|references)\b|摘要|参考文献/i,1)[0].slice(0,1200);
  const doi = previous?.doi || file.doi ||
    /(?:^|\n)\s*(?:DOI\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/[^\s<>"?#]+)/i.exec(header)?.[1]?.replace(/[.,;]$/,"") || "";
  const title = ((previous?.doi && previous.publishedTitle) || previous?.inputTitle || p.title).trim().replace(/\s+/g," ");
  // Do not send private file names as search terms. An imported, untagged file
  // can still be resolved by identifier or by a title corrected in the inbox.
  const fallback = !previous?.inputTitle && !hand && (
    (title === file.name.replace(/\.pdf$/i,"").trim().replace(/\s+/g," ") && !file.hasTitle &&
      !front.toLowerCase().replace(/\s+/g," ").includes(title.toLowerCase())) ||
    /^(?:untitled|microsoft word\s*-)|\.(?:docx?|tex|pdf)$|^[a-z]:[\\/]/i.test(title));
  return {hash, title:fallback ? "" : title.slice(0,900),
    authors:(previous?.firstAuthor || p.authors).slice(0,600), arxiv, doi, previous};
}

async function request(id:string,signal:AbortSignal,body?:Task) {
  const response = await fetch("/api/publications/"+id,{
    method:body ? "POST":"GET", signal,cache:"no-store",
    headers:{"X-Research-Workspace":"publications","Content-Type":"application/json"},
    body:body ? JSON.stringify(body) : undefined,
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error("请启动新版研读台本机服务。");
  const value = await response.json();
  if (!response.ok) throw Error(value.error || "发表信息查询失败。");
  return value;
}

function createQueue(id:string,change:Change,notify:(s:string)=>void,render:()=>void) {
  const controller = new AbortController();
  const tasks = new Map<string,Task>();
  const errors = new Map<string,string>();
  const fresh = new Map<string,Publication>();
  let batch:AbortController | undefined;
  let progress = {...initial};
  let syncWarning="";

  async function save(entries:Map<string,Publication>) {
    if (!entries.size || controller.signal.aborted) return;
    const pending = new Map(entries);
    entries.clear();
    await change(ws=>{
      for (const [hash,incoming] of pending) {
        const file = ws.files[hash];
        if (file) file.publication = mergePublication(file.publication,incoming);
      }
    });
  }
  async function sync(ws:Workspace) {
    const data = await request(id,controller.signal);
    const missing = new Map<string,Publication>();
    for (const [hash,file] of Object.entries(ws.files)) {
      const entry = data[hash];
      if (validPublication(entry) && (!file.publication || entry.checkedAt>file.publication.checkedAt))
        missing.set(hash,entry);
    }
    await save(missing);
  }
  async function run(signal:AbortSignal) {
    const dirty = new Map<string,Publication>();
    for (const [hash,task] of tasks) {
      if (signal.aborted) break;
      try {
        if (!task.title && !task.doi && !task.arxiv)
          throw Error("未提取到题名或编号，请先在收集箱或文献库核对题名，再更新。");
        const result = await request(id,signal,task);
        if (signal.aborted) break;
        if (!validPublication(result)) throw Error("收到无效的发表题录。");
        const entry = mergePublication(task.previous,result);
        if (!task.previous || (["status","venue","type","year","doi","source"] as const)
          .some(k=>entry[k]!==task.previous?.[k])) progress.updated++;
        fresh.set(hash,entry);
        dirty.set(hash,entry);
      } catch(e) {
        if (signal.aborted) break;
        progress.failed++;
        errors.set(hash,e instanceof Error ? e.message : "查询失败，原记录已保留。");
      }
      tasks.delete(hash);
      progress.done++;
      render();
      // The service persists each result. Amortize whole-workspace IndexedDB writes.
      if (dirty.size >= 12) await save(dirty);
    }
    await save(dirty);
  }
  function enqueue(entries:Task[],automatic=false) {
    const added = entries.filter(t=>!tasks.has(t.hash));
    if (!added.length) return;
    if (!batch) progress = {...initial,running:true};
    for (const task of added) {
      if (!tasks.has(task.hash)) progress.total++;
      tasks.set(task.hash,task);
      errors.delete(task.hash);
    }
    render();
    if (batch) return;
    batch=new AbortController();
    const signal=batch.signal;
    void run(signal).catch(e=>{ if(!controller.signal.aborted) notify(String(e)); })
      .finally(()=>{
        if (controller.signal.aborted) return;
        batch=undefined;
        if (tasks.size && !signal.aborted) {
          const rest=[...tasks.values()];
          tasks.clear();
          enqueue(rest,automatic);
          return;
        }
        tasks.clear();
        progress.running=false;
        render();
        // Background jobs must not replace import or restore notifications.
        if (!automatic || signal.aborted) notify((signal.aborted ? "已停止发表查询" : "发表查询结束")+" · 已查 "+progress.done+
          " 篇，更新 "+progress.updated+" 篇"+(progress.failed ? "，失败 "+progress.failed+" 篇，详见 Atlas。" : "。"));
      });
  }
  return {
    sync,enqueue,errors,tasks,fresh,get progress(){return {...progress};},
    get syncWarning(){return syncWarning;},
    warn(message:string) {
      if(controller.signal.aborted)return;
      syncWarning="本机发表信息尚未同步，已有缓存仍可查看。"+message;
      render();
    },
    cancel(){batch?.abort();},
    close(){controller.abort();batch?.abort();tasks.clear();},
  };
}

export function usePublicationController(libraryId:string,ws:Workspace,change:Change,notify:(s:string)=>void) {
  const [auto,enabled]=useState(()=>localStorage.getItem(setting)==="on");
  useEffect(()=>{
    const sync=(e:StorageEvent)=>{if(!e.key||e.key===setting)enabled(localStorage.getItem(setting)==="on");};
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[]);
  const imports=useRef(new Map<string,Set<string>>());
  const [revision,redraw]=useState(0);
  const queue=useMemo(()=>createQueue(libraryId,change,notify,()=>redraw(n=>n+1)),[libraryId,change,notify]);
  useEffect(()=>{
    if(!libraryId)return;
    if(ws.papers.length)void queue.sync(ws).catch(e=>{
      if(e.name!=="AbortError")queue.warn(e.message);
    });
    return ()=>{imports.current.delete(libraryId);queue.close();};
  },[queue]);
  useEffect(()=>{
    const pending=imports.current.get(libraryId);
    if(!auto){imports.current.clear();return;}
    if(!pending?.size || localStorage.getItem(setting)!=="on")return;
    const entries:Task[]=[];
    for(const p of ws.papers) for (const hash of p.files) {
      if(!pending.has(hash))continue;
      const file=ws.files[hash];
      if(!file || file.indexing==="pending")continue;
      pending.delete(hash);
      if(!file.publication && !queue.fresh.has(hash))entries.push(taskFor(p,file));
    }
    queue.enqueue(entries,true);
  },[libraryId,ws.files,queue,auto]);
  return useMemo(()=>{
    const get=(p:Paper,hash=atlasHash(p,ws))=>{
      const fresh=queue.fresh.get(hash), saved=ws.files[hash]?.publication;
      return fresh && (!saved || fresh.checkedAt>saved.checkedAt) ? fresh : saved;
    };
    return {
      auto,get,progress:queue.progress,syncWarning:queue.syncWarning,
      setAuto(value:boolean) {
        localStorage.setItem(setting,value?"on":"off");
        if (!value) {imports.current.clear();queue.cancel();}
        enabled(value);
      },
      imported(id:string,hash:string) {
        if(localStorage.getItem(setting)!=="on")return;
        if(!imports.current.has(id)) imports.current.set(id,new Set());
        imports.current.get(id)!.add(hash);
      },
      refresh(papers:Paper[],hashes?:Record<string,string>) {
        const entries:Task[]=[];
        for(const p of papers){
          const hash=hashes?.[p.id] || atlasHash(p,ws);
          if(!p.files.includes(hash)||!ws.files[hash])continue;
          entries.push(taskFor(p,ws.files[hash],get(p,hash)));
        }
        queue.enqueue(entries);
      },
      error:(p:Paper,hash=atlasHash(p,ws))=>queue.errors.get(hash)||"",
      checking:(p:Paper,hash=atlasHash(p,ws))=>queue.tasks.has(hash),
      cancel(){imports.current.delete(libraryId);queue.cancel();},
    };
  },[libraryId,ws.files,ws.reading,queue,auto,revision]);
}

export const PublicationContext = createContext<ReturnType<typeof usePublicationController>|null>(null);
export function usePublications() {
  const state=useContext(PublicationContext);
  if(!state) throw Error("发表信息需要在当前文献库内打开。");
  return state;
}

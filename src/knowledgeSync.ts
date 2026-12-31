import { arxivId } from "./arxiv.mjs";
import { listFromIndex, query, type Page } from "./knowledgeQuery";
import { useEffect, useSyncExternalStore } from "react";
import { atlasLabels } from "./atlasLabels";
import { directionCatalog, directionName } from "./directions";
import { diskPaperId } from "./localFiles";
import type { Brief, Change, Note, Workspace } from "./model";
import { guideMeta } from "./noteSources";

type Read = (id:string) => Promise<Workspace>;
type Receipt = {revision:string; updated:number; count:number};
type State = {message:string; syncing:boolean; revision?:string};
type Queue = {state:State; timer?:number; pending?:boolean};

function brief(b?:Brief) {
  return b && {text:b.text, model:b.model};
}

// Deliberately project fields. Never serialize a workspace with PDF page texts,
// cached readings, conversations or reports into this local snapshot.
async function snapshot(libraryId:string, ws:Workspace) {
  const catalog = directionCatalog(ws);
  const papers = await Promise.all(ws.papers.map(async p => {
    const {id,title,authors,year,abstract,tags,files} = p;
    const primaryHash = p.atlas?.SHA256 || files[0];
    const labels = atlasLabels(p,primaryHash,catalog);
    const briefs = Object.fromEntries(files.filter(h=>p.briefs?.[h]).map(h=>{
      const b = p.briefs![h];
      return [h,{digest:brief(b.digest), classify:brief(b.classify), value:brief(b.value)}];
    }));
    return {id,diskId:await diskPaperId(id),title,titleZh:p.titleZh,titleAliases:p.titleAliases,authors,year,abstract,tags,files,primaryHash,briefs,
      category:directionName(labels.primary,catalog),categorySuggested:labels.preview,
      suggestedTags:labels.tags.filter(t=>!tags.includes(t))};
  }));
  const files = Object.fromEntries(Object.entries(ws.files).map(([hash,f])=>[hash,{
    name:f.name,pages:f.pages,doi:f.publication?.doi || f.doi,arxiv:f.publication?.arxiv || f.arxiv,
  }]));
  const owners = new Map(papers.map(p=>[p.id,p.files]));
  const notes:Note[] = [], guides = [];
  for (const note of ws.notes) {
    const header = guideMeta(note);
    const hash = note.id.split("-")[1];
    const {id,paperId,body,updated} = note;
    if (header && paperId && owners.get(paperId)?.includes(hash))
      guides.push({...header,id,paperId,hash,body:note.guideOriginal!,updated});
    if(!header || body!==note.guideOriginal)notes.push(note);
  }
  const paperState = ws.papers.map(({id,manualSummary,aiSummary,labelReviews,briefs,status,favorite,inbox,added,category})=>
    ({id,manualSummary,aiSummary,labelReviews,briefs,status,favorite,inbox,added,category}));
  const {projects,cells,research,atlasSpaces,directions} = ws;
  return {schema:1,libraryId,papers,files,guides,
    private:{notes,projects,cells,research,atlasSpaces,directions,paperState}};
}

async function request(id:string,body?:string):Promise<Receipt> {
  const offline = "请启动新版研读台本机服务，再同步当前库。";
  if (!["127.0.0.1","localhost","[::1]"].includes(location.hostname)) throw Error(offline);
  const result = await fetch("/api/knowledge/mirror/"+id,{
    method:body ? "PUT" : "GET", body, cache:"no-store", redirect:"error",
    headers:{"X-Research-Workspace":"knowledge","Content-Type":"application/json"},
    signal:AbortSignal.timeout(120000),
  }).catch(()=>{throw Error(offline)});
  if (!result.headers.get("content-type")?.includes("application/json")) throw Error(offline);
  const data = await result.json();
  if (!result.ok) throw Error(data.error || "请检查本机服务。");
  return data;
}

async function mirror(id:string,read:Read) {
  // Read the committed library *after* fetching the disk revision. An old tab
  // cannot publish stale React state, including after switching libraries.
  const saved = await request(id);
  const committed = await read(id);
  const value = await snapshot(id,committed);
  const json = JSON.stringify(value);
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(json));
  const revision = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  if (committed !== await read(id)) {
    scheduleMirror(id, read);
    return saved;
  }
  if (saved.revision === revision) return saved;
  const updated=await request(id,JSON.stringify({revision:saved.revision,digest:revision,snapshot:value}));
  if(updated.revision!==revision)throw Error("服务回执与当前库快照不同，请重新同步。");
  return updated;
}

const queues = new Map<string,Queue>();
const initial:State = {message:"正在等待本机同步",syncing:false};
const listeners = new Set<()=>void>();
function subscribe(fn:()=>void) {
  listeners.add(fn);
  return ()=>{listeners.delete(fn)};
}
function update(q:Queue,state:State) {
  q.state=state;
  listeners.forEach(fn=>fn());
}

// One small timer per library, never retain an old workspace while indexing.
export function scheduleMirror(id:string, read:Read, now=false) {
  if (!id) return;
  const q:Queue = queues.get(id) ?? {state:initial};
  queues.set(id,q);
  if (q.state.syncing) { q.pending=true; return; }
  window.clearTimeout(q.timer);
  const run = async () => {
    update(q,{syncing:true,message:"正在同步当前库…"});
    try {
      const sync = ()=>mirror(id,read);
      const result = navigator.locks
        ? await navigator.locks.request("ydt-mirror-"+id,sync) : await sync();
      update(q,{syncing:false,revision:result.revision,message:"已同步 "+result.count+" 篇 · "+new Date(result.updated).toLocaleString()});
    } catch (e) {
      update(q,{syncing:false,message:"尚未同步。"+(e instanceof Error ? e.message : "请重试。")});
    } finally {
      if (q.pending) {q.pending=false; scheduleMirror(id,read)}
    }
  };
  if (now) void run();
  else {
    if (q.state!==initial) update(q,initial);
    q.timer=window.setTimeout(run,1800);
  }
}

export function useKnowledgeMirror(id:string,read:Read) {
  useEffect(()=>{scheduleMirror(id,read)},[id,read]);
  const state = useSyncExternalStore(subscribe,()=>queues.get(id)?.state ?? initial);
  return {...state, sync:()=>scheduleMirror(id,read,true)};
}

type Correction = {
  libraryId:string; browserId:string; hash:string; primaryVersion:boolean;
  metadataPatch?:string; arxiv?:string; abstract?:string;
};

// Fetch only reviewed fields. A previous catalog entry is never itself a correction.
export async function syncMetadata(id:string, ws:Workspace, change:Change, signal:AbortSignal) {
  if (!ws.papers.length || !["127.0.0.1","localhost","[::1]"].includes(location.hostname)) return 0;
  const stats = await query<{mirrors:{libraryId:string;pendingMetadata?:number}[]}>(
    "stats",new URLSearchParams({library:id}),signal).catch(()=>null);
  if (!stats?.mirrors.some(m=>m.libraryId===id && m.pendingMetadata)) return 0;
  const {items,generatedAt} = await listFromIndex<Correction>("list",id,signal);
  function target(library:Workspace, row:Correction) {
    const p = library.papers.find(p=>p.id===row.browserId);
    const file = library.files[row.hash];
    if (!p || !p.files.includes(row.hash) || !file) return;
    const fields = row.metadataPatch?.split(",") || [];
    const arxiv = fields.includes("arxiv") && !file.publication?.arxiv && !file.arxiv && arxivId(row.arxiv);
    const needsAbstract = fields.includes("abstract") && row.primaryVersion && !p.abstract?.trim()
      && (p.atlas?.SHA256 || p.files[0])===row.hash && !p.readings?.[row.hash]?.abstract?.trim();
    if (arxiv || needsAbstract) return {p,file,arxiv,needsAbstract};
  }
  const updates:Correction[] = [];
  for (const row of items) {
    if (!row.metadataPatch) continue;
    const gap = target(ws,row);
    if (!gap) continue;
    if (gap.needsAbstract) {
      const page = await query<Page<Correction>>("paper",new URLSearchParams({library:id,id:row.hash,hash:row.hash}),signal);
      if (page.generatedAt!==generatedAt) throw Error("同期索引已更新，请刷新重试。");
      const copy = page.items.find(r=>r.libraryId===id && r.browserId===row.browserId && r.hash===row.hash);
      if (copy?.abstract?.trim()) row.abstract=copy.abstract;
    }
    if (gap.arxiv || row.abstract) updates.push(row);
  }
  if (!updates.length || signal.aborted) return 0;
  let count=0;
  await change(current=>{
    for (const row of updates) {
      // Recheck the live draft after I/O. Edits and a changed main version win.
      const gap=target(current,row);
      if (!gap) continue;
      if (gap.arxiv) gap.file.arxiv=gap.arxiv;
      if (gap.needsAbstract && row.abstract) gap.p.abstract=row.abstract;
      count++;
    }
  });
  return count;
}

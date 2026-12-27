import { diskPaperId } from "./localFiles";

export type ReadingDocs = {
  abstract: string;
  overview: string;
  analysis: string;
  revision: string;
  raw?: string;
  profile?: string;
  offline?: boolean;
};

const root = "/api/readings/";
const cache = "yandutai-readings";
const marker = { "X-Research-Workspace": "readings" };
const offline = "请启动本机研读台服务后再操作研读文件。";
const diskIds = new Map<string, string>();

function path(library: string, relative: string) {
  return root + library + "/" + relative.split("/").map(encodeURIComponent).join("/");
}

async function address(library: string, paper: string, hash: string) {
  const id = await diskPaperId(paper);
  diskIds.set(paper, id);
  return path(library, id + "/" + hash);
}

async function checked(response: Response) {
  if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || offline);
  }
  return response.json();
}

async function remember(url: string, docs: ReadingDocs): Promise<ReadingDocs> {
  // The server has already committed the edit. A full cache cannot undo it.
  try {
    const local = await caches.open(cache);
    if (docs.revision) await local.put(url, Response.json(docs));
    else await local.delete(url);
  } catch { /* Cached copies are optional. */ }
  return docs;
}

export async function readReading(library: string, paper: string, hash: string): Promise<ReadingDocs> {
  const url = await address(library, paper, hash);
  const response = await fetch(url, { headers: marker, cache: "no-store" }).catch(() => null);
  if (!response || response.status === 404 || response.headers.get("content-type")?.startsWith("text/html")) {
    const stored = await caches.open(cache).then(c => c.match(url)).catch(() => undefined);
    const docs = stored ? await stored.json() : { abstract: "", overview: "", analysis: "", revision: "" };
    return { ...docs, offline: true };
  }
  return remember(url, await checked(response));
}

export async function writeReading(
  library: string, paper: string, hash: string, docs: ReadingDocs,
): Promise<ReadingDocs> {
  const url = await address(library, paper, hash);
  const response = await fetch(url, {
    method: "PUT", headers: { ...marker, "Content-Type": "application/json" }, body: JSON.stringify(docs),
  }).catch(() => { throw new Error(offline); });
  return remember(url, await checked(response));
}

export function figureUrl(library: string, paper: string, hash: string, name: string) {
  const key = (diskIds.get(paper) ?? paper) + "/" + hash + "/figures/";
  return path(library, key) + encodeURIComponent(name.replace(/^figures\//, ""));
}

export async function saveFigure(library: string, paper: string, hash: string, name: string, blob: Blob) {
  await address(library, paper, hash);
  const url = figureUrl(library, paper, hash, name);
  await checked(await fetch(url, { method: "PUT", headers: marker, body: blob }));
  await caches.open(cache).then(c => c.put(url, new Response(blob))).catch(() => {});
  return url;
}

type Discarded = {paper:string; hash:string; revision:string};
// Only evict cached drafts with an exact match. A later rewrite uses a new revision.
export async function forgetReading(library:string, item:Discarded) {
  const url=path(library,item.paper+"/"+item.hash);
  const local=await caches.open(cache);
  const cached=await local.match(url);
  if(cached && (await cached.json()).revision===item.revision) await local.delete(url);
}

// The ZIP writer traverses only this library's managed reading directories.
export async function readingEntries(library: string): Promise<string[]> {
  return (await readingDirectory(library)).files;
}
export async function readingDirectory(library: string, reconcile=false): Promise<{files:string[]; discarded?:Discarded[];revisions?:Record<string,string>}> {
  const response = await fetch(root + library+(reconcile?"?revisions=1":""), { headers: marker, cache: "no-store" }).catch(() => null);
  if (!response || response.status === 404 || response.headers.get("content-type")?.startsWith("text/html")) {
    if(reconcile)throw Error(offline);
    // Original archives support offline export. Once a reading exists, don't
    // silently produce an incomplete backup from a potentially stale cache.
    const keys = await caches.open(cache).then(c => c.keys()).catch(() => []);
    if (keys.some(key => new URL(key.url).pathname.startsWith(root + library + "/"))) {
      throw new Error("整库备份需要包含磁盘上的研读稿，请启动本机研读台服务后再导出。");
    }
    return {files:[]};
  }
  return checked(response);
}

export async function readingEntry(library: string, relative: string) {
  const response = await fetch(path(library, relative), { headers: marker, cache: "no-store" });
  if (!response.ok) throw new Error("研读文件已更改或无法读取，请重新备份。");
  return response.blob();
}

export async function restoreReadingEntry(library: string, relative: string, blob: Blob) {
  const response = await fetch(path(library, relative), { method: "PUT", headers: marker, body: blob });
  return (await checked(response)).sha256 as string;
}


// Never fall back to the offline cache when certifying a snapshot.
export async function inventory(library:string):Promise<{
  present:boolean; assets:{name:string;size:number;sha:string}[]
}> {
  const response=await fetch(root+library+"?inventory=1",{headers:marker,cache:"no-store"}).catch(()=>null);
  if(!response)throw Error("无法核验磁盘稿件，请连接本机服务后再备份。");
  const data=await checked(response);
  if(typeof data.present!=="boolean" || !Array.isArray(data.assets))throw Error("请先更新并重启研读台服务。");
  return data;
}

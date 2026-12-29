import { frontArxiv } from "./arxiv.mjs";
import type { Attachment, Workspace } from "./model";
import { read, transaction } from "./workspaceDb";
import { extractAbstract } from "./abstractQuality.mjs";

const pagesPerChunk = 32;
const batch = 8;
const invalid = () => Error("本机逐页文字不完整，请检查文献库或从备份恢复。未将缺页当作空白。");

async function load(tx: IDBTransaction, file: Attachment) {
  const ref = file.pageIndex;
  if (!ref) return file.texts;
  const store = tx.objectStore("pageTexts");
  const blocks = await Promise.all(Array.from({length: Math.ceil(file.pages/pagesPerChunk)}, async (_, i) => {
    const block: string[] = await read(store.get([ref.library, file.hash, ref.version, i]));
    if (!Array.isArray(block) || block.length !== Math.min(pagesPerChunk, file.pages-i*pagesPerChunk)
      || !block.every(s => typeof s === "string")) throw invalid();
    return block;
  }));
  return blocks.flat();
}

function needsSplit(f:Attachment) {
  return !f.pageIndex && f.indexing==="ready" && f.texts.length>0;
}

async function writeAndCheck(tx:IDBTransaction, library:string, f:Attachment, resume=false):Promise<Attachment> {
  const {texts,hash} = f;
  if (texts.length !== f.pages || !texts.every(s => typeof s === "string")) throw invalid();
  // This deterministic key is exclusively for legacy rows. New imports
  // always get fresh immutable versions, even for a previously removed PDF.
  const version = resume ? "legacy-v3" : crypto.randomUUID();
  const ref = {
    library, version, hasText: texts.some(t => t.trim().length>0),
    front: texts[0].slice(0,1200), arxiv:frontArxiv(texts[0].split("\n")),
    abstract: extractAbstract(texts) || "",
    abstractIndex: texts.slice(0,3).findIndex(t => /(?:^|\n)\s*(?:abstract\b|摘\s*要)/i.test(t)),
  };
  const store = tx.objectStore("pageTexts");
  const staged = resume && await read(store.count([library,hash,version,0]));
  if (!staged) await Promise.all(Array.from({length: Math.ceil(texts.length/pagesPerChunk)}, (_,i) =>
    read(store.add(texts.slice(i*pagesPerChunk, (i+1)*pagesPerChunk), [library,hash,version,i]))));
  const result = {...f,pageIndex:ref,texts:[]};
  const checked = await load(tx,result);
  if (checked.some((text,i) => text !== texts[i])) throw invalid();
  return result;
}

// A crash can only leave unreferenced, fully checked blocks. The original
// workspace (including unapplied patches) remains readable until publication.
export async function stageLegacy(library:string, raw:Workspace, report?:(s:string)=>void) {
  const pending = Object.values(raw.files).filter(needsSplit);
  if (!pending.length) return;
  const files = {...raw.files};
  const count = 32;
  for (let start=0; start<pending.length; start+=count) {
    report?.("正在校验本机逐页索引 "+start+" / "+pending.length+"，关闭后可继续。");
    const saved = await transaction(["pageTexts"],"readwrite",tx =>
      Promise.all(pending.slice(start,start+count).map(f=>writeAndCheck(tx,library,f,true))));
    for (const file of saved) files[file.hash]=file;
  }
  return {...raw,files};
}

// New and restored files are committed in the same transaction as metadata.
export async function detachPages(tx: IDBTransaction, library: string, ws: Workspace) {
  const pending = Object.values(ws.files).filter(f => {
    if (f.pageIndex && (f.pageIndex.library !== library || f.texts.length || f.indexing !== "ready")) throw invalid();
    return needsSplit(f);
  });
  if (pending.length) ws.files={...ws.files};
  for (let start=0; start<pending.length; start+=batch) {
    const saved = await Promise.all(pending.slice(start,start+batch).map(f=>writeAndCheck(tx,library,f)));
    for (const file of saved) ws.files[file.hash]=file;
  }
}

export async function restorePages(tx: IDBTransaction, library: string, ws: Workspace) {
  const files = Object.values(ws.files).filter(f => f.pageIndex);
  for (let start=0; start<files.length; start+=batch) {
    await Promise.all(files.slice(start,start+batch).map(async f => {
      if (f.pageIndex?.library !== library) throw invalid();
      f.texts = await load(tx,f);
      delete f.pageIndex;
    }));
  }
}

// The cache is per browser context, scoped to immutable library + edition keys.
// Large scans bypass it, so searching does not evict the book under the cursor.
const cache = new Map<string,{texts:string[]; size:number}>();
let used = 0;
const byteLimit = 4*1024*1024;
export async function withText(f: Attachment, reusable = true): Promise<Attachment> {
  if (!f?.pageIndex || f.texts.length) return f;
  const key = JSON.stringify([f.pageIndex.library, f.hash, f.pageIndex.version]);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key,hit);
    return {...f,texts:hit.texts};
  }
  const texts = await transaction(["pageTexts"], "readonly", tx => load(tx,f));
  if (reusable && !cache.has(key)) {
    const size = texts.reduce((n,t)=>n+2*t.length+40, 0);
    if (size <= byteLimit) {
      while (used + size > byteLimit || cache.size >= 12) {
        const first = cache.keys().next().value!;
        used -= cache.get(first)!.size;
        cache.delete(first);
      }
      cache.set(key,{texts,size});
      used += size;
    }
  }
  return {...f,texts};
}

export async function withPaperText(ws: Workspace, hashes: string[], reusable = false) {
  if (!hashes.some(h=>ws.files[h]?.pageIndex)) return ws;
  const files = {...ws.files};
  await Promise.all(hashes.map(async h => {
    if (files[h]?.pageIndex) files[h] = await withText(files[h],reusable);
  }));
  return {...ws,files};
}

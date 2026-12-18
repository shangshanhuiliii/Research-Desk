import {PDFWorker} from "pdfjs-dist";
import {analysisApi,type Receipt} from "./analysisClient";
import { parseLabels } from "./atlasLabels";
import { directionCatalog } from "./directions";
import type { Workspace } from "./model";
import { digest, getLibraryFile } from "./storage";
import { diskPaperId, localPdfBytes } from "./localFiles";
import { readReading } from "./readingFiles";
import { loadPdf, pageText } from "./pdf";
import { abstractPage,inspectAbstract } from "./abstractQuality.mjs";
import { auditReading,type Audit } from "./readingAudit.mjs";

export type Finding = {
  hash:string; revision:string; ready:boolean; at:number;
  verified?:boolean; audit?:Audit; issue?:string; replacement?:string; error?:string;
  category?:string; topics?:string[]; related?:string[];
};
const bucket="ydt-quality-v1";
const path=(lib:string,hash:string)=>"/quality/"+lib+"/"+hash;
export async function loadChecks(lib:string,ws:Workspace) {
  const cache=await caches.open(bucket);
  const rows:Record<string,Finding>={};
  for (const key of await cache.keys()) {
    if (!new URL(key.url).pathname.startsWith(path(lib,""))) continue;
    const hash=key.url.split("/").pop()!;
    if (!ws.files[hash]) continue;
    const prior=await cache.match(key);
    if (!prior)continue;
    const row:Finding=await prior.json();
    const paper=ws.papers.find(p=>p.files.includes(hash));
    if (paper && row.hash===hash && (paper.readings?.[hash]?.revision??"")===row.revision) rows[hash]=row;
  }
  return rows;
}

// At most one PDF + its page index is in flight. An explicit scan verifies
// the file, while the post-batch check can reuse the just-validated version.
async function source(lib:string,ws:Workspace,id:string,hash:string,full:boolean,signal:AbortSignal,worker:()=>PDFWorker) {
  const file=ws.files[hash];
  const indexed=file.indexing==="ready" && file.texts.length===file.pages;
  if (indexed && !full) return {pages:file.texts,front:file.texts.slice(0,3)};
  const blob=await localPdfBytes(lib,await diskPaperId(id),hash,file.name)
    .catch(e=>{throw Error("读取本机 PDF 失败 · "+e.message);}) ?? await getLibraryFile(lib,hash);
  if (await digest(blob)!==hash) throw Error("PDF 指纹与附件版本不符，请检查本机文件。");
  signal.throwIfAborted();
  const pdf=await loadPdf(blob,worker());
  try {
    if (pdf.numPages!==file.pages)throw Error("PDF 页数与文献库记录不一致。");
    const pages=indexed?file.texts:[], front:string[]=[];
    for(let i=1;i<=(indexed?Math.min(3,pdf.numPages):pdf.numPages);i++){
      signal.throwIfAborted();
      if(i<=3) {
        const page=await pdf.getPage(i);
        const {items}=await page.getTextContent();
        front.push(abstractPage(items));
        if (!indexed)pages.push(items.map(v=>"str" in v ? v.str+(v.hasEOL?"\n":" ") : "").join("").trim());
        page.cleanup();
      } else pages.push(await pageText(pdf,i));
    }
    return {pages,front};
  } finally { await pdf.destroy(); }
}

export async function scanQuality(library:string,ws:Workspace,hashes:string[],full:boolean,
  signal:AbortSignal, onResult:(row:Finding,saved:boolean)=>void, latest?:Map<string,Receipt>) {
  const cache=await caches.open(bucket).catch(()=>null);
  const catalog=directionCatalog(ws);
  const papers=new Map(ws.papers.flatMap(p=>p.files.map(h=>[h,p] as const)));
  let worker:PDFWorker|undefined;
  const getWorker=()=>worker??=new PDFWorker();
  try {
    for(const hash of hashes) {
      if(signal.aborted)break;
      const paper=papers.get(hash);
      if(!paper)continue;
      const row:Finding={hash,at:Date.now(),revision:"",ready:false};
      try {
        const docs=await readReading(library,paper.id,hash);
        if(docs.offline)throw Error("无法核对磁盘稿件，请启动本机研读台服务。");
        row.revision=docs.revision;
        row.ready=!!docs.analysis.trim();
        const {pages,front}=await source(library,ws,paper.id,hash,full,signal,getWorker);
        row.verified=full;
        if (docs.revision) {
          const labels=parseLabels(docs.analysis,catalog);
          row.category=labels.主类?.[0];row.topics=labels.细分方向;row.related=labels.关联方向;
          signal.throwIfAborted();
          row.audit=auditReading(docs,pages,paper.files.length===1?paper.title:"");
          const receipt=latest?.get(hash);
          if(full && docs.raw && receipt?.status==="completed"){
            const answer=await analysisApi<Receipt>("history/"+library+"/"+receipt.id);
            if(answer.hash!==hash || answer.text!==docs.raw)row.audit.issues.push("原始回答与最新回执不同，请核对此版本是否保留了旧稿。");
          }
          const {issue,replacement}=inspectAbstract(docs.abstract,front);
          row.issue=issue;row.replacement=replacement;
        }
      } catch(error) {row.error=error instanceof Error?error.message:"检查未完成";}
      if(signal.aborted)break;
      const saved=!!cache && await cache.put(path(library,hash),Response.json(row)).then(()=>true,()=>false);
      onResult(row,saved);
    }
  } finally { worker?.destroy(); }
}

export const needsReview=(row:Finding)=>!!(row.error || row.issue || row.audit?.refs.length ||
  row.audit?.format.length || row.audit?.issues.length || !row.ready || !row.category || !row.topics?.length);

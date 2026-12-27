import { labelLines } from "./directionRules.mjs";
import { registerDirection } from "./directions";
import type { Change, Workspace } from "./model";
import { diskPaperId } from "./localFiles";
import { forgetReading, readReading, readingDirectory, type ReadingDocs } from "./readingFiles";

export async function indexReading(change:Change,paperId:string,hash:string,docs:ReadingDocs,addedDirection?:string) {
  if(!docs.revision)return;
  await change(ws=>{
    const p=ws.papers.find(p=>p.id===paperId && p.files.includes(hash));
    if(!p)return;
    if(addedDirection)registerDirection(ws,addedDirection);
    const prior=p.readings?.[hash];
    if(prior?.revision===docs.revision)return;
    const {overview,analysis,abstract,revision,profile}=docs;
    const review=p.labelReviews?.[hash];
    if(prior && review?.revision===prior.revision &&
        JSON.stringify(labelLines(prior.analysis))===JSON.stringify(labelLines(analysis)))review.revision=revision;
    (p.readings??={})[hash]={overview,analysis,abstract,revision,profile};
  });
}

// An interrupted run can leave a complete disk draft without a browser index.
// Refresh only missing drafts or a known predecessor preserved in disk history.
export async function syncMissingReadings(library:string, source:Workspace, change:Change, signal:AbortSignal, reconcile=false) {
  const missing=source.papers.flatMap(p=>p.files.filter(hash=>!p.readings?.[hash]?.analysis.trim())
    .map(hash=>({id:p.id,hash,prior:p.readings?.[hash]?.revision})));
  const directory=await readingDirectory(library,reconcile).catch(e=>{if(reconcile)throw e;return null;});
  if(reconcile && !directory?.revisions)throw Error("无法核对稿件版本，请重启新版服务。");
  if (!directory || signal.aborted) return 0;
  const paths=new Set(directory.files);
  for(const paper of source.papers){
    if(signal.aborted)return 0;
    const disk=await diskPaperId(paper.id);
    for(const hash of paper.files){
      const prior=paper.readings?.[hash];
      const current=directory.revisions?.[disk+"/"+hash];
      if(reconcile && prior?.analysis.trim() && !current && !directory.discarded?.some(r=>r.paper===disk&&r.hash===hash&&r.revision===prior.revision))
        throw Error("缺少磁盘稿件，已保留索引。请核对 "+paper.title);
      if(prior?.analysis.trim() && ((current && current!==prior.revision)||paths.has(disk+"/"+hash+"/history/"+prior.revision+"/analysis.md")))
        missing.push({id:paper.id,hash,prior:prior.revision});
    }
  }
  const remove: typeof missing=[];
  for(const entry of directory.discarded ?? []){
    if (signal.aborted) return 0;
    await forgetReading(library,entry).catch(()=>{});
    const paper=source.papers.find(p=>p.files.includes(entry.hash));
    if(!paper || paper.readings?.[entry.hash]?.revision!==entry.revision ||
        await diskPaperId(paper.id)!==entry.paper) continue;
    const item={id:paper.id,hash:entry.hash,prior:entry.revision};
    remove.push(item);
    // If another tab has already saved a replacement, load it in the same transaction.
    missing.push(item);
  }
  const found: Array<(typeof missing)[number] & {reading: ReadingDocs}> = [];
  for(const item of missing){
    if(signal.aborted)return 0;
    const prefix=(await diskPaperId(item.id))+"/"+item.hash+"/";
    if(!paths.has(prefix+"analysis.md") || (!reconcile&&!paths.has(prefix+"raw.md")))continue;
    const doc=await readReading(library,item.id,item.hash).catch(()=>null);
    if(reconcile && (!doc || doc.offline || directory.revisions?.[prefix.slice(0,-1)]!==doc.revision || !doc.analysis.trim()))
      throw Error("磁盘稿件为空或在核对中变化，请稍后重试。");
    if(!doc || doc.offline || !doc.revision || !doc.analysis.trim() || item.prior===doc.revision)continue;
    const {revision,abstract,overview,analysis,profile}=doc;
    found.push({...item,reading:{revision,abstract,overview,analysis,profile}});
  }
  if((!found.length && !remove.length) || signal.aborted)return 0;
  let count=0;
  await change(ws=>{
    for(const {id,hash,prior,reading} of found){
      const p=ws.papers.find(p=>p.id===id && p.files.includes(hash));
      if(!p || p.readings?.[hash]?.revision!==prior)continue;
      const old=p.readings?.[hash], review=p.labelReviews?.[hash];
      if(old && review?.revision===old.revision &&
          JSON.stringify(labelLines(old.analysis))===JSON.stringify(labelLines(reading.analysis)))review.revision=reading.revision;
      (p.readings??={})[hash]=reading;
      count++;
    }
    for(const item of remove){
      const p=ws.papers.find(p=>p.id===item.id && p.files.includes(item.hash));
      if(p?.readings && p.readings[item.hash]?.revision===item.prior)
        delete p.readings[item.hash];
    }
  });
  return count;
}

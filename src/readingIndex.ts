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
    const {overview,analysis,abstract,revision}=docs;
    const review=p.labelReviews?.[hash];
    if(prior && review?.revision===prior.revision &&
        JSON.stringify(labelLines(prior.analysis))===JSON.stringify(labelLines(analysis)))review.revision=revision;
    (p.readings??={})[hash]={overview,analysis,abstract,revision};
  });
}

// An interrupted run can leave a complete disk draft without a browser index.
// Load only missing versions in the opened library. Never replace an edited index.
export async function syncMissingReadings(library:string, source:Workspace, change:Change, signal:AbortSignal) {
  const missing=source.papers.flatMap(p=>p.files.filter(hash=>!p.readings?.[hash]?.analysis.trim())
    .map(hash=>({id:p.id,hash,prior:p.readings?.[hash]?.revision})));
  const directory=await readingDirectory(library).catch(()=>null);
  if (!directory || signal.aborted) return 0;
  const paths=new Set(directory.files);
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
    if(!paths.has(prefix+"analysis.md") || !paths.has(prefix+"raw.md"))continue;
    const doc=await readReading(library,item.id,item.hash).catch(()=>null);
    if(!doc || doc.offline || !doc.revision || !doc.analysis.trim())continue;
    const {revision,abstract,overview,analysis}=doc;
    found.push({...item,reading:{revision,abstract,overview,analysis}});
  }
  if((!found.length && !remove.length) || signal.aborted)return 0;
  let count=0;
  await change(ws=>{
    for(const {id,hash,prior,reading} of found){
      const p=ws.papers.find(p=>p.id===id && p.files.includes(hash));
      if(!p || p.readings?.[hash]?.revision!==prior)continue;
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

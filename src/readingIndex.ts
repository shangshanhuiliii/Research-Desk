import { labelLines } from "./directionRules.mjs";
import { registerDirection } from "./directions";
import type { Change, Workspace } from "./model";
import { diskPaperId } from "./localFiles";
import { readReading, readingEntries, type ReadingDocs } from "./readingFiles";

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
  if(!missing.length)return 0;
  const paths=new Set(await readingEntries(library).catch(()=>[]));
  if(!paths.size)return 0;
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
  if(!found.length || signal.aborted)return 0;
  let count=0;
  await change(ws=>{
    for(const {id,hash,prior,reading} of found){
      const p=ws.papers.find(p=>p.id===id && p.files.includes(hash));
      if(!p || p.readings?.[hash]?.revision!==prior)continue;
      (p.readings??={})[hash]=reading;
      count++;
    }
  });
  return count;
}

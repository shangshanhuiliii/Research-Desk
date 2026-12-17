import { labelLines } from "./directionRules.mjs";
import { registerDirection } from "./directions";
import type { Change } from "./model";
import type { ReadingDocs } from "./readingFiles";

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

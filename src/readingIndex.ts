import type { Change } from "./model";
import type { ReadingDocs } from "./readingFiles";

export async function indexReading(change:Change,paperId:string,hash:string,docs:ReadingDocs) {
  if(!docs.revision)return;
  await change(ws=>{
    const p=ws.papers.find(p=>p.id===paperId && p.files.includes(hash));
    if(!p || p.readings?.[hash]?.revision===docs.revision)return;
    const {overview,analysis,abstract,revision}=docs;
    (p.readings??={})[hash]={overview,analysis,abstract,revision};
  });
}

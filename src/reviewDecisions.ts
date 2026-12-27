import type {Workspace} from "./model";
import type {QualityRef} from "./readingAudit.mjs";
export const bucket="ydt-quality-v2";
export const path=(lib:string,hash:string)=>"/quality/"+lib+"/"+hash;
export const reviewKey=(hash:string,revision:string,r:QualityRef)=>
  JSON.stringify([hash,revision,r.part,r.line,r.page,r.quote,r.label]);

type Row={hash:string;revision:string;audit?:{refs:QualityRef[]}};
export function applyDecisions(ws:Workspace,row:Row){
  for(const r of row.audit?.refs??[]){
    const value=ws.citationReviews?.[reviewKey(row.hash,row.revision,r)];
    if(value!==undefined)r.reviewed=value;
  }
}

// Lift historic positive decisions into the portable snapshot only. Do not
// change the live library or write back an older scan over a later decision.
export async function includeLegacyDecisions(id:string,ws:Workspace){
  const cache=await caches.open(bucket);
  const known=new Set(ws.papers.flatMap(p=>Object.entries(p.readings??{}).map(([h,r])=>h+"/"+r.revision)));
  for(const request of await cache.keys()){
    const url=new URL(request.url);
    if(!url.pathname.startsWith(path(id,"")))continue;
    const prior=await cache.match(request);
    if(!prior)continue;
    const row:Row=await prior.json();
    if(path(id,row.hash)!==url.pathname || !known.has(row.hash+"/"+row.revision))continue;
    for(const ref of row.audit?.refs??[]){
      if(ref.reviewed)(ws.citationReviews??={})[reviewKey(row.hash,row.revision,ref)]??=true;
    }
  }
}

export function validDecisions(data:unknown){
  if(data===undefined)return true;
  if(!data||typeof data!=="object"||Array.isArray(data))return false;
  return Object.entries(data).every(([k,v])=>{
    try{
      const value=JSON.parse(k);
      return Array.isArray(value)&&value.length===7&&typeof v==="boolean"&&
        value.slice(0,2).every(x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x))&&
        ["analysis","abstract","overview"].includes(value[2])&&value.slice(3,5).every(Number.isInteger)&&
        typeof value[5]==="string"&&typeof value[6]==="string";
    }catch{return false;}
  });
}

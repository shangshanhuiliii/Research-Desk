import type { Publication } from "./publicationData.mjs";

// One entry per paper using the same attachment and primary direction as Atlas.
type Input = {id:string; arxiv?:string; pub?:Publication; cat:string; preview:boolean};
export const defaultStats = {
  dedup:true, listed:false, direction:"", year:"",
  channel:"会议", track:"", expanded:false, directionsExpanded:false,
};
export type StatsOptions = typeof defaultStats;
export const channels=["会议","期刊","工作坊","其他"];
export const tracks=["主会","Findings","专项赛道","Demo"];
const evidence=["已出版","会议已列出","工作坊已列出","作者自述","技术报告","仅查到预印本","暂未查到","未查询"];
const arxivId=(s?:string)=>s?.match(/^(?:10\.48550\/arxiv\.|arxiv:\s*)?(\d{4}\.\d{4,5})(?:v\d+)?$/i)?.[1];

function identify(row:Input) {
  const p=row.pub;
  const value=p?.doi?.trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/,"");
  const doi=value && /^10\.\d{4,9}\/\S+$/.test(value) && !arxivId(value) ? value : "";
  const arxiv=arxivId(p?.arxiv)||arxivId(row.arxiv)||arxivId(value)||"";
  const revision=Number(p?.original?.match(/v(\d+)$/)?.[1]||0);
  const rank=evidence.indexOf(p?.status||"未查询");
  return {row,doi,arxiv,revision,rank:rank<0?evidence.length:rank};
}

// An identifier must match exactly. Never merge two different publication DOIs
// just because they refer to the same preprint.
function distinct(rows:Input[]) {
  const records=rows.map(identify);
  const crosswalk=new Map<string,string>();
  for (const {doi,arxiv} of records) {
    if (!arxiv || !doi) continue;
    const prior=crosswalk.get(arxiv);
    crosswalk.set(arxiv,prior===undefined || prior===doi ? doi : "");
  }
  records.sort((a,b)=>a.rank-b.rank || b.revision-a.revision ||
    (b.row.pub?.checkedAt||0)-(a.row.pub?.checkedAt||0) || a.row.id.localeCompare(b.row.id));
  const found=new Map<string,Input>();
  for(const {row,doi,arxiv} of records) {
    const formal=doi||crosswalk.get(arxiv);
    const key=formal ? "doi:"+formal : arxiv ? "arxiv:"+arxiv : "paper:"+row.id;
    if(!found.has(key))found.set(key,row);
  }
  return Array.from(found.values());
}

function describe({pub,cat,id,preview}:Input,listed:boolean) {
  const status=pub?.status || "未查询";
  const official=status==="会议已列出" || status==="工作坊已列出";
  const counted=status==="已出版" || (listed && official);
  const type=pub?.type||"";
  const workshop=/工作坊|研讨会|workshop/i.test(type) || status==="工作坊已列出";
  const track=/findings/i.test(type) ? "Findings" : /演示|demo/i.test(type) ? "Demo"
    : /赛道/.test(type) ? "专项赛道" : /主会|会议论文/.test(type) ? "主会" : "";
  const channel=workshop ? "工作坊" : /期刊|journal/i.test(type) ? "期刊"
    : track || status==="会议已列出" ? "会议" : "其他";
  const raw=pub?.venue?.trim()||"未注明渠道";
  const venue=channel==="会议" ? raw.replace(/^Findings of\s+/i,"").replace(/\s+(?:Findings|·\s*Demo)$/i,"") : raw;
  // Manuscript dates are never substituted for publication dates.
  const year=pub?.year && counted ? String(pub.year) : "";
  return {id,preview,direction:cat||"未分类",status,channel,track,year,venue,counted};
}
export type StatRow = ReturnType<typeof describe>;
export type Criteria = Partial<Omit<StatRow,"id"|"preview">>;
export type Drill = {name:string; criteria:Criteria};
export function subset(rows:StatRow[],criteria:Criteria) {
  const keys=Object.keys(criteria) as (keyof Criteria)[];
  return rows.filter(r=>keys.every(k=>r[k]===criteria[k]));
}
export function group(rows:StatRow[],key:"year"|"direction"|"venue"|"status"|"channel") {
  const groups=new Map<string,StatRow[]>();
  for(const row of rows) {
    const name=row[key];
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name)!.push(row);
  }
  return [...groups].sort(([a,x],[b,y])=>y.length-x.length||a.localeCompare(b,"zh-CN"));
}
export function atlasStats(input:Input[], options:StatsOptions) {
  const entries=(options.dedup ? distinct(input) : input).map(r=>describe(r,options.listed));
  const directions=group(entries,"direction").map(([k])=>k);
  const years=group(entries,"year").map(([k])=>k).filter(Boolean).sort().reverse();
  const direction=directions.includes(options.direction) ? options.direction : "";
  const year=years.includes(options.year) ? options.year : "";
  const rows=entries.filter(x=>(!direction||x.direction===direction)&&(!year||x.year===year));
  return {rows,directions,years,direction,year,combined:input.length-entries.length,size:input.length};
}
export type Stats = ReturnType<typeof atlasStats>;

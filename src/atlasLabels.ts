import { labelLines, seedDirections, validDirection } from "./directionRules.mjs";
import type { Paper } from "./model";
import { cleanLabel, labelKey, splitTags, uniqueLabels } from "./organization";

export const labelFields = ["主类","细分方向","核心问题","技术机制","研究环境","评测平台","关联方向","研究类型"] as const;
export type LabelField = typeof labelFields[number];
type Labels = Record<LabelField,string[]>;

const equivalents = new Map([
  ["web agent","网页智能体"], ["web agents","网页智能体"], ["human takeover","人工接管"],
  ["用户接管","人工接管"], ["人类接管","人工接管"], ["web","网页"], ["mobile","移动端"],
  ["human-agent collaboration","人机协作"], ["grounding","元素定位"],
]);
export const canonical = (v:string) => equivalents.get(labelKey(v)) || cleanLabel(v);

// A complete question stays intact even when it contains a list of variables.
export function fieldValues(key:LabelField, value:string, catalog=seedDirections) {
  if (key==="主类" || (key==="核心问题" && /[？?]$/.test(value.trim()))) return [cleanLabel(value)];
  return uniqueLabels(splitTags(value,key==="关联方向" ? catalog : undefined).map(canonical));
}

export function parseLabels(markdown:string, catalog=seedDirections) {
  const fields:Partial<Labels> = {};
  for (const [field,value] of labelLines(markdown)) {
    const key = labelFields.find(k=>k===field);
    if (!key || (key==="主类" && !validDirection(value))) continue;
    const names = fieldValues(key,value,catalog).filter(v=>v && !/^(?:无|未提及|暂无|无依据|不适用|N\/A|[-—]+)$/i.test(v));
    if (names.length) fields[key] = key==="主类" ? names : uniqueLabels([...(fields[key] ?? []),...names]);
  }
  return fields;
}

// Quick suggestions get their own decision. Reviewing one must not revive
// declined full readings or silently dismiss a separate pending review.
export function quickSuggestion(p:Paper,hash:string) {
  const b=p.briefs?.[hash];
  return [b?.classify,b?.digest].find(item=>item && !item.reviewed);
}

// A review concludes the entire revision, including declined and unchecked fields.
function pendingFields(p:Paper,hash:string,catalog=seedDirections): Partial<Labels> {
  const quick=quickSuggestion(p,hash);
  if(quick)return parseLabels(quick.text,catalog);
  const reading=p.readings?.[hash], review=p.labelReviews?.[hash];
  if(!reading || (review && review.revision===reading.revision))return {};
  return parseLabels(reading.analysis,catalog);
}

export function suggestions(p:Paper,catalog=seedDirections) {
  return p.files.flatMap(hash=>{
    const fields=pendingFields(p,hash,catalog);
    const rows=labelFields.flatMap(key=>{
      const names=fields[key];
      return names?.length ? [{key,names}] : [];
    });
    if(!rows.length)return [];
    const quick=quickSuggestion(p,hash);
    return [{id:p.id,hash,quick:!!quick, digest:!!quick && quick===p.briefs?.[hash]?.digest,revision:quick?.id ?? p.readings![hash].revision,title:p.title,category:p.category,rows}];
  });
}
export function pendingLabels(p:Paper){return p.files.some(hash=>Object.keys(pendingFields(p,hash)).length>0)}

// A read-only view. Neither a pending suggestion nor a topic override changes the library.
export function atlasLabels(p:Paper, hash=p.atlas?.SHA256 || p.files[0], catalog=seedDirections) {
  const suggested=pendingFields(p,hash,catalog);
  const applied=p.labelReviews?.[hash]?.applied;
  const row=hash===(p.atlas?.SHA256 || p.files[0]) ? p.atlas : undefined;
  const category=p.category?.trim();
  const primary=category || suggested.主类?.[0] || "未分类";
  const preview=!category && primary!=="未分类";
  const pending=Object.keys(suggested).length>0;

  // Only show accepted labels still present in the library, respecting aliases and manual removals.
  const keyOf=(v:string)=>labelKey(canonical(v));
  const current=new Map(p.tags.map(t=>[keyOf(t),t]));
  const keep=(names:string[])=>names.flatMap(t=>current.get(keyOf(t)) ?? []);
  const fields={} as Labels;
  const tags=[...p.tags];
  const seen=new Set(current.keys());
  for(const key of labelFields) {
    if(key==="主类") {
      fields[key]=primary==="未分类" ? [] : [primary];
      continue;
    }
    const names=keep(applied?.[key]??[]);
    if(key==="细分方向" && row?.细分方向) names.push(...keep([row.细分方向]));
    if(key==="研究环境") {
      names.unshift(...keep(row?.环境?.split("/")??[]));
      names.push(...p.tags.filter(t=>/^(移动端|桌面端|通用 GUI|网页|邻域研究|Android|iOS|Web|手机端|跨平台)$/i.test(t)));
    }
    for(const t of suggested[key]??[]) {
      const k=keyOf(t);
      names.push(current.get(k)??t);
      if(!seen.has(k)){tags.push(t);seen.add(k)}
    }
    fields[key]=uniqueLabels(names);
  }
  return {primary,preview,pending,fields,suggested,tags};
}

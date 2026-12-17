import { useState } from "react";
import { Sparkles, Tags } from "lucide-react";
import { labelKey } from "./organization";
import { canonical, type atlasLabels } from "./atlasLabels";

// Keep the old field name in stored readings and review history.
const fieldNames = {
  proposed:"AI 建议主类", sub:"细分方向", problem:"核心问题", mechanism:"技术机制",
  env:"研究环境", benchmark:"评测平台", related:"关联方向", kind:"研究类型",
} as const;
export const facetTitles = {...fieldNames,sub:"研究主题"} as const;
type Key = keyof typeof facetTitles;
type Labels = ReturnType<typeof atlasLabels>;
export const facetKeys = Object.keys(facetTitles) as Key[];

// When the paper already has a category, expose a different proposal separately.
export function facetValues(labels:Labels, key:Key) {
  if (key==="proposed") return (labels.suggested.主类??[]).filter(t=>labelKey(t)!==labelKey(labels.primary));
  return labels.fields[fieldNames[key]];
}

export function isProposal(labels:Labels, key:Key, value:string) {
  const names=labels.suggested[key==="proposed"?"主类":fieldNames[key]]??[];
  return names.some(t=>labelKey(canonical(t))===labelKey(canonical(value)));
}

export function facetCounts(labels:Labels[], key:Key) {
  const counts = new Map<string,{name:string; count:number; pending:number}>();
  for (const row of labels) {
    for (const name of facetValues(row,key)) {
      const id=labelKey(name);
      const item=counts.get(id)??{name,count:0,pending:0};
      item.count++;
      if(isProposal(row,key,name))item.pending++;
      counts.set(id,item);
    }
  }
  return [...counts.values()].sort((a,b)=>b.count-a.count);
}

type TopicProps = {
  topics:string[]; labels:Labels; active:string; choose:(topic:string)=>void; compact?:boolean;
};
export function TopicTags({topics,labels,active,choose,compact=false}:TopicProps) {
  const [expanded,expand]=useState(false);
  if(!topics.length)return null;
  const shortened=compact && topics.length>3;
  const visible=shortened && !expanded ? topics.slice(0,3) : topics;
  return <div className="ga-subtopics" role="group" aria-label="研究主题">
    {compact ? <Tags size={14} aria-hidden/> : <span>研究主题</span>}
    {visible.map(name=><button key={name} title={name} aria-pressed={labelKey(name)===labelKey(active)}
      onClick={()=>choose(name)}>
      {isProposal(labels,"sub",name)&&<Sparkles size={12} aria-label="AI 待审"/>}{name}
    </button>)}
    {shortened && <button aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      {expanded ? "收起" : "+"+(topics.length-3)}
    </button>}
  </div>;
}

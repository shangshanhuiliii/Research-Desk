import { useState } from "react";
import { ChevronDown, FlaskConical, Globe, Layers, Network, ScanSearch, Sparkles, Target, Wrench } from "lucide-react";
import { labelKey } from "./organization";
import { canonical, type atlasLabels } from "./atlasLabels";

export const facetTitles = {
  proposed:"AI 建议主类", sub:"细分方向", problem:"核心问题", mechanism:"技术机制",
  env:"研究环境", benchmark:"评测平台", related:"关联方向", kind:"研究类型",
} as const;
const icons = {proposed:Sparkles,sub:Layers,problem:Target,mechanism:Wrench,
  env:Globe,benchmark:ScanSearch,related:Network,kind:FlaskConical};
type Key = keyof typeof facetTitles;
type Labels = ReturnType<typeof atlasLabels>;
export const facetKeys = Object.keys(facetTitles) as Key[];

// When the paper already has a category, expose a different proposal separately.
export function facetValues(labels:Labels, key:Key) {
  if (key==="proposed") return (labels.suggested.主类??[]).filter(t=>labelKey(t)!==labelKey(labels.primary));
  return labels.fields[facetTitles[key]];
}

export function isProposal(labels:Labels, key:Key, value:string) {
  const names=labels.suggested[key==="proposed"?"主类":facetTitles[key]]??[];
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

type Props = {
  field:Key; values:ReturnType<typeof facetCounts>; selected:string; choose:(value:string)=>void;
};
export default function AtlasFacets({field,values,selected,choose}:Props) {
  const [expanded,expand]=useState(false);
  const [folded,fold]=useState(false);
  const [query,search]=useState("");
  if(!values.length && !selected)return null;
  const Icon=icons[field];
  const matches=values.filter(v=>!expanded || labelKey(v.name).includes(labelKey(query)));
  const visible=expanded?matches:matches.filter((v,i)=>i<4 || labelKey(v.name)===labelKey(selected));
  return <section className="ga-facet" aria-label={facetTitles[field]}>
    <button className="ga-facet-title" aria-expanded={!folded} onClick={()=>fold(!folded)}>
      <Icon/><strong>{facetTitles[field]}</strong><small>{values.length}</small><ChevronDown/>
    </button>
    {!folded && <>
      {expanded && values.length>8 && <input type="search" value={query} placeholder={"查找"+facetTitles[field]}
        aria-label={"查找"+facetTitles[field]} onChange={e=>search(e.target.value)}/>}
      {visible.map(({name,count,pending})=>{
        const active=labelKey(selected)===labelKey(name);
        return <button key={name} title={name} className="ga-facet-value" aria-pressed={active}
          onClick={()=>choose(active?"":name)}>
          <span>{name}</span>
          {pending>0&&<Sparkles className="ga-suggested" aria-label={pending+" 篇有待审建议"}/>}
          <small>{count}</small>
        </button>;
      })}
      {!matches.length&&<small>没有匹配项</small>}
      {(expanded||visible.length<values.length)&&<button className="ga-facet-more"
        onClick={()=>{expand(!expanded);search("")}}>{expanded?"收起":"查看全部 "+values.length+" 项"}</button>}
    </>}
  </section>;
}

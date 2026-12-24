import { useEffect, useRef, useState } from "react";
import { cleanLabel, labelKey, uniqueLabels } from "./organization";
import { canonical, fieldValues, quickSuggestion, suggestions } from "./atlasLabels";
import type { Workspace, Change } from "./model";
import "./labels.css";

export { canonical, pendingLabels } from "./atlasLabels";

import { validDirection } from "./directionRules.mjs";
import { directionCatalog, directionName, registerDirection } from "./directions";

type Props={ws:Workspace;ids:string[];hash?:string;change:Change;notify:(message:string)=>void;close:()=>void};
export default function LabelReview({ws,ids,hash,change,notify,close}:Props) {
  const catalog=directionCatalog(ws);
  const topics=catalog.map(d=>d.name);
  const [items]=useState(()=>ws.papers.filter(p=>ids.includes(p.id))
    .flatMap(p=>suggestions(p,catalog)).filter(item=>hash===undefined || item.hash===hash).map(item=>({...item,
      rows:item.rows.map(row=>row.key==="主类"?{...row,names:row.names.map(v=>directionName(v,catalog))}:row)
    })));
  const [selected,choose]=useState<Record<string,boolean>>({});
  const [values,update]=useState<Record<string,string>>({});
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  const selectedItems=items.filter(v=> v.rows.some(r=>selected[v.hash+r.key]));
  async function save(skip:boolean) {
    setBusy(true);
    try {
      await change(draft=>{
        const chosen=new Map<string,string>();
        const reviews=selectedItems.map(item=>{
          const p=draft.papers.find(p=>p.id===item.id);
          const revision=p && (quickSuggestion(p,item.hash)?.id ?? p.readings?.[item.hash]?.revision);
          if(!p || revision!==item.revision || p.category!==item.category)
            throw Error("论文或分类已更新，请重新打开建议。");
          return {p,item};
        });
        for(const {p,item} of reviews){
          const applied={...p.labelReviews?.[item.hash]?.applied};
          if(!skip)for(const row of item.rows){
            const k=item.hash+row.key;
            if(!selected[k]) continue;
            const value=cleanLabel(values[k]??row.names.join(row.key==="关联方向"?"；":"、"));
            if(!value)continue;
            if(row.key==="主类"){
              if(!validDirection(value))throw Error("请填写 2–24 个字符的一级研究方向名。");
              registerDirection(draft,value);
              p.category=directionName(value,directionCatalog(draft));
              if(chosen.has(p.id) && chosen.get(p.id)!==p.category)
                throw Error("「"+p.title+"」的多个版本建议了不同方向，请只勾选一个主类。");
              chosen.set(p.id,p.category);
              applied[row.key]=[p.category];
            }
            else {
              const newTags=fieldValues(row.key,value,directionCatalog(draft));
              const existing=new Set(p.tags.map(t=>labelKey(canonical(t))));
              p.tags=uniqueLabels([...p.tags,...newTags.filter(t=>!existing.has(labelKey(t)))]);
              applied[row.key]=uniqueLabels([...(applied[row.key]??[]),...newTags]);
            }
          }
          if (item.quick) quickSuggestion(p,item.hash)!.reviewed=true;
          const revision=item.quick ? p.labelReviews?.[item.hash]?.revision ?? "" : item.revision;
          (p.labelReviews??={})[item.hash]={revision,applied};
        }
      });
      notify((skip?"已拒绝 ":"已审核 ")+selectedItems.length+" 份建议");
      close();
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <dialog ref={dialog} className="label-review" aria-label="审核分类建议" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><h2>审核分类建议</h2><button onClick={close} disabled={busy}>关闭</button></header>
    <p>勾选要采纳的字段，可修改内容。多个关联方向请用分号隔开。标签合并去重。仅勾选主类时替换当前分类。新方向名会加入本库，供后续 AI 分类使用。每次提交完成所选稿件的审核。</p>
    <datalist id="primary-topics">{uniqueLabels([...topics,...ws.papers.map(p=>directionName(p.category??"",catalog))]).map(name=><option value={name} key={name}/>)}</datalist>
    <div className="lr-row">
      <button onClick={()=>choose(Object.fromEntries(items.flatMap(v=>v.rows.map(r=>[v.hash+r.key,true]))))}>勾选全部建议</button>
      <button onClick={()=>choose({})}>清除</button>
    </div>
    <section>
      {!items.length&&<p>当前范围没有待审建议。快速分类、导读增强和全文精读的分类建议会出现在这里。</p>}
      {items.map(item=><fieldset key={item.hash}>
        <legend>{item.title}</legend>
        <small>{item.digest?"导读增强 · 未读全文":item.quick?"快速分类 · 未读全文":"全文精读"}　当前主类 · {item.category||"未分类"}　附件 · {item.hash.slice(0,8)}</small>
        {item.rows.map(row=>{
          const k=item.hash+row.key;
          return <div className="lr-row" key={k}>
            <label><input type="checkbox" checked={!!selected[k]} onChange={e=>choose({...selected,[k]:e.target.checked})}/>{row.key==="细分方向"?"研究主题":row.key}</label>
            <input aria-label={(row.key==="细分方向"?"研究主题":row.key)+"建议"} value={values[k]??row.names.join(row.key==="关联方向"?"；":"、")} list={row.key==="主类"?"primary-topics":undefined}
              onChange={e=>{update({...values,[k]:e.target.value});choose({...selected,[k]:true})}}/>
          </div>;
        })}
      </fieldset>)}
    </section>
    {error&&<p role="alert">{error}</p>}
    <footer><button disabled={!selectedItems.length||busy} onClick={()=>save(true)}>拒绝所选稿件建议</button>
      <button className="primary" disabled={!selectedItems.length||busy} onClick={()=>save(false)}>保存所选 · {selectedItems.length}</button></footer>
  </dialog>
}

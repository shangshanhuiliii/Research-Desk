import { useEffect, useRef, useState } from "react";
import { cleanLabel, labelKey, uniqueLabels } from "./organization";
import { canonical, fieldValues, suggestions } from "./atlasLabels";
import type { Workspace, Change } from "./model";
import "./labels.css";

export { canonical, pendingLabels } from "./atlasLabels";

const topics = ["意图与人机协作","感知与元素定位","状态追踪与记忆","规划与多代理协作","工具发现与动作选择","验证、恢复与终止","数据与任务构造","策略训练与信用分配","环境、仿真与并行","泛化与持续适配","评测与失败诊断","部署、成本与安全"];

type Props={ws:Workspace;ids:string[];hash?:string;change:Change;notify:(message:string)=>void;close:()=>void};
export default function LabelReview({ws,ids,hash,change,notify,close}:Props) {
  const [items]=useState(()=>ws.papers.filter(p=>ids.includes(p.id))
    .flatMap(suggestions).filter(item=>hash===undefined || item.hash===hash));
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
        for(const item of selectedItems){
          const p=draft.papers.find(p=>p.id===item.id);
          if(!p || p.readings?.[item.hash]?.revision!==item.revision || p.category!==item.category)
            throw Error("论文或分类已更新，请重新打开建议。");
          const applied:Record<string,string[]>={};
          if(!skip)for(const row of item.rows){
            const k=item.hash+row.key;
            if(!selected[k]) continue;
            const value=cleanLabel(values[k]??row.names.join("、"));
            if(!value)continue;
            if(row.key==="主类"){p.category=value;applied[row.key]=[value]}
            else {
              const newTags=fieldValues(row.key,value);
              const existing=new Set(p.tags.map(t=>labelKey(canonical(t))));
              p.tags=uniqueLabels([...p.tags,...newTags.filter(t=>!existing.has(labelKey(t)))]);
              applied[row.key]=newTags;
            }
          }
          (p.labelReviews??={})[item.hash]={revision:item.revision,applied};
        }
      });
      notify((skip?"已拒绝 ":"已审核 ")+selectedItems.length+" 份建议");
      close();
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <dialog ref={dialog} className="label-review" aria-label="审核分类建议" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><h2>审核分类建议</h2><button onClick={close} disabled={busy}>关闭</button></header>
    <p>勾选要采纳的字段，可修改内容。标签合并去重。仅勾选主类时替换当前分类。每次提交完成所选稿件的审核。</p>
    <datalist id="primary-topics">{uniqueLabels([...topics,...ws.papers.map(p=>p.category??"")]).map(name=><option value={name} key={name}/>)}</datalist>
    <div className="lr-row">
      <button onClick={()=>choose(Object.fromEntries(items.flatMap(v=>v.rows.map(r=>[v.hash+r.key,true]))))}>勾选全部建议</button>
      <button onClick={()=>choose({})}>清除</button>
    </div>
    <section>
      {!items.length&&<p>当前范围没有待审建议。精读完成后，稿件末尾的分类建议会出现在这里。</p>}
      {items.map(item=><fieldset key={item.hash}>
        <legend>{item.title}</legend>
        <small>当前主类 · {item.category||"未分类"}　附件 · {item.hash.slice(0,8)}</small>
        {item.rows.map(row=>{
          const k=item.hash+row.key;
          return <div className="lr-row" key={k}>
            <label><input type="checkbox" checked={!!selected[k]} onChange={e=>choose({...selected,[k]:e.target.checked})}/>{row.key}</label>
            <input aria-label={row.key+"建议"} value={values[k]??row.names.join("、")} list={row.key==="主类"?"primary-topics":undefined}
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

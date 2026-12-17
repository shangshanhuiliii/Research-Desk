import { useEffect, useRef, useState } from "react";
import { cleanLabel, labelKey, splitTags, uniqueLabels } from "./organization";
import type { Workspace, Change, Paper } from "./model";
import "./labels.css";

const fields = ["主类","细分方向","核心问题","技术机制","研究环境","评测平台","关联方向","研究类型"];
const topics = ["意图与人机协作","感知与元素定位","状态追踪与记忆","规划与多代理协作","工具发现与动作选择","验证、恢复与终止","数据与任务构造","策略训练与信用分配","环境、仿真与并行","泛化与持续适配","评测与失败诊断","部署、成本与安全"];
const equivalents = new Map([
  ["web agent","网页智能体"], ["web agents","网页智能体"], ["human takeover","人工接管"],
  ["用户接管","人工接管"], ["人类接管","人工接管"], ["web","网页"], ["mobile","移动端"],
  ["human-agent collaboration","人机协作"], ["grounding","元素定位"],
]);
export const canonical = (v:string) => equivalents.get(labelKey(v)) || cleanLabel(v);

// Keep a research question intact, even when it contains a list of variables.
function fieldValues(key:string, value:string) {
  if (key==="主类" || (key==="核心问题" && /[？?]$/.test(value.trim()))) return [cleanLabel(value)];
  return uniqueLabels(splitTags(value).map(canonical));
}

function suggestions(p:Paper) {
  return p.files.flatMap(hash=>{
    const reading=p.readings?.[hash];
    if(!reading)return [];
    const body=reading.analysis.split(/^#{1,6}\s*(?:[\d.、]+\s*)?分类建议.*$/m).at(1);
    if(!body)return [];
    const rows = body.split("\n").flatMap(line=>{
      const m=/^([^：:]+)[：:]\s*(.+)$/.exec(line.replace(/^\s*[-*•]\s*/,"").replace(/[*_\x60]/g,"").trim());
      if(!m || !fields.includes(m[1].trim()) || /^(?:无|未提及|—)$/.test(m[2]))return [];
      const key=m[1].trim();
      const names=fieldValues(key,m[2]);
      return names.length ? [{key,names}] : [];
    });
    if(!rows.length || p.labelReviews?.[hash]?.revision===reading.revision)return [];
    return [{id:p.id,hash,revision:reading.revision,title:p.title,category:p.category,rows}];
  });
}
export function pendingLabels(p:Paper){return suggestions(p).length>0}

type Props={ws:Workspace;ids:string[];change:Change;notify:(message:string)=>void;close:()=>void};
export default function LabelReview({ws,ids,change,notify,close}:Props) {
  const [items]=useState(()=>ws.papers.filter(p=>ids.includes(p.id)).flatMap(suggestions));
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

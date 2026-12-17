import { useEffect, useRef, useState } from "react";
import { directionCatalog, editDirection, registerDirection } from "./directions";
import { seedDirections } from "./directionRules.mjs";
import type { Workspace, Change } from "./model";
import "./labels.css";

type Props={ws:Workspace; change:Change; notify:(message:string)=>void; onClose:()=>void};
export default function DirectionManager({ws,change,notify,onClose}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [id,select]=useState("");
  const [name,rename]=useState("");
  const [merge,combine]=useState(false);
  const [error,report]=useState("");
  const [busy,wait]=useState(false);
  const catalog=directionCatalog(ws);
  const current=catalog.find(d=>d.id===id);
  useEffect(()=>{dialog.current?.showModal()},[]);
  function edit(key="",group=false){
    select(key);
    combine(group);
    rename(group ? "" : catalog.find(d=>d.id===key)?.name ?? "");
    report("");
  }
  async function save(){
    const value=name.trim();
    if(!value || busy)return;
    wait(true);
    try {
      await change(draft=>{
        if(id)editDirection(draft,id,value,merge);
        else if(!registerDirection(draft,value))throw Error("名称重复或格式无效，请填写 2–24 个字符的方向名。");
      });
      edit();
      notify(merge ? "已合并，原名称作为本地别名保留。" : "研究方向已更新");
    } catch (err) {report((err as Error).message)}
    finally{wait(false)}
  }
  return <dialog ref={dialog} className="label-review direction-manager" aria-label="管理研究方向"
    onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <header><h2>研究方向 · {catalog.length}</h2><button disabled={busy} onClick={onClose}>关闭</button></header>
    <p>本库共用这份清单。开启「分类建议」后，AI 会收到方向名并优先复用。研究主题仅作为论文标签。改名或合并会保留别名和原始研读稿。</p>
    <form onSubmit={e=>{e.preventDefault();void save()}}>
      <label>{current?(merge?"将「"+current.name+"」合并到":"重命名「"+current.name+"」"):"新增研究方向"}</label>
      <div className="lr-row">
        {merge ? <select aria-label="合并到" value={name} onChange={e=>rename(e.target.value)}>
          <option value="">选择已有方向</option>
          {catalog.filter(d=>d.id!==id).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select> : <input aria-label="方向名称" maxLength={24} placeholder="输入简短的一级方向名" value={name}
          onChange={e=>rename(e.target.value)}/>}
        {current && <button type="button" disabled={busy} onClick={()=>edit()}>取消</button>}
        <button className="primary" disabled={busy||!name.trim()||name.trim()===current?.name}>{merge?"确认合并":id?"保存名称":"添加方向"}</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    <section>{catalog.map(d=><div key={d.id} className="lr-row">
      <div><strong>{d.name}</strong>{!!d.aliases.length&&<small>别名 · {d.aliases.join("，")}</small>}</div>
      <button disabled={busy} onClick={()=>edit(d.id)}>改名</button>
      {!seedDirections.some(s=>s.id===d.id)&&<button disabled={busy} onClick={()=>edit(d.id,true)}>合并</button>}
    </div>)}</section>
  </dialog>;
}

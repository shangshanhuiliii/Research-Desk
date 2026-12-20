import {sourceNames,type KnowledgeSources} from "./noteSources";
import "./source-picker.css";

export default function SourcePicker({value,onChange,disabled}:{
  value:KnowledgeSources;onChange:(v:KnowledgeSources)=>void;disabled?:boolean;
}) {
  return <fieldset className="knowledge-sources" disabled={disabled}>
    <legend>知识来源</legend>
    <div>{(Object.keys(sourceNames) as (keyof KnowledgeSources)[]).map(k=>
      <label key={k}><input type="checkbox" checked={value[k]}
        onChange={e=>onChange({...value,[k]:e.target.checked})}/>{sourceNames[k]}</label>)}</div>
    {(value.ideas||value.notes) && <small>已选私人资料。使用模型前请核对将要发送的内容。</small>}
  </fieldset>;
}

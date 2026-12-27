import {saveNoteBody} from "./storage";
import {useEffect, useRef, useState} from "react";
import type {Change, Note, Workspace, Cell} from "./model";

const conflict="其他窗口已修改，请先复制保留的内容，核对最新版本。";
export function guardCell(current:Cell|undefined, base:Cell|undefined){
  if(JSON.stringify(current)!==JSON.stringify(base))throw Error(conflict);
}

export function patchNote(ws:Workspace,id:string,base:string,patch:Partial<Note>){
  const item=ws.notes.find(n=>n.id===id);
  if(!item)throw Error("笔记不存在。");
  if(patch.guideOriginal!==undefined && (item.guideOriginal || patch.guideOriginal!==item.body)) throw Error(conflict);
  if(patch.body!==undefined && item.body!==base && item.body!==patch.body) throw Error(conflict);
  Object.assign(item,patch,{updated:Date.now()});
}

export function useNoteWriter(lib:string,id:string,initial:string,change:Change){
  const key=JSON.stringify(["note-draft",lib,id]);
  const [recovered]=useState(()=>{try{return sessionStorage.getItem(key);}catch{return null;}});
  const [body,setBody]=useState(recovered??initial);
  const [status,setStatus]=useState(recovered!==null&&recovered!==initial?"有未保存的草稿，请核对后再编辑。":"已保存到本机");
  const base=useRef(initial);
  const pending=useRef(recovered!==null && recovered!==initial);
  const queue=useRef(Promise.resolve());
  const serial=useRef(0);
  useEffect(()=>{
    if(!pending.current){base.current=initial;setBody(initial);}
  },[initial]);
  function update(patch:Partial<Note>){
    const value=patch.body;
    if(value===undefined){
      void change(ws=>patchNote(ws,id,base.current,patch)).catch(e=>setStatus(e.message));
      return;
    }
    const ticket=++serial.current;
    pending.current=true;
    setBody(value);
    setStatus("保存中…");
    try{sessionStorage.setItem(key,value);}catch{/* The editor still retains the text. */}
    queue.current=queue.current.then(async()=>{
      try{
        if(ticket!==serial.current)return;
        await saveNoteBody(lib,id,base.current,value);
        base.current=value;
        if(serial.current===ticket){
          pending.current=false;
          setStatus("已保存到本机");
          try{if(sessionStorage.getItem(key)===value)sessionStorage.removeItem(key);}catch{/* optional */}
        }
      }catch(e){
        if(serial.current===ticket)setStatus("保存失败 · "+(e instanceof Error?e.message:"草稿已保留"));
      }
    });
  }
  return {body,status,update};
}
